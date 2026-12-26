// ============================================================================
// scene-instances.js — CPU world state -> per-frame instance records.
// Builds nearest-first draw order, camera-relative body records, ring-particle
// uniforms, markers, and shadow casters. Pure CPU/GPU upload, no draw calls.
// ============================================================================

const drawOrder = new Int32Array(MAX_BODIES);
const glowIndices = new Int32Array(MAX_BODIES);
const ringIndices = new Int32Array(MAX_BODIES);
const casterIndices = new Int32Array(MAX_BODIES);
const bodySlot = new Int32Array(MAX_BODIES);
const opaquePipeKind = new Uint8Array(MAX_BODIES);
const opaqueIndices = new Int32Array(MAX_BODIES); // slot -> BODY index
const bodyDistances = new Float64Array(MAX_BODIES);
const ringParticleParams = new Float32Array(8);
const RING_NEAR_INSTANCES = RING_NEAR_LEVELS * RING_NEAR_GRID * RING_NEAR_GRID; // 8 persistent cascades, see W_RINGNEAR
const BELT_NEAR_LEVELS = 6;
const BELT_NEAR_INSTANCES = BELT_NEAR_LEVELS * 12 * 12 * 10; // six 3D grids (12x12x10), see W_BELTNEAR
let beltNearActive = false;

const drawCounts = { opaque: 0, glow: 0, ring: 0, thickRing: 0, caster: 0, marker: 0 };
let visibleMoonOrbitCount = 0;

// Sun position in screen space, consumed by the lens-flare / glare shader.
let sunScreenU = -9;
let sunScreenV = -9;
let sunVisible = 0;

/**
 * Write one 32-float body record.
 * Positions are already camera-relative: that is what keeps close-range
 * intersection in float32 without quantisation jitter.
 */
function writeBodyRecord(offset, body, parentSlot = -1, originX = 0, originY = 0, originZ = 0) {
  const data = bodyFloats;
  const matrix = body.mat;
  const triaxial = body.kind === 28 || body.kind === 29;
  // Prefer explicit triaxial axes (Vesta, Haumea, Halley, Phobos, ...). The
  // old path used an oblate sphere for every asteroid and a generic 1.18/0.96
  // scale for the two irregular moon kinds.
  const radiusX = body.axes ? body.axes[0] : triaxial ? body.R * 1.18 : body.R;
  const radiusY = body.axes ? body.axes[1] : triaxial ? body.R * 0.96 : body.R;
  const radiusZ = body.axes ? body.axes[2] : body.pol;

  data[offset] = body.pos[0] - originX;
  data[offset + 1] = body.pos[1] - originY;
  data[offset + 2] = body.pos[2] - originZ;
  data[offset + 3] = body.R;
  data[offset + 4] = radiusX;
  data[offset + 5] = radiusY;
  data[offset + 6] = radiusZ;
  data[offset + 7] = body.kind;

  data[offset + 8] = matrix[0];
  data[offset + 9] = matrix[1];
  data[offset + 10] = matrix[2];
  data[offset + 11] = body.seed;
  data[offset + 12] = matrix[3];
  data[offset + 13] = matrix[4];
  data[offset + 14] = matrix[5];
  data[offset + 15] = parentSlot;
  data[offset + 16] = matrix[6];
  data[offset + 17] = matrix[7];
  data[offset + 18] = matrix[8];
  data[offset + 19] = body.phase;

  data[offset + 20] = body.atmo ? body.atmo[0] : -1;
  data[offset + 21] = body.ring ? body.ring[0] : 0;
  data[offset + 22] = body.ring ? body.ring[1] : 0;
  data[offset + 23] = body.ring ? body.ring[2] : 0;

  const tint = body.tint;
  data[offset + 24] = tint[0];
  data[offset + 25] = tint[1];
  data[offset + 26] = tint[2];
  data[offset + 27] = body.id === 'saturn' ? 0 : body.id === 'uranus' ? 1 : body.id === 'jupiter' ? 3 : body.id === 'haumea' ? 4 : 2;
  data[offset + 28] = body.flux;
  data[offset + 29] = body.atmo ? body.atmo[1] * (body.dust || 1) : 0;
  data[offset + 30] = body.plume != null ? body.plume : 1;
  // Ringed worlds: ring noise seed. Everything else: irregular-shape relief
  // amplitude (0 = smooth ellipsoid), read by bodyShape() in W_BODY.
  data[offset + 31] = body.ring ? body.seed * 13.7 + 3.0 : body.shape || 0;
  if (body.comet && body.vel) {
    // Comets have no ring: the ring slots carry the direction of travel,
    // encoded so the ring tests (g.w > 0, g.z > 1.2 g.y, g.z > 0) stay false.
    data[offset + 21] = atan2(body.vel[1], body.vel[0]) + 10;
    data[offset + 22] = -(asin(clamp(body.vel[2], -1, 1)) + 2);
    data[offset + 23] = 0;
    data[offset + 29] = body.activity || 0;
    data[offset + 30] = body.tailLength || 0;
  }
}

/** Insertion sort of body indices by camera distance (nearest first). */
function sortBodiesByDistance(camX, camY, camZ) {
  for (let i = 0; i < BODY.length; i++) {
    const body = BODY[i];
    bodyDistances[i] = hypot(body.pos[0] - camX, body.pos[1] - camY, body.pos[2] - camZ);
    drawOrder[i] = i;
  }

  for (let i = 1; i < BODY.length; i++) {
    const index = drawOrder[i];
    const distance = bodyDistances[index];
    let j = i - 1;
    while (j >= 0 && bodyDistances[drawOrder[j]] > distance) {
      drawOrder[j + 1] = drawOrder[j];
      j--;
    }
    drawOrder[j + 1] = index;
  }
}

/** Opaque body records, nearest-first. Probes are drawn as markers instead. */
function uploadOpaqueBodies(camX, camY, camZ) {
  bodySlot.fill(-1);
  let count = 0;
  for (let i = 0; i < BODY.length; i++) {
    const bodyIndex = drawOrder[i];
    const body = BODY[bodyIndex];
    if (body.probe) continue;
    bodySlot[bodyIndex] = count;
    opaqueIndices[count] = bodyIndex;
    const kind = body.kind;
    opaquePipeKind[count] = bodyShaderIndex(kind);
    writeBodyRecord(count * 32, body, -1, camX, camY, camZ);
    count++;
  }

  // Parent slots are resolved after all opaque bodies have a slot.
  for (let bodyIndex = 1; bodyIndex < BODY.length; bodyIndex++) {
    const slot = bodySlot[bodyIndex];
    const parent = BODY[bodyIndex].parent;
    if (slot >= 0 && parent > 0 && bodySlot[parent] >= 0) {
      bodyFloats[slot * 32 + 15] = bodySlot[parent];
    }
  }

  return count;
}

const ringPoleScratch = new Float64Array(3);

/** Each ring group receives its body slot, particle count, and period. */
function uploadRingParticleUniforms() {
  for (const group of ringGroups) {
    ringParticleParams[0] = bodySlot[group.bodyIndex];
    // wrapped in double precision: f32 cannot hold the phase of a 10 h orbit
    // counted from J2000
    ringParticleParams[1] = ((clock.simDays % 0.25) + 0.25) % 0.25;
    const body = BODY[group.bodyIndex];
    if (body.id === 'saturn') {
      const pole = bodyPoleTo(ringPoleScratch, body);
      // the widest cascade of W_RINGNEAR reaches ~0.06 planet radii
      group.near = distanceToRing(body, pole, camera.x, camera.y, camera.z) < body.R * 0.08;
    } else {
      group.near = false;
    }
    ringParticleParams[2] = group.count;
    ringParticleParams[3] = group.period;
    ringParticleParams[4] = group.spinRate;
    ringParticleParams[5] = Math.sign(group.spinRate) || 1;
    // A slower wrap for the far-field boulders: their body-frame phase stays
    // well inside f32 precision for 64 days, and the pattern reshuffles only
    // when it wraps.
    ringParticleParams[6] = ((clock.simDays % 64) + 64) % 64;
    gpuQueue.writeBuffer(group.paramsBuffer, 0, ringParticleParams);
  }
}

/** Ring systems optically thick enough to hide what is drawn after them. */
function ringOccludes(body) {
  return body.ring[2] >= RING_OCCLUSION_OPACITY;
}

/**
 * Glow and ring passes are drawn far-to-near so additive blending is stable.
 * Occluding rings form one contiguous run ahead of the tenuous ones, so the
 * renderer can give each run its own depth behaviour with a single draw each.
 * Writes the glow, ring and thick-ring counts into `drawCounts`.
 */
function collectGlowAndRingBodies() {
  let glowCount = 0;
  let ringCount = 0;

  for (let k = BODY.length - 1; k >= 0; k--) {
    const body = BODY[drawOrder[k]];
    if (!body.probe && (body.kind === 0 || body.atmo || (body.comet && (body.activity || 0) >= 0.002))) {
      glowIndices[glowCount++] = drawOrder[k];
    }
  }

  for (let k = BODY.length - 1; k >= 0; k--) {
    const body = BODY[drawOrder[k]];
    if (!body.probe && body.ring && ringOccludes(body)) ringIndices[ringCount++] = drawOrder[k];
  }
  const thickRingCount = ringCount;

  for (let k = BODY.length - 1; k >= 0; k--) {
    const body = BODY[drawOrder[k]];
    if (!body.probe && body.ring && !ringOccludes(body)) ringIndices[ringCount++] = drawOrder[k];
  }

  drawCounts.glow = glowCount;
  drawCounts.ring = ringCount;
  drawCounts.thickRing = thickRingCount;
}

const MARKER_COLORS = {
  mercury: [0.72, 0.66, 0.58], venus: [1.0, 0.88, 0.62], earth: [0.36, 0.64, 1.0], mars: [1.0, 0.44, 0.22],
  jupiter: [0.96, 0.76, 0.52], saturn: [1.0, 0.86, 0.54], uranus: [0.52, 0.90, 0.94], neptune: [0.38, 0.56, 1.0],
};

const PROBE_MARKER_COLOR = [0.38, 0.90, 1.0];
const COMET_MARKER_COLOR = [0.65, 0.88, 1.0];
const MINOR_MARKER_COLOR = [0.70, 0.69, 0.66];

/** Marker colour of a body (a shared array: read it, never write it). */
function markerColorFor(body) {
  if (body.probe) return PROBE_MARKER_COLOR;
  if (body.comet) return COMET_MARKER_COLOR;
  return MARKER_COLORS[body.id] || MINOR_MARKER_COLOR;
}

// ---------------------------------------------------------------------------
// Unresolved worlds as stars. A planet smaller than a couple of pixels is
// written into the star buffer as a point at its true apparent magnitude
// (geometric albedo, size, distances from the Sun and the camera, Lambert
// phase law, Saturn's rings), on the same scale as the catalogue stars: from
// Earth, Venus outshines Sirius, Jupiter's moons are faint dots beside it.
// ---------------------------------------------------------------------------
const PLANET_POINTS = 40;

// The planet points and the markers both need the apparent magnitude of the
// worlds as seen from the camera: computed once per frame, on first request.
const frameObserverAU = new Float64Array(3);
const frameMagnitudes = new Float64Array(MAX_BODIES);
const magnitudeAU = [0, 0, 0];

/** Apparent magnitude of BODY[i] from the camera this frame (6 for a world without a heliocentric position). */
function frameMagnitude(i) {
  if (frameMagnitudes[i] === frameMagnitudes[i]) return frameMagnitudes[i];
  const body = BODY[i];
  const home = body.orbit ? BODY[body.parent] : body;
  let magnitude = 6;
  if (home.au) {
    for (let a = 0; a < 3; a++) magnitudeAU[a] = home.au[a] + (body.pos[a] - home.pos[a]) / AU_IN_EARTH_RADII;
    magnitude = apparentMagnitude(body, magnitudeAU, frameObserverAU);
  }
  frameMagnitudes[i] = magnitude;
  return magnitude;
}

function uploadPlanetPoints() {
  if (!starBuffer || !planetPointData) return;
  // in screen pixels: a photo renders more pixels per degree, but a world that
  // is a point on screen must stay the same point (with its glare) in the still
  const pxPerRadian = renderHeight * 0.5 / tanHalfFov / max(photoPixelScale, 1);
  let n = 0;
  planetPointData.fill(0);
  for (let i = 1; i < BODY.length && n < PLANET_POINTS; i++) {
    const body = BODY[i];
    if (body.probe || body.comet || body.kind === 0) continue;
    const dist = max(bodyDistances[i], 1e-6);
    const radiusPx = body.R / dist * pxPerRadian;
    const weight = 1 - smoothstep(0.7, 2.2, radiusPx);
    if (weight <= 0) continue;
    const home = body.orbit ? BODY[body.parent] : body;
    if (!home.au) continue;
    // Brighter than Venus a point is a nearby moon about to resolve: cap it
    // there so it reads as a brilliant dot, not a flare larger than its disc.
    const m = max(frameMagnitude(i), -3.0);
    const flux = 0.03 * 10 ** (-0.4 * (m - 6)) * weight;
    if (!(flux > 1e-4)) continue;
    const o = n * 8;
    planetPointData[o] = (body.pos[0] - camera.x) / dist;
    planetPointData[o + 1] = (body.pos[1] - camera.y) / dist;
    planetPointData[o + 2] = (body.pos[2] - camera.z) / dist;
    planetPointData[o + 3] = flux;
    const color = markerColorFor(body);
    const peak = max(color[0], color[1], color[2]);
    planetPointData[o + 4] = 0.55 + 0.45 * color[0] / peak;
    planetPointData[o + 5] = 0.55 + 0.45 * color[1] / peak;
    planetPointData[o + 6] = 0.55 + 0.45 * color[2] / peak;
    planetPointData[o + 7] = 1.0;
    n++;
  }
  gpuQueue.writeBuffer(starBuffer, starCount * 32, planetPointData);
}

/**
 * Screen-space splats for sub-pixel worlds and tracked spacecraft. Centres are
 * camera-relative (subtracted in double precision), like the body records: an
 * absolute float32 position is ~0.8 km coarse at Earth and hundreds of km in
 * 1:1 scale, which made a spacecraft marker seen from close range jump.
 *
 * Markers are navigation ink drawn at a fixed screen brightness, so on their
 * own they would show every world as an equally bright dot. Each world's dot
 * is scaled by its apparent magnitude and faded inside the Sun's glare
 * (`markerVisibility`): seen from Saturn, the inner planets no longer sit
 * beside the Sun as four bright beads. With names off, at 1:1 scale or in
 * photo mode only the true star-like points remain (spacecraft, which have no
 * point of their own, and the focused world keep a marker outside photos).
 */
function uploadMarkers(camX, camY, camZ) {
  let count = 0;
  if (photoMode) {
    drawCounts.marker = 0;
    return;
  }
  const worldsHidden = trueScale || !labels;
  const sun = BODY[0];
  const sunDistance = max(bodyDistances[0], 1e-6);
  const sunX = (sun.pos[0] - camX) / sunDistance;
  const sunY = (sun.pos[1] - camY) / sunDistance;
  const sunZ = (sun.pos[2] - camZ) / sunDistance;
  const sunRadius = atan(sun.R / sunDistance);
  for (let i = 0; i < BODY.length && count < MAX_MARKERS; i++) {
    const body = BODY[i];
    if (body.kind === 0 || body.unlaunched) continue;

    const distance = max(bodyDistances[i], 1e-6);
    const angularRadius = body.R / distance;
    if (!body.probe && angularRadius > 0.006) continue;
    const isFocused = !freeView && i === focus;
    if (worldsHidden && !body.probe && !isFocused) continue;
    // A moon that cannot be told apart from its planet only adds clutter.
    if (body.orbit && !isFocused && body.orbit.a / distance < 0.012) continue;

    let strength = 1;
    if (!body.probe) {
      const magnitude = frameMagnitude(i);
      const cosSeparation = ((body.pos[0] - camX) * sunX + (body.pos[1] - camY) * sunY + (body.pos[2] - camZ) * sunZ) / distance;
      strength = markerVisibility(magnitude, acos(clamp(cosSeparation, -1, 1)), sunRadius);
      // the focused world stays findable, but never brighter than its magnitude allows
      if (isFocused) strength = max(strength, 0.5);
      if (strength < 0.03) continue;
    }

    const major = !!MARKER_COLORS[body.id];
    const color = markerColorFor(body);
    const offset = count * 8;
    const size = major ? 3.4 : isFocused ? 3.0 : body.probe ? 2.0 : body.orbit ? 1.3 : 1.7;

    markerFloats[offset] = body.pos[0] - camX;
    markerFloats[offset + 1] = body.pos[1] - camY;
    markerFloats[offset + 2] = body.pos[2] - camZ;
    markerFloats[offset + 3] = max(1, size * mix(0.5, 1, strength));
    markerFloats[offset + 4] = color[0];
    markerFloats[offset + 5] = color[1];
    markerFloats[offset + 6] = color[2];
    markerFloats[offset + 7] = (major || isFocused ? 1.0 : body.probe ? 0.7 : 0.42) * strength;
    count++;
  }
  drawCounts.marker = count;
}

/** The nearest large bodies that can cast shadows on rings/atmospheres. */
function uploadShadowCasters(camX, camY, camZ) {
  let count = 0;
  if (isDebugPassEnabled('nocaster')) {
    drawCounts.caster = 0;
    return;
  }
  for (let k = 0; k < BODY.length && count < MAX_SHADOW_CASTERS; k++) {
    const body = BODY[drawOrder[k]];
    if (body.probe || body.kind === 0) continue;
    casterIndices[count++] = drawOrder[k];
  }

  for (let k = 0; k < count; k++) {
    const body = BODY[casterIndices[k]];
    casterFloats[k * 4] = body.pos[0] - camX;
    casterFloats[k * 4 + 1] = body.pos[1] - camY;
    casterFloats[k * 4 + 2] = body.pos[2] - camZ;
    casterFloats[k * 4 + 3] = body.R;
  }

  drawCounts.caster = count;
}

const beltSwarm = { kind: 0, density: 0 };

/** Near-field 3D asteroid cascades when flying inside Main Belt, Trojans, or Kuiper Belt. */
function uploadBeltNearUniforms(camX, camY, camZ) {
  if (isDebugPassEnabled('nobelt') || !beltNearParamsBuffer) {
    beltNearActive = false;
    return;
  }
  const rDisp = hypot(camX, camY, camZ);
  if (rDisp < 1e-4) {
    beltNearActive = false;
    return;
  }
  const rAU = trueScale ? rDisp / AU_IN_EARTH_RADII : pow(rDisp / ORBIT_SCALE, 1 / ORBIT_EXPONENT);
  const sinLat = camZ / rDisp;
  const lon = atan2(camY, camX);
  const jup = JUPITER_INDEX >= 0 ? BODY[JUPITER_INDEX] : null;
  const jupLon = jup ? atan2(jup.pos[1], jup.pos[0]) : 0;
  const swarm = beltSwarmDensity(rAU, sinLat, lon, jupLon, beltSwarm);
  if (swarm.kind === 0 || swarm.density <= 0.005) {
    beltNearActive = false;
    return;
  }
  beltNearActive = true;

  // Co-rotating ecliptic frame solved in Float64 so cell origins stay within
  // +/- reach of the camera in Float32, preventing jitter even at 45 AU in 1:1 mode.
  const refAU = swarm.kind === 1 ? 2.7 : swarm.kind === 2 ? 5.203 : 44.0;
  const omega = 0.01720209895 / Math.pow(refAU, 1.5);
  const angle = (((omega * clock.simDays) % TAU) + TAU) % TAU;
  const cosA = cos(angle);
  const sinA = sin(angle);
  const rx = camX * cosA + camY * sinA;
  const ry = -camX * sinA + camY * cosA;
  const rz = camZ;
  const fx = camera.forwardX * cosA + camera.forwardY * sinA;
  const fy = -camera.forwardX * sinA + camera.forwardY * cosA;
  const fz = camera.forwardZ;

  // Exclude boulders inside the nearest tracked dwarf/asteroid/planet globe.
  let exclBody = null;
  for (let k = 0; k < BODY.length; k++) {
    const idx = drawOrder[k];
    const b = BODY[idx];
    if (b.probe || b.kind === 0) continue;
    if (bodyDistances[idx] < 500) exclBody = b;
    break;
  }
  const baseCell = trueScale ? 2.0 : 0.45;
  const densityScale = qualityLevel > 1 ? 0.050 : 0.070;
  const out = beltNearParamsFloats;
  out[0] = cosA; out[1] = sinA; out[2] = jupLon; out[3] = swarm.kind;
  if (exclBody) {
    out[4] = exclBody.pos[0] - camX;
    out[5] = exclBody.pos[1] - camY;
    out[6] = exclBody.pos[2] - camZ;
    out[7] = max(exclBody.R * 6.0, 0.8);
  } else {
    out[4] = out[5] = out[6] = out[7] = 0;
  }
  out[8] = baseCell; out[9] = trueScale ? 1 : 0; out[10] = densityScale; out[11] = 0;

  for (let L = 0; L < BELT_NEAR_LEVELS; L++) {
    const cell = baseCell * Math.pow(3.4, L);
    const reach = cell * 10 * 0.48;
    const cx = rx + fx * reach * 0.44;
    const cy = ry + fy * reach * 0.44;
    const cz = rz + fz * reach * 0.44;
    const ix0 = Math.floor(cx / cell);
    const iy0 = Math.floor(cy / cell);
    const iz0 = Math.floor(cz / cell);
    const bi = 12 + L * 4;
    const oi = 36 + L * 4;
    out[bi] = ix0; out[bi + 1] = iy0; out[bi + 2] = iz0; out[bi + 3] = cell;
    out[oi] = ix0 * cell - rx;
    out[oi + 1] = iy0 * cell - ry;
    out[oi + 2] = iz0 * cell - rz;
    out[oi + 3] = reach;
  }
  gpuQueue.writeBuffer(beltNearParamsBuffer, 0, out);
}

/** Build all per-frame instance arrays and their draw counts. */
function fillSceneBuffers() {
  const camX = camera.x;
  const camY = camera.y;
  const camZ = camera.z;

  sortBodiesByDistance(camX, camY, camZ);
  uploadBeltNearUniforms(camX, camY, camZ);
  const opaqueCount = uploadOpaqueBodies(camX, camY, camZ);
  uploadRingParticleUniforms();

  collectGlowAndRingBodies();
  const glowCount = drawCounts.glow;
  const ringCount = drawCounts.ring;
  for (let k = 0; k < glowCount; k++) {
    writeBodyRecord((opaqueCount + k) * 32, BODY[glowIndices[k]], -1, camX, camY, camZ);
  }
  for (let k = 0; k < ringCount; k++) {
    writeBodyRecord((opaqueCount + glowCount + k) * 32, BODY[ringIndices[k]], -1, camX, camY, camZ);
  }

  drawCounts.opaque = opaqueCount;

  observerPositionAU(camera, frameObserverAU);
  frameMagnitudes.fill(NaN);
  uploadMarkers(camX, camY, camZ);
  uploadPlanetPoints();
  uploadShadowCasters(camX, camY, camZ);
  uploadVelocityBodies();
}

/**
 * Upload current body centres/rotation and the previous frame's copy for TAA.
 * The copy is kept every frame, but only the motion-vector pass (TAA or photo
 * mode, see encodeVelocityPass) reads the buffers.
 */
function uploadVelocityBodies() {
  for (let i = 0; i < BODY.length; i++) writeVelocityBody(velocityFloats, i, BODY[i]);
  if (taaMode || photoMode) {
    gpuQueue.writeBuffer(velocityBuffer, 0, velocityFloats);
    gpuQueue.writeBuffer(prevBodyBuffer, 0, prevBodyFloats);
  }
  prevBodyFloats.set(velocityFloats);
}
