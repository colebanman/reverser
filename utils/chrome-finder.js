import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const chromeLauncher = require('chrome-launcher');

export function findChromeProfiles() {
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) return [];
  const userDataDir = path.join(localAppData, 'Google', 'Chrome', 'User Data');
  if (!fs.existsSync(userDataDir)) return [];
  try {
    const entries = fs.readdirSync(userDataDir);
    return entries.filter(e => e === 'Default' || e.startsWith('Profile ')).map(e => ({ id: e, name: e, userDataDir, profileId: e }));
  } catch { return []; }
}

export function resolveChromePath(explicitPath) {
  if (explicitPath && fs.existsSync(explicitPath)) return explicitPath;
  try {
    const installations = chromeLauncher.Launcher.getInstallations();
    if (installations?.length > 0) return installations[0];
  } catch {}
  if (process.platform === 'win32') {
    const fallback = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
    if (fs.existsSync(fallback)) return fallback;
  }
  return null;
}
