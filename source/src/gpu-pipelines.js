// ============================================================================
// gpu-pipelines.js — every render pipeline in one place.
// Each helper owns one pass family; ring-particle groups are created with
// their pipeline because each planet needs its own instance buffer.
// ============================================================================

let bodyPipeline;
let bodyEarthPipeline;
let bodyGiantPipeline;
let glowPipeline;
let ringPipeline;
let thinRingPipeline;
let skyPipeline;
let starPipeline;
let ringParticlePipeline;
let ringNearFarPipeline;
let ringNearPipeline;
let ringCullPipeline;
let orbitPipeline;
let orbitVelocityPipeline;
let beltPipeline;
let beltNearFarPipeline;
let beltNearPipeline;
let beltCullPipeline;
let beltVelocityPipeline;
let markerPipeline;

let skyBakeComputePipeline;
let mipPipeline;
let skyMipComputePipeline;
let landMipPipeline;
let mipSampler;
let landMipSampler;

let blitShaderModule;
let blitSampler;
let prefilterPipeline;
let downsamplePipeline;
let upsamplePipeline;
let postPipeline;
let depthResolvePipeline;
let depthResolve1xPipeline;
let ssaoPipeline;
let bloomPrefilterCompute;
let bloomDownCompute;
let histogramPipeline;
let hiZPipeline;
let sunVisPipeline;
let noopPipeline;
let taaPipeline;
let velocityPipeline;
let copyPipeline;
let dissolvePipeline;

const ringGroups = [];

// ---------------------------------------------------------------------------
// Specialised variants. The generic body and glow shaders carry the code of
// every world; a GPU sizes a thread's registers for the worst path, so Mars
// paid for Venus, Io and the Sun. A variant fixes the class of world as a
// pipeline constant: same source, same image, far less program. It is compiled
// off the main thread when a world first grows past a few pixels, and the
// generic pipeline draws it until then.
// ---------------------------------------------------------------------------
const GLOW_VARIANT = 3;
const BODY_VARIANT_OPTIONS = { topology: 'triangle-strip', blend: PREMULTIPLIED_BLEND };
const SCENE_VARIANT_OPTIONS = [
  BODY_VARIANT_OPTIONS, BODY_VARIANT_OPTIONS, BODY_VARIANT_OPTIONS,
  { topology: 'triangle-strip', blend: ADDITIVE_BLEND, noWrite: true },
];
const VARIANT_MIN_ANGLE = 0.004;
let sceneVariantModules = [];
const sceneVariants = new Map();
const sceneVariantsPending = new Set();
/**
 * True where building a pipeline holds up the GPU queue. Firefox does it on the
 * thread that runs the queue: each world froze the picture the first
 * time (the system caches the result), Chrome builds them beside it. Null until
 * a real compile has been timed: a cached one is too quick to tell.
 */
let compilesStall = null;

/** Register a pipeline being built and notice whether the queue waited for it. */
function trackCompile(pending) {
  const started = performance.now();
  let queueMs = Infinity;
  sceneVariantsPending.add(pending);
  gpuQueue.onSubmittedWorkDone().then(() => { queueMs = performance.now() - started; }).catch(() => {});
  pending.then(() => {
    sceneVariantsPending.delete(pending);
    const took = performance.now() - started;
    if (took > 100) compilesStall = queueMs > took * 0.8;
  });
}

const isRegular = (body) => !!body.ring || (!body.shape && !body.comet);
/** Cache key of `body` in shader `index` (0-2 bodies, 3 glow). */
const sceneVariantKey = (index, body) => (body.kind * 4 + (body.ring ? 0 : 2) + (isRegular(body) ? 1 : 0)) * 4 + index;

/** Compile the variant of `body` in shader `index`, once. */
function buildSceneVariant(index, body) {
  const key = sceneVariantKey(index, body);
  if (sceneVariants.has(key) || isDebugPassEnabled('novariant')) return;
  sceneVariants.set(key, null);
  const constants = { KIND: body.kind, RINGLESS: body.ring ? 0 : 1, REGULAR: isRegular(body) ? 1 : 0 };
  trackCompile(device.createRenderPipelineAsync(scenePipelineDescriptor(
    sceneVariantModules[index], 'vs', 'fs', { ...SCENE_VARIANT_OPTIONS[index], constants },
  )).then((pipeline) => { sceneVariants.set(key, pipeline); })
    .catch((error) => console.warn('shader variant unavailable:', error)));
}

/**
 * Pipeline for `body` in shader `index`, or `fallback` while its variant is
 * missing, compiling or not worth compiling. A tour compiles only ahead
 * (prepareTour): the worlds it does not list are specks in the background, and
 * building one in mid-shot freezes Firefox.
 */
function sceneVariant(index, body, angularRadius, fallback) {
  const ready = sceneVariants.get(sceneVariantKey(index, body));
  if (ready) return ready;
  if (ready === undefined && angularRadius > VARIANT_MIN_ANGLE && (!tour || headlessMode)) buildSceneVariant(index, body);
  return fallback;
}

/** Shader of a body's surface: 1 Earth, 2 giants, 0 everything else. */
const bodyShaderIndex = (kind) => (kind === 3 ? 1 : kind >= 6 && kind <= 9 ? 2 : 0);

/**
 * Compile what `bodies` will be drawn with (variants, noise-field bakes) ahead
 * of their first appearance, one pipeline at a time so that the compiler never
 * competes with the frame loop. `step(share)` is told how much is done after
 * each one; the work stops as soon as it returns false.
 */
async function warmSceneVariants(bodies, step = () => true) {
  const builds = [];
  for (const body of bodies) {
    if (body.probe) continue;
    builds.push(() => buildSceneVariant(bodyShaderIndex(body.kind), body));
    if (body.kind === 0 || body.atmo || body.comet) builds.push(() => buildSceneVariant(GLOW_VARIANT, body));
    if (FIELD_KINDS.has(body.kind) && !fieldBakeDisabled()) builds.push(() => requestFieldPipeline(FIELD_KINDS.get(body.kind)[0]));
  }
  for (let i = 0; i < builds.length; i++) {
    builds[i]();
    if (sceneVariantsPending.size) await Promise.all([...sceneVariantsPending]);
    if (!step((i + 1) / builds.length)) return;
  }
}

/** Body, glow, ring, sky, star, and ring-particle pipelines share scene layouts. */
function initScenePipelines() {
  const bodyModules = [W_BODY, W_BODY_EARTH, W_BODY_GIANT].map((code) => createShaderModule(code));
  const glowModule = createShaderModule(W_GLOW);
  sceneVariantModules = [...bodyModules, glowModule];
  const generic = (index, assign) => buildRenderPipeline(
    scenePipelineDescriptor(sceneVariantModules[index], 'vs', 'fs', SCENE_VARIANT_OPTIONS[index]), assign);
  generic(0, (pipeline) => { bodyPipeline = pipeline; });
  generic(1, (pipeline) => { bodyEarthPipeline = pipeline; });
  generic(2, (pipeline) => { bodyGiantPipeline = pipeline; });
  generic(GLOW_VARIANT, (pipeline) => { glowPipeline = pipeline; });
  buildRenderPipeline(scenePipelineDescriptor(createShaderModule(W_RING), 'vs', 'fs', {
    topology: 'triangle-strip', blend: PREMULTIPLIED_BLEND,
  }), (pipeline) => { ringPipeline = pipeline; });
  // Tenuous rings stay depth-tested against the planet but write no depth: an
  // almost transparent sheet must not occlude the atmosphere glow drawn after.
  buildRenderPipeline(scenePipelineDescriptor(createShaderModule(W_RING), 'vs', 'fs', {
    topology: 'triangle-strip', blend: PREMULTIPLIED_BLEND, noWrite: true,
  }), (pipeline) => { thinRingPipeline = pipeline; });

  buildRenderPipeline(fullscreenPipelineDescriptor(createShaderModule(W_SKY), {
    layout: skyPipelineLayout, depth: 'always', ms: 1,
  }), (pipeline) => { skyPipeline = pipeline; });
  buildRenderPipeline(fullscreenPipelineDescriptor(createShaderModule(W_STARS), {
    layout: starPipelineLayout, blend: ADDITIVE_BLEND, topology: 'triangle-strip', depth: 'always', ms: 1,
  }), (pipeline) => { starPipeline = pipeline; });
  buildRenderPipeline(scenePipelineDescriptor(createShaderModule(W_RINGNEAR), 'vsFar', 'fsFar', {
    layout: ringParticlePipelineLayout, topology: 'triangle-strip', blend: PREMULTIPLIED_BLEND, noWrite: true,
  }), (pipeline) => { ringNearFarPipeline = pipeline; });
  buildRenderPipeline(scenePipelineDescriptor(createShaderModule(W_RINGNEAR), 'vs', 'fs', {
    layout: ringParticlePipelineLayout, topology: 'triangle-strip', blend: PREMULTIPLIED_BLEND,
  }), (pipeline) => { ringNearPipeline = pipeline; });
  buildRenderPipeline(scenePipelineDescriptor(createShaderModule(W_RINGPART), 'vs', 'fs', {
    layout: ringParticlePipelineLayout, topology: 'triangle-strip', blend: ADDITIVE_BLEND, noWrite: true,
  }), (pipeline) => { ringParticlePipeline = pipeline; });
  buildComputePipeline({
    layout: ringCullPipelineLayout,
    compute: { module: createShaderModule(W_RINGPART_CULL), entryPoint: 'main' },
  }, (pipeline) => { ringCullPipeline = pipeline; });
  buildRenderPipeline(fullscreenPipelineDescriptor(createShaderModule(W_VELOCITY), {
    layout: velocityPipelineLayout, topology: 'triangle-strip', ms: 0,
  }), (pipeline) => { velocityPipeline = pipeline; });
}

/** One bind group + per-body uniform for every ringed planet. */
function initRingParticleGroups() {
  ringGroups.length = 0;
  for (let bodyIndex = 1; bodyIndex < BODY.length; bodyIndex++) {
    const body = BODY[bodyIndex];
    if (!body.ring || body.ring[2] < 0.04 || body.id === 'haumea') continue;

    // Saturn gets the detailed ring regions; the other giants share a sparse
    // sampling because their rings are much fainter.
    const style = body.id === 'saturn' ? 0 : body.id === 'uranus' ? 1 : body.id === 'neptune' ? 2 : 3;
    const fraction = style === 0 ? 0.78 : 0.075;
    const count = max(160, round(RING_PART_N * fraction));
    const particleData = buildRingParticles(count, style, 31 + style);

    const particleBuffer = device.createBuffer({
      size: particleData.byteLength,
      usage: BUFFER_USAGE.STORAGE | BUFFER_USAGE.COPY_DST,
    });
    gpuQueue.writeBuffer(particleBuffer, 0, particleData);

    const paramsBuffer = device.createBuffer({ size: 32, usage: BUFFER_USAGE.UNIFORM | BUFFER_USAGE.COPY_DST });
    const visibleBuffer = device.createBuffer({ size: count * 4, usage: BUFFER_USAGE.STORAGE | BUFFER_USAGE.COPY_DST });
    const updateBuffer = device.createBuffer({ size: count * 16, usage: BUFFER_USAGE.STORAGE | BUFFER_USAGE.COPY_DST });
    const indirectBuffer = device.createBuffer({
      size: 16,
      usage: BUFFER_USAGE.STORAGE | BUFFER_USAGE.INDIRECT | BUFFER_USAGE.COPY_DST | BUFFER_USAGE.COPY_SRC,
    });
    const indirectValues = new Uint32Array([4, 0, 0, 0]);
    gpuQueue.writeBuffer(indirectBuffer, 0, indirectValues);
    const bindGroup = device.createBindGroup({
      layout: ringParticleBindGroupLayout,
      entries: [
        { binding: 0, resource: { buffer: uniformBuffer } },
        { binding: 1, resource: { buffer: bodyBuffer } },
        { binding: 2, resource: { buffer: particleBuffer } },
        { binding: 3, resource: { buffer: paramsBuffer } },
        { binding: 4, resource: ringLutView },
        { binding: 5, resource: ringLutSampler },
        { binding: 6, resource: { buffer: visibleBuffer } },
        { binding: 7, resource: { buffer: updateBuffer } },
      ],
    });
    const cullBindGroup = device.createBindGroup({
      layout: ringCullBindGroupLayout,
      entries: [
        { binding: 0, resource: { buffer: uniformBuffer } },
        { binding: 1, resource: { buffer: bodyBuffer } },
        { binding: 2, resource: { buffer: particleBuffer } },
        { binding: 3, resource: { buffer: paramsBuffer } },
        { binding: 4, resource: { buffer: visibleBuffer } },
        { binding: 5, resource: { buffer: indirectBuffer } },
        { binding: 6, resource: { buffer: updateBuffer } },
      ],
    });

    ringGroups.push({
      bodyIndex,
      paramsBuffer,
      bindGroup,
      cullBindGroup,
      indirectBuffer,
      indirectValues,
      updateBuffer,
      count,
      period: body.ring[3] || 0.16,
      // The particles live in the body frame, which spins with the planet:
      // their angle there advances at (orbital rate - spin rate). The rings
      // orbit in the planet's own sense of rotation (retrograde about Uranus's
      // IAU north pole).
      spinRate: body.wdot != null ? body.wdot * DEG : TAU / body.spin,
    });
  }
}

/** Orbit polylines. */
function initOrbitPipeline() {
  buildRenderPipeline(fullscreenPipelineDescriptor(createShaderModule(W_ORBIT), {
    layout: orbitPipelineLayout, blend: ADDITIVE_BLEND, topology: 'triangle-list', depth: 'greater', ms: 1,
  }), (pipeline) => { orbitPipeline = pipeline; });
  buildRenderPipeline(fullscreenPipelineDescriptor(createShaderModule(W_ORBIT_VELOCITY), {
    layout: orbitPipelineLayout, topology: 'line-strip', ms: 0,
  }), (pipeline) => { orbitVelocityPipeline = pipeline; });
}

/** Sky bake + mip generation. The land mask needs U-wrapped filtering at the antimeridian. */
function initSkyAndMipPipelines() {
  const mipShader = createShaderModule(W_MIP);
  mipSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  landMipSampler = device.createSampler({
    magFilter: 'linear', minFilter: 'linear',
    addressModeU: 'repeat', addressModeV: 'clamp-to-edge',
  });
  buildComputePipeline({
    layout: 'auto',
    compute: { module: createShaderModule(W_SKYBAKE_COMPUTE), entryPoint: 'main' },
  }, (pipeline) => { skyBakeComputePipeline = pipeline; });
  buildComputePipeline({
    layout: 'auto',
    compute: { module: createShaderModule(W_SKY_MIP_COMPUTE), entryPoint: 'main' },
  }, (pipeline) => { skyMipComputePipeline = pipeline; });
  buildRenderPipeline(fullscreenPipelineDescriptor(mipShader), (pipeline) => { mipPipeline = pipeline; });
  buildRenderPipeline(fullscreenPipelineDescriptor(mipShader, { fmt: 'rgba8unorm' }), (pipeline) => { landMipPipeline = pipeline; });
}

/** HDR bloom chain + final composite. */
function initPostPipelines() {
  blitShaderModule = createShaderModule(W_BLIT);
  blitSampler = device.createSampler({
    magFilter: 'linear', minFilter: 'linear',
    addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge',
  });
  buildRenderPipeline(fullscreenPipelineDescriptor(createShaderModule(W_PRE)), (pipeline) => { prefilterPipeline = pipeline; });
  buildRenderPipeline(fullscreenPipelineDescriptor(blitShaderModule, { fs: 'fsDown' }), (pipeline) => { downsamplePipeline = pipeline; });
  buildRenderPipeline(fullscreenPipelineDescriptor(blitShaderModule, { fs: 'fsUp', blend: ADDITIVE_BLEND }), (pipeline) => { upsamplePipeline = pipeline; });
  buildRenderPipeline(fullscreenPipelineDescriptor(createShaderModule(W_POST), { fmt: canvasFormat }), (pipeline) => { postPipeline = pipeline; });
  buildRenderPipeline(fullscreenPipelineDescriptor(createShaderModule(W_TAA), { layout: taaPipelineLayout }), (pipeline) => { taaPipeline = pipeline; });
  buildComputePipeline({
    layout: 'auto',
    compute: { module: createShaderModule(W_DEPTH_RESOLVE), entryPoint: 'main' },
  }, (pipeline) => { depthResolvePipeline = pipeline; });
  buildComputePipeline({
    layout: 'auto',
    compute: { module: createShaderModule(W_DEPTH_RESOLVE_1X), entryPoint: 'main' },
  }, (pipeline) => { depthResolve1xPipeline = pipeline; });
  buildComputePipeline({
    layout: 'auto',
    compute: { module: createShaderModule(W_SSAO), entryPoint: 'main' },
  }, (pipeline) => { ssaoPipeline = pipeline; });
  buildComputePipeline({
    layout: 'auto',
    compute: { module: createShaderModule(W_BLOOM_PREFILTER_C), entryPoint: 'main' },
  }, (pipeline) => { bloomPrefilterCompute = pipeline; });
  buildComputePipeline({
    layout: 'auto',
    compute: { module: createShaderModule(W_BLOOM_DOWN_C), entryPoint: 'main' },
  }, (pipeline) => { bloomDownCompute = pipeline; });
  buildComputePipeline({
    layout: 'auto',
    compute: { module: createShaderModule(W_HISTOGRAM), entryPoint: 'main' },
  }, (pipeline) => { histogramPipeline = pipeline; });
  buildComputePipeline({
    layout: 'auto',
    compute: { module: createShaderModule(W_SUNVIS), entryPoint: 'main' },
  }, (pipeline) => { sunVisPipeline = pipeline; });
  buildComputePipeline({
    layout: 'auto',
    compute: { module: createShaderModule(W_HIZ_BUILD), entryPoint: 'main' },
  }, (pipeline) => { hiZPipeline = pipeline; });
  buildComputePipeline({
    layout: 'auto',
    compute: { module: createShaderModule(W_NOOP), entryPoint: 'main' },
  }, (pipeline) => { noopPipeline = pipeline; });
  buildRenderPipeline(fullscreenPipelineDescriptor(blitShaderModule, { fs: 'fsDown', fmt: canvasFormat }), (pipeline) => { copyPipeline = pipeline; });
  buildRenderPipeline(fullscreenPipelineDescriptor(createShaderModule(W_DISSOLVE), { fmt: canvasFormat, blend: PREMULTIPLIED_BLEND }), (pipeline) => { dissolvePipeline = pipeline; });
}

/** GPU-solved asteroid belts and screen-space markers. */
function initBeltPipelines() {
  buildRenderPipeline(fullscreenPipelineDescriptor(createShaderModule(W_BELT), {
    layout: beltPipelineLayout, blend: ADDITIVE_BLEND, topology: 'triangle-strip', depth: 'greater', ms: 1,
  }), (pipeline) => { beltPipeline = pipeline; });
  buildRenderPipeline(fullscreenPipelineDescriptor(createShaderModule(W_MARK), {
    layout: beltPipelineLayout, blend: ADDITIVE_BLEND, topology: 'triangle-strip', depth: 'greater', ms: 1,
  }), (pipeline) => { markerPipeline = pipeline; });
  buildRenderPipeline(fullscreenPipelineDescriptor(createShaderModule(W_BELT_VELOCITY), {
    layout: beltPipelineLayout, topology: 'triangle-strip', ms: 0,
  }), (pipeline) => { beltVelocityPipeline = pipeline; });
  buildComputePipeline({
    layout: beltCullPipelineLayout,
    compute: { module: createShaderModule(W_BELT_CULL), entryPoint: 'main' },
  }, (pipeline) => { beltCullPipeline = pipeline; });
  buildRenderPipeline(scenePipelineDescriptor(createShaderModule(W_BELTNEAR), 'vsFar', 'fsFar', {
    layout: beltNearPipelineLayout, topology: 'triangle-strip', blend: PREMULTIPLIED_BLEND, noWrite: true,
  }), (pipeline) => { beltNearFarPipeline = pipeline; });
  buildRenderPipeline(scenePipelineDescriptor(createShaderModule(W_BELTNEAR), 'vs', 'fs', {
    layout: beltNearPipelineLayout, topology: 'triangle-strip', blend: PREMULTIPLIED_BLEND,
  }), (pipeline) => { beltNearPipeline = pipeline; });
}

/**
 * Compile all pipelines. Call after initGpuBindings(); the pipelines exist
 * once the returned promise has resolved.
 */
function initGpuPipelines() {
  initScenePipelines();
  initRingParticleGroups();
  initOrbitPipeline();
  initSkyAndMipPipelines();
  initPostPipelines();
  initBeltPipelines();
  return bootPipelinesBuilt();
}
