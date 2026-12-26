// ============================================================================
// sky.js — one-time GPU bake: fill the galaxy cubemap and generate mip chains
// for both the sky and the Earth land mask.
// ============================================================================

/**
 * Downsample an existing 2D texture array slice in place.
 * Each mip level is rendered from the previous one with a box filter.
 */
function generateMipChain(encoder, texture, baseLayer, mipCount, pipeline, sampler) {
  for (let level = 1; level < mipCount; level++) {
    const sourceView = texture.createView({
      dimension: '2d', baseArrayLayer: baseLayer, arrayLayerCount: 1,
      baseMipLevel: level - 1, mipLevelCount: 1,
    });
    const targetView = texture.createView({
      dimension: '2d', baseArrayLayer: baseLayer, arrayLayerCount: 1,
      baseMipLevel: level, mipLevelCount: 1,
    });

    const bindGroup = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: sourceView },
        { binding: 1, resource: sampler },
      ],
    });

    const pass = encoder.beginRenderPass({ colorAttachments: [clearAttachment(targetView)] });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bindGroup);
    pass.draw(3);
    pass.end();
  }
}

/** Compute box-downsample the sky mips, one dispatch per face and level. */
function generateSkyMipChain(encoder, texture, baseLayer, mipCount) {
  for (let level = 1; level < mipCount; level++) {
    const sourceView = texture.createView({
      dimension: '2d', baseArrayLayer: baseLayer, arrayLayerCount: 1,
      baseMipLevel: level - 1, mipLevelCount: 1,
    });
    const targetView = texture.createView({
      dimension: '2d', baseArrayLayer: baseLayer, arrayLayerCount: 1,
      baseMipLevel: level, mipLevelCount: 1,
    });
    const bindGroup = device.createBindGroup({
      layout: skyMipComputePipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: sourceView },
        { binding: 1, resource: targetView },
      ],
    });
    const size = mipChainSize(SKY, level);
    const pass = encoder.beginComputePass();
    pass.setPipeline(skyMipComputePipeline);
    pass.setBindGroup(0, bindGroup);
    pass.dispatchWorkgroups(Math.ceil(size / 8), Math.ceil(size / 8));
    pass.end();
  }
}

/** Bake all six faces of the Milky Way cubemap, then their mips. */
function bakeSkyCubemap() {
  const encoder = device.createCommandEncoder();
  // colours, extinction law and the nebulae, galaxies and dark clouds
  const table = skyBakeTable();
  const tableBuffer = device.createBuffer({
    size: table.byteLength,
    usage: BUFFER_USAGE.UNIFORM | BUFFER_USAGE.COPY_DST,
  });
  gpuQueue.writeBuffer(tableBuffer, 0, table);

  for (let face = 0; face < 6; face++) {
    // The bake shader receives the galactic basis in 3×vec4 + face/resolution.
    const uniforms = new Float32Array(16);
    uniforms.set(skyMatrix[0], 0);
    uniforms.set(skyMatrix[1], 4);
    uniforms.set(skyMatrix[2], 8);
    uniforms[12] = face;
    uniforms[13] = SKY;
    uniforms[14] = 1;

    const faceUniformBuffer = device.createBuffer({
      size: 64,
      usage: BUFFER_USAGE.UNIFORM | BUFFER_USAGE.COPY_DST,
    });
    gpuQueue.writeBuffer(faceUniformBuffer, 0, uniforms);

    const faceView = skyTexture.createView({
      dimension: '2d', baseArrayLayer: face, arrayLayerCount: 1,
      baseMipLevel: 0, mipLevelCount: 1,
    });
    const bindGroup = device.createBindGroup({
      layout: skyBakeComputePipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: faceUniformBuffer } },
        { binding: 1, resource: faceView },
        { binding: 2, resource: { buffer: tableBuffer } },
      ],
    });

    const pass = encoder.beginComputePass();
    pass.setPipeline(skyBakeComputePipeline);
    pass.setBindGroup(0, bindGroup);
    pass.dispatchWorkgroups(Math.ceil(SKY / 8), Math.ceil(SKY / 8));
    pass.end();

    generateSkyMipChain(encoder, skyTexture, face, skyMipLevels);
  }

  generateMipChain(encoder, landTexture, 0, 12, landMipPipeline, landMipSampler);
  gpuQueue.submit([encoder.finish()]);
}
