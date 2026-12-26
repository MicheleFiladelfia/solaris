// ============================================================================
// renderer.js — frame encoding.
// Draw order lives in named helpers; render target lifecycle is in
// render-targets.js. This file only records GPU commands.
// ============================================================================

/** Debug view: copy cubemap face 0 straight to the canvas. */
function encodeSkyFacePreview(encoder) {
  const bindGroup = device.createBindGroup({
    layout: copyPipeline.getBindGroupLayout(0),
    entries: [
      {
        binding: 0,
        resource: skyTexture.createView({
          dimension: '2d', baseArrayLayer: 0, arrayLayerCount: 1,
          baseMipLevel: 0, mipLevelCount: 1,
        }),
      },
      { binding: 1, resource: blitSampler },
    ],
  });

  const pass = encoder.beginRenderPass({
    colorAttachments: [clearAttachment(gpuContext.getCurrentTexture().createView())],
  });
  pass.setPipeline(copyPipeline);
  pass.setBindGroup(0, bindGroup);
  pass.draw(3);
  pass.end();
}

/** Background sky cubemap + point stars. */
function encodeSkyAndStars(pass) {
  pass.setPipeline(skyPipeline);
  pass.setBindGroup(0, skyBindGroup);
  if (!isDebugPassEnabled('nosky')) pass.draw(3);

  if (!isDebugPassEnabled('nostars')) {
    pass.setPipeline(starPipeline);
    pass.setBindGroup(0, starBindGroup);
    pass.draw(4, starCount + PLANET_POINTS, 0, 0);
  }
}

/** Opaque bodies, analytic rings, and ring boulders. */
function encodeBodiesAndRings(pass) {
  pass.setBindGroup(0, sceneBindGroup);
  if (!isDebugPassEnabled('nobody')) {
    let runStart = 0;
    let current = null;
    for (let i = 0; i < drawCounts.opaque; i++) {
      const kind = opaquePipeKind[i];
      const bodyIndex = opaqueIndices[i];
      const fallback = kind === 0 ? bodyPipeline : kind === 1 ? bodyEarthPipeline : bodyGiantPipeline;
      const pipeline = sceneVariant(kind, BODY[bodyIndex], BODY[bodyIndex].R / max(bodyDistances[bodyIndex], 1e-6), fallback);
      if (pipeline !== current) {
        if (current) pass.draw(4, i - runStart, 0, runStart);
        pass.setPipeline(pipeline);
        current = pipeline;
        runStart = i;
      }
    }
    if (current) pass.draw(4, drawCounts.opaque - runStart, 0, runStart);
  }

  // Transparent rings are drawn over the planet. The optically thick systems
  // write depth, so orbit lines, belts and glow drawn afterwards are correctly
  // occluded by the near side of the ring plane; the tenuous ones must not, or
  // a nearly invisible sheet would cut hard bands through the atmosphere.
  if (drawCounts.ring && !isDebugPassEnabled('noring')) {
    const ringBase = drawCounts.opaque + drawCounts.glow;
    pass.setBindGroup(0, sceneBindGroup);
    if (drawCounts.thickRing) {
      pass.setPipeline(ringPipeline);
      pass.draw(4, drawCounts.thickRing, 0, ringBase);
    }
    if (drawCounts.ring > drawCounts.thickRing) {
      pass.setPipeline(thinRingPipeline);
      pass.draw(4, drawCounts.ring - drawCounts.thickRing, 0, ringBase + drawCounts.thickRing);
    }
  }

  if (ringGroups.length && !isDebugPassEnabled('noringpart')) {
    pass.setPipeline(ringParticlePipeline);
    for (const group of ringGroups) {
      pass.setBindGroup(0, group.bindGroup);
      pass.drawIndirect(group.indirectBuffer, 0);
    }
    // Persistent near-field ring fragments: far analytic impostors first
    // (no depth write), then sculpted 3D SDF boulders on top.
    for (const group of ringGroups) {
      if (!group.near) continue;
      pass.setBindGroup(0, group.bindGroup);
      pass.setPipeline(ringNearFarPipeline);
      pass.draw(4, RING_NEAR_INSTANCES);
      pass.setPipeline(ringNearPipeline);
      pass.draw(4, RING_NEAR_INSTANCES);
    }
    pass.setBindGroup(0, sceneBindGroup);
  }
}

/** Heliocentric paths in map view; local moon orbits near a planet. */
function encodeOrbitLines(pass) {
  if (!orbits || isDebugPassEnabled('noorbit')) return;
  const sysIdx = activeSystemFocus();
  const sysBody = sysIdx >= 0 ? BODY[sysIdx] : null;
  const angular = sysBody ? atan2(sysBody.R, max(bodyDistances[sysIdx], sysBody.R)) : 0;

  pass.setPipeline(orbitPipeline);
  if (angular < 0.20) {
    pass.setBindGroup(0, orbitDimBindGroup);
    pass.draw(6, ORBIT_SEG * HELIOS.length, 0, 0);

    const orbitIndex = sysBody && sysBody.orbitIdx >= 0 ? sysBody.orbitIdx : -1;
    if (orbitIndex >= 0) {
      pass.setBindGroup(0, orbitHotBindGroup);
      pass.draw(6, ORBIT_SEG, 0, orbitIndex * ORBIT_SEG);
    }
  }

  // Moon orbits belong to the view of a planetary system: not when skimming a
  // surface, and not from so far away that they collapse into the planet.
  if (visibleMoonOrbitCount && angular < 0.35 && angular > 0.0015) {
    pass.setBindGroup(0, orbitMoonBindGroup);
    pass.draw(6, MOON_SEG * visibleMoonOrbitCount, 0, 0);
  }
}

/** GPU-solved belts and screen-space markers. */
function encodeBeltsAndMarkers(pass) {
  if (!isDebugPassEnabled('nobelt')) {
    if (beltNearActive && beltNearPipeline) {
      pass.setBindGroup(0, beltNearBindGroup);
      if (beltNearFarPipeline) {
        pass.setPipeline(beltNearFarPipeline);
        pass.draw(4, BELT_NEAR_INSTANCES, 0, 0);
      }
      pass.setPipeline(beltNearPipeline);
      pass.draw(4, BELT_NEAR_INSTANCES, 0, 0);
    }
    pass.setPipeline(beltPipeline);
    pass.setBindGroup(0, beltBindGroup);
    pass.drawIndirect(beltIndirectBuffer, 0);
    pass.setBindGroup(0, kuiperBindGroup);
    pass.drawIndirect(kuiperIndirectBuffer, 0);
  }

  if (drawCounts.marker && !isDebugPassEnabled('nomarker')) {
    pass.setPipeline(markerPipeline);
    pass.setBindGroup(0, markerBindGroup);
    pass.draw(4, drawCounts.marker, 0, 0);
  }
}

/** Additive glow: the Sun, atmospheres, comet tails. */
function encodeGlow(pass) {
  if (!drawCounts.glow || isDebugPassEnabled('noglow')) return;
  pass.setBindGroup(0, sceneBindGroup);
  let runStart = 0;
  let current = null;
  for (let i = 0; i < drawCounts.glow; i++) {
    const body = BODY[glowIndices[i]];
    const pipeline = sceneVariant(GLOW_VARIANT, body, body.R / max(bodyDistances[glowIndices[i]], 1e-6), glowPipeline);
    if (pipeline !== current) {
      if (current) pass.draw(4, i - runStart, 0, drawCounts.opaque + runStart);
      pass.setPipeline(pipeline);
      current = pipeline;
      runStart = i;
    }
  }
  pass.draw(4, drawCounts.glow - runStart, 0, drawCounts.opaque + runStart);
}

let histogramFrameCounter = 0;
let hiZFrameCounter = 0;
let hiZThisFrame = false;
let depthResolvedThisFrame = false;
let histogramCopied = false;
// Consecutive compute work (the culls; then depth resolve, Sun disc taps,
// SSAO and Hi-Z) shares one pass, begun by the first dispatch that runs:
// every dispatch is its own usage scope, so each reads what the one before
// wrote, and the frame saves the cost of opening and closing a pass for each.
let computePass = null;

/** The open compute pass, begun on first use. */
function frameComputePass(encoder) {
  if (!computePass) computePass = encoder.beginComputePass();
  return computePass;
}

/** Close the open compute pass, if any, before a render pass. */
function endFrameComputePass() {
  if (!computePass) return;
  computePass.end();
  computePass = null;
}

/** Dispatch the log-luminance histogram and queue its async readback. */
function encodeHistogram(encoder) {
  if (!histogramMode || histogramPending || !histogramBindGroup) return;
  histogramFrameCounter++;
  // Exposure adaptation is slow by design: one measurement every ~45 frames
  // is plenty and avoids a readback on the critical path.
  if (histogramFrameCounter < 45) return;
  histogramFrameCounter = 0;
  gpuQueue.writeBuffer(histogramBuffer, 0, histogramClear);
  const pass = encoder.beginComputePass();
  pass.setPipeline(histogramPipeline);
  pass.setBindGroup(0, histogramBindGroup);
  pass.dispatchWorkgroups(Math.ceil(renderWidth / 32), Math.ceil(renderHeight / 32));
  pass.end();
  encoder.copyBufferToBuffer(histogramBuffer, 0, histogramReadBuffer, 0, histogramClear.byteLength);
  histogramCopied = true;
}

/** Map the histogram and derive the auto-exposure offset from its log mean. */
function mapHistogram() {
  if (!histogramCopied) return;
  histogramCopied = false;
  histogramPending = true;
  histogramReadBuffer.mapAsync(GPUMapMode.READ).then(() => {
    const bins = new Uint32Array(histogramReadBuffer.getMappedRange());
    let total = 0;
    let weighted = 0;
    for (let i = 0; i < bins.length; i++) {
      const count = bins[i];
      if (!count) continue;
      total += count;
      weighted += count * (i + 0.5);
    }
    if (total > 0) {
      // Empty sky dominates the mean, so the exposure metric ignores the
      // sub-noise floor bins and uses the bright-end percentile of the
      // remaining samples. That tracks the subject, not the black frame.
      let lit = 0;
      for (let i = 2; i < bins.length; i++) lit += bins[i];
      const litTotal = lit || total;
      let acc = 0;
      let p90 = 255;
      for (let i = 0; i < bins.length; i++) {
        acc += bins[i];
        if (acc >= litTotal * 0.90) { p90 = i; break; }
      }
      const meanLog = (weighted / total / 256) * 20 - 12;
      const meanLum = Math.pow(2, meanLog);
      const p90Lum = Math.pow(2, (p90 + 0.5) / 256 * 20 - 12);
      // Closed loop on the *displayed* 90th percentile: the base exposure is
      // already calibrated to the focused body's flux, the histogram only
      // trims the remaining error by at most one stop per measurement.
      const ev = clamp(Math.log2(0.022 / Math.max(p90Lum * exposure, 1e-9)), -0.5, 0.5);
      histogramExposure = clamp(histogramExposure * Math.pow(2, ev), 0.6, 1.7);
      histogramStats = { meanLum, p90Lum, ev, auto: histogramExposure, samples: total, lit };
    }
    histogramReadBuffer.unmap();
    histogramPending = false;
  }).catch(() => { histogramPending = false; });
}

/** GPU frustum culling for ring boulders into indirect draw buffers. */
function encodeRingCull(encoder) {
  if (!ringCullPipeline || !ringGroups.length || isDebugPassEnabled('noringpart')) return;
  for (const group of ringGroups) group.indirectValues[1] = 0;
  const pass = frameComputePass(encoder);
  pass.setPipeline(ringCullPipeline);
  for (const group of ringGroups) {
    gpuQueue.writeBuffer(group.indirectBuffer, 4, group.indirectValues, 1, 1);
    pass.setBindGroup(0, group.cullBindGroup);
    pass.setBindGroup(1, hiZCullBindGroup);
    pass.dispatchWorkgroups(Math.ceil(group.count / 64));
  }
}

/** GPU frustum culling for belt/Kuiper instances into indirect draw buffers. */
function encodeBeltCull(encoder) {
  if (!beltCullPipeline || isDebugPassEnabled('nobelt')) return;
  gpuQueue.writeBuffer(beltIndirectBuffer, 4, beltIndirectValues, 1, 1);
  gpuQueue.writeBuffer(kuiperIndirectBuffer, 4, kuiperIndirectValues, 1, 1);
  const pass = frameComputePass(encoder);
  pass.setPipeline(beltCullPipeline);
  pass.setBindGroup(0, beltCullBindGroup);
  pass.setBindGroup(1, hiZCullBindGroup);
  pass.dispatchWorkgroups(Math.ceil((BELT_INSTANCE_COUNT + TROJAN_INSTANCE_COUNT) / 64));
  pass.setBindGroup(0, kuiperCullBindGroup);
  pass.setBindGroup(1, hiZCullBindGroup);
  pass.dispatchWorkgroups(Math.ceil(KUIPER_INSTANCE_COUNT / 64));
}

/** Body-motion vectors for TAA, drawn before the scene pass. */
function encodeVelocityPass(encoder) {
  if ((!taaMode && !photoMode) || !velocityPass || !velocityBindGroup) return;
  const pass = encoder.beginRenderPass(velocityPass);
  pass.setPipeline(velocityPipeline);
  pass.setBindGroup(0, velocityBindGroup);
  pass.draw(4, BODY.length, 0, 0);
  if (beltVelocityPipeline && !isDebugPassEnabled('nobelt')) {
    pass.setPipeline(beltVelocityPipeline);
    pass.setBindGroup(0, beltBindGroup);
    pass.drawIndirect(beltIndirectBuffer, 0);
    pass.setBindGroup(0, kuiperBindGroup);
    pass.drawIndirect(kuiperIndirectBuffer, 0);
  }
  if (orbitVelocityPipeline && visibleMoonOrbitCount) {
    pass.setPipeline(orbitVelocityPipeline);
    pass.setBindGroup(0, orbitVelocityBindGroup);
    pass.draw(MOON_N, visibleMoonOrbitCount, 0, 0);
  }
  pass.end();
}

/** Resolve MSAA depth to r32float for photo-mode depth of field. */
function encodeDepthResolve(encoder) {
  if (!depthResolveBindGroup || isDebugPassEnabled('nohiz')) return;
  // Hi-Z only needs a depth sample every other frame; the cull passes use the
  // previous pyramid anyway, so halving the update rate is invisible. Photo
  // mode keeps a fresh resolve for DOF.
  hiZThisFrame = (hiZFrameCounter++ & 1) === 0 || photoMode || dofMode || ssaoMode;
  // The Sun's disc test reads this depth too, every frame the Sun is ahead.
  depthResolvedThisFrame = hiZThisFrame || sunMeasureThisFrame;
  if (!depthResolvedThisFrame) return;
  const pass = frameComputePass(encoder);
  pass.setPipeline(AA > 1 ? depthResolvePipeline : depthResolve1xPipeline);
  pass.setBindGroup(0, depthResolveBindGroup);
  pass.dispatchWorkgroups(Math.ceil(renderWidth / 8), Math.ceil(renderHeight / 8));
}

/** Measure how much of the Sun's disc is hidden by solid surfaces (W_SUNVIS). */
function encodeSunVisibility(encoder) {
  if (!sunVisBindGroup || !sunMeasureThisFrame || !depthResolvedThisFrame) return;
  const pass = frameComputePass(encoder);
  pass.setPipeline(sunVisPipeline);
  pass.setBindGroup(0, sunVisBindGroup);
  pass.dispatchWorkgroups(1);
}

/** Screen-space ambient occlusion from the resolved depth buffer. */
function encodeSSAO(encoder) {
  if (!ssaoMode || !ssaoBindGroup) return;
  const pass = frameComputePass(encoder);
  pass.setPipeline(ssaoPipeline);
  pass.setBindGroup(0, ssaoBindGroup);
  pass.dispatchWorkgroups(Math.ceil(ssaoTexture.width / 8), Math.ceil(ssaoTexture.height / 8));
}

/** Build the half-resolution Hi-Z pyramid for the next frame's culling. */
function encodeHiZ(encoder) {
  if (!depthResolveBindGroup || !hiZBindGroups.length || !hiZThisFrame || isDebugPassEnabled('nohiz')) return;
  if (native60Mode && perfDetail < 0.5) return;
  const pass = frameComputePass(encoder);
  pass.setPipeline(hiZPipeline);
  for (let level = 0; level < hiZBindGroups.length; level++) {
    const width = Math.max(1, Math.ceil(renderWidth / (2 << level)));
    const height = Math.max(1, Math.ceil(renderHeight / (2 << level)));
    pass.setBindGroup(0, hiZBindGroups[level]);
    pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
  }
  hiZValid = true;
}

/** Main scene pass, in explicit back-to-front draw order. */
function encodeScenePass(encoder) {
  const pass = encoder.beginRenderPass(scenePass);
  encodeSkyAndStars(pass);
  encodeBodiesAndRings(pass);
  encodeOrbitLines(pass);
  encodeBeltsAndMarkers(pass);
  encodeGlow(pass);
  pass.end();
}

/** Optional static-camera temporal resolve; copy the result back to history. */
function encodeTaaResolve(encoder) {
  if (!taaMode || !taaPass || !taaBindGroup) return;
  const pass = encoder.beginRenderPass(taaPass);
  pass.setPipeline(taaPipeline);
  pass.setBindGroup(0, taaBindGroup);
  pass.draw(3);
  pass.end();
  encoder.copyTextureToTexture(
    { texture: taaWriteTexture },
    { texture: taaReadTexture },
    [renderWidth, renderHeight, 1],
  );
}

/** Compute bloom: prefilter, both pyramids, then the veil's upsample chain. */
function encodeBloomChain(encoder) {
  if (!bloomSteps.length) return;
  // One pass: every dispatch is its own usage scope, so a level written by
  // one dispatch can be sampled by the next.
  const pass = encoder.beginComputePass();
  for (let i = 0; i < bloomSteps.length; i++) {
    const step = bloomSteps[i];
    pass.setPipeline(step.pipeline);
    pass.setBindGroup(0, step.group);
    pass.dispatchWorkgroups(step.x, step.y);
  }
  pass.end();
}

// The pass to the swap chain, rebuilt in place every frame.
const canvasAttachment = clearAttachment(null);
const canvasTimestampWrites = { querySet: null, endOfPassWriteIndex: 3 };
const canvasPass = { colorAttachments: [canvasAttachment], timestampWrites: undefined };

/** Descriptor of a pass that clears and draws the current canvas texture. */
function canvasPassDescriptor() {
  canvasAttachment.view = gpuContext.getCurrentTexture().createView();
  canvasTimestampWrites.querySet = timestampQuerySet;
  canvasPass.timestampWrites = timestampQuerySet ? canvasTimestampWrites : undefined;
  return canvasPass;
}

/** Final ACES/composite pass to the swap chain. */
function encodeComposite(encoder) {
  const pass = encoder.beginRenderPass(canvasPassDescriptor());
  pass.setPipeline(postPipeline);
  pass.setBindGroup(0, postBindGroup);
  pass.draw(3);
  encodeDissolve(pass);
  pass.end();
}

/** Debug path: copy the HDR scene directly to the canvas, skipping bloom. */
function encodeNoPostPass(encoder) {
  const bindGroup = device.createBindGroup({
    layout: copyPipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: sceneTexture.createView() },
      { binding: 1, resource: blitSampler },
    ],
  });
  const pass = encoder.beginRenderPass(canvasPassDescriptor());
  pass.setPipeline(copyPipeline);
  pass.setBindGroup(0, bindGroup);
  pass.draw(3);
  pass.end();
}

function resolveFrameTimestamp(encoder, slot) {
  if (slot < 0) return;
  encoder.resolveQuerySet(timestampQuerySet, 0, 4, timestampResolveBuffer, 0);
  encoder.copyBufferToBuffer(timestampResolveBuffer, 0, timestampReadBuffers[slot], 0, 32);
}

/** Render one complete frame. */
function renderFrame() {
  updateCameraBasis();
  updateFrameUniforms();

  const encoder = device.createCommandEncoder();

  if (isDebugPassEnabled('face')) {
    encodeSkyFacePreview(encoder);
    submitEncoder(encoder);
    return;
  }

  const timestampSlot = acquireTimestampSlot();
  // Last frame's disc measurement into U.sunv.w (after this frame's upload).
  if (sunVisBindGroup) encoder.copyBufferToBuffer(sunVisBuffer, 0, uniformBuffer, 87 * 4, 4);
  encodeRingCull(encoder);
  encodeBeltCull(encoder);
  endFrameComputePass();
  encodeVelocityPass(encoder);
  encodeScenePass(encoder);
  encodeDepthResolve(encoder);
  encodeSunVisibility(encoder);
  encodeSSAO(encoder);
  encodeHiZ(encoder);
  endFrameComputePass();
  encodeHistogram(encoder);

  if (taaMode) encodeTaaResolve(encoder);

  if (isDebugPassEnabled('nopost')) {
    encodeNoPostPass(encoder);
    resolveFrameTimestamp(encoder, timestampSlot);
    submitEncoder(encoder);
    readGpuTimestamp(timestampSlot);
    return;
  }

  if (!isDebugPassEnabled('nobloom') && !(native60Mode && perfDetail < 0.45)) encodeBloomChain(encoder);
  encodeComposite(encoder);
  resolveFrameTimestamp(encoder, timestampSlot);
  submitEncoder(encoder);
  readGpuTimestamp(timestampSlot);
  mapHistogram();
  targetsHoldFrame = true;
}
