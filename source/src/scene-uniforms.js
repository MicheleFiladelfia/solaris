// ============================================================================
// scene-uniforms.js — per-frame uniform block, exposure, and sun visibility.
// Camera-relative body/marker/caster records are prepared in scene-instances.js;
// this module turns them into the shared uniform payload and moon-orbit upload.
// ============================================================================

/** Sun–body–camera phase angle, in degrees, for any body index. */
function bodyPhaseAngleFor(index) {
  const body = BODY[index];
  const dx = camera.x - body.pos[0];
  const dy = camera.y - body.pos[1];
  const dz = camera.z - body.pos[2];
  const cameraDistance = hypot(dx, dy, dz) || 1;
  const sunDistance = hypot(body.pos[0], body.pos[1], body.pos[2]) || 1;
  const cosine = (dx * -body.pos[0] + dy * -body.pos[1] + dz * -body.pos[2]) / (cameraDistance * sunDistance);
  return acos(clamp(cosine, -1, 1)) / DEG;
}

const bodyPhaseAngle = () => bodyPhaseAngleFor(focus);

/** Live apparent angular radii for all bodies relative to the current camera. */
function proximityBodyState() {
  let nearIdx = -1;
  let nearAng = 0;
  let focusAng = 0;
  let sunAng = 0;
  for (let i = 0; i < BODY.length; i++) {
    const body = BODY[i];
    const dist = hypot(camera.x - body.pos[0], camera.y - body.pos[1], camera.z - body.pos[2]);
    const ang = atan2(body.R, max(dist, body.R));
    if (i === 0) sunAng = ang;
    if (i === focus) focusAng = ang;
    if (ang > nearAng) {
      nearAng = ang;
      nearIdx = i;
    }
  }
  return { nearIdx, nearAng, focusAng, sunAng };
}

/** World currently governing local orbital paths and system context. */
function activeSystemFocus() {
  if (!freeView) return focus;
  const state = proximityBodyState();
  return state.nearIdx >= 0 && state.nearAng > 0.015 ? state.nearIdx : -1;
}

/** Smooth exposure transition across the Sun approach (matches W_BODY/W_GLOW). */
const sunExposureForAngle = (ang) => 1.2 + (0.115 - 1.2) * smoothstep(0.012, 0.16, ang);

/** Exposure target computed for one specific world index. */
function exposureForBody(index, sunAng) {
  const body = BODY[index];
  if (body.kind === 0) return sunExposureForAngle(sunAng);

  let value = clamp(1.05 / max(body.flux, 1e-5), 0.08, 700);
  if (body.kind === 4) {
    const earth = BODY.find((b) => b.id === 'earth') || BODY[3];
    const ex = body.pos[0] - earth.pos[0];
    const ey = body.pos[1] - earth.pos[1];
    const ez = body.pos[2] - earth.pos[2];
    const dm = max(hypot(ex, ey, ez), 1e-6);
    const casterAng = atan(earth.R / dm);
    const ds = max(earth.rAU * AU_IN_EARTH_RADII, 1);
    const sAng = atan(SUN_RADIUS_TRUE / ds);
    const sunDirX = -earth.pos[0], sunDirY = -earth.pos[1], sunDirZ = -earth.pos[2];
    const sunLen = max(hypot(sunDirX, sunDirY, sunDirZ), 1e-6);
    const cosSep = clamp((sunDirX * ex + sunDirY * ey + sunDirZ * ez) / (sunLen * dm), -1, 1);
    const fac = sunVisibilityFraction(casterAng, sAng, acos(cosSep));
    value /= max(mix(0.09, 1.0, fac), 0.05);
  }
  const phase = bodyPhaseAngleFor(index);
  if (phase > 115) value *= mix(1.0, 1.42, smoothstep(115, 168, phase));
  return value;
}

/**
 * Exposure follows the approached or focused world's incident irradiance,
 * blending smoothly by proximity so flying from Saturn to Earth without
 * selecting Earth never blows out Earth to pure white.
 */
function exposureSubject() {
  if (eventLook < 0) return focus;
  const target = BODY[eventLook];
  const dx = target.pos[0] - camera.x, dy = target.pos[1] - camera.y, dz = target.pos[2] - camera.z;
  const d = max(hypot(dx, dy, dz), 1e-9);
  const cp = cos(camera.pitch);
  const along = (dx * cp * cos(camera.yaw) + dy * cp * sin(camera.yaw) + dz * sin(camera.pitch)) / d;
  return along > cos(min(fovDegrees * DEG, 1.2)) ? eventLook : focus;
}

function computeExposureTarget() {
  const state = proximityBodyState();
  let value;
  if (freeView && eventLook < 0) {
    const baseExp = 1.35;
    if (state.nearIdx >= 0) {
      const nearExp = exposureForBody(state.nearIdx, state.sunAng);
      const blend = state.nearIdx === 0
        ? smoothstep(0.012, 0.08, state.sunAng)
        : smoothstep(0.008, 0.045, state.nearAng);
      value = Math.exp(mix(Math.log(baseExp), Math.log(max(nearExp, 1e-3)), blend));
    } else {
      value = baseExp;
    }
  } else {
    const subject = exposureSubject();
    value = exposureForBody(subject, state.sunAng);
    if (eventLook < 0 && state.nearIdx >= 0 && state.nearIdx !== subject) {
      const subjectDist = hypot(camera.x - BODY[subject].pos[0], camera.y - BODY[subject].pos[1], camera.z - BODY[subject].pos[2]);
      const subjectAng = atan2(BODY[subject].R, max(subjectDist, BODY[subject].R));
      const nearThresh = state.nearIdx === 0 ? smoothstep(0.012, 0.08, state.sunAng) : smoothstep(0.012, 0.055, state.nearAng);
      const dominance = smoothstep(subjectAng * 0.85, max(subjectAng * 1.9, 0.02), state.nearAng);
      const blend = nearThresh * dominance;
      if (blend > 0.001) {
        const nearExp = exposureForBody(state.nearIdx, state.sunAng);
        value = Math.exp(mix(Math.log(max(value, 1e-3)), Math.log(max(nearExp, 1e-3)), blend));
      }
    }
  }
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

/**
 * Per-frame orbit styling. Heliocentric paths fade out as the focused world
 * fills the view; each path records where its body is, to draw the trail.
 */
function updateOrbitInk() {
  if (!orbits) return;
  const sysIdx = activeSystemFocus();
  const sysBody = sysIdx >= 0 ? BODY[sysIdx] : null;
  const angular = sysBody ? atan2(sysBody.R, max(bodyDistances[sysIdx], sysBody.R)) : 0;
  // the tour keeps the map ink quieter: it frames the journey, not the picture
  const fade = (1 - smoothstep(0.06, 0.20, angular)) * (tour ? 0.6 : 1);
  orbitDimValues[0] = 0.20 * fade;
  orbitDimValues[1] = 0.65;
  // The highlighted path runs through the focused world itself, so it bows out
  // earlier than the others, as soon as that world shows a disc.
  orbitHotValues[0] = sysBody ? 0.34 * fade * (1 - 0.8 * smoothstep(0.012, 0.07, angular)) : 0;
  orbitHotValues[1] = 1.0;
  for (let i = 0; i < HELIOS.length && i < 24; i++) {
    const body = HELIOS[i];
    const o = 4 + i * 4;
    const t = pathFraction(orbitPathData, i * ORBIT_N * 4, ORBIT_SEG, body.pos);
    const weight = i < PLANETS.length ? 1 : body.comet ? 0.45 : 0.22;
    orbitDimValues[o] = orbitHotValues[o] = t;
    orbitDimValues[o + 1] = orbitHotValues[o + 1] = 1;
    orbitDimValues[o + 2] = orbitHotValues[o + 2] = (sysBody && i === sysBody.orbitIdx) ? 1 : weight;
  }
  gpuQueue.writeBuffer(orbitDimUniformBuffer, 0, orbitDimValues);
  gpuQueue.writeBuffer(orbitHotUniformBuffer, 0, orbitHotValues);

  if (!visibleMoonOrbitCount) return;
  // the focused moon sits on its own path: let it bow out as the disc grows
  orbitMoonValues[0] = 0.10 * (1 - smoothstep(0.03, 0.13, angular));
  orbitMoonValues[1] = 0.55;
  orbitMoonValues[2] = 1;
  const parentIndex = moonOrbitParentIndex;
  let slot = 0;
  for (let i = 1; i < BODY.length && slot < visibleMoonOrbitCount; i++) {
    const body = BODY[i];
    if (body.parent !== parentIndex || !body.orbit) continue;
    const o = 4 + slot * 4;
    orbitMoonValues[o] = pathFraction(moonOrbitData, slot * MOON_N * 4, MOON_SEG, body.pos);
    orbitMoonValues[o + 1] = body.orbit.P < 0 ? -1 : 1;
    orbitMoonValues[o + 2] = i === sysIdx ? 2.2 : 1;
    slot++;
  }
  gpuQueue.writeBuffer(orbitMoonUniformBuffer, 0, orbitMoonValues);
}

/** Rebuild the local moon-orbit geometry for the focused planet. */
let moonOrbitParentIndex = -1;
let moonOrbitPrevParent = new Float64Array(3);

function updateMoonOrbitGeometry() {
  const sysIdx = activeSystemFocus();
  const active = sysIdx >= 0 ? BODY[sysIdx] : null;
  const moonParent = active ? (active.el ? sysIdx : active.parent > 0 ? active.parent : -1) : -1;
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
  // The previous camera basis is needed both by TAA and by the Hi-Z cull
  // reprojection, so it is maintained every frame even when TAA is off.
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

  const aspect = renderWidth / max(renderHeight, 1);
  const currentTanX = tanHalfFov * aspect;

  if (taaMode) {
    if (invalid) taaIndex = 0;
    const jitter = TAA_JITTER[taaIndex % TAA_SAMPLES];
    taaIndex++;
    uniforms[44] = jitter[0] * 2 / max(renderWidth, 1);
    uniforms[45] = jitter[1] * 2 / max(renderHeight, 1);
    uniforms[46] = invalid ? 0 : 0.82;
    uniforms[47] = previousSimDays;
  } else {
    uniforms[44] = 0;
    uniforms[45] = 0;
    uniforms[46] = 0;
    // W_BELT_VELOCITY evaluates U.taa.w in photo mode even when TAA is off.
    uniforms[47] = previousSimDays;
  }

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

/**
 * How strongly the "system map" layer (belt swarms) is drawn: only when the
 * camera looks down on the system from outside, never from inside the plane.
 */
function mapInkStrength() {
  // The belts are worlds, not navigation lines: they stay when orbits are off.
  if (photoMode) return 0;
  const distance = hypot(camera.x, camera.y, camera.z) || 1;
  const reference = compressHeliocentricRadius(2.7);
  // from very far the same grains crowd into a few pixels: thin the ink then
  const crowding = clamp((3.0 * reference / distance) ** 2, 0.10, 1);
  return smoothstep(0.55 * reference, 1.3 * reference, distance)
    * smoothstep(0.12, 0.42, abs(camera.z) / distance) * crowding;
}

/** Shrink the near plane when the camera is closer than 64 km to a surface. */
function updateNearPlane() {
  let gap = Infinity;
  for (let i = 0; i < BODY.length; i++) {
    const body = BODY[i];
    const d = hypot(camera.x - body.pos[0], camera.y - body.pos[1], camera.z - body.pos[2]) - physicalRadius(body);
    if (d < gap) gap = d;
  }
  const target = clamp(gap * 0.3, 1e-6, NEAR_MAX);
  NEAR = target >= NEAR_MAX ? NEAR_MAX : 2 ** Math.floor(Math.log2(target));
}

/** Prepare the scene, write the uniform block, and upload every instance array. */
function updateFrameUniforms() {
  updateNearPlane();
  const camX = camera.x;
  const camY = camera.y;
  const camZ = camera.z;
  const aspect = renderWidth / renderHeight;
  const tanX = tanHalfFov * aspect;

  fillSceneBuffers();
  updateSurfaceBake();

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
  // The octave budget stays fixed: the detail ladder widens the pixel
  // footprint instead (U.tone.z), which fades octaves out continuously.
  uniforms[29] = OCT;
  // True angular radius of the Sun at the focused body's heliocentric
  // distance, used for umbra/penumbra and ring shadows. Keep it independent
  // from the enlarged display disc so eclipses remain physically resolvable.
  const trueSunDistanceKm = max((freeView && proximityBodyState().nearIdx >= 0 ? BODY[proximityBodyState().nearIdx].rAU : BODY[focus].rAU) || 1, 0.01) * AU_KM;
  uniforms[30] = atan(SUN_RADIUS_TRUE * EARTH_RADIUS_KM / trueSunDistanceKm);
  uniforms[31] = qualityLevel > 1 ? 4 : max(4, round(4 * perfDetail));

  computeSunScreenVisibility(sunDistance, tanX);

  const sunGlare = sunVisible * atan(BODY[0].R / max(sunDistance, BODY[0].R));
  uniforms[32] = drawCounts.caster;
  uniforms[33] = (1.15 / max(exposure, 0.08)) * clamp(1 - sunGlare * 1.6, 0.35, 1);
  uniforms[34] = exposure;
  // Orbit lines, markers and body limbs carry their own coverage; FXAA mops up
  // the rest (procedural detail, shadow edges). It skips low-contrast pixels
  // and is off with ?nofxaa.
  uniforms[35] = AA === 1 && !queryParams.has('nofxaa') ? 1 : 0;
  uniforms[36] = sunScreenU;
  uniforms[37] = sunScreenV;
  uniforms[38] = sunVisible;
  uniforms[39] = trueScale ? 1 : 0;
  uniforms[40] = camX;
  uniforms[41] = camY;
  uniforms[42] = camZ;
  uniforms[43] = (isDebugPassEnabled('noshadow') ? 1 : 0) + (isDebugPassEnabled('nocloud') ? 2 : 0) + (isDebugPassEnabled('noringox') ? 4 : 0) + (photoMode ? 8 : 0) + (orbits && !isDebugPassEnabled('noorbit') ? 16 : 0);
  const dofBody = activeSystemFocus() >= 0 ? BODY[activeSystemFocus()] : BODY[proximityBodyState().nearIdx >= 0 ? proximityBodyState().nearIdx : focus];
  uniforms[64] = hypot(camera.x - dofBody.pos[0], camera.y - dofBody.pos[1], camera.z - dofBody.pos[2]);
  uniforms[65] = 0.02;
  uniforms[66] = ((photoMode || dofMode) && !isDebugPassEnabled('nohiz')) ? 1 : 0;
  uniforms[67] = photoFilter;
  uniforms[68] = toneMapper;
  uniforms[69] = (hiZValid && !travel && !isDebugPassEnabled('nohiz')) ? 1 : 0;
  uniforms[70] = perfDetail;
  uniforms[71] = ssaoMode ? 1 : 0;

  writeSurfaceBakeUniforms(uniforms);
  updateTaaUniforms(uniforms);
  uniforms[63] = mapInkStrength();

  gpuQueue.writeBuffer(uniformBuffer, 0, uniforms);
  gpuQueue.writeBuffer(bodyBuffer, 0, bodyFloats);
  gpuQueue.writeBuffer(casterBuffer, 0, casterFloats);
  gpuQueue.writeBuffer(markerBuffer, 0, markerFloats);

  updateMoonOrbitGeometry();
  updateOrbitInk();
}
