// ============================================================================
// scene-uniforms.js — per-frame uniform block, exposure, and sun visibility.
// Camera-relative body/marker/caster records are prepared in scene-instances.js;
// this module turns them into the shared uniform payload and moon-orbit upload.
// ============================================================================

/** Sun–body–camera phase angle, in degrees. */
function bodyPhaseAngle() {
  const body = BODY[focus];
  const dx = camera.x - body.pos[0];
  const dy = camera.y - body.pos[1];
  const dz = camera.z - body.pos[2];
  const cameraDistance = hypot(dx, dy, dz) || 1;
  const sunDistance = hypot(body.pos[0], body.pos[1], body.pos[2]) || 1;
  const cosine = (dx * -body.pos[0] + dy * -body.pos[1] + dz * -body.pos[2]) / (cameraDistance * sunDistance);
  return acos(clamp(cosine, -1, 1)) / DEG;
}

/**
 * Exposure follows the focused body's incident irradiance only. It must never
 * depend on whether the Sun is inside the frame: that used to stop the whole
 * scene down whenever the Sun entered the view.
 */
function computeExposureTarget() {
  const body = BODY[focus];
  const sunDistance = max(hypot(camera.x, camera.y, camera.z), BODY[0].R);
  const sunAngularRadius = atan(BODY[0].R / sunDistance);

  if (body.kind === 0) return sunAngularRadius > 0.05 ? 0.115 : 1.2;

  // Auto-exposure is the inverse of the incident solar flux: every world is
  // exposed as if it were the same photographic subject, while the shader
  // still receives the true relative irradiance. The cap keeps the Sun and
  // bright stars from turning the outer-system frame into pure white.
  let value = clamp(1.05 / max(body.flux, 1e-5), 0.08, 700);
  const phase = bodyPhaseAngle();
  // Dark-side eye adaptation: gently boost exposure when viewing the night side.
  if (phase > 115) value *= mix(1.0, 1.42, smoothstep(115, 168, phase));
  value *= pow(2, exposureBias);
  // The optional compute histogram closes the loop on the final HDR frame:
  // it nudges the photographic exposure toward a stable mean luminance.
  if (histogramMode) value *= histogramExposure;
  return clamp(value, 0.03, 1200);
}

/**
 * Where the Sun lands on screen, and how much of it is visible after
 * analytic occlusion by nearer bodies. Sets sunScreenU/V and sunVisible.
 */
function computeSunScreenVisibility(sunDistance, tanX) {
  sunScreenU = -9;
  sunScreenV = -9;
  sunVisible = 0;
  if (sunDistance <= BODY[0].R * 1.05) return;

  const toSunX = -camera.x;
  const toSunY = -camera.y;
  const toSunZ = -camera.z;
  const forwardDistance = toSunX * camera.forwardX + toSunY * camera.forwardY + toSunZ * camera.forwardZ;
  if (forwardDistance <= 0) return;

  const screenX = (toSunX * camera.rightX + toSunY * camera.rightY + toSunZ * camera.rightZ)
    / (forwardDistance * tanX);
  const screenY = (toSunX * camera.upX + toSunY * camera.upY + toSunZ * camera.upZ)
    / (forwardDistance * tanHalfFov);
  sunScreenU = screenX * 0.5 + 0.5;
  sunScreenV = 1 - (screenY * 0.5 + 0.5);

  let visibility = clamp(1.25 - max(abs(screenX), abs(screenY)) * 0.85, 0, 1);
  if (visibility <= 0) {
    sunVisible = 0;
    return;
  }

  const sunDirX = toSunX / sunDistance;
  const sunDirY = toSunY / sunDistance;
  const sunDirZ = toSunZ / sunDistance;
  const sunAngularRadius = asin(clamp(BODY[0].R / sunDistance, 0, 1));

  for (let i = 1; i < BODY.length; i++) {
    if (BODY[i].probe || bodyDistances[i] >= sunDistance) continue;
    const body = BODY[i];
    const bx = body.pos[0] - camera.x;
    const by = body.pos[1] - camera.y;
    const bz = body.pos[2] - camera.z;
    const separation = acos(clamp(
      (bx * sunDirX + by * sunDirY + bz * sunDirZ) / max(bodyDistances[i], 1e-6),
      -1, 1,
    ));
    const bodyAngularRadius = asin(clamp(body.R / max(bodyDistances[i], body.R), 0, 1));

    if (separation < bodyAngularRadius - sunAngularRadius * 0.3) {
      visibility = 0;
      break;
    }
    if (separation < bodyAngularRadius + sunAngularRadius) {
      visibility *= clamp(
        (separation - (bodyAngularRadius - sunAngularRadius * 0.3)) / max(sunAngularRadius * 1.3, 1e-5),
        0, 1,
      );
    }
  }

  sunVisible = visibility;
}

/** Rebuild the local moon-orbit geometry for the focused planet. */
let moonOrbitParentIndex = -1;
let moonOrbitPrevParent = new Float64Array(3);

function updateMoonOrbitGeometry() {
  const focused = BODY[focus];
  const moonParent = focused.el ? focus : focused.parent > 0 ? focused.parent : -1;
  visibleMoonOrbitCount = (orbits && !isDebugPassEnabled('noorbit') && moonParent > 0)
    ? buildMoonOrbitPaths(moonParent, moonOrbitData)
    : 0;

  if (visibleMoonOrbitCount) {
    gpuQueue.writeBuffer(moonOrbitBuffer, 0, moonOrbitData, 0, visibleMoonOrbitCount * MOON_N * 4);
    const parent = BODY[moonParent];
    if (moonOrbitParentIndex !== moonParent) {
      moonOrbitParentIndex = moonParent;
      moonOrbitPrevParent[0] = parent.pos[0];
      moonOrbitPrevParent[1] = parent.pos[1];
      moonOrbitPrevParent[2] = parent.pos[2];
    }
    moonOrbitVelocityFloats[0] = parent.pos[0];
    moonOrbitVelocityFloats[1] = parent.pos[1];
    moonOrbitVelocityFloats[2] = parent.pos[2];
    moonOrbitVelocityFloats[3] = 1;
    moonOrbitVelocityFloats[4] = moonOrbitPrevParent[0];
    moonOrbitVelocityFloats[5] = moonOrbitPrevParent[1];
    moonOrbitVelocityFloats[6] = moonOrbitPrevParent[2];
    moonOrbitVelocityFloats[7] = 1;
    gpuQueue.writeBuffer(moonOrbitVelocityBuffer, 0, moonOrbitVelocityFloats);
    moonOrbitPrevParent[0] = parent.pos[0];
    moonOrbitPrevParent[1] = parent.pos[1];
    moonOrbitPrevParent[2] = parent.pos[2];
  } else {
    moonOrbitParentIndex = -1;
  }
}

const TAA_SAMPLES = 16;
const TAA_JITTER = Array.from({ length: TAA_SAMPLES }, (_, index) => {
  const halton = (i, base) => {
    let fraction = 1;
    let result = 0;
    let value = i;
    while (value > 0) {
      fraction /= base;
      result += fraction * (value % base);
      value = floor(value / base);
    }
    return result;
  };
  return [halton(index + 1, 2) - 0.5, halton(index + 1, 3) - 0.5];
});
let taaIndex = 0;
let taaPrevCamera = null;
let taaPrevCam = null;
let taaPrevBasis = null;
let taaPrevSimDays = null;

/** Keep the Halton jitter, history weight and reprojection basis in sync. */
function updateTaaUniforms(uniforms) {
  if (!taaMode) {
    for (let i = 44; i < 64; i++) uniforms[i] = 0;
    taaPrevBasis = null;
    taaPrevCam = null;
    taaPrevSimDays = null;
    return;
  }
  // Camera motion is reprojected through depth; body motion has its own
  // velocity texture. Only FOV, resize, focus and a large time jump invalidate
  // the history. A normal time step keeps it so the velocity buffer can do its
  // job; a date teleport resets.
  const snapshot = [fovDegrees, renderWidth, renderHeight, focus];
  const teleported = taaPrevCam
    && hypot(camera.x - taaPrevCam[0], camera.y - taaPrevCam[1], camera.z - taaPrevCam[2])
      > max(BODY[focus].R * 50, 100);
  const previousSimDays = taaPrevSimDays !== null ? taaPrevSimDays : clock.simDays;
  const timeJump = taaPrevSimDays !== null && Math.abs(clock.simDays - taaPrevSimDays) > 0.05;
  taaPrevSimDays = clock.simDays;
  const invalid = !taaPrevCamera || teleported || timeJump
    || taaPrevCamera.some((value, index) => Math.abs(value - snapshot[index]) > 1e-6);
  taaPrevCamera = snapshot;
  if (invalid) taaIndex = 0;
  const jitter = TAA_JITTER[taaIndex % TAA_SAMPLES];
  taaIndex++;
  uniforms[44] = jitter[0] * 2 / max(renderWidth, 1);
  uniforms[45] = jitter[1] * 2 / max(renderHeight, 1);
  uniforms[46] = invalid ? 0 : 0.82;
  uniforms[47] = previousSimDays;

  const aspect = renderWidth / max(renderHeight, 1);
  const currentTanX = tanHalfFov * aspect;
  if (taaPrevBasis && taaPrevCam) {
    uniforms[48] = taaPrevBasis[0];
    uniforms[49] = taaPrevBasis[1];
    uniforms[50] = taaPrevBasis[2];
    uniforms[51] = taaPrevBasis[3];
    uniforms[52] = taaPrevBasis[4];
    uniforms[53] = taaPrevBasis[5];
    uniforms[54] = taaPrevBasis[6];
    uniforms[55] = taaPrevBasis[7];
    uniforms[56] = taaPrevBasis[8];
    uniforms[57] = taaPrevBasis[9];
    uniforms[58] = taaPrevBasis[10];
    uniforms[59] = invalid ? 0 : 1;
    uniforms[60] = taaPrevCam[0];
    uniforms[61] = taaPrevCam[1];
    uniforms[62] = taaPrevCam[2];
    uniforms[63] = 0;
  } else {
    for (let i = 48; i < 64; i++) uniforms[i] = 0;
    uniforms[59] = 0;
  }
  taaPrevBasis = [
    camera.forwardX, camera.forwardY, camera.forwardZ, tanHalfFov,
    camera.rightX, camera.rightY, camera.rightZ, currentTanX,
    camera.upX, camera.upY, camera.upZ,
  ];
  taaPrevCam = [camera.x, camera.y, camera.z];
}

/** Prepare the scene, write the uniform block, and upload every instance array. */
function updateFrameUniforms() {
  const camX = camera.x;
  const camY = camera.y;
  const camZ = camera.z;
  const aspect = renderWidth / renderHeight;
  const tanX = tanHalfFov * aspect;

  fillSceneBuffers();

  const sunDistance = hypot(camX, camY, camZ);
  const uniforms = uniformFloats;

  uniforms[0] = 0;
  uniforms[1] = 0;
  uniforms[2] = 0;
  uniforms[3] = clock.animSeconds;
  uniforms[4] = camera.forwardX;
  uniforms[5] = camera.forwardY;
  uniforms[6] = camera.forwardZ;
  uniforms[7] = tanHalfFov;
  uniforms[8] = camera.rightX;
  uniforms[9] = camera.rightY;
  uniforms[10] = camera.rightZ;
  uniforms[11] = tanX;
  uniforms[12] = camera.upX;
  uniforms[13] = camera.upY;
  uniforms[14] = camera.upZ;
  uniforms[15] = NEAR;
  uniforms[16] = -camX;
  uniforms[17] = -camY;
  uniforms[18] = -camZ;
  uniforms[19] = atan(BODY[0].R / max(sunDistance, BODY[0].R));
  uniforms[20] = 1.0;
  uniforms[21] = 0.955;
  uniforms[22] = 0.90;
  uniforms[23] = BODY[0].R;
  uniforms[24] = renderWidth;
  uniforms[25] = renderHeight;
  uniforms[26] = 1 / renderWidth;
  uniforms[27] = 1 / renderHeight;
  uniforms[28] = clock.simDays;
  uniforms[29] = max(3, round(OCT * perfDetail));
  // True angular radius of the Sun at the focused body's heliocentric
  // distance, used for umbra/penumbra and ring shadows. Keep it independent
  // from the enlarged display disc so eclipses remain physically resolvable.
  const trueSunDistanceKm = max(BODY[focus].rAU || 1, 0.01) * AU_KM;
  uniforms[30] = atan(SUN_RADIUS_TRUE * EARTH_RADIUS_KM / trueSunDistanceKm);
  uniforms[31] = qualityLevel > 1 ? 4 : max(4, round(4 * perfDetail));

  computeSunScreenVisibility(sunDistance, tanX);

  const sunGlare = sunVisible * atan(BODY[0].R / max(sunDistance, BODY[0].R));
  uniforms[32] = drawCounts.caster;
  uniforms[33] = (1.15 / max(exposure, 0.08)) * clamp(1 - sunGlare * 1.6, 0.35, 1);
  uniforms[34] = exposure;
  // Enable the FXAA path only when MSAA is unavailable (low quality).
  uniforms[35] = AA > 1 ? 0 : 1;
  uniforms[36] = sunScreenU;
  uniforms[37] = sunScreenV;
  uniforms[38] = sunVisible;
  uniforms[39] = trueScale ? 1 : 0;
  uniforms[40] = camX;
  uniforms[41] = camY;
  uniforms[42] = camZ;
  uniforms[43] = (isDebugPassEnabled('noshadow') ? 1 : 0) + (isDebugPassEnabled('nocloud') ? 2 : 0) + (isDebugPassEnabled('noringox') ? 4 : 0) + (photoMode ? 8 : 0);
  const focusBody = BODY[focus];
  uniforms[64] = hypot(camera.x - focusBody.pos[0], camera.y - focusBody.pos[1], camera.z - focusBody.pos[2]);
  uniforms[65] = 0.02;
  uniforms[66] = ((photoMode || dofMode) && AA > 1) ? 1 : 0;
  uniforms[67] = photoFilter;
  uniforms[68] = toneMapper;
  uniforms[69] = (hiZValid && !travel && !isDebugPassEnabled('nohiz')) ? 1 : 0;
  uniforms[70] = perfDetail;
  uniforms[71] = 0;

  updateTaaUniforms(uniforms);

  gpuQueue.writeBuffer(uniformBuffer, 0, uniforms);
  gpuQueue.writeBuffer(bodyBuffer, 0, bodyFloats);
  gpuQueue.writeBuffer(casterBuffer, 0, casterFloats);
  gpuQueue.writeBuffer(markerBuffer, 0, markerFloats);

  updateMoonOrbitGeometry();
}
