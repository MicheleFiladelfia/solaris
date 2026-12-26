// ============================================================================
// ephemeris.js — per-day integration.
// Advances positions, rotations, moon phase, probe tracks, and derived
// quantities from the catalogue built in bodies.js. Nothing GPU or DOM.
// ============================================================================

const moonMatrix = identityMatrix3();
const moonOffset = new Float64Array(5);
const tmpPosition = new Float64Array(3);
const anchoredElements = new Array(12).fill(0);
let simDaysNow = 0; // last simulated day, used by the moon-orbit path builder

// ---------------------------------------------------------------------------
// Per-day integration
// ---------------------------------------------------------------------------

// The tour's eclipse shrinks the display Sun to its true angular size as seen
// from the Earth, so the Moon can cover it (1 everywhere else).
let sunRadiusScale = 1;

function updateSunRadius() {
  BODY[0].R = BODY[0].pol = (trueScale ? SUN_RADIUS_TRUE : SUN_RADIUS_DISPLAY) * sunRadiusScale;
}

/**
 * Heliocentric planets, dwarf planets, asteroids, and Halley. With
 * `positionsOnly` only `au` and `pos` are written: what the light-time pass
 * needs.
 */
function updateHeliocentricBodies(days, positionsOnly = false) {
  for (let i = 1; i < BODY.length; i++) {
    const body = BODY[i];
    if (!body.el) continue;

    const bodyDays = days - lightDelay[i];
    const vsop = vsop87Position(body.id, bodyDays, tmpPosition);
    let elements = body.el;
    if (body.perihelia) {
      for (let k = 0; k < 12; k++) anchoredElements[k] = body.el[k];
      anchoredElements[3] = anchoredMeanLongitude(body.perihelia, body.el, bodyDays);
      anchoredElements[9] = 0;
      elements = anchoredElements;
    }
    const distanceAU = vsop
      ? vsop.radius
      : heliocentricPosition(elements, bodyDays / JULIAN_CENTURY_DAYS, tmpPosition);
    if (!body.au) body.au = new Float64Array(3);
    body.au[0] = tmpPosition[0]; body.au[1] = tmpPosition[1]; body.au[2] = tmpPosition[2];
    const displayRadius = compressHeliocentricRadius(distanceAU);
    const eclipticRadius = hypot(tmpPosition[0], tmpPosition[1], tmpPosition[2]) || 1;

    body.pos[0] = tmpPosition[0] / eclipticRadius * displayRadius;
    body.pos[1] = tmpPosition[1] / eclipticRadius * displayRadius;
    body.pos[2] = tmpPosition[2] / eclipticRadius * displayRadius;
    if (positionsOnly) continue;
    body.rAU = distanceAU;
    if (body.comet) updateCometState(body, elements, bodyDays, distanceAU);
    if (body.id === 'mars') body.dust = max(marsDustFactor(tmpPosition), globalDustStorm(bodyDays));
    // Physical inverse-square solar irradiance, normalised to 1 at 1 AU.
    // Exposure adaptation below turns this into a usable image while keeping
    // the relative brightness of bodies at different heliocentric distances
    // honest (the old 1/r^0.8 expression compressed the outer system).
    body.flux = 1.0 / max(distanceAU * distanceAU, 1e-6);
  }
}

/**
 * Mars' dust season. Solar longitude Ls is the heliocentric longitude minus
 * 85.06 deg (perihelion, at varpi 336.06, falls at Ls 251). Regional storms
 * and the global ones (2001, 2007, 2018) cluster in southern spring and
 * summer, Ls 180-330: the column optical depth roughly triples then.
 */
function marsDustFactor(position) {
  const ls = ((Math.atan2(position[1], position[0]) / DEG - 85.06) % 360 + 360) % 360;
  const d = ((ls - 245 + 540) % 360) - 180;
  return 1 + 1.6 * Math.exp(-((d / 55) ** 2));
}

/**
 * Comet activity and tail geometry. Gas and dust production climb roughly as
 * r^-4 inside ~3 AU (activity 1 at 1 AU); the tail grows to ~0.2 AU near
 * perihelion. The tail is radial, so its display length uses the radial
 * derivative of the display compression. The dust tail lags behind the
 * motion, so the shader also needs the direction of travel.
 */
const cometScratch = new Float64Array(3);
function updateCometState(body, elements, days, distanceAU) {
  // A big nucleus (Hale-Bopp) is more active at every distance and wakes up
  // farther out, where CO rather than water ice drives it.
  const scale = body.cometScale || 1;
  const onset = 5.5 + 1.5 * Math.log2(scale);
  const activity = scale / max(distanceAU ** 4, 1e-6) * smoothstep(onset, 2.5, distanceAU);
  body.activity = activity;
  const tailAU = min(0.085 * sqrt(activity), 0.26 * min(sqrt(scale), 3));
  const radialScale = trueScale ? AU_IN_EARTH_RADII : ORBIT_SCALE * ORBIT_EXPONENT * pow(distanceAU, ORBIT_EXPONENT - 1);
  body.tailLength = tailAU * radialScale;
  if (!body.vel) body.vel = new Float64Array(3);
  const ahead = body.perihelia ? anchoredElements : body.el;
  if (body.perihelia) ahead[3] = anchoredMeanLongitude(body.perihelia, body.el, days + 0.5);
  heliocentricPosition(ahead, (days + 0.5) / JULIAN_CENTURY_DAYS, cometScratch);
  if (body.perihelia) ahead[3] = anchoredMeanLongitude(body.perihelia, body.el, days);
  const vx = cometScratch[0] - tmpPosition[0], vy = cometScratch[1] - tmpPosition[1], vz = cometScratch[2] - tmpPosition[2];
  const v = hypot(vx, vy, vz) || 1;
  body.vel[0] = vx / v; body.vel[1] = vy / v; body.vel[2] = vz / v;
}

/**
 * Advance every moon around its parent.
 * Returns Charon when present, so the Pluto–Charon barycenter can be fixed up
 * after both bodies have moved.
 */
const galileanScratch = new Float64Array(4 * 3);
const saturnianScratch = new Float64Array(7 * 3);
function updateMoonBodies(days) {
  let charon = null;
  // each system is seen as it was when its light left (lightDelay, days)
  const lunar = lunarGeocentricPosition(days - lightDelay[EARTH_INDEX]);
  const galileanOffsets = galileanParentOffsets(days - lightDelay[JUPITER_INDEX], galileanScratch);
  const saturnianOffsets = saturnianParentOffsets(days - lightDelay[SATURN_INDEX], saturnianScratch);

  for (let i = 1; i < BODY.length; i++) {
    const body = BODY[i];
    if (!body.orbit) continue;

    const parent = BODY[body.parent];

    // Galileo: apparent Meeus sky coordinates rotated into the ecliptic
    // parent-relative frame. This replaces the arbitrary data phases for the
    // four Galilean moons with the real Meeus ch. 44 satellite theory.
    if (galileanOffsets && GALILEAN_IDS.includes(body.id)) {
      const index = GALILEAN_IDS.indexOf(body.id);
      const ox = galileanOffsets[index * 3] * KM_TO_EARTH_RADII;
      const oy = galileanOffsets[index * 3 + 1] * KM_TO_EARTH_RADII;
      const oz = galileanOffsets[index * 3 + 2] * KM_TO_EARTH_RADII;
      body.pos[0] = parent.pos[0] + ox;
      body.pos[1] = parent.pos[1] + oy;
      body.pos[2] = parent.pos[2] + oz;
      body.flux = parent.flux;
      body.rAU = parent.rAU;
      body.locked = atan2(oy, ox);
      continue;
    }

    // Saturnian moons: Meeus ch. 46 periodic theory, likewise converted from
    // sky-plane coordinates into the parent-relative ecliptic frame.
    if (saturnianOffsets && SATURN_MOON_IDS.includes(body.id)) {
      const index = SATURN_MOON_IDS.indexOf(body.id);
      const ox = saturnianOffsets[index * 3] * KM_TO_EARTH_RADII;
      const oy = saturnianOffsets[index * 3 + 1] * KM_TO_EARTH_RADII;
      const oz = saturnianOffsets[index * 3 + 2] * KM_TO_EARTH_RADII;
      body.pos[0] = parent.pos[0] + ox;
      body.pos[1] = parent.pos[1] + oy;
      body.pos[2] = parent.pos[2] + oz;
      body.flux = parent.flux;
      body.rAU = parent.rAU;
      body.locked = atan2(oy, ox);
      continue;
    }

    // The Moon gets the truncated ELP2000 model; mean elements alone put the
    // 2026 eclipse umbra several degrees away from the Earth.
    if (body.id === 'moon') {
      body.pos[0] = parent.pos[0] + lunar.x * KM_TO_EARTH_RADII;
      body.pos[1] = parent.pos[1] + lunar.y * KM_TO_EARTH_RADII;
      body.pos[2] = parent.pos[2] + lunar.z * KM_TO_EARTH_RADII;
      body.flux = parent.flux;
      body.rAU = parent.rAU;
      body.locked = atan2(lunar.y, lunar.x);
      continue;
    }

    const offset = moonOrbitOffset(body.orbit, parent.pole, days - lightDelay[body.parent], moonMatrix, moonOffset);
    body.pos[0] = parent.pos[0] + offset[0];
    body.pos[1] = parent.pos[1] + offset[1];
    body.pos[2] = parent.pos[2] + offset[2];
    body.flux = parent.flux;
    body.rAU = parent.rAU;

    // Tidally locked worlds keep one face toward the parent. Using the true
    // argument of latitude (not the mean anomaly) also yields real optical
    // libration, worth about 6° for the Moon.
    body.locked = offset[4];

    if (body.id === 'enceladus') body.plume = 0.55 + 0.45 * cos(offset[3]);
    if (body.id === 'charon') charon = body;
  }

  return charon;
}

/**
 * Shift Pluto and Charon onto their external barycenter.
 * 0.1086 is m_Charon/m_Pluto, so the mass fraction is μ = m_C/(m_P+m_C).
 */
function applyPlutoCharonBarycenter(charon) {
  const pluto = BODY[charon.parent];
  const massFraction = 0.1086 / (1 + 0.1086);
  const dx = (charon.pos[0] - pluto.pos[0]) * massFraction;
  const dy = (charon.pos[1] - pluto.pos[1]) * massFraction;
  const dz = (charon.pos[2] - pluto.pos[2]) * massFraction;
  pluto.pos[0] -= dx; pluto.pos[1] -= dy; pluto.pos[2] -= dz;
  charon.pos[0] -= dx; charon.pos[1] -= dy; charon.pos[2] -= dz;
}

/**
 * LEO probes: propagate the JPL osculating state with Earth's two-body field.
 * J2/nodal precession and drag are not modelled; the epoch state is exact and
 * the drift is a few hundred km after one day.
 */
function positionProbeInLowEarthOrbit(body, probe, parent, days) {
  if (!probe.elements) {
    probe.elements = stateToElements(probe.state.slice(0, 3), probe.state.slice(3), probe.mu);
  }
  const offset = elementsPosition(probe.elements, days - probe.epoch);
  body.pos[0] = parent.pos[0] + offset[0] * KM_TO_EARTH_RADII;
  body.pos[1] = parent.pos[1] + offset[1] * KM_TO_EARTH_RADII;
  body.pos[2] = parent.pos[2] + offset[2] * KM_TO_EARTH_RADII;
  body.rAU = parent.rAU;
  body.flux = parent.flux;
}

/** Sun-Earth L2 probes: L2 point plus the rotating-frame halo offset. */
function positionProbeAtLagrangePoint(body, probe, parent) {
  const parentDistance = hypot(parent.pos[0], parent.pos[1], parent.pos[2]) || 1;
  const dx = parent.pos[0] / parentDistance;
  const dy = parent.pos[1] / parentDistance;
  const dz = parent.pos[2] / parentDistance;
  // Rebuild in a local frame whose first axis is the anti-sun direction.
  const zx = dz;
  let hx = -dx * zx, hy = -dy * zx, hz = 1 - dz * zx;
  const zn = hypot(hx, hy, hz) || 1;
  hx /= zn; hy /= zn; hz /= zn;
  const yx = hy * dz - hz * dy;
  const yy = hz * dx - hx * dz;
  const yz = hx * dy - hy * dx;
  const off = probe.l2Offset;
  const along = probe.l2Distance + off[0];
  const kmToR = KM_TO_EARTH_RADII;
  body.pos[0] = parent.pos[0] + (dx * along + yx * off[1] + hx * off[2]) * kmToR;
  body.pos[1] = parent.pos[1] + (dy * along + yy * off[1] + hy * off[2]) * kmToR;
  body.pos[2] = parent.pos[2] + (dz * along + yz * off[1] + hz * off[2]) * kmToR;
  body.rAU = parent.rAU + probe.l2Distance / AU_KM;
  body.flux = 1.0 / max(body.rAU * body.rAU, 1e-6);
}

/**
 * Interstellar probes: linear propagation of the JPL heliocentric state.
 * Solar deceleration over 24 years is ~0.3–0.4 AU, below the display scale.
 */
const cruiseKm = new Float64Array(3);
function positionProbeOnStateTrack(body, probe, days) {
  const dt = (days - probe.epoch) * 86400;
  let x = probe.state[0] + probe.state[3] * dt;
  let y = probe.state[1] + probe.state[4] * dt;
  let z = probe.state[2] + probe.state[5] * dt;
  if (probe.flybys) {
    const points = flybyWaypoints(probe);
    if (days < points[points.length - 1].day) {
      flybyCruisePosition(probe, days, cruiseKm);
      x = cruiseKm[0]; y = cruiseKm[1]; z = cruiseKm[2];
      if (placeProbeAtEncounter(body, probe, days, x, y, z)) return;
    }
  }
  const distanceAU = hypot(x, y, z) / AU_KM;
  const displayRadius = compressHeliocentricRadius(distanceAU);
  const inv = displayRadius / max(hypot(x, y, z), 1e-6);
  body.pos[0] = x * inv;
  body.pos[1] = y * inv;
  body.pos[2] = z * inv;
  body.rAU = distanceAU;
  body.flux = 1.0 / max(distanceAU * distanceAU, 1e-6);
}

/**
 * Within a few weeks of a flyby the probe is drawn relative to the planet, at
 * true distance, passing the closest-approach point on the encounter day;
 * further out it blends back onto the heliocentric cruise. Returns true when
 * it placed the body.
 */
const ENCOUNTER_DAYS = 40;
const encounterIn = new Float64Array(3);
function placeProbeAtEncounter(body, probe, days, x, y, z) {
  const points = probe.waypoints;
  for (let k = 1; k < points.length - 1; k++) {
    const p = points[k];
    const offset = days - p.day;
    if (Math.abs(offset) >= ENCOUNTER_DAYS) continue;
    const planet = BODY.find((b) => b.id === p.id);
    if (!planet) return false;
    // approach direction: from the previous waypoint toward the next one
    const prev = points[k - 1].km, next = points[k + 1].km;
    encounterIn[0] = next[0] - prev[0]; encounterIn[1] = next[1] - prev[1]; encounterIn[2] = next[2] - prev[2];
    const inv = 1 / max(hypot(encounterIn[0], encounterIn[1], encounterIn[2]), 1e-6);
    const ux = encounterIn[0] * inv, uy = encounterIn[1] * inv, uz = encounterIn[2] * inv;
    // closest approach in the ecliptic, on the sunlit side of the planet
    let px = uy, py = -ux;
    const pl = max(hypot(px, py), 1e-6); px /= pl; py /= pl;
    if (px * p.km[0] + py * p.km[1] > 0) { px = -px; py = -py; }
    const along = 18 * 86400 * offset * KM_TO_EARTH_RADII; // ~18 km/s past the planet
    const miss = p.flyby * KM_TO_EARTH_RADII;
    const lx = planet.pos[0] + ux * along + px * miss;
    const ly = planet.pos[1] + uy * along + py * miss;
    const lz = planet.pos[2] + uz * along;
    const distanceAU = hypot(x, y, z) / AU_KM;
    const displayRadius = compressHeliocentricRadius(distanceAU);
    const scale = displayRadius / max(hypot(x, y, z), 1e-6);
    const w = smoothstep(ENCOUNTER_DAYS * 0.25, ENCOUNTER_DAYS, Math.abs(offset));
    body.pos[0] = lx + (x * scale - lx) * w;
    body.pos[1] = ly + (y * scale - ly) * w;
    body.pos[2] = lz + (z * scale - lz) * w;
    body.rAU = distanceAU;
    body.flux = 1.0 / max(distanceAU * distanceAU, 1e-6);
    return true;
  }
  return false;
}

function updateSpacecraft(days) {
  for (let i = 1; i < BODY.length; i++) {
    const body = BODY[i];
    if (!body.probe) continue;

    const probe = body.probe;
    // nothing to show before launch
    body.unlaunched = !!probe.launch && days < (Date.parse(probe.launch) - EPOCH) / MS_PER_DAY;
    const parent = BODY[body.parent];
    if (probe.mode === 'kepler-earth') positionProbeInLowEarthOrbit(body, probe, parent, days);
    else if (probe.mode === 'l2') positionProbeAtLagrangePoint(body, probe, parent);
    else positionProbeOnStateTrack(body, probe, days);
  }
}

const towardParent = new Float64Array(3);

function updateBodyOrientations(simDays) {
  for (let i = 0; i < BODY.length; i++) {
    const body = BODY[i];
    const days = simDays - lightDelay[body.orbit ? body.parent : i];
    if (body.orbit) {
      const parent = BODY[body.parent];
      if (body.id === 'moon') {
        // The Moon rotates uniformly with its MEAN longitude while it orbits at
        // a variable rate: that difference is the visible libration. Longitude 0
        // faces the mean Earth, so the near side is the one we really see.
        const mean = (218.3164477 + 481267.88123421 * days / JULIAN_CENTURY_DAYS) * DEG;
        towardParent[0] = -cos(mean); towardParent[1] = -sin(mean); towardParent[2] = 0;
        // Cassini's laws: the spin axis is tilted 1.543 deg from the ecliptic
        // pole, on the far side from the orbit pole, and follows the node's
        // 18.6-year regression. Together with the 5.1 deg orbital tilt this
        // is the libration in latitude (+-6.7 deg): we see over both poles.
        const node = (125.0445479 - 1934.1362891 * days / JULIAN_CENTURY_DAYS) * DEG;
        const tilt = 1.543 * DEG;
        lunarPole[0] = -sin(tilt) * sin(node);
        lunarPole[1] = sin(tilt) * cos(node);
        lunarPole[2] = cos(tilt);
        body.pole = lunarPole;
        lockedRotationMatrix(lunarPole, towardParent, body.mat);
      } else {
        towardParent[0] = parent.pos[0] - body.pos[0];
        towardParent[1] = parent.pos[1] - body.pos[1];
        towardParent[2] = parent.pos[2] - body.pos[2];
        lockedRotationMatrix(body.pole, towardParent, body.mat);
      }
      body.phase = body.locked;
      continue;
    }
    let spin;
    // Earth's spin uses the sidereal-angle formula so the prime meridian is
    // Greenwich. Moons use the tidal-lock angle computed above; everything
    // else is a simple sidereal period around its IAU pole.
    if (body.kind === 3) {
      // Precession: the IAU pole of date drifts ~0.6 deg per century, so in
      // 1800 Polaris sat almost 2 deg from the celestial pole.
      const centuries = days / JULIAN_CENTURY_DAYS;
      body.pole = iauPoleToEcliptic(-0.641 * centuries, 90 - 0.557 * centuries, earthPole);
      spin = earthRotationAngle(days);
    }
    else if (body.w0 != null && body.wdot != null) {
      // IAU WGCCRE prime meridian: W = W0 + Wdot * d (degrees).
      spin = (body.w0 + body.wdot * days) * DEG + body.meridian;
    } else spin = TAU * days / body.spin + 2.1;
    body.phase = spin;
    bodyRotationMatrix(body.pole, spin, body.mat);
  }
}

const lunarPole = [0, 0, 1];
const earthPole = [0, 0, 1];

// ---------------------------------------------------------------------------
// Light-time. We see a world where it was when its light left it: Jupiter
// from Earth lags ~40 minutes (24 deg of its rotation, and the Romer delay of
// its moons' eclipses). Each planet's system (its moons and its spin too) is
// evaluated at t - d/c, with d the true distance from the camera.
// ---------------------------------------------------------------------------
const lightDelay = new Float64Array(128); // MAX_BODIES
const observerAU = new Float64Array(3);
const LIGHT_DAYS_PER_AU = 499.004784 / 86400;
let lightTimeOn = !(typeof location !== 'undefined' && new URLSearchParams(location.search).has('nolighttime'));
const lightObserver = { x: NaN, y: NaN, z: NaN };
// BODY is built at boot, after this file is evaluated: resolve lazily.
let EARTH_INDEX = 0, JUPITER_INDEX = 0, SATURN_INDEX = 0;
function resolveSystemIndices() {
  if (EARTH_INDEX) return;
  EARTH_INDEX = BODY.findIndex((b) => b.id === 'earth');
  JUPITER_INDEX = BODY.findIndex((b) => b.id === 'jupiter');
  SATURN_INDEX = BODY.findIndex((b) => b.id === 'saturn');
}

/**
 * Light-travel delay (days) from the camera to every heliocentric body. The
 * camera's true position in AU comes from inverting the display compression,
 * except inside a world's system, where the display is true to scale: there
 * it is that world's AU position plus the real offset from it.
 */
function updateLightDelays(cam) {
  observerPositionAU(cam, observerAU);
  for (let i = 1; i < BODY.length; i++) {
    const body = BODY[i];
    lightDelay[i] = body.el && body.au
      ? hypot(body.au[0] - observerAU[0], body.au[1] - observerAU[1], body.au[2] - observerAU[2]) * LIGHT_DAYS_PER_AU
      : 0;
  }
  lightObserver.x = cam.x; lightObserver.y = cam.y; lightObserver.z = cam.z;
}

/** The camera's true heliocentric position in AU. */
function observerPositionAU(cam, out) {
  const r = hypot(cam.x, cam.y, cam.z);
  const rAU = trueScale ? r / AU_IN_EARTH_RADII : pow(r / ORBIT_SCALE, 1 / ORBIT_EXPONENT);
  const k = r > 1e-9 ? rAU / r : 0;
  out[0] = cam.x * k; out[1] = cam.y * k; out[2] = cam.z * k;
  let anchor = -1, anchorWeight = 0;
  for (let i = 1; i < BODY.length; i++) {
    const body = BODY[i];
    if (!body.el || !body.au) continue;
    const system = max(body.R * 80, 100);
    const near = hypot(cam.x - body.pos[0], cam.y - body.pos[1], cam.z - body.pos[2]);
    const w = 1 - smoothstep(0.5 * system, 2 * system, near);
    if (w > anchorWeight) { anchorWeight = w; anchor = i; }
  }
  if (anchor > 0) {
    const body = BODY[anchor];
    for (let a = 0; a < 3; a++) {
      const local = body.au[a] + ((a === 0 ? cam.x : a === 1 ? cam.y : cam.z) - body.pos[a]) / AU_IN_EARTH_RADII;
      out[a] += (local - out[a]) * anchorWeight;
    }
  }
  return out;
}

/** True when the camera moved enough to change what light-time shows. */
function lightObserverMoved(cam) {
  if (!lightTimeOn) return false;
  const d = hypot(cam.x - lightObserver.x, cam.y - lightObserver.y, cam.z - lightObserver.z);
  return !(d < 0.02 * hypot(cam.x, cam.y, cam.z) + 0.5);
}

/**
 * The positions without light time, from which the delays are measured. They
 * depend on the day alone, so a camera that moves while the clock stands
 * still (paused, or a frame without a new day) reuses them.
 */
const undelayedAU = new Float64Array(128 * 3); // MAX_BODIES
const undelayedPos = new Float64Array(128 * 3);
let undelayedDay = NaN;
let undelayedTrueScale = false;
function placeUndelayedBodies(days) {
  if (days === undelayedDay && trueScale === undelayedTrueScale) {
    for (let i = 1; i < BODY.length; i++) {
      const body = BODY[i];
      if (!body.el || !body.au) continue;
      for (let a = 0; a < 3; a++) {
        body.au[a] = undelayedAU[i * 3 + a];
        body.pos[a] = undelayedPos[i * 3 + a];
      }
    }
    return;
  }
  updateHeliocentricBodies(days, true);
  for (let i = 1; i < BODY.length; i++) {
    const body = BODY[i];
    if (!body.el) continue;
    for (let a = 0; a < 3; a++) {
      undelayedAU[i * 3 + a] = body.au[a];
      undelayedPos[i * 3 + a] = body.pos[a];
    }
  }
  undelayedDay = days;
  undelayedTrueScale = trueScale;
}

/**
 * Advance the whole system to a simulation day (days since J2000). With an
 * observer, each system is shown light-time corrected for that position.
 */
function updateWorld(days, observer = null) {
  simDaysNow = days;
  resolveSystemIndices();
  updateSunRadius();
  lightDelay.fill(0);
  if (observer && lightTimeOn) {
    placeUndelayedBodies(days);
    updateLightDelays(observer);
  }
  updateHeliocentricBodies(days);

  const charon = updateMoonBodies(days);
  if (charon) applyPlutoCharonBarycenter(charon);

  updateSpacecraft(days);
  updateBodyOrientations(days);
}

