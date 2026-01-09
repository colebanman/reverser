/**
 * Extension Launcher - Connects to Chrome via the CDP Bridge extension
 * 
 * This is a drop-in replacement for BrowserLauncher that connects to
 * an existing browser session through the Reverser CDP Bridge extension.
 * 
 * The extension runs a native messaging host that exposes a WebSocket
 * server on port 9222, compatible with chrome-remote-interface.
 */

import { createRequire } from 'module';
import http from 'http';
const require = createRequire(import.meta.url);
const CDP = require('chrome-remote-interface');
import { NetworkRecorder } from './network-recorder.js';

/**
 * Wait for the CDP bridge to be available
 */
async function waitForBridge(host, port, timeoutMs = 30000) {
  const startTime = Date.now();
  
  while (Date.now() - startTime < timeoutMs) {
    try {
      const result = await new Promise((resolve, reject) => {
        const req = http.get({
          host,
          port,
          path: '/json/version',
          timeout: 2000
        }, (res) => {
          let data = '';
          res.on('data', chunk => data += chunk);
          res.on('end', () => {
            try {
              resolve(JSON.parse(data));
            } catch {
              reject(new Error('Invalid JSON response'));
            }
          });
        });
        req.on('error', reject);
        req.on('timeout', () => reject(new Error('Timeout')));
      });
      
      if (result && result.Browser) {
        return result;
      }
    } catch {
      // Not ready yet, wait and retry
    }
    
    await new Promise(r => setTimeout(r, 500));
  }
  
  throw new Error(`CDP Bridge not available at ${host}:${port} after ${timeoutMs}ms`);
}

/**
 * ExtensionLauncher - Connects to browser via CDP Bridge extension
 * 
 * API-compatible with BrowserLauncher but doesn't launch Chrome.
 * Instead, it connects to the extension's WebSocket server.
 */
export class ExtensionLauncher {
  constructor(options = {}) {
    this.options = {
      port: options.port || 9222,
      host: options.host || '127.0.0.1',
      autoAttach: options.autoAttach !== false,
      ...options
    };
    
    this.client = null;
    this.protocol = null;
    this.networkRecorder = null;
    this.chrome = null; // No Chrome process - we use existing browser
    
    this.isLaunching = false;
    this.isLaunched = false;
  }

  /**
   * Ensures connection to the CDP bridge is established
   */
  async ensureLaunched() {
    if (this.isLaunched) {
      return { client: this.client, protocol: this.protocol, chrome: this.chrome };
    }
    
    if (this.isLaunching) {
      while (this.isLaunching) {
        await new Promise(r => setTimeout(r, 100));
      }
      return { client: this.client, protocol: this.protocol, chrome: this.chrome };
    }

    this.isLaunching = true;
    try {
      const result = await this._doConnect();
      this.isLaunched = true;
      return result;
    } finally {
      this.isLaunching = false;
    }
  }

  /**
   * Internal connection implementation
   */
  async _doConnect() {
    const { host, port } = this.options;
    
    console.log(`[ExtensionLauncher] Connecting to CDP Bridge at ${host}:${port}...`);
    
    // Wait for bridge to be available
    try {
      const versionInfo = await waitForBridge(host, port, 10000);
      console.log(`[ExtensionLauncher] Bridge found: ${versionInfo.Browser}`);
    } catch (err) {
      throw new Error(
        `CDP Bridge not available. Make sure:\n` +
        `1. The Reverser CDP Bridge extension is installed\n` +
        `2. The native messaging host is registered (run: node extension/install.js <ext-id>)\n` +
        `3. You've clicked the extension icon to activate it\n` +
        `Original error: ${err.message}`
      );
    }
    
    // Get list of available targets
    let targets;
    try {
      targets = await CDP.List({ host, port });
    } catch (err) {
      throw new Error(`Failed to list targets: ${err.message}`);
    }
    
    if (!targets || targets.length === 0) {
      throw new Error('No browser tabs available. Open a tab in your browser first.');
    }
    
    // Filter for actual pages and ignore extension internals/service workers
    const pages = targets.filter(t => 
      t.type === 'page' && 
      !t.url.startsWith('chrome-extension://') && 
      !t.url.startsWith('chrome://')
    );
    
    // Pick the best target:
    const target = pages[0] || targets.find(t => t.type === 'page') || targets[0];
    
    // Connect to the target
    try {
      this.client = await CDP({
        host,
        port,
        target: target.id
      });
    } catch (err) {
      // Clean up the error message if it's the protocol error
      const msg = err.message.includes('protocol.domains') 
        ? 'CDP Protocol handshake failed (Schema.getDomains)' 
        : err.message;
      throw new Error(`Failed to connect to target ${target.id}: ${msg}`);
    }
    
    // Extract protocol domains
    const { Runtime, Page, Network, DOM, Emulation, Accessibility, Input, Browser } = this.client;
    
    this.protocol = {
      Runtime,
      Page,
      Network,
      DOM,
      Emulation,
      Accessibility,
      Input,
      Browser,
      client: this.client
    };

    // Enable required domains
    await Page.enable();
    await Network.enable();
    await Runtime.enable();
    await DOM.enable();
    
    try {
      await Accessibility.enable();
    } catch {
      // Accessibility might not be available through extension
      console.log('[ExtensionLauncher] Note: Accessibility domain not available');
    }
    
    // Inject stealth scripts
    try {
      await Page.addScriptToEvaluateOnNewDocument({
        source: `
          (() => {
            Object.defineProperty(navigator, 'webdriver', {
              get: () => false,
              configurable: true,
              enumerable: false
            });
            delete navigator.__proto__.webdriver;
          })();
        `
      });
    } catch {
      // Might fail if page already loaded, that's OK
    }

    // Initialize network recorder
    this.networkRecorder = new NetworkRecorder(this.client, this.options.networkRecorderOptions || {});
    this.networkRecorder.start();

    console.log('[ExtensionLauncher] Connected successfully');

    return {
      client: this.client,
      protocol: this.protocol,
      chrome: null // No Chrome process
    };
  }

  /**
   * Navigate to a URL
   */
  async navigate(url) {
    if (!this.protocol || !this.protocol.Page) {
      throw new Error('Not connected. Call ensureLaunched() first.');
    }

    const { Page } = this.protocol;
    const result = await Page.navigate({ url });
    await Page.loadEventFired();
    return result;
  }

  /**
   * Execute JavaScript in the page context
   */
  async evaluate(expression) {
    if (!this.protocol || !this.protocol.Runtime) {
      throw new Error('Not connected. Call ensureLaunched() first.');
    }

    const { Runtime } = this.protocol;
    const result = await Runtime.evaluate({ expression });
    
    if (result.exceptionDetails) {
      throw new Error(`JavaScript error: ${result.exceptionDetails.text}`);
    }
    
    return result.result;
  }

  /**
   * Get current page URL
   */
  async getCurrentUrl() {
    const result = await this.evaluate('window.location.href');
    return result.value;
  }

  /**
   * Get page title
   */
  async getTitle() {
    const result = await this.evaluate('document.title');
    return result.value;
  }

  /**
   * Take a screenshot
   */
  async screenshot(options = {}) {
    if (!this.protocol || !this.protocol.Page) {
      throw new Error('Not connected. Call ensureLaunched() first.');
    }

    const { Page } = this.protocol;
    const result = await Page.captureScreenshot({
      format: options.format || 'png',
      quality: options.quality,
      clip: options.clip
    });

    return Buffer.from(result.data, 'base64');
  }

  /**
   * Set viewport size
   */
  async setViewport(width, height) {
    if (!this.protocol || !this.protocol.Emulation) {
      throw new Error('Not connected. Call ensureLaunched() first.');
    }

    const { Emulation } = this.protocol;
    
    await Emulation.setDeviceMetricsOverride({
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false
    });
  }

  /**
   * Get the accessibility tree
   */
  async getAXTree() {
    if (!this.client) {
      throw new Error('Not connected. Call ensureLaunched() first.');
    }
    
    const { AXTreeBuilder } = require('./ax-tree.js');
    const builder = new AXTreeBuilder(this.client);
    await builder.build();
    return builder;
  }

  /**
   * Get network log
   */
  getNetworkLog() {
    if (!this.networkRecorder) {
      return {
        all: [],
        filtered: [],
        meta: {
          totalEntries: 0,
          filteredEntries: 0,
          totalSize: 0,
          isRecording: false,
          error: 'Network recorder not initialized'
        }
      };
    }
    return this.networkRecorder.getNetworkLog();
  }

  /**
   * Close connection (doesn't close the browser)
   */
  async close() {
    await this.cleanup();
  }

  /**
   * Cleanup resources
   */
  async cleanup() {
    try {
      if (this.networkRecorder) {
        this.networkRecorder.stop();
        this.networkRecorder.cleanup();
        this.networkRecorder = null;
      }
    } catch (error) {
      console.error('Error stopping network recorder:', error);
    }

    try {
      if (this.client) {
        await this.client.close();
        this.client = null;
        this.protocol = null;
      }
    } catch (error) {
      console.error('Error closing CDP client:', error);
    }
    
    this.isLaunched = false;
  }
}

export default ExtensionLauncher;
