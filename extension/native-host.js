#!/usr/bin/env node
/**
 * Reverser CDP Bridge - Native Messaging Host
 */

import { WebSocketServer, WebSocket } from 'ws';
import http from 'http';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const LOG_FILE = path.join(PROJECT_ROOT, 'native-host.log');

function log(message) {
  const timestamp = new Date().toISOString();
  const line = `[${timestamp}] ${message}\n`;
  process.stderr.write(line);
  try {
    fs.appendFileSync(LOG_FILE, line);
  } catch (e) {}
}

// Log startup immediately to verify we are even running
log('--- NATIVE HOST STARTING ---');
log(`Working Dir: ${process.cwd()}`);
log(`Node Path: ${process.execPath}`);

const PORT = 9222;
const HOST = '127.0.0.1';

// State
let extensionConnected = false;
let currentTabId = null;
let currentSessionId = null;
let wsClients = new Set();
let pendingRequests = new Map();
let requestIdCounter = 1;
let enabledDomains = new Map();

/**
 * Native Messaging Protocol
 */
function sendNativeMessage(message) {
  const json = JSON.stringify(message);
  const buffer = Buffer.from(json, 'utf8');
  const lengthBuffer = Buffer.alloc(4);
  lengthBuffer.writeUInt32LE(buffer.length, 0);
  process.stdout.write(lengthBuffer);
  process.stdout.write(buffer);
}

// Read logic using standard sync-like chunks to avoid stream mode conflicts
async function readNativeMessage() {
  const lengthBuf = await readBytes(4);
  if (!lengthBuf) return null;
  const length = lengthBuf.readUInt32LE(0);
  const bodyBuf = await readBytes(length);
  if (!bodyBuf) return null;
  return JSON.parse(bodyBuf.toString('utf8'));
}

function readBytes(n) {
  return new Promise((resolve) => {
    const read = () => {
      const buf = process.stdin.read(n);
      if (buf) resolve(buf);
      else process.stdin.once('readable', read);
    };
    read();
  });
}

function sendToExtension(type, data = {}) {
  return new Promise((resolve, reject) => {
    const id = requestIdCounter++;
    pendingRequests.set(id, { resolve, reject });
    sendNativeMessage({ type, id, ...data });
    setTimeout(() => {
      if (pendingRequests.has(id)) {
        pendingRequests.delete(id);
        reject(new Error('Extension request timeout'));
      }
    }, 30000);
  });
}

async function handleExtensionMessage(message) {
  const { type, id, result, error, method, params, tabId, sessionId, reason } = message;
  switch (type) {
    case 'ready':
      extensionConnected = true;
      log('Extension handshake complete');
      break;
    case 'response':
      if (pendingRequests.has(id)) {
        const { resolve, reject } = pendingRequests.get(id);
        pendingRequests.delete(id);
        if (error) reject(new Error(typeof error === 'string' ? error : error.message));
        else resolve(result);
      }
      break;
    case 'event':
      broadcastCDPEvent(method, params, tabId, sessionId);
      break;
    case 'detached':
      log(`Detached from ${tabId}`);
      broadcastCDPEvent('Inspector.detached', { reason }, tabId, sessionId);
      break;
  }
}

function broadcastCDPEvent(method, params, tabId, sessionId) {
  const msg = JSON.stringify({ method, params, sessionId });
  for (const ws of wsClients) {
    if (ws.readyState === WebSocket.OPEN) {
      const domain = method.split('.')[0];
      if (enabledDomains.get(ws)?.has(domain)) ws.send(msg);
    }
  }
}

async function handleCDPCommand(ws, message) {
  let parsed;
  try { parsed = JSON.parse(message); } catch { return; }
  const { id, method, params = {} } = parsed;
  
  if (method && method.endsWith('.enable')) {
    const domain = method.split('.')[0];
    if (!enabledDomains.has(ws)) enabledDomains.set(ws, new Set());
    enabledDomains.get(ws).add(domain);
  } else if (method && method.endsWith('.disable')) {
    const domain = method.split('.')[0];
    if (enabledDomains.has(ws)) enabledDomains.get(ws).delete(domain);
  }
  
  if (method === 'Browser.getVersion') {
    ws.send(JSON.stringify({ id, result: { protocolVersion: '1.3', product: 'Chrome (via Reverser CDP Bridge)', revision: 'extension', userAgent: 'Chrome', jsVersion: 'V8' } }));
    return;
  }

  // Handle protocol discovery - standard CRI behavior
  if (method === 'Schema.getDomains' || method === 'Page.getResourceTree') {
    const result = method === 'Schema.getDomains' 
      ? { domains: [{ name: 'Page', version: '1.3' }, { name: 'Runtime', version: '1.3' }, { name: 'Network', version: '1.3' }, { name: 'DOM', version: '1.3' }, { name: 'Input', version: '1.3' }, { name: 'Accessibility', version: '1.3' }, { name: 'Emulation', version: '1.3' }] }
      : { frameTree: { frame: { id: 'root', url: 'about:blank' }, childFrames: [] } };
      
    ws.send(JSON.stringify({ id, result }));
    return;
  }

  if (method === 'Target.getTargets') {
    try {
      const targets = await sendToExtension('getTargets');
      ws.send(JSON.stringify({ id, result: { targetInfos: targets } }));
    } catch (err) {
      ws.send(JSON.stringify({ id, error: { message: err.message } }));
    }
    return;
  }

  // Determine which tab to target
  let targetTabId = ws.tabId || currentTabId;
  
  try {
    const result = await sendToExtension('command', { tabId: targetTabId, method, params, sessionId: currentSessionId });
    ws.send(JSON.stringify({ id, result }));
  } catch (err) {
    // If command fails because we aren't attached, try to auto-attach to active tab
    if (err.message.includes('not attached') || !targetTabId) {
      try {
        const active = await sendToExtension('getActiveTab');
        const attachRes = await sendToExtension('attach', { tabId: active.tabId });
        currentTabId = active.tabId;
        currentSessionId = attachRes.sessionId;
        // Retry command with new active tab
        const retryResult = await sendToExtension('command', { tabId: currentTabId, method, params, sessionId: currentSessionId });
        ws.send(JSON.stringify({ id, result: retryResult }));
      } catch (retryErr) {
        ws.send(JSON.stringify({ id, error: { message: retryErr.message } }));
      }
    } else {
      ws.send(JSON.stringify({ id, error: { message: err.message } }));
    }
  }
}


  if (method === 'Browser.getVersion') {
    ws.send(JSON.stringify({ id, result: { protocolVersion: '1.3', product: 'Reverser-Bridge' } }));
    return;
  }

  // Handle protocol discovery - standard CRI behavior
  if (method === 'Schema.getDomains' || method === 'Page.getResourceTree') {
    const result = method === 'Schema.getDomains' 
      ? { domains: [{ name: 'Page', version: '1.3' }, { name: 'Runtime', version: '1.3' }, { name: 'Network', version: '1.3' }, { name: 'DOM', version: '1.3' }, { name: 'Input', version: '1.3' }, { name: 'Accessibility', version: '1.3' }, { name: 'Emulation', version: '1.3' }] }
      : { frameTree: { frame: { id: 'root', url: 'about:blank' }, childFrames: [] } };
      
    ws.send(JSON.stringify({ id, result }));
    return;
  }

  try {
    const res = await sendToExtension('command', { tabId: ws.tabId || currentTabId, method, params, sessionId: currentSessionId });
    ws.send(JSON.stringify({ id, result: res }));
  } catch (err) {
    // Attempt auto-attach on failure
    if (err.message.includes('not attached') || !currentTabId) {
      try {
        const active = await sendToExtension('getActiveTab');
        const attach = await sendToExtension('attach', { tabId: active.tabId });
        currentTabId = active.tabId;
        currentSessionId = attach.sessionId;
        const retry = await sendToExtension('command', { tabId: currentTabId, method, params, sessionId: currentSessionId });
        ws.send(JSON.stringify({ id, result: retry }));
      } catch (e) { ws.send(JSON.stringify({ id, error: { message: e.message } })); }
    } else ws.send(JSON.stringify({ id, error: { message: err.message } }));
  }
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  if (req.url === '/json/version') {
    res.end(JSON.stringify({ Browser: 'Reverser-Bridge', 'Protocol-Version': '1.3', webSocketDebuggerUrl: `ws://${HOST}:${PORT}/devtools/browser` }));
  } else if (req.url === '/json' || req.url === '/json/list') {
    try {
      const targets = await sendToExtension('getTargets');
      res.end(JSON.stringify(targets.map(t => ({ id: String(t.id), title: t.tabTitle || t.title, type: 'page', url: t.tabUrl || t.url, webSocketDebuggerUrl: `ws://${HOST}:${PORT}/devtools/page/${t.id}` }))));
    } catch { res.end('[]'); }
  } else {
    res.end('{}');
  }
});

const wss = new WebSocketServer({ server });
wss.on('connection', (ws, req) => {
  wsClients.add(ws);
  const match = req.url?.match(/\/devtools\/page\/(\d+)/);
  if (match) ws.tabId = parseInt(match[1], 10);
  ws.on('message', (data) => handleCDPCommand(ws, data.toString()));
  ws.on('close', () => wsClients.delete(ws));
});

server.listen(PORT, HOST, () => {
  log(`WS Server listening on ${HOST}:${PORT}`);
});

// Main loop
(async () => {
  try {
    while (true) {
      const msg = await readNativeMessage();
      if (msg) handleExtensionMessage(msg);
    }
  } catch (e) { log(`Fatal: ${e.message}`); }
})();
