// ============================================================================
// gpu-textures.js — static world textures: the Earth land mask, the baked
// galaxy cubemap, the star buffer, and their samplers.
// ============================================================================

let landTexture;
let landSampler;
let skyTexture;
let skyTextureView;
let skySampler;
let skyMatrix;
let skyMipLevels;

let starData;
let starBuffer;
let starCount;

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

  // Galaxy cubemap: filled by bakeSkyCubemap() after the pipelines exist.
  skyMatrix = galacticMatrix();
  skyMipLevels = 1 + floor(log2(SKY));
  skyTexture = device.createTexture({
    size: [SKY, SKY, 6],
    format: HDR_FORMAT,
    mipLevelCount: skyMipLevels,
    usage: TEXTURE_USAGE.TEXTURE_BINDING | TEXTURE_USAGE.RENDER_ATTACHMENT,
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
  starData = buildStars(starCount, 47);
  starBuffer = device.createBuffer({
    size: starData.byteLength,
    usage: BUFFER_USAGE.STORAGE | BUFFER_USAGE.COPY_DST,
  });
  gpuQueue.writeBuffer(starBuffer, 0, starData);
}
