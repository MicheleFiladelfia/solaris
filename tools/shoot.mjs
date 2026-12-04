// Headless-Chrome screenshot harness (CDP). No dependencies: Node's global WebSocket.
//   node tools/shoot.mjs --url "file://.../index.html?shot=1" --out shots --poses saturn,earth --w 1600 --h 900
// The page exposes window.__ready (bool) and window.__shot(name) -> Promise. Console + page errors are printed.
//
// Set CHROME_PATH if Chrome/Chromium is not in a standard location.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HELP = `Usage: node tools/shoot.mjs --url <url> [options]

  --url <url>       page to open (required; add ?shot=1 for the test mode)
  --out <dir>       screenshot directory (default: shots)
  --poses <list>    comma-separated pose names, e.g. saturn,earth,orrery
  --w, --h <px>     viewport size (default: 1600 x 900)
  --wait <ms>       settle time after each pose (default: 900)
  --q <preset>      high | medium | low
  --eval <js>       expression evaluated after the page is ready
  --novsync         disable Chrome frame-rate/vsync limits for profiling
  --help            show this help

Environment: CHROME_PATH=/path/to/chrome-or-chromium
`;
if (process.argv.includes('--help') || process.argv.includes('-h')) { console.log(HELP); process.exit(0); }
const NOVSYNC = process.argv.includes('--novsync');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL_ = arg('url');
if (!URL_) { console.error('Missing --url.\n\n' + HELP); process.exit(2); }
const OUT = arg('out', 'shots');
const POSES = (arg('poses', '') || '').split(',').filter(Boolean);
const W = +arg('w', 1600), H = +arg('h', 900);
if (!Number.isFinite(W) || !Number.isFinite(H) || W < 1 || H < 1) { console.error('Invalid --w/--h.'); process.exit(2); }
const PORT = 9500 + (process.pid % 400);
const WAIT = +arg('wait', 900);
const QUALITY = arg('q', '');
const EXTRA = arg('eval', '');
const USER_DIR = path.join(os.tmpdir(), `pi-shoot-${process.pid}-${PORT}`);
const CANDIDATES = process.platform === 'darwin' ? [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
] : process.platform === 'win32' ? [
  path.join(process.env.PROGRAMFILES || '', 'Google/Chrome/Application/chrome.exe'),
  path.join(process.env['PROGRAMFILES(X86)'] || '', 'Google/Chrome/Application/chrome.exe'),
  path.join(process.env.LOCALAPPDATA || '', 'Google/Chrome/Application/chrome.exe'),
] : [
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
];
const CHROME = process.env.CHROME_PATH || CANDIDATES.find((p) => p && existsSync(p));
if (!CHROME) {
  console.error('Chrome/Chromium not found. Set CHROME_PATH to the browser executable.\n\n' + HELP);
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let chrome = null;
let cleaned = false;
const cleanup = () => {
  if (cleaned) return;
  cleaned = true;
  try { chrome?.kill('SIGTERM'); } catch {}
  try { rmSync(USER_DIR, { recursive: true, force: true }); } catch {}
};
process.on('exit', cleanup);
process.on('SIGINT', () => { cleanup(); process.exit(130); });
process.on('SIGTERM', () => { cleanup(); process.exit(143); });

let fatal = null;
try {
  chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${USER_DIR}`,
    '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--allow-file-access-from-files',
    `--window-size=${W},${H}`, '--force-device-scale-factor=1',
    ...(NOVSYNC ? ['--disable-frame-rate-limit', '--disable-gpu-vsync'] : []),
    'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let chromeErr = '';
  chrome.on('error', (e) => { chromeErr += String(e); });
  chrome.stderr.on('data', (d) => { chromeErr += d; });

  async function waitPort() {
    for (let i = 0; i < 100; i++) {
      try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) return r.json(); } catch {}
      await sleep(100);
    }
    throw new Error('chrome did not open the debug port\n' + chromeErr);
  }
  const ver = await waitPort();
  const ws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pend = new Map();
  const logs = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); return; }
    if (m.method === 'Runtime.consoleAPICalled') { const s = m.params.args.map((a) => a.value ?? a.description ?? a.type).join(' '); logs.push(s); console.log('  [page]', s.slice(0, 2000)); }
    if (m.method === 'Runtime.exceptionThrown') { const d = m.params.exceptionDetails; const s = (d.exception?.description || d.text || '').split('\n').slice(0, 8).join('\n'); console.log('  [EXC]', s); logs.push('EXC ' + s); if (!fatal) fatal = s; }
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') console.log('  [log]', m.params.entry.text.slice(0, 600));
  };
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });

  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const S = (m, p) => send(m, p, sessionId);
  await S('Page.enable'); await S('Runtime.enable'); await S('Log.enable');
  await S('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  const url = URL_ + (QUALITY ? (URL_.includes('?') ? '&' : '?') + 'q=' + encodeURIComponent(QUALITY) : '');
  await S('Page.navigate', { url });

  const ev = async (expression, awaitPromise = true) => {
    const r = await S('Runtime.evaluate', { expression, awaitPromise, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  };
  // wait for the app to say it is ready
  for (let i = 0; i < 2400; i++) {
    const ok = await ev('window.__ready === true').catch(() => false);
    if (ok) break;
    if (i === 120) console.log('  ...still loading');
    if (fatal && i > 20) throw new Error('page raised an exception before ready:\n' + fatal);
    if (i === 2399) throw new Error('page never became ready\n' + logs.slice(-10).join('\n'));
    await sleep(100);
  }
  if (EXTRA) { console.log('  eval:', await ev(EXTRA).catch((e) => 'ERR ' + e.message)); }
  const shot = async (name) => {
    if (POSES.length || name) { await ev(`window.__shot(${JSON.stringify(name)})`); await sleep(WAIT); }
    const { data } = await S('Page.captureScreenshot', { format: 'png', optimizeForSpeed: false });
    const f = path.join(OUT, name ? `${name}.png` : 'shot.png');
    writeFileSync(f, Buffer.from(data, 'base64'));
    console.log('  wrote', f);
  };
  if (POSES.length) { for (const p of POSES) { console.log('pose', p); await shot(p); } } else await shot('');
  console.log(await ev('window.__info ? window.__info() : ""'));
  ws.close();
} catch (e) {
  console.error(e?.stack || e);
  fatal = fatal || String(e);
} finally {
  cleanup();
}
process.exit(fatal ? 1 : 0);
