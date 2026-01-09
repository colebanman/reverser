import fs from 'fs';
import path from 'path';
import os from 'os';

/**
 * NetworkRecorder - Records network traffic in HAR-like format
 * Captures CDP Network events and builds a structured log
 */
export class NetworkRecorder {
  constructor(client, options = {}) {
    this.client = client;
    this.options = {
      maxEntries: options.maxEntries || 1000,
      maxBodySize: options.maxBodySize || 1024 * 1024, // 1MB per entry
      trackAdDomains: options.trackAdDomains !== false,
      ...options
    };
    this.entries = new Map();
    this.totalSize = 0;
    this.isRecording = false;
    this.storageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reverser-network-'));
  }

  start() {
    if (this.isRecording) return;
    const Network = this.client.Network;
    if (!Network) throw new Error('Network domain not available');
    this.isRecording = true;

    const requestWillBeSent = (params) => {
      const { requestId, request, initiator, type, documentURL, redirectResponse, timestamp } = params;
      if (!this.entries.has(requestId)) {
        let urlParsed = null;
        try {
          const urlObj = new URL(request.url);
          urlParsed = { origin: urlObj.origin, pathname: urlObj.pathname, searchParams: Object.fromEntries(urlObj.searchParams.entries()), hash: urlObj.hash };
        } catch {}
        this.entries.set(requestId, {
          requestId,
          request: { method: request.method, url: request.url, urlParsed, headers: request.headers || {}, postData: request.postData || null },
          initiator: initiator || null,
          type: type || null,
          resourceType: params.resourceType || type || null,
          documentURL: documentURL || null,
          timestamps: { requestTime: timestamp || Date.now() / 1000 },
          redirectChain: redirectResponse ? [redirectResponse] : []
        });
      } else if (redirectResponse) {
        this.entries.get(requestId).redirectChain.push(redirectResponse);
      }
    };

    const responseReceived = (params) => {
      const { requestId, response, type } = params;
      const entry = this.entries.get(requestId);
      if (!entry) return;
      entry.response = {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers || {},
        mimeType: response.mimeType || null,
        remoteIPAddress: response.remoteIPAddress || null,
        fromDiskCache: response.fromDiskCache || false,
        encodedDataLength: response.encodedDataLength || 0,
        protocol: response.protocol || null,
        content: { text: null, encoding: null, mimeType: response.mimeType || null, size: 0, truncated: false, originalSize: 0 }
      };
      entry.timestamps.responseTime = params.timestamp || Date.now() / 1000;
      entry.resourceType = entry.resourceType || type || null;
    };

    const loadingFinished = async (params) => {
      const { requestId, encodedDataLength } = params;
      const entry = this.entries.get(requestId);
      if (!entry || !entry.response) return;
      entry.timestamps.finishedTime = params.timestamp || Date.now() / 1000;
      entry.response.encodedDataLength = encodedDataLength || entry.response.encodedDataLength || 0;

      const bodyTimeout = (promise, ms) => Promise.race([
        promise,
        new Promise((_, reject) => setTimeout(() => reject(new Error('Body fetch timeout')), ms))
      ]);

      try {
        const bodyResult = await bodyTimeout(Network.getResponseBody({ requestId }), 5000);
        if (bodyResult && typeof bodyResult.body === 'string') {
          const bodySize = bodyResult.body.length;
          const isBase64 = bodyResult.base64Encoded || false;
          const isTruncated = bodySize > this.options.maxBodySize;
          const contentToSave = isTruncated ? bodyResult.body.substring(0, this.options.maxBodySize) : bodyResult.body;
          const filePath = path.join(this.storageDir, `${requestId}_${Date.now()}.body`);
          fs.writeFileSync(filePath, contentToSave);
          entry.response._bodyPath = filePath;
          entry.response.base64Encoded = isBase64;
          entry.response.content = { text: null, encoding: isBase64 ? 'base64' : 'utf8', mimeType: entry.response.mimeType, size: contentToSave.length, truncated: isTruncated, originalSize: bodySize };
          this.totalSize += contentToSave.length;
        }
      } catch (err) {
        entry.response.bodyError = err.message;
      }
    };

    const loadingFailed = (params) => {
      const { requestId, errorText, canceled } = params;
      const entry = this.entries.get(requestId);
      if (!entry) return;
      entry.failed = true;
      entry.errorText = errorText || null;
      entry.canceled = canceled || false;
      entry.timestamps.failedTime = params.timestamp || Date.now() / 1000;
    };

    Network.requestWillBeSent(requestWillBeSent);
    Network.responseReceived(responseReceived);
    Network.loadingFinished(loadingFinished);
    Network.loadingFailed(loadingFailed);
  }

  stop() { this.isRecording = false; }

  cleanup() {
    this.entries.clear();
    try { if (this.storageDir && fs.existsSync(this.storageDir)) fs.rmSync(this.storageDir, { recursive: true, force: true }); } catch {}
  }

  clear() { this.entries.clear(); this.totalSize = 0; }

  getAllEntries() { return Array.from(this.entries.values()); }

  filterEntries(entries) {
    const trackerDomains = ['google-analytics.com', 'googletagmanager.com', 'doubleclick.net', 'facebook.com/tr'];
    const staticExtensions = ['.jpg', '.jpeg', '.png', '.gif', '.svg', '.webp', '.ico', '.woff', '.woff2', '.css'];
    return entries.filter(entry => {
      const url = entry.request?.url || '';
      const resourceType = entry.resourceType || entry.type || '';
      const mimeType = entry.response?.mimeType || '';
      if (!['Fetch', 'XHR', 'XmlHttpRequest', 'Document'].includes(resourceType)) return false;
      if (resourceType === 'Document' && !mimeType.includes('html')) return false;
      const urlLower = url.toLowerCase();
      if (this.options.trackAdDomains && trackerDomains.some(d => urlLower.includes(d))) return false;
      if (staticExtensions.some(ext => urlLower.endsWith(ext))) return false;
      return true;
    });
  }

  getNetworkLog() {
    const all = this.getAllEntries();
    const filtered = this.filterEntries(all);
    return { all, filtered, meta: { totalEntries: all.length, filteredEntries: filtered.length, totalSize: this.totalSize, isRecording: this.isRecording } };
  }
}
export default NetworkRecorder;
