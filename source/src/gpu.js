// ============================================================================
// gpu.js — WebGPU device, caps, and the small factory helpers used by every
// pass. The device is requested once at startup; all renderer modules share it.
// ============================================================================

if (!navigator.gpu) failWithoutWebGpu(T(isSecureContext ? 'errWebGpu' : 'errInsecure'));
const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
if (!adapter) failWithoutWebGpu(T('errAdapter'));

// Timestamp queries are optional: only request the feature when the user asks
// for the profiler. Unsupported adapters keep working without them.
const perfMode = queryParams.has('perf');
let requestTimestamp = perfMode && adapter.features.has('timestamp-query');
let device;
if (requestTimestamp) {
  try {
    device = await adapter.requestDevice({ requiredFeatures: ['timestamp-query'] });
  } catch {
    // Some headless/Adreno adapters advertise the feature but reject it.
    requestTimestamp = false;
    device = await adapter.requestDevice();
  }
} else {
  device = await adapter.requestDevice();
}
let timestampQuerySet = null;
let timestampResolveBuffer = null;
let timestampReadBuffers = [];
let timestampPendingSlots = new Uint8Array(8);
let timestampHistory = [];
let timestampTotalHistory = [];
let timestampWriteSlot = 0;
let gpuFrameMs = 0;
let gpuTotalMs = 0;
let lastTimestampValues = [];
const TIMESTAMP_SLOTS = 8;
if (requestTimestamp) {
  timestampQuerySet = device.createQuerySet({ type: 'timestamp', count: 4 });
  timestampResolveBuffer = device.createBuffer({
    size: 32,
    usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
  });
  for (let i = 0; i < TIMESTAMP_SLOTS; i++) {
    timestampReadBuffers.push(device.createBuffer({
      size: 32,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    }));
  }
}
device.addEventListener('uncapturederror', (event) => console.error('GPU: ' + event.error.message));
device.lost.then((lostInfo) => {
  if (lostInfo.reason === 'destroyed' || headlessMode) return;
  // A sleeping computer or a driver reset takes the device away once: start
  // again as before. Lost twice in a row, it is most likely out of memory (a
  // mobile GPU): go one quality step down before giving up.
  const again = deviceLostAgain();
  if (!again || qualityLevel < 2) {
    restartWithQuality(again ? qualityLevel + 1 : qualityLevel);
    return;
  }
  deviceDead = true;
  showFatalError(T('errLost'), { allowLowDetail: qualityLevel < 2 });
});

const gpuContext = canvas.getContext('webgpu');
const canvasFormat = navigator.gpu.getPreferredCanvasFormat();
const gpuQueue = device.queue;

const submitList = [null];
/** Submit one encoder's commands without a new array per frame. */
function submitEncoder(encoder) {
  submitList[0] = encoder.finish();
  gpuQueue.submit(submitList);
  submitList[0] = null;
}

/** Pick a free readback slot; multiple maps can be in flight at once. */
function acquireTimestampSlot() {
  if (!timestampQuerySet) return -1;
  for (let i = 0; i < TIMESTAMP_SLOTS; i++) {
    const slot = (timestampWriteSlot + i) % TIMESTAMP_SLOTS;
    if (!timestampPendingSlots[slot]) {
      timestampWriteSlot = (slot + 1) % TIMESTAMP_SLOTS;
      return slot;
    }
  }
  return -1;
}

/** Map one timestamp slot after its command buffer was submitted. */
function readGpuTimestamp(slot) {
  if (slot < 0 || !timestampQuerySet) return;
  const buffer = timestampReadBuffers[slot];
  timestampPendingSlots[slot] = 1;
  buffer.mapAsync(GPUMapMode.READ).then(() => {
    const values = new BigUint64Array(buffer.getMappedRange());
    lastTimestampValues = Array.from(values, (v) => Number(v));
    const sceneMs = Number(values[1] - values[0]) / 1e6;
    const totalMs = Number(values[3] - values[0]) / 1e6;
    if (Number.isFinite(sceneMs) && sceneMs >= 0) {
      gpuFrameMs = sceneMs;
      timestampHistory.push(sceneMs);
      if (timestampHistory.length > 600) timestampHistory.shift();
    }
    if (Number.isFinite(totalMs) && totalMs >= 0) {
      gpuTotalMs = totalMs;
      timestampTotalHistory.push(totalMs);
      if (timestampTotalHistory.length > 600) timestampTotalHistory.shift();
    }
    buffer.unmap();
    timestampPendingSlots[slot] = 0;
  }).catch(() => { timestampPendingSlots[slot] = 0; });
}

const HDR_FORMAT = 'rgba16float';
const DEPTH_FORMAT = 'depth32float';
const TEXTURE_USAGE = GPUTextureUsage;
const BUFFER_USAGE = GPUBufferUsage;
const SHADER_STAGE = GPUShaderStage;
const VERTEX_FRAGMENT = SHADER_STAGE.VERTEX | SHADER_STAGE.FRAGMENT;

// Debug passes are selected with ?dbg=nosky,nobody,noorbit,…
const debugPasses = (queryParams.get('dbg') || '').split(',').filter(Boolean);
const isDebugPassEnabled = (name) => debugPasses.includes(name);

/** Compile a WGSL module and surface errors at boot (and always in headless). */
function createShaderModule(code, tag = '') {
  const module = device.createShaderModule({ code });
  module.getCompilationInfo().then((info) => {
    for (const message of info.messages) {
      if (message.type !== 'error' && !headlessMode) continue;
      const sourceLine = (code.split('\n')[message.lineNum - 1] || '').trim();
      console.error(
        `WGSL ${message.type} ${tag} ${message.lineNum}:${message.linePos} ${message.message}\n`
        + `   | ${sourceLine.slice(0, 180)}`,
      );
    }
  });
  return module;
}

const ADDITIVE_BLEND = {
  color: { srcFactor: 'one', dstFactor: 'one' },
  alpha: { srcFactor: 'one', dstFactor: 'one' },
};
const PREMULTIPLIED_BLEND = {
  color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
  alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
};

const clearAttachment = (view) => ({
  view,
  loadOp: 'clear',
  storeOp: 'store',
  clearValue: [0, 0, 0, 1],
});

/** 2D render texture with an optional MSAA sample count. */
function createRenderTexture(width, height, format, usage, options = {}) {
  return device.createTexture({
    size: [max(1, width), max(1, height)],
    format,
    usage,
    sampleCount: options.samples || 1,
    mipLevelCount: options.mips || 1,
  });
}

/**
 * Build a pipeline for the scene passes (vertex + fragment entry points).
 * The scene layout is shared by bodies, glow, rings, and ring particles.
 */
function createScenePipeline(code, vertexEntry, fragmentEntry, options = {}) {
  return device.createRenderPipeline(scenePipelineDescriptor(createShaderModule(code), vertexEntry, fragmentEntry, options));
}

/** Descriptor of a scene-pass pipeline; `constants` sets the WGSL overrides. */
function scenePipelineDescriptor(module, vertexEntry, fragmentEntry, options = {}) {
  const constants = options.constants;
  return {
    layout: options.layout || scenePipelineLayout,
    vertex: { module, entryPoint: vertexEntry, constants },
    fragment: { module, entryPoint: fragmentEntry, constants, targets: [{ format: HDR_FORMAT, blend: options.blend }] },
    primitive: { topology: options.topology || 'triangle-list', cullMode: 'none' },
    depthStencil: options.depth === false
      ? undefined
      : { format: DEPTH_FORMAT, depthWriteEnabled: !options.noWrite, depthCompare: 'greater' },
    multisample: { count: AA },
  };
}

/** Descriptor of a fullscreen (or line/triangle) pipeline, with an automatic layout by default. */
function fullscreenPipelineDescriptor(shaderModule, options = {}) {
  return {
    layout: options.layout || 'auto',
    vertex: { module: shaderModule, entryPoint: 'vs' },
    fragment: {
      module: shaderModule,
      entryPoint: options.fs || 'fs',
      targets: [{ format: options.fmt || HDR_FORMAT, blend: options.blend }],
    },
    primitive: options.topology ? { topology: options.topology } : undefined,
    depthStencil: options.depth
      ? { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: options.depth }
      : undefined,
    multisample: options.ms ? { count: AA } : undefined,
  };
}

/** Build a fullscreen (or line/triangle) pipeline using an automatic layout. */
function createFullscreenPipeline(shaderModule, options = {}) {
  return device.createRenderPipeline(fullscreenPipelineDescriptor(shaderModule, options));
}

/**
 * Pipelines of the boot, built asynchronously. A synchronous pipeline is
 * compiled in the order of the calls, one after the other, and the first frame
 * waits for all of them; asynchronous ones may be compiled side by side on
 * other threads (Chrome does) while the page goes on with the world. Each
 * resolved pipeline is handed to `assign`; bootPipelinesBuilt() waits for all.
 * A pipeline that fails is built again synchronously, which reports the error
 * as before.
 */
const bootPipelines = [];
function buildRenderPipeline(descriptor, assign) {
  bootPipelines.push(device.createRenderPipelineAsync(descriptor)
    .catch(() => device.createRenderPipeline(descriptor)).then(assign));
}
function buildComputePipeline(descriptor, assign) {
  bootPipelines.push(device.createComputePipelineAsync(descriptor)
    .catch(() => device.createComputePipeline(descriptor)).then(assign));
}
async function bootPipelinesBuilt() {
  await Promise.all(bootPipelines);
  bootPipelines.length = 0;
}
