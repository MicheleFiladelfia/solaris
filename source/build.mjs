import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { transformSync } from 'esbuild';

// Bundles src/*.js into one self-contained ../index.html.
//   npm run build            minified
//   npm run build:readable   unminified (debug)
//
// The source files share one scope on purpose: that is what lets the shipped
// artifact be a single classic <script> with no module loader, so it also
// works when index.html is opened directly from disk. The list below is the
// dependency order; each file is documented at the top with its single job.
const here = path.dirname(fileURLToPath(import.meta.url));
const FILES = [
  // --- foundations ---------------------------------------------------------
  'quality.js',       // device/quality gates (must run before any allocation)
  'constants.js',     // Earth radius, AU, speed of light
  'math.js',          // scalar + 3x3 orientation helpers
  'time.js',          // simulation clock and date formatting
  'kepler.js',        // Kepler solver and JPL element evaluator
  'lunar.js',         // truncated ELP2000/Meeus lunar theory
  'vsop87-data.js',   // truncated VSOP87D coefficients
  'vsop87.js',        // VSOP87D evaluator
  'moon-ephemeris.js',// Galilean satellite theory and sky-plane conversion
  'saturnian.js',    // Meeus Saturnian satellite theory
  'eclipse.js',      // Besselian-equivalent solar-eclipse predictor
  'data.js',          // physical constants and the world catalogue
  'events.js',        // astronomical event bookmarks
  'i18n.js',          // EN/IT dictionary
  'app-state.js',     // shared camera/view/time state
  'dom.js',           // DOM shell, loading bar, fatal-error UI
  'gpu.js',           // WebGPU device + pipeline factories
  // --- declarative world data ---------------------------------------------
  'landmap.js',       // generated Earth land mask
  'shader-lib.js',    // shared WGSL constants/noise/rings/quad
  'shader-sky.js',    // baked galaxy + point stars
  'shader-bodies.js', // world surfaces, glow, rings, ring particles
  'shader-post.js',   // bloom, mip chain, final composite
  'shader-scene.js',  // orbit lines, belts, markers
  'land.js',          // Earth land mask -> RGBA distance texture
  'bodies.js',        // world catalogue (BODY construction)
  'ephemeris.js',     // per-day positions, rotations, probes
  'body-pose.js',     // presentation framing for the camera
  'orbits.js',        // heliocentric + local moon orbit polylines
  'belts.js',         // main belt, Jupiter Trojans, Kuiper belt instances
  'stars.js',         // bright-star catalogue + synthetic sky
  'rings.js',         // ring-boulder instance data
  'audio.js',         // procedural ambience
  // --- GPU resources -------------------------------------------------------
  'gpu-buffers.js',   // scene/orbit/belt/marker buffers
  'gpu-textures.js',
  'surface-bake.js',  // baked cubemap of the focused static world  // land, galaxy, star textures
  'gpu-bindings.js',  // layouts and long-lived bind groups
  'gpu-pipelines.js', // every render pipeline
  'sky.js',           // one-time cubemap + mip bake
  // --- frame and interaction ----------------------------------------------
  'camera.js',        // pose, collision, fly-to, projections
  'scene-instances.js',// body/marker/caster instance records
  'scene-uniforms.js', // uniform block, exposure, sun visibility
  'render-targets.js',// textures, bloom chain, adaptive size
  'renderer.js',      // frame encoder (draw order)
  'labels.js',        // world labels
  'minimap.js',       // 2D orrery
  'hud.js',           // telemetry, info card, localization
  'panels.js',        // world picker and events popover
  'actions.js',       // multi-subsystem user commands
  'tour.js',          // cinematic tour (scripted camera shots)
  'keyboard.js',      // key commands + HUD button wiring
  'pointer.js',       // mouse look, drag/pinch, touch pad
  'menu.js',          // menu shell + pointer-lock lifecycle
  'input.js',         // installs all input listeners
  'shots.js',         // headless verification API
  'main.js',          // boot + frame loop
];
const readable = process.argv.includes('--readable');
const out = 'index.html';

let js = FILES.map((f) => readFileSync(path.join(here, 'src', f), 'utf8')).join('\n');
const tpl = readFileSync(path.join(here, 'template.html'), 'utf8');
const wrap = (body) => `(async()=>{${body}\n})().catch(e=>{console.error(e);if(e&&e.handled)return;document.body.className='l e';const s=document.getElementById('s');if(s)s.textContent=(e.cause?'':'Failed to start: ')+e.message});`;

let html;
if (readable) {
  html = tpl.replace('/*SCRIPT*/', () => wrap(js));
} else {
  const minWgsl = (s) => s.replace(/\/\/[^\n]*/g, '').replace(/\s+/g, ' ').replace(/ ?([{}()\[\];,:=+\-*\/<>&|!%@^~?]) ?/g, '$1').trim();
  js = js.replace(/\/\*wgsl\*\/`([^`]*)`/g, (_, w) => '`' + minWgsl(w) + '`');
  const code = transformSync(wrap(js), { minify: true, target: 'es2022', legalComments: 'none' }).code.trim();
  const css = (_, s) => '<style>' + transformSync(s, { loader: 'css', minify: true }).code.trim();
  html = tpl.replace(/<style>([^]*?)(?=<\/style>)/, css).replace(/>\s+</g, '><').replace('/*SCRIPT*/', () => code).replace(/<script>\s+/, '<script>').replace(/\s+<\/script>/, '</script>');
}
writeFileSync(path.join(here, '..', out), html);
const gz = gzipSync(Buffer.from(html), { level: 9 }).length;
console.log(`${out}: ${(html.length / 1024).toFixed(1)} kB${readable ? ' (readable)' : ''}, ${(gz / 1024).toFixed(1)} kB gzipped`);
