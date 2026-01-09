#!/usr/bin/env node
/**
 * Reverser CDP Bridge - Installation Script
 * 
 * Registers the native messaging host with Chrome.
 * Run this after loading the extension to get the extension ID.
 * 
 * Usage:
 *   node install.js <extension-id>
 * 
 * Example:
 *   node install.js abcdefghijklmnopqrstuvwxyz123456
 */

import fs from 'fs';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const NATIVE_HOST_NAME = 'com.reverser.cdp';

function getExtensionId() {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.error('Usage: node install.js <extension-id>');
    console.error('');
    console.error('To get your extension ID:');
    console.error('1. Go to chrome://extensions');
    console.error('2. Enable "Developer mode"');
    console.error('3. Load the extension folder');
    console.error('4. Copy the extension ID shown');
    process.exit(1);
  }
  return args[0];
}

function getHostPath() {
  // Path to native-host.js
  const hostScript = path.join(__dirname, 'native-host.js');
  
  // On Windows, we need a batch wrapper
  if (process.platform === 'win32') {
    const batchPath = path.join(__dirname, 'native-host.bat');
    const nodePath = process.execPath;
    
    // Create batch file that runs node with the script
    const batchContent = `@echo off\r\n"${nodePath}" "${hostScript}" %*`;
    fs.writeFileSync(batchPath, batchContent);
    
    return batchPath;
  }
  
  // On Unix, make the script executable and return path
  try {
    fs.chmodSync(hostScript, 0o755);
  } catch {}
  
  return hostScript;
}

function getNativeHostManifestPath() {
  const platform = process.platform;
  const home = os.homedir();
  
  if (platform === 'win32') {
    // Windows: We'll use registry, but also create the JSON file
    return path.join(__dirname, `${NATIVE_HOST_NAME}.json`);
  } else if (platform === 'darwin') {
    // macOS
    return path.join(home, 'Library', 'Application Support', 'Google', 'Chrome', 'NativeMessagingHosts', `${NATIVE_HOST_NAME}.json`);
  } else {
    // Linux
    return path.join(home, '.config', 'google-chrome', 'NativeMessagingHosts', `${NATIVE_HOST_NAME}.json`);
  }
}

function createManifest(extensionId, hostPath) {
  return {
    name: NATIVE_HOST_NAME,
    description: 'Reverser CDP Bridge - Native Messaging Host',
    path: hostPath,
    type: 'stdio',
    allowed_origins: [
      `chrome-extension://${extensionId}/`
    ]
  };
}

function installWindows(manifestPath, manifest) {
  // Write manifest file
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  console.log(`Created manifest: ${manifestPath}`);
  
  // Add registry key
  const regKey = `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${NATIVE_HOST_NAME}`;
  
  try {
    // Delete existing key if present
    try {
      execSync(`reg delete "${regKey}" /f`, { stdio: 'ignore' });
    } catch {}
    
    // Add new key
    execSync(`reg add "${regKey}" /ve /t REG_SZ /d "${manifestPath}" /f`);
    console.log(`Added registry key: ${regKey}`);
  } catch (err) {
    console.error('Failed to add registry key:', err.message);
    console.error('');
    console.error('Try running as Administrator, or manually add:');
    console.error(`  Key: ${regKey}`);
    console.error(`  Value: ${manifestPath}`);
  }
}

function installUnix(manifestPath, manifest) {
  // Ensure directory exists
  const dir = path.dirname(manifestPath);
  fs.mkdirSync(dir, { recursive: true });
  
  // Write manifest
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  console.log(`Created manifest: ${manifestPath}`);
}

function main() {
  const extensionId = getExtensionId();
  console.log(`Installing native messaging host for extension: ${extensionId}`);
  console.log('');
  
  const hostPath = getHostPath();
  console.log(`Host executable: ${hostPath}`);
  
  const manifestPath = getNativeHostManifestPath();
  const manifest = createManifest(extensionId, hostPath);
  
  if (process.platform === 'win32') {
    installWindows(manifestPath, manifest);
  } else {
    installUnix(manifestPath, manifest);
  }
  
  console.log('');
  console.log('Installation complete!');
  console.log('');
  console.log('Next steps:');
  console.log('1. Restart Chrome completely');
  console.log('2. Click the extension icon to activate the bridge');
  console.log('3. Run your agent - it will connect to ws://127.0.0.1:9222');
}

main();
