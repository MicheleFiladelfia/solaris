// GPU benchmark and image-regression harness (headless Chrome over CDP, no dependencies).
//
//   node tools/bench.mjs --a before.html --b index.html --poses saturnclose,earthclose
//   node tools/bench.mjs --b index.html --poses ringclose --passes      (cost of every pass)
//   node tools/bench.mjs --a before.html --b index.html --stills out/   (PNG pairs to compare)
//
// Two builds are measured in alternation in the same browser, because the GPU
// clock drifts: only the minimum of interleaved runs is comparable, and only
// between builds measured on the same machine.
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { extraChromeFlags, findChrome } from './chrome.mjs';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const flag = (k) => process.argv.includes('--' + k);
const BUILDS = [['A', arg('a', '')], ['B', arg('b', '')]].filter(([, f]) => f);
if (!BUILDS.length) { console.error('Usage: node tools/bench.mjs [--a old.html] --b new.html [--poses a,b] [--passes] [--stills dir] [--rounds 4] [--frames 24] [--w 1600 --h 900] [--query q=high] [--limit seconds]'); process.exit(2); }
/** Split on the commas outside parentheses: a pose may be a JS call. */
function splitPoses(list) {
  const poses = [''];
  let depth = 0;
  for (const c of list) {
    if (c === ',' && !depth) { poses.push(''); continue; }
    depth += c === '(' ? 1 : c === ')' ? -1 : 0;
    poses[poses.length - 1] += c;
  }
  return poses.filter(Boolean);
}
const POSES = splitPoses(arg('poses', 'saturnclose,ringclose,earthclose,jupiterclose'));
const W = +arg('w', 1600), H = +arg('h', 900);
const ROUNDS = +arg('rounds', 4), FRAMES = +arg('frames', 24);
const STILLS = arg('stills', '');
const QUERY = arg('query', '');
const LIMIT = +arg('limit', 90);
const PASSES = arg('only', 'nosky,nostars,nobody,noglow,noring,noringpart,noorbit,nobelt,nomarker,nohiz,nobloom').split(',');
const PORT = 9900 + (process.pid % 90);
const USER_DIR = path.join(os.tmpdir(), `solaris-bench-${process.pid}`);
const CHROME = findChrome();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${USER_DIR}`,
  '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--allow-file-access-from-files',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
  '--enable-dawn-features=allow_unsafe_apis', '--disable-dawn-features=timestamp_quantization',
  `--window-size=${W},${H}`, '--force-device-scale-factor=1', ...extraChromeFlags(), 'about:blank'], { stdio: 'ignore' });
const cleanup = () => { try { chrome.kill('SIGTERM'); } catch {} try { rmSync(USER_DIR, { recursive: true, force: true }); } catch {} };
process.on('exit', cleanup);
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(130));

let version;
for (let i = 0; i < 100 && !version; i++) {
  try { version = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); } catch { await sleep(100); }
}
const ws = new WebSocket(version.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let id = 0;
let errors = 0;
const pending = new Map();
const names = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); return; }
  const who = names.get(m.sessionId) || '?';
  if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'warning')) { errors++; console.log(`  [${who}]`, m.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 1500)); }
  if (m.method === 'Runtime.exceptionThrown') { errors++; console.log(`  [${who} EXC]`, (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).slice(0, 800)); }
};
const send = (method, params = {}, sessionId) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });

// Never hang: a build that fails to start or a lost GPU ends the run.
setTimeout(() => { console.error(`timed out after ${LIMIT} s`); process.exit(3); }, LIMIT * 1000).unref();

const pages = [];
for (const [label, file] of BUILDS) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', newWindow: true });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  names.set(sessionId, label);
  const S = (m, p) => send(m, p, sessionId);
  await S('Page.enable'); await S('Runtime.enable');
  await S('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await S('Page.navigate', { url: `${pathToFileURL(path.resolve(file)).href}?shot=1&perf=1&q=high${QUERY ? '&' + QUERY : ''}` });
  const ev = async (expression) => {
    const r = await S('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  };
  const started = Date.now();
  while (!await ev('window.__ready === true').catch(() => false)) await sleep(100);
  console.log(`${label}: ${file} ready in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  // requestAnimationFrame only runs in the front window
  pages.push({ label, ev, front: () => S('Page.bringToFront') });
}

// A pose is a SHOT_POSES name, `tour:t`, or a JS expression such as
// __place('saturn',1,0,0.2), taken at a fixed date so that both builds see the same
// sky, and twice because light time settles only once the camera is there.
const setPose = (page, pose) => page.ev(pose.includes('(')
  ? `(window.__day('2031-04-01T00:00Z'), ${pose}, window.__day('2031-04-01T00:00Z'), ${pose}, 1)`
  : `window.__shot(${JSON.stringify(pose)})`);
const fmt = (x) => x.toFixed(2).padStart(7);
const summary = [];
if (STILLS) mkdirSync(STILLS, { recursive: true });
for (const pose of POSES) {
  for (const page of pages) { await page.front(); await setPose(page, pose); }
  const slug = pose.replace(/[^\w.-]+/g, '_').slice(0, 80);
  if (STILLS) {
    for (const page of pages) {
      await page.front();
      writeFileSync(path.join(STILLS, `${slug}.${page.label}.png`), Buffer.from(await page.ev('window.__anim(40), window.__still()'), 'base64'));
    }
  }
  if (ROUNDS) {
    const best = pages.map(() => ({ scene: Infinity, total: Infinity, cpu: Infinity }));
    for (let r = 0; r < ROUNDS; r++) {
      for (let p = 0; p < pages.length; p++) {
        await pages[p].front();
        const s = await pages[p].ev(`window.__bench(${FRAMES})`);
        for (const k of ['scene', 'total', 'cpu']) best[p][k] = Math.min(best[p][k], k === 'cpu' ? s[k].med : s[k].min);
      }
    }
    summary.push([pose, best]);
    console.log(slug.padEnd(28), best.map((b, p) => `${pages[p].label}: scene${fmt(b.scene)} frame${fmt(b.total)} cpu${fmt(b.cpu)}`).join('  |  '),
      best.length > 1 ? ` ${((1 - best[1].total / best[0].total) * 100).toFixed(0)}%` : '');
    if (flag('passes')) {
      const page = pages[pages.length - 1];
      const cost = [];
      for (const name of PASSES) {
        await page.ev(`window.__dbgPasses('${name}')`);
        let total = Infinity;
        for (let r = 0; r < 2; r++) total = Math.min(total, (await page.ev(`window.__bench(${FRAMES})`)).total.min);
        cost.push(`${name.slice(2)} ${(best[best.length - 1].total - total).toFixed(2)}`);
      }
      await page.ev('window.__dbgPasses()');
      console.log('    ', cost.join(' · '));
    }
  }
}
if (summary.length > 1 && pages.length > 1) {
  const sum = (p) => summary.reduce((s, [, b]) => s + b[p].total, 0);
  console.log(`\nframe total over ${summary.length} views: A ${sum(0).toFixed(1)} ms, B ${sum(1).toFixed(1)} ms (${((1 - sum(1) / sum(0)) * 100).toFixed(1)}% less)`);
}
ws.close();
process.exit(errors ? 1 : 0);
