// ============================================================================
// ephemeris.js — per-day integration.
// Advances positions, rotations, moon phase, probe tracks, and derived
// quantities from the catalogue built in bodies.js. Nothing GPU or DOM.
// ============================================================================

const moonMatrix = identityMatrix3();
const moonOffset = new Float64Array(5);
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

    const offset = moonOrbitOffset(body.orbit, parent.pole, days, moonMatrix, moonOffset);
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
  const direction = [
    parent.pos[0] / parentDistance,
    parent.pos[1] / parentDistance,
    parent.pos[2] / parentDistance,
  ];
  // Rebuild in a local frame whose first axis is the anti-sun direction.
  const zx = direction[2];
  const zh = [-direction[0] * zx, -direction[1] * zx, 1 - direction[2] * zx];
  const zn = hypot(zh[0], zh[1], zh[2]) || 1;
  zh[0] /= zn; zh[1] /= zn; zh[2] /= zn;
  const y = [
    zh[1] * direction[2] - zh[2] * direction[1],
    zh[2] * direction[0] - zh[0] * direction[2],
    zh[0] * direction[1] - zh[1] * direction[0],
  ];
  const off = probe.l2Offset;
  const along = probe.l2Distance + off[0];
  const kmToR = KM_TO_EARTH_RADII;
  body.pos[0] = parent.pos[0] + (direction[0] * along + y[0] * off[1] + zh[0] * off[2]) * kmToR;
  body.pos[1] = parent.pos[1] + (direction[1] * along + y[1] * off[1] + zh[1] * off[2]) * kmToR;
  body.pos[2] = parent.pos[2] + (direction[2] * along + y[2] * off[1] + zh[2] * off[2]) * kmToR;
  body.rAU = parent.rAU + probe.l2Distance / AU_KM;
  body.flux = 1.0 / max(body.rAU * body.rAU, 1e-6);
}

/**
 * Interstellar probes: linear propagation of the JPL heliocentric state.
 * Solar deceleration over 24 years is ~0.3–0.4 AU, below the display scale.
 */
function positionProbeOnStateTrack(body, probe, days) {
  const dt = (days - probe.epoch) * 86400;
  const x = probe.state[0] + probe.state[3] * dt;
  const y = probe.state[1] + probe.state[4] * dt;
  const z = probe.state[2] + probe.state[5] * dt;
  const distanceAU = hypot(x, y, z) / AU_KM;
  const displayRadius = compressHeliocentricRadius(distanceAU);
  const inv = displayRadius / max(hypot(x, y, z), 1e-6);
  body.pos[0] = x * inv;
  body.pos[1] = y * inv;
  body.pos[2] = z * inv;
  body.rAU = distanceAU;
  body.flux = 1.0 / max(distanceAU * distanceAU, 1e-6);
}

function updateSpacecraft(days) {
  for (let i = 1; i < BODY.length; i++) {
    const body = BODY[i];
    if (!body.probe) continue;

    const probe = body.probe;
    const parent = BODY[body.parent];
    if (probe.mode === 'kepler-earth') positionProbeInLowEarthOrbit(body, probe, parent, days);
    else if (probe.mode === 'l2') positionProbeAtLagrangePoint(body, probe, parent);
    else positionProbeOnStateTrack(body, probe, days);
  }
}

const towardParent = new Float64Array(3);
const ECLIPTIC_NORTH = [0, 0, 1];

function updateBodyOrientations(days) {
  for (const body of BODY) {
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
      body.pole = iauPoleToEcliptic(-0.641 * centuries, 90 - 0.557 * centuries);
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

