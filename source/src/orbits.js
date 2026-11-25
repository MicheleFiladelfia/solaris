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
function orbitSampleContext(elements) {
  const a = elements[0];
  const e = elements[1];
  const inclination = elements[2] * DEG;
  const longitudeOfPerihelion = elements[4] * DEG;
  const ascendingNode = elements[5] * DEG;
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

/**
 * Sample every heliocentric orbit into a packed Float32Array of vec4f
 * (x, y, z, 1). ORBIT_N points per body; the last point closes the loop.
 */
function buildHeliocentricOrbitPaths() {
  const bodies = [...PLANETS, ...DWARFS, ...ASTEROIDS];
  const packed = new Float32Array(bodies.length * ORBIT_N * 4);

  bodies.forEach((planet, orbitIndex) => {
    const context = orbitSampleContext(planet.el);
    const base = orbitIndex * ORBIT_N * 4;

    for (let sample = 0; sample < ORBIT_N; sample++) {
      const offset = base + sample * 4;

      // The final sample repeats the first one: an explicit closing segment.
      if (sample === ORBIT_SEG) {
        packed[offset] = packed[base];
        packed[offset + 1] = packed[base + 1];
        packed[offset + 2] = packed[base + 2];
        packed[offset + 3] = 1;
        continue;
      }

      const [x, y, z] = orbitPoint(context, sample / ORBIT_SEG * TAU);
      const length = hypot(x, y, z) || 1;
      const displayScale = compressHeliocentricRadius(length) / length;

      packed[offset] = x * displayScale;
      packed[offset + 1] = y * displayScale;
      packed[offset + 2] = z * displayScale;
      packed[offset + 3] = 1;
    }
  });

  return packed;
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

    moonCount++;
  }

  return moonCount;
}
