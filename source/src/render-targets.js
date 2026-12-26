// ============================================================================
// render-targets.js — render-target lifecycle and adaptive resolution.
// Owns the swap-chain size, MSAA/HDR/depth textures, the bloom chain, and the
// pass descriptors that reference them.
// ============================================================================

let renderWidth = 0;
let renderHeight = 0;
let displayWidth = 0;
let displayHeight = 0;
// CSS size of the canvas, cached on resize: reading clientWidth in the frame
// loop after a DOM write forces a synchronous style/layout pass.
let viewCssWidth = 0;
let viewCssHeight = 0;
/** Share of the pixel budget the tour renders (updateTourResolution). */
let tourPixels = 1;
let pixelBudget = PIXEL_BUDGET;

let msaaTexture;
let depthTexture;
let sceneTexture;
/** Core bloom of the HDR emitters: half and quarter size, finer levels for photos. */
let bloomTextures = [];
/** The core as the composite reads it: its level plus the next one. */
let bloomCoreTexture = null;
/** Veiling-glare pyramid, half to 1/64 of the render size and more for photos. */
let veilTextures = [];
/** Its upsample chain: veilUpTextures[i] holds level i plus every wider level. */
let veilUpTextures = [];
let taaReadTexture = null;
let taaWriteTexture = null;
let velocityTexture = null;
let depthResolveTexture = null;
let depthResolveBindGroup = null;
let histogramBindGroup = null;
let ssaoTexture = null;
let ssaoBindGroup = null;
let sunVisBindGroup = null;
/** Bloom dispatches in order: { pipeline, group, x, y }, rebuilt on resize. */
let bloomSteps = [];
/** Level the composite reads as the core: finer levels exist only for photos. */
let bloomBase = 0;
let hiZTexture = null;
let hiZLevels = 0;
let hiZBindGroups = [];
let hiZValid = false;

let scenePass;
let taaPass = null;
let taaBindGroup = null;
let velocityPass = null;
let postBindGroup;

/** Destroy old targets only after the GPU has finished their last submit. */
function deferredDestroy(textures) {
  const list = textures.filter(Boolean);
  if (!list.length) return;
  gpuQueue.onSubmittedWorkDone().then(() => {
    for (const texture of list) texture.destroy();
  }).catch(() => {});
}

/** Allocate a target and (re)build the pass descriptors that reference it. */
function resizeRenderer(force, forcedWidth = 0, forcedHeight = 0) {
  if (!forcedWidth && forcedRenderWidth) { forcedWidth = forcedRenderWidth; forcedHeight = forcedRenderHeight; }
  viewCssWidth = canvas.clientWidth || innerWidth;
  viewCssHeight = canvas.clientHeight || innerHeight;
  displayWidth = forcedWidth || max(2, round(viewCssWidth * min(devicePixelRatio || 1, DPRMAX)));
  displayHeight = forcedHeight || max(2, round(viewCssHeight * min(devicePixelRatio || 1, DPRMAX)));

  // Adaptive resolution: keep the pixel budget, but never go below PIXMIN.
  const scale = forcedWidth ? 1 : min(1, sqrt(pixelBudget * tourPixels / (displayWidth * displayHeight)));
  const width = max(2, round(displayWidth * scale) & ~1);
  const height = max(2, round(displayHeight * scale) & ~1);
  if (!force && width === renderWidth && height === renderHeight) return;

  renderWidth = width;
  renderHeight = height;
  canvas.width = renderWidth;
  canvas.height = renderHeight;
  // Test mode also lets __frame() copy the canvas back: drawImage() of a WebGPU
  // canvas goes through the compositor, which a software adapter may not have.
  gpuContext.configure({
    device, format: canvasFormat, alphaMode: 'opaque',
    usage: TEXTURE_USAGE.RENDER_ATTACHMENT | (headlessMode ? TEXTURE_USAGE.COPY_SRC : 0),
  });

  const oldTextures = [msaaTexture, depthTexture, sceneTexture, taaReadTexture, taaWriteTexture, velocityTexture, depthResolveTexture, hiZTexture, ssaoTexture, bloomCoreTexture, ...bloomTextures, ...veilTextures, ...veilUpTextures];

  msaaTexture = AA > 1
    ? createRenderTexture(renderWidth, renderHeight, HDR_FORMAT, TEXTURE_USAGE.RENDER_ATTACHMENT, { samples: AA })
    : null;
  depthTexture = createRenderTexture(renderWidth, renderHeight, DEPTH_FORMAT, TEXTURE_USAGE.RENDER_ATTACHMENT | TEXTURE_USAGE.TEXTURE_BINDING, { samples: AA });
  sceneTexture = createRenderTexture(renderWidth, renderHeight, HDR_FORMAT, TEXTURE_USAGE.RENDER_ATTACHMENT | TEXTURE_USAGE.TEXTURE_BINDING);

  // Two full-resolution HDR histories for the optional static-camera TAA. The
  // write target is copied into the read target after the resolve, so the
  // post/bloom bind groups always sample a stable view.
  velocityTexture = createRenderTexture(renderWidth, renderHeight, HDR_FORMAT, TEXTURE_USAGE.RENDER_ATTACHMENT | TEXTURE_USAGE.TEXTURE_BINDING);
  depthResolveTexture = createRenderTexture(renderWidth, renderHeight, 'r32float', TEXTURE_USAGE.STORAGE_BINDING | TEXTURE_USAGE.TEXTURE_BINDING);
  const hiZWidth = max(1, Math.ceil(renderWidth / 2));
  const hiZHeight = max(1, Math.ceil(renderHeight / 2));
  // The cull passes sample the finest levels; four mips are enough for a
  // hierarchical test and avoid eight mostly-unused compute dispatches.
  hiZLevels = Math.min(4, hiZLevelCount(hiZWidth, hiZHeight));
  hiZTexture = createRenderTexture(hiZWidth, hiZHeight, 'r32float', TEXTURE_USAGE.STORAGE_BINDING | TEXTURE_USAGE.TEXTURE_BINDING | TEXTURE_USAGE.COPY_SRC, { mips: hiZLevels });
  hiZValid = false;
  ssaoTexture = createRenderTexture(max(1, Math.ceil(renderWidth / 2)), max(1, Math.ceil(renderHeight / 2)), 'r32float', TEXTURE_USAGE.STORAGE_BINDING | TEXTURE_USAGE.TEXTURE_BINDING);
  if (taaMode) {
    const taaUsage = TEXTURE_USAGE.RENDER_ATTACHMENT | TEXTURE_USAGE.TEXTURE_BINDING
      | TEXTURE_USAGE.COPY_SRC | TEXTURE_USAGE.COPY_DST;
    taaReadTexture = createRenderTexture(renderWidth, renderHeight, HDR_FORMAT, taaUsage);
    taaWriteTexture = createRenderTexture(renderWidth, renderHeight, HDR_FORMAT, taaUsage);
  } else {
    taaReadTexture = null;
    taaWriteTexture = null;
  }

  // A photo renders several times more pixels per degree than the screen: add
  // finer levels in front of the chain and composite the same levels by
  // angular size, so the glow around the Sun is as wide as on screen.
  bloomBase = clamp(Math.round(Math.log2(max(photoPixelScale, 1))), 0, 4);
  const bloomLevels = BLOOM_N + bloomBase;
  const bloomUsage = TEXTURE_USAGE.STORAGE_BINDING | TEXTURE_USAGE.TEXTURE_BINDING;
  bloomTextures = [];
  veilTextures = [];
  veilUpTextures = [];
  for (let i = 0; i < bloomLevels; i++) {
    const w = max(1, renderWidth >> (i + 1));
    const h = max(1, renderHeight >> (i + 1));
    if (i <= bloomBase + 1) bloomTextures.push(createRenderTexture(w, h, HDR_FORMAT, bloomUsage));
    if (i === bloomBase) bloomCoreTexture = createRenderTexture(w, h, HDR_FORMAT, bloomUsage);
    veilTextures.push(createRenderTexture(w, h, HDR_FORMAT, bloomUsage));
    // the widest level is its own sum, and the chain stops above the core
    veilUpTextures.push(i > bloomBase && i < bloomLevels - 1 ? createRenderTexture(w, h, HDR_FORMAT, bloomUsage) : null);
  }

  buildPassDescriptors();
  deferredDestroy(oldTextures);
  targetsHoldFrame = false;
}

/** Main scene pass: MSAA resolve target + depth. */
function buildScenePassDescriptor() {
  scenePass = {
    colorAttachments: [{
      view: AA > 1 ? msaaTexture.createView() : sceneTexture.createView(),
      resolveTarget: AA > 1 ? sceneTexture.createView() : undefined,
      loadOp: 'clear',
      storeOp: AA > 1 ? 'discard' : 'store',
      clearValue: [0, 0, 0, 1],
    }],
    depthStencilAttachment: {
      view: depthTexture.createView(),
      depthClearValue: 0,
      depthLoadOp: 'clear',
      depthStoreOp: 'store',
    },
  };
  if (timestampQuerySet) {
    scenePass.timestampWrites = {
      querySet: timestampQuerySet,
      beginningOfPassWriteIndex: 0,
      endOfPassWriteIndex: 1,
    };
  }
}

/** Temporal resolve: current HDR frame mixed with the previous history. */
function buildTaaDescriptor() {
  if (!taaMode || !taaReadTexture || !taaWriteTexture) {
    taaPass = null;
    taaBindGroup = null;
    return;
  }
  taaPass = { colorAttachments: [clearAttachment(taaWriteTexture.createView())] };
  taaBindGroup = device.createBindGroup({
    layout: taaPipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: uniformBuffer } },
      { binding: 1, resource: blitSampler },
      { binding: 2, resource: sceneTexture.createView() },
      { binding: 3, resource: taaReadTexture.createView() },
      { binding: 4, resource: depthTexture.createView() },
      { binding: 5, resource: velocityTexture.createView() },
    ],
  });
}

/** Velocity target for TAA and photo-mode motion blur. */
function buildVelocityDescriptor() {
  velocityPass = velocityTexture
    ? { colorAttachments: [clearAttachment(velocityTexture.createView())] }
    : null;
}

/** Sum of the veil's levels wider than the core, as the composite reads it. */
function veilWideTexture() {
  const wide = min(bloomBase + 1, veilTextures.length - 1);
  return veilUpTextures[wide] || veilTextures[wide];
}

/** One compute dispatch of the bloom, covering the texture it writes. */
function bloomStep(pipeline, target, entries) {
  bloomSteps.push({
    pipeline,
    group: device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries }),
    x: Math.ceil(target.width / 8),
    y: Math.ceil(target.height / 8),
  });
}

/** Compute bloom: prefilter, both pyramids and their upsample chains. */
function buildBloomDescriptors() {
  bloomSteps = [];
  if (!bloomPrefilterCompute || !bloomDownCompute || !bloomUpCompute || !bloomCoreUpCompute) return;
  bloomStep(bloomPrefilterCompute, bloomTextures[0], [
    { binding: 0, resource: (taaMode ? taaReadTexture : sceneTexture).createView() },
    { binding: 1, resource: bloomTextures[0].createView() },
    { binding: 2, resource: { buffer: uniformBuffer } },
    { binding: 3, resource: blitSampler },
    { binding: 4, resource: veilTextures[0].createView() },
  ]);
  const down = (from, to) => bloomStep(bloomDownCompute, to, [
    { binding: 0, resource: from.createView() },
    { binding: 1, resource: to.createView() },
    { binding: 2, resource: blitSampler },
  ]);
  for (let i = 1; i < bloomTextures.length; i++) down(bloomTextures[i - 1], bloomTextures[i]);
  for (let i = 1; i < veilTextures.length; i++) down(veilTextures[i - 1], veilTextures[i]);
  // from the widest level down to the one next to the core
  for (let i = veilTextures.length - 2; i > bloomBase; i--) {
    bloomStep(bloomUpCompute, veilUpTextures[i], [
      { binding: 0, resource: (veilUpTextures[i + 1] || veilTextures[i + 1]).createView() },
      { binding: 1, resource: veilTextures[i].createView() },
      { binding: 2, resource: veilUpTextures[i].createView() },
      { binding: 3, resource: blitSampler },
    ]);
  }
  bloomStep(bloomCoreUpCompute, bloomCoreTexture, [
    { binding: 0, resource: bloomTextures[bloomBase + 1].createView() },
    { binding: 1, resource: bloomTextures[bloomBase].createView() },
    { binding: 2, resource: bloomCoreTexture.createView() },
    { binding: 3, resource: blitSampler },
  ]);
}

/** Compute bind group for the MSAA depth resolve used by photo DOF. */
function buildDepthResolveDescriptor() {
  const resolvePipeline = AA > 1 ? depthResolvePipeline : depthResolve1xPipeline;
  depthResolveBindGroup = resolvePipeline && depthResolveTexture
    ? device.createBindGroup({
      layout: resolvePipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: depthTexture.createView() },
        { binding: 1, resource: depthResolveTexture.createView() },
      ],
    })
    : null;
}

/** Compute bind group for the Sun disc visibility taps. */
function buildSunVisDescriptor() {
  sunVisBindGroup = sunVisPipeline && depthResolveTexture && depthResolveBindGroup && sunVisBuffer
    ? device.createBindGroup({
      layout: sunVisPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: depthResolveTexture.createView() },
        { binding: 1, resource: { buffer: uniformBuffer } },
        { binding: 2, resource: { buffer: sunVisBuffer } },
      ],
    })
    : null;
}

/** Compute bind group for screen-space ambient occlusion. */
function buildSSAODescriptor() {
  ssaoBindGroup = ssaoPipeline && ssaoTexture && depthResolveBindGroup
    ? device.createBindGroup({
      layout: ssaoPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: depthResolveTexture.createView() },
        { binding: 1, resource: ssaoTexture.createView() },
        { binding: 2, resource: { buffer: uniformBuffer } },
      ],
    })
    : null;
}

/** Compute bind group for the scene luminance histogram. */
function buildHistogramDescriptor() {
  histogramBindGroup = histogramPipeline
    ? device.createBindGroup({
      layout: histogramPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: sceneTexture.createView() },
        { binding: 1, resource: { buffer: histogramBuffer } },
      ],
    })
    : null;
}

/** Depth-pyramid bind groups and the shared cull-pass sampler. */
function buildHiZDescriptor() {
  hiZBindGroups = [];
  hiZCullBindGroup = null;
  if (!hiZPipeline || !hiZTexture || !depthResolveTexture || !hiZCullBindGroupLayout) return;
  hiZCullBindGroup = device.createBindGroup({
    layout: hiZCullBindGroupLayout,
    entries: [{ binding: 0, resource: hiZTexture.createView() }],
  });
  for (let level = 0; level < hiZLevels; level++) {
    const source = level === 0
      ? depthResolveTexture.createView()
      : hiZTexture.createView({ baseMipLevel: level - 1, mipLevelCount: 1 });
    const target = hiZTexture.createView({ baseMipLevel: level, mipLevelCount: 1 });
    hiZBindGroups.push(device.createBindGroup({
      layout: hiZPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: source },
        { binding: 1, resource: target },
      ],
    }));
  }
}

/** Final composite bind group. */
function buildPostDescriptor() {
  postBindGroup = device.createBindGroup({
    layout: postPipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: uniformBuffer } },
      { binding: 1, resource: blitSampler },
      { binding: 2, resource: (taaMode ? taaReadTexture : sceneTexture).createView() },
      { binding: 3, resource: bloomCoreTexture.createView() },
      { binding: 7, resource: veilWideTexture().createView() },
      { binding: 4, resource: velocityTexture.createView() },
      { binding: 5, resource: depthResolveTexture.createView() },
      { binding: 6, resource: ssaoTexture.createView() },
    ],
  });
}

/** Rebuild the render-pass descriptors and bloom bind groups for the new size. */
function buildPassDescriptors() {
  buildScenePassDescriptor();
  buildTaaDescriptor();
  buildVelocityDescriptor();
  buildBloomDescriptors();
  buildDepthResolveDescriptor();
  buildSunVisDescriptor();
  buildHiZDescriptor();
  buildSSAODescriptor();
  buildHistogramDescriptor();
  buildPostDescriptor();
}

/** Configure the canvas for the current size and register the resize handler. */
function setupResizeHandler() {
  let pendingFrame = 0;
  addEventListener('resize', () => {
    if (pendingFrame) return;
    pendingFrame = requestAnimationFrame(() => {
      pendingFrame = 0;
      resizeRenderer();
    });
  });
}
