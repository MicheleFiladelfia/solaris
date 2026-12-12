// ============================================================================
// gpu-pipelines.js — every render pipeline in one place.
// Each helper owns one pass family; ring-particle groups are created with
// their pipeline because each planet needs its own instance buffer.
// ============================================================================

let bodyPipeline;
let glowPipeline;
let ringPipeline;
let thinRingPipeline;
let skyPipeline;
let starPipeline;
let ringParticlePipeline;
let ringNearPipeline;
let ringCullPipeline;
let orbitPipeline;
let orbitVelocityPipeline;
let beltPipeline;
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
let noopPipeline;
let taaPipeline;
let velocityPipeline;
let copyPipeline;

const ringGroups = [];

/** Body, glow, ring, sky, star, and ring-particle pipelines share scene layouts. */
function initScenePipelines() {
  bodyPipeline = createScenePipeline(W_BODY, 'vs', 'fs', { topology: 'triangle-strip', blend: PREMULTIPLIED_BLEND });
  glowPipeline = createScenePipeline(W_GLOW, 'vs', 'fs', {
    topology: 'triangle-strip', blend: ADDITIVE_BLEND, noWrite: true,
  });
  ringPipeline = createScenePipeline(W_RING, 'vs', 'fs', {
    topology: 'triangle-strip', blend: PREMULTIPLIED_BLEND,
  });
  // Tenuous rings stay depth-tested against the planet but write no depth: an
  // almost transparent sheet must not occlude the atmosphere glow drawn after.
  thinRingPipeline = createScenePipeline(W_RING, 'vs', 'fs', {
    topology: 'triangle-strip', blend: PREMULTIPLIED_BLEND, noWrite: true,
  });

  skyPipeline = createFullscreenPipeline(createShaderModule(W_SKY), {
    layout: skyPipelineLayout, depth: 'always', ms: 1,
  });
  starPipeline = createFullscreenPipeline(createShaderModule(W_STARS), {
    layout: starPipelineLayout, blend: ADDITIVE_BLEND, topology: 'triangle-strip', depth: 'always', ms: 1,
  });
  ringNearPipeline = createScenePipeline(W_RINGNEAR, 'vs', 'fs', {
    layout: ringParticlePipelineLayout, topology: 'triangle-strip', blend: PREMULTIPLIED_BLEND,
  });
  ringParticlePipeline = createScenePipeline(W_RINGPART, 'vs', 'fs', {
    layout: ringParticlePipelineLayout, topology: 'triangle-strip', blend: ADDITIVE_BLEND, noWrite: true,
  });
  ringCullPipeline = device.createComputePipeline({
    layout: ringCullPipelineLayout,
    compute: { module: createShaderModule(W_RINGPART_CULL), entryPoint: 'main' },
  });
  velocityPipeline = createFullscreenPipeline(createShaderModule(W_VELOCITY), {
    layout: velocityPipelineLayout, topology: 'triangle-strip', ms: 0,
  });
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
  orbitPipeline = createFullscreenPipeline(createShaderModule(W_ORBIT), {
    layout: orbitPipelineLayout, blend: ADDITIVE_BLEND, topology: 'triangle-list', depth: 'greater', ms: 1,
  });
  orbitVelocityPipeline = createFullscreenPipeline(createShaderModule(W_ORBIT_VELOCITY), {
    layout: orbitPipelineLayout, topology: 'line-strip', ms: 0,
  });
}

/** Sky bake + mip generation. The land mask needs U-wrapped filtering at the antimeridian. */
function initSkyAndMipPipelines() {
  const mipShader = createShaderModule(W_MIP);
  mipSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  landMipSampler = device.createSampler({
    magFilter: 'linear', minFilter: 'linear',
    addressModeU: 'repeat', addressModeV: 'clamp-to-edge',
  });
  skyBakeComputePipeline = device.createComputePipeline({
    layout: 'auto',
    compute: { module: createShaderModule(W_SKYBAKE_COMPUTE), entryPoint: 'main' },
  });
  skyMipComputePipeline = device.createComputePipeline({
    layout: 'auto',
    compute: { module: createShaderModule(W_SKY_MIP_COMPUTE), entryPoint: 'main' },
  });
  mipPipeline = createFullscreenPipeline(mipShader);
  landMipPipeline = createFullscreenPipeline(mipShader, { fmt: 'rgba8unorm' });
}

/** HDR bloom chain + final composite. */
function initPostPipelines() {
  blitShaderModule = createShaderModule(W_BLIT);
  blitSampler = device.createSampler({
    magFilter: 'linear', minFilter: 'linear',
    addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge',
  });
  prefilterPipeline = createFullscreenPipeline(createShaderModule(W_PRE));
  downsamplePipeline = createFullscreenPipeline(blitShaderModule, { fs: 'fsDown' });
  upsamplePipeline = createFullscreenPipeline(blitShaderModule, { fs: 'fsUp', blend: ADDITIVE_BLEND });
  postPipeline = createFullscreenPipeline(createShaderModule(W_POST), { fmt: canvasFormat });
  taaPipeline = createFullscreenPipeline(createShaderModule(W_TAA), { layout: taaPipelineLayout });
  depthResolvePipeline = device.createComputePipeline({
    layout: 'auto',
    compute: { module: createShaderModule(W_DEPTH_RESOLVE), entryPoint: 'main' },
  });
  depthResolve1xPipeline = device.createComputePipeline({
    layout: 'auto',
    compute: { module: createShaderModule(W_DEPTH_RESOLVE_1X), entryPoint: 'main' },
  });
  ssaoPipeline = device.createComputePipeline({
    layout: 'auto',
    compute: { module: createShaderModule(W_SSAO), entryPoint: 'main' },
  });
  bloomPrefilterCompute = device.createComputePipeline({
    layout: 'auto',
    compute: { module: createShaderModule(W_BLOOM_PREFILTER_C), entryPoint: 'main' },
  });
  bloomDownCompute = device.createComputePipeline({
    layout: 'auto',
    compute: { module: createShaderModule(W_BLOOM_DOWN_C), entryPoint: 'main' },
  });
  histogramPipeline = device.createComputePipeline({
    layout: 'auto',
    compute: { module: createShaderModule(W_HISTOGRAM), entryPoint: 'main' },
  });
  hiZPipeline = device.createComputePipeline({
    layout: 'auto',
    compute: { module: createShaderModule(W_HIZ_BUILD), entryPoint: 'main' },
  });
  noopPipeline = device.createComputePipeline({
    layout: 'auto',
    compute: { module: createShaderModule(W_NOOP), entryPoint: 'main' },
  });
  copyPipeline = createFullscreenPipeline(blitShaderModule, { fs: 'fsDown', fmt: canvasFormat });
}

/** GPU-solved asteroid belts and screen-space markers. */
function initBeltPipelines() {
  beltPipeline = createFullscreenPipeline(createShaderModule(W_BELT), {
    layout: beltPipelineLayout, blend: ADDITIVE_BLEND, topology: 'triangle-strip', depth: 'greater', ms: 1,
  });
  markerPipeline = createFullscreenPipeline(createShaderModule(W_MARK), {
    layout: beltPipelineLayout, blend: ADDITIVE_BLEND, topology: 'triangle-strip', depth: 'greater', ms: 1,
  });
  beltVelocityPipeline = createFullscreenPipeline(createShaderModule(W_BELT_VELOCITY), {
    layout: beltPipelineLayout, topology: 'triangle-strip', ms: 0,
  });
  beltCullPipeline = device.createComputePipeline({
    layout: beltCullPipelineLayout,
    compute: { module: createShaderModule(W_BELT_CULL), entryPoint: 'main' },
  });
  beltNearPipeline = createScenePipeline(W_BELTNEAR, 'vs', 'fs', {
    layout: beltNearPipelineLayout, topology: 'triangle-strip', blend: PREMULTIPLIED_BLEND,
  });
}

/** Compile all pipelines. Call after initGpuBindings(). */
function initGpuPipelines() {
  initScenePipelines();
  initRingParticleGroups();
  initOrbitPipeline();
  initSkyAndMipPipelines();
  initPostPipelines();
  initBeltPipelines();
}
