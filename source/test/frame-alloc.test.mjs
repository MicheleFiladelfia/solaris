// AGENTS.md rule 8: nothing is allocated in the frame loop. This scans the
// source of the functions that run on every frame for the constructs that
// allocate: `new`, array and object literals, closures, spreads, array
// destructuring (it runs the iterator protocol) and the copying array methods.
// Each function is read on its own, so a callee is checked only if it is
// listed too; one that needs to allocate on a cold path stays off the list.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');

const FRAME_FUNCTIONS = {
  'main.js': ['frame', 'updateWorldIfNeeded', 'followFocusedBody', 'updateExposure', 'updateSceneAudio',
    'updatePeripheralUI', 'trackFramePacing', 'probeGpuBacklog', 'gpuProbeDrained', 'updateDynamicDetail',
    'updateTourResolution', 'updateAdaptiveResolution'],
  'vsop87.js': ['vsop87Series'],
  'lunar.js': ['lunarSeries'],
  'moon-ephemeris.js': ['skyPlaneToEcliptic'],
  'math.js': ['iauPoleToEcliptic', 'eqBasis', 'bodyRotationMatrix', 'lockedRotationMatrix', 'orbitRotationMatrix', 'compressHeliocentricRadius'],
  'belts.js': ['mainBeltDensity', 'beltSwarmDensity'],
  'kepler.js': ['eccentricAnomaly', 'trueAnomalyOf', 'heliocentricPosition', 'hyperbolicPosition', 'moonOrbitOffset'],
  'ephemeris.js': ['updateMoonBodies', 'applyPlutoCharonBarycenter', 'positionProbeAtLagrangePoint', 'updateSpacecraft',
    'updateBodyOrientations', 'updateLightDelays', 'observerPositionAU', 'lightObserverMoved', 'placeUndelayedBodies', 'updateWorld'],
  'camera.js': ['updateCameraBasis', 'updateCamera', 'updateFreeFlightCamera', 'nearestSurface', 'ringAltitude',
    'pushCameraOutOfBodies', 'updateGlide', 'projectTo'],
  'scene-instances.js': ['writeBodyRecord', 'sortBodiesByDistance', 'uploadOpaqueBodies', 'uploadRingParticleUniforms',
    'collectGlowAndRingBodies', 'markerColorFor', 'uploadPlanetPoints', 'uploadMarkers', 'uploadShadowCasters',
    'uploadBeltNearUniforms', 'fillSceneBuffers', 'uploadVelocityBodies', 'frameMagnitude'],
  'scene-uniforms.js': ['bodyPhaseAngleFor', 'proximityBodyState', 'activeSystemFocus', 'exposureForBody',
    'computeExposureTarget', 'sunRingVisibility', 'writeRingPlaneUniform', 'sunLineTransmission',
    'computeSunScreenVisibility', 'updateOrbitInk', 'updateMoonOrbitGeometry', 'updateTaaUniforms', 'mapInkStrength',
    'updateNearPlane', 'writeOccluderUniform', 'updateFrameUniforms'],
  'gpu.js': ['submitEncoder', 'acquireTimestampSlot'],
  'gpu-buffers.js': ['writeVelocityBody'],
  'surface-bake.js': ['pickBakeTarget', 'updateSurfaceBake', 'writeSurfaceBakeUniforms'],
  'field-bake.js': ['pickFieldTarget', 'updateFieldBake', 'fieldSlotUniform'],
  'renderer.js': ['encodeSkyAndStars', 'encodeBodiesAndRings', 'encodeOrbitLines', 'encodeBeltsAndMarkers', 'encodeGlow',
    'encodeRingCull', 'encodeBeltCull', 'encodeVelocityPass', 'frameComputePass', 'endFrameComputePass',
    'encodeDepthResolve', 'encodeSunVisibility', 'encodeSSAO', 'encodeHiZ', 'encodeScenePass',
    'encodeBloomChain', 'canvasPassDescriptor', 'encodeComposite', 'renderFrame'],
  'labels.js': ['updateLabels', 'isLabelOccluded', 'overlapsPlacedLabel', 'hideLabel', 'labelBodyRadiusPx'],
  'minimap.js': ['drawMinimap', 'mapProject', 'drawMapOrbits', 'drawMapCameraCone', 'drawMapBody', 'drawMapLabel'],
};

const ALLOCATING = [
  [/\bnew\s+[A-Za-z_$]/, '`new`'],
  [/=>/, 'a closure'],
  [/\.\.\./, 'a spread'],
  [/\.(map|filter|slice|concat|forEach|reduce|flatMap|from|entries|keys|values)\(/, 'a copying array method'],
  [/(?:[=(,:?]|return)\s*\[/, 'an array literal'],
  [/(?:[=(,:?]|return)\s*\{/, 'an object literal'],
  [/\b(?:const|let|var)\s*\[/, 'array destructuring'],
  [/\bfor\s*\(\s*(?:const|let)\s*\[/, 'array destructuring'],
  [/console\.log/, 'console.log'],
];

/** Source of a top-level `function name(...) { ... }`, comments removed. */
function functionSource(file, text, name) {
  const start = text.search(new RegExp(`^(?:async )?function ${name}\\(`, 'm'));
  assert.ok(start >= 0, `${file}: function ${name} not found`);
  const end = text.indexOf('\n}\n', start);
  assert.ok(end > start, `${file}: end of ${name} not found`);
  return text.slice(start, end + 2)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1')
    // the parameter list may hold default values; only the body runs per frame
    .replace(/^[^{]*\{/, '{');
}

for (const [file, names] of Object.entries(FRAME_FUNCTIONS)) {
  test(`frame-loop functions of ${file} do not allocate`, () => {
    const text = readFileSync(path.join(src, file), 'utf8');
    for (const name of names) {
      const body = functionSource(file, text, name);
      for (const [pattern, what] of ALLOCATING) {
        const hit = body.match(pattern);
        assert.equal(hit, null, `${file}: ${name}() has ${what}: ...${hit && body.slice(Math.max(0, hit.index - 40), hit.index + 40)}...`);
      }
    }
  });
}

test('the scan sees the allocations it is meant to catch', () => {
  const sample = (body) => functionSource('sample', `function f(a = []) {\n${body}\n}\n`, 'f');
  const caught = (body) => ALLOCATING.some(([pattern]) => pattern.test(sample(body)));
  for (const body of ['const v = new Float64Array(3);', 'return [x, y];', 'out.push([a, b]);', 'const o = { a: 1 };',
    'list.map((x) => x);', 'f(...args);', 'const [a, b] = pair;', 'for (const [u, v] of pairs) g(u, v);',
    'return { x, y };', 'cb(() => 0);', 'const s = t.slice(1);']) {
    assert.ok(caught(body), `not caught: ${body}`);
  }
  for (const body of ['out[0] = a[1];', 'if (x) { y(); }', 'const s = `${a}px`;', 'g(a[0], b[1]);', '// new array\nx = 1;',
    'for (let i = 0; i < n; i++) { s += t[i]; }', 'return out;']) {
    assert.ok(!caught(body), `false positive: ${body}`);
  }
});
