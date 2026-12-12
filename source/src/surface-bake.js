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
// Texels evaluated per frame: the bake is spread over a few frames so that a
// change of focus never stalls the view.
const BAKE_TEXELS_PER_FRAME = 1 << 18;
const BAKE_PARAM_STRIDE = 256;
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
    size: BAKE_PARAM_STRIDE * BAKE_LEVELS * 6,
    usage: BUFFER_USAGE.UNIFORM | BUFFER_USAGE.COPY_DST,
  });
  bakeParamFloats = new Float32Array(BAKE_PARAM_STRIDE / 4 * BAKE_LEVELS * 6);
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
          { binding: 5, resource: landTexture.createView() },
          { binding: 6, resource: landSampler },
        ],
      });
      const groups = [];
      for (let level = 0; level < BAKE_LEVELS; level++) {
        const albedoLevel = bakeAlbedoTexture.createView({ dimension: '2d-array', baseMipLevel: level, mipLevelCount: 1 });
        const materialLevel = bakeMaterialTexture.createView({ dimension: '2d-array', baseMipLevel: level, mipLevelCount: 1 });
        for (let face = 0; face < 6; face++) {
          groups.push(device.createBindGroup({
            layout: layout1,
            entries: [
              { binding: 0, resource: { buffer: bakeParamBuffer, offset: (level * 6 + face) * BAKE_PARAM_STRIDE, size: 32 } },
              { binding: 1, resource: albedoLevel },
              { binding: 2, resource: materialLevel },
            ],
          }));
        }
      }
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
  for (let level = 0; level < BAKE_LEVELS; level++) {
    const size = BAKE_SIZE >> level;
    for (let face = 0; face < 6; face++) {
      const o = (level * 6 + face) * stride;
      bakeParamFloats[o] = size;
      bakeParamFloats[o + 1] = BAKE_TEXEL_FOOTPRINT * (1 << level);
      bakeParamFloats[o + 2] = face;
      bakeParamFloats[o + 3] = body.kind;
      bakeParamFloats[o + 4] = body.seed;
      surfaceBake.jobs.push({ group: level * 6 + face, size });
    }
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

/**
 * Called once per frame before the scene is encoded: (re)bake when the camera
 * settles on or approaches a static world, a slice of texels at a time.
 */
function updateSurfaceBake() {
  if (!bakePipeline || surfaceBakeDisabled()) return;
  const target = pickBakeTarget();
  if (target < 0) return;
  if (surfaceBake.body !== target) startSurfaceBake(target);
  if (surfaceBake.ready) return;

  const encoder = device.createCommandEncoder();
  const pass = encoder.beginComputePass();
  pass.setPipeline(bakePipeline);
  pass.setBindGroup(0, bakeBindGroups.shared);
  let budget = headlessMode ? Infinity : BAKE_TEXELS_PER_FRAME;
  while (surfaceBake.next < surfaceBake.jobs.length && budget > 0) {
    const job = surfaceBake.jobs[surfaceBake.next++];
    pass.setBindGroup(1, bakeBindGroups.groups[job.group]);
    const groups = Math.ceil(job.size / 8);
    pass.dispatchWorkgroups(groups, groups, 1);
    budget -= job.size * job.size;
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
