// ============================================================================
// bodies.js — the world catalogue.
// Builds BODY/HELIOS from the declarative data. Per-day motion lives in
// ephemeris.js; camera framing lives in body-pose.js.
// ============================================================================

const BODY = [];
const HELIOS = [];

// ---------------------------------------------------------------------------
// Construction
// ---------------------------------------------------------------------------

function createSunBody() {
  return {
    id: 'sun', name: 'Sun', kind: 0, parent: -1, group: 'star',
    R: SUN_RADIUS_DISPLAY, pol: SUN_RADIUS_DISPLAY, pole: iauPoleToEcliptic(286.13, 63.87), spin: 25.38, seed: 0.5, flux: 14, rAU: 0,
    atmo: null, ring: null, meta: ['G2V Star', '1.99×10³⁰ kg', '274 m/s²', '5500 °C', '25.4 d', '—'],
  };
}

/** Resolve the triaxial axes in world units; fall back to mean radius + flat. */
function bodyAxesFor(record, meanRadiusKm) {
  if (record.axes) {
    const axes = record.axes.map((axis) => axis * KM_TO_EARTH_RADII);
    return { axes, R: max(axes[0], axes[1], axes[2]), pol: axes[2] };
  }
  const radius = meanRadiusKm * KM_TO_EARTH_RADII;
  return { axes: null, R: radius, pol: radius * (1 - (record.flat || 0)) };
}

function appendHeliocentricBody(planet, group, idToIndex) {
  const index = BODY.length;
  idToIndex[planet.id] = index;
  const shape = bodyAxesFor(planet, planet.r);

  const body = {
    id: planet.id, name: planet.name, kind: planet.kind, parent: 0,
    // Pluto is listed with the planets for element convenience, but the UI
    // and the minimap group it with the dwarf planets.
    group: planet.id === 'pluto' ? 'dwarf' : group,
    orbitIdx: HELIOS.length,
    R: shape.R,
    pol: shape.pol,
    axes: shape.axes,
    shape: planet.shape || 0,
    pole: iauPoleToEcliptic(planet.pole[0], planet.pole[1]),
    spin: planet.spin,
    w0: planet.w0 != null ? planet.w0 : null,
    meridian: iauMeridianOffset(iauPoleToEcliptic(planet.pole[0], planet.pole[1]), planet.pole[0]),
    wdot: planet.wdot != null ? planet.wdot : null,
    seed: planet.seed, flux: 0, rAU: planet.el[0],
    el: planet.el, comet: !!planet.comet, cometScale: planet.cometScale || 1, perihelia: planet.perihelia || null,
    atmo: ATMO[planet.kind] || null,
    ring: planet.ring || null,
    phase: 0, meta: planet.meta,
  };

  BODY.push(body);
  HELIOS.push(body);
}

function appendMoonBody(moon, idToIndex) {
  const parentIndex = idToIndex[moon.parent];
  const parent = BODY[parentIndex];

  // All tracked moons are tidally locked, so their rotation axis is the
  // normal of their orbital plane. The Moon's elements are given in the
  // ecliptic frame; everything else is relative to the parent's equator.
  const referencePole = moon.frame === 'ecl' ? [0, 0, 1] : parent.pole;
  const orientation = orbitRotationMatrix(referencePole, moon.inc * DEG, moon.node * DEG, identityMatrix3());
  const orbitalRadius = moon.r * KM_TO_EARTH_RADII;
  const shape = moon.axes
    ? bodyAxesFor(moon, moon.r)
    : { axes: null, R: orbitalRadius, pol: orbitalRadius * (moon.kind === 28 ? 0.82 : 1) };

  BODY.push({
    id: moon.id, name: moon.name, kind: moon.kind, parent: parentIndex, group: 'moon',
    R: shape.R,
    pol: shape.pol,
    axes: shape.axes,
    shape: moon.shape || 0,
    pole: [orientation[2], orientation[5], orientation[8]],
    spin: moon.P, seed: moon.seed, flux: 0, rAU: parent.rAU,
    orbit: {
      a: moon.a * KM_TO_EARTH_RADII, P: moon.P, e: moon.e || 0,
      inc: moon.inc * DEG, node: moon.node * DEG, w: (moon.w || 0) * DEG,
      phase: moon.phase, ref: referencePole,
      nodeRate: (moon.nodeRate || 0) * DEG, wRate: (moon.wRate || 0) * DEG,
    },
    atmo: ATMO[moon.kind] || null, ring: null, phase: 0,
    meta: ['Moon', '—', '—', '—', `${abs(moon.P).toFixed(2)} d`, `${abs(moon.P).toFixed(2)} d`],
  });
}

function appendProbeBody(probe, idToIndex) {
  BODY.push({
    id: probe.id, name: probe.name, kind: 30, parent: idToIndex[probe.parent], group: 'probe',
    probe, R: 0.012, pol: 0.012, pole: [0, 0, 1], spin: 1, seed: 1, flux: 1, rAU: 1,
    atmo: null, ring: null, phase: 0, meta: probe.meta,
  });
}

/** Give every body its mutable simulation arrays and its display tint. */
function initializeBodyState() {
  for (const body of BODY) {
    body.pos = new Float64Array(3);
    body.mat = new Float64Array(9);
    body.tint = body.probe ? [0.38, 0.90, 1.0]
      : body.atmo ? body.atmo.slice(2, 5)
      : body.kind === 31 ? [0.62, 0.56, 0.48]
      : [0.8, 0.8, 0.8];
  }
}

/** Rebuild BODY/HELIOS from the catalogue. Called once at boot. */
function buildBodies() {
  BODY.length = 0;
  HELIOS.length = 0;
  BODY.push(createSunBody());

  const idToIndex = { sun: 0 };
  for (const planet of PLANETS) appendHeliocentricBody(planet, 'planet', idToIndex);
  for (const dwarf of DWARFS) appendHeliocentricBody(dwarf, 'dwarf', idToIndex);
  for (const asteroid of ASTEROIDS) appendHeliocentricBody(asteroid, 'asteroid', idToIndex);
  for (const moon of MOONS) appendMoonBody(moon, idToIndex);
  for (const probe of PROBES) appendProbeBody(probe, idToIndex);

  initializeBodyState();
}

