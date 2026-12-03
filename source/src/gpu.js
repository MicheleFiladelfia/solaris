// ============================================================================
// gpu.js — WebGPU device, caps, and the small factory helpers used by every
// pass. The device is requested once at startup; all renderer modules share it.
// ============================================================================

if (!navigator.gpu) failWithoutWebGpu(T('errWebGpu'));
const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
if (!adapter) failWithoutWebGpu(T('errAdapter'));

const device = await adapter.requestDevice();
device.addEventListener('uncapturederror', (event) => console.error('GPU: ' + event.error.message));
device.lost.then((lostInfo) => {
  if (lostInfo.reason === 'destroyed' || headlessMode) return;
  // Try one quality step down before giving up: the most common cause is an
  // out-of-memory allocation on a mobile GPU.
  if (qualityLevel < 2) {
    saveSetting('solaris', qualityLevel + 1);
    location.reload();
  }
  deviceDead = true;
  showFatalError(T('errLost'), { allowLowDetail: qualityLevel < 2 });
});

const gpuContext = canvas.getContext('webgpu');
const canvasFormat = navigator.gpu.getPreferredCanvasFormat();
const gpuQueue = device.queue;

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
  });
}

/**
 * Build a pipeline for the scene passes (vertex + fragment entry points).
 * The scene layout is shared by bodies, glow, rings, and ring particles.
 */
function createScenePipeline(code, vertexEntry, fragmentEntry, options = {}) {
  const module = createShaderModule(code);
  return device.createRenderPipeline({
    layout: options.layout || scenePipelineLayout,
    vertex: { module, entryPoint: vertexEntry },
    fragment: { module, entryPoint: fragmentEntry, targets: [{ format: HDR_FORMAT, blend: options.blend }] },
    primitive: { topology: options.topology || 'triangle-list', cullMode: 'none' },
    depthStencil: options.depth === false
      ? undefined
      : { format: DEPTH_FORMAT, depthWriteEnabled: !options.noWrite, depthCompare: 'greater' },
    multisample: { count: AA },
  });
}

/** Build a fullscreen (or line/triangle) pipeline using an automatic layout. */
function createFullscreenPipeline(shaderModule, options = {}) {
  return device.createRenderPipeline({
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
  });
}
