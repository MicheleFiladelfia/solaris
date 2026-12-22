// ============================================================================
// gpu-bindings.js — bind-group layouts and the long-lived bind groups.
// Every layout mirrors the @group/@binding declarations in the WGSL passes.
// Each init helper owns one pipeline family.
// ============================================================================

let sceneBindGroupLayout;
let scenePipelineLayout;
let sceneBindGroup;

let skyBindGroupLayout;
let skyPipelineLayout;
let skyBindGroup;

let starBindGroupLayout;
let starPipelineLayout;
let starBindGroup;

let ringParticleBindGroupLayout;
let ringParticlePipelineLayout;
let ringCullBindGroupLayout;
let ringCullPipelineLayout;
let hiZCullBindGroupLayout;
let hiZCullBindGroup;

let orbitBindGroupLayout;
let orbitPipelineLayout;
let orbitDimBindGroup;
let orbitHotBindGroup;
let orbitMoonBindGroup;
let orbitVelocityBindGroup;

let beltBindGroupLayout;
let beltPipelineLayout;
let beltBindGroup;
let kuiperBindGroup;
let markerBindGroup;
let beltCullBindGroupLayout;
let beltCullPipelineLayout;
let beltCullBindGroup;
let kuiperCullBindGroup;
let beltNearBindGroupLayout;
let beltNearPipelineLayout;
let beltNearBindGroup;

let taaBindGroupLayout;
let taaPipelineLayout;

let velocityBindGroupLayout;
let velocityPipelineLayout;
let velocityBindGroup;

/** Rebuilt when the noise-field cubemap is reallocated (field-bake.js). */
function createSceneBindGroup() {
  sceneBindGroup = device.createBindGroup({
    layout: sceneBindGroupLayout,
    entries: [
      { binding: 0, resource: { buffer: uniformBuffer } },
      { binding: 1, resource: { buffer: bodyBuffer } },
      { binding: 2, resource: { buffer: casterBuffer } },
      { binding: 3, resource: skyTextureView },
      { binding: 4, resource: skySampler },
      { binding: 5, resource: landTexture.createView() },
      { binding: 6, resource: landSampler },
      { binding: 7, resource: ringLutView },
      { binding: 8, resource: ringLutSampler },
      { binding: 9, resource: ringMsView },
      { binding: 10, resource: ringMsSampler },
      { binding: 13, resource: bakeAlbedoView },
      { binding: 14, resource: bakeMaterialView },
      { binding: 15, resource: bakeSampler },
      { binding: 16, resource: fieldView },
    ],
  });
}

/** Main world pass: camera/body/caster uniforms, sky cubemap, land mask. */
function initSceneBinding() {
  sceneBindGroupLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: VERTEX_FRAGMENT, buffer: {} },
      { binding: 1, visibility: VERTEX_FRAGMENT, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: VERTEX_FRAGMENT, buffer: { type: 'read-only-storage' } },
      { binding: 3, visibility: VERTEX_FRAGMENT, texture: { sampleType: 'float', viewDimension: 'cube' } },
      { binding: 4, visibility: VERTEX_FRAGMENT, sampler: {} },
      { binding: 5, visibility: VERTEX_FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 6, visibility: VERTEX_FRAGMENT, sampler: {} },
      { binding: 7, visibility: VERTEX_FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 8, visibility: VERTEX_FRAGMENT, sampler: { type: 'filtering' } },
      { binding: 9, visibility: VERTEX_FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 10, visibility: VERTEX_FRAGMENT, sampler: { type: 'filtering' } },
      { binding: 13, visibility: VERTEX_FRAGMENT, texture: { sampleType: 'float', viewDimension: 'cube' } },
      { binding: 14, visibility: VERTEX_FRAGMENT, texture: { sampleType: 'float', viewDimension: 'cube' } },
      { binding: 15, visibility: VERTEX_FRAGMENT, sampler: { type: 'filtering' } },
      { binding: 16, visibility: SHADER_STAGE.FRAGMENT, texture: { sampleType: 'float', viewDimension: 'cube-array' } },
    ],
  });
  scenePipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [sceneBindGroupLayout] });
  createSceneBindGroup();
}

/** Background sky cubemap. */
function initSkyBinding() {
  skyBindGroupLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: VERTEX_FRAGMENT, buffer: {} },
      { binding: 1, visibility: VERTEX_FRAGMENT, texture: { sampleType: 'float', viewDimension: 'cube' } },
      { binding: 2, visibility: VERTEX_FRAGMENT, sampler: {} },
    ],
  });
  skyPipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [skyBindGroupLayout] });
  skyBindGroup = device.createBindGroup({
    layout: skyBindGroupLayout,
    entries: [
      { binding: 0, resource: { buffer: uniformBuffer } },
      { binding: 1, resource: skyTextureView },
      { binding: 2, resource: skySampler },
    ],
  });
}

/** Native-resolution point stars. */
function initStarBinding() {
  starBindGroupLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: VERTEX_FRAGMENT, buffer: {} },
      { binding: 1, visibility: VERTEX_FRAGMENT, buffer: { type: 'read-only-storage' } },
    ],
  });
  starPipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [starBindGroupLayout] });
  starBindGroup = device.createBindGroup({
    layout: starBindGroupLayout,
    entries: [
      { binding: 0, resource: { buffer: uniformBuffer } },
      { binding: 1, resource: { buffer: starBuffer } },
    ],
  });
}

/** Ring particles share the scene body records but have their own instance buffer. */
function initRingParticleBinding() {
  ringParticleBindGroupLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: VERTEX_FRAGMENT, buffer: {} },
      { binding: 1, visibility: VERTEX_FRAGMENT, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: VERTEX_FRAGMENT, buffer: { type: 'read-only-storage' } },
      { binding: 3, visibility: VERTEX_FRAGMENT, buffer: {} },
      { binding: 4, visibility: VERTEX_FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 5, visibility: VERTEX_FRAGMENT, sampler: {} },
      { binding: 6, visibility: VERTEX_FRAGMENT, buffer: { type: 'read-only-storage' } },
      { binding: 7, visibility: VERTEX_FRAGMENT, buffer: { type: 'read-only-storage' } },
    ],
  });
  ringParticlePipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [ringParticleBindGroupLayout] });
  ringCullBindGroupLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: SHADER_STAGE.COMPUTE, buffer: {} },
      { binding: 1, visibility: SHADER_STAGE.COMPUTE, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: SHADER_STAGE.COMPUTE, buffer: { type: 'read-only-storage' } },
      { binding: 3, visibility: SHADER_STAGE.COMPUTE, buffer: {} },
      { binding: 4, visibility: SHADER_STAGE.COMPUTE, buffer: { type: 'storage' } },
      { binding: 5, visibility: SHADER_STAGE.COMPUTE, buffer: { type: 'storage' } },
      { binding: 6, visibility: SHADER_STAGE.COMPUTE, buffer: { type: 'storage' } },
    ],
  });
  hiZCullBindGroupLayout = device.createBindGroupLayout({
    entries: [{ binding: 0, visibility: SHADER_STAGE.COMPUTE, texture: { sampleType: 'unfilterable-float' } }],
  });
  ringCullPipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [ringCullBindGroupLayout, hiZCullBindGroupLayout] });
}

/** Heliocentric and local moon orbit polylines, with one palette per draw. */
function initOrbitBindings() {
  orbitBindGroupLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: VERTEX_FRAGMENT, buffer: {} },
      { binding: 1, visibility: VERTEX_FRAGMENT, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: VERTEX_FRAGMENT, buffer: {} },
    ],
  });
  orbitPipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [orbitBindGroupLayout] });
  orbitDimBindGroup = device.createBindGroup({
    layout: orbitBindGroupLayout,
    entries: [
      { binding: 0, resource: { buffer: uniformBuffer } },
      { binding: 1, resource: { buffer: orbitPathBuffer } },
      { binding: 2, resource: { buffer: orbitDimUniformBuffer } },
    ],
  });
  orbitHotBindGroup = device.createBindGroup({
    layout: orbitBindGroupLayout,
    entries: [
      { binding: 0, resource: { buffer: uniformBuffer } },
      { binding: 1, resource: { buffer: orbitPathBuffer } },
      { binding: 2, resource: { buffer: orbitHotUniformBuffer } },
    ],
  });
  orbitMoonBindGroup = device.createBindGroup({
    layout: orbitBindGroupLayout,
    entries: [
      { binding: 0, resource: { buffer: uniformBuffer } },
      { binding: 1, resource: { buffer: moonOrbitBuffer } },
      { binding: 2, resource: { buffer: orbitMoonUniformBuffer } },
    ],
  });
  orbitVelocityBindGroup = device.createBindGroup({
    layout: orbitBindGroupLayout,
    entries: [
      { binding: 0, resource: { buffer: uniformBuffer } },
      { binding: 1, resource: { buffer: moonOrbitBuffer } },
      { binding: 2, resource: { buffer: moonOrbitVelocityBuffer } },
    ],
  });
}

/** Main belt/Trojan and Kuiper instance buffers, plus the marker buffer. */
function initBeltBindings() {
  beltBindGroupLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: VERTEX_FRAGMENT, buffer: {} },
      { binding: 1, visibility: VERTEX_FRAGMENT, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: VERTEX_FRAGMENT, buffer: { type: 'read-only-storage' } },
    ],
  });
  beltPipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [beltBindGroupLayout] });
  beltBindGroup = device.createBindGroup({
    layout: beltBindGroupLayout,
    entries: [
      { binding: 0, resource: { buffer: uniformBuffer } },
      { binding: 1, resource: { buffer: beltBuffer } },
      { binding: 2, resource: { buffer: beltVisibleBuffer } },
    ],
  });
  kuiperBindGroup = device.createBindGroup({
    layout: beltBindGroupLayout,
    entries: [
      { binding: 0, resource: { buffer: uniformBuffer } },
      { binding: 1, resource: { buffer: kuiperBuffer } },
      { binding: 2, resource: { buffer: kuiperVisibleBuffer } },
    ],
  });
  markerBindGroup = device.createBindGroup({
    layout: beltBindGroupLayout,
    entries: [
      { binding: 0, resource: { buffer: uniformBuffer } },
      { binding: 1, resource: { buffer: markerBuffer } },
      { binding: 2, resource: { buffer: beltVisibleBuffer } },
    ],
  });
  beltCullBindGroupLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: SHADER_STAGE.COMPUTE, buffer: {} },
      { binding: 1, visibility: SHADER_STAGE.COMPUTE, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: SHADER_STAGE.COMPUTE, buffer: { type: 'storage' } },
      { binding: 3, visibility: SHADER_STAGE.COMPUTE, buffer: { type: 'storage' } },
    ],
  });
  beltCullPipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [beltCullBindGroupLayout, hiZCullBindGroupLayout] });
  beltCullBindGroup = device.createBindGroup({
    layout: beltCullBindGroupLayout,
    entries: [
      { binding: 0, resource: { buffer: uniformBuffer } },
      { binding: 1, resource: { buffer: beltBuffer } },
      { binding: 2, resource: { buffer: beltVisibleBuffer } },
      { binding: 3, resource: { buffer: beltIndirectBuffer } },
    ],
  });
  kuiperCullBindGroup = device.createBindGroup({
    layout: beltCullBindGroupLayout,
    entries: [
      { binding: 0, resource: { buffer: uniformBuffer } },
      { binding: 1, resource: { buffer: kuiperBuffer } },
      { binding: 2, resource: { buffer: kuiperVisibleBuffer } },
      { binding: 3, resource: { buffer: kuiperIndirectBuffer } },
    ],
  });

  beltNearBindGroupLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: VERTEX_FRAGMENT, buffer: {} },
      { binding: 1, visibility: VERTEX_FRAGMENT, buffer: {} },
    ],
  });
  beltNearPipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [beltNearBindGroupLayout] });
  beltNearBindGroup = device.createBindGroup({
    layout: beltNearBindGroupLayout,
    entries: [
      { binding: 0, resource: { buffer: uniformBuffer } },
      { binding: 1, resource: { buffer: beltNearParamsBuffer } },
    ],
  });
}

/** Optional temporal-history binding; textures are created with the targets. */
function initTaaBinding() {
  taaBindGroupLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: VERTEX_FRAGMENT, buffer: {} },
      { binding: 1, visibility: VERTEX_FRAGMENT, sampler: {} },
      { binding: 2, visibility: VERTEX_FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 3, visibility: VERTEX_FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 4, visibility: VERTEX_FRAGMENT, texture: { sampleType: 'depth', multisampled: true } },
      { binding: 5, visibility: VERTEX_FRAGMENT, texture: { sampleType: 'float' } },
    ],
  });
  taaPipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [taaBindGroupLayout] });
}

/** Motion-vector pass: uniform + current/previous body centres. */
function initVelocityBinding() {
  velocityBindGroupLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: VERTEX_FRAGMENT, buffer: {} },
      { binding: 1, visibility: VERTEX_FRAGMENT, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: VERTEX_FRAGMENT, buffer: { type: 'read-only-storage' } },
    ],
  });
  velocityPipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [velocityBindGroupLayout] });
  velocityBindGroup = device.createBindGroup({
    layout: velocityBindGroupLayout,
    entries: [
      { binding: 0, resource: { buffer: uniformBuffer } },
      { binding: 1, resource: { buffer: velocityBuffer } },
      { binding: 2, resource: { buffer: prevBodyBuffer } },
    ],
  });
}

/** Create every layout and bind group used by the frame encoder. */
function initGpuBindings() {
  initSceneBinding();
  initSkyBinding();
  initStarBinding();
  initRingParticleBinding();
  initOrbitBindings();
  initBeltBindings();
  initTaaBinding();
  initVelocityBinding();
}
