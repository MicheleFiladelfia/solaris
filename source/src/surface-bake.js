// ============================================================================
// surface-bake.js — bake the surface of the focused static world (albedo,
// relief, roughness, crater AO) into a mip-mapped cubemap once, so the body
// shader samples a texture instead of re-evaluating every noise octave each
// frame. Only worlds whose surface depends on position alone are baked:
// weather, seasons, volcanism and banded atmospheres stay procedural. Close
// up, when a pixel is finer than a texel, the shader returns to the
// procedural surface, so nothing is lost at the surface.
// ============================================================================

const BAKE_SIZE = qualityLevel > 1 ? 256 : qualityLevel ? 512 : 1024;
const BAKE_LEVELS = Math.log2(BAKE_SIZE) + 1;
// Arc length of a texel at the centre of a face, in body radii.
const BAKE_TEXEL_FOOTPRINT = 2 / BAKE_SIZE;
// Texels evaluated per frame: the bake is spread over about two seconds, a
// millisecond or two at a time. Larger slices overran the frame on the costly
// worlds and queued frames on the GPU after every change of focus. The tour
// bakes ahead of its cuts, at half the pace.
const BAKE_TEXELS_PER_FRAME = 1 << 16;
const BAKE_TOUR_TEXELS_PER_FRAME = 1 << 15;
const BAKE_PARAM_STRIDE = 256;
// Static job layout: every (level, face) split into row bands of at most
// BAKE_TOUR_TEXELS_PER_FRAME texels, so no single dispatch exceeds the budget (a
// whole 1024² face in one frame was a visible hitch on every change of focus).
const BAKE_JOBS = [];
for (let level = 0; level < BAKE_LEVELS; level++) {
  const size = BAKE_SIZE >> level;
  const bands = max(1, Math.ceil(size * size / BAKE_TOUR_TEXELS_PER_FRAME));
  const rows = size / bands;
  for (let face = 0; face < 6; face++) {
    for (let band = 0; band < bands; band++) BAKE_JOBS.push({ level, face, size, row0: band * rows, rows });
  }
}
// Mercury, Moon, Pluto, the icy and rocky moons, dwarfs and asteroids. Titan's
// surface is static too (its haze is drawn by the atmosphere pass).
const BAKEABLE_KINDS = new Set([1, 4, 10, 12, 13, 14, 15, 16, 17, 18, 21, 22, 23, 24, 25, 26, 27, 28, 29, 31, 32, 33]);

let bakeAlbedoTexture;
let bakeMaterialTexture;
let bakeAlbedoView;
let bakeMaterialView;
let bakeSampler;
let bakeParamBuffer;
let bakeParamFloats;
let bakePipeline = null;
let bakeBindGroups = null;
const surfaceBake = { body: -1, ready: false, jobs: [], next: 0 };

const surfaceBakeDisabled = () => queryParams.has('nobake') || isDebugPassEnabled('nobake');

/** Textures are created with the other long-lived resources (bound in the scene group). */
function initSurfaceBakeTextures() {
  const usage = TEXTURE_USAGE.TEXTURE_BINDING | TEXTURE_USAGE.STORAGE_BINDING;
  const descriptor = (format) => ({ size: [BAKE_SIZE, BAKE_SIZE, 6], format, mipLevelCount: BAKE_LEVELS, usage });
  // sqrt(albedo) + AO in 8 bits; relief vector + packed specular/roughness in half floats
  bakeAlbedoTexture = device.createTexture(descriptor('rgba8unorm'));
  bakeMaterialTexture = device.createTexture(descriptor('rgba16float'));
  bakeAlbedoView = bakeAlbedoTexture.createView({ dimension: 'cube' });
  bakeMaterialView = bakeMaterialTexture.createView({ dimension: 'cube' });
  bakeSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear' });
  bakeParamBuffer = device.createBuffer({
    size: BAKE_PARAM_STRIDE * BAKE_JOBS.length,
    usage: BUFFER_USAGE.UNIFORM | BUFFER_USAGE.COPY_DST,
  });
  bakeParamFloats = new Float32Array(BAKE_PARAM_STRIDE / 4 * BAKE_JOBS.length);
}

/** The bake shares the body shader's surf(); compile it off the main thread. */
function initSurfaceBakePipeline() {
  if (surfaceBakeDisabled()) return;
  const module = createShaderModule(W_BAKE, 'surface bake');
  device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'bake' } })
    .then((pipeline) => {
      const layout0 = pipeline.getBindGroupLayout(0);
      const layout1 = pipeline.getBindGroupLayout(1);
      const shared = device.createBindGroup({
        layout: layout0,
        entries: [
          { binding: 0, resource: { buffer: uniformBuffer } },
        ],
      });
      const albedoLevels = [];
      const materialLevels = [];
      for (let level = 0; level < BAKE_LEVELS; level++) {
        albedoLevels.push(bakeAlbedoTexture.createView({ dimension: '2d-array', baseMipLevel: level, mipLevelCount: 1 }));
        materialLevels.push(bakeMaterialTexture.createView({ dimension: '2d-array', baseMipLevel: level, mipLevelCount: 1 }));
      }
      const groups = BAKE_JOBS.map((job, j) => device.createBindGroup({
        layout: layout1,
        entries: [
          { binding: 0, resource: { buffer: bakeParamBuffer, offset: j * BAKE_PARAM_STRIDE, size: 32 } },
          { binding: 1, resource: albedoLevels[job.level] },
          { binding: 2, resource: materialLevels[job.level] },
        ],
      }));
      bakeBindGroups = { shared, groups };
      bakePipeline = pipeline;
    })
    .catch((error) => console.warn('surface bake unavailable:', error));
}

/** Queue every (level, face) of a new world. */
function startSurfaceBake(bodyIndex) {
  const body = BODY[bodyIndex];
  surfaceBake.body = bodyIndex;
  surfaceBake.ready = false;
  surfaceBake.jobs.length = 0;
  surfaceBake.next = 0;
  const stride = BAKE_PARAM_STRIDE / 4;
  for (let j = 0; j < BAKE_JOBS.length; j++) {
    const job = BAKE_JOBS[j];
    const o = j * stride;
    bakeParamFloats[o] = job.size;
    bakeParamFloats[o + 1] = BAKE_TEXEL_FOOTPRINT * (1 << job.level);
    bakeParamFloats[o + 2] = job.face;
    bakeParamFloats[o + 3] = body.kind;
    bakeParamFloats[o + 4] = body.seed;
    bakeParamFloats[o + 5] = job.row0;
    bakeParamFloats[o + 6] = job.row0 + job.rows;
    surfaceBake.jobs.push(j);
  }
  gpuQueue.writeBuffer(bakeParamBuffer, 0, bakeParamFloats);
}

/** Pick which static world to keep baked: focus, or a close approached world. */
function pickBakeTarget() {
  let bestIdx = -1;
  let bestAng = 0;
  let focusAng = 0;
  for (let i = 0; i < BODY.length; i++) {
    const b = BODY[i];
    const dist = bodyDistances[i];
    const ang = atan2(b.R, max(dist, b.R));
    if (i === focus) focusAng = ang;
    if (BAKEABLE_KINDS.has(b.kind) && ang > bestAng) {
      bestAng = ang;
      bestIdx = i;
    }
  }
  if (!freeView && BAKEABLE_KINDS.has(BODY[focus].kind)) {
    return bestIdx >= 0 && bestIdx !== focus && bestAng > max(0.02, focusAng * 1.4) ? bestIdx : focus;
  }
  return bestIdx >= 0 && bestAng > 0.004 ? bestIdx : -1;
}

/** Seconds the tour needs to bake a world, with a margin for slower displays. */
const BAKE_TOUR_LEAD = 1.3 * BAKE_JOBS.reduce((n, job) => n + job.size * job.rows, 0) / BAKE_TOUR_TEXELS_PER_FRAME / 60;

/**
 * In the tour the next world is known: keep the one on screen if its bake is
 * ready, otherwise prepare the first one still far enough ahead to be ready
 * when it appears. A bake started at the cut came too late and cost most just
 * when the shot was changing.
 */
function pickTourBakeTarget() {
  const lead = BAKE_TOUR_LEAD * tour.speed;
  const { keys } = tourPlan;
  for (let i = 0; i < keys.length; i++) {
    const { index, run } = keys[i];
    if (!BAKEABLE_KINDS.has(BODY[index].kind) || (i && keys[i - 1].run === run)) continue;
    let last = i;
    while (last + 1 < keys.length && keys[last + 1].run === run) last++;
    if (tour.t > keys[last].t + keys[last].dt * 0.5) continue; // already behind
    if (index === surfaceBake.body || keys[i].t > tour.t + lead) return index;
  }
  return -1;
}

/**
 * Called once per frame before the scene is encoded: (re)bake when the camera
 * settles on or approaches a static world, a slice of texels at a time.
 */
function updateSurfaceBake() {
  if (!bakePipeline || surfaceBakeDisabled()) return;
  const target = tour && !headlessMode ? pickTourBakeTarget() : pickBakeTarget();
  if (target < 0) return;
  if (surfaceBake.body !== target) startSurfaceBake(target);
  if (surfaceBake.ready) return;

  const encoder = device.createCommandEncoder();
  const pass = encoder.beginComputePass();
  pass.setPipeline(bakePipeline);
  pass.setBindGroup(0, bakeBindGroups.shared);
  let budget = headlessMode ? Infinity : tour ? BAKE_TOUR_TEXELS_PER_FRAME : BAKE_TEXELS_PER_FRAME;
  while (surfaceBake.next < surfaceBake.jobs.length && budget > 0) {
    const j = surfaceBake.jobs[surfaceBake.next++];
    const job = BAKE_JOBS[j];
    pass.setBindGroup(1, bakeBindGroups.groups[j]);
    pass.dispatchWorkgroups(Math.ceil(job.size / 8), Math.ceil(job.rows / 8), 1);
    budget -= job.size * job.rows;
  }
  pass.end();
  gpuQueue.submit([encoder.finish()]);
  surfaceBake.ready = surfaceBake.next >= surfaceBake.jobs.length;
}

/** Uniform slots 72..75: baked record slot + 1, texel footprint, last mip. */
function writeSurfaceBakeUniforms(uniforms) {
  const slot = surfaceBake.ready && surfaceBake.body >= 0 && !surfaceBakeDisabled() ? bodySlot[surfaceBake.body] : -1;
  uniforms[72] = slot >= 0 ? slot + 1 : 0;
  uniforms[73] = BAKE_TEXEL_FOOTPRINT;
  uniforms[74] = BAKE_LEVELS - 1;
  uniforms[75] = isDebugPassEnabled('bakeview') ? 1 : 0;
}
