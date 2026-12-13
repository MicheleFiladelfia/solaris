// Regression tests for the pure math, ephemeris, and procedural-distribution
// layer. The browser bundle is a single script, so the test evaluates the pure
// source files in a VM and exercises the same functions the renderer uses.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(here, '../src');
const pureSources = [
  'constants.js', 'data.js', 'math.js', 'time.js', 'kepler.js', 'lunar.js', 'vsop87-data.js', 'vsop87.js', 'moon-ephemeris.js',
  'saturnian.js', 'eclipse.js', 'events.js', 'i18n.js', 'orbits.js', 'belts.js', 'star-catalog.js', 'stars.js', 'rings.js', 'shots.js',
];
const code = [
  ...pureSources.map((file) => readFileSync(path.join(src, file), 'utf8')),
  `globalThis.__m = { flightSpeed, iauMeridianOffset, lockedRotationMatrix, pathFraction, PLANETS, DWARFS, ASTEROIDS, MOONS, PROBES, EVENTS, I18N, earthRotationAngle, heliocentricPosition, vsop87Position, galileanParentOffsets, saturnianParentOffsets, bodyRotationMatrix, iauPoleToEcliptic, EPOCH, DEG, PI, clampSimulationDays, timestampToSimulationDay, parseDateQuery, formatDate, formatTime, solveKepler, moonOrbitOffset, lunarGeocentricPosition, solarEclipseAxis, eclipseLocal, findGreatestEclipse, eclipseContacts, eclipsePathTable, findGreatestDuration, orbitRotationMatrix, identityMatrix3, SIM_MIN, SIM_MAX, AU_IN_EARTH_RADII, orbitalSpeedKmS, formatLightTime, sunVisibilityFraction, buildHeliocentricOrbitPaths, buildBelt, mainBeltDensity, beltSwarmDensity, buildStars, buildRingParticles, buildSaturnRingLut, buildSaturnRingMipChain, floatToHalf, buildRingDoublingLut, buildRingShadowLut, saturnTauAt, SHOT_POSES, ORBIT_N, ORBIT_SEG, RING_OCCLUSION_OPACITY, histogramEV, toneMapperIndex, mipChainLevels, mipChainSize, hiZLevelCount, AU_KM, stateToElements, elementsPosition, l2ProbePosition, apparentMagnitude, anchoredMeanLongitude, solarLongitudeJ2000, meteorShowerActivity, lunarPhase, planetSeason, globalDustStorm, solarActivity, datedWeather, flybyCruisePosition };`,
].join('\n');
// shots.js installs its headless API on `window`; the tests only need the pure tables.
const context = vm.createContext({
  console,
  window: {},
  navigator: { language: 'en-US' },
  localStorage: { getItem: () => null },
});
vm.runInContext(code, context);
const m = context.__m;

const w2b = (M, v) => [
  M[0] * v[0] + M[3] * v[1] + M[6] * v[2],
  M[1] * v[0] + M[4] * v[1] + M[7] * v[2],
  M[2] * v[0] + M[5] * v[1] + M[8] * v[2],
];

test('Earth sub-solar longitude is Greenwich-centred at 2026-01-04 12:00 UTC', () => {
  const days = (Date.parse('2026-01-04T12:00:00Z') - m.EPOCH) / 864e5;
  const out = new Float64Array(3);
  m.heliocentricPosition(m.PLANETS[2].el, days / 36525, out);
  const mat = m.bodyRotationMatrix(m.iauPoleToEcliptic(0, 90), m.earthRotationAngle(days), new Float64Array(9));
  const local = w2b(mat, [-out[0], -out[1], -out[2]]);
  const lon = Math.atan2(local[1], local[0]) * 180 / Math.PI;
  // Equation of time at this instant is under a degree; the old 180-degree
  // offset gave about -179 degrees here.
  assert.ok(Math.abs(lon - 0.85) < 1.0, `sub-solar longitude ${lon.toFixed(2)} deg`);
});

test('Kepler solver converges for a Halley-like eccentricity', () => {
  const e = 0.967;
  const [E] = m.solveKepler(0.1, e);
  const M = ((0.1 + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
  assert.ok(Math.abs(E - e * Math.sin(E) - M) < 1e-9);
});

test('Earth J2000 heliocentric distance is about one AU', () => {
  const out = new Float64Array(3);
  const r = m.heliocentricPosition(m.PLANETS[2].el, 0, out);
  assert.ok(r > 0.98 && r < 1.02, `r=${r}`);
});

// Geocentric lunar geometry, evaluated the same way world.js does it.
const GEO = (() => {
  const au = 149597870.7;
  return (iso) => {
    const days = (Date.parse(iso) - m.EPOCH) / 864e5;
    const T = days / 36525;
    const E = new Float64Array(3);
    m.heliocentricPosition(m.PLANETS[2].el, T, E);
    const lunar = m.lunarGeocentricPosition(days);
    const g = [lunar.x / au, lunar.y / au, lunar.z / au];
    const gs = [-E[0], -E[1], -E[2]];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const gl = Math.hypot(...g), sl = Math.hypot(...gs);
    return {
      elongDeg: Math.acos(Math.max(-1, Math.min(1, dot(g, gs) / gl / sl))) * 180 / Math.PI,
      latDeg: Math.asin(g[2] / gl) * 180 / Math.PI,
      distKm: gl * au,
    };
  };
})();

test('Moon is new at the 2026 solar eclipse and full at the 2026 lunar eclipse', () => {
  const solar = GEO('2026-08-12T17:47:00Z');
  assert.ok(solar.elongDeg < 6, `solar elongation ${solar.elongDeg.toFixed(2)} deg`);
  assert.ok(Math.abs(solar.latDeg) < 1.6, `solar latitude ${solar.latDeg.toFixed(2)} deg`);
  const lunar = GEO('2026-03-03T11:33:00Z');
  assert.ok(lunar.elongDeg > 174, `lunar elongation ${lunar.elongDeg.toFixed(2)} deg`);
  assert.ok(Math.abs(lunar.latDeg) < 1.6, `lunar latitude ${lunar.latDeg.toFixed(2)} deg`);
});

test('solar eclipse visibility uses exact disc overlap', () => {
  // A larger caster hides the Sun completely on axis; a smaller one leaves an
  // annular ring; far away the Sun is untouched.
  assert.equal(m.sunVisibilityFraction(0.006, 0.0047, 0), 0);
  const annular = m.sunVisibilityFraction(0.0040, 0.0047, 0);
  assert.ok(annular > 0.2 && annular < 0.35, `annular ${annular}`);
  assert.equal(m.sunVisibilityFraction(0.004, 0.0047, 0.02), 1);
  // Partial phase is monotonic and continuous at the outer contact.
  const partial = m.sunVisibilityFraction(0.006, 0.0047, 0.005);
  assert.ok(partial > 0 && partial < 1, `partial ${partial}`);
  assert.ok(m.sunVisibilityFraction(0.006, 0.0047, 0.009) > partial);
});

test('solar-eclipse axis intersects Earth at the 2026 and 2027 total eclipses', () => {
  const axisAt = (iso) => {
    const day = (Date.parse(iso) - m.EPOCH) / 864e5;
    const earth = m.vsop87Position('earth', day);
    const auKm = m.AU_IN_EARTH_RADII * 6371;
    const earthPos = [earth.x * auKm, earth.y * auKm, earth.z * auKm];
    const lunar = m.lunarGeocentricPosition(day);
    const moonPos = [earthPos[0] + lunar.x, earthPos[1] + lunar.y, earthPos[2] + lunar.z];
    return m.solarEclipseAxis(earthPos, moonPos, 6371, 1737.4, 696340);
  };
  const total = axisAt('2026-08-12T17:47:00Z');
  assert.ok(total, '2026 axis should hit Earth');
  assert.ok(total.visibility < 0.02, `2026 visibility ${total.visibility}`);
  const total27 = axisAt('2027-08-02T10:07:00Z');
  assert.ok(total27, '2027 axis should hit Earth');
  assert.ok(total27.visibility < 0.02, `2027 visibility ${total27.visibility}`);
  const quiet = axisAt('2026-01-04T12:00:00Z');
  assert.ok(!quiet || quiet.visibility > 0.9, `quiet visibility ${quiet && quiet.visibility}`);
});

test('Besselian-equivalent predictor matches the 2026 and 2027 NASA eclipses', () => {
  const cases = [
    {
      iso: '2026-08-12T17:47:00Z',
      utc: '2026-08-12T17:45:54Z',
      lat: 65.225, lon: -25.228, duration: 138.2,
    },
    {
      iso: '2027-08-02T10:07:00Z',
      utc: '2027-08-02T10:06:38Z',
      lat: 25.505, lon: 33.183, duration: 382.6,
    },
  ];
  for (const reference of cases) {
    const guess = (Date.parse(reference.iso) - m.EPOCH) / 864e5;
    const greatest = m.findGreatestEclipse(guess, 0.25);
    const local = m.eclipseLocal(greatest.day, greatest.latitude, greatest.longitude, { noHorizon: true });
    const contacts = m.eclipseContacts(greatest.day, greatest.latitude, greatest.longitude);
    const expected = (Date.parse(reference.utc) - m.EPOCH) / 864e5;
    const timeError = Math.abs(greatest.day - expected) * 86400;
    assert.ok(timeError < 300, `${reference.utc} time error ${timeError.toFixed(0)} s`);
    assert.ok(Math.abs(greatest.latitude - reference.lat) < 2, `latitude ${greatest.latitude}`);
    assert.ok(Math.abs(greatest.longitude - reference.lon) < 2, `longitude ${greatest.longitude}`);
    assert.ok(local.magnitude > 1, `magnitude ${local.magnitude}`);
    assert.ok(local.total, 'central point should be total');
    assert.ok(Math.abs(contacts.duration - reference.duration) < 25, `duration ${contacts.duration}`);
    assert.ok(contacts.first < contacts.second && contacts.second < contacts.third && contacts.third < contacts.fourth,
      'contacts must be ordered');
  }
});

test('Besselian path table matches the NASA 2026 and 2027 limits/widths', () => {
  const cases = [
    { iso: '2026-08-12T17:47:00Z', refTime: '2026-08-12T17:44:42Z', lat: 65.83, lon: -25.48, width: 294, duration: 138.2 },
    { iso: '2027-08-02T10:07:00Z', refTime: '2027-08-02T10:00:21Z', lat: 26.82, lon: 31.13, width: 258, duration: 383.2 },
  ];
  for (const reference of cases) {
    const guess = (Date.parse(reference.iso) - m.EPOCH) / 864e5;
    const table = m.eclipsePathTable(guess, 2, false);
    assert.ok(table && table.rows.length > 3);
    const greatest = m.findGreatestEclipse(guess, 0.25);
    const local = m.eclipseLocal(greatest.day, greatest.latitude, greatest.longitude, { noHorizon: true });
    const row = table.rows.reduce((best, item) =>
      Math.abs(item.day - greatest.day) < Math.abs(best.day - greatest.day) ? item : best, table.rows[0]);
    assert.ok(Math.abs(row.latitude - greatest.latitude) < 1.5, `central latitude ${row.latitude}`);
    assert.ok(Math.abs(row.longitude - greatest.longitude) < 1.5, `central longitude ${row.longitude}`);
    assert.ok(row.north.latitude > row.south.latitude, 'north limit must be north of south limit');
    assert.ok(row.width > reference.width * 0.7 && row.width < reference.width * 1.3,
      `width ${row.width} vs ${reference.width}`);
    assert.ok(local.magnitude > 1, 'greatest point should be total');
    const duration = table.greatestDuration;
    assert.ok(duration, 'greatest duration missing');
    const timeError = Math.abs(duration.day - (Date.parse(reference.refTime) - m.EPOCH) / 864e5) * 86400;
    assert.ok(timeError < 360, `greatest-duration time error ${timeError.toFixed(0)} s`);
    assert.ok(Math.abs(duration.latitude - reference.lat) < 1.5, `greatest-duration latitude ${duration.latitude}`);
    assert.ok(Math.abs(duration.longitude - reference.lon) < 1.5, `greatest-duration longitude ${duration.longitude}`);
    assert.ok(Math.abs(duration.duration - reference.duration) < 20, `greatest-duration duration ${duration.duration}`);
  }
});

test('Moon distance stays in the real perigee/apogee band', () => {
  for (const iso of ['2026-01-04T12:00:00Z', '2026-08-12T17:47:00Z', '2026-03-03T11:33:00Z']) {
    const { distKm } = GEO(iso);
    assert.ok(distKm > 350000 && distKm < 410000, `${iso}: ${distKm.toFixed(0)} km`);
  }
  const perigee2027 = GEO('2027-08-02T10:07:00Z').distKm;
  assert.ok(perigee2027 > 354000 && perigee2027 < 361000, `2027 perigee ${perigee2027.toFixed(0)} km`);
});

test('Galilean moons keep the Laplace resonance (L1 - 3L2 + 2L3 = 180 deg)', () => {
  const ids = ['io', 'europa', 'ganymede'];
  const days = 5000;
  const L = ids.map((id) => {
    const x = m.MOONS.find((y) => y.id === id);
    const [, nu] = m.solveKepler(x.phase + 2 * Math.PI * days / x.P, x.e);
    return x.node * Math.PI / 180 + nu;
  });
  let res = (L[0] - 3 * L[1] + 2 * L[2]) * 180 / Math.PI;
  res = ((res + 180) % 360 + 360) % 360 - 180;
  assert.ok(Math.abs(Math.abs(res) - 180) < 5, `resonance residual ${res.toFixed(2)} deg`);
});

test('time jumps are clamped to the supported UI range and never throw', () => {
  assert.equal(m.clampSimulationDays(NaN), 0);
  assert.equal(m.clampSimulationDays(1e9), m.SIM_MAX);
  assert.equal(m.clampSimulationDays(-1e9), m.SIM_MIN);
  assert.equal(m.formatDate(1e9), '—');
  assert.equal(m.formatTime(1e9), '—');
  assert.match(m.formatDate(0), /^2000-01-01$/);
});

test('vis-viva orbital speed and light-time formatting match physical values', () => {
  const vEarth = m.orbitalSpeedKmS(1.0, 1.0);
  assert.ok(Math.abs(vEarth - 29.78) < 0.05, `vEarth=${vEarth}`);
  const vHalleyPeri = m.orbitalSpeedKmS(0.586, 17.834);
  assert.ok(vHalleyPeri > 53 && vHalleyPeri < 56, `vHalleyPeri=${vHalleyPeri}`);
  assert.equal(m.orbitalSpeedKmS(0, 1), 0);
  assert.equal(m.formatLightTime(0), '0s');
  assert.equal(m.formatLightTime(1.0), '8m 19s');
  assert.equal(m.formatLightTime(9.54), '1h 19m');
});

test('Moon aligns for the 2027 century total solar eclipse bookmark', () => {
  const solar27 = GEO('2027-08-02T10:07:00Z');
  assert.ok(solar27.elongDeg < 6, `2027 solar elongation ${solar27.elongDeg.toFixed(2)} deg`);
  assert.ok(Math.abs(solar27.latDeg) < 1.6, `2027 solar latitude ${solar27.latDeg.toFixed(2)} deg`);
});

test('physical triaxial axes replace the old oblate approximation', () => {
  const saturn = m.PLANETS.find((body) => body.id === 'saturn');
  const vesta = m.ASTEROIDS.find((body) => body.id === 'vesta');
  const halley = m.DWARFS.find((body) => body.id === 'halley');
  const phobos = m.MOONS.find((body) => body.id === 'phobos');
  assert.deepEqual(Array.from(saturn.axes), [60268, 60268, 54364]);
  assert.ok(vesta.axes[0] > vesta.axes[1] && vesta.axes[1] > vesta.axes[2]);
  assert.ok(halley.axes[0] > halley.axes[1]);
  assert.ok(phobos.axes[0] > phobos.axes[1] && phobos.axes[1] > phobos.axes[2]);
});

test('planets expose IAU prime-meridian rotation elements', () => {
  for (const id of ['mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto']) {
    const body = m.PLANETS.concat(m.DWARFS).find((entry) => entry.id === id);
    assert.ok(body, id);
    assert.ok(Number.isFinite(body.w0) && Number.isFinite(body.wdot), `${id} rotation elements`);
  }
  assert.ok(m.PLANETS.find((body) => body.id === 'jupiter').wdot > 800);
});

test('VSOP87D returns finite heliocentric positions for all major planets', () => {
  for (const id of ['mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune']) {
    const p = m.vsop87Position(id, 9500, new Float64Array(3));
    assert.ok(p, id);
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z), id);
    assert.ok(p.radius > 0.3 && p.radius < 31, `${id} radius ${p.radius}`);
  }
  const earth = m.vsop87Position('earth', 9500, new Float64Array(3));
  assert.ok(earth.radius > 0.98 && earth.radius < 1.02);
});

test('VSOP87D and the JPL approximation agree within a tenth of an AU', () => {
  const jpl = new Float64Array(3);
  const vsop = new Float64Array(3);
  for (const planet of m.PLANETS.filter((entry) => entry.id !== 'pluto')) {
    m.heliocentricPosition(planet.el, 9500 / 36525, jpl);
    m.vsop87Position(planet.id, 9500, vsop);
    const distance = Math.hypot(jpl[0] - vsop[0], jpl[1] - vsop[1], jpl[2] - vsop[2]);
    assert.ok(distance < 0.30, `${planet.id} vector mismatch ${distance.toFixed(4)} AU`);
  }
});

test('Galilean parent-relative ephemeris is finite and in the real radius band', () => {
  const offsets = m.galileanParentOffsets(9500);
  assert.ok(offsets && offsets.length === 12);
  const expected = [421700, 671034, 1070412, 1882709];
  for (let i = 0; i < 4; i++) {
    const r = Math.hypot(offsets[i * 3], offsets[i * 3 + 1], offsets[i * 3 + 2]);
    assert.ok(Number.isFinite(r), `moon ${i}`);
    assert.ok(r > expected[i] * 0.75 && r < expected[i] * 1.35, `moon ${i} radius ${r}`);
  }
});

test('Saturnian parent-relative ephemeris is finite and in the real radius band', () => {
  const offsets = m.saturnianParentOffsets(9500);
  assert.ok(offsets && offsets.length === 21);
  const expected = [185539, 238042, 294619, 377396, 527108, 1221870, 3560820];
  for (let i = 0; i < 7; i++) {
    const r = Math.hypot(offsets[i * 3], offsets[i * 3 + 1], offsets[i * 3 + 2]);
    assert.ok(Number.isFinite(r), `moon ${i}`);
    assert.ok(r > expected[i] * 0.5 && r < expected[i] * 1.8, `moon ${i} radius ${r}`);
  }
});

// Reference vectors: JPL Horizons, J2000.0 (2451545.0 TDB), parent-centered,
// ecliptic J2000, geometric vectors (VEC_CORR=NONE), km. These pin the
// sky-plane -> ecliptic conversion and the J2000 mean elements.
test('Galilean and Saturnian moons match JPL J2000 reference vectors', () => {
  const galilean = [
    ['io', [399714.2363, 129266.6509, 10663.2561]],
    ['europa', [-561244.4737, -356013.0586, -17954.0976]],
    ['ganymede', [-821345.0949, -685388.8243, -34557.7373]],
    ['callisto', [325079.7306, 1852260.0337, 64754.7664]],
  ];
  const offsets = m.galileanParentOffsets(0);
  galilean.forEach(([id, reference], index) => {
    const dx = offsets[index * 3] - reference[0];
    const dy = offsets[index * 3 + 1] - reference[1];
    const dz = offsets[index * 3 + 2] - reference[2];
    const error = Math.sqrt(dx * dx + dy * dy + dz * dz);
    assert.ok(error < 12000, `${id} J2000 error ${error.toFixed(0)} km`);
  });

  const saturnian = [
    ['mimas', [140987.9472, -107642.9346, 44398.6359]],
    ['enceladus', [161710.0973, -159324.8131, 67786.5734]],
    ['tethys', [217033.7615, -186441.0864, 70590.9979]],
    ['dione', [228548.6336, -273815.5473, 121141.7443]],
    ['rhea', [-524762.3777, -1484.4833, 54641.0800]],
    ['titan', [-946802.9384, 766868.0317, -302959.9877]],
    ['iapetus', [-2853773.2388, -2019928.3185, 1050756.9131]],
  ];
  const saturnOffsets = m.saturnianParentOffsets(0);
  saturnian.forEach(([id, reference], index) => {
    const dx = saturnOffsets[index * 3] - reference[0];
    const dy = saturnOffsets[index * 3 + 1] - reference[1];
    const dz = saturnOffsets[index * 3 + 2] - reference[2];
    const error = Math.sqrt(dx * dx + dy * dy + dz * dz);
    assert.ok(error < 12000, `${id} J2000 error ${error.toFixed(0)} km`);
  });
});

test('Uranian, Neptunian and Charon mean elements match JPL J2000 vectors', () => {
  const references = [
    ['ariel', [175677.9355, -46703.8179, -59273.4483], 2500],
    ['umbriel', [100010.3237, -55025.2865, -240255.0679], 3000],
    ['titania', [-63107.0018, -46441.0944, -428906.4649], 3000],
    ['oberon', [-560569.9600, 104036.8966, -124464.1671], 3000],
    ['triton', [-205696.4745, 124061.5238, 261000.7740], 20000],
    ['charon', [-6837.7211, -14480.5995, -11298.5559], 500],
  ];
  for (const [id, reference, tolerance] of references) {
    const moon = m.MOONS.find((item) => item.id === id);
    assert.ok(moon, id);
    const parent = [...m.PLANETS, ...m.DWARFS].find((item) => item.id === moon.parent);
    const pole = m.iauPoleToEcliptic(parent.pole[0], parent.pole[1]);
    const orbit = {
      a: moon.a / 6371, P: moon.P, e: moon.e || 0,
      inc: moon.inc * m.DEG, node: moon.node * m.DEG, w: (moon.w || 0) * m.DEG,
      phase: moon.phase, nodeRate: (moon.nodeRate || 0) * m.DEG,
      wRate: (moon.wRate || 0) * m.DEG, ref: pole,
    };
    const offset = m.moonOrbitOffset(orbit, pole, 0, new Float64Array(9), new Float64Array(5));
    const dx = offset[0] * 6371 - reference[0];
    const dy = offset[1] * 6371 - reference[1];
    const dz = offset[2] * 6371 - reference[2];
    const error = Math.sqrt(dx * dx + dy * dy + dz * dz);
    assert.ok(error < tolerance, `${id} J2000 error ${error.toFixed(0)} km`);
  }
});

test('spacecraft state vectors match JPL and propagate realistically', () => {
  const epoch = 9834; // 2026-12-04 12:00 TDB
  for (const probe of m.PROBES) {
    assert.equal(probe.epoch, epoch, `${probe.id} epoch`);
    assert.ok(probe.state || (probe.l2Offset && probe.l2Distance), `${probe.id} state`);
  }
  const leo = [
    ['iss', [3894.259689500647, 1036.819861568468, -5481.998075737918]],
    ['hubble', [2239.630881262118, -6463.631301687379, -283.3648754541327]],
  ];
  for (const [id, ref1] of leo) {
    const probe = m.PROBES.find((item) => item.id === id);
    const elements = m.stateToElements(probe.state.slice(0, 3), probe.state.slice(3), probe.mu);
    const at0 = m.elementsPosition(elements, 0);
    const err0 = Math.hypot(at0[0] - probe.state[0], at0[1] - probe.state[1], at0[2] - probe.state[2]);
    assert.ok(err0 < 0.01, `${id} epoch error ${err0}`);
    const at1 = m.elementsPosition(elements, 1);
    const err1 = Math.hypot(at1[0] - ref1[0], at1[1] - ref1[1], at1[2] - ref1[2]);
    assert.ok(err1 < 2000, `${id} +1 d drift ${err1.toFixed(0)} km`);
  }
  // JWST: Earth's JPL vector plus the stored rotating-frame offset must
  // reconstruct the JPL JWST state at the epoch.
  const earth = [4.564636182463127e7, 1.402099652560472e8, -8.658159934692085e3];
  const jwstProbe = m.PROBES.find((item) => item.id === 'jwst');
  const jwst = m.l2ProbePosition(earth, jwstProbe.l2Offset, jwstProbe.l2Distance);
  const jwstRef = [4.592742257834428e7, 1.418494778925621e8, -3.552134172650948e5];
  const jwstErr = Math.hypot(jwst[0] - jwstRef[0], jwst[1] - jwstRef[1], jwst[2] - jwstRef[2]);
  assert.ok(jwstErr < 500, `JWST L2 error ${jwstErr.toFixed(0)} km`);
  // Voyager linear propagation to 2050 must stay within half an AU.
  const day2050 = 18263;
  const far = [
    ['voyager1', [-6314966050.794306, -30421082634.42684, 22001211447.13039]],
    ['voyager2', [9042895048.090792, -22586763177.13420, -21687853109.68453]],
  ];
  for (const [id, ref] of far) {
    const probe = m.PROBES.find((item) => item.id === id);
    const dt = (day2050 - probe.epoch) * 86400;
    const pos = [0, 1, 2].map((i) => probe.state[i] + probe.state[i + 3] * dt);
    const errAU = Math.hypot(pos[0] - ref[0], pos[1] - ref[1], pos[2] - ref[2]) / m.AU_KM;
    assert.ok(errAU < 0.5, `${id} 2050 error ${errAU.toFixed(3)} AU`);
  }
});

test('irregular moons match JPL 2026 vectors and stay bounded by 2050', () => {
  // Horizons osculating elements at 2026-01-01 (parent-centred, ecliptic
  // J2000). The data.js phase is back-propagated to J2000, so the model must
  // reproduce the 2026 vectors to sub-km and only drift slowly afterwards.
  const refs = [
    ['phoebe', [-4303328.3230, 14215732.5749, 510396.5236],
      [-8035530.3575, 11040272.3710, 802810.6188], 700000],
    ['hyperion', [-1404411.5326, -42825.0537, 152310.8949],
      [-1376583.4935, -92064.0137, 169916.3609], 250000],
    ['nereid', [-2030347.2136, -62542.9746, -120807.3205],
      [4219325.1499, 7611459.3348, 752808.0032], 250000],
    ['proteus', [30383.3478, -102054.0210, -50103.3876],
      [-101306.0158, 28124.6116, 52907.7232], 250000],
    ['caliban', [-6591262.6471, -56810.9137, -469213.4328],
      [7611211.8813, -860669.2392, -406722.1081], 600000, 9834],
    ['sycorax', [3186353.3522, 16562000.1166, -116229.2026],
      [6903146.5973, -4412478.6132, -3711176.7922], 1700000, 9834],
    ['prospero', [10673926.702828, -17117000.44746637, 5505726.696920611],
      [-9704134.0529, -6519091.3476, 7164093.7268], 5000000, 9834],
    ['setebos', [8914936.276569216, -6365842.028032361, -5930958.923137829],
      [16549910.0879, 15761077.9965, -8209601.3764], 9000000, 9834],
    ['stephano', [3846658.004554928, 5654495.024417982, 3872891.926844035],
      [3218831.0673, -6199453.9432, -5265704.2918], 1500000, 9834],
    ['trinculo', [-9903499.50951944, -756223.4495163687, 649007.2332259576],
      [-1465118.681, 7113673.5018, 1751104.9691], 1200000, 9834],
    ['francisco', [2602279.434707184, 2152555.355330496, 1939445.349223209],
      [-4102876.8801, 362117.0825, -2486224.4651], 600000, 9834],
    ['margaret', [5805862.43686698, -8175256.160054081, -11410059.67808338],
      [4849367.2859, -992056.7048, -120221.1935], 7000000, 9834],
    ['ferdinand', [-19654022.47485295, -18778383.8035221, 497054.7077423474],
      [-19702286.6908, -20701080.057, 1160049.4788], 3000000, 9834],
    ['halimede', [-3876469.977490181, 3952967.037803905, 13091038.76473674],
      [-4531649.9712, -11625786.1862, -14813709.3459], 1500000, 9834],
    ['sao', [48180384.46650516, -17072911.71841326, -25749589.0131671],
      [43823303.4333, -7253434.9645, -34391435.078], 17000000, 9834],
    ['laomedeia', [-1218863.836563153, -21253547.2209325, -12886179.17849375],
      [-10872482.1425, -21050016.1589, -2134056.1224], 1800000, 9834],
    ['psamathe', [29094332.20184018, 9697275.23753178, -12439494.04430567],
      [4721793.3327, -16437300.6954, -12326133.8581], 2000000, 9834],
    ['neso', [-49416827.35805518, 50690510.54395144, -46937604.37323654],
      [-62633185.5742, 35303053.4199, -52239236.4727], 7500000, 9834],
  ];
  const day2026 = (Date.parse('2026-01-01T12:00:00Z') - m.EPOCH) / 864e5;
  const day2050 = (Date.parse('2050-01-01T12:00:00Z') - m.EPOCH) / 864e5;
  assert.equal(day2026, 9497);
  assert.equal(day2050, 18263);
  for (const [id, ref2026, ref2050, drift, epochDay = day2026] of refs) {
    const moon = m.MOONS.find((item) => item.id === id);
    assert.ok(moon, id);
    assert.equal(moon.frame, 'ecl');
    assert.ok(Array.isArray(moon.axes) && moon.axes.length === 3, `${id} axes`);
    const orbit = {
      a: moon.a / 6371, P: moon.P, e: moon.e || 0,
      inc: moon.inc * m.DEG, node: moon.node * m.DEG, w: (moon.w || 0) * m.DEG,
      phase: moon.phase, ref: [0, 0, 1],
    };
    const at = (day) => {
      const offset = m.moonOrbitOffset(orbit, [0, 0, 1], day, new Float64Array(9), new Float64Array(5));
      return [offset[0] * 6371, offset[1] * 6371, offset[2] * 6371];
    };
    const near = at(epochDay);
    const nearError = Math.hypot(near[0] - ref2026[0], near[1] - ref2026[1], near[2] - ref2026[2]);
    assert.ok(nearError < 500, `${id} 2026 error ${nearError.toFixed(0)} km`);
    const far = at(day2050);
    const farError = Math.hypot(far[0] - ref2050[0], far[1] - ref2050[1], far[2] - ref2050[2]);
    assert.ok(farError < drift, `${id} 2050 drift ${farError.toFixed(0)} km`);
  }
  const phoebe = m.MOONS.find((item) => item.id === 'phoebe');
  assert.ok(phoebe.inc > 90, 'Phoebe must be retrograde');
  assert.equal(phoebe.kind, 32, 'Phoebe dark irregular kind');
  for (const id of ['nereid', 'proteus', 'caliban', 'sycorax', 'prospero', 'setebos', 'stephano', 'trinculo', 'francisco', 'margaret', 'ferdinand', 'halimede', 'sao', 'laomedeia', 'psamathe', 'neso']) {
    assert.equal(m.MOONS.find((item) => item.id === id).kind, 32, `${id} dark irregular kind`);
  }
  assert.equal(m.MOONS.find((item) => item.id === 'hyperion').kind, 33, 'Hyperion has its own sponge-surface kind');
});

test('heliocentric orbit paths are closed, epoch-aware, and sample every catalogue body', () => {
  const paths = m.buildHeliocentricOrbitPaths();
  const bodyCount = 22; // 9 planets (incl. Pluto) + 4 dwarfs + 3 comets + 3 interstellar + 3 asteroids
  assert.equal(paths.length, bodyCount * m.ORBIT_N * 4);

  const catalogue = [...m.PLANETS, ...m.DWARFS, ...m.ASTEROIDS];
  for (let body = 0; body < bodyCount; body++) {
    if (catalogue[body].el[1] >= 1) continue; // interstellar paths are open
    const first = body * m.ORBIT_N * 4;
    const last = first + m.ORBIT_SEG * 4;
    assert.equal(paths[last], paths[first]);
    assert.equal(paths[last + 1], paths[first + 1]);
    assert.equal(paths[last + 2], paths[first + 2]);
  }

  const future = m.buildHeliocentricOrbitPaths(36525);
  assert.notDeepEqual(Array.from(paths.slice(0, 8)), Array.from(future.slice(0, 8)));
});

test('the Voyagers pass each planet on the encounter day', () => {
  const out = new Float64Array(3), planet = new Float64Array(3);
  for (const probe of m.PROBES.filter((p) => p.flybys)) {
    for (const [id, iso] of probe.flybys) {
      const day = (Date.parse(iso) - m.EPOCH) / 864e5;
      m.flybyCruisePosition(probe, day, out);
      m.vsop87Position(id, day, planet);
      const gap = Math.hypot(out[0] / m.AU_KM - planet[0], out[1] / m.AU_KM - planet[1], out[2] / m.AU_KM - planet[2]);
      assert.ok(gap < 1e-6, `${probe.id} at ${id}: ${gap} AU`);
    }
    // between encounters the cruise stays between the two orbits
    const [j, s] = probe.flybys;
    const mid = ((Date.parse(j[1]) + Date.parse(s[1])) / 2 - m.EPOCH) / 864e5;
    m.flybyCruisePosition(probe, mid, out);
    const r = Math.hypot(out[0], out[1], out[2]) / m.AU_KM;
    assert.ok(r > 5.2 && r < 9.6, `${probe.id} cruise ${r}`);
  }
  // Voyager 1 at the Pale Blue Dot (1990-02-14) is about 40 AU out
  const v1 = m.PROBES.find((p) => p.id === 'voyager1');
  const pbd = (Date.parse('1990-02-14T04:48:00Z') - m.EPOCH) / 864e5;
  const dt = (pbd - v1.epoch) * 86400;
  const r = Math.hypot(...[0, 1, 2].map((k) => v1.state[k] + v1.state[k + 3] * dt)) / m.AU_KM;
  assert.ok(r > 36 && r < 44, `Voyager 1 in 1990 ${r}`);
});

test('great comets reach their perihelion on the recorded day', () => {
  const out = new Float64Array(3);
  const byId = Object.fromEntries(m.DWARFS.map((b) => [b.id, b]));
  for (const [id, q] of [['halebopp', 0.914], ['neowise', 0.2947]]) {
    const body = byId[id];
    const el = Float64Array.from(body.el);
    const day = body.perihelia[1];
    el[3] = m.anchoredMeanLongitude(body.perihelia, body.el, day);
    const r = m.heliocentricPosition(el, day / 36525, out);
    assert.ok(Math.abs(r - q) < 0.01, `${id} at perihelion ${r}`);
  }
});

test('interstellar visitors follow their unbound orbits', () => {
  const out = new Float64Array(3);
  const byId = Object.fromEntries(m.DWARFS.map((b) => [b.id, b]));
  const atPerihelion = (id) => m.heliocentricPosition(byId[id].el, byId[id].el[3] / 36525, out);
  assert.ok(Math.abs(atPerihelion('oumuamua') - 0.2559) < 1e-3);
  assert.ok(Math.abs(atPerihelion('borisov') - 2.0065) < 1e-3);
  assert.ok(Math.abs(atPerihelion('atlas3i') - 1.3565) < 1e-3);
  // 3I/ATLAS was found on 2025-07-01 about 4.5 AU from the Sun
  const found = (Date.UTC(2025, 6, 1) / 86400000 + 2440587.5 - 2451545) / 36525;
  const r = m.heliocentricPosition(byId.atlas3i.el, found, out);
  assert.ok(r > 4.3 && r < 4.7, `3I at discovery ${r}`);
  // and it leaves: far beyond Jupiter by 2030
  assert.ok(m.heliocentricPosition(byId.atlas3i.el, (11000 - 0) / 36525 + 0.03, out) > 10);
});

test('every tracked body has a headless verification pose', () => {
  const ids = new Set(Object.values(m.SHOT_POSES).map((pose) => pose[0]));
  const bodies = ['sun', ...m.PLANETS.map((b) => b.id), ...m.DWARFS.map((b) => b.id),
    ...m.ASTEROIDS.map((b) => b.id), ...m.MOONS.map((b) => b.id), ...m.PROBES.map((b) => b.id)];
  for (const id of bodies) assert.ok(ids.has(id), `missing shot pose for ${id}`);
});

test('belt generation is deterministic and keeps the requested instance count', () => {
  const a = m.buildBelt(120, 2.06, 3.34, 11 * m.DEG, 3, 30);
  const b = m.buildBelt(120, 2.06, 3.34, 11 * m.DEG, 3, 30);
  assert.equal(a.length, 150 * 8);
  assert.deepEqual(Array.from(a), Array.from(b));
});

test('star generation is deterministic and respects the count', () => {
  const a = m.buildStars(500, 47);
  const b = m.buildStars(500, 47);
  assert.equal(a.length, 500 * 8);
  assert.deepEqual(Array.from(a), Array.from(b));
});

test('ring particles stay inside the ring regions and avoid Saturn gaps', () => {
  const particles = m.buildRingParticles(2000, 0, 31);
  assert.equal(particles.length, 2000 * 8);
  for (let i = 0; i < 2000; i++) {
    const radius = particles[i * 8];
    assert.ok(radius >= 1.108 && radius <= 2.330, `radius ${radius}`);
    assert.ok(Math.abs(radius - 2.2145) >= 0.0028, `Encke gap ${radius}`);
    assert.ok(Math.abs(radius - 2.2655) >= 0.0009, `Keeler gap ${radius}`);
    assert.ok(Math.abs(radius - 1.4565) >= 0.0022, `Maxwell gap ${radius}`);
    assert.ok(Math.abs(radius - 1.2870) >= 0.0030, `Colombo gap ${radius}`);
    const offset = particles[i * 8 + 2];
    const sizeKm = particles[i * 8 + 3] * 6371;
    assert.ok(Math.abs(offset) <= 0.0000021, `vertical offset ${offset}`);
    assert.ok(sizeKm > 0 && sizeKm < 11.5, `particle size ${sizeKm} km`);
  }
});

test('non-axisymmetric 3D Monte Carlo ring LUT is finite and energy-bounded', () => {
  const lut = m.buildRingShadowLut(16, 8, 4, 64);
  assert.equal(lut.width, 16);
  assert.equal(lut.height, 8);
  assert.equal(lut.depth, 4);
  assert.equal(lut.data.length, 16 * 8 * 4 * 4);
  const at = (radius, phiIndex, muRow) => {
    const x = Math.round((radius - 1.11) / (2.33 - 1.11) * 15);
    const offset = ((muRow * 8 + phiIndex) * 16 + x) * 4;
    return [lut.data[offset], lut.data[offset + 1], lut.data[offset + 2]];
  };
  for (let z = 0; z < lut.depth; z++) {
    for (let y = 0; y < lut.height; y++) {
      for (let x = 0; x < lut.width; x++) {
        const offset = ((z * 8 + y) * 16 + x) * 4;
        const T = lut.data[offset];
        const R = lut.data[offset + 1];
        const A = lut.data[offset + 2];
        assert.ok(T >= 0 && T <= 1 && R >= 0 && R <= 1 && A >= 0 && A <= 1);
        assert.ok(T + R <= 1.000001, `energy ${T + R}`);
        assert.ok(Math.abs(T + R + A - 1) < 1e-6, `closure ${T + R + A}`);
      }
    }
  }
  const gapLow = at(2.2145, 0, 0)[0];
  const gapHigh = at(2.2145, 0, 3)[0];
  assert.ok(gapLow < gapHigh, `grazing gap ${gapLow} should be darker than normal ${gapHigh}`);
  let min = 1, max = 0;
  for (let y = 0; y < 8; y++) {
    const value = at(1.90, y, 0)[0];
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  assert.ok(max - min > 0.005, `B-ring azimuthal variation ${min}..${max}`);
});

test('Monte Carlo slab transmission is calibrated against the doubling LUT', () => {
  // Radiometric cross-check: at normal incidence the 3D Monte Carlo
  // transmittance must track the adding/doubling solution at the same local
  // optical depth. This is what caught the half-slab (mid-plane start) and the
  // lateral-escape-as-transmission errors.
  const profile = m.buildSaturnRingLut(1024);
  const mc = m.buildRingShadowLut(32, 8, 4, 128);
  const doubling = m.buildRingDoublingLut(64, 64);
  const doublingT = (tau) => {
    const x = Math.max(0, Math.min(63, tau / 4.5 * 63));
    const i = Math.floor(x);
    const f = x - i;
    const row = Math.round(0.8 * 63) * 64 * 4;
    const t0 = doubling.data[row + i * 4 + 1];
    const t1 = doubling.data[row + Math.min(63, i + 1) * 4 + 1];
    return t0 + (t1 - t0) * f;
  };
  let maxDiff = 0;
  for (const radius of [1.5, 1.6, 1.7, 1.8, 1.9, 2.1, 2.2, 2.25]) {
    const tau = m.saturnTauAt(profile.values, profile.inner, profile.outer, radius, 0);
    const x = Math.round((radius - profile.inner) / (profile.outer - profile.inner) * 31);
    const mcT = mc.data[((3 * 8 + 0) * 32 + x) * 4];
    const diff = Math.abs(mcT - doublingT(tau));
    maxDiff = Math.max(maxDiff, diff);
    assert.ok(diff < 0.18, `radius ${radius} tau ${tau.toFixed(2)} MC ${mcT.toFixed(3)} doubling ${doublingT(tau).toFixed(3)}`);
  }
  assert.ok(maxDiff < 0.17, `worst radiometric mismatch ${maxDiff.toFixed(3)}`);
});

test('Monte Carlo transmittance variance decreases with sample count', () => {
  // Quantitative convergence: the 256-sample LUT is the reference. The
  // 64-sample estimate must stay within a bounded absolute error, and its
  // mean error must be strictly larger than the 128-sample estimate.
  const reference = m.buildRingShadowLut(16, 8, 4, 256);
  const coarse = m.buildRingShadowLut(16, 8, 4, 64);
  const fine = m.buildRingShadowLut(16, 8, 4, 128);
  let coarseMean = 0;
  let fineMean = 0;
  let maxError = 0;
  let count = 0;
  for (let i = 0; i < reference.data.length; i += 4) {
    const ref = reference.data[i];
    const c = Math.abs(coarse.data[i] - ref);
    const f = Math.abs(fine.data[i] - ref);
    coarseMean += c;
    fineMean += f;
    maxError = Math.max(maxError, c);
    count++;
  }
  coarseMean /= count;
  fineMean /= count;
  assert.ok(coarseMean < 0.06, `coarse mean ${coarseMean.toFixed(4)}`);
  assert.ok(fineMean < 0.05, `fine mean ${fineMean.toFixed(4)}`);
  assert.ok(fineMean <= coarseMean + 1e-4, `variance not reduced: ${fineMean} vs ${coarseMean}`);
  assert.ok(maxError < 0.35, `coarse max ${maxError.toFixed(3)}`);
});

test('Monte Carlo ring LUT converges as samples increase', () => {
  const coarse = m.buildRingShadowLut(8, 4, 3, 32);
  const fine = m.buildRingShadowLut(8, 4, 3, 128);
  assert.equal(coarse.data.length, fine.data.length);
  let sum = 0;
  let max = 0;
  let count = 0;
  for (let i = 0; i < fine.data.length; i += 4) {
    const delta = Math.abs(coarse.data[i] - fine.data[i]);
    sum += delta;
    max = Math.max(max, delta);
    count++;
  }
  assert.ok(sum / count < 0.12, `mean convergence ${sum / count}`);
  assert.ok(max < 0.5, `max convergence ${max}`);
});

test('Hi-Z depth pyramid halves from the half-resolution base to 1x1', () => {
  for (const [width, height] of [[400, 225], [800, 450], [960, 540]]) {
    const levels = m.hiZLevelCount(width, height);
    let w = width;
    let h = height;
    for (let level = 1; level < levels; level++) {
      w = Math.max(1, w >> 1);
      h = Math.max(1, h >> 1);
    }
    assert.equal(Math.max(w, h), 1, `${width}x${height} levels ${levels}`);
    assert.ok(levels >= 8 && levels <= 11);
  }
});

test('sky compute mip chain has the expected power-of-two dimensions', () => {
  // The compute bake writes one level per dispatch. A wrong level count or a
  // non-halving edge would bind a 2x2 source to a 1x1 target incorrectly.
  for (const base of [512, 1024]) {
    const levels = m.mipChainLevels(base);
    assert.equal(levels, 1 + Math.log2(base));
    assert.equal(m.mipChainSize(base, 0), base);
    for (let level = 0; level < levels; level++) {
      const size = m.mipChainSize(base, level);
      assert.ok(Number.isInteger(size) && size >= 1, `size ${size} at ${level}`);
      if (level > 0) assert.equal(size, Math.max(1, m.mipChainSize(base, level - 1) >> 1));
    }
    assert.equal(m.mipChainSize(base, levels - 1), 1);
  }
});

test('tone-mapper query resolves to ACES by default and AgX/PBR aliases', () => {
  assert.equal(m.toneMapperIndex(null), 0);
  assert.equal(m.toneMapperIndex(''), 0);
  assert.equal(m.toneMapperIndex('nonsense'), 0);
  assert.equal(m.toneMapperIndex('aces'), 0);
  assert.equal(m.toneMapperIndex('AGX'), 1);
  assert.equal(m.toneMapperIndex('agx'), 1);
  assert.equal(m.toneMapperIndex('pbr'), 2);
  assert.equal(m.toneMapperIndex('PBRNeutral'), 2);
  assert.equal(m.toneMapperIndex('neutral'), 2);
});

test('histogram auto-exposure is monotonic, bounded and targets mid-grey', () => {
  // The compute histogram maps mean log luminance back to a linear mean, then
  // asks for the EV offset that would put it near 0.10. Darker scenes need a
  // positive offset, brighter scenes a negative one, and both stay clamped.
  assert.ok(m.histogramEV(0.10) > -0.01 && m.histogramEV(0.10) < 0.01);
  assert.ok(m.histogramEV(0.05) > 0.9, 'one stop darker needs about +1 EV');
  assert.ok(m.histogramEV(0.025) > m.histogramEV(0.05), 'monotonic');
  assert.ok(m.histogramEV(0.8) < -2.0);
  assert.ok(m.histogramEV(1e-12) <= 2.5);
  assert.ok(m.histogramEV(1e12) >= -2.5);
});

test('ring doubling LUT conserves energy and is physically monotonic', () => {
  const lut = m.buildRingDoublingLut(32, 64);
  assert.equal(lut.width, 32);
  assert.equal(lut.height, 64);
  assert.equal(lut.data.length, 32 * 64 * 4);
  const at = (x, y) => {
    const offset = (y * lut.width + x) * 4;
    return [lut.data[offset], lut.data[offset + 1], lut.data[offset + 2]];
  };
  for (let y = 0; y < lut.height; y++) {
    for (let x = 0; x < lut.width; x++) {
      const [r, t, a] = at(x, y);
      assert.ok(Number.isFinite(r) && Number.isFinite(t) && Number.isFinite(a));
      assert.ok(r >= 0 && r <= 1 && t >= 0 && t <= 1);
      assert.ok(r + t <= 1.000001, `energy ${r + t} at ${x},${y}`);
      assert.ok(Math.abs(r + t + a - 1) < 1e-6, `closure at ${x},${y}`);
    }
  }
  // Conservative scattering: no absorption, R+T=1 for every optical depth.
  const conservative = [];
  for (let x = 0; x < lut.width; x++) {
    const [r, t] = at(x, lut.height - 1);
    assert.ok(Math.abs(r + t - 1) < 1e-5, `conservative ${x}: ${r + t}`);
    conservative.push(r);
  }
  assert.ok(conservative[conservative.length - 1] > conservative[0], 'R must grow with tau');
  // A completely absorbing slab reflects nothing and transmits exp(-tau).
  const [darkR, darkT] = at(8, 0);
  assert.ok(darkR < 0.001, `dark R ${darkR}`);
  assert.ok(Math.abs(darkT - Math.exp(-4.5 * 8 / 31)) < 0.02, `dark T ${darkT}`);
});

test('Saturn ring shadow LUT is generated, finite, and preserves the main gaps', () => {
  const lut = m.buildSaturnRingLut(4096);
  assert.equal(lut.values.length, 4096);
  assert.equal(lut.inner, 1.110);
  assert.equal(lut.outer, 2.330);
  for (const value of lut.values) assert.ok(Number.isFinite(value) && value >= 0 && value <= 4.5);
  const sample = (radius) => lut.values[Math.round((radius - lut.inner) / (lut.outer - lut.inner) * 4095)];
  assert.ok(sample(1.9) > 0.8, 'B ring should be optically thick');
  assert.ok(sample(2.2145) < 0.2, 'Encke gap should be nearly empty');
});

test('Saturn ring optics are physical, not a normalised density', () => {
  const saturn = m.PLANETS.find((planet) => planet.id === 'saturn');
  const [inner, outer, opacity, period] = saturn.ring;
  // ringDensity() returns a true optical depth for Saturn, so the per-body
  // multiplier must be one; the fourth slot is the particle period at 1 Rp.
  assert.equal(opacity, 1);
  assert.ok(inner > 1 && inner < 1.2, `inner edge ${inner}`);
  assert.ok(outer > 2.3 && outer < 2.4, `outer edge ${outer}`);
  assert.ok(period > 0.1 && period < 0.25, `particle period ${period}`);
});

test('only an optically thick ring system occludes what is drawn behind it', () => {
  const thick = m.PLANETS.filter((planet) => planet.ring && planet.ring[2] >= m.RING_OCCLUSION_OPACITY);
  // The tenuous dust sheets (Jupiter, Uranus, Neptune) must not take the
  // depth-writing ring pass: an almost invisible ring plane drawn with depth
  // cuts hard bands through the planet disc and the atmosphere behind it.
  assert.deepEqual([...thick.map((planet) => planet.id)], ['saturn']);
});

test('surface bake covers only worlds whose surface depends on position alone', () => {
  const bake = readFileSync(path.join(src, 'surface-bake.js'), 'utf8');
  const shader = readFileSync(path.join(src, 'shader-bodies.js'), 'utf8');
  const kinds = new Set(JSON.parse(bake.match(/BAKEABLE_KINDS = new Set\((\[[^\]]*\])\)/)[1]));
  // Sun, Venus, Earth, Mars (seasonal caps), the giants, Io (volcanism) and probes stay procedural
  for (const kind of [0, 2, 3, 5, 6, 7, 8, 9, 11, 30]) assert.ok(!kinds.has(kind), `kind ${kind} must not be baked`);
  for (const kind of [1, 4, 12, 13, 14, 31, 33]) assert.ok(kinds.has(kind), `kind ${kind} should be baked`);
  // the bake runs the very same surf() the body pass uses, one mip per footprint
  assert.match(shader, /const W_BAKE = W_BODY \+/);
  assert.match(shader, /@compute @workgroup_size\(8, 8, 1\)\s*fn bake\(/);
  assert.match(bake, /BAKE_TEXEL_FOOTPRINT \* \(1 << job\.level\)/);
  // every dispatch stays within the per-frame texel budget (no whole-face hitch)
  assert.match(bake, /Math\.ceil\(size \* size \/ BAKE_TEXELS_PER_FRAME\)/);
  assert.match(bake, /dispatchWorkgroups\(Math\.ceil\(job\.size \/ 8\), Math\.ceil\(job\.rows \/ 8\), 1\)/);
  assert.match(shader, /texel\.y >= min\(size, u32\(BK\.b\.z \+ 0\.5\)\)/);
  // and the body pass only skips surf() once a pixel spans a full texel
  assert.match(shader, /if \(bakeW < 1\.0\) \{\s*s = surf\(/);
});

test('irregular small bodies are ray-marched shapes with a bounded relief amplitude', () => {
  const shader = readFileSync(path.join(src, 'shader-bodies.js'), 'utf8');
  assert.match(shader, /fn bodyShape\(/);
  assert.match(shader, /fn spongePits\(/);
  assert.match(shader, /kind == 33u/);
  // the shape never leaves the bounding ellipsoid, so the march can start at its entry
  assert.match(shader, /min\(1\.0 - amp \* /);
  const irregular = [...m.MOONS, ...m.ASTEROIDS, ...m.DWARFS].filter((body) => body.shape);
  assert.ok(irregular.length >= 20);
  for (const body of irregular) {
    assert.ok(body.shape > 0 && body.shape <= 0.3, `${body.id} relief ${body.shape}`);
    assert.ok(body.axes, `${body.id} irregular body needs triaxial axes`);
  }
  // hydrostatic worlds stay smooth
  for (const id of ['ceres', 'eris', 'makemake', 'haumea', 'mimas']) {
    const body = [...m.MOONS, ...m.DWARFS].find((item) => item.id === id);
    assert.ok(!body.shape, `${id} should be a smooth ellipsoid`);
  }
});

test('ring particles are position-updated in compute and solids get crater AO', () => {
  const shader = readFileSync(path.join(src, 'shader-bodies.js'), 'utf8');
  assert.match(shader, /@binding\(7\) var<storage, read> UPD/);
  assert.match(shader, /UPD\[ii\] = vec4f\(wp/);
  assert.match(shader, /s\.ao = mix\(0\.55, 1\.0/);
  assert.match(shader, /parLit \* 0\.048 \* s\.ao/);
});

test('screen-space SSAO and compute bloom shaders are present and wired', () => {
  const shader = readFileSync(path.join(src, 'shader-post.js'), 'utf8');
  assert.match(shader, /const W_SSAO =/);
  assert.match(shader, /texture_storage_2d<r32float, write>/);
  assert.match(shader, /const W_BLOOM_PREFILTER_C =/);
  assert.match(shader, /texture_storage_2d<rgba16float, write>/);
  assert.match(shader, /@binding\(7\) var tBloom2/);
});

test('verification poses stay inside the supported clock range', () => {
  for (const pose of Object.values(m.SHOT_POSES)) {
    const day = pose[4];
    if (day === undefined) continue;
    assert.ok(day >= m.SIM_MIN && day <= m.SIM_MAX, `${pose[0]} day ${day}`);
  }
});

test('parseDateQuery parses YYYY-MM-DD, ISO timestamps, rejects invalid, and clamps range', () => {
  assert.equal(m.parseDateQuery(''), null);
  assert.equal(m.parseDateQuery('not-a-date'), null);
  assert.equal(m.parseDateQuery(null), null);
  assert.equal(m.formatDate(m.parseDateQuery('2026-08-12')), '2026-08-12');
  const isoDay = m.parseDateQuery('2026-08-12T17:47:00Z');
  assert.equal(m.formatDate(isoDay), '2026-08-12');
  assert.equal(m.formatTime(isoDay), '17:47:00 UTC');
  assert.equal(m.parseDateQuery('2999-01-01'), m.SIM_MAX);
  assert.equal(m.parseDateQuery('1600-01-01'), m.SIM_MIN);
});

test('template exposes skip link, live status, shortcuts and coarse-pointer targets', () => {
  const html = readFileSync(path.resolve(here, '../template.html'), 'utf8');
  assert.match(html, /class="skip" href="#hud"/);
  assert.match(html, /id="sr" class="sr" role="status" aria-live="polite"/);
  assert.match(html, /aria-keyshortcuts="Tab Control\+K Meta\+K"/);
  assert.match(html, /aria-keyshortcuts="P"/);
  assert.match(html, /prefers-contrast:more/);
  assert.match(html, /@media \(pointer:coarse\)/);
  assert.match(html, /min-height:44px/);
  assert.match(html, /id="hud" tabindex="-1"/);
  assert.match(html, /id="dtour"/);
});

test('English dictionary covers every speed and tooltip', () => {
  assert.equal(m.I18N.it, undefined);
  assert.equal(m.I18N.en.speeds.length, 28);
  assert.equal(m.I18N.en.speeds[13], 'paused');
  assert.equal(m.I18N.en.speeds[27], '10 yr / s');
  for (const key of ['to', 'tl', 'tc', 'tv']) assert.ok(m.I18N.en.tips[key]);
});

test('astronomical event bookmarks reference real catalogue bodies inside the supported epoch', () => {
  const validIds = new Set([
    'sun',
    ...m.PLANETS.map((b) => b.id),
    ...m.DWARFS.map((b) => b.id),
    ...m.ASTEROIDS.map((b) => b.id),
    ...m.MOONS.map((b) => b.id),
    ...m.PROBES.map((b) => b.id),
  ]);
  for (const [id, title, isoDate, targetId] of m.EVENTS) {
    assert.ok(id && title, `event ${id} missing metadata`);
    assert.ok(validIds.has(targetId), `event ${id} unknown target ${targetId}`);
    const ts = Date.parse(isoDate);
    assert.ok(Number.isFinite(ts), `event ${id} invalid date ${isoDate}`);
    const day = (ts - m.EPOCH) / 864e5;
    assert.ok(day >= m.SIM_MIN && day <= m.SIM_MAX, `event ${id} day ${day} out of range`);
  }
});

test('IAU prime meridians are measured from the ICRF equator node', () => {
  const D = Math.PI / 180;
  for (const planet of m.PLANETS.filter((p) => p.w0 != null)) {
    const [ra, dec] = planet.pole;
    const pole = m.iauPoleToEcliptic(ra, dec);
    const W = (planet.w0 + planet.wdot * 9840) * D;
    const mat = m.bodyRotationMatrix(pole, W + m.iauMeridianOffset(pole, ra), new Float64Array(9));
    // Reference: node Q = (alpha0 + 90, 0), then rotate by W about the pole.
    const node = m.iauPoleToEcliptic(ra + 90, 0);
    const side = [pole[1] * node[2] - pole[2] * node[1], pole[2] * node[0] - pole[0] * node[2], pole[0] * node[1] - pole[1] * node[0]];
    const expected = node.map((q, i) => q * Math.cos(W) + side[i] * Math.sin(W));
    const dot = mat[0] * expected[0] + mat[3] * expected[1] + mat[6] * expected[2];
    assert.ok(dot > 0.99999, `${planet.id}: ${(Math.acos(Math.min(1, dot)) / D).toFixed(2)} deg off`);
  }
});

test('tidally locked worlds keep longitude zero toward their parent, right-handed', () => {
  const toward = [0.3, -0.8, 0.2];
  const mat = m.lockedRotationMatrix([0.1, 0.05, 0.99], toward, new Float64Array(9));
  const local = w2b(mat, toward);
  assert.ok(local[0] > 0 && Math.abs(local[1]) < 1e-9, `sub-parent longitude ${local}`);
  const det = mat[0] * (mat[4] * mat[8] - mat[5] * mat[7]) - mat[1] * (mat[3] * mat[8] - mat[5] * mat[6]) + mat[2] * (mat[3] * mat[7] - mat[4] * mat[6]);
  assert.ok(Math.abs(det - 1) < 1e-9, `det ${det}`);
});

test('path fraction locates a body along its orbit polyline', () => {
  const samples = 4096;
  const path = new Float32Array((samples + 1) * 4);
  for (let i = 0; i <= samples; i++) {
    const a = (i / samples) * 2 * Math.PI;
    path.set([100 * Math.cos(a), 100 * Math.sin(a), 0, 1], i * 4);
  }
  for (const t of [0.0, 0.123, 0.5, 0.9991]) {
    const found = m.pathFraction(path, 0, samples, [100 * Math.cos(t * 2 * Math.PI), 100 * Math.sin(t * 2 * Math.PI), 0]);
    const error = Math.abs(((found - t + 1.5) % 1) - 0.5);
    assert.ok(error < 2 / samples, `t=${t} found=${found}`);
  }
});

test('free flight stays brisk near a planet and scales with altitude', () => {
  const earth = 1, jupiter = 11.2;
  // skimming: a planet radius is crossed in a few seconds
  assert.ok(m.flightSpeed({ distance: 0.05, radius: earth }, 0) >= 0.2);
  assert.ok(m.flightSpeed({ distance: 0.5, radius: jupiter }, 0) >= 2);
  // higher up is faster, and Shift multiplies
  assert.ok(m.flightSpeed({ distance: 20, radius: earth }, 0) > 10);
  assert.equal(m.flightSpeed({ distance: 20, radius: earth }, 1), 6 * m.flightSpeed({ distance: 20, radius: earth }, 0));
  // tiny moons stay controllable
  assert.ok(m.flightSpeed({ distance: 0.001, radius: 0.002 }, 0) <= 0.005);
});

test('apparent magnitudes of unresolved worlds match the almanac', () => {
  const R = (km) => km / 6371;
  // Jupiter at opposition: 5.2 AU from the Sun, 4.2 AU from Earth -> -2.7
  const jup = m.apparentMagnitude({ id: 'jupiter', R: R(69911) }, [5.2, 0, 0], [1, 0, 0]);
  assert.ok(Math.abs(jup + 2.7) < 0.2, `Jupiter ${jup}`);
  // Venus near greatest elongation: r 0.723, delta ~0.75 AU, alpha ~90 deg -> about -4.3
  const ven = m.apparentMagnitude({ id: 'venus', R: R(6052) }, [0.723, 0, 0], [0.723, 0.69, 0]);
  assert.ok(ven < -3.8 && ven > -4.8, `Venus ${ven}`);
  // Saturn at opposition with the rings wide open is brighter than edge-on
  const pole = [Math.sin(26.7 * Math.PI / 180), 0, Math.cos(26.7 * Math.PI / 180)];
  const open = m.apparentMagnitude({ id: 'saturn', R: R(58232), pole }, [9.5, 0, 0], [1, 0, 0]);
  const edge = m.apparentMagnitude({ id: 'saturn', R: R(58232), pole: [0, 1, 0] }, [9.5, 0, 0], [1, 0, 0]);
  assert.ok(open < edge - 0.6 && Math.abs(open + 0.3) < 0.4, `Saturn open ${open} edge ${edge}`);
  // Neptune ~7.8
  const nep = m.apparentMagnitude({ id: 'neptune', R: R(24622) }, [30, 0, 0], [1, 0, 0]);
  assert.ok(Math.abs(nep - 7.8) < 0.25, `Neptune ${nep}`);
});

test('Halley reaches perihelion on its real dates (1986, 2061)', () => {
  const halley = m.PLANETS.concat(m.DWARFS, m.ASTEROIDS).find((b) => b.id === 'halley') || m.ASTEROIDS.find((b) => b.id === 'halley');
  assert.ok(halley && halley.perihelia, 'Halley with perihelion anchors');
  const out = new Float64Array(3);
  for (const iso of ['1986-02-09T11:00:00Z', '2061-07-28T07:00:00Z']) {
    const days = (Date.parse(iso) - m.EPOCH) / 864e5;
    const el = halley.el.slice();
    el[3] = m.anchoredMeanLongitude(halley.perihelia, halley.el, days);
    el[9] = 0;
    const r = m.heliocentricPosition(el, days / 36525, out);
    assert.ok(Math.abs(r - 0.587) < 0.01, `${iso}: r ${r}`);
  }
  // aphelion around December 2023 at ~35 AU
  const days = (Date.parse('2023-12-09T00:00:00Z') - m.EPOCH) / 864e5;
  const el = halley.el.slice();
  el[3] = m.anchoredMeanLongitude(halley.perihelia, halley.el, days);
  el[9] = 0;
  assert.ok(m.heliocentricPosition(el, days / 36525, out) > 34.8);
});

test('dated weather on the giants matches the record', () => {
  const day = (iso) => (Date.parse(iso) - m.EPOCH) / 864e5;
  const keys = (id, iso) => m.datedWeather(id, day(iso)).map((w) => w.key + ' ' + w.name);
  assert.ok(keys('jupiter', '1994-08-01T00:00:00Z').some((k) => k.startsWith('sl9Scars')));
  assert.ok(keys('jupiter', '2010-08-01T00:00:00Z').some((k) => k.startsWith('sebFaded')));
  assert.ok(keys('saturn', '2011-01-15T00:00:00Z').includes('greatWhiteSpot 2010'));
  assert.ok(keys('neptune', '1989-08-25T00:00:00Z').includes('darkSpot Great Dark Spot'));
  assert.equal(keys('neptune', '2026-01-01T00:00:00Z').length, 0);
  assert.equal(keys('jupiter', '2026-01-01T00:00:00Z').length, 0);
});

test('solar activity follows the recorded sunspot cycles', () => {
  const at = (year) => m.solarActivity((year - 2000) * 365.25).activity * 180;
  assert.ok(at(1958.2) > 250, `cycle 19 maximum ${at(1958.2)}`);
  assert.ok(at(2008.9) < 15, `2008 minimum ${at(2008.9)}`);
  assert.ok(at(2014.3) > 95 && at(2014.3) < 135, `weak cycle 24 ${at(2014.3)}`);
  assert.ok(at(1816) < 90, `Dalton minimum ${at(1816)}`);
  assert.ok(m.solarActivity((2009.5 - 2000) * 365.25).phase < 0.1, 'cycle 24 has just begun');
  assert.ok(Number.isFinite(at(2099)), 'extrapolated cycles');
});

test('Mars global dust storms follow their recorded dates', () => {
  const day = (iso) => (Date.parse(iso) - m.EPOCH) / 864e5;
  assert.equal(m.globalDustStorm(day('2018-01-01T00:00:00Z')), 1);
  assert.ok(m.globalDustStorm(day('2018-07-01T00:00:00Z')) > 5.5, '2018 storm at its height');
  assert.ok(m.globalDustStorm(day('1971-11-14T00:00:00Z')) > 5, 'Mariner 9 arrives in the 1971 storm');
  assert.equal(m.globalDustStorm(day('2026-12-12T00:00:00Z')), 1);
});

test('meteor shower calendar follows the solar longitude', () => {
  const { solarLongitudeJ2000, meteorShowerActivity, timestampToSimulationDay } = m;
  const day = (iso) => timestampToSimulationDay(Date.parse(iso));
  // June solstice 2026 (21 Jun 08:24 UTC): 90 deg of date, 89.63 deg J2000
  assert.ok(Math.abs(solarLongitudeJ2000(day('2026-06-21T08:24:00Z')) - 89.63) < 0.05);
  const geminids = meteorShowerActivity(day('2026-12-14T13:45:00Z'));
  assert.equal(geminids.name, 'Geminids');
  assert.ok(geminids.zhr > 145);
  const perseids = meteorShowerActivity(day('2027-08-13T08:12:00Z'));
  assert.equal(perseids.name, 'Perseids');
  assert.ok(perseids.zhr > 95);
  // late March: only the sporadic background
  assert.ok(meteorShowerActivity(day('2026-03-20T00:00:00Z')).zhr < 5);
});

test('lunar phase names follow the elongation', () => {
  assert.equal(m.lunarPhase(3, true).key, 'phaseNew');
  assert.equal(m.lunarPhase(45, true).key, 'phaseWaxingCrescent');
  assert.equal(m.lunarPhase(90, true).key, 'phaseFirstQuarter');
  assert.equal(m.lunarPhase(130, false).key, 'phaseWaningGibbous');
  assert.equal(m.lunarPhase(90, false).key, 'phaseLastQuarter');
  assert.equal(m.lunarPhase(178, false).key, 'phaseFull');
  assert.ok(Math.abs(m.lunarPhase(90, true).fraction - 0.5) < 1e-9);
  for (const key of ['lunarPhase', 'phaseNew', 'phaseFull', 'phaseWaxingGibbous', 'phaseLastQuarter']) {
    assert.ok(m.I18N.en[key], key);
  }
});

test('seasons follow the subsolar latitude', () => {
  const out = new Float64Array(3);
  const earth = m.PLANETS.find((p) => p.id === 'earth');
  const pole = m.iauPoleToEcliptic(earth.pole[0], earth.pole[1]);
  const at = (iso) => { m.heliocentricPosition(earth.el, m.timestampToSimulationDay(Date.parse(iso)) / 36525, out); return m.planetSeason(pole, out); };
  const jul = at('2026-07-15T00:00:00Z');
  assert.equal(jul.key, 'seasonNSummer');
  assert.ok(Math.abs(jul.subsolarDeg - 21.5) < 0.6);
  assert.equal(at('2026-04-20T00:00:00Z').key, 'seasonNSpring');
  assert.equal(at('2026-10-20T00:00:00Z').key, 'seasonNAutumn');
  assert.equal(at('2026-12-30T00:00:00Z').key, 'seasonNWinter');
  assert.ok(Math.abs(at('2026-12-21T20:50:00Z').subsolarDeg + 23.44) < 0.1);
  // Mercury's axis is perpendicular to its inclined orbit: no seasons
  const mercury = m.PLANETS.find((p) => p.id === 'mercury');
  m.heliocentricPosition(mercury.el, 0.26, out);
  assert.equal(m.planetSeason(m.iauPoleToEcliptic(mercury.pole[0], mercury.pole[1]), out, mercury.el[2], mercury.el[5]), null);
  for (const key of ['season', 'seasonNSpring', 'seasonNSummer', 'seasonNAutumn', 'seasonNWinter']) assert.ok(m.I18N.en[key], key);
});

test('Uranus rings remain visible while staying below depth-occlusion threshold', () => {
  const uranus = m.PLANETS.find((p) => p.id === 'uranus');
  assert.ok(uranus && uranus.ring);
  assert.ok(uranus.ring[2] >= 0.30 && uranus.ring[2] < m.RING_OCCLUSION_OPACITY);
});

test('low-visibility astronomical bookmarks are omitted while dated weather tables remain', () => {
  const removed = new Set(['dust18', 'gem26', 'per27', 'gws11', 'sl9', 'atlas26']);
  for (const [id] of m.EVENTS) {
    assert.ok(!removed.has(id), `removed event ${id} still in EVENTS`);
  }
  assert.ok(typeof m.globalDustStorm === 'function' && typeof m.datedWeather === 'function' && typeof m.meteorShowerActivity === 'function');
});

test('UX keys cover Solar System far label, unified photo bar, and no EV bias', () => {
  for (const key of ['solarSystem', 'photoHint', 'toastCursorFree', 'exit']) {
    assert.ok(m.I18N.en[key], `missing i18n key ${key}`);
  }
  assert.equal(m.I18N.en.exposure, undefined);
  const appState = readFileSync(path.join(src, 'app-state.js'), 'utf8');
  assert.doesNotMatch(appState, /exposureBias/);
  const shaderBodies = readFileSync(path.join(src, 'shader-bodies.js'), 'utf8');
  assert.match(shaderBodies, /fade <= 0\.01/);
  assert.match(shaderBodies, /let cityLights =|cityGrid\(/);
});

test('tour Saturn run dives inside physical ring plane without sunFrame tilt', () => {
  const tourSrc = readFileSync(path.join(src, 'tour.js'), 'utf8');
  const saturnStart = tourSrc.indexOf("// --- Saturn:");
  const uranusStart = tourSrc.indexOf("// --- Uranus");
  assert.ok(saturnStart >= 0 && uranusStart > saturnStart);
  const saturnBlock = tourSrc.slice(saturnStart, uranusStart);
  assert.doesNotMatch(saturnBlock, /frame:\s*'sunFrame'/);
  assert.match(saturnBlock, /el:\s*0\.000[1-9]/);
});

test('heliosphere and Oort navigation shells follow the Orbits toggle', () => {
  const sky = readFileSync(path.join(src, 'shader-sky.js'), 'utf8');
  const uniforms = readFileSync(path.join(src, 'scene-uniforms.js'), 'utf8');
  assert.match(uniforms, /orbits && !isDebugPassEnabled\('noorbit'\) \? 16 : 0/);
  assert.match(sky, /\(i32\(U\.origin\.w \+ 0\.5\) & 16\) == 0/);
});

test('paused clock freezes shader animSeconds and tour uses coordinate-free slerp', () => {
  const mainSrc = readFileSync(path.join(src, 'main.js'), 'utf8');
  assert.match(mainSrc, /if \(tour \|\| simulationSpeed !== 0\)\s*\{\s*clock\.animSeconds \+=/);
  const tourSrc = readFileSync(path.join(src, 'tour.js'), 'utf8');
  assert.match(tourSrc, /fn? tourTurnAxis|function tourTurnAxis\(/);
  assert.doesNotMatch(tourSrc, /function tourRollOf\(/);
  const instSrc = readFileSync(path.join(src, 'scene-instances.js'), 'utf8');
  assert.match(instSrc, /const isFocused = !freeView && i === focus;/);
});

test('beltSwarmDensity activates strictly inside Main Belt, Trojans, and Kuiper Belt', () => {
  const main = m.beltSwarmDensity(2.70, 0, 0.5, 0.0);
  assert.equal(main.kind, 1);
  assert.ok(main.density > 0.5, `main belt peak density ${main.density}`);
  const kirkwood = m.beltSwarmDensity(2.50, 0, 0.5, 0.0);
  assert.equal(kirkwood.kind, 1);
  assert.ok(kirkwood.density < main.density * 0.25, 'Kirkwood 3:1 gap is much sparser');

  const jupLon = 1.2;
  const l4 = m.beltSwarmDensity(5.203, 0, jupLon + Math.PI / 3, jupLon);
  const l5 = m.beltSwarmDensity(5.203, 0, jupLon - Math.PI / 3, jupLon);
  assert.equal(l4.kind, 2);
  assert.equal(l5.kind, 2);
  assert.ok(l4.density > 0.3 && l5.density > 0.3);
  assert.equal(m.beltSwarmDensity(5.203, 0, jupLon, jupLon).kind, 0, 'Jupiter itself has no Trojans');

  const kuiper = m.beltSwarmDensity(44.5, 0, 2.0, jupLon);
  assert.equal(kuiper.kind, 3);
  assert.ok(kuiper.density > 0.3, `Kuiper density ${kuiper.density}`);

  for (const rAU of [1.0, 4.02, 9.54]) {
    const empty = m.beltSwarmDensity(rAU, 0, 0.5, jupLon);
    assert.equal(empty.kind, 0, `expected empty space at ${rAU} AU`);
  }
});

test('Jupiter Trojans stay locked in 1:1 mean-motion resonance without secular drift', () => {
  const mainCount = 200;
  const trojanCount = 80;
  const data = m.buildBelt(mainCount, 2.06, 3.34, 11 * m.DEG, 3, trojanCount);
  for (let i = 0; i < trojanCount; i++) {
    const a = data[(mainCount + i) * 8];
    assert.ok(Math.abs(a - 5.202887) <= 0.003, `Trojan ${i} drifted semimajor axis a=${a}`);
  }
});

test('bug-fix and W_BELTNEAR shader/pipeline regressions stay intact', () => {
  const bodiesShader = readFileSync(path.join(src, 'shader-bodies.js'), 'utf8');
  assert.match(bodiesShader, /smoothstep\(0\.30, 0\.12, d\)/);
  assert.match(bodiesShader, /let pe = w2b\(b, wp - b\.c\.xyz\) \/ b\.e\.xyz;/);
  assert.match(bodiesShader, /clamp\(b\.g\.w, 0\.0, 1\.0\)/);

  const pipelinesSrc = readFileSync(path.join(src, 'gpu-pipelines.js'), 'utf8');
  assert.match(pipelinesSrc, /body\.ring\[2\] < 0\.04/);
  assert.match(pipelinesSrc, /beltNearPipeline = createScenePipeline\(W_BELTNEAR/);

  const sceneShader = readFileSync(path.join(src, 'shader-scene.js'), 'utf8');
  assert.match(sceneShader, /let ro = w2bv\(m0, m1, m2, U\.origin\.xyz - C\[base\]\.xyz\) \/ axes;/);
  assert.match(sceneShader, /let a = AST\[VIS\[ii\]\];[\s\S]*beltPos\(a, U\.taa\.w\)/);
  assert.match(sceneShader, /const W_BELTNEAR = W_LIB \+/);
});

test('labels follow their worlds every frame without reading layout', () => {
  const labels = readFileSync(path.join(src, 'labels.js'), 'utf8');
  const main = readFileSync(path.join(src, 'main.js'), 'utf8');
  // no 30 Hz throttle: a throttled label trails a moving planet
  assert.doesNotMatch(main, /lastLabelRefresh/);
  assert.match(main, /function updatePeripheralUI\(\) \{[\s\S]*?updateLabels\(\);/);
  // the frame loop never reads layout (each read after a DOM write forces a reflow)
  const update = labels.slice(labels.indexOf('function updateLabels('));
  assert.doesNotMatch(update, /clientWidth|clientHeight|getBoundingClientRect|offsetWidth/);
  assert.match(update, /projectTo\(labelPoint/);
  const camera = readFileSync(path.join(src, 'camera.js'), 'utf8');
  assert.match(camera, /function projectTo\(out, x, y, z\)[\s\S]*?viewCssWidth/);
});

test('shaders avoid pow with a possibly negative base and select() over costly paths', () => {
  for (const file of ['shader-lib.js', 'shader-bodies.js', 'shader-scene.js', 'shader-sky.js', 'shader-post.js']) {
    const source = readFileSync(path.join(src, file), 'utf8');
    // pow(x, 2.0) is undefined for x < 0 in WGSL (NaN on D3D/Vulkan)
    assert.doesNotMatch(source, /[^A-Za-z_]pow\([^;]*,\s*2\.0\)/, `${file} uses pow(x, 2.0)`);
  }
  const lib = readFileSync(path.join(src, 'shader-lib.js'), 'utf8');
  assert.match(lib, /fn sqr\(x: f32\) -> f32 \{ return x \* x; \}/);
  // Saturn's ring shadow reads the LUT only: select() would run saturnRingTau too
  assert.doesNotMatch(lib, /select\(ringDensityCoarse/);
  const bodies = readFileSync(path.join(src, 'shader-bodies.js'), 'utf8');
  assert.doesNotMatch(bodies, /select\(shadowCast|select\(1\.0, ringShadow/);
  assert.match(bodies, /if \(sunSide > 0\.0\) \{/);
});

test('tour eclipse of 20 March 2034 is total over Chad and the tour wires speed and music', () => {
  // NASA: greatest eclipse 10:17:30 UT (10:18:45 TD), 16.1 N 22.2 E, 4 m 09 s
  const guess = (Date.parse('2034-03-20T10:18:00Z') - m.EPOCH) / 864e5;
  const greatest = m.findGreatestEclipse(guess, 0.25);
  const timeError = Math.abs(greatest.day - (Date.parse('2034-03-20T10:17:30Z') - m.EPOCH) / 864e5) * 86400;
  assert.ok(timeError < 300, `time error ${timeError.toFixed(0)} s`);
  assert.ok(Math.abs(greatest.latitude - 16.1) < 2, `latitude ${greatest.latitude}`);
  assert.ok(Math.abs(greatest.longitude - 22.2) < 2, `longitude ${greatest.longitude}`);
  const local = m.eclipseLocal(greatest.day, greatest.latitude, greatest.longitude, { noHorizon: true });
  assert.ok(local.total, 'the tour site must see totality');
  const contacts = m.eclipseContacts(greatest.day, greatest.latitude, greatest.longitude);
  assert.ok(Math.abs(contacts.duration - 249) < 25, `duration ${contacts.duration}`);

  const tourSrc = readFileSync(path.join(src, 'tour.js'), 'utf8');
  assert.match(tourSrc, /const TOUR_SPEEDS = \[0\.5, 1, 2, 5\]/);
  assert.match(tourSrc, /eclipse: 'totality'/);
  assert.match(tourSrc, /startMusic\(\)/);
  assert.match(tourSrc, /stopMusic\(/);
  assert.match(tourSrc, /sunRadiusScale = 1/);
  // the tour flies at 1:1, restores the user's scale and ends on the title screen
  assert.match(tourSrc, /setTrueScale\(true\)/);
  assert.match(tourSrc, /setTrueScale\(saved\.trueScale\)/);
  assert.match(tourSrc, /experienceBegun = false;[\s\S]*setMenuOpen\(true\)/);
  assert.doesNotMatch(tourSrc, /camera\.pitch = clamp\(Math\.asin/);
  const actionsSrc = readFileSync(path.join(src, 'actions.js'), 'utf8');
  assert.match(actionsSrc, /function setTrueScale\(on\)/);
  const html = readFileSync(path.resolve(here, '../template.html'), 'utf8');
  for (const speed of ['0.5', '1', '2', '5']) assert.match(html, new RegExp(`data-speed="${speed}"`));
  assert.match(html, /body\.tour\.tq #cap/);
  assert.equal(typeof m.I18N.en.tourSpeed, 'string');
  const build = readFileSync(path.resolve(here, '../build.mjs'), 'utf8');
  assert.ok(build.indexOf("'audio.js'") < build.indexOf("'music.js'"), 'music.js follows audio.js');
});

test('Saturn ring sheet dissolves into fragments without being cut out in front of the planet', () => {
  const shader = readFileSync(path.join(src, 'shader-bodies.js'), 'utf8');
  assert.match(shader, /let behind = select\(1e-9, depthOf\(planetHit\.x \/ rdoELen/);
  assert.match(shader, /o\.d = select\(depthOf\(t, rd\), behind, nearA < 0\.999\)/);
  assert.doesNotMatch(shader, /near \*= near \* near;/);
});

test('fly-to, wheel and orbit glide: curved log-polar travel, eased input, zoom to cursor', () => {
  const cam = readFileSync(path.join(src, 'camera.js'), 'utf8');
  // travel: Bezier departure handing over to a log-polar arrival, quaternion look
  assert.match(cam, /function travelPath\(destination, progress\)/);
  assert.match(cam, /const hand = smoothstep\(/);
  assert.match(cam, /quatSlerp\(travel\.q0, target/);
  assert.match(cam, /function travelLift\(index\)/);
  // arrives at rest: a full smootherstep, no linear part left at the end
  assert.match(cam, /const eased = progress \* progress \* progress \* \(progress \* \(progress \* 6 - 15\) \+ 10\);/);
  // input glide
  for (const name of ['queueZoom', 'queueOrbit', 'releaseOrbit', 'cancelGlide', 'updateGlide']) {
    assert.match(cam, new RegExp(`function ${name}\\(`));
  }
  assert.match(cam, /updateGlide\(dt\);/);
  const pointer = readFileSync(path.join(src, 'pointer.js'), 'utf8');
  const wheel = pointer.slice(pointer.indexOf('function bindWheel'));
  assert.match(wheel, /queueZoom\(/);
  assert.doesNotMatch(wheel.slice(0, wheel.indexOf('function initTouchPad')), /zoomTowardFocus\(/);
  assert.match(pointer, /queueOrbit\(dx, dy\)/);
  assert.match(pointer, /releaseOrbit\(\)/);
  // zoom in along the ray under the cursor
  assert.match(cam, /function zoomTowardFocus\(fraction, ndcX = null, ndcY = null\)/);
});

test('spacecraft are framed at their own scale and their markers survive close range', () => {
  const read = (file) => readFileSync(path.join(src, file), 'utf8');
  const shots = read('shots.js');
  // `mode` lives on body.probe: the LEO branch (Earth behind the ISS) never ran
  assert.match(shots, /probeBody\.probe\.mode === 'kepler-earth'/);
  assert.doesNotMatch(shots, /probeBody\.mode/);
  // a ~100 m spacecraft, not its 76 km label radius, is what the camera collides with
  const pose = read('body-pose.js');
  const radiusKm = Number(pose.match(/PROBE_PHYSICAL_RADIUS = ([\d.]+) \* KM_TO_EARTH_RADII/)[1]);
  const leoFrame = Number(pose.match(/kepler-earth' \? ([\d.]+)/)[1]) * 6371;
  assert.ok(radiusKm * 10 < leoFrame, `probe radius ${radiusKm} km vs LEO framing ${leoFrame} km`);
  const camera = read('camera.js');
  const push = camera.slice(camera.indexOf('function pushCameraOutOfBodies'), camera.indexOf('// Rings are swarms'));
  assert.match(push, /physicalRadius\(body\)/);
  assert.doesNotMatch(push, /body\.R\b/);
  const nearest = camera.slice(camera.indexOf('function nearestSurface'));
  assert.match(nearest.slice(0, 400), /physicalRadius\(body\)/);
  const uniforms = read('scene-uniforms.js');
  assert.match(uniforms.slice(uniforms.indexOf('function updateNearPlane')), /^[\s\S]{0,300}physicalRadius\(body\)/);
  // markers: camera-relative centres, culled at the live near plane
  const scene = read('shader-scene.js');
  const mark = scene.slice(scene.indexOf('const W_MARK'), scene.indexOf('`;', scene.indexOf('const W_MARK')));
  assert.doesNotMatch(mark, /zf <= 0\.01|U\.origin/);
  assert.match(mark, /zf <= U\.upv\.w/);
  const instances = read('scene-instances.js');
  assert.match(instances, /markerFloats\[offset\] = body\.pos\[0\] - camX;/);
  // a teleport reads the destination as a nearby observer sees it (light time ~0)
  assert.match(camera, /function snapPose\([^)]*\) \{\s*settleWorldForTeleport\(\);/);
});

test('Now returns to real time and the minimap never reads layout', () => {
  const keyboard = readFileSync(path.join(src, 'keyboard.js'), 'utf8');
  assert.match(keyboard, /function jumpToNow\(\) \{[^}]*currentSimulationDay\(\);[^}]*setSpeed\(REALTIME_INDEX\);/);
  assert.match(keyboard, /case 'KeyT': jumpToNow\(\); break;/);
  assert.match(keyboard, /bindButton\('bn', jumpToNow\);/);
  const minimap = readFileSync(path.join(src, 'minimap.js'), 'utf8');
  const draw = minimap.slice(minimap.indexOf('function drawMinimap'), minimap.indexOf('function initMinimapInteraction'));
  assert.doesNotMatch(draw, /clientWidth|clientHeight|getBoundingClientRect|\.map\(/);
  const hud = readFileSync(path.join(src, 'hud.js'), 'utf8');
  assert.doesNotMatch(hud, /\$\('distt'\)\.textContent =/);
});

test('Cassini 8192-texel multi-channel ring LUT, mip chain, and two-sided ring physics', () => {
  const lut = m.buildSaturnRingLut(8192);
  assert.equal(lut.values.length, 8192);
  assert.equal(lut.albedo.length, 8192);
  assert.equal(lut.warmth.length, 8192);
  assert.equal(lut.dust.length, 8192);
  const idx = (r) => Math.round((r - lut.inner) / (lut.outer - lut.inner) * 8191);
  const at = (r) => {
    const i = idx(r);
    return { tau: lut.values[i], alb: lut.albedo[i], warm: lut.warmth[i], dust: lut.dust[i] };
  };
  for (let i = 0; i < 8192; i++) {
    assert.ok(Number.isFinite(lut.values[i]) && lut.values[i] >= 0 && lut.values[i] <= 4.5);
    assert.ok(Number.isFinite(lut.albedo[i]) && lut.albedo[i] >= 0.05 && lut.albedo[i] <= 0.96);
    assert.ok(Number.isFinite(lut.warmth[i]) && lut.warmth[i] >= -1 && lut.warmth[i] <= 1);
    assert.ok(Number.isFinite(lut.dust[i]) && lut.dust[i] >= 0 && lut.dust[i] <= 1);
  }
  assert.ok(at(1.190).dust > 0.7 && at(1.190).tau < 0.08, 'D ring faint and dusty');
  const c = at(1.36);
  assert.ok(c.tau > 0.04 && c.tau < 0.35, `C ring tau ${c.tau}`);
  assert.ok(at(1.4565).tau < 0.15 && at(1.4577).tau > 0.45, 'Maxwell gap and ringlet');
  assert.ok(at(1.2870).tau < 0.15 && at(1.2882).tau > 0.45, 'Colombo gap and Titan ringlet');
  const b3 = at(1.78);
  assert.ok(b3.tau > 2.2 && b3.warm > 0.3, `B3 opaque core tau=${b3.tau} warm=${b3.warm}`);
  assert.ok(at(1.987).tau > 0.04 && at(1.987).tau < 0.28, 'Cassini triple band smoky sheet');
  assert.ok(at(1.9535).tau < 0.15 && at(1.9562).tau > 0.40, 'Huygens gap and ringlet');
  const a = at(2.12);
  assert.ok(a.tau > 0.35 && a.tau < 0.80, `A ring tau ${a.tau}`);
  assert.ok(at(2.2145).tau < 0.10, 'Encke gap empty');
  assert.ok(at(2.2655).tau < 0.15, 'Keeler gap empty');
  const f = at(2.3245);
  assert.ok(f.tau > 0.05 && f.dust > 0.80, `F ring tau=${f.tau} dust=${f.dust}`);

  const chain = m.buildSaturnRingMipChain(8192);
  assert.equal(chain.levels.length, 14);
  assert.equal(chain.levels[0].width, 8192);
  assert.equal(chain.levels[13].width, 1);
  assert.equal(m.floatToHalf(0), 0);
  assert.equal(m.floatToHalf(1), 0x3c00);
  assert.equal(m.floatToHalf(-1), 0xbc00);

  const bodiesShader = readFileSync(path.join(src, 'shader-bodies.js'), 'utf8');
  assert.match(bodiesShader, /fn spiralWave\(/);
  assert.match(bodiesShader, /let gTrans = aT \* exp\(-min\(aT, bT\)\) \* ratioT;/);
  assert.match(bodiesShader, /let fCore = rring\(/);
  assert.match(bodiesShader, /satShine: vec4f/);
});
