// ============================================================================
// render-targets.js — render-target lifecycle and adaptive resolution.
// Owns the swap-chain size, MSAA/HDR/depth textures, the bloom chain, and the
// pass descriptors that reference them.
// ============================================================================

let renderWidth = 0;
let renderHeight = 0;
let displayWidth = 0;
let displayHeight = 0;
let pixelBudget = headlessMode ? 1600 * 900 : qualityLevel > 1 ? 90e4 : 1600 * 900;

let msaaTexture;
let depthTexture;
let sceneTexture;
let prefilterTexture;
let bloomTextures = [];
let taaReadTexture = null;
let taaWriteTexture = null;
let velocityTexture = null;
let depthResolveTexture = null;
let depthResolveBindGroup = null;
let histogramBindGroup = null;
let ssaoTexture = null;
let ssaoBindGroup = null;
let bloomDownGroups = [];
let hiZTexture = null;
let hiZLevels = 0;
let hiZBindGroups = [];
let hiZValid = false;

let scenePass;
let taaPass = null;
let taaBindGroup = null;
let velocityPass = null;
let prefilterPass;
let downsamplePasses = [];
let downsampleGroups = [];
let upsamplePasses = [];
let upsampleGroups = [];
let prefilterBindGroup;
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
  displayWidth = forcedWidth || max(2, round((canvas.clientWidth || innerWidth) * min(devicePixelRatio || 1, DPRMAX)));
  displayHeight = forcedHeight || max(2, round((canvas.clientHeight || innerHeight) * min(devicePixelRatio || 1, DPRMAX)));

  // Adaptive resolution: keep the pixel budget, but never go below PIXMIN.
  const scale = forcedWidth ? 1 : min(1, sqrt(pixelBudget / (displayWidth * displayHeight)));
  const width = max(2, round(displayWidth * scale) & ~1);
  const height = max(2, round(displayHeight * scale) & ~1);
  if (!force && width === renderWidth && height === renderHeight) return;

  renderWidth = width;
  renderHeight = height;
  canvas.width = renderWidth;
  canvas.height = renderHeight;
  gpuContext.configure({ device, format: canvasFormat, alphaMode: 'opaque' });

  const oldTextures = [msaaTexture, depthTexture, sceneTexture, prefilterTexture, taaReadTexture, taaWriteTexture, velocityTexture, depthResolveTexture, hiZTexture, ssaoTexture, ...bloomTextures];

  msaaTexture = AA > 1
    ? createRenderTexture(renderWidth, renderHeight, HDR_FORMAT, TEXTURE_USAGE.RENDER_ATTACHMENT, { samples: AA })
    : null;
  depthTexture = createRenderTexture(renderWidth, renderHeight, DEPTH_FORMAT, TEXTURE_USAGE.RENDER_ATTACHMENT | TEXTURE_USAGE.TEXTURE_BINDING, { samples: AA });
  sceneTexture = createRenderTexture(renderWidth, renderHeight, HDR_FORMAT, TEXTURE_USAGE.RENDER_ATTACHMENT | TEXTURE_USAGE.TEXTURE_BINDING);
  prefilterTexture = createRenderTexture(renderWidth >> 1, renderHeight >> 1, HDR_FORMAT, TEXTURE_USAGE.RENDER_ATTACHMENT | TEXTURE_USAGE.TEXTURE_BINDING);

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

  bloomTextures = [];
  for (let i = 0; i < BLOOM_N; i++) {
    bloomTextures.push(createRenderTexture(
      max(1, renderWidth >> (i + 1)),
      max(1, renderHeight >> (i + 1)),
      HDR_FORMAT,
      TEXTURE_USAGE.STORAGE_BINDING | TEXTURE_USAGE.TEXTURE_BINDING,
    ));
  }

  buildPassDescriptors();
  deferredDestroy(oldTextures);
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

/** Bloom prefilter: half-resolution HDR threshold pass. */
function buildPrefilterDescriptor() {
  prefilterPass = { colorAttachments: [clearAttachment(prefilterTexture.createView())] };
  prefilterBindGroup = device.createBindGroup({
    layout: prefilterPipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: blitSampler },
      { binding: 1, resource: (taaMode ? taaReadTexture : sceneTexture).createView() },
      { binding: 2, resource: { buffer: uniformBuffer } },
    ],
  });
}

/** Compute bloom: HDR prefilter and 2x2 downsample chain. */
function buildBloomDescriptors() {
  bloomDownGroups = [];
  if (!bloomPrefilterCompute || !bloomDownCompute) return;
  bloomDownGroups.push(device.createBindGroup({
    layout: bloomPrefilterCompute.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: (taaMode ? taaReadTexture : sceneTexture).createView() },
      { binding: 1, resource: bloomTextures[0].createView() },
      { binding: 2, resource: { buffer: uniformBuffer } },
    ],
  }));
  for (let i = 1; i < BLOOM_N; i++) {
    bloomDownGroups.push(device.createBindGroup({
      layout: bloomDownCompute.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: bloomTextures[i - 1].createView() },
        { binding: 1, resource: bloomTextures[i].createView() },
      ],
    }));
  }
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
      { binding: 3, resource: bloomTextures[0].createView() },
      { binding: 7, resource: bloomTextures[BLOOM_N - 1].createView() },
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
  buildPrefilterDescriptor();
  buildBloomDescriptors();
  buildDepthResolveDescriptor();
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
      { binding: 3, resource: bloomTextures[0].createView() },
      { binding: 7, resource: bloomTextures[BLOOM_N - 1].createView() },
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
  buildPrefilterDescriptor();
  buildBloomDescriptors();
  buildDepthResolveDescriptor();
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
      { binding: 3, resource: bloomTextures[0].createView() },
      { binding: 7, resource: bloomTextures[BLOOM_N - 1].createView() },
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
  buildPrefilterDescriptor();
  buildBloomDescriptors();
  buildDepthResolveDescriptor();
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
      { binding: 3, resource: bloomTextures[0].createView() },
      { binding: 7, resource: bloomTextures[BLOOM_N - 1].createView() },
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
  buildPrefilterDescriptor();
  buildBloomDescriptors();
  buildDepthResolveDescriptor();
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
