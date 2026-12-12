// ============================================================================
// orbits.js — polyline geometry for orbit rendering.
// Heliocentric orbits are sampled once (they only change with the 1:1 scale
// toggle). Local moon orbits are rebuilt each frame around the focused planet,
// because their precessing nodes move visibly over months.
// ============================================================================

/**
 * Precompute the in-plane constants of an osculating heliocentric ellipse.
 * Keeping this out of the sampling loop avoids 4097 redundant trig calls.
 */
function orbitSampleContext(elements, centuries = 0) {
  // Sample the osculating ellipse at the current epoch, not at J2000: JPL's
  // secular rates otherwise leave the line visibly offset from the planet
  // after a jump to 1800 or 2100.
  const e = elements[1] + (elements[7] || 0) * centuries;
  // unbound orbits store q: a(1 - e²) must equal the semi-latus rectum q(1 + e)
  const a = e >= 1 ? elements[0] / (1 - e) : elements[0] + (elements[6] || 0) * centuries;
  const inclination = (elements[2] + (elements[8] || 0) * centuries) * DEG;
  const longitudeOfPerihelion = (elements[4] + (elements[10] || 0) * centuries) * DEG;
  const ascendingNode = (elements[5] + (elements[11] || 0) * centuries) * DEG;
  return {
    a, e,
    argumentOfPerihelion: longitudeOfPerihelion - ascendingNode,
    cosNode: cos(ascendingNode), sinNode: sin(ascendingNode),
    cosInclination: cos(inclination), sinInclination: sin(inclination),
  };
}

/** One point on the osculating ellipse, in AU (ecliptic frame). */
function orbitPoint(context, trueAnomaly) {
  const { a, e } = context;
  const radius = a * (1 - e * e) / (1 + e * cos(trueAnomaly));
  const argumentOfLatitude = trueAnomaly + context.argumentOfPerihelion;
  const cu = cos(argumentOfLatitude);
  const su = sin(argumentOfLatitude);

  return [
    radius * (context.cosNode * cu - context.sinNode * su * context.cosInclination),
    radius * (context.sinNode * cu + context.cosNode * su * context.cosInclination),
    radius * (su * context.sinInclination),
  ];
}

const orbitRawScratch = new Float64Array(ORBIT_N * 3);

/**
 * Make a sampled loop close: points[last] - points[0] is the gap; each sample
 * s is shifted by -gap * (s/last - 0.5), so the middle sample stays exact and
 * the two ends land on the same point.
 */
function closeSampledLoop(points, last, stride) {
  for (let k = 0; k < 3; k++) {
    const gap = points[last * stride + k] - points[k];
    for (let i = 0; i <= last; i++) points[i * stride + k] -= gap * (i / last - 0.5);
  }
}

/**
 * Sample every heliocentric orbit into a packed Float32Array of vec4f
 * (x, y, z, 1). ORBIT_N points per body; the last point closes the loop.
 */
function buildHeliocentricOrbitPaths(epochDays = 0, fast = false) {
  const bodies = [...PLANETS, ...DWARFS, ...ASTEROIDS];
  const packed = new Float32Array(bodies.length * ORBIT_N * 4);
  const centuries = epochDays / JULIAN_CENTURY_DAYS;

  bodies.forEach((planet, orbitIndex) => {
    const context = orbitSampleContext(planet.el, centuries);
    const base = orbitIndex * ORBIT_N * 4;
    // `fast` (very high time rates) skips the VSOP sampling: the osculating
    // ellipse is visually identical and ~50x cheaper to rebuild every second.
    const usesVsop = !fast && !!VSOP87_DATA[planet.id];
    const periodDays = 365.25 * pow(planet.el[0], 1.5);
    const unbound = planet.el[1] >= 1;
    // an interstellar path is open: sample the true anomaly out to ~60 AU
    const nuMax = unbound ? Math.acos(clamp((planet.el[0] * (1 + planet.el[1]) / 60 - 1) / planet.el[1], -1, 1)) : 0;
    const samplePoint = new Float64Array(3);
    const raw = orbitRawScratch;

    for (let sample = 0; sample < ORBIT_N; sample++) {
      if (usesVsop) {
        // The VSOP path is sampled over one orbital period centred on the
        // current epoch, so the line follows the real secular motion and the
        // planet sits exactly on it (in the middle of the window).
        vsop87Position(planet.id, epochDays + (sample / ORBIT_SEG - 0.5) * periodDays, samplePoint);
        raw[sample * 3] = samplePoint[0]; raw[sample * 3 + 1] = samplePoint[1]; raw[sample * 3 + 2] = samplePoint[2];
      } else if (unbound) {
        const [x, y, z] = orbitPoint(context, (sample / ORBIT_SEG * 2 - 1) * nuMax);
        raw[sample * 3] = x; raw[sample * 3 + 1] = y; raw[sample * 3 + 2] = z;
      } else {
        const [x, y, z] = orbitPoint(context, (sample === ORBIT_SEG ? 0 : sample / ORBIT_SEG) * TAU);
        raw[sample * 3] = x; raw[sample * 3 + 1] = y; raw[sample * 3 + 2] = z;
      }
    }
    // A real orbit never closes exactly (perturbations, and the Kepler period
    // is not the true one): spread the mismatch along the path, zero at the
    // planet and half at each end, so the ends meet on the far side instead
    // of drawing a doubled line next to the planet.
    if (!unbound) closeSampledLoop(raw, ORBIT_SEG, 3);

    for (let sample = 0; sample < ORBIT_N; sample++) {
      const x = raw[sample * 3], y = raw[sample * 3 + 1], z = raw[sample * 3 + 2];
      const length = hypot(x, y, z) || 1;
      const displayScale = compressHeliocentricRadius(length) / length;
      const offset = base + sample * 4;
      packed[offset] = x * displayScale;
      packed[offset + 1] = y * displayScale;
      packed[offset + 2] = z * displayScale;
      packed[offset + 3] = 1;
    }
  });

  return packed;
}

/**
 * Where a body currently is along its sampled path, as a fraction 0..1 of the
 * path: coarse search over the polyline, then a refinement around the best hit.
 */
function pathFraction(path, base, samples, position) {
  const distanceAt = (i) => {
    const o = base + i * 4;
    const dx = path[o] - position[0], dy = path[o + 1] - position[1], dz = path[o + 2] - position[2];
    return dx * dx + dy * dy + dz * dz;
  };
  const stride = Math.max(1, samples >> 7);
  let best = 0, bestDistance = Infinity;
  for (let i = 0; i < samples; i += stride) {
    const d = distanceAt(i);
    if (d < bestDistance) { bestDistance = d; best = i; }
  }
  for (let i = best - stride; i <= best + stride; i++) {
    const k = ((i % samples) + samples) % samples;
    const d = distanceAt(k);
    if (d < bestDistance) { bestDistance = d; best = k; }
  }
  return best / samples;
}

/**
 * Fill `out` with up to eight local moon orbits around `parentIndex`.
 * Returns the number of moon orbits written.
 */
function buildMoonOrbitPaths(parentIndex, out) {
  const parent = BODY[parentIndex];
  if (!parent || parentIndex <= 0) return 0;

  let moonCount = 0;
  for (let i = 1; i < BODY.length && moonCount < 8; i++) {
    const body = BODY[i];
    if (body.parent !== parentIndex || !body.orbit) continue;

    const orbit = body.orbit;
    const node = orbit.node + (orbit.nodeRate || 0) * simDaysNow;
    const argumentOfPerihelion = (orbit.w || 0) + (orbit.wRate || 0) * simDaysNow;
    const plane = orbitRotationMatrix(orbit.ref || parent.pole, orbit.inc, node, identityMatrix3());

    for (let sample = 0; sample < MOON_N; sample++) {
      // The Moon's path follows the ELP2000 model over one sidereal month;
      // the other moons keep their osculating ellipse.
      if (body.id === 'moon') {
        const lunar = lunarGeocentricPosition(simDaysNow + (sample / MOON_SEG - 0.5) * 27.321661);
        const offset = (moonCount * MOON_N + sample) * 4;
        out[offset] = parent.pos[0] + lunar.x * KM_TO_EARTH_RADII;
        out[offset + 1] = parent.pos[1] + lunar.y * KM_TO_EARTH_RADII;
        out[offset + 2] = parent.pos[2] + lunar.z * KM_TO_EARTH_RADII;
        out[offset + 3] = 1;
        continue;
      }
      // As with the heliocentric paths, the last point repeats the first.
      const trueAnomaly = (sample === MOON_SEG ? 0 : sample / MOON_SEG) * TAU;
      const radius = orbit.a * (1 - orbit.e * orbit.e) / (1 + orbit.e * cos(trueAnomaly));
      const x = radius * cos(trueAnomaly + argumentOfPerihelion);
      const y = radius * sin(trueAnomaly + argumentOfPerihelion);
      const offset = (moonCount * MOON_N + sample) * 4;

      out[offset] = parent.pos[0] + plane[0] * x + plane[1] * y;
      out[offset + 1] = parent.pos[1] + plane[3] * x + plane[4] * y;
      out[offset + 2] = parent.pos[2] + plane[6] * x + plane[7] * y;
      out[offset + 3] = 1;
    }

    if (body.id === 'moon') {
      // like the planets: centred on today and closed on the far side
      const start = moonCount * MOON_N * 4;
      closeSampledLoop(out.subarray(start, start + MOON_N * 4), MOON_SEG, 4);
    }
    moonCount++;
  }

  return moonCount;
}
