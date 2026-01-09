/**
 * Reverser CDP Bridge - Chrome Extension Background Service Worker
 * 
 * Bridges CDP commands from external agent to the browser via chrome.debugger API.
 * Communicates with native messaging host which runs a WebSocket server.
 */

const CDP_VERSION = '1.3';
const NATIVE_HOST_NAME = 'com.reverser.cdp';

// State management
let nativePort = null;
let attachedTabs = new Map(); // tabId -> { sessionId, debuggee }
let pendingCommands = new Map(); // commandId -> { resolve, reject, tabId }
let commandIdCounter = 1;
let eventListenersAttached = false;

/**
 * Handle messages from extension components (popup/sidepanel)
 */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'get_status') {
    sendResponse({
      nativeConnected: !!nativePort,
      attachedTabs: Array.from(attachedTabs.entries()).map(([tabId, info]) => ({
        tabId,
        sessionId: info.sessionId
      }))
    });
  } else if (message.type === 'reconnect_native') {
    connectToNativeHost();
    sendResponse({ success: true });
  }
  return true;
});

function logToUI(text) {
  chrome.runtime.sendMessage({ type: 'log', text }).catch(() => {});
  chrome.runtime.sendMessage({ type: 'status_update' }).catch(() => {});
}

/**
 * Connect to native messaging host
 */
function connectToNativeHost() {
  if (nativePort) {
    try { nativePort.disconnect(); } catch {}
  }
  
  nativePort = chrome.runtime.connectNative(NATIVE_HOST_NAME);
  logToUI('Connecting to native host...');
  
  nativePort.onMessage.addListener((message) => {
    handleNativeMessage(message);
  });
  
  nativePort.onDisconnect.addListener(() => {
    const err = chrome.runtime.lastError?.message;
    logToUI(`Native host disconnected: ${err || 'Manual'}`);
    nativePort = null;
    // Cleanup all attached tabs
    for (const [tabId, info] of attachedTabs) {
      try { chrome.debugger.detach({ tabId }); } catch {}
    }
    attachedTabs.clear();
  });
  
  logToUI('Connected to native host');
  sendToNative({ type: 'ready', extensionId: chrome.runtime.id });
}

/**
 * Send message to native host
 */
function sendToNative(message) {
  if (!nativePort) {
    console.error('[CDP Bridge] Native port not connected');
    return false;
  }
  try {
    nativePort.postMessage(message);
    return true;
  } catch (err) {
    console.error('[CDP Bridge] Failed to send to native:', err);
    return false;
  }
}

/**
 * Handle messages from native host (WebSocket server)
 */
async function handleNativeMessage(message) {
  const { type, id, tabId, method, params, sessionId } = message;
  
  try {
    switch (type) {
      case 'attach':
        await handleAttach(id, tabId);
        break;
        
      case 'detach':
        await handleDetach(id, tabId);
        break;
        
      case 'command':
        await handleCommand(id, tabId, method, params, sessionId);
        break;
        
      case 'getTargets':
        await handleGetTargets(id);
        break;
        
      case 'getActiveTab':
        await handleGetActiveTab(id);
        break;
        
      case 'createTab':
        await handleCreateTab(id, message.url);
        break;
        
      case 'ping':
        sendToNative({ type: 'pong', id });
        break;
        
      default:
        sendToNative({ type: 'error', id, error: `Unknown message type: ${type}` });
    }
  } catch (err) {
    sendToNative({ type: 'error', id, error: err.message });
  }
}

/**
 * Attach debugger to a tab
 */
async function handleAttach(id, tabId) {
  // Normalize tabId if it comes as a string from some CDP tools
  const tId = typeof tabId === 'string' ? parseInt(tabId, 10) : tabId;
  
  if (!tId || isNaN(tId)) {
    // If no tabId provided, find the active one
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabs.length > 0) return handleAttach(id, tabs[0].id);
    sendToNative({ type: 'error', id, error: 'No valid tabId provided for attach' });
    return;
  }

  if (attachedTabs.has(tId)) {
    sendToNative({ type: 'response', id, result: { attached: true, tabId: tId, sessionId: attachedTabs.get(tId).sessionId } });
    return;
  }
  
  const debuggee = { tabId: tId };
  logToUI(`Attaching to tab ${tId}...`);
  
  return new Promise((resolve) => {
    chrome.debugger.attach(debuggee, CDP_VERSION, () => {
      if (chrome.runtime.lastError) {
        logToUI(`Attach failed: ${chrome.runtime.lastError.message}`);
        sendToNative({ type: 'error', id, error: chrome.runtime.lastError.message });
        resolve();
        return;
      }
      
      const sessionId = `tab-${tId}-${Date.now()}`;
      attachedTabs.set(tId, { sessionId, debuggee });
      ensureEventListeners();
      
      logToUI(`Attached to tab ${tId}`);
      sendToNative({ type: 'response', id, result: { attached: true, tabId: tId, sessionId } });
      resolve();
    });
  });
}

/**
 * Detach debugger from a tab
 */
async function handleDetach(id, tabId) {
  if (!attachedTabs.has(tabId)) {
    sendToNative({ type: 'response', id, result: { already: true, tabId } });
    return;
  }
  
  return new Promise((resolve) => {
    chrome.debugger.detach({ tabId }, () => {
      attachedTabs.delete(tabId);
      sendToNative({ type: 'response', id, result: { detached: true, tabId } });
      resolve();
    });
  });
}

/**
 * Send CDP command to a tab
 */
async function handleCommand(id, tabId, method, params, sessionId) {
  // Normalize tabId
  const tId = typeof tabId === 'string' ? parseInt(tabId, 10) : tabId;
  
  if (!attachedTabs.has(tId)) {
    // Attempt auto-attach if not attached
    try {
      await handleAttach(`auto-${id}`, tId);
    } catch (err) {
      sendToNative({ type: 'error', id, error: `Tab ${tId} not attached and auto-attach failed: ${err.message}` });
      return;
    }
  }
  
  const debuggee = { tabId: tId };
  // If we have a session ID that is NOT the main session for this tab, use it
  if (sessionId && sessionId !== attachedTabs.get(tId).sessionId) {
    debuggee.sessionId = sessionId;
  }
  
  return new Promise((resolve) => {
    chrome.debugger.sendCommand(debuggee, method, params || {}, (result) => {
      if (chrome.runtime.lastError) {
        logToUI(`Command ${method} failed: ${chrome.runtime.lastError.message}`);
        sendToNative({ 
          type: 'response', 
          id, 
          error: { message: chrome.runtime.lastError.message } 
        });
      } else {
        sendToNative({ type: 'response', id, result: result || {} });
      }
      resolve();
    });
  });
}

/**
 * Get all debuggable targets
 */
async function handleGetTargets(id) {
  return new Promise((resolve) => {
    chrome.debugger.getTargets((targets) => {
      // Also get tab info for richer data
      chrome.tabs.query({}, (tabs) => {
        const tabMap = new Map(tabs.map(t => [t.id, t]));
        
        const enrichedTargets = targets.map(target => {
          const tab = tabMap.get(target.tabId);
          return {
            ...target,
            tabTitle: tab?.title,
            tabUrl: tab?.url,
            type: target.type || (target.tabId ? 'page' : 'other'),
            attached: attachedTabs.has(target.tabId)
          };
        });
        
        sendToNative({ type: 'response', id, result: enrichedTargets });
        resolve();
      });
    });
  });
}

/**
 * Get the currently active tab
 */
async function handleGetActiveTab(id) {
  return new Promise((resolve) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs.length === 0) {
        sendToNative({ type: 'error', id, error: 'No active tab found' });
      } else {
        const tab = tabs[0];
        sendToNative({ 
          type: 'response', 
          id, 
          result: { 
            tabId: tab.id, 
            url: tab.url, 
            title: tab.title,
            attached: attachedTabs.has(tab.id)
          } 
        });
      }
      resolve();
    });
  });
}

/**
 * Create a new tab
 */
async function handleCreateTab(id, url) {
  return new Promise((resolve) => {
    chrome.tabs.create({ url: url || 'about:blank', active: true }, (tab) => {
      if (chrome.runtime.lastError) {
        sendToNative({ type: 'error', id, error: chrome.runtime.lastError.message });
      } else {
        sendToNative({ 
          type: 'response', 
          id, 
          result: { tabId: tab.id, url: tab.url, title: tab.title } 
        });
      }
      resolve();
    });
  });
}

/**
 * Setup chrome.debugger event listeners (only once)
 */
function ensureEventListeners() {
  if (eventListenersAttached) return;
  eventListenersAttached = true;
  
  // Forward CDP events to native host
  chrome.debugger.onEvent.addListener((source, method, params) => {
    const tabInfo = attachedTabs.get(source.tabId);
    if (!tabInfo) return;
    
    sendToNative({
      type: 'event',
      tabId: source.tabId,
      sessionId: tabInfo.sessionId,
      method,
      params
    });
  });
  
  // Handle debugger detach
  chrome.debugger.onDetach.addListener((source, reason) => {
    const tabInfo = attachedTabs.get(source.tabId);
    if (tabInfo) {
      attachedTabs.delete(source.tabId);
      sendToNative({
        type: 'detached',
        tabId: source.tabId,
        sessionId: tabInfo.sessionId,
        reason
      });
    }
  });
}

/**
 * Handle extension action click - toggle connection
 */
chrome.action.onClicked.addListener(async (tab) => {
  if (!nativePort) {
    connectToNativeHost();
  } else {
    // Toggle attachment for current tab
    if (attachedTabs.has(tab.id)) {
      chrome.debugger.detach({ tabId: tab.id });
      attachedTabs.delete(tab.id);
    } else {
      await handleAttach(`manual-${Date.now()}`, tab.id);
    }
  }
});

/**
 * Handle tab close - cleanup
 */
chrome.tabs.onRemoved.addListener((tabId) => {
  if (attachedTabs.has(tabId)) {
    attachedTabs.delete(tabId);
    sendToNative({
      type: 'tabClosed',
      tabId
    });
  }
});

/**
 * Initialize on install/startup
 */
chrome.runtime.onInstalled.addListener(() => {
  console.log('[CDP Bridge] Extension installed');
});

chrome.runtime.onStartup.addListener(() => {
  console.log('[CDP Bridge] Extension started');
});

// Auto-connect to native host on load
connectToNativeHost();
