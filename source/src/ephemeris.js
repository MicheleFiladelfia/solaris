// ============================================================================
// ephemeris.js — per-day integration.
// Advances positions, rotations, moon phase, probe tracks, and derived
// quantities from the catalogue built in bodies.js. Nothing GPU or DOM.
// ============================================================================

const moonMatrix = identityMatrix3();
const tmpPosition = new Float64Array(3);
let simDaysNow = 0; // last simulated day, used by the moon-orbit path builder

// ---------------------------------------------------------------------------
// Per-day integration
// ---------------------------------------------------------------------------

function updateSunRadius() {
  BODY[0].R = BODY[0].pol = trueScale ? SUN_RADIUS_TRUE : SUN_RADIUS_DISPLAY;
}

/** Heliocentric planets, dwarf planets, asteroids, and Halley. */
function updateHeliocentricBodies(days, centuriesSinceJ2000) {
  for (let i = 1; i < BODY.length; i++) {
    const body = BODY[i];
    if (!body.el) continue;

    const vsop = vsop87Position(body.id, days, tmpPosition);
    const distanceAU = vsop
      ? vsop.radius
      : heliocentricPosition(body.el, centuriesSinceJ2000, tmpPosition);
    const displayRadius = compressHeliocentricRadius(distanceAU);
    const eclipticRadius = hypot(tmpPosition[0], tmpPosition[1], tmpPosition[2]) || 1;

    body.pos[0] = tmpPosition[0] / eclipticRadius * displayRadius;
    body.pos[1] = tmpPosition[1] / eclipticRadius * displayRadius;
    body.pos[2] = tmpPosition[2] / eclipticRadius * displayRadius;
    body.rAU = distanceAU;
    // Physical inverse-square solar irradiance, normalised to 1 at 1 AU.
    // Exposure adaptation below turns this into a usable image while keeping
    // the relative brightness of bodies at different heliocentric distances
    // honest (the old 1/r^0.8 expression compressed the outer system).
    body.flux = 1.0 / max(distanceAU * distanceAU, 1e-6);
  }
}

/**
 * Advance every moon around its parent.
 * Returns Charon when present, so the Pluto–Charon barycenter can be fixed up
 * after both bodies have moved.
 */
function updateMoonBodies(days) {
  let charon = null;
  const lunar = lunarGeocentricPosition(days);
  const galileanOffsets = galileanParentOffsets(days);
  const saturnianOffsets = saturnianParentOffsets(days);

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

    const orbit = body.orbit;
    const meanAnomaly = orbit.phase + TAU * days / orbit.P;
    const [, trueAnomaly] = orbit.e > 1e-4
      ? solveKepler(meanAnomaly, orbit.e)
      : [meanAnomaly, meanAnomaly];

    const radius = orbit.a * (1 - orbit.e * orbit.e) / (1 + orbit.e * cos(trueAnomaly));

    // Secular precession: the Moon's node regresses (18.6 y) and its perigee
    // advances (8.85 y) in inertial space. Without this no eclipse lines up.
    const node = orbit.node + (orbit.nodeRate || 0) * days;
    const argumentOfPerihelion = (orbit.w || 0) + (orbit.wRate || 0) * days;
    const plane = orbitRotationMatrix(orbit.ref || parent.pole, orbit.inc, node, moonMatrix);
    const argumentOfLatitude = trueAnomaly + argumentOfPerihelion;

    const x = radius * cos(argumentOfLatitude);
    const y = radius * sin(argumentOfLatitude);
    body.pos[0] = parent.pos[0] + plane[0] * x + plane[1] * y;
    body.pos[1] = parent.pos[1] + plane[3] * x + plane[4] * y;
    body.pos[2] = parent.pos[2] + plane[6] * x + plane[7] * y;
    body.flux = parent.flux;
    body.rAU = parent.rAU;

    // Tidally locked worlds keep one face toward the parent. Using the true
    // argument of latitude (not the mean anomaly) also yields real optical
    // libration, worth about 6° for the Moon.
    body.locked = argumentOfLatitude;

    if (body.id === 'enceladus') body.plume = 0.55 + 0.45 * cos(trueAnomaly);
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

function positionProbeInLowEarthOrbit(body, probe, parent, days) {
  const theta = probe.phase + TAU * days / probe.P;
  const plane = orbitRotationMatrix(parent.pole, probe.inc * DEG, probe.node * DEG, moonMatrix);
  const radius = probe.a * KM_TO_EARTH_RADII;
  const x = radius * cos(theta);
  const y = radius * sin(theta);
  body.pos[0] = parent.pos[0] + plane[0] * x + plane[1] * y;
  body.pos[1] = parent.pos[1] + plane[3] * x + plane[4] * y;
  body.pos[2] = parent.pos[2] + plane[6] * x + plane[7] * y;
  body.rAU = parent.rAU;
  body.flux = parent.flux;
}

function positionProbeAtLagrangePoint(body, probe, parent) {
  const parentDistance = hypot(parent.pos[0], parent.pos[1], parent.pos[2]) || 1;
  const offset = probe.a * KM_TO_EARTH_RADII;
  body.pos[0] = parent.pos[0] + parent.pos[0] / parentDistance * offset;
  body.pos[1] = parent.pos[1] + parent.pos[1] / parentDistance * offset;
  body.pos[2] = parent.pos[2] + parent.pos[2] / parentDistance * offset;
  body.rAU = parent.rAU + 0.01;
  body.flux = parent.flux;
}

function positionProbeOnDeepSpaceTrack(body, probe, days) {
  const distanceAU = max(1, probe.r0 + probe.v * (days / DAYS_PER_YEAR));
  const direction = iauPoleToEcliptic(probe.ra, probe.dec);
  const displayRadius = compressHeliocentricRadius(distanceAU);
  body.pos[0] = direction[0] * displayRadius;
  body.pos[1] = direction[1] * displayRadius;
  body.pos[2] = direction[2] * displayRadius;
  body.rAU = distanceAU;
  body.flux = 1.0 / max(distanceAU * distanceAU, 1e-6);
}

function updateSpacecraft(days) {
  for (let i = 1; i < BODY.length; i++) {
    const body = BODY[i];
    if (!body.probe) continue;

    const probe = body.probe;
    const parent = BODY[body.parent];
    if (probe.mode === 'leo') positionProbeInLowEarthOrbit(body, probe, parent, days);
    else if (probe.mode === 'l2') positionProbeAtLagrangePoint(body, probe, parent);
    else positionProbeOnDeepSpaceTrack(body, probe, days);
  }
}

function updateBodyOrientations(days) {
  for (const body of BODY) {
    let spin;
    // Earth's spin uses the sidereal-angle formula so the prime meridian is
    // Greenwich. Moons use the tidal-lock angle computed above; everything
    // else is a simple sidereal period around its IAU pole.
    if (body.kind === 3) spin = earthRotationAngle(days);
    else if (body.orbit) spin = body.locked;
    else if (body.w0 != null && body.wdot != null) {
      // IAU WGCCRE prime meridian: W = W0 + Wdot * d (degrees).
      spin = (body.w0 + body.wdot * days) * DEG;
    } else spin = TAU * days / body.spin + 2.1;
    body.phase = spin;
    bodyRotationMatrix(body.pole, spin, body.mat);
  }
}

/** Advance the whole system to a simulation day (days since J2000). */
function updateWorld(days) {
  simDaysNow = days;
  updateSunRadius();
  updateHeliocentricBodies(days, days / JULIAN_CENTURY_DAYS);

  const charon = updateMoonBodies(days);
  if (charon) applyPlutoCharonBarycenter(charon);

  updateSpacecraft(days);
  updateBodyOrientations(days);
}

