// ============================================================================
// gpu-textures.js — static world textures: the Earth land mask, the baked
// galaxy cubemap, the star buffer, and their samplers.
// ============================================================================

let landTexture;
let landSampler;
let ringLutTexture;
let ringLutView;
let ringLutSampler;
let ringMsTexture;
let ringMsView;
let ringMsSampler;
let ringShadowTexture;
let ringShadowView;
let ringShadowSampler;
let skyTexture;
let skyTextureView;
let skySampler;
let skyMatrix;
let skyMipLevels;

let starData;
let starBuffer;
let starCount;
let planetPointData = null;

/** Build all static textures and the star storage buffer. */
function initGpuTextures() {
  // Earth: signed coast distance + elevation/depth proxies.
  const land = buildLandTexture();
  landTexture = device.createTexture({
    size: [land.width, land.height],
    format: 'rgba8unorm',
    mipLevelCount: 12,
    usage: TEXTURE_USAGE.TEXTURE_BINDING | TEXTURE_USAGE.COPY_DST | TEXTURE_USAGE.RENDER_ATTACHMENT,
  });
  gpuQueue.writeTexture(
    { texture: landTexture },
    land.pixels,
    { bytesPerRow: land.width * 4 },
    [land.width, land.height],
  );

  // Runtime-generated 8192-texel mipmapped RGBA16F Saturn ring profile LUT
  // (tau/4.5, albedo, warmth, dust). No external texture file is involved.
  const ringChain = buildSaturnRingMipChain(8192);
  ringLutTexture = device.createTexture({
    size: [ringChain.levels[0].width, 1],
    format: 'rgba16float',
    mipLevelCount: ringChain.levels.length,
    usage: TEXTURE_USAGE.TEXTURE_BINDING | TEXTURE_USAGE.COPY_DST,
  });
  for (let mipLevel = 0; mipLevel < ringChain.levels.length; mipLevel++) {
    const level = ringChain.levels[mipLevel];
    gpuQueue.writeTexture(
      { texture: ringLutTexture, mipLevel },
      level.data,
      { bytesPerRow: level.width * 8 },
      [level.width, 1],
    );
  }
  ringLutView = ringLutTexture.createView();
  ringLutSampler = device.createSampler({
    magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear',
    addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge',
  });
  const ringTableSampler = device.createSampler({
    magFilter: 'linear', minFilter: 'linear',
    addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge',
  });

  // Runtime doubling/adding LUT for ring reflectance (R) and transmittance (T).
  // x = optical depth 0..4.5, y = single-scattering albedo 0..1. No texture file.
  const ringMs = buildRingDoublingLut(32, 64);
  const ringMsPixels = new Uint8Array(ringMs.data.length);
  for (let i = 0; i < ringMs.data.length; i++) {
    ringMsPixels[i] = round(clamp(ringMs.data[i], 0, 1) * 255);
  }
  ringMsTexture = device.createTexture({
    size: [ringMs.width, ringMs.height],
    format: 'rgba8unorm',
    usage: TEXTURE_USAGE.TEXTURE_BINDING | TEXTURE_USAGE.COPY_DST,
  });
  gpuQueue.writeTexture(
    { texture: ringMsTexture },
    ringMsPixels,
    { bytesPerRow: ringMs.width * 4 },
    [ringMs.width, ringMs.height],
  );
  ringMsView = ringMsTexture.createView();
  ringMsSampler = ringTableSampler;

  // Runtime radial-vertical adding LUT for ring-on-ring shadows. x = radius
  // 1.11..2.33, y = |sin(solar elevation)| 0..1; rg = (transmittance,
  // reflectance). Replaces the seven-sample shader loop with one lookup.
  const ringShadow = buildRingShadowLut(64, 24, 12, 128);
  const ringShadowPixels = new Uint8Array(ringShadow.data.length);
  for (let i = 0; i < ringShadow.data.length; i++) {
    ringShadowPixels[i] = round(clamp(ringShadow.data[i], 0, 1) * 255);
  }
  ringShadowTexture = device.createTexture({
    size: [ringShadow.width, ringShadow.height, ringShadow.depth],
    dimension: '3d',
    format: 'rgba8unorm',
    usage: TEXTURE_USAGE.TEXTURE_BINDING | TEXTURE_USAGE.COPY_DST,
  });
  gpuQueue.writeTexture(
    { texture: ringShadowTexture },
    ringShadowPixels,
    { bytesPerRow: ringShadow.width * 4, rowsPerImage: ringShadow.height },
    [ringShadow.width, ringShadow.height, ringShadow.depth],
  );
  ringShadowView = ringShadowTexture.createView({ dimension: '3d' });
  ringShadowSampler = ringTableSampler;

  // Galaxy cubemap: filled by bakeSkyCubemap() after the pipelines exist.
  skyMatrix = galacticMatrix();
  skyMipLevels = mipChainLevels(SKY);
  skyTexture = device.createTexture({
    size: [SKY, SKY, 6],
    format: HDR_FORMAT,
    mipLevelCount: skyMipLevels,
    usage: TEXTURE_USAGE.TEXTURE_BINDING | TEXTURE_USAGE.RENDER_ATTACHMENT | TEXTURE_USAGE.STORAGE_BINDING,
  });
  skyTextureView = skyTexture.createView({ dimension: 'cube' });

  skySampler = device.createSampler({
    magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear',
    addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge', maxAnisotropy: 1,
  });
  landSampler = device.createSampler({
    magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear',
    addressModeU: 'repeat', addressModeV: 'clamp-to-edge',
  });

  // Point stars are stored as directions + flux + colour, not as a texture.
  starCount = qualityLevel > 1 ? 12000 : qualityLevel ? 22000 : 36000;
  starData = buildStars(starCount, 47, clock.simDays);
  starEpochDays = clock.simDays;
  // the buffer ends with slots for unresolved planets (scene-instances.js)
  planetPointData = new Float32Array(40 * 8);
  starBuffer = device.createBuffer({
    size: starData.byteLength + planetPointData.byteLength,
    usage: BUFFER_USAGE.STORAGE | BUFFER_USAGE.COPY_DST,
  });
  gpuQueue.writeBuffer(starBuffer, 0, starData);
}

let starEpochDays = 0;
const starEpochScratch = [0, 0, 0];

/**
 * Proper motion: move the catalogue stars to the current epoch when the
 * clock has drifted by more than half a year (a 9,000-star rewrite, <1 ms).
 */
function refreshStarEpoch() {
  if (!starBuffer || abs(clock.simDays - starEpochDays) < 182) return;
  starEpochDays = clock.simDays;
  const catalog = starCatalog();
  const years = starEpochDays / 365.25;
  const n = min(catalog.n, starCount);
  for (let k = 0; k < n; k++) {
    catalogStarDirection(k, years, starEpochScratch);
    starData[k * 8] = starEpochScratch[0];
    starData[k * 8 + 1] = starEpochScratch[1];
    starData[k * 8 + 2] = starEpochScratch[2];
  }
  gpuQueue.writeBuffer(starBuffer, 0, starData, 0, n * 8);
}
