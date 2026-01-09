import { createRequire } from 'module';
import net from 'net';
import fs from 'fs';
import os from 'os';
import path from 'path';
const require = createRequire(import.meta.url);
const chromeLauncher = require('chrome-launcher');
const CDP = require('chrome-remote-interface');
const { AXTreeBuilder } = require('./ax-tree.js');
const { execSync, spawn } = require('child_process');
const http = require('http');
import { NetworkRecorder } from './network-recorder.js';

function isHeadlessUserAgent(userAgent) {
  if (!userAgent || typeof userAgent !== 'string') return false;
  return /HeadlessChrome/i.test(userAgent);
}

function isPortOpen(host, port, timeoutMs = 300) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    let settled = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      try { socket.destroy(); } catch {}
      resolve(result);
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

async function findAvailablePort(host, startPort, attempts = 20) {
  const base = Math.max(1, Number(startPort) || 1);
  for (let i = 0; i < attempts; i += 1) {
    const candidate = base + i;
    const open = await isPortOpen(host, candidate);
    if (!open) return candidate;
  }
  throw new Error(`No available port found starting at ${base}.`);
}

/**
 * Base browser launcher that connects with Chrome DevTools Protocol (CDP)
 * using chrome-launcher and chrome-remote-interface
 */
export class BrowserLauncher {
  constructor(options = {}) {
    const defaultFlags = [
      '--remote-allow-origins=*', // Required for some CDP connection setups
      '--no-first-run',           // Skip first-run welcome and sign-in
      '--no-default-browser-check', // Don't ask to be default browser
      '--disable-infobars',       // Hide "Chrome is being controlled" notice
      '--disable-notifications',  // Block web notifications
      '--disable-popup-blocking', // Allow popups
      '--window-size=1920,1080',
      '--disable-blink-features=AutomationControlled', // Hide automation indicators
    ];
    
    // Merge provided flags with default flags
    const providedFlags = options.chromeFlags || [];
    const mergedFlags = [...defaultFlags, ...providedFlags];
    
    // Forced non-headless as per requirements
    const headless = false;

    // Safety net: strip any headless flags
    const finalFlags = mergedFlags.filter((flag) => !(typeof flag === 'string' && flag.includes('--headless')));

    // Headed sessions should not attach to an existing instance by default.
    const reuseExisting =
      options.reuseExisting !== undefined ? options.reuseExisting : false;

    this.options = {
      ...options,
      chromeFlags: finalFlags,
      headless,
      reuseExisting,
      port: options.port || 9222,
      host: options.host || '127.0.0.1', // Force IPv4 to avoid Node 17+ localhost/::1 issues
    };
    
    this.chrome = null;
    this.client = null;
    this.protocol = null;
    this.networkRecorder = null;
    
    this.isLaunching = false;
    this.isLaunched = false;
  }

  /**
   * Ensures the browser is launched. If it's already launched or launching,
   * it waits/returns immediately.
   */
  async ensureLaunched() {
    if (this.isLaunched) return { client: this.client, protocol: this.protocol, chrome: this.chrome };
    if (this.isLaunching) {
      while (this.isLaunching) {
        await new Promise(r => setTimeout(r, 100));
      }
      return { client: this.client, protocol: this.protocol, chrome: this.chrome };
    }

    this.isLaunching = true;
    try {
      const result = await this._doLaunch();
      this.isLaunched = true;
      return result;
    } finally {
      this.isLaunching = false;
    }
  }

  /**
   * Internal launch implementation
   */
  async _doLaunch() {
    try {
      // Add window-size flag to match viewport (only in non-headless mode)
      const viewportWidth = this.options.viewportWidth || 1920;
      const viewportHeight = this.options.viewportHeight || 1080;
      const chromeFlags = [...this.options.chromeFlags];
      const isHeadless = this.options.headless;

      if (this.options.profileId) {
        chromeFlags.push(`--profile-directory=${this.options.profileId}`);
      }
      
      // Add window-size flag if not headless (headless doesn't support window size)
      if (!isHeadless) {
        chromeFlags.push(`--window-size=${viewportWidth},${viewportHeight}`);
        chromeFlags.push('--start-maximized');
      }
      
      const requestedPort = this.options.port;
      let existingVersion = null;
      try {
        existingVersion = await CDP.Version({ host: this.options.host, port: requestedPort });
      } catch {
        existingVersion = null;
      }

      const reuseExisting = this.options.reuseExisting !== false;
      const existingHeadless = isHeadlessUserAgent(existingVersion?.userAgent);
      const canAttach =
        !!existingVersion &&
        reuseExisting &&
        (isHeadless ? existingHeadless : !existingHeadless);

      if (canAttach) {
        if (process.env.SPYR_CONCISE !== '1') console.log(`Found existing Chrome instance on port ${requestedPort}`);
        this.chrome = null; // We didn't launch it
        
        this.client = await CDP({
          host: this.options.host,
          port: requestedPort
        });

        const { Target } = this.client;
        const targetOptions = { url: 'about:blank' };
        if (!isHeadless) targetOptions.newWindow = true;
        const { targetId } = await Target.createTarget(targetOptions);
        if (!isHeadless && Target.activateTarget) {
          try { await Target.activateTarget({ targetId }); } catch {}
        }
        
        await this.client.close();
        this.client = await CDP({
          host: this.options.host,
          port: requestedPort,
          target: targetId
        });
        
        if (process.env.SPYR_CONCISE !== '1') console.log('Attached to existing Chrome instance');
      } else {
        const portInUse = existingVersion ? true : await isPortOpen(this.options.host, requestedPort);
        if (process.env.SPYR_CONCISE !== '1') {
          if (existingVersion) {
            const reason = !reuseExisting
              ? 'reuse disabled'
              : (isHeadless && !existingHeadless
                ? 'existing instance is headed'
                : (existingHeadless && !isHeadless ? 'existing instance is headless' : 'reuse conditions not met'));
            console.log(`Found existing Chrome on port ${requestedPort} (${reason}); launching a new instance instead.`);
          } else if (portInUse) {
            console.log(`Port ${requestedPort} is in use; launching a new instance on another port...`);
          } else {
            console.log(`No existing Chrome on port ${requestedPort}, launching new instance...`);
          }
        }

        if (portInUse) {
          const nextPort = await findAvailablePort(this.options.host, requestedPort + 1, 20);
          this.options.port = nextPort;
          if (process.env.SPYR_CONCISE !== '1') console.log(`Using debugging port ${nextPort}.`);
        }

        const finalFlags = [...chromeFlags];

        if (process.env.SPYR_CONCISE !== '1') console.log(`Debug: Launching with flags: ${JSON.stringify(finalFlags)}`);

        const formatStderrTail = (lines) => {
          if (!Array.isArray(lines) || lines.length === 0) return '';
          return `\nChrome stderr (tail):\n${lines.map((l) => `  ${l}`).join('\n')}`;
        };

        const launchOnce = async () => {
          if (process.env.SPYR_CONCISE !== '1') console.log('Using manual spawn for full control over connection polling...');
          
          // 1. Find Chrome Path
          let chromePath = this.options.chromePath;
          if (!chromePath) {
             const installations = chromeLauncher.Launcher.getInstallations();
             if (installations && installations.length > 0) {
               chromePath = installations[0];
             } else {
               // Fallback for Windows common paths
               chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'; 
             }
          }
          const hidePaths = process.env.SPYR_HIDE_PATHS === '1';
          if (!hidePaths) {
            console.log(`Chrome path: ${chromePath}`);
          }

          // 2. Build Arguments
          const args = [
            `--remote-debugging-port=${this.options.port}`,
            ...finalFlags
          ];
          
          // Use key=value format for user-data-dir. Node spawn handles the escaping of spaces in the value.
          if (this.options.userDataDir) {
            args.push(`--user-data-dir=${this.options.userDataDir}`);
          }
          
          if (!hidePaths && process.env.SPYR_CONCISE !== '1') {
            console.log(`Spawning Chrome with args: ${JSON.stringify(args)}`);
          } else if (process.env.SPYR_CONCISE !== '1') {
            console.log('Spawning Chrome instance...');
          }

          // 3. Spawn
          const chromeProcess = spawn(chromePath, args, { 
            detached: true,
            stdio: ['ignore', 'ignore', 'pipe'] 
          });

          const stderrLines = [];
          if (chromeProcess.stderr) {
            chromeProcess.stderr.on('data', (chunk) => {
              const text = String(chunk ?? '').replace(/\r/g, '');
              for (const line of text.split('\n')) {
                const trimmed = line.trimEnd();
                if (!trimmed) continue;
                stderrLines.push(trimmed);
                if (stderrLines.length > 20) stderrLines.shift();
              }
            });
          }
          
          chromeProcess.on('error', (err) => {
            console.error('Failed to start Chrome process:', err);
          });
          chromeProcess.unref();
          
          this.chrome = {
            process: chromeProcess,
            port: this.options.port,
            kill: async () => {
              try {
                process.kill(chromeProcess.pid);
              } catch (e) {
                // Ignore if already dead
              }
            }
          };
          
          if (!hidePaths && process.env.SPYR_CONCISE !== '1') {
            console.log(`Chrome process spawned (PID ${chromeProcess.pid}). Waiting for connection on 127.0.0.1:${this.options.port}...`);
          } else if (process.env.SPYR_CONCISE !== '1') {
            console.log(`Chrome process spawned (PID ${chromeProcess.pid}). Waiting for connection...`);
          }

          // 4. Poll for readiness (Explicitly 127.0.0.1)
          const checkConnection = () => {
            return new Promise((resolve, reject) => {
              const req = http.get({
                host: '127.0.0.1',
                port: this.options.port,
                path: '/json/version'
              }, (res) => {
                res.on('data', () => {}); // Consume
                res.on('end', () => resolve(true));
              });
              
              req.on('error', () => resolve(false));
              req.end();
            });
          };

          let attempts = 0;
          let connected = false;
          while (attempts < 20) { // 10 seconds (20 * 500ms)
            if (chromeProcess.exitCode !== null) {
              throw new Error(
                `Chrome process exited immediately with code ${chromeProcess.exitCode}. ` +
                `This often means the user data directory is locked or flags are invalid.` +
                formatStderrTail(stderrLines)
              );
            }
            connected = await checkConnection();
            if (connected) break;
            await new Promise(r => setTimeout(r, 500));
            attempts++;
            if (attempts % 2 === 0 && process.env.SPYR_CONCISE !== '1') process.stdout.write('.'); // progress dots
          }
          if (process.env.SPYR_CONCISE !== '1') console.log(''); // newline

          if (!connected) {
             throw new Error(
               `Timed out waiting for Chrome to accept connections on 127.0.0.1:${this.options.port}. ` +
               `This is commonly caused by a locked user data dir or a security/policy block.` +
               formatStderrTail(stderrLines)
             );
          }

          return { chromePath, stderrLines };
          
        };

        // Manual Launch Implementation to avoid chrome-launcher's localhost polling issues
        try {
          await launchOnce();
        } catch (launchErr) {
          const msg = String(launchErr?.message || launchErr);
          const shouldRetry = !isHeadless && !this.options._retriedWithTempProfile && msg.includes('Timed out waiting for Chrome to accept connections');
          if (shouldRetry) {
            this.options._retriedWithTempProfile = true;
            const tempProfile = path.join(os.tmpdir(), `spyr-chrome-${Date.now()}`);
            try { fs.mkdirSync(tempProfile, { recursive: true }); } catch {}
            this.options.userDataDir = tempProfile;

            const nextPort = await findAvailablePort(this.options.host, (Number(this.options.port) || 9222) + 1, 40);
            this.options.port = nextPort;

            try {
              await launchOnce();
            } catch (retryErr) {
              console.error('Manual launch error:', retryErr);
              throw retryErr;
            }
          }

          console.error('Manual launch error:', launchErr);
          throw launchErr;
        }
        if (process.env.SPYR_CONCISE !== '1') console.log(`Chrome launched on port ${this.chrome.port}`);

        // Check if the process is actually still alive (detect hand-off to existing instance)
        if (this.chrome.process && this.chrome.process.exitCode !== null) {
          const code = this.chrome.process.exitCode;
          throw new Error(`Chrome process exited immediately with code ${code}. This usually means the browser data directory is already in use by another Chrome instance. Please close all Chrome windows or start Chrome with --remote-debugging-port=${this.options.port}.`);
        }

        try {
          this.client = await CDP({
            host: this.options.host,
            port: this.chrome.port
          });
        } catch (cdpErr) {
          if (cdpErr.code === 'ECONNREFUSED' || cdpErr.message.includes('ECONNREFUSED')) {
            throw new Error(`Failed to connect to Chrome on port ${this.chrome.port}. If you are using a custom profile, ensure no other Chrome windows are using it, or that they were started with --remote-debugging-port=${this.chrome.port}.`);
          }
          throw cdpErr;
        }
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
      await Accessibility.enable();
      
      // Inject scripts to hide automation indicators
      const scriptSource = `
        (() => {
          // Hide webdriver property - return false
          Object.defineProperty(navigator, 'webdriver', {
            get: () => false,
            configurable: true,
            enumerable: false
          });
          
          // Remove webdriver from prototype chain
          delete navigator.__proto__.webdriver;
          
          // Hide automation-controlled flag
          Object.defineProperty(navigator, 'automationControlled', {
            get: () => false,
            configurable: true,
            enumerable: false
          });
        })();
      `;
      
      await Page.addScriptToEvaluateOnNewDocument({
        source: scriptSource
      });
      

      // Initialize and start network recorder
      this.networkRecorder = new NetworkRecorder(this.client, this.options.networkRecorderOptions || {});
      this.networkRecorder.start();

      if (process.env.SPYR_CONCISE !== '1') console.log('CDP connection established successfully');

      return {
        client: this.client,
        protocol: this.protocol,
        chrome: this.chrome
      };
    } catch (error) {
      console.error('Failed to launch browser (full):', error);
      await this.cleanup();
      throw error;
    }
  }

  /**
   * Closes CDP connection and kills Chrome process
   */
  async close() {
    await this.cleanup();
  }

  /**
   * Internal cleanup method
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

    try {
      if (this.chrome) {
        if (this.chrome.process && !this.chrome.process.killed) {
          // Try graceful shutdown first
          try {
            this.chrome.process.kill('SIGTERM');
            await new Promise(resolve => setTimeout(resolve, 1000));
          } catch (e) {
            // Ignore
          }
          
          // Force kill if still running
          if (!this.chrome.process.killed) {
            try {
              this.chrome.process.kill('SIGKILL');
            } catch (e) {
              // Ignore
            }
          }
        }
        
        // Also call the kill method if it exists
        if (typeof this.chrome.kill === 'function') {
          await this.chrome.kill();
        }
        
        this.chrome = null;
      }
    } catch (error) {
      console.error('Error killing Chrome:', error);
      // Force kill process if it exists
      if (this.chrome && this.chrome.process) {
        try {
          this.chrome.process.kill('SIGKILL');
        } catch (e) {
          // Ignore
        }
      }
    }
  }

  /**
   * Navigate to a URL
   * @param {string} url - URL to navigate to
   * @returns {Promise<Object>} Navigation result
   */
  async navigate(url) {
    if (!this.protocol || !this.protocol.Page) {
      throw new Error('Browser not launched. Call launch() first.');
    }

    // Optionally clear network recorder on navigation (or keep for full session)
    // For now, we keep it to allow reverse-engineering workflows across pages
    // Uncomment the next line if you want to clear on each navigation:
    // if (this.networkRecorder) this.networkRecorder.clear();

    const { Page } = this.protocol;
    const result = await Page.navigate({ url });
    await Page.loadEventFired();
    return result;
  }

  /**
   * Execute JavaScript in the page context
   * @param {string} expression - JavaScript expression to execute
   * @returns {Promise<Object>} Execution result
   */
  async evaluate(expression) {
    if (!this.protocol || !this.protocol.Runtime) {
      throw new Error('Browser not launched. Call launch() first.');
    }

    const { Runtime } = this.protocol;
    const result = await Runtime.evaluate({ expression });
    
    if (result.exceptionDetails) {
      throw new Error(`JavaScript error: ${result.exceptionDetails.text}`);
    }
    
    return result.result;
  }

  /**
   * Get the current page URL
   * @returns {Promise<string>} Current URL
   */
  async getCurrentUrl() {
    if (!this.protocol || !this.protocol.Runtime) {
      throw new Error('Browser not launched. Call launch() first.');
    }

    const result = await this.evaluate('window.location.href');
    return result.value;
  }

  /**
   * Get page title
   * @returns {Promise<string>} Page title
   */
  async getTitle() {
    if (!this.protocol || !this.protocol.Runtime) {
      throw new Error('Browser not launched. Call launch() first.');
    }

    const result = await this.evaluate('document.title');
    return result.value;
  }

  /**
   * Take a screenshot
   * @param {Object} options - Screenshot options
   * @returns {Promise<Buffer>} Screenshot as buffer
   */
  async screenshot(options = {}) {
    if (!this.protocol || !this.protocol.Page) {
      throw new Error('Browser not launched. Call launch() first.');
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
   * Set viewport size and update browser window to match
   * @param {number} width - Viewport width
   * @param {number} height - Viewport height
   */
  async setViewport(width, height) {
    if (!this.protocol || !this.protocol.Emulation) {
      throw new Error('Browser not launched. Call launch() first.');
    }

    const { Emulation, Browser } = this.protocol;
    
    // Set viewport via Emulation domain
    await Emulation.setDeviceMetricsOverride({
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false
    });
    
    // Update browser window size to match viewport (only in non-headless mode)
    // Note: Window size is already set via --window-size flag at launch,
    // but we try to update it here in case viewport dimensions change
    try {
      if (Browser && Browser.getWindowForTarget && !this.options.headless) {
        // Try to get target ID from client
        const targetId = this.client.target?.id || null;
        
        if (targetId) {
          const { windowId } = await Browser.getWindowForTarget({ targetId });
          
          if (windowId) {
            await Browser.setWindowBounds({
              windowId,
              bounds: {
                width,
                height,
                windowState: 'normal'
              }
            });
          }
        }
      }
    } catch (err) {
      // Browser domain operations may fail - this is non-critical
      // The --window-size flag set at launch should handle initial sizing
    }
    
    // Store viewport size for future reference
    this.options.viewportWidth = width;
    this.options.viewportHeight = height;
  }

  /**
   * Get the accessibility tree
   * @returns {Promise<AXTreeBuilder>} Accessibility tree builder instance
   */
  async getAXTree() {
    if (!this.client) {
      throw new Error('Browser not launched. Call launch() first.');
    }
    const builder = new AXTreeBuilder(this.client);
    await builder.build();
    return builder;
  }

  /**
   * Get network log (HAR-like format)
   * @returns {Object} Network log with all, filtered, and meta properties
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
}

export default BrowserLauncher;
