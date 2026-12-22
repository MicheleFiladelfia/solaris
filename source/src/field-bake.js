// ============================================================================
// field-bake.js — cubemaps of the slow noise fields of the world in front of
// the camera (Earth, Moon, Mars, Jupiter, Saturn).
//
// Domain warps, region masks and the low octaves of every noise layer change
// over tens of pixels, but up close they were most of the cost of a frame:
// each octave is ~0.1 ms at full screen. They are functions of the direction
// alone (in the ground, cloud or jet frame), so they are evaluated once into
// half-float cubemaps; the body shaders read them back and evaluate only the
// octaves too fine for a texel. fieldTexel() in shader-bodies.js defines the
// layers, with the same functions the shaders fall back to while a field is
// missing, so the picture does not change when it arrives.
// ============================================================================

const FIELD_SIZE = 512; // 12.6 MB per layer; 768 looks the same (> 50 dB)
const FIELD_TEXELS_PER_FRAME = 1 << 17; // a bigger slice queued frames on the GPU
const FIELD_PARAM_STRIDE = 256;
const FIELD_MAX_LAYERS = 5;
/** kind -> [shader module (0 rocky, 1 Earth, 2 giant), cubemap layers]. */
const FIELD_KINDS = new Map([[3, [1, 5]], [4, [0, 3]], [5, [0, 4]], [6, [2, 3]], [7, [2, 2]]]);
// Angular radius from which a world is worth a field, and how much larger
// another one must look before it takes over.
const FIELD_MIN_ANGLE = 0.12;
const FIELD_SWITCH_RATIO = 1.4;

let fieldTexture = null;
let fieldView = null;
let fieldParamBuffer = null;
const fieldParamFloats = new Float32Array(FIELD_PARAM_STRIDE / 4 * FIELD_MAX_LAYERS * 6 * 4);
const fieldPipelines = [null, null, null];
const fieldBake = { body: -1, layers: 0, ready: false, next: 0, jobs: [], groups: [] };

const fieldBakeDisabled = () => queryParams.has('nofield') || isDebugPassEnabled('nofield');

function createFieldTexture(size, layers) {
  fieldTexture = device.createTexture({
    size: [size, size, 6 * layers], format: 'rgba16float',
    usage: TEXTURE_USAGE.TEXTURE_BINDING | TEXTURE_USAGE.STORAGE_BINDING,
  });
  fieldView = fieldTexture.createView({ dimension: 'cube-array' });
}

/** A one-texel placeholder keeps the scene bind group valid until a field is needed. */
function initFieldBakeTextures() {
  createFieldTexture(1, 1);
  fieldParamBuffer = device.createBuffer({
    size: fieldParamFloats.byteLength,
    usage: BUFFER_USAGE.UNIFORM | BUFFER_USAGE.COPY_DST,
  });
}

/** Compile the bake of one shader family off the main thread, on first use. */
function requestFieldPipeline(family) {
  if (fieldPipelines[family]) return;
  fieldPipelines[family] = { pipeline: null };
  const module = createShaderModule([W_BODY, W_BODY_EARTH, W_BODY_GIANT][family] + W_FIELD_BAKE, 'field bake');
  const pending = device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'fieldBake' } })
    .then((pipeline) => { fieldPipelines[family].pipeline = pipeline; })
    .catch((error) => console.warn('field bake unavailable:', error))
    .finally(() => sceneVariantsPending.delete(pending));
  sceneVariantsPending.add(pending);
}

/** Allocate the layers of a new world and queue every (layer, face, band). */
function startFieldBake(bodyIndex, family, layers) {
  const body = BODY[bodyIndex];
  const pipeline = fieldPipelines[family].pipeline;
  if (fieldBake.layers !== layers) {
    deferredDestroy([fieldTexture]);
    createFieldTexture(FIELD_SIZE, layers);
    createSceneBindGroup();
  }
  fieldBake.body = bodyIndex;
  fieldBake.layers = layers;
  fieldBake.ready = false;
  fieldBake.next = 0;
  fieldBake.jobs.length = 0;
  fieldBake.groups.length = 0;
  const bands = Math.ceil(FIELD_SIZE * FIELD_SIZE / FIELD_TEXELS_PER_FRAME);
  const rows = Math.ceil(FIELD_SIZE / bands / 8) * 8;
  const output = fieldTexture.createView({ dimension: '2d-array' });
  for (let layer = 0; layer < layers; layer++) {
    for (let face = 0; face < 6; face++) {
      for (let row = 0; row < FIELD_SIZE; row += rows) {
        const j = fieldBake.jobs.length;
        const o = j * FIELD_PARAM_STRIDE / 4;
        fieldParamFloats[o] = FIELD_SIZE;
        fieldParamFloats[o + 1] = layer;
        fieldParamFloats[o + 2] = face;
        fieldParamFloats[o + 3] = body.kind;
        fieldParamFloats[o + 4] = body.seed;
        fieldParamFloats[o + 5] = row;
        fieldBake.jobs.push(min(rows, FIELD_SIZE - row));
        fieldBake.groups.push(device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: fieldParamBuffer, offset: j * FIELD_PARAM_STRIDE, size: 32 } },
            { binding: 1, resource: output },
          ],
        }));
      }
    }
  }
  gpuQueue.writeBuffer(fieldParamBuffer, 0, fieldParamFloats);
}

/** The world that fills most of the view, with hysteresis; -1 when none does. */
function pickFieldTarget() {
  let best = -1;
  let bestAngle = FIELD_MIN_ANGLE;
  let currentAngle = 0;
  for (let i = 0; i < BODY.length; i++) {
    if (!FIELD_KINDS.has(BODY[i].kind)) continue;
    const angle = atan2(BODY[i].R, max(bodyDistances[i], BODY[i].R));
    if (i === fieldBake.body) currentAngle = angle;
    if (angle > bestAngle) { bestAngle = angle; best = i; }
  }
  if (best >= 0 && best !== fieldBake.body && currentAngle > FIELD_MIN_ANGLE
    && bestAngle < currentAngle * FIELD_SWITCH_RATIO) return fieldBake.body;
  return best;
}

/** Once per frame: advance the field of the world in front by a slice of texels. */
function updateFieldBake() {
  if (fieldBakeDisabled()) return;
  const target = pickFieldTarget();
  if (target < 0) return;
  const [family, layers] = FIELD_KINDS.get(BODY[target].kind);
  requestFieldPipeline(family);
  const { pipeline } = fieldPipelines[family];
  if (!pipeline) return;
  if (fieldBake.body !== target) startFieldBake(target, family, layers);
  if (fieldBake.ready) return;

  const encoder = device.createCommandEncoder();
  const pass = encoder.beginComputePass();
  pass.setPipeline(pipeline);
  let budget = headlessMode ? Infinity : FIELD_TEXELS_PER_FRAME;
  while (fieldBake.next < fieldBake.jobs.length && budget > 0) {
    const rows = fieldBake.jobs[fieldBake.next];
    pass.setBindGroup(0, fieldBake.groups[fieldBake.next++]);
    pass.dispatchWorkgroups(FIELD_SIZE / 8, Math.ceil(rows / 8));
    budget -= FIELD_SIZE * rows;
  }
  pass.end();
  gpuQueue.submit([encoder.finish()]);
  fieldBake.ready = fieldBake.next >= fieldBake.jobs.length;
}

/** U.sunx.w: record slot + 1 of the world whose field is ready, 0 for none. */
function fieldSlotUniform() {
  const slot = fieldBake.ready && fieldBake.body >= 0 && !fieldBakeDisabled() ? bodySlot[fieldBake.body] : -1;
  return slot >= 0 ? slot + 1 : 0;
}
