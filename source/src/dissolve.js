// ============================================================================
// dissolve.js — cross-dissolve between two shots of the tour.
// Under a cut the last picture is still in the render targets: it is composited
// once more into a texture and laid over the new shot while it fades out. It
// keeps drifting and growing at the pace the camera had, so nothing stops. One
// textured triangle for about a second; no second scene is ever drawn.
// ============================================================================

const dissolve = { texture: null, bindGroup: null, uniforms: null, data: new Float32Array(4), alpha: 0 };
/** Do the render targets hold the last frame? (False right after a resize.) */
let targetsHoldFrame = false;

/** Keep the picture on screen for a dissolve. Call before this frame's uniforms are written. */
function captureDissolve() {
  dissolve.alpha = 0;
  if (!targetsHoldFrame) return false;
  if (dissolve.texture?.width !== renderWidth || dissolve.texture?.height !== renderHeight) {
    deferredDestroy([dissolve.texture]);
    dissolve.uniforms ||= device.createBuffer({ size: 16, usage: BUFFER_USAGE.UNIFORM | BUFFER_USAGE.COPY_DST });
    dissolve.texture = createRenderTexture(renderWidth, renderHeight, canvasFormat, TEXTURE_USAGE.RENDER_ATTACHMENT | TEXTURE_USAGE.TEXTURE_BINDING);
    dissolve.bindGroup = device.createBindGroup({
      layout: dissolvePipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: dissolve.uniforms } },
        { binding: 1, resource: blitSampler },
        { binding: 2, resource: dissolve.texture.createView() },
      ],
    });
  }
  const encoder = device.createCommandEncoder();
  const pass = encoder.beginRenderPass({ colorAttachments: [clearAttachment(dissolve.texture.createView())] });
  pass.setPipeline(postPipeline);
  pass.setBindGroup(0, postBindGroup);
  pass.draw(3);
  pass.end();
  gpuQueue.submit([encoder.finish()]);
  dissolve.alpha = 1;
  return true;
}

/** Opacity of the kept picture, and how far it has drifted (shares of the frame) and grown. */
function setDissolve(alpha, shiftX = 0, shiftY = 0, scale = 1) {
  dissolve.alpha = alpha;
  if (alpha <= 0) return;
  dissolve.data[0] = shiftX;
  dissolve.data[1] = shiftY;
  dissolve.data[2] = scale;
  dissolve.data[3] = alpha;
  gpuQueue.writeBuffer(dissolve.uniforms, 0, dissolve.data);
}

/** Lay the kept picture over the composite. */
function encodeDissolve(pass) {
  if (dissolve.alpha <= 0) return;
  pass.setPipeline(dissolvePipeline);
  pass.setBindGroup(0, dissolve.bindGroup);
  pass.draw(3);
}
