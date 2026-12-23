// Path of the Chrome or Chromium the headless tools run, on any system.
// CHROME_PATH wins over the usual install locations.
import { existsSync } from 'node:fs';
import path from 'node:path';

const CANDIDATES = {
  darwin: [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ],
  win32: [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]
    .filter(Boolean).map((base) => path.join(base, 'Google/Chrome/Application/chrome.exe')),
}[process.platform] || [
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
];

export function findChrome() {
  const chrome = process.env.CHROME_PATH || CANDIDATES.find((p) => existsSync(p));
  if (chrome) return chrome;
  console.error('Chrome/Chromium not found. Set CHROME_PATH to the browser executable.');
  process.exit(2);
}
