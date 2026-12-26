// Validates every WGSL module the app compiles, without a GPU, with naga
// (https://github.com/gfx-rs/wgpu/tree/trunk/naga, `cargo install naga-cli`).
//   node tools/wgsl.mjs [--naga <path>] [--keep <dir>] [--source-only] [--verbose]
//
// The shader sources are JavaScript: shader-*.js build each module by
// concatenating literals and tables generated from the catalogue, and the
// quality preset changes a few constants. So the modules are assembled the way
// the page does it: the files are evaluated in build order in a VM with small
// browser stubs, once per quality preset and sample count, both as written and
// as build.mjs minifies them. Pipelines specialised per kind (sceneVariant())
// are checked with the same override constants buildSceneVariant() passes,
// one per class of world in BODY. Identical modules are validated once.
//
// naga is not Chrome's compiler (Tint). Messages that are naga limitations and
// not errors of the WGSL specification are listed in ALLOW below, each with
// the reason; anything else fails the check. naga does not enforce the
// uniformity of derivatives in fragment shaders (textureSample, dpdx after a
// non-uniform branch or discard), so Tint can still report what passes here.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { minifyWgslLiterals } from '../source/wgsl-minify.mjs';

const HELP = `Usage: node tools/wgsl.mjs [options]

  --naga <path>     naga executable (default: $NAGA, then naga on PATH, then ~/.cargo/bin/naga)
  --keep <dir>      write the modules to <dir> and keep them
  --source-only     skip the minified form that build.mjs ships
  --verbose         list every module checked
  --help            show this help

Install naga with: cargo install naga-cli --version 31.0.1 --locked
`;
const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) { console.log(HELP); process.exit(0); }
const arg = (k) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : undefined; };
const VERBOSE = args.includes('--verbose');
const FORMS = args.includes('--source-only') ? ['source'] : ['source', 'minified'];

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = path.join(root, 'source', 'src');

// ---------------------------------------------------------------------------
// The modules. Every name is a W_* constant; `+` joins them as the host code
// does. `scene` is the index of a shader specialised per kind (sceneVariant()).
// Kept in step with gpu-pipelines.js, surface-bake.js and field-bake.js: the
// check fails if those files use a W_* constant that is not listed here.
// ---------------------------------------------------------------------------
const MODULES = [
  { code: ['W_BODY'], scene: 0 },
  { code: ['W_BODY_EARTH'], scene: 1 },
  { code: ['W_BODY_GIANT'], scene: 2 },
  { code: ['W_GLOW'], scene: 3 },
  { code: ['W_RING'] }, { code: ['W_SKY'] }, { code: ['W_STARS'] },
  { code: ['W_RINGNEAR'] }, { code: ['W_RINGPART'] }, { code: ['W_RINGPART_CULL'] }, { code: ['W_VELOCITY'] },
  { code: ['W_ORBIT'] }, { code: ['W_ORBIT_VELOCITY'] },
  { code: ['W_MIP'] }, { code: ['W_SKYBAKE_COMPUTE'] }, { code: ['W_SKY_MIP_COMPUTE'] },
  { code: ['W_BLIT'] }, { code: ['W_POST'] }, { code: ['W_TAA'] },
  { code: ['W_DEPTH_RESOLVE'] }, { code: ['W_DEPTH_RESOLVE_1X'] }, { code: ['W_SSAO'] },
  { code: ['W_BLOOM_PREFILTER_C'] }, { code: ['W_BLOOM_DOWN_C'] }, { code: ['W_BLOOM_UP_C'] }, { code: ['W_HISTOGRAM'] },
  { code: ['W_SUNVIS'] }, { code: ['W_HIZ_BUILD'] }, { code: ['W_NOOP'] }, { code: ['W_DISSOLVE'] },
  { code: ['W_BELT'] }, { code: ['W_MARK'] }, { code: ['W_BELT_VELOCITY'] }, { code: ['W_BELT_CULL'] }, { code: ['W_BELTNEAR'] },
  { code: ['W_BAKE'] },
  { code: ['W_BODY', 'W_FIELD_BAKE'] }, { code: ['W_BODY_EARTH', 'W_FIELD_BAKE'] }, { code: ['W_BODY_GIANT', 'W_FIELD_BAKE'] },
];
/** Files that create pipelines; every W_* they name must be covered above. */
const HOST_FILES = ['gpu-pipelines.js', 'surface-bake.js', 'field-bake.js'];

// Quality presets and sample counts that change the text of a module
// (RING_TAPS, RING_NEAR_GRID, AA in quality.js).
const CONFIGS = ['high', 'medium', 'low'].flatMap((q) => ['', '&msaa=4'].map((msaa) => `?q=${q}${msaa}`));

// ---------------------------------------------------------------------------
// naga limitations. Each entry: a pattern for the message, the modules it may
// appear in, and why it is not an error of the WGSL specification.
// ---------------------------------------------------------------------------
const ALLOW = [];

// ---------------------------------------------------------------------------
const naga = findNaga();
if (!naga) {
  console.error('naga not found. ' + HELP.slice(HELP.indexOf('Install')));
  process.exit(2);
}

const build = readFileSync(path.join(root, 'source', 'build.mjs'), 'utf8');
const filesStart = build.indexOf('const FILES');
const FILES = [...build.slice(filesStart, build.indexOf('];', filesStart)).matchAll(/'([\w.-]+\.js)'/g)].map((m) => m[1]);
// Everything up to the last shader file, without the three that need a real
// document or GPU (none of them feeds a shader), then the catalogue for BODY.
const BROWSER_ONLY = new Set(['app-state.js', 'dom.js', 'gpu.js']);
const lastShader = FILES.findLastIndex((f) => f.startsWith('shader-'));
const evaluated = [...FILES.slice(0, lastShader + 1).filter((f) => !BROWSER_ONLY.has(f)), 'bodies.js'];
const read = (file) => readFileSync(path.join(srcDir, file), 'utf8');
// Helpers of gpu-pipelines.js that decide a body's variant, taken verbatim.
const pipelines = read('gpu-pipelines.js');
const helper = (name) => {
  const line = pipelines.split('\n').find((l) => l.startsWith(`const ${name} = `));
  if (!line) throw new Error(`gpu-pipelines.js: ${name} not found`);
  return line;
};
const VARIANT_HELPERS = ['GLOW_VARIANT', 'isRegular', 'bodyShaderIndex'].map(helper).join('\n');

checkCoverage();

const jobs = new Map(); // hash of code and overrides -> { key, code, overrides, labels, name }
for (const form of FORMS) {
  for (const config of CONFIGS) {
    const { W, variants } = assemble(form, config);
    for (const mod of MODULES) {
      const code = mod.code.map((name) => {
        if (typeof W[name] !== 'string') throw new Error(`${name} is not defined by the shader sources`);
        return W[name];
      }).join('');
      const name = mod.code.join('+');
      addJob(code, '', `${form} ${config} ${name}`, name);
      if (mod.scene === undefined) continue;
      for (const v of variants.filter((x) => x.index === mod.scene)) addJob(code, v.overrides, `${form} ${config} ${name} ${v.label}`, name);
    }
  }
}

const tmp = arg('keep') ? path.resolve(arg('keep')) : mkdtempSync(path.join(os.tmpdir(), 'solaris-wgsl-'));
mkdirSync(tmp, { recursive: true });
let failures = 0;
let allowed = 0;
const allowedSeen = new Map();
await runAll([...jobs.values()], os.availableParallelism?.() || 4);
if (!arg('keep') && !failures) rmSync(tmp, { recursive: true, force: true });

for (const [reason, count] of allowedSeen) console.log(`allowed (${count}): ${reason}`);
console.log(`${jobs.size} distinct modules checked with naga, ${failures} failing${allowed ? `, ${allowed} allowed naga limitations` : ''}.`);
if (failures && !arg('keep')) console.log(`The modules are kept in ${tmp}`);
process.exit(failures ? 1 : 0);

// ---------------------------------------------------------------------------

function findNaga() {
  const chosen = arg('naga') || process.env.NAGA;
  const candidates = chosen ? [chosen] : ['naga', path.join(os.homedir(), '.cargo', 'bin', 'naga')];
  return candidates.find((bin) => spawnSync(bin, ['--version'], { stdio: 'ignore' }).status === 0) || null;
}

/** Fail when a host file builds a pipeline from a W_* constant missing from MODULES. */
function checkCoverage() {
  const listed = new Set(MODULES.flatMap((m) => m.code));
  const missing = [];
  for (const file of HOST_FILES) {
    for (const [name] of read(file).matchAll(/\bW_[A-Z0-9_]+\b/g)) {
      if (!listed.has(name)) missing.push(`${file}: ${name}`);
    }
  }
  if (missing.length) {
    console.error('Modules not covered by tools/wgsl.mjs (add them to MODULES):\n  ' + [...new Set(missing)].join('\n  '));
    process.exit(1);
  }
}

/** Evaluate the shader sources for one form and query string; return the W_* strings and the variants. */
function assemble(form, search) {
  const sources = evaluated.map((file) => (form === 'minified' ? minifyWgslLiterals(read(file)) : read(file)));
  const js = sources.join('\n');
  const names = [...new Set([...js.matchAll(/^const (W_[A-Z0-9_]+) =/gm)].map((m) => m[1]))];
  const storage = { getItem: () => null, setItem() {} };
  const context = vm.createContext({
    console, URL, URLSearchParams,
    location: { search, href: 'https://localhost/' + search },
    matchMedia: () => ({ matches: false }),
    navigator: { language: 'en-US', deviceMemory: 8 },
    localStorage: storage, sessionStorage: storage,
    window: {},
  });
  vm.runInContext(`${js}\n${VARIANT_HELPERS}
buildBodies();
globalThis.__out = { W: { ${names.join(', ')} }, variants: variantsOf(BODY) };
function variantsOf(bodies) {
  // The constants buildSceneVariant() passes, for every body and glow it may draw.
  const seen = new Map();
  const add = (index, body) => {
    const c = { KIND: body.kind, RINGLESS: body.ring ? 0 : 1, REGULAR: isRegular(body) ? 1 : 0 };
    const overrides = 'KIND=' + c.KIND + ',RINGLESS=' + c.RINGLESS + ',REGULAR=' + c.REGULAR;
    const key = index + ' ' + overrides;
    if (!seen.has(key)) seen.set(key, { index, overrides, label: overrides + ' (' + body.id + ')' });
  };
  for (const body of bodies) {
    add(bodyShaderIndex(body.kind), body);
    if (!body.probe && (body.kind === 0 || body.atmo || body.comet)) add(GLOW_VARIANT, body);
  }
  return [...seen.values()];
}`, context, { filename: 'shaders.js' });
  return context.__out;
}

function addJob(code, overrides, label, name) {
  const key = createHash('sha256').update(code).update('\0' + overrides).digest('hex').slice(0, 16);
  const job = jobs.get(key);
  if (job) { job.labels.push(label); return; }
  jobs.set(key, { key, code, overrides, labels: [label], name });
}

async function runAll(list, parallel) {
  let next = 0;
  const worker = async () => {
    while (next < list.length) await check(list[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(parallel, list.length) }, worker));
}

async function check(job) {
  const file = path.join(tmp, `${job.name.replace(/\W+/g, '_')}-${job.key}.wgsl`);
  writeFileSync(file, job.code);
  // Overrides are only applied when naga writes a backend, so a variant is
  // translated to SPIR-V, which validates the specialised module again.
  const argv = job.overrides ? ['--override', job.overrides, file, file.replace(/\.wgsl$/, '.spv')] : [file];
  const { status, output } = await run(naga, argv);
  if (VERBOSE) console.log(`${status ? 'FAIL' : 'ok  '} ${job.labels[0]}${job.labels.length > 1 ? ` (+${job.labels.length - 1})` : ''}`);
  if (status === 0) return;
  const rule = ALLOW.find((a) => a.pattern.test(output) && a.modules.includes(job.name));
  if (rule) {
    allowed++;
    allowedSeen.set(rule.reason, (allowedSeen.get(rule.reason) || 0) + 1);
    return;
  }
  failures++;
  console.log(`\nFAIL ${job.labels.join('\n     ')}\n  file: ${file}${job.overrides ? `\n  override: ${job.overrides}` : ''}`);
  // Minified modules are a few very long lines: clip them and show the spot.
  console.log(output.trim().split('\n').map((l) => '  ' + (l.length > 200 ? l.slice(0, 200) + ' …' : l)).join('\n'));
  const at = /\.wgsl:(\d+):(\d+)/.exec(output);
  if (at && job.code.split('\n')[at[1] - 1]?.length > 200) {
    const line = job.code.split('\n')[at[1] - 1];
    console.log(`  near: …${line.slice(Math.max(0, at[2] - 100), +at[2] + 60)}…`);
  }
  const hint = locate(job.code, output);
  if (hint) console.log(`  source: ${hint}`);
}

function run(bin, argv) {
  return new Promise((resolve) => {
    const child = spawn(bin, argv, { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (d) => { output += d; });
    child.stderr.on('data', (d) => { output += d; });
    child.on('error', (error) => resolve({ status: 1, output: String(error) }));
    child.on('close', (status) => resolve({ status, output }));
  });
}

/** Find the shader-*.js line that produced the first line naga points at. */
function locate(code, output) {
  const m = /\.wgsl:(\d+):\d+/.exec(output);
  if (!m) return '';
  const text = (code.split('\n')[+m[1] - 1] || '').trim();
  if (text.length < 8) return '';
  const hits = [];
  for (const file of FILES.filter((f) => f.startsWith('shader-'))) {
    read(file).split('\n').forEach((line, i) => { if (line.trim() === text) hits.push(`source/src/${file}:${i + 1}`); });
  }
  return hits.slice(0, 3).join(', ');
}
