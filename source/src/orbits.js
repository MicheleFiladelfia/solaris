// ============================================================================
// orbits.js — polyline geometry for orbit rendering.
// Heliocentric orbits are sampled once (they only change with the 1:1 scale
// toggle and every ten years). Local moon orbits belong to the focused planet
// and are rebuilt monthly, because their nodes precess. In between, anchorPath()
// keeps every line running through the centre of its body.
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

/** Inverse of orbitPoint: the true anomaly of a point given in AU. */
function orbitTrueAnomaly(context, x, y, z) {
  const xn = x * context.cosNode + y * context.sinNode;
  const yn = (y * context.cosNode - x * context.sinNode) * context.cosInclination + z * context.sinInclination;
  return atan2(yn, xn) - context.argumentOfPerihelion;
}

// Per path: how its samples are spaced (null for VSOP paths, sampled in time).
const orbitPathSpacing = [];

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

/** Length of the packed heliocentric paths, in floats. */
const HELIOCENTRIC_PATH_FLOATS = (PLANETS.length + DWARFS.length + ASTEROIDS.length) * ORBIT_N * 4;

/**
 * Sample every heliocentric orbit into a packed Float32Array of vec4f
 * (x, y, z, 1). ORBIT_N points per body; the last point closes the loop.
 */
function buildHeliocentricOrbitPaths(epochDays = 0, fast = false) {
  const bodies = [...PLANETS, ...DWARFS, ...ASTEROIDS];
  const packed = new Float32Array(HELIOCENTRIC_PATH_FLOATS);
  const centuries = epochDays / JULIAN_CENTURY_DAYS;

  bodies.forEach((planet, orbitIndex) => {
    const context = orbitSampleContext(planet.el, centuries);
    const base = orbitIndex * ORBIT_N * 4;
    // `fast` (very high time rates) skips the VSOP sampling: the osculating
    // ellipse is visually identical and ~50x cheaper to rebuild every second.
    const usesVsop = !fast && !!VSOP87_DATA[planet.id];
    const periodDays = 365.25 * pow(planet.el[0], 1.5);
    const unbound = planet.el[1] >= 1;
    // An interstellar path is open: sample the true anomaly out to 60 AU, or
    // past the body until the next rebuild (3I/ATLAS covers 12 AU a year;
    // main.js rebuilds every ten years, twenty at very high time rates).
    const reach = unbound ? 60 + 0.035 * (Math.abs(epochDays - planet.el[3]) + (fast ? 7300 : 3650)) : 0;
    const nuMax = unbound ? Math.acos(clamp((planet.el[0] * (1 + planet.el[1]) / reach - 1) / planet.el[1], -1, 1)) : 0;
    orbitPathSpacing[orbitIndex] = usesVsop ? null : { context, nuMax };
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

/** Path fraction of a heliocentric body on its Keplerian path (-1: search it). */
function keplerPathFraction(orbitIndex, au) {
  const spacing = orbitPathSpacing[orbitIndex];
  if (!spacing || !au) return -1;
  const nu = orbitTrueAnomaly(spacing.context, au[0], au[1], au[2]);
  const turn = nu / TAU - Math.floor(nu / TAU);
  if (!spacing.nuMax) return turn;
  const signed = (turn > 0.5 ? turn - 1 : turn) * TAU;
  return clamp((signed / spacing.nuMax + 1) / 2, 0, 1);
}

/**
 * Pin a path to its body. The line is an approximation (sampled at an earlier
 * epoch, straight between two samples, rounded to float32), and in 1:1 scale it
 * missed the planet by up to a hundred radii. Finds the point of the polyline
 * nearest to `position` and writes [t, dx, dy, dz]: the exact path fraction
 * and the offset from that point to the body. W_ORBIT adds the offset around t.
 * `hint` is a known path fraction, or -1 to search the nearest vertex.
 */
function anchorPath(path, base, segments, position, hint, out) {
  const vertex = Math.floor((hint >= 0 ? hint : pathFraction(path, base, segments, position)) * segments);
  let bestDistance = Infinity;
  for (let i = vertex - 1; i <= vertex + 1; i++) {
    const k = ((i % segments) + segments) % segments;
    const o = base + k * 4;
    const ax = path[o], ay = path[o + 1], az = path[o + 2];
    const bx = path[o + 4] - ax, by = path[o + 5] - ay, bz = path[o + 6] - az;
    const wx = position[0] - ax, wy = position[1] - ay, wz = position[2] - az;
    const f = clamp((wx * bx + wy * by + wz * bz) / max(bx * bx + by * by + bz * bz, 1e-30), 0, 1);
    const dx = wx - bx * f, dy = wy - by * f, dz = wz - bz * f;
    const d = dx * dx + dy * dy + dz * dz;
    if (d >= bestDistance) continue;
    bestDistance = d;
    out[0] = (k + f) / segments;
    out[1] = dx; out[2] = dy; out[3] = dz;
  }
  return out;
}

// Coarse samples for the moons whose position comes from a periodic theory.
const THEORY_SEG = 32;
const theoryScratch = new Float64Array((THEORY_SEG + 1) * 4);

/**
 * One closed revolution of a theory-driven moon, centred on `days`, resampled
 * to MOON_N points with a periodic Catmull-Rom spline (the theories cost up to
 * 45 us per call). `position(day, target, offset)` writes the offset in km.
 */
function sampleTheoryOrbit(position, days, period, out, start) {
  const n = THEORY_SEG;
  for (let i = 0; i <= n; i++) position(days + (i / n - 0.5) * period, theoryScratch, i * 4);
  // like the planets: exact today, closed on the far side
  closeSampledLoop(theoryScratch, n, 4);
  for (let sample = 0; sample < MOON_N; sample++) {
    const u = (sample % MOON_SEG) / MOON_SEG * n;
    const i = Math.floor(u), f = u - i;
    const o = start + sample * 4;
    for (let k = 0; k < 3; k++) {
      const p0 = theoryScratch[((i + n - 1) % n) * 4 + k], p1 = theoryScratch[i * 4 + k];
      const p2 = theoryScratch[((i + 1) % n) * 4 + k], p3 = theoryScratch[((i + 2) % n) * 4 + k];
      out[o + k] = KM_TO_EARTH_RADII * (p1 + 0.5 * f * (p2 - p0
        + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0))));
    }
    out[o + 3] = 1;
  }
}

/** The theory that moves this moon in updateMoonBodies, or null for an ellipse. */
function moonTheory(id) {
  if (id === 'moon') {
    return (day, target, offset) => {
      const lunar = lunarGeocentricPosition(day);
      target[offset] = lunar.x; target[offset + 1] = lunar.y; target[offset + 2] = lunar.z;
    };
  }
  const galilean = GALILEAN_IDS.indexOf(id);
  const index = galilean >= 0 ? galilean : SATURN_MOON_IDS.indexOf(id);
  if (index < 0) return null;
  const offsets = galilean >= 0 ? galileanParentOffsets : saturnianParentOffsets;
  return (day, target, offset) => {
    const all = offsets(day);
    for (let k = 0; k < 3; k++) target[offset + k] = all[index * 3 + k];
  };
}

/**
 * Fill `out` with up to eight local moon orbits around `parentIndex` at `days`.
 * Points are relative to the planet: as absolute float32 positions they were
 * rounded to ~400 km at Pluto in 1:1 scale, and the lines came out jagged.
 * Each line follows the same model that moves its moon. Returns the number of
 * moon orbits written.
 */
function buildMoonOrbitPaths(parentIndex, out, days = simDaysNow) {
  const parent = BODY[parentIndex];
  if (!parent || parentIndex <= 0) return 0;

  let moonCount = 0;
  for (let i = 1; i < BODY.length && moonCount < 8; i++) {
    const body = BODY[i];
    if (body.parent !== parentIndex || !body.orbit) continue;

    const orbit = body.orbit;
    const start = moonCount * MOON_N * 4;
    moonCount++;
    const theory = moonTheory(body.id);
    if (theory) {
      // the Moon's catalogue period is the anomalistic month; the path closes
      // after a sidereal one
      sampleTheoryOrbit(theory, days, body.id === 'moon' ? 27.321661 : Math.abs(orbit.P), out, start);
      continue;
    }

    const node = orbit.node + (orbit.nodeRate || 0) * days;
    const argumentOfPerihelion = (orbit.w || 0) + (orbit.wRate || 0) * days;
    const plane = orbitRotationMatrix(orbit.ref || parent.pole, orbit.inc, node, identityMatrix3());
    for (let sample = 0; sample < MOON_N; sample++) {
      // As with the heliocentric paths, the last point repeats the first.
      const trueAnomaly = (sample === MOON_SEG ? 0 : sample / MOON_SEG) * TAU;
      const radius = orbit.a * (1 - orbit.e * orbit.e) / (1 + orbit.e * cos(trueAnomaly));
      const x = radius * cos(trueAnomaly + argumentOfPerihelion);
      const y = radius * sin(trueAnomaly + argumentOfPerihelion);
      const offset = start + sample * 4;

      out[offset] = plane[0] * x + plane[1] * y;
      out[offset + 1] = plane[3] * x + plane[4] * y;
      out[offset + 2] = plane[6] * x + plane[7] * y;
      out[offset + 3] = 1;
    }
  }

  return moonCount;
}
