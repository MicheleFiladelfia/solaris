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

/**
 * Live apparent angular radii for all bodies relative to the current camera.
 * The result is one shared object, overwritten by the next call.
 */
const proximityState = { nearIdx: -1, nearAng: 0, focusAng: 0, sunAng: 0 };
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
  proximityState.nearIdx = nearIdx;
  proximityState.nearAng = nearAng;
  proximityState.focusAng = focusAng;
  proximityState.sunAng = sunAng;
  return proximityState;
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
    const earth = (EARTH_INDEX > 0 && BODY[EARTH_INDEX]) || BODY[3];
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
 * analytic occlusion by nearer bodies and Saturn's rings. Sets sunScreenU/V,
 * sunVisible (lens flare: also faded toward the screen edge) and
 * sunGlareScale (the in-scene glare, which is drawn over the ring sheet
 * rather than cut by its depth, so it needs the line-of-sight attenuation).
 */
let sunGlareScale = 1;
let sunBodyOcclusion = 1;
let sunRingFactor = 1;
let sunMeasureThisFrame = false;
const sunRingRo = [0, 0, 0];
const sunRingRd = [0, 0, 0];
let saturnTauProfile = null;

// Five points across the solar disc (centre and four at 0.7 of the radius):
// projected on the ring plane at low elevation the disc spans dozens of
// ringlets, so a single line through its centre flips between hidden and
// blazing as it crosses one, and part of the disc can shine while the rest
// is behind the dense B ring.
const SUN_DISC_SAMPLES = [0, 0, 0.7, 0, -0.7, 0, 0, 0.7, 0, -0.7]; // (u, v) pairs

/** Perceived visibility (0..1) of the Sun through thick rings, averaged over its disc. */
function sunRingVisibility(dirX, dirY, dirZ, sunDistance, sunAngularRadius) {
  let sum = 0;
  for (let s = 0; s < SUN_DISC_SAMPLES.length; s += 2) {
    const u = SUN_DISC_SAMPLES[s], v = SUN_DISC_SAMPLES[s + 1];
    let x = dirX + (camera.rightX * u + camera.upX * v) * sunAngularRadius;
    let y = dirY + (camera.rightY * u + camera.upY * v) * sunAngularRadius;
    let z = dirZ + (camera.rightZ * u + camera.upZ * v) * sunAngularRadius;
    const length = hypot(x, y, z) || 1;
    sum += sunLineTransmission(x / length, y / length, z / length, sunDistance);
  }
  return sunThroughRing(sum / (SUN_DISC_SAMPLES.length / 2));
}

/**
 * Saturn's ring plane, camera-relative, as its normal divided by the signed
 * camera-plane distance: a ray rd meets it at t = 1 / dot(rd, n / c). W_SUNVIS
 * uses it to tell the ring sheet's depth from a solid occluder.
 */
function writeRingPlaneUniform(out, offset) {
  out[offset] = 0; out[offset + 1] = 0; out[offset + 2] = 0;
  const body = BODY[SATURN_INDEX];
  if (!body || body.id !== 'saturn') return;
  const m = body.mat;
  // body z axis in world space (third column of body->world)
  const nx = m[2], ny = m[5], nz = m[8];
  let c = nx * (body.pos[0] - camera.x) + ny * (body.pos[1] - camera.y) + nz * (body.pos[2] - camera.z);
  if (abs(c) < 1e-9) c = c < 0 ? -1e-9 : 1e-9;
  out[offset] = nx / c; out[offset + 1] = ny / c; out[offset + 2] = nz / c;
}

/** Direct transmission of one line from the camera through thick rings. */
function sunLineTransmission(dirX, dirY, dirZ, sunDistance) {
  let transmission = 1;
  for (let i = 1; i < BODY.length; i++) {
    const body = BODY[i];
    if (!body.ring || body.id !== 'saturn' || bodyDistances[i] >= sunDistance) continue;
    if (!saturnTauProfile) saturnTauProfile = buildSaturnRingLut(2048).values;
    const m = body.mat;
    const ox = camera.x - body.pos[0], oy = camera.y - body.pos[1], oz = camera.z - body.pos[2];
    // world -> body frame (transpose of the body->world rows)
    sunRingRo[0] = m[0] * ox + m[3] * oy + m[6] * oz;
    sunRingRo[1] = m[1] * ox + m[4] * oy + m[7] * oz;
    sunRingRo[2] = m[2] * ox + m[5] * oy + m[8] * oz;
    sunRingRd[0] = m[0] * dirX + m[3] * dirY + m[6] * dirZ;
    sunRingRd[1] = m[1] * dirX + m[4] * dirY + m[7] * dirZ;
    sunRingRd[2] = m[2] * dirX + m[5] * dirY + m[8] * dirZ;
    const radius = body.axes ? body.axes[0] : body.R;
    transmission *= ringLineTransmission(saturnTauProfile, body.ring[0], body.ring[1], body.ring[2], sunRingRo, sunRingRd, radius);
  }
  return transmission;
}

function computeSunScreenVisibility(sunDistance, tanX) {
  sunScreenU = -9;
  sunScreenV = -9;
  sunVisible = 0;
  sunGlareScale = 1;
  sunBodyOcclusion = 1;
  sunRingFactor = 1;
  sunMeasureThisFrame = false;
  if (sunDistance <= BODY[0].R * 1.05) return;

  const toSunX = -camera.x;
  const toSunY = -camera.y;
  const toSunZ = -camera.z;
  const sunDirX = toSunX / sunDistance;
  const sunDirY = toSunY / sunDistance;
  const sunDirZ = toSunZ / sunDistance;
  const sunAngularRadius = asin(clamp(BODY[0].R / sunDistance, 0, 1));

  // occlusion by nearer bodies (fraction of the disc left, softened)
  let occlusion = 1;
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
      occlusion = 0;
      break;
    }
    if (separation < bodyAngularRadius + sunAngularRadius) {
      occlusion *= clamp(
        (separation - (bodyAngularRadius - sunAngularRadius * 0.3)) / max(sunAngularRadius * 1.3, 1e-5),
        0, 1,
      );
    }
  }
  sunBodyOcclusion = occlusion;
  if (occlusion > 0) sunRingFactor = sunRingVisibility(sunDirX, sunDirY, sunDirZ, sunDistance, sunAngularRadius);
  occlusion *= sunRingFactor;
  sunGlareScale = occlusion;

  const forwardDistance = toSunX * camera.forwardX + toSunY * camera.forwardY + toSunZ * camera.forwardZ;
  if (forwardDistance <= 0) return;
  sunMeasureThisFrame = occlusion > 0;
  const screenX = (toSunX * camera.rightX + toSunY * camera.rightY + toSunZ * camera.rightZ)
    / (forwardDistance * tanX);
  const screenY = (toSunX * camera.upX + toSunY * camera.upY + toSunZ * camera.upZ)
    / (forwardDistance * tanHalfFov);
  sunScreenU = screenX * 0.5 + 0.5;
  sunScreenV = 1 - (screenY * 0.5 + 0.5);
  const edge = clamp(1.25 - max(abs(screenX), abs(screenY)) * 0.85, 0, 1);
  sunVisible = edge * occlusion;
}

/**
 * Per-frame orbit styling. Heliocentric paths fade out as the focused world
 * fills the view; each path records where its body is, to draw the trail.
 */
const ORBIT_PIN_OFFSET = 4 + 24 * 4 + 4; // Ink.pin, in floats
const orbitAnchorScratch = new Float64Array(4);
function updateOrbitInk(sysIdx) {
  if (!orbits) return;
  const sysBody = sysIdx >= 0 ? BODY[sysIdx] : null;
  const angular = sysBody ? atan2(sysBody.R, max(bodyDistances[sysIdx], sysBody.R)) : 0;
  // the tour keeps the map ink quieter: it frames the journey, not the picture
  const fade = (1 - smoothstep(0.06, 0.20, angular)) * (tour ? 0.6 * tour.ink : 1);
  orbitDimValues[0] = 0.20 * fade;
  orbitDimValues[1] = 0.65;
  // The highlighted path runs through the focused world itself, so it bows out
  // earlier than the others, as soon as that world shows a disc.
  orbitHotValues[0] = sysBody ? 0.34 * fade * (1 - 0.8 * smoothstep(0.012, 0.07, angular)) : 0;
  orbitHotValues[1] = 1.0;
  for (let i = 0; i < HELIOS.length && i < 24; i++) {
    const body = HELIOS[i];
    const o = 4 + i * 4;
    const hit = anchorPath(orbitPathData, i * ORBIT_N * 4, ORBIT_SEG, body.pos,
      keplerPathFraction(i, body.au), orbitAnchorScratch);
    const t = hit[0];
    const weight = i < PLANETS.length ? 1 : body.comet ? 0.45 : 0.22;
    orbitDimValues[o] = orbitHotValues[o] = t;
    orbitDimValues[o + 1] = orbitHotValues[o + 1] = 1;
    orbitDimValues[o + 2] = orbitHotValues[o + 2] = (sysBody && i === sysBody.orbitIdx) ? 1 : weight;
    // the shader subtracts the camera rounded to float32: undo that too
    const pin = ORBIT_PIN_OFFSET + i * 4;
    orbitDimValues[pin] = orbitHotValues[pin] = hit[1] + Math.fround(camera.x) - camera.x;
    orbitDimValues[pin + 1] = orbitHotValues[pin + 1] = hit[2] + Math.fround(camera.y) - camera.y;
    orbitDimValues[pin + 2] = orbitHotValues[pin + 2] = hit[3] + Math.fround(camera.z) - camera.z;
  }
  gpuQueue.writeBuffer(orbitDimUniformBuffer, 0, orbitDimValues);
  gpuQueue.writeBuffer(orbitHotUniformBuffer, 0, orbitHotValues);

  if (!visibleMoonOrbitCount) return;
  // the focused moon sits on its own path: let it bow out as the disc grows
  orbitMoonValues[0] = 0.10 * (1 - smoothstep(0.03, 0.13, angular)) * (tour ? tour.ink : 1);
  orbitMoonValues[1] = 0.55;
  orbitMoonValues[2] = 1;
  const parentIndex = moonOrbitParentIndex;
  // the paths are relative to the planet; anchor them in double precision
  const parentPos = BODY[parentIndex].pos;
  const anchor = 4 + 24 * 4;
  orbitMoonValues[anchor] = parentPos[0] - camera.x;
  orbitMoonValues[anchor + 1] = parentPos[1] - camera.y;
  orbitMoonValues[anchor + 2] = parentPos[2] - camera.z;
  let slot = 0;
  for (let i = 1; i < BODY.length && slot < visibleMoonOrbitCount; i++) {
    const body = BODY[i];
    if (body.parent !== parentIndex || !body.orbit) continue;
    const o = 4 + slot * 4;
    const hit = anchorPath(moonOrbitData, slot * MOON_N * 4, MOON_SEG,
      moonOrbitOffsetNow(body.pos, parentPos), -1, orbitAnchorScratch);
    orbitMoonValues[o] = hit[0];
    for (let k = 0; k < 3; k++) orbitMoonValues[ORBIT_PIN_OFFSET + slot * 4 + k] = hit[1 + k];
    orbitMoonValues[o + 1] = body.orbit.P < 0 ? -1 : 1;
    orbitMoonValues[o + 2] = i === sysIdx ? 2.2 : 1;
    slot++;
  }
  gpuQueue.writeBuffer(orbitMoonUniformBuffer, 0, orbitMoonValues);
}

/** Rebuild the local moon-orbit geometry for the focused planet. */
let moonOrbitParentIndex = -1;
let moonOrbitPathParent = -1;
let moonOrbitPathDay = NaN;
let moonOrbitPathCount = 0;
const moonOffsetScratch = [0, 0, 0];

function moonOrbitOffsetNow(pos, parentPos) {
  for (let k = 0; k < 3; k++) moonOffsetScratch[k] = pos[k] - parentPos[k];
  return moonOffsetScratch;
}
let moonOrbitPrevParent = new Float64Array(3);

function updateMoonOrbitGeometry(sysIdx) {
  const active = sysIdx >= 0 ? BODY[sysIdx] : null;
  const moonParent = active ? (active.el ? sysIdx : active.parent > 0 ? active.parent : -1) : -1;
  if (!orbits || isDebugPassEnabled('noorbit') || moonParent <= 0) {
    visibleMoonOrbitCount = 0;
  } else {
    // Monthly is enough for the precession of the nodes (the lines are pinned
    // to their moons meanwhile); at high time rates, at most once a second.
    const day = simDaysNow - lightDelay[moonParent];
    if (moonOrbitPathParent !== moonParent || !(abs(day - moonOrbitPathDay) <= max(30, abs(simulationSpeed)))) {
      moonOrbitPathCount = buildMoonOrbitPaths(moonParent, moonOrbitData, day);
      moonOrbitPathParent = moonParent;
      moonOrbitPathDay = day;
      if (moonOrbitPathCount) gpuQueue.writeBuffer(moonOrbitBuffer, 0, moonOrbitData, 0, moonOrbitPathCount * MOON_N * 4);
    }
    visibleMoonOrbitCount = moonOrbitPathCount;
  }

  if (visibleMoonOrbitCount) {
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
    moonOrbitVelocityFloats[8] = parent.pos[0] - camera.x;
    moonOrbitVelocityFloats[9] = parent.pos[1] - camera.y;
    moonOrbitVelocityFloats[10] = parent.pos[2] - camera.z;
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
let taaHasPrev = false; // the three arrays below hold the previous frame
const taaPrevCamera = new Float64Array(4); // fov, render width and height, focus
const taaPrevCam = new Float64Array(3);
const taaPrevBasis = new Float64Array(11);
let taaPrevSimDays = null;

/** Keep the Halton jitter, history weight and reprojection basis in sync. */
function updateTaaUniforms(uniforms) {
  // The previous camera basis is needed both by TAA and by the Hi-Z cull
  // reprojection, so it is maintained every frame even when TAA is off.
  const teleported = taaHasPrev
    && hypot(camera.x - taaPrevCam[0], camera.y - taaPrevCam[1], camera.z - taaPrevCam[2])
      > max(BODY[focus].R * 50, 100);
  const previousSimDays = taaPrevSimDays !== null ? taaPrevSimDays : clock.simDays;
  const timeJump = taaPrevSimDays !== null && Math.abs(clock.simDays - taaPrevSimDays) > 0.05;
  taaPrevSimDays = clock.simDays;
  const invalid = !taaHasPrev || teleported || timeJump
    || Math.abs(taaPrevCamera[0] - fovDegrees) > 1e-6
    || Math.abs(taaPrevCamera[1] - renderWidth) > 1e-6
    || Math.abs(taaPrevCamera[2] - renderHeight) > 1e-6
    || Math.abs(taaPrevCamera[3] - focus) > 1e-6;
  taaPrevCamera[0] = fovDegrees;
  taaPrevCamera[1] = renderWidth;
  taaPrevCamera[2] = renderHeight;
  taaPrevCamera[3] = focus;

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

  if (taaHasPrev) {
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
  taaPrevBasis[0] = camera.forwardX; taaPrevBasis[1] = camera.forwardY; taaPrevBasis[2] = camera.forwardZ;
  taaPrevBasis[3] = tanHalfFov;
  taaPrevBasis[4] = camera.rightX; taaPrevBasis[5] = camera.rightY; taaPrevBasis[6] = camera.rightZ;
  taaPrevBasis[7] = currentTanX;
  taaPrevBasis[8] = camera.upX; taaPrevBasis[9] = camera.upY; taaPrevBasis[10] = camera.upZ;
  taaPrevCam[0] = camera.x; taaPrevCam[1] = camera.y; taaPrevCam[2] = camera.z;
  taaHasPrev = true;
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

const nearPlanePole = new Float64Array(3);

/** Shrink the near plane when the camera is closer than 64 km to a surface. */
function updateNearPlane() {
  let gap = Infinity;
  for (let i = 0; i < BODY.length; i++) {
    const body = BODY[i];
    const d = hypot(camera.x - body.pos[0], camera.y - body.pos[1], camera.z - body.pos[2]) - physicalRadius(body);
    if (d < gap) gap = d;
  }
  // ring fragments are met long before the globe: keep them in front of the
  // near plane down to ~2 km
  const saturn = BODY[SATURN_INDEX];
  if (saturn) gap = min(gap, max(distanceToRing(saturn, bodyPoleTo(nearPlanePole, saturn), camera.x, camera.y, camera.z), 3e-4));
  const target = clamp(gap * 0.3, 1e-6, NEAR_MAX);
  NEAR = target >= NEAR_MAX ? NEAR_MAX : 2 ** Math.floor(Math.log2(target));
}

/**
 * Uniform slots 88..91: a sphere inside the solid body that hides most of the
 * view. It is a pixel or two smaller than the disc, so that the blended edge
 * of the limb still finds the world behind it.
 */
function writeOccluderUniform(uniforms, height) {
  let best = -1;
  let bestSine = 0.02;
  let bestRadius = 0;
  for (let i = 0; i < BODY.length; i++) {
    const body = BODY[i];
    if (body.probe || body.kind === 0) continue;
    const distance = bodyDistances[i];
    const radius = solidRadius(body) - 2 * distance * 2 * tanHalfFov / height;
    if (radius <= 0 || distance <= radius) continue;
    if (radius / distance > bestSine) { bestSine = radius / distance; best = i; bestRadius = radius; }
  }
  // the sky and the stars are skipped behind it: not when the worlds are hidden
  if (isDebugPassEnabled('nobody')) best = -1;
  uniforms[88] = best < 0 ? 0 : BODY[best].pos[0] - camera.x;
  uniforms[89] = best < 0 ? 0 : BODY[best].pos[1] - camera.y;
  uniforms[90] = best < 0 ? 0 : BODY[best].pos[2] - camera.z;
  uniforms[91] = best < 0 ? 0 : bestRadius;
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
  updateFieldBake();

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
  const systemIndex = activeSystemFocus();
  const nearIdx = freeView ? proximityBodyState().nearIdx : -1;
  const trueSunDistanceKm = max((nearIdx >= 0 ? BODY[nearIdx].rAU : BODY[focus].rAU) || 1, 0.01) * AU_KM;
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
  uniforms[43] = (isDebugPassEnabled('noshadow') ? 1 : 0) + (isDebugPassEnabled('nocloud') ? 2 : 0) + (photoMode ? 8 : 0) + (orbits && !isDebugPassEnabled('noorbit') ? 16 : 0);
  const dofBody = systemIndex >= 0 ? BODY[systemIndex] : BODY[nearIdx >= 0 ? nearIdx : focus];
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
  const solarNow = solarActivity(clock.simDays);
  const solarLag = solarActivity(clock.simDays - 730);
  uniforms[76] = solarNow.activity;
  uniforms[77] = solarNow.phase;
  uniforms[78] = solarLag.activity;
  uniforms[79] = photoPixelScale;
  uniforms[80] = sunGlareScale;
  uniforms[81] = sunBodyOcclusion;
  uniforms[82] = sunRingFactor;
  uniforms[83] = fieldSlotUniform();
  writeRingPlaneUniform(uniforms, 84);
  // 87: Sun disc visibility, copied in on the GPU from W_SUNVIS (renderFrame)
  uniforms[87] = 1;
  writeOccluderUniform(uniforms, renderHeight);

  gpuQueue.writeBuffer(uniformBuffer, 0, uniforms);
  // only the records drawn this frame: no pass reads past them
  const bodyRecords = drawCounts.opaque + drawCounts.glow + drawCounts.ring;
  if (bodyRecords) gpuQueue.writeBuffer(bodyBuffer, 0, bodyFloats, 0, bodyRecords * 32);
  gpuQueue.writeBuffer(casterBuffer, 0, casterFloats);
  if (drawCounts.marker) gpuQueue.writeBuffer(markerBuffer, 0, markerFloats, 0, drawCounts.marker * 8);

  updateMoonOrbitGeometry(systemIndex);
  updateOrbitInk(systemIndex);
}
