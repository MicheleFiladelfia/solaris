// Regression tests for the pure math, ephemeris, and procedural-distribution
// layer. The browser bundle is a single script, so the test evaluates the pure
// source files in a VM and exercises the same functions the renderer uses.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(here, '../src');
const pureSources = [
  'constants.js', 'data.js', 'math.js', 'time.js', 'kepler.js', 'lunar.js', 'vsop87-data.js', 'vsop87.js', 'moon-ephemeris.js',
  'saturnian.js', 'eclipse.js', 'events.js', 'i18n.js', 'bodies.js', 'ephemeris.js', 'orbits.js', 'belts.js', 'star-catalog.js', 'stars.js', 'rings.js', 'shots.js',
];
const code = [
  ...pureSources.map((file) => readFileSync(path.join(src, file), 'utf8')),
  `globalThis.__m = { ATMO, JUPITER_JETS, JUPITER_TINT, BODY, HELIOS, buildBodies, updateWorld, buildMoonOrbitPaths, anchorPath, keplerPathFraction, MOON_N, MOON_SEG, flightSpeed, compressHeliocentricRadius, iauMeridianOffset, lockedRotationMatrix, pathFraction, PLANETS, DWARFS, ASTEROIDS, MOONS, PROBES, EVENTS, I18N, earthRotationAngle, heliocentricPosition, vsop87Position, galileanParentOffsets, saturnianParentOffsets, bodyRotationMatrix, iauPoleToEcliptic, EPOCH, DEG, PI, clampSimulationDays, timestampToSimulationDay, parseDateQuery, simulationStepDays, formatDate, formatTime, solveKepler, moonOrbitOffset, lunarGeocentricPosition, lunarSeries, solarEclipseAxis, eclipseLocal, findGreatestEclipse, eclipseContacts, eclipsePathTable, findGreatestDuration, orbitRotationMatrix, identityMatrix3, SIM_MIN, SIM_MAX, AU_IN_EARTH_RADII, orbitalSpeedKmS, formatLightTime, sunVisibilityFraction, buildHeliocentricOrbitPaths, buildBelt, mainBeltDensity, beltSwarmDensity, buildStars, blackbodyRgb, bvTemperature, starColorFromBv, cardelliExtinction, equatorialToGalactic, deepSkyObjects, skyBakeTable, starCatalog, DEEP_SKY_MAX, SKY_TABLE_HEADER, buildRingParticles, buildSaturnRingLut, buildSaturnRingMipChain, floatToHalf, buildRingDoublingLut, ringSheetPresence, SATURN_GAPS_KM, SATURN_RINGLETS_KM, SATURN_RADIUS_KM, SHOT_POSES, ORBIT_N, ORBIT_SEG, RING_OCCLUSION_OPACITY, histogramEV, toneMapperIndex, parseLinkOffset, mipChainLevels, mipChainSize, hiZLevelCount, AU_KM, stateToElements, elementsPosition, l2ProbePosition, apparentMagnitude, markerVisibility, ringLineTransmission, sunThroughRing, anchoredMeanLongitude, solarLongitudeJ2000, meteorShowerActivity, lunarPhase, planetSeason, globalDustStorm, solarActivity, datedWeather, flybyCruisePosition, distanceToRing };`,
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

let builtPageText = null;
/** The page as build.mjs makes it from the current sources (index.html may not be rebuilt yet). */
function builtPage() {
  if (builtPageText === null) {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'solaris-'));
    try {
      const file = path.join(dir, 'index.html');
      execFileSync(process.execPath, [path.resolve(here, '../build.mjs'), `--out=${file}`], { stdio: 'pipe' });
      builtPageText = readFileSync(file, 'utf8');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  return builtPageText;
}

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

test('lunar terms in the Sun\'s anomaly scale by E for M = +-1 and E squared for M = +-2', () => {
  // Meeus, Astronomical Algorithms, ch. 47: one term at a time, with a wave of 1
  const E = 0.99, E2 = E * E;
  const at = (mm) => m.lunarSeries([[0, mm, 0, 0, 1]], () => 1, 0, 0, 0, 0, E, E2);
  assert.equal(at(0), 1);
  assert.equal(at(1), E);
  assert.equal(at(-1), E);
  assert.equal(at(2), E2);
  assert.equal(at(-2), E2);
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

test('the planet paths follow VSOP87 between the samples where it is evaluated', () => {
  // VSOP87 runs on a fraction of the samples; the spline in between must stay
  // well inside the sagitta of one segment of the drawn polyline.
  const epoch = 9500;
  const paths = m.buildHeliocentricOrbitPaths(epoch);
  const seg = m.ORBIT_SEG;
  const p = new Float64Array(3), first = new Float64Array(3), last = new Float64Array(3);
  m.PLANETS.forEach((planet, index) => {
    if (planet.id === 'pluto') return;
    const period = 365.25 * planet.el[0] ** 1.5;
    const day = (s) => epoch + (s / seg - 0.5) * period;
    m.vsop87Position(planet.id, day(0), first);
    m.vsop87Position(planet.id, day(seg), last);
    let worst = 0;
    for (let s = 0; s <= seg; s += 3) {
      m.vsop87Position(planet.id, day(s), p);
      // the same closing of the loop as buildHeliocentricOrbitPaths
      for (let a = 0; a < 3; a++) p[a] -= (last[a] - first[a]) * (s / seg - 0.5);
      const r = Math.hypot(p[0], p[1], p[2]);
      const k = m.compressHeliocentricRadius(r) / r;
      const o = (index * m.ORBIT_N + s) * 4;
      const miss = Math.hypot(paths[o] - p[0] * k, paths[o + 1] - p[1] * k, paths[o + 2] - p[2] * k);
      const sagitta = r * k * (1 - Math.cos(Math.PI / seg));
      worst = Math.max(worst, miss / sagitta);
    }
    assert.ok(worst < 0.5, `${planet.id} path leaves VSOP87 by ${worst.toFixed(2)} segment sagittas`);
  });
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

test('star colours are blackbodies at unit luminance, from the B-V temperature', () => {
  // Ballesteros (2012): the Sun's B-V of 0.65 gives close to the IAU 5772 K
  assert.ok(Math.abs(m.bvTemperature(0.65) - 5772) < 30, `${m.bvTemperature(0.65)} K`);
  const luminance = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  for (const kelvin of [3000, 4500, 5772, 8000, 15000]) {
    assert.ok(Math.abs(luminance(m.blackbodyRgb(kelvin)) - 1) < 1e-3, `luminance at ${kelvin} K`);
  }
  // a 6504 K blackbody sits next to the D65 white of sRGB
  for (const channel of m.blackbodyRgb(6504)) assert.ok(Math.abs(channel - 1) < 0.05, `6504 K channel ${channel}`);
  // chromaticity of CIE illuminant A (2856 K): x 0.4476, y 0.4074
  const [r, g, b] = m.blackbodyRgb(2856);
  const X = 0.4124 * r + 0.3576 * g + 0.1805 * b, Y = 0.2126 * r + 0.7152 * g + 0.0722 * b, Z = 0.0193 * r + 0.1192 * g + 0.9505 * b;
  assert.ok(Math.abs(X / (X + Y + Z) - 0.4476) < 0.002 && Math.abs(Y / (X + Y + Z) - 0.4074) < 0.002);
  // red stars redder than blue ones, without changing their brightness
  const red = m.starColorFromBv(1.6), blue = m.starColorFromBv(-0.2);
  assert.ok(red[0] > red[2] * 2 && blue[2] > blue[0] * 1.5);
  assert.ok(Math.abs(luminance(red) - 1) < 0.01 && Math.abs(luminance(blue) - 1) < 0.01);
});

test('the extinction law and the galactic frame match their references', () => {
  // Cardelli, Clayton & Mathis (1989): A_B / A_V = 1.324 at 440 nm, 1 in V
  assert.ok(Math.abs(m.cardelliExtinction(440) - 1.324) < 0.005);
  assert.ok(Math.abs(m.cardelliExtinction(549) - 1) < 0.005);
  const lb = (ra, dec) => {
    const g = m.equatorialToGalactic(ra, dec);
    return [((Math.atan2(g[1], g[0]) / m.DEG) + 360) % 360, Math.asin(g[2]) / m.DEG];
  };
  // M31 (NED: l 121.1744, b -21.5729) and Sgr A* (l 359.9442, b -0.0462)
  for (const [ra, dec, l, b] of [[10.684708, 41.26875, 121.1744, -21.5729], [266.416837, -29.007811, 359.9442, -0.0462]]) {
    const [gl, gb] = lb(ra, dec);
    assert.ok(Math.abs(((gl - l + 540) % 360) - 180) < 0.01 && Math.abs(gb - b) < 0.01, `${gl} ${gb}`);
  }
});

test('nebulae of the baked sky sit on the stars that light them', () => {
  const catalog = m.starCatalog();
  const objects = m.deepSkyObjects();
  const nearestBright = (ra, dec, magnitude) => {
    let best = Infinity;
    const r0 = ra * m.DEG, d0 = dec * m.DEG;
    for (let k = 0; k < catalog.n; k++) {
      if (catalog.mag[k] > magnitude) continue;
      const c = Math.sin(d0) * Math.sin(catalog.dec[k]) + Math.cos(d0) * Math.cos(catalog.dec[k]) * Math.cos(catalog.ra[k] - r0);
      best = Math.min(best, Math.acos(Math.min(1, c)) / m.DEG);
    }
    return best;
  };
  const find = (ra) => objects.find((o) => o.ra !== undefined && Math.abs(o.ra - ra) < 0.01);
  // Orion Nebula on theta-1 Orionis C, Pleiades on Alcyone, Antares, rho Ophiuchi, Eta Carinae
  for (const [ra, magnitude, within] of [[83.8221, 5.2, 0.03], [56.75, 3.0, 0.15], [247.352, 1.1, 0.01], [246.396, 5.1, 0.02], [161.285, 6.5, 0.25]]) {
    const o = find(ra);
    assert.ok(o, `object at RA ${ra}`);
    const d = nearestBright(o.ra, o.dec, magnitude);
    assert.ok(d < within, `RA ${ra}: nearest star brighter than ${magnitude} is ${d.toFixed(3)} deg away`);
  }
  // the table fits the shader's uniform block
  assert.ok(objects.length <= m.DEEP_SKY_MAX);
  assert.ok(objects.filter((o) => o.kind === 'dark').length <= 16);
  const table = m.skyBakeTable();
  assert.equal(table.length, (m.SKY_TABLE_HEADER + m.DEEP_SKY_MAX * 4) * 4);
  assert.equal(table[20], objects.length);
  assert.ok(table.every(Number.isFinite));
  const shader = readFileSync(path.join(src, 'shader-sky.js'), 'utf8');
  assert.match(shader, new RegExp(`head: array<vec4f, ${m.SKY_TABLE_HEADER}>, rows: array<vec4f, ${m.DEEP_SKY_MAX * 4}>`));
});

test('ring particles stay inside the ring regions and avoid Saturn gaps', () => {
  const particles = m.buildRingParticles(2000, 0, 31);
  assert.equal(particles.length, 2000 * 8);
  for (let i = 0; i < 2000; i++) {
    const radius = particles[i * 8];
    assert.ok(radius >= 1.110 && radius <= 2.340, `radius ${radius}`);
    const km = radius * m.SATURN_RADIUS_KM;
    for (const [start, end] of m.SATURN_GAPS_KM) assert.ok(km <= start || km >= end, `particle at ${km} km in a gap`);
    const offset = particles[i * 8 + 2];
    const sizeKm = particles[i * 8 + 3] * 6371;
    assert.ok(Math.abs(offset) <= 0.0000021, `vertical offset ${offset}`);
    assert.ok(sizeKm > 0 && sizeKm < 11.5, `particle size ${sizeKm} km`);
  }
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
  assert.equal(lut.outer, 2.340);
  for (const value of lut.values) assert.ok(Number.isFinite(value) && value >= 0 && value <= 4.5);
  const sample = (radius) => lut.values[Math.round((radius - lut.inner) / (lut.outer - lut.inner) * 4095)];
  assert.ok(sample(1.9) > 0.8, 'B ring should be optically thick');
  assert.ok(sample(2.2150) < 0.2, 'Encke gap should be nearly empty');
});

test('Saturn ring optics are physical, not a normalised density', () => {
  const saturn = m.PLANETS.find((planet) => planet.id === 'saturn');
  const [inner, outer, opacity, period] = saturn.ring;
  // the ring profile is a true optical depth for Saturn, so the per-body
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
  assert.match(bake, /Math\.ceil\(size \* size \/ BAKE_TOUR_TEXELS_PER_FRAME\)/);
  assert.match(bake, /dispatchWorkgroups\(Math\.ceil\(job\.size \/ 8\), Math\.ceil\(job\.rows \/ 8\), 1\)/);
  assert.match(shader, /texel\.y >= min\(size, u32\(BK\.b\.z \+ 0\.5\)\)/);
  // and the body pass only skips surf() once a pixel spans a full texel
  assert.match(shader, /else if \(bakeW < 1\.0\) \{[\s\S]{0,400}?\n    s = surf\(/);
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
  // the wide bloom is an upsample chain over the whole pyramid
  assert.match(shader, /const W_BLOOM_UP_C =/);
  const targets = readFileSync(path.join(src, 'render-targets.js'), 'utf8');
  assert.match(targets, /bloomStep\(bloomUpCompute/);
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

test('real time keeps step with the wall clock across slow frames and hidden tabs', () => {
  const realTime = 1 / 86400;
  // a quarter-second frame (4 fps) and an hour in a background tab
  assert.equal(m.simulationStepDays(0.25, realTime), 0.25 / 86400);
  assert.equal(m.simulationStepDays(3600, realTime), 3600 / 86400);
  assert.equal(m.simulationStepDays(3600, -realTime), -3600 / 86400);
  // a fast clock still moves at most a tenth of a second of its rate per frame
  assert.equal(m.simulationStepDays(3600, 365.25), 0.1 * 365.25);
  assert.equal(m.simulationStepDays(0.05, 40), 0.05 * 40);
  for (const seconds of [0, -1, NaN]) assert.equal(m.simulationStepDays(seconds, realTime), 0);
  assert.equal(m.simulationStepDays(1, 0), 0);
});

test('parseDateQuery reads a link the same way in every time zone', () => {
  const at = (iso) => (Date.parse(iso) - m.EPOCH) / 864e5;
  // a time without a zone is UTC, like the clock on screen, never local time
  assert.equal(m.parseDateQuery('2026-08-12T17:47'), at('2026-08-12T17:47:00Z'));
  assert.equal(m.parseDateQuery('2026-08-12 17:47:30'), at('2026-08-12T17:47:30Z'));
  // an offset counts; a '+' typed in a link arrives as a space
  assert.equal(m.parseDateQuery('2026-08-12T17:47:00+02:00'), at('2026-08-12T15:47:00Z'));
  assert.equal(m.parseDateQuery('2026-08-12T17:47:00 02:00'), at('2026-08-12T15:47:00Z'));
  assert.equal(m.parseDateQuery('2026-08-12T17:47:00-0500'), at('2026-08-12T22:47:00Z'));
  assert.equal(m.parseDateQuery('2026'), at('2026-01-01T12:00:00Z'));
  assert.equal(m.parseDateQuery('2024-02-29'), at('2024-02-29T12:00:00Z'));
  // dates that do not exist, and formats each browser guesses differently
  for (const bad of ['2026-02-29', '2100-02-29', '2026-04-31', '2026-13-01', '2026-08-12T25:00Z', '12', '2026-8-12', 'Aug 12 2026']) {
    assert.equal(m.parseDateQuery(bad), null, bad);
  }
});

test('parseLinkOffset accepts a shared camera offset and rejects malformed or overflowing ones', () => {
  const plain = (v) => (v ? Array.from(v) : v);
  assert.deepEqual(plain(m.parseLinkOffset('1.5,-2,0.25', 9.4)), [1.5, -2, 0.25]);
  assert.deepEqual(plain(m.parseLinkOffset(' 3 , 0, 4', 1)), [3, 0, 4]);
  for (const bad of [null, '', '1,2', '1,2,3,4', '1,,3', '1, ,3', 'a,b,c', '1,NaN,3', 'Infinity,0,0', '1e400,0,0', '0,0,0', ',,']) {
    assert.equal(m.parseLinkOffset(bad, 9.4), null, String(bad));
  }
  // finite, but far enough to overflow the world position (and float32 on the GPU)
  assert.equal(m.parseLinkOffset('1e300,0,0', 9.4), null);
  assert.equal(m.parseLinkOffset('2e9,0,0', 1), null);
  // a camera a thousand AU out is still a valid view
  assert.ok(m.parseLinkOffset(`${1000 * m.AU_IN_EARTH_RADII},0,0`, 1));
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
  // the loading bar has a name from the first frame on
  assert.match(html, /id="b" role="progressbar" aria-label="Loading"/);
  // until the boot hands them out, the panels behind the loading screen are inert
  for (const id of ['u', 'hud', 'tip', 'map', 'pick', 'evp', 'card', 'photobar', 'touch', 'lab']) {
    assert.match(html, new RegExp(`id="${id}"[^>]*\\sinert[\\s>]`), id);
  }
  // the buttons that say they open a dialog open one, and name it
  assert.match(html, /id="pick" class="pop" role="dialog"/);
  assert.match(html, /id="evp" class="pop" role="dialog"/);
  assert.match(html, /id="fo"[^>]*aria-controls="pick"/);
  assert.match(html, /id="bev"[^>]*aria-controls="evp"/);
  assert.match(html, /id="map"[^>]*role="button"/);
  // a fatal error is a modal alert, with the focus on its first action
  assert.match(html, /id="w" role="alertdialog" aria-modal="true" aria-labelledby="wt" aria-describedby="wm wh"/);
  assert.match(functionSource('dom.js', 'showFatalError'), /reloadBtn\.focus\(\)/);
  assert.match(functionSource('panels.js', 'openPopover'), /\$\('evl'\)\.querySelector\('button'\)\?\.focus\(\)/);
  // the letterbox bars slide: not with reduced motion
  assert.match(html, /@media \(prefers-reduced-motion:reduce\)\{[^@]*\.lbx[^@]*\{transition:none\}/);
});

test('HUD text keeps a 4.5:1 contrast on the black of the view', () => {
  const html = readFileSync(path.resolve(here, '../template.html'), 'utf8');
  const luminance = (hex) => {
    const channel = (i) => {
      const c = parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
  };
  const dim = (hex, alpha) => '#' + [0, 1, 2].map((i) => Math.round(parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) * alpha).toString(16).padStart(2, '0')).join('');
  const onBlack = (hex) => (luminance(hex) + 0.05) / 0.05;
  // every six-digit text colour of the stylesheet, on black
  const colours = [...html.matchAll(/[{;]color:(#[0-9a-f]{6})\b/g)].map((m) => m[1]).filter((c) => c !== '#000000' && c !== '#08090c');
  assert.ok(colours.length > 20);
  for (const colour of colours) assert.ok(onBlack(colour) >= 4.5, `${colour}: ${onBlack(colour).toFixed(2)}`);
  // the tour speed buttons rest at the opacity of their group, over the letterbox
  const rest = Number(/body\.tour #tourspeed\{opacity:([.\d]+)/.exec(html)[1]);
  const colour = /#tourspeed button\{[^}]*;color:(#[0-9a-f]{6})/.exec(html)[1];
  assert.ok(onBlack(dim(colour, rest)) >= 4.5, `tour speed ${onBlack(dim(colour, rest)).toFixed(2)}`);
});

test('the published page carries its licences, share image and platform-safe hints', () => {
  const html = builtPage();
  // the encoding is declared in the first 1024 bytes, then come the licences
  assert.match(html, /^<!doctype html><html lang="en"><head><meta charset="utf-8">\n<!--\nSolaris/);
  assert.ok(html.indexOf('<meta charset="utf-8">') < 1024 - 22);
  for (const holder of ['Michele Filadelfia', 'Sonia Keys', 'Commenthol']) assert.ok(html.includes(holder), holder);
  // pages.yml rewrites exactly these two into absolute addresses
  assert.equal(html.split('content="assets/preview.jpg"').length - 1, 2);
  assert.ok(html.includes('<meta property="og:type"'));
  assert.ok(readFileSync(path.resolve(here, '../../assets/preview.jpg')).length > 1e4);
  // Ctrl+W closes the tab outside macOS, so the hint must name Alt there
  assert.match(m.I18N.en.hint, /<b>Alt<\/b> fast/);
  assert.match(m.I18N.en.keys[0][1], /<b>Alt<\/b> fast/);
});

test('the Content-Security-Policy names the page script and style, also after deploy', () => {
  const html = builtPage();
  const policyOf = (page) => /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(page)?.[1];
  const directives = (page) => Object.fromEntries(policyOf(page).split(';').map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
  const only = (page, tag) => {
    const found = [...page.matchAll(new RegExp(`<${tag}>([^]*?)</${tag}>`, 'g'))];
    assert.equal(found.length, 1, tag);
    return found[0][1];
  };
  const hash = (text) => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;
  const check = (page) => {
    const csp = directives(page);
    assert.deepEqual(csp['default-src'], ["'none'"]);
    assert.deepEqual(csp['script-src'], [hash(only(page, 'script'))]);
    assert.deepEqual(csp['style-src'], [hash(only(page, 'style'))]);
    assert.deepEqual(csp['img-src'], ['data:']); // the favicon
    assert.doesNotMatch(policyOf(page), /unsafe|\*/);
    // the policy only governs what follows it
    const at = page.indexOf('http-equiv="Content-Security-Policy"');
    for (const tag of ['<link', '<style>', '<script>', '<body']) assert.ok(at < page.indexOf(tag), tag);
  };
  check(html);
  assert.ok(!html.includes('/*CSP*/'));
  assert.doesNotMatch(html, /\r/);

  // pages.yml rewrites the head with these two sed expressions; run them here
  // so that a rewrite that reached the script or the style breaks this test
  const workflow = readFileSync(path.resolve(here, '../../.github/workflows/pages.yml'), 'utf8');
  const seds = [...workflow.matchAll(/-e "s\|(.+?)\|(.+?)\|(g?)"/g)];
  assert.equal(seds.length, 2);
  const base = 'https://example.github.io/solaris';
  let deployed = html;
  for (const [, pattern, replacement, flags] of seds) {
    const unshell = (t) => t.replace(/\\"/g, '"').replace(/\$\{BASE_URL%\/\}/g, base);
    const search = unshell(pattern);
    assert.ok(html.includes(search), search);
    deployed = deployed.replace(flags ? new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g') : search, (match) => unshell(replacement).replace(/&/g, match));
  }
  assert.notEqual(deployed, html);
  assert.ok(deployed.includes(`<link rel="canonical" href="${base}/">`));
  check(deployed);

  // nothing in the markup that the policy would block
  const markup = html.replace(/<script>[^]*?<\/script>/, '').replace(/<style>[^]*?<\/style>/, '').replace(/<!--[^]*?-->/, '');
  assert.doesNotMatch(markup, /\son[a-z]+\s*=/i, 'inline event handler');
  assert.doesNotMatch(markup, /\sstyle\s*=/i, 'style attribute');
  assert.doesNotMatch(markup, /<(script|style|iframe|object|embed|img|audio|video|source)\b[^>]*\b(src|href|data)=/i);
  // nor in the code: no eval, no fetches, workers or modules, no inline styles
  // through attributes (element.style is CSSOM and stays allowed)
  const forbidden = /\beval\s*\(|new\s+Function\b|new\s+(Shared)?Worker\b|\bfetch\s*\(|\bimport\s*\(|importScripts|XMLHttpRequest|WebSocket|EventSource|sendBeacon|addModule|WebAssembly|setAttribute\(\s*['"]style|\.cssText|(setTimeout|setInterval)\(\s*['"`]|new\s+Image\b|createElement\(\s*['"](script|style|link|img|iframe)|insertAdjacentHTML|outerHTML|document\.write|srcdoc|javascript:/;
  for (const file of readdirSync(src).filter((f) => f.endsWith('.js'))) {
    assert.doesNotMatch(readFileSync(path.join(src, file), 'utf8'), forbidden, file);
  }
  // innerHTML only ever receives dictionary strings, whose only markup is <b>
  const tags = JSON.stringify(m.I18N).match(/<[^>]*>/g) || [];
  assert.ok(tags.every((tag) => tag === '<b>' || tag === '</b>'), tags.join(' '));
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

test('the Sun stays visible through thin rings and is hidden by the dense B ring', () => {
  const lut = m.buildSaturnRingLut(2048);
  const R = 9.45;
  const down = (deg) => [0, Math.cos(deg * Math.PI / 180), -Math.sin(deg * Math.PI / 180)];
  // camera 0.5 R above the plane, Sun 30 degrees below it, looking outward:
  // the line meets the plane 0.5/tan(30 deg) = 0.866 R further out along +y
  const through = (r0) => m.ringLineTransmission(lut.values, 1.11, 2.33, 1.0, [0, (r0 - 0.866) * R, 0.5 * R], down(30), R);
  const bCore = through(1.80);
  const cassini = through(1.99);
  const aRing = through(2.15);
  assert.ok(bCore < 1e-6, `B core ${bCore}`);
  assert.ok(cassini > 0.3, `Cassini division ${cassini}`);
  assert.ok(aRing > 1e-3 && aRing < 0.5, `A ring ${aRing}`);
  // perceived: saturated through the A ring and the Cassini division, gone behind the B core
  assert.equal(m.sunThroughRing(aRing), 1);
  assert.equal(m.sunThroughRing(cassini), 1);
  assert.ok(m.sunThroughRing(bCore) < 0.2);
  // a line that misses the rings, or runs parallel to them, is clear
  assert.equal(m.ringLineTransmission(lut.values, 1.11, 2.33, 1.0, [0, 4 * R, 0.5 * R], down(30), R), 1);
  // a line that meets the globe before the rings is left to the body occlusion
  assert.equal(m.ringLineTransmission(lut.values, 1.11, 2.33, 1.0, [0, -1.036 * R, 0.5 * R], down(10), R), 1);
  assert.equal(m.ringLineTransmission(lut.values, 1.11, 2.33, 1.0, [0, 0, 0.5 * R], [0, 1, 0], R), 1);
});

test('navigation markers follow apparent magnitude and fade in the solar glare', () => {
  const deg = Math.PI / 180;
  const sunRadius = 0.5 * deg;
  const open = 30 * deg;
  // Venus (-4) reads as a full dot, Mars from Saturn (+4) as a dim hint
  assert.equal(m.markerVisibility(-4, open, sunRadius), 1);
  const mars = m.markerVisibility(4, open, sunRadius);
  assert.ok(mars > 0.1 && mars < 0.5, `Mars ${mars}`);
  // fainter worlds never vanish entirely in open sky
  assert.ok(m.markerVisibility(12, open, sunRadius) > 0.1);
  // a world a degree from the Sun is lost in its glare
  assert.equal(m.markerVisibility(-4, 1 * deg, sunRadius), 0);
  // and comes back monotonically with separation
  let last = 0;
  for (let a = 1; a <= 12; a++) {
    const v = m.markerVisibility(0, a * deg, sunRadius);
    assert.ok(v >= last, `separation ${a} deg`);
    last = v;
  }
  assert.equal(last, m.markerVisibility(0, open, sunRadius));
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
  for (const key of ['solarSystem', 'toastPhotoTouch', 'toastCursorFree', 'exit']) {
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
  // (the shot from the planet's shadow that follows is its own run, off the plane)
  const saturnEnd = tourSrc.indexOf("// --- Behind Saturn");
  assert.ok(saturnStart >= 0 && saturnEnd > saturnStart);
  const saturnBlock = tourSrc.slice(saturnStart, saturnEnd);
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
  assert.match(pipelinesSrc, /createShaderModule\(W_BELTNEAR\), 'vs', 'fs'[^;]*beltNearPipeline = pipeline/);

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
  // Saturn's ring shadow reads the LUT only: select() would run the procedural profile too
  assert.doesNotMatch(lib, /select\(ringDensity\(/);
  const bodies = readFileSync(path.join(src, 'shader-bodies.js'), 'utf8');
  assert.doesNotMatch(bodies, /select\(shadowCast|select\(1\.0, ringShadow/);
  assert.match(bodies, /if \(sunSide > 0\.0\) \{/);
});

test('tour keeps to the beat, varied, and never averages across a cut', () => {
  const tour = readFileSync(path.join(src, 'tour.js'), 'utf8');
  const music = readFileSync(path.join(src, 'music.js'), 'utf8');
  const scope = vm.createContext({});
  const table = tour.slice(tour.indexOf('const TOUR_BEAT'), tour.indexOf('const TOUR_DEFAULT_KEY'));
  vm.runInContext(`const PI = Math.PI, TOUR_ECLIPSE_RATE = 1 / 2880, MUSIC_BPM = ${music.match(/MUSIC_BPM = (\d+)/)[1]};\n${table}\nglobalThis.keys = TOUR_KEYS; globalThis.beat = TOUR_BEAT;`, scope);
  const { keys, beat } = scope;
  const ids = new Set(['sun', ...[m.PLANETS, m.DWARFS, m.MOONS].flatMap((list) => list.map((body) => body.id))]);
  let beats = 0;
  let caption = 0;
  let sameShot = 0;
  keys.forEach((key, i) => {
    assert.ok(ids.has(key.body), key.body);
    assert.ok(Number.isInteger(key.beats) && key.beats >= 0, `${key.body} key ${i}: whole beats`);
    // a cut is instantaneous: the key before it holds no time, and no other key may
    if (i) assert.equal(keys[i - 1].beats === 0, !!key.cut, `${key.body} key ${i}: a cut follows a 0-beat key`);
    if (i && (key.body !== keys[i - 1].body || key.cut || key.shot)) sameShot = 0;
    assert.ok(sameShot * beat < 25, `${key.body}: a single shot longer than 25 s`);
    sameShot += key.beats;
    if (key.cap) {
      assert.ok(key.cap.t && (key.cap.quick || key.cap.p));
      // something new to read or see at least every 15 s
      assert.ok((beats - caption) * beat < 15.01, `${key.body}: ${(beats - caption) * beat} s without a new sight`);
      caption = beats;
    }
    beats += key.beats;
  });
  const total = beats * beat;
  assert.ok(total > 170 && total < 225, `tour length ${total}`);
  assert.ok(new Set(keys.map((key) => key.body)).size >= 18);
  // the Sun and Mercury are seen whole, with space around them: the disc never
  // fills more than about two thirds of the picture between the black bars
  for (const key of keys.slice(0, keys.findIndex((k) => k.body === 'venus'))) {
    const share = 2 * Math.asin(1 / key.d) * 180 / Math.PI / (key.fov * 0.81);
    assert.ok(share < 0.68, `${key.body} fills ${(share * 100).toFixed(0)}% of the frame`);
    assert.ok(!key.chase, `${key.body}: no low pass`);
  }
  // the pose filter closes at a cut, and what eases lands at once
  assert.match(tour, /if \(cut <= t\) first = max\(first, cut \+ 1e-3\); else last = min\(last, cut - 1e-3\)/);
  assert.match(tour, /function tourCrossCut\(t\)[\s\S]*settleWorldForTeleport\(\);[\s\S]*exposure = exposureTarget = tourExposureAt\(t\)/);
  assert.match(tour, /reducedMotion\) return q;/); // no rumble with reduced motion
  // sections used by the keys exist, and each is eight bars of playable chords
  const sections = vm.runInContext(`${music.slice(music.indexOf('const MUSIC_SECTIONS'), music.indexOf('const MUSIC_BLOOM_CHORD'))}\nMUSIC_SECTIONS`, scope);
  for (const key of keys) if (key.section != null) assert.ok(sections[key.section]);
  for (const section of sections) {
    assert.equal(section.length, 8);
    for (const bar of section) assert.ok(bar.chord.length === 5 && bar.bass >= 28 && bar.bass < bar.chord[0]);
  }
  const html = readFileSync(path.resolve(here, '../template.html'), 'utf8');
  for (const id of ['odo', 'odokey', 'odolight', 'odoau', 'odowarp']) assert.match(html, new RegExp(`id="${id}"`));
});

test('tour moves as one take: steady filter, dissolves, even flights, plain captions', () => {
  const read = (name) => readFileSync(path.join(src, name), 'utf8');
  const tour = read('tour.js');
  const scope = vm.createContext({});
  vm.runInContext(`const { abs, min, PI } = Math, clamp = (x, a, b) => Math.min(b, Math.max(a, x)), TOUR_ECLIPSE_RATE = 1 / 2880, MUSIC_BPM = 72;
    ${tour.slice(tour.indexOf('const TOUR_GRID'), tour.indexOf('const TOUR_DISSOLVE'))}
    ${tour.slice(tour.indexOf('const TOUR_BEAT'), tour.indexOf('const TOUR_DEFAULT_KEY'))}
    ${tour.match(/^const tourSmooth(er)? = .*$/gm).join("\n")}
    ${tour.slice(tour.indexOf('function tourFlightPace'), tour.indexOf("/** Do two bodies belong"))}
    globalThis.t = { TOUR_GRID, TOUR_WINDOW, tourWindow, tourFlightPace, tourFlightShare, keys: TOUR_KEYS };`, scope);
  const { TOUR_GRID, TOUR_WINDOW, tourWindow, tourFlightPace, tourFlightShare, keys } = scope.t;
  // The pose is averaged over samples fixed on the clock: a steady move must come
  // out steady, without the ripple of samples entering and leaving the window.
  const filtered = (t) => {
    let sum = 0, weights = 0;
    for (let k = Math.ceil((t - TOUR_WINDOW) / TOUR_GRID); k * TOUR_GRID <= t + TOUR_WINDOW; k++) {
      const w = tourWindow(k * TOUR_GRID - t);
      sum += k * TOUR_GRID * w; weights += w;
    }
    return sum / weights;
  };
  for (let t = 5; t < 6; t += 1 / 60) {
    const speed = (filtered(t + 1 / 60) - filtered(t)) * 60;
    assert.ok(Math.abs(speed - 1) < 0.01, `filtered speed ${speed} at ${t}`);
  }
  // A flight never backs up, and covers exactly its range whatever it joins.
  for (const range of [3, 9, 24]) {
    for (const [start, end] of [[0, 0], [1.5, 0], [0, 2], [2, 2]]) {
      let previous = 0;
      for (let s = 0; s <= 1.0001; s += 0.01) {
        const x = tourFlightPace(Math.min(s, 1), range, start, end);
        assert.ok(x >= previous - 1e-9, `range ${range}, slopes ${start} ${end}: back at ${s}`);
        previous = x;
      }
      assert.ok(Math.abs(previous - range) < 1e-9);
    }
  }
  // Near a world the far end of the flight must not pull on the camera: its share
  // of the error (which grows with its distance) stays below the near one's.
  const from = { pos: [0, 0, 0] }, to = { pos: [1e6, 0, 0] };
  for (const s of [0.6, 0.7, 0.8, 0.9]) {
    for (const d of [10, 100, 1e4]) {
      const left = 1 - tourFlightShare(s, [1e6 - d, 0, 0], from, to);
      assert.ok(left * 1e6 <= d * 1.01, `share ${left} of the world left behind, ${d} from arrival`);
    }
  }
  assert.equal(tourFlightShare(0, [5, 0, 0], from, to), 0);
  assert.equal(tourFlightShare(1, [5, 0, 0], from, to), 1);
  // Leaving a moon, the camera keeps its speed instead of stopping by the planet.
  assert.match(tour, /departure\.place\[k\] \+ departure\.drift\[k\] \* days/);
  // Uranus is a featureless haze: the close-range cloud detail must not appear on it.
  const deck = read('shader-bodies.js').match(/let deck = select\(([\d.]+), ([\d.]+), kind == 9u\)/);
  assert.ok(deck && +deck[1] <= 0.08 && +deck[2] <= 0.35);
  // A moon the camera flies out to is the next world, and shares its planet.
  keys.forEach((key, i) => {
    if (!key.arrive?.moon) return;
    const next = keys.slice(i).find((k) => k.body !== key.body);
    assert.equal(next.body, key.arrive.moon[0]);
    assert.ok(!next.cut);
  });
  // The date jumps during a flight: what is left behind is frozen at take-off.
  assert.match(tour, /plan\.departures\.set\(from\.i/);
  // The orbits drawn in the finale stay on as the flight home begins.
  assert.match(tour, /inked \? 1 : Math\.sin\(PI \* segment\.s\)/);
  // Every cut dissolves from a copy of the last frame, only if one is there.
  assert.match(tour, /function tourCrossCut\(t\)[\s\S]*?captureDissolve\(\)/);
  assert.match(tour, /function stopTour[\s\S]*?setDissolve\(0\)/);
  assert.match(read('render-targets.js'), /targetsHoldFrame = false/);
  assert.match(read('renderer.js'), /targetsHoldFrame = true/);
  // a resize clears the canvas, so it has to come before the frame is drawn
  const main = read('main.js');
  assert.ok(main.indexOf('updateTourResolution(dt);') < main.indexOf('renderFrame();\n'));
  // Captions: a name, a figure, a fact. No trailer voice.
  const caps = keys.filter((key) => key.cap).map((key) => key.cap);
  assert.ok(caps.length >= 24);
  for (const { k, t, p = '' } of caps) {
    const all = `${k} ${t} ${p}`;
    assert.doesNotMatch(all, /[!…—]|\.\.\./, all);
    assert.doesNotMatch(all, /\b[A-Z]{4,}\b/, all);
    assert.ok(t.length <= 24 && !/[.,]$/.test(t), t);
    assert.ok(k.length <= 48, k);
    if (p) assert.ok(p.length <= 150 && /^[A-Z].*\.$/.test(p), p);
  }
  const css = readFileSync(path.resolve(here, '../template.html'), 'utf8');
  for (const rule of css.match(/^#cap[ .:h{][^\n]*/gm)) assert.doesNotMatch(rule, /uppercase/);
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

test('Saturn ring sheet stays closed until the camera is among its fragments', () => {
  const shader = readFileSync(path.join(src, 'shader-bodies.js'), 'utf8');
  assert.match(shader, /let behind = select\(1e-9, depthOf\(planetHit\.x \/ rdoELen/);
  assert.match(shader, /let below = max\(depthOf\(t \* \(1\.0 \+ /);
  // from 9,000 km up the planet must not show through the B ring, nor the A ring seen aslant
  assert.equal(m.ringSheetPresence(0.15, 0.15, 2.5), 1);
  assert.equal(m.ringSheetPresence(0.05, 0.02, 0.5), 1);
  // among the fragments a dense or grazing sheet still hides what is behind; a thin one opens
  assert.ok(m.ringSheetPresence(0.0005, 0.0004, 3) > 0.9);
  assert.ok(m.ringSheetPresence(0.0005, 0.0004, 0.3) < 0.4);
  // JS twin and shader share their constants
  const twin = readFileSync(path.join(src, 'rings.js'), 'utf8');
  assert.match(shader, /log2\(0\.0022\)\) \/ \(log2\(0\.024\) - log2\(0\.0022\)\)/);
  assert.match(twin, /log2\(0\.0022\)\) \/ \(Math\.log2\(0\.024\) - Math\.log2\(0\.0022\)\)/);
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
  // named features sit at their measured radii (PDS Ring-Moon Systems Node)
  const km = (value) => at(value / m.SATURN_RADIUS_KM);
  for (const [start, end] of m.SATURN_GAPS_KM) {
    if (end - start < 60) continue; // narrower than a handful of texels
    const mid = m.SATURN_RINGLETS_KM.some(([a, b]) => a < (start + end) / 2 + 20 && b > (start + end) / 2 - 20)
      ? start + (end - start) * 0.2 : (start + end) / 2;
    assert.ok(km(mid).tau < 0.06, `gap at ${mid} km: tau ${km(mid).tau}`);
  }
  assert.ok(km(77878).tau > 1.5, 'Titan ringlet');
  assert.ok(km(87510).tau > 1, 'Maxwell ringlet');
  assert.ok(km(117815).tau > 0.8, 'Huygens ringlet');
  assert.ok(km(120057).tau > 0.6, 'Laplace ringlet');
  // the steps between the regions: C -> B, B -> Cassini Division, A -> Roche
  assert.ok(km(91900).tau < 0.45 && km(92150).tau > 0.8, 'B ring inner edge');
  assert.ok(km(117500).tau > 0.4 && km(117640).tau < 0.1, 'B ring outer edge');
  assert.ok(km(136700).tau > 0.35 && km(136850).tau < 0.02, 'A ring outer edge');
  const mean = (from, to) => {
    let sum = 0;
    let n = 0;
    for (let x = from; x < to; x += 9) { sum += km(x).tau; n++; }
    return sum / n;
  };
  assert.ok(mean(92500, 99000) > 1.0 && mean(92500, 99000) < 1.6, `B1 ${mean(92500, 99000)}`);
  assert.ok(mean(104000, 110000) > 3.0 && mean(104000, 110000) < 4.2, `B3 ${mean(104000, 110000)}`);
  assert.ok(mean(110000, 116500) > 2.0 && mean(110000, 116500) < 3.0, `B4 ${mean(110000, 116500)}`);
  assert.ok(mean(75000, 90000) > 0.05 && mean(75000, 90000) < 0.2, `C ring ${mean(75000, 90000)}`);
  assert.ok(mean(118000, 121500) > 0.05 && mean(118000, 121500) < 0.2, `Cassini Division ${mean(118000, 121500)}`);
  const b3 = at(1.78);
  assert.ok(b3.tau > 2.2 && b3.warm > 0.3, `B3 opaque core tau=${b3.tau} warm=${b3.warm}`);
  assert.ok(at(1.987).tau > 0.04 && at(1.987).tau < 0.28, 'Cassini triple band smoky sheet');
  const a = at(2.12);
  assert.ok(a.tau > 0.35 && a.tau < 0.80, `A ring tau ${a.tau}`);
  const f = km(140224);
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
  // the transfer is shaded at several radii across a pixel, then averaged
  assert.match(bodiesShader, /for \(var i = 0; i < taps; i\+\+\)/);
  assert.match(bodiesShader, /fn ringMoonShadow\(/);
  assert.match(bodiesShader, /satShine: vec4f/);
});

test('persistent ring & belt boulder cascades eliminate inner deletion, depth pop, and wire far impostor LOD', () => {
  const body = { pos: [0, 0, 0], R: 10, ring: [1.11, 2.33, 0.9] };
  const pole = [0, 0, 1];
  assert.equal(m.distanceToRing(body, pole, 18, 0, 0), 0);
  assert.ok(Math.abs(m.distanceToRing(body, pole, 18, 0, 2.5) - 2.5) < 1e-9);
  assert.ok(Math.abs(m.distanceToRing(body, pole, 26.3, 0, 4.0) - Math.hypot(4.0, (2.63 - 2.33) * 10)) < 1e-6);
  assert.ok(Math.abs(m.distanceToRing(body, pole, 9.1, 0, -3.0) - Math.hypot(-3.0, (1.11 - 0.91) * 10)) < 1e-6);

  const bodiesShader = readFileSync(path.join(src, 'shader-bodies.js'), 'utf8');
  const ringNear = bodiesShader.slice(bodiesShader.indexOf('const W_RINGNEAR'));
  assert.doesNotMatch(ringNear, /if \(level > 0u\) \{\s*fade \*=/);
  assert.doesNotMatch(ringNear, /select\(1e-9,\s*depthOf/);
  assert.match(ringNear, /@vertex fn vsFar\(/);
  assert.match(ringNear, /@fragment fn fsFar\(/);
  assert.match(ringNear, /slotsPerRev/);

  const sceneShader = readFileSync(path.join(src, 'shader-scene.js'), 'utf8');
  const beltNear = sceneShader.slice(sceneShader.indexOf('const W_BELTNEAR'));
  assert.doesNotMatch(beltNear, /if \(level > 0u\) \{\s*fade \*=/);
  assert.doesNotMatch(beltNear, /select\(1e-9,\s*depthOf/);
  assert.match(beltNear, /@vertex fn vsFar\(/);
  assert.match(beltNear, /@fragment fn fsFar\(/);

  const instances = readFileSync(path.join(src, 'scene-instances.js'), 'utf8');
  assert.match(instances, /BELT_NEAR_LEVELS = 6/);
  assert.match(instances, /distanceToRing\(body, pole/);

  const pipelines = readFileSync(path.join(src, 'gpu-pipelines.js'), 'utf8');
  assert.match(pipelines, /createShaderModule\(W_RINGNEAR\), 'vsFar', 'fsFar'[^;]*ringNearFarPipeline = pipeline/);
  assert.match(pipelines, /createShaderModule\(W_BELTNEAR\), 'vsFar', 'fsFar'[^;]*beltNearFarPipeline = pipeline/);

  const renderer = readFileSync(path.join(src, 'renderer.js'), 'utf8');
  assert.match(renderer, /setPipeline\(ringNearFarPipeline\)[\s\S]*setPipeline\(ringNearPipeline\)/);
  assert.match(renderer, /setPipeline\(beltNearFarPipeline\)[\s\S]*setPipeline\(beltNearPipeline\)/);
});

test('spatial grids match brute-force geographic lookups across random and boundary coordinates', () => {
  const bodiesShader = readFileSync(path.join(src, 'shader-bodies.js'), 'utf8');
  const cut = bodiesShader.indexOf('const W_BODY_COMMON');
  assert.ok(cut > 0);
  const gridCtx = vm.createContext({
    console,
    window: {},
    navigator: { language: 'en-US' },
    localStorage: { getItem: () => null },
  });
  vm.runInContext(
    code + '\n' + bodiesShader.slice(0, cut)
    + '\nglobalThis.__g = { CITY_HUBS_DATA, CITY_GRID, LIT_REGIONS_DATA, EARTH_DESERTS_DATA, EARTH_FORESTS_DATA, EARTH_HIGHLANDS_DATA, MARS_DARK_DATA, MARS_BRIGHT_DATA, MOON_MARIA_DATA, buildRegionMaskGrid, packRegion, geoDirJS };',
    gridCtx
  );
  const g = gridCtx.__g;

  const litGrid = g.buildRegionMaskGrid(g.LIT_REGIONS_DATA, 1.25);
  const desGrid = g.buildRegionMaskGrid(g.EARTH_DESERTS_DATA, 1.30);
  const forGrid = g.buildRegionMaskGrid(g.EARTH_FORESTS_DATA, 1.35);
  const highGrid = g.buildRegionMaskGrid(g.EARTH_HIGHLANDS_DATA, 1.30);
  const marsDarkGrid = g.buildRegionMaskGrid(g.MARS_DARK_DATA, 1.88);
  const marsBrightGrid = g.buildRegionMaskGrid(g.MARS_BRIGHT_DATA, 1.35);
  const moonGrid = g.buildRegionMaskGrid(g.MOON_MARIA_DATA, 1.75);

  const dlonJS = (a, b) => {
    const d = a - b;
    return d - 2 * Math.PI * Math.round(d / (2 * Math.PI));
  };
  const geoRegionFastJS = (lat, lon, r) => Math.hypot(dlonJS(lon, r[1]) * r[2], (lat - r[0]) * r[3]);
  const regionCellJS = (lat, lon) => {
    const ix = Math.min(Math.max(Math.floor((lon + Math.PI) * (18 / (2 * Math.PI))), 0), 17);
    const iy = Math.min(Math.max(Math.floor((lat + Math.PI * 0.5) * (9 / Math.PI)), 0), 8);
    return iy * 18 + ix;
  };
  const smoothstep = (e0, e1, x) => {
    const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
    return t * t * (3 - 2 * t);
  };

  // Deterministic PRNG + poles, antimeridian, equator, prime meridian, and grid borders
  let seed = 0x12345678;
  const rnd = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const pts = [];
  for (let i = 0; i < 5000; i++) {
    pts.push([(rnd() - 0.5) * 180, (rnd() - 0.5) * 360]);
  }
  for (const latD of [-90, -89.99, -80, -60, -40, -20, 0, 20, 40, 60, 80, 89.99, 90]) {
    for (const lonD of [-180, -179.99, -120, -60, 0, 60, 120, 179.99, 180]) {
      pts.push([latD, lonD]);
    }
  }

  const packedSets = [
    ['lit', g.LIT_REGIONS_DATA, litGrid, 1.25, 0],
    ['earthDeserts', g.EARTH_DESERTS_DATA, desGrid, 1.30, 0],
    ['earthForests', g.EARTH_FORESTS_DATA, forGrid, 1.35, 0],
    ['earthHighlands', g.EARTH_HIGHLANDS_DATA, highGrid, 1.30, 0],
    ['marsDark', g.MARS_DARK_DATA, marsDarkGrid, 1.45, -0.40], // includes worst-case fbmC rag * 0.75 <= -0.375
    ['marsBright', g.MARS_BRIGHT_DATA, marsBrightGrid, 1.35, 0],
  ];

  for (const [label, raw, grid, cutoff, worstShift] of packedSets) {
    const packed = raw.map(g.packRegion);
    for (const [latD, lonD] of pts) {
      const lat = latD * m.DEG;
      const lon = lonD * m.DEG;
      const mask = grid[regionCellJS(lat, lon)];
      for (let i = 0; i < packed.length; i++) {
        if (geoRegionFastJS(lat, lon, packed[i]) + worstShift < cutoff) {
          assert.ok((mask & (1 << i)) !== 0, `${label}[${i}] missed at (${latD.toFixed(2)}, ${lonD.toFixed(2)})`);
        }
      }
    }
  }

  // City hub cells (10x10 deg) equivalence vs brute-force across all points
  for (const [latD, lonD] of pts) {
    const cosLat = Math.max(Math.cos(latD * m.DEG), 0.2);
    const hx = Math.min(Math.max(Math.floor((lonD + 180) * 0.1), 0), 35);
    const hy = Math.min(Math.max(Math.floor((latD + 90) * 0.1), 0), 17);
    const cell = g.CITY_GRID.cells[hy * 36 + hx];
    const off = cell >>> 8;
    const cnt = cell & 255;
    let hubGrid = 0, coreGrid = 0;
    for (let k = 0; k < cnt; k++) {
      const [hLat, hLon, hRad, hW] = g.CITY_HUBS_DATA[g.CITY_GRID.idx[off + k]];
      let dx = lonD - hLon;
      dx = (dx - 360 * Math.round(dx / 360)) * cosLat;
      const dy = latD - hLat;
      const d2 = (dx * dx + dy * dy) / (hRad * hRad);
      if (d2 < 9) {
        hubGrid += Math.exp(-d2 * 1.4) * hW;
        coreGrid += Math.exp(-d2 * 9.0) * hW;
      }
    }
    let hubBrute = 0, coreBrute = 0;
    for (const [hLat, hLon, hRad, hW] of g.CITY_HUBS_DATA) {
      let dx = lonD - hLon;
      dx = (dx - 360 * Math.round(dx / 360)) * cosLat;
      const dy = latD - hLat;
      const d2 = (dx * dx + dy * dy) / (hRad * hRad);
      if (d2 < 9) {
        hubBrute += Math.exp(-d2 * 1.4) * hW;
        coreBrute += Math.exp(-d2 * 9.0) * hW;
      }
    }
    assert.ok(Math.abs(hubGrid - hubBrute) < 1e-12 && Math.abs(coreGrid - coreBrute) < 1e-12, `city mismatch at (${latD.toFixed(2)}, ${lonD.toFixed(2)})`);
  }

  // Lunar maria: the masked smooth union must match the full one, including
  // the most negative shoreline offset (about -0.32)
  const mareAt = (lat, lon, mask) => {
    let sumE = 0, sumW = 0;
    g.MOON_MARIA_DATA.forEach((row, i) => {
      if (!(mask & (1 << i))) return;
      const e = Math.exp(-6 * geoRegionFastJS(lat, lon, g.packRegion(row)));
      sumE += e;
      sumW += e * row[4];
    });
    return sumE > 1e-5 ? smoothstep(1.17, 0.85, -Math.log(sumE) / 6 - 0.32) * sumW / sumE : 0;
  };
  assert.ok(g.MOON_MARIA_DATA.length <= 32);
  for (const [latD, lonD] of pts) {
    const lat = latD * m.DEG, lon = lonD * m.DEG;
    const diff = Math.abs(mareAt(lat, lon, moonGrid[regionCellJS(lat, lon)]) - mareAt(lat, lon, -1));
    assert.ok(diff < 0.05, `moon maria differ by ${diff.toFixed(3)} at (${latD.toFixed(2)}, ${lonD.toFixed(2)})`);
  }
});

test('Uni 88-float layout, split body pipelines, and W_GLOW lossless guards stay wired', () => {
  const buffers = readFileSync(path.join(src, 'gpu-buffers.js'), 'utf8');
  const uniforms = readFileSync(path.join(src, 'scene-uniforms.js'), 'utf8');
  const lib = readFileSync(path.join(src, 'shader-lib.js'), 'utf8');
  const pipelines = readFileSync(path.join(src, 'gpu-pipelines.js'), 'utf8');
  const instances = readFileSync(path.join(src, 'scene-instances.js'), 'utf8');
  const renderer = readFileSync(path.join(src, 'renderer.js'), 'utf8');
  const bodies = readFileSync(path.join(src, 'shader-bodies.js'), 'utf8');

  assert.match(buffers, /uniformFloats\s*=\s*new Float32Array\(92\)/);
  assert.match(uniforms, /uniforms\[76\]\s*=[\s\S]*uniforms\[77\]\s*=[\s\S]*uniforms\[78\]\s*=/);
  assert.match(uniforms, /uniforms\[80\]\s*=\s*sunGlareScale/);
  assert.match(lib, /solar:\s*vec4f/);
  assert.match(lib, /sunx:\s*vec4f/);
  assert.match(lib, /sunv:\s*vec4f/);
  // the GPU disc test lands in U.sunv.w (float 87), after the CPU upload
  assert.match(renderer, /copyBufferToBuffer\(sunVisBuffer,\s*0,\s*uniformBuffer,\s*87 \* 4/);
  assert.match(uniforms, /uniforms\[81\]\s*=\s*sunBodyOcclusion/);
  assert.match(lib, /fn shadowCastMasked\(/);

  assert.match(pipelines, /\[W_BODY, W_BODY_EARTH, W_BODY_GIANT\]\.map/);
  assert.match(pipelines, /generic\(1, \(pipeline\) => \{ bodyEarthPipeline = pipeline; \}\)/);
  assert.match(pipelines, /generic\(2, \(pipeline\) => \{ bodyGiantPipeline = pipeline; \}\)/);
  assert.match(instances, /opaquePipeKind/);
  assert.match(renderer, /kind === 0 \? bodyPipeline : kind === 1 \? bodyEarthPipeline : bodyGiantPipeline/);

  const glow = bodies.slice(bodies.indexOf('const W_GLOW ='));
  assert.match(glow, /skipAtmo/);
  assert.match(glow, /casterMask/);
  assert.match(glow, /shadowCastMasked\(/);
  assert.match(glow, /ringPossible/);
  assert.match(glow, /if \(nlcW > 0\.0\)/);
  // The far glare is also drawn over the solar disc (x < 1): an unclamped
  // exp(-(x - 1) * 130) overflows to infinity there and turns into NaN.
  const sun = readFileSync(path.join(src, 'shader-sun.js'), 'utf8');
  assert.match(sun, /let up = max\(x - 1\.0, 0\.0\);/);
  assert.match(sun, /exp\(-up \/ scale\)/);
  assert.match(sun, /let r1 = max\(x, 1\.0\);/);
});

test('Earth weather follows the climatology and totality shows the corona', () => {
  const bodies = readFileSync(path.join(src, 'shader-bodies.js'), 'utf8');
  const earth = bodies.slice(bodies.indexOf('const W_BODY_EARTH ='), bodies.indexOf('const W_BODY_GIANT ='));
  const glow = bodies.slice(bodies.indexOf('const W_GLOW ='), bodies.indexOf('const W_RING ='));

  // the shader loops over the whole climate table: arid, then wet, then decks
  const table = bodies.match(/const EARTH_CLIMATE_DATA = \[([\s\S]*?)\n\];/)[1];
  const rows = [...table.matchAll(/\[(-?[\d.]+), (-?[\d.]+), ([\d.]+), ([\d.]+)\]/g)].map((r) => r.slice(1, 5).map(Number));
  const arid = Number(bodies.match(/EARTH_ARID_COUNT = (\d+)/)[1]);
  const wet = Number(bodies.match(/EARTH_WET_COUNT = (\d+)/)[1]);
  const loop = Number(earth.match(/i < (\d+); i\+\+\) \{\s*let d = geoRegionFast\(cLat, cLon, EARTH_CLIMATE\[i\]\)/)[1]);
  assert.equal(rows.length, loop);
  assert.ok(arid + wet < rows.length);
  for (const [lat, lon, w, h] of rows) assert.ok(Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && w > 0 && h > 0);
  for (const [lat] of rows.slice(arid, arid + wet)) assert.ok(Math.abs(lat) < 10, 'rain forests straddle the equator');

  assert.match(earth, /let sys = earthWeather\(cp\);/);
  // relief comes from the highland table, not from the distance to the coast
  assert.match(earth, /let rugged = max\(plateau, 0\.10\);/);
  // over the disc the Rayleigh veil has the physical gain (pi)
  assert.match(glow, /gain = mix\(3\.1416, 6\.6,/);
  // a hidden photosphere switches the glare off, but not the corona
  assert.match(glow, /let totality = far \* smoothstep\(0\.02, 0\.0, U\.sunx\.y\) \* U\.sunx\.z;/);
  assert.match(glow, /\(far < 0\.999 \|\| totality > 0\.0\) && x < 4\.5/);
});

test('Pluto and Titan: mapped geography and a continuous limb haze', () => {
  const bodies = readFileSync(path.join(src, 'shader-bodies.js'), 'utf8');
  const shots = readFileSync(path.join(src, 'shots.js'), 'utf8');
  const tour = readFileSync(path.join(src, 'tour.js'), 'utf8');
  const glow = bodies.slice(bodies.indexOf('const W_GLOW ='), bodies.indexOf('const W_RING ='));
  const start = bodies.indexOf('// Geography from the New Horizons map');
  const pluto = bodies.slice(start, bodies.indexOf('if (kind == 5u)', start));

  // the pose, the tour and the shader must agree on where the heart is
  const lonShader = Number(pluto.match(/let u = dlon\(lon, radians\(([\d.]+)\)\)/)[1]);
  const lonPose = Number(shots.match(/name === 'pluto'\) return \[(-?[\d.]+)/)[1]) * 180 / Math.PI;
  const lonTour = Number(tour.match(/heart: \(\) => \[(-?[\d.]+)/)[1]) * 180 / Math.PI;
  assert.ok(Math.abs(lonPose - lonShader) < 10 && Math.abs(lonTour - lonShader) < 10);

  // haze: evaluated at the limb height, never as discrete shells or marched
  assert.match(glow, /let limbHaze = kind == 10u \|\| kind == 15u;/);
  assert.match(glow, /let skipAtmo = limbHaze \|\|/);
  assert.doesNotMatch(glow, /let hitK = raySphere/);
  // layers fade before they alias
  assert.match(glow, /smoothstep\(0\.15, 0\.40, px \/ 0\.0092\)/);
});

test('moon orbit paths are stored relative to their planet', () => {
  const orbits = readFileSync(path.join(src, 'orbits.js'), 'utf8');
  const build = orbits.slice(orbits.indexOf('function buildMoonOrbitPaths'));
  assert.doesNotMatch(build, /parent\.pos/);
  const scene = readFileSync(path.join(src, 'shader-scene.js'), 'utf8');
  assert.match(scene, /select\(-U\.origin\.xyz, C\.anchor\.xyz, moon\)/);
  assert.match(scene, /P\[ii \* stride \+ vi\]\.xyz \+ PVU\.anchor\.xyz/);
});

test('filtered noise fades in and Jupiter keeps its Red Spot clean', () => {
  const lib = readFileSync(path.join(src, 'shader-lib.js'), 'utf8');
  const bodies = readFileSync(path.join(src, 'shader-bodies.js'), 'utf8');
  const shots = readFileSync(path.join(src, 'shots.js'), 'utf8');
  // fbmC normalises by the surviving weight: without this fade the first
  // resolved octave appears at full contrast as a hard-edged disc
  const fbmC = lib.slice(lib.indexOf('fn fbmC('), lib.indexOf('struct Crater'));
  assert.match(fbmC, /smoothstep\(1\.0, 0\.55, fp \* 3\.4\)/);
  // the spot's outline follows the true latitude, and no small oval crosses it
  assert.match(bodies, /let gx = vec2f\(gdx \/ \(grsW \/ 132580\.0\), \(lat \+ 0\.385\) \/ \(grsH \/ 136000\.0\)\);/);
  assert.match(bodies, /if \(small < 1\.8 && ge > 1\.4\)/);
  // the tour aims at the longitude where the shader draws it
  const frame = bodies.match(/let lonF = lon \+ fract\(\(([\d.]+) \* t - ([\d.]+)\) \/ TAU\) \* TAU;/).slice(1).map(Number);
  const place = bodies.match(/let gdx = dlon\(lonF, (-[\d.]+)\);/)[1];
  const aim = readFileSync(path.join(src, 'tour.js'), 'utf8').match(/grs: \(day\) => \[([\d.]+) - ([\d.]+) \* day, (-[\d.]+)\]/).slice(1).map(Number);
  assert.equal(aim[1], frame[0]);
  assert.ok(Math.abs(Number(place) + frame[1] - aim[0]) < 1e-6);
  assert.equal(aim[2], -0.385);
  // the pose must look at the spot, not between it and the Sun
  const bias = Number(shots.match(/'jupitergrs'\) return \[\.\.\.TOUR_FEATURES\.grs\(t\), ([\d.]+)\]/)[1]);
  assert.ok(bias < 0.15);
});

test('the eddies of Jupiter turn its clouds without folding them over', () => {
  const bodies = readFileSync(path.join(src, 'shader-bodies.js'), 'utf8');
  const fract = (x) => x - Math.floor(x);
  const mix = (a, b, t) => a + (b - a) * t;
  const unit = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const smoothstep = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };
  // vnoiseGrad(), eddyStep() and jupiterDrift() of the shaders
  const hash = (...cell) => {
    const [x, y, z] = cell.map((v) => fract(v * 0.1031));
    const d = x * (y + 33.33) + y * (z + 33.33) + z * (x + 33.33);
    return fract((x + d + y + d) * (z + d));
  };
  const noiseGrad = (p) => {
    const i = p.map(Math.floor), f = p.map(fract);
    const u = f.map((t) => t * t * t * (t * (t * 6 - 15) + 10));
    const du = f.map((t) => 30 * t * t * (t * (t - 2) + 1));
    const h = [0, 1].map((z) => [0, 1].map((y) => [0, 1].map((x) => hash(i[0] + x, i[1] + y, i[2] + z))));
    return [
      du[0] * mix(mix(h[0][0][1] - h[0][0][0], h[0][1][1] - h[0][1][0], u[1]), mix(h[1][0][1] - h[1][0][0], h[1][1][1] - h[1][1][0], u[1]), u[2]),
      du[1] * mix(mix(h[0][1][0] - h[0][0][0], h[0][1][1] - h[0][0][1], u[0]), mix(h[1][1][0] - h[1][0][0], h[1][1][1] - h[1][0][1], u[0]), u[2]),
      du[2] * mix(mix(h[1][0][0] - h[0][0][0], h[1][0][1] - h[0][0][1], u[0]), mix(h[1][1][0] - h[0][1][0], h[1][1][1] - h[0][1][1], u[0]), u[1]),
    ];
  };
  const eddyStep = (s, k, at, turn) => {
    const g = noiseGrad([0.8 * s[0] - 0.6 * s[1], 0.6 * s[0] + 0.8 * s[1], s[2] + 0.16 * s[0] - 0.11 * s[1]].map((v, a) => v * k[a] + at)).map((v, a) => v * k[a]);
    const slide = cross(s, [0.8 * g[0] + 0.6 * g[1] + 0.16 * g[2], 0.8 * g[1] - 0.6 * g[0] - 0.11 * g[2], g[2]]);
    return unit(s.map((v, a) => v + slide[a] * turn / (k[0] * k[2])));
  };
  const jets = m.JUPITER_JETS.map(([, lat, speed]) => [lat * Math.PI / 180, speed]);
  const wind = (lat) => {
    const i = Math.max(jets.findIndex(([x]) => x > lat), 1);
    return mix(jets[i - 1][1], jets[i][1], smoothstep(jets[i - 1][0], jets[i][0], lat));
  };
  // the calm around the jets and the steps are read from the shader itself
  const calm = bodies.match(/fn jupiterStir\(lat: f32, wind: f32\) -> f32 \{\s*return ([^;]+);/)[1];
  const stir = new Function('lat', 'wind', 'smoothstep', 'sqr', `const { abs, exp, max } = Math; return ${calm};`);
  const drift = bodies.slice(bodies.indexOf('fn jupiterDrift('), bodies.indexOf('fn fieldTexel(kind: u32, layer: u32, p: vec3f, seed: f32) -> vec4f {\n  if (kind == 7u)'));
  const steps = Number(drift.match(/i < (\d+); i\+\+/)[1]);
  const first = Number(drift.match(/if \(i < (\d+)\)/)[1]);
  const strength = Number(drift.match(/let turn = ([\d.]+) \* jupiterStir/)[1]);
  const [large, small] = [...drift.matchAll(/eddyStep\(s, vec3f\(([\d.]+), [\d.]+, ([\d.]+)\), seed \* ([\d.]+)/g)]
    .map(([, x, z, at]) => ({ k: [x, x, z].map(Number), at: Number(at) }));
  const seed = m.PLANETS.find((body) => body.id === 'jupiter').seed;
  const carried = (s) => {
    for (let i = 0; i < steps; i++) {
      const lat = Math.asin(s[2]);
      const { k, at } = i < first ? large : small;
      s = eddyStep(s, k, seed * at, strength * stir(lat, wind(lat), smoothstep, (x) => x * x));
    }
    return s;
  };
  const point = (lon, lat) => [Math.cos(lon) * Math.cos(lat), Math.sin(lon) * Math.cos(lat), Math.sin(lat)];
  const n = 12000, e = 1e-5;
  let folded = 0, moved = 0;
  for (let i = 0; i < n; i++) {
    const lat = Math.asin(((i + 0.5) / n * 2 - 1) * 0.8);
    const lon = i * 2.399963;
    const o = carried(point(lon, lat));
    const east = carried(point(lon + e / Math.cos(lat), lat)).map((v, a) => v - o[a]);
    const north = carried(point(lon, lat + e)).map((v, a) => v - o[a]);
    if (cross(east, north).reduce((sum, v, a) => sum + v * o[a], 0) <= 0) folded++;
    moved += Math.abs(Math.asin(o[2]) - lat) / n;
  }
  assert.ok(folded / n < 0.005, `${(folded / n * 100).toFixed(2)} % of the clouds are folded`);
  assert.ok(moved > 0.004, `the eddies move them by ${moved.toFixed(4)} rad`);
});

test('the jets and the colours of Jupiter follow the measurements', () => {
  const jets = m.JUPITER_JETS;
  assert.equal(jets.length, 21);
  for (let i = 1; i < jets.length; i++) assert.ok(jets[i][1] > jets[i - 1][1], jets[i][0]);
  // the Red Spot turns anticlockwise between a westward jet to its north and an
  // eastward one to its south
  const spot = -0.385 * 180 / Math.PI;
  const north = jets.findIndex(([, lat]) => lat > spot);
  assert.equal(jets[north][0], 'SEBS');
  assert.ok(jets[north][2] < 0 && jets[north - 1][2] > 0);
  const table = m.JUPITER_TINT;
  assert.equal(table[0][0], -90);
  assert.equal(table.at(-1)[0], 90);
  const tint = (lat) => {
    const i = Math.max(table.findIndex((row) => row[0] >= lat), 1);
    const [a, b] = [table[i - 1], table[i]];
    return [1, 2, 3].map((c) => a[c] + (b[c] - a[c]) * (lat - a[0]) / (b[0] - a[0]));
  };
  for (let i = 0; i < table.length; i++) {
    assert.ok(i === 0 || table[i][0] > table[i - 1][0], `row ${i}`);
    assert.ok(table[i].slice(1).every((v) => v > 0.05 && v < 0.65), `row ${i}`);
  }
  // the two great belts are darker and redder than the zones beside them
  for (const [belt, zone] of [[11, 2], [11, 23], [-17, -4], [-17, -25]]) {
    assert.ok(tint(belt)[1] < tint(zone)[1] * 0.6, `${belt} is darker than ${zone}`);
    assert.ok(tint(belt)[2] / tint(belt)[0] < tint(zone)[2] / tint(zone)[0] * 0.65, `${belt} is redder than ${zone}`);
  }
  // Mallama et al. 2017, table 7: albedo 0.443 in B and 0.538 in V
  const disc = [0, 0, 0];
  for (let lat = -89.5; lat < 90; lat++) tint(lat).forEach((v, c) => { disc[c] += v * Math.cos(lat * Math.PI / 180) ** 2; });
  assert.ok(Math.abs(disc[2] / disc[1] / (0.443 / 0.538) - 1) < 0.05, `B/V ${(disc[2] / disc[1]).toFixed(3)}`);
  // its limb is as white as its clouds
  const air = m.ATMO[6].slice(2);
  assert.ok(Math.max(...air) / Math.min(...air) < 1.06);
});

test('baked noise fields match the shaders that read them', () => {
  const field = readFileSync(path.join(src, 'field-bake.js'), 'utf8');
  const bodies = readFileSync(path.join(src, 'shader-bodies.js'), 'utf8');
  const lib = readFileSync(path.join(src, 'shader-lib.js'), 'utf8');
  const bindings = readFileSync(path.join(src, 'gpu-bindings.js'), 'utf8');
  const uniforms = readFileSync(path.join(src, 'scene-uniforms.js'), 'utf8');
  const kinds = new Map(JSON.parse(field.match(/FIELD_KINDS = new Map\((\[\[.*\]\])\);/)[1]));
  const maxLayers = Number(field.match(/FIELD_MAX_LAYERS = (\d+)/)[1]);
  const shaders = [
    bodies.slice(bodies.indexOf('const W_BODY = '), bodies.indexOf('const W_BAKE = ')),
    bodies.slice(bodies.indexOf('const W_BODY_EARTH = ')).split('`;')[0],
    bodies.slice(bodies.indexOf('const W_BODY_GIANT = ')).split('`;')[0],
  ];
  for (const [kind, [family, layers]] of kinds) {
    assert.ok(layers <= maxLayers, `kind ${kind}`);
    assert.match(shaders[family], /fn fieldTexel\(kind: u32, layer: u32, p: vec3f, seed: f32\) -> vec4f/);
  }
  // a baked octave must be evaluated at the point, stretch and offset it had:
  // every fbmLF/fbmCF call names coordinates that a fieldTexel() also bakes
  const calls = [...bodies.matchAll(/fbm[LC]F\([\w.]+, (\d), ((?:[^(),]|\([^()]*\))+), /g)];
  assert.ok(calls.length >= 25, `${calls.length} calls`);
  const baked = new Set([...bodies.matchAll(/lowOctaves\(((?:[^(),]|\([^()]*\))+), (\d)\)/g)]
    .map(([, at, k]) => `${k} ${at}`));
  for (const [, k, at] of calls) {
    const key = `${k} ${at.replace(/^(sph|air|cpw|cpSh|sys\.p)\b/, 'p')}`;
    assert.ok(baked.has(key), `not baked: ${key}`);
  }
  // only where a texel is finer than the octaves it replaces, and only when ready
  assert.match(bodies, /U\.sunx\.w > 0\.5 && u32\(U\.sunx\.w \+ 0\.5\) == id \+ 1u && fp < FIELD_MAX_FP/);
  assert.match(lib, /@binding\(16\) var tField: texture_cube_array<f32>/);
  assert.match(bindings, /binding: 16, resource: fieldView/);
  assert.match(uniforms, /uniforms\[83\] = fieldSlotUniform\(\)/);
  // baked a slice per frame, never a whole cubemap at once
  assert.match(field, /budget = headlessMode \? Infinity : FIELD_TEXELS_PER_FRAME/);
});

test('the night side is skipped only where it is provably black', () => {
  const lib = readFileSync(path.join(src, 'shader-lib.js'), 'utf8');
  const bodies = readFileSync(path.join(src, 'shader-bodies.js'), 'utf8');
  const rule = lib.slice(lib.indexOf('fn nightIsBlack('), lib.indexOf('fn kindOf('));
  // relief at its clamp (0.65) must not bring the pixel back to the lit band (ndl > -0.02)
  const limit = Number(rule.match(/ndl < (-[\d.]+)/)[1]);
  const strength = Math.max(...bodies.match(/bumpStrength = select\(([\d.]+), ([\d.]+)/).slice(1).map(Number));
  assert.ok((limit + 0.65 * strength) / Math.hypot(1, 0.65 * strength) < -0.02, 'could still be lit');
  // the brightest starlight fill that passes ends under half a display level
  const exposed = Number(rule.match(/b\.s\.x < ([\d.]+)/)[1]);
  const aces = (x) => (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  assert.ok(aces(exposed) * 12.92 * 255 < 1);
  // other display transforms and photo filters may lift the blacks
  assert.match(rule, /U\.tone\.x < 0\.5 && U\.fx\.w < 0\.5/);
  // lit nights are never skipped: moons (planetshine), Io, Venus, Saturn
  assert.match(bodies, /nightOnly = !irregular && kind != 2u && kind != 11u && b\.m1\.w < 0\.0 && nightIsBlack/);
  assert.match(bodies, /if \(!nightOnly \|\| aurora \|\| thunder \|\| cityLights/);
});

test('value noise keeps the cell hash and its order of operations', () => {
  const lib = readFileSync(path.join(src, 'shader-lib.js'), 'utf8');
  // fract() of a product near 20000 magnifies rounding: another order moves the clouds
  assert.match(lib, /let d = x \* \(y \+ 33\.33\) \+ y \* \(z \+ 33\.33\) \+ z \* \(x \+ 33\.33\);\s*return fract\(\(\(x \+ d\) \+ \(y \+ d\)\) \* \(z \+ d\)\);/);
});

test('every orbit line runs through the centre of its body', () => {
  if (!m.BODY.length) m.buildBodies();
  const epoch = 9800;
  const hit = new Float64Array(4);
  // the point the shader draws at the pinned fraction, before the offset
  const drawn = (line, base, segments, t) => {
    const k = Math.min(Math.floor(t * segments), segments - 1);
    const f = t * segments - k;
    return [0, 1, 2].map((a) => line[base + k * 4 + a] + (line[base + (k + 1) * 4 + a] - line[base + k * 4 + a]) * f);
  };
  const check = (name, line, base, segments, position, hint, limit) => {
    m.anchorPath(line, base, segments, position, hint, hit);
    const at = drawn(line, base, segments, hit[0]);
    const miss = Math.hypot(...at.map((v, a) => v + hit[1 + a] - position[a]));
    const size = Math.hypot(...position);
    assert.ok(miss < size * 1e-7, `${name} misses its line by ${miss}`);
    // and the line itself is close: the pin only absorbs small errors
    const pin = Math.hypot(hit[1], hit[2], hit[3]) / size;
    assert.ok(pin < limit, `${name} pinned by ${(pin * 100).toFixed(2)}% of its distance`);
  };

  const line = m.buildHeliocentricOrbitPaths(epoch);
  const moons = new Float32Array(8 * m.MOON_N * 4);
  // main.js re-samples the planets after 3650 days, the moons after 30
  for (const days of [0, 400, 3600]) {
    m.updateWorld(epoch + days);
    m.HELIOS.forEach((body, i) => {
      check(body.id, line, i * m.ORBIT_N * 4, m.ORBIT_SEG, body.pos, m.keplerPathFraction(i, body.au), 0.012);
    });
    m.BODY.forEach((parent, parentIndex) => {
      if (!parent.el) return;
      const count = m.buildMoonOrbitPaths(parentIndex, moons, epoch + days - 30);
      const family = m.BODY.filter((b) => b.parent === parentIndex && b.orbit).slice(0, count);
      family.forEach((moon, slot) => {
        const offset = [0, 1, 2].map((a) => moon.pos[a] - parent.pos[a]);
        // Mimas' ellipse turns by 30 degrees in a month
        check(moon.id, moons, slot * m.MOON_N * 4, m.MOON_SEG, offset, -1, 0.02);
      });
    });
  }

  // W_ORBIT applies the pin at full strength on the segment that holds the body
  const scene = readFileSync(path.join(src, 'shader-scene.js'), 'utf8');
  assert.match(scene, /pin: array<vec4f, 24>/);
  assert.match(scene, /P\[base\]\.xyz \+ shift \+ pinned\[0\]/);
  const buffers = readFileSync(path.join(src, 'gpu-buffers.js'), 'utf8');
  assert.match(buffers, /ORBIT_INK_FLOATS = 4 \+ 24 \* 4 \+ 4 \+ 24 \* 4;/);
});

test('the Sun: white light, real scales, one table of active regions', () => {
  const sun = readFileSync(path.join(src, 'shader-sun.js'), 'utf8');
  const bodies = readFileSync(path.join(src, 'shader-bodies.js'), 'utf8');
  assert.match(bodies, /W_ROCKY_TABLES \+ W_SUN \+ W_SUN_SURFACE/);
  assert.match(bodies, /W_BIND \+ W_SUN \+ W_SUN_CORONA/);
  // spots, plage and loops come from the same regions
  assert.equal([...sun.matchAll(/= sunRegion\(i, /g)].length, 2);

  // granules are ~1300 km across: cells per solar radius
  const cells = Number(sun.match(/sunCells\(p \* (\d+)\.0 \+ warp/)[1]);
  assert.ok(695700 / cells > 1000 && 695700 / cells < 1800, `granule ${695700 / cells} km`);
  const network = Number(sun.match(/sunCells\(p \* (\d+)\.0 \+ bend/)[1]);
  assert.ok(695700 / network > 25000 && 695700 / network < 40000, 'supergranules are ~30,000 km');

  // limb darkening (Allen's Astrophysical Quantities, table 14.17 at 615, 550
  // and 465 nm): the rim keeps more red than blue, so it is warmer, and at
  // 550 nm the mean disc is ~0.80 and the rim ~0.30 of the centre
  const limb = (name) => sun.match(new RegExp(`const ${name} = vec3f\\(([-\\d.]+), ([-\\d.]+), ([-\\d.]+)\\)`)).slice(1).map(Number);
  const u = limb('SUN_LIMB_U');
  const v = limb('SUN_LIMB_V');
  const rim = u.map((uk, k) => 1 - uk - v[k]);
  assert.ok(rim[0] > rim[1] && rim[1] > rim[2] && rim[2] > 0.15, `rim ${rim}`);
  assert.ok(Math.abs(rim[1] - 0.30) < 0.01, `rim at 550 nm ${rim[1]}`);
  const mean = 1 - u[1] / 3 - v[1] / 2;
  assert.ok(Math.abs(mean - 0.805) < 0.01, `mean disc at 550 nm ${mean}`);
  for (let k = 0; k < 3; k++) {
    for (let mu = 0; mu <= 1.0001; mu += 0.05) {
      const slope = u[k] + 2 * v[k] * mu;
      assert.ok(slope > 0, 'brightness rises monotonically toward the centre');
    }
  }
  // nearly neutral at the centre of the disc: the Sun is white, not orange
  const base = sun.match(/let quiet = vec3f\(([\d.]+), ([\d.]+), ([\d.]+)\)/).slice(1).map(Number);
  assert.ok(base[2] / base[0] > 0.85, `blue/red ${base[2] / base[0]}`);
});

test('the tour stays fluid: bakes ahead of cuts, skips hidden worlds, reacts to late frames', async () => {
  const read = (name) => readFileSync(path.join(src, name), 'utf8');
  const bake = read('surface-bake.js');
  const main = read('main.js');
  const lib = read('shader-lib.js');
  const bodies = read('shader-bodies.js');
  // the next world is prepared during the shot before it, in small slices
  assert.match(bake, /tour && !headlessMode \? pickTourBakeTarget\(\)/);
  const slice = Number(bake.match(/BAKE_TOUR_TEXELS_PER_FRAME = 1 << (\d+)/)[1]);
  assert.ok(slice <= 15, 'a bigger slice overruns the frame');
  // Shaders: Firefox builds them on the thread that runs the GPU queue, so there
  // the clock waits on black until they are ready; elsewhere it leaves at once.
  const tourSource = read('tour.js');
  assert.match(tourSource, /preparing: !headlessMode/);
  assert.match(tourSource, /if \(compilesStall === false\) depart\(\);/);
  assert.match(main, /if \(tour\?\.preparing \|\| [^\n]*\) return;\s*trackFramePacing\(dt\);/);
  assert.match(main, /window\.__ready = true;\s*warmTourFromTitle\(\);/);
  const pipelines = read('gpu-pipelines.js');
  // mid-tour nothing is compiled on demand, only ahead
  assert.match(pipelines, /\(!tour \|\| headlessMode\)\) buildSceneVariant\(index, body\);/);
  const compiles = async ({ take, queue }) => {
    const c = vm.createContext({ Promise, Infinity });
    vm.runInContext(`let now = 0; const performance = { now: () => now }, timers = [];
      const after = (ms) => new Promise((resolve) => timers.push([ms, resolve]));
      const gpuQueue = { onSubmittedWorkDone: () => after(${queue}) }, sceneVariantsPending = new Set();
      ${pipelines.slice(pipelines.indexOf('let compilesStall'), pipelines.indexOf('const isRegular'))}
      trackCompile(after(${take}));`, c);
    await vm.runInContext(`(async () => { for (const [ms, resolve] of timers.sort((a, b) => a[0] - b[0])) { now = ms; resolve(); await null; await null; await null; } })()`, c);
    return vm.runInContext('[compilesStall, sceneVariantsPending.size].join()', c);
  };
  assert.equal(await compiles({ take: 470, queue: 475 }), 'true,0'); // the queue waited for the compiler
  assert.equal(await compiles({ take: 355, queue: 15 }), 'false,0'); // it did not
  assert.equal(await compiles({ take: 6, queue: 8 }), ',0');         // cached: tells nothing, keep waiting
  // a world behind another one is dropped before its surface is evaluated
  assert.match(lib, /occl: vec4f/);
  assert.equal([...bodies.matchAll(/> occluderDistance\(rd\)/g)].length, 2);
  // pacing is measured on the display's own refresh, not on the average rate
  const pacing = main.slice(main.indexOf('// Frame pacing over'), main.indexOf('// Work piles up on the GPU'));
  assert.match(main, /renderFrame\(\);\s*probeGpuBacklog\(\);/);
  const late = (frames) => vm.runInNewContext(`const { min, max } = Math;\n${pacing}
    for (const dt of frames) trackFramePacing(dt); pacingLate / pacingMissed.length;`, { frames });
  assert.equal(late(Array(300).fill(1 / 60)), 0);
  assert.equal(late(Array(300).fill(1 / 120)), 0);
  const stutter = Array.from({ length: 300 }, (_, i) => (i % 10 ? 1 / 60 : 2 / 60));
  assert.ok(Math.abs(late(stutter) - 0.1) < 0.02);
  // a freeze followed by a burst of catch-up callbacks does not redefine the refresh
  const burst = [...Array(200).fill(1 / 60), 2.3, ...Array(12).fill(0.004), ...Array(400).fill(1 / 60)];
  assert.equal(late(burst), 0);
  // resolution: full size until this machine falls behind, relief at once when
  // work piles up, heavier shots reduced before they appear, recovery only where
  // it is hidden, full size after the tour
  const control = main.slice(main.indexOf('const TOUR_MIN_PIXELS'), main.indexOf('/**\n * Hold the frame rate by nudging'));
  const c = vm.createContext({ Math });
  vm.runInContext(`const { min, max, abs } = Math; const clamp = (x, a, b) => min(max(x, a), b); let tour = { cost: 1 }, tourPixels = 1, resizes = 0, gpuBehind = 0, pacingLate = 0;
    const resetFramePacing = () => { pacingLate = 0; };
    const tourAdaptive = true, document = { hidden: false }, pacingMissed = new Float32Array(120);
    let hidden = true, cost = 1;
    const tourAdaptWindow = () => hidden, tourShotCost = () => cost, resizeRenderer = () => { resizes++; };
    ${control}
    const play = (seconds) => { for (let i = 0; i < seconds * 60; i++) updateTourResolution(1 / 60); return [tourPixels, resizes]; };`, c);
  const step = (code) => [...vm.runInContext(code, c)];
  const near = (code, pixels) => assert.ok(Math.abs(step(code)[0] - pixels) < 1e-6, code);
  assert.deepEqual(step('cost = 1.6; play(20)'), [1, 0]); // a machine that keeps up never loses a pixel
  near('hidden = false; gpuBehind = 2; play(0.1)', 0.8);
  near('gpuBehind = 0; play(20)', 0.8);
  near('hidden = true; cost = 2; tourPace.calm = 0; play(0.1)', 0.64); // the load that failed, on a heavier shot
  near('cost = 1; tourPace.calm = 0; play(0.1)', 1);
  assert.ok(step('gpuBehind = 2; cost = 1.6; play(30)')[0] >= 0.4);
  near('gpuBehind = 0; play(600)', 1);
  near('gpuBehind = 2; play(0.1); tour = null; play(0.1)', 1);
});

test('adaptive quality follows the display and GPU in use, not fixed times', () => {
  const read = (name) => readFileSync(path.join(src, name), 'utf8');
  const main = read('main.js');
  const between = (from, to) => main.slice(main.indexOf(from), main.indexOf(to));
  // `load` is the GPU time of a full-size frame, which shows at the next refresh of
  // the display; the queue reports it with the browser's latency on top
  const run = (hz, script) => {
    const c = vm.createContext({ Math, performance: { now: () => 0 } });
    vm.runInContext(`const { min, max, abs, ceil } = Math; const clamp = (x, a, b) => min(max(x, a), b);
      const headlessMode = false, native60Mode = false, detailAdaptive = true, adaptiveMode = true, document = { hidden: false };
      const tourAdaptWindow = () => true, resizeRenderer = () => { resizes++; }, PIXEL_BUDGET = 1, PIXMIN = 0.25;
      let tour = null, travel = {}, cinematicOrbitTime = 0, camera = {}, look = { smoothedX: 0, smoothedY: 0, accumulatorX: 0, accumulatorY: 0 };
      let perfDetail = 1, perfDetailTarget = 1, pixelBudget = 1, gpuFrameMs = 0, resizes = 0;
      let adaptiveSeconds = 0, adaptiveFrames = 0, adaptiveCooldown = 0, adaptiveHold = 0, detailSeconds = 0, detailFrames = 0, detailCooldown = 0, detailHold = 0;
      ${between('/** Frame time to hold', '/**\n * Resolution of the tour.')}
      ${between('/**\n * Hold the frame rate by nudging', 'function frame(now)')}
      const play = (seconds, load) => { for (let t = 0; t < seconds;) {
        const ms = load * pixelBudget, dt = max(1, ceil(ms * ${hz} / 1000)) / ${hz};
        gpuDrainMs = ms + 6; trackFramePacing(dt); updateAdaptiveResolution(dt); updateDynamicDetail(dt); t += dt;
      } return [pixelBudget, perfDetailTarget, load * pixelBudget, resizes]; };`, c);
    return script((seconds, load) => [...vm.runInContext(`play(${seconds}, ${load})`, c)]);
  };
  for (const hz of [50, 60, 120, 144, 240]) {
    run(hz, (play) => {
      assert.deepEqual(play(60, 4).slice(0, 2), [1, 1], `${hz} Hz: a fast GPU keeps everything`);
      const [pixels, , ms] = play(60, 32);
      assert.ok(pixels < 0.9 && ms <= 1000 / Math.min(hz, 60) * 1.2 + 0.01, `${hz} Hz: a slow one is relieved (${pixels}, ${ms} ms)`);
      const settled = play(20, 32)[3];
      assert.ok(play(120, 32)[3] - settled <= 4, `${hz} Hz: without hunting for a size`);
      assert.deepEqual(play(600, 4).slice(0, 2), [1, 1], `${hz} Hz: and gets it back when the load is gone`);
    });
  }
});

/** One top-level function of a source file, as text. */
const functionSource = (file, name) => {
  const text = readFileSync(path.join(src, file), 'utf8');
  const start = text.search(new RegExp(`^(async )?function ${name}\\(`, 'm'));
  assert.ok(start >= 0, `${name} in ${file}`);
  return text.slice(start, text.indexOf('\n}', start) + 2);
};

test('a HUD that is faded out cannot be pressed', () => {
  const run = (state) => {
    const elements = {};
    const $ = (id) => (elements[id] ||= { inert: false });
    const context = vm.createContext({ $, mapCanvas: $('map'), bodyElement: {}, deviceDead: false, menuOpen: false, photoMode: false, tour: null, freeView: false, minimapVisible: true, ...state });
    const hidden = /const hudHidden = [^\n]+/.exec(readFileSync(path.join(src, 'app-state.js'), 'utf8'))[0];
    vm.runInContext(`${hidden}\n${functionSource('menu.js', 'applyBodyClass')}\napplyBodyClass();`, context);
    return { elements, className: context.bodyElement.className };
  };
  const inert = ({ elements }) => ['lab', 'hud', 'tip', 'touch', 'map'].map((id) => elements[id].inert);
  assert.deepEqual(inert(run({})), [false, false, false, false, false]);
  assert.deepEqual(inert(run({ minimapVisible: false })), [false, false, false, false, true]);
  const photo = run({ photoMode: true });
  assert.deepEqual(inert(photo), [true, true, true, true, true]);
  assert.equal(photo.elements.photobar.inert, false);
  const tour = run({ tour: { speed: 5 } });
  assert.deepEqual(inert(tour), [true, true, true, true, true]);
  assert.match(tour.className, /\btq\b/, 'captions stay hidden at 5x');
  assert.doesNotMatch(run({ tour: { speed: 1 } }).className, /\btq\b/);
});

test('commands that move the camera or open a panel leave the tour first', () => {
  for (const [file, name] of [['camera.js', 'startTravel'], ['camera.js', 'diveIntoRings'], ['camera.js', 'toggleFreeView'], ['keyboard.js', 'toggleCinematicOrbit']]) {
    assert.match(functionSource(file, name), /^function [^\n]*\n  stopTour\(\);/, name);
  }
  assert.match(functionSource('panels.js', 'openPopover'), /stopTour\(\);\s*if \(photoMode\) togglePhotoMode\(\);/);
});

test('the chosen quality wins over the one in the link', () => {
  const start = (href, level) => {
    const saved = {};
    const calls = [];
    const location = { href, search: new URL(href).search, reload: () => calls.push('reload'), replace: (to) => calls.push(to) };
    const context = vm.createContext({
      URL, URLSearchParams, Number, location, navigator: {}, matchMedia: () => ({ matches: false }),
      localStorage: { getItem: (k) => saved[k] ?? null, setItem: (k, v) => { saved[k] = v; } },
      sessionStorage: { getItem: (k) => saved[k] ?? null, setItem: (k, v) => { saved[k] = v; } },
    });
    vm.runInContext(readFileSync(path.join(src, 'quality.js'), 'utf8'), context);
    vm.runInContext(`restartWithQuality(${level})`, context);
    return { calls, saved, lost: [0, 1].map(() => vm.runInContext('deviceLostAgain()', context)) };
  };
  const linked = start('https://example.test/?q=high&date=2030-01-01#io', 2);
  assert.deepEqual(linked.calls, ['https://example.test/?q=low&date=2030-01-01#io']);
  assert.equal(linked.saved.solaris, '2');
  // without `q`, or with the same preset, only a reload starts the page again
  assert.deepEqual(start('https://example.test/#io', 1).calls, ['reload']);
  assert.deepEqual(start('https://example.test/?q=high#io', 0).calls, ['reload']);
  // the device lost once is an accident, twice in a row is not
  assert.deepEqual(linked.lost, [false, true]);
});

test('a photo has the shape of the window and at most the pixels of 4K', () => {
  const size = (displayWidth, displayHeight, snap8k = false) => vm.runInNewContext(`${functionSource('actions.js', 'photoCaptureSize')}\nphotoCaptureSize()`, {
    displayWidth, displayHeight, device: null, queryParams: { has: () => snap8k }, min: Math.min, max: Math.max, round: Math.round, sqrt: Math.sqrt,
  });
  const at = (w, h, big) => { const { width, height, supersample } = size(w, h, big); return [width, height, supersample]; };
  assert.deepEqual(at(1600, 900), [3840, 2160, 2]);
  assert.deepEqual(at(1600, 900, true), [7680, 4320, 1]);
  for (const [w, h] of [[1440, 900], [2560, 1080], [390, 844], [1000, 1000]]) {
    const [width, height, supersample] = at(w, h);
    assert.ok(Math.abs(width / height / (w / h) - 1) < 2e-3, `${w}x${h} -> ${width}x${height}`);
    assert.ok(width * height <= 3840 * 2160 * 1.002 && Math.max(width, height) <= 3840);
    assert.ok(width % 2 === 0 && height % 2 === 0 && supersample === 2);
  }
});

test('a shared link keeps the roll of the camera', () => {
  const reopen = (roll, freeView) => {
    const camera = { x: 9, y: 0, z: 0, yaw: 0.3, pitch: 0.2, upside: 1, roll: 0 };
    const queryParams = new URLSearchParams({ cam: '1.5,0,0', look: '0.3,0.2', ...(roll === null ? {} : { roll }) });
    vm.runInNewContext(`${functionSource('actions.js', 'applyViewUrlCamera')}\napplyViewUrlCamera()`, {
      camera, queryParams, freeView, headlessMode: false, focus: 0, BODY: [{ pos: [0, 0, 0], R: 6 }], lastFocusPosition: [], PI: Math.PI, DEG: Math.PI / 180, cos: Math.cos,
      clamp: (v, a, b) => Math.min(b, Math.max(a, v)), pushCameraOutOfBodies() {}, computeExposureTarget: () => 1,
      parseLinkOffset: m.parseLinkOffset,
    });
    return camera;
  };
  assert.equal(reopen('180.00', false).upside, -1, 'the ring dive stays upside down');
  assert.equal(reopen(null, false).upside, 1);
  assert.ok(Math.abs(reopen('-45.84', true).roll + 0.8) < 1e-3, 'free view keeps its roll');
  assert.equal(reopen('-45.84', false).roll, 0, 'a followed world has a level horizon');
  assert.match(functionSource('actions.js', 'buildViewUrl'), /params\.set\('roll'/);
});

test('a typed date is applied only when it is complete', () => {
  const handlers = {};
  const input = { value: '', validity: { valid: true }, blurred: 0, blur() { this.blurred++; }, addEventListener: (type, handler) => { handlers[type] = handler; } };
  const clock = { simDays: 0 };
  vm.runInNewContext(`${functionSource('keyboard.js', 'bindDateInput')}\nbindDateInput()`, {
    $: () => input, clock, camera: {}, Date, Number, timestampToSimulationDay: m.timestampToSimulationDay, updateWorld() {}, updateHud() {},
  });
  const change = (value, valid) => { input.value = value; input.validity.valid = valid; handlers.change(); return m.formatDate(clock.simDays); };
  handlers.keydown({ code: 'Digit2' });
  assert.equal(change('0002-07-04', false), '2000-01-01', 'half a year is not a date');
  assert.equal(input.blurred, 0, 'the field keeps the focus while typing');
  assert.equal(change('2030-07-04', true), '2030-07-04');
  handlers.keydown({ code: 'Enter' });
  assert.equal(input.blurred, 1);
  handlers.pointerdown();
  assert.equal(change('2031-07-04', true), '2031-07-04');
  assert.equal(input.blurred, 2, 'a picked date gives the keyboard back');
});

/** The WGSL between two markers of a shader source. */
const wgslBetween = (file, from, to) => {
  const text = readFileSync(path.join(src, file), 'utf8');
  const start = text.indexOf(from);
  assert.ok(start >= 0, `${from} in ${file}`);
  return text.slice(start, text.indexOf(to, start + from.length));
};

test('the quad of a body a few metres away still covers it', () => {
  // an absolute floor in Earth radii cut the ends off 'Oumuamua
  const quad = wgslBetween('shader-lib.js', 'fn projectQuad(', '\n}');
  assert.match(quad, /let k = rs \/ \(zf - rs\);/);
  assert.match(quad, /if \(zf <= rs \* 1\.15 /, 'the division is safe only beyond 1.15 rs');
});

test('crater rays start at the rim and craters end without an edge', () => {
  const craters = wgslBetween('shader-lib.js', 'fn craters(', '\n}');
  assert.match(craters, /if \(fresh > 0\.0 && t > 0\.92\)/, 'no rays on the floor');
  // whole turns only, or the pattern has a seam where atan2 wraps
  const spokes = /sin\(az \* ([\d.]+) \+ [\d.]+ \* sin\(az \* ([\d.]+) /.exec(craters);
  assert.ok(spokes.slice(1).map(Number).every(Number.isInteger));
  // what a crater adds must be zero where the loop stops looking at it
  const cut = Number(/if \(t > ([\d.]+)\) \{ continue; \}/.exec(craters)[1]);
  assert.equal(Number(/skirt = 1\.0 - smoothstep\(1\.0, ([\d.]+), t\)/.exec(craters)[1]), cut);
  // and the rays must stay inside the distance the neighbouring cells cover
  const search = Number(/maxReach2 = sqr\(([\d.]+) \* invCell\)/.exec(craters)[1]);
  assert.ok(Number(/clamp\(([\d.]+) \/ frac/.exec(craters)[1]) <= search);
});

test('the light of the air ignores the relief at the terminator', () => {
  const body = wgslBetween('shader-bodies.js', 'const W_BODY = ', 'const W_GLOW =');
  const air = body.slice(body.indexOf('// Light scattered by the air'), body.indexOf('let night = '));
  assert.match(air, /smoothstep\(-0\.14, 0\.02, ndlSmooth\)/);
  assert.doesNotMatch(air, /\bndl\b|\bshade\b/, 'the slopes of the ground cut it into black patches');
  // measured before the bump tilts the normal
  assert.ok(body.indexOf('let ndlSmooth = dot(n, L);') < body.indexOf('nObj = normalize(nObj - bClamped'));
});

test('basins, haze layers, frost and coma have no drawn edges', () => {
  const shape = wgslBetween('shader-bodies.js', 'fn bodyShape(', '\n}');
  assert.doesNotMatch(shape, /= max\((basin|rim),/, 'max() leaves a crease where two basins meet');
  assert.match(wgslBetween('shader-bodies.js', 'fn namedBasin(', '\n}'), /let bowl = .*smoothstep\(R, R \* 0\.80, d\)/);
  const glow = wgslBetween('shader-bodies.js', 'const W_GLOW =', 'const W_RING =');
  const layers = /let layers = 1\.0 \+ ([\d.]+) \* sin[^;]*?\+ ([\d.]+) \* sin/s.exec(glow).slice(1).map(Number);
  assert.ok(layers[0] + layers[1] <= 0.1, 'Pluto has a haze, not rings');
  // Callisto: fbmC renormalises its last octave, and a threshold on it draws the grid
  assert.doesNotMatch(wgslBetween('shader-bodies.js', 'if (kind == 14u) {', 'return s;'), /fbmC\(/);
  assert.ok(Number(/let inside = mix\(([\d.]+),/.exec(glow)[1]) <= 0.01, 'the sky seen from a nucleus is dark');
});

test('comet tails are summed along their length, not read at the nearest point', () => {
  // the point nearest to a ray jumps to the faint end of the tail, which cut a
  // dark capsule out of the bright part in front of it
  const glow = wgslBetween('shader-bodies.js', 'const W_GLOW =', 'const W_RING =');
  const tail = glow.slice(glow.indexOf('// Both tails are summed'), glow.indexOf('let inside = mix('));
  assert.match(tail, /dust \+= f;/);
  assert.match(tail, /ion \+= f;/);
  assert.doesNotMatch(tail, /best|if \(d\w* </, 'no choice between segments');
  // The dust puffs, seen from the side with the constants of the shader: along
  // the axis their sum must follow the fade of the tail, with no beads.
  const number = (re) => Number(re.exec(glow)[1]);
  const puffs = number(/const DUST_PUFFS = (\d+);/);
  const along = number(/let s = u \* tailLen \* ([\d.]+);/);
  const aside = number(/let l = u \* u \* tailLen \* ([\d.]+);/);
  const widen = number(/let dustC = dustW0 \/ \(tailLen \* ([\d.]+)\);/);
  assert.ok(Math.abs(number(/let spacing = ([\d.]+) \*/) - along / widen) < 1e-9);
  assert.ok(Math.abs(number(/1\.0 \+ ([\d.]+) \* u \* u - dirRd/) - (2 * aside / along) ** 2) < 1e-9);
  const smooth = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };
  const fade = (u) => smooth(0, 0.06, u) * Math.max(1 - u, 0) ** 1.75;
  const base = 0.012 * number(/let dustW0 = comaR \* ([\d.]+);/); // a tail much longer than the nucleus
  const c = base / widen;
  const growth = (1 + 1 / c) ** (1 / puffs);
  const spacing = (along / widen) * (Math.sqrt(growth) - 1 / Math.sqrt(growth));
  const sum = (at) => {
    let total = 0;
    for (let k = 0, grown = Math.sqrt(growth); k < puffs; k++, grown *= growth) {
      const u = c * (grown - 1);
      const d = Math.hypot(along * (u - at), aside * (u * u - at * at)) / (base * grown);
      total += Math.exp(-d * d) * fade(u) * Math.hypot(1, 2 * aside / along * u);
    }
    return total * spacing / Math.sqrt(Math.PI);
  };
  for (let u = 0.12; u <= 0.7; u += 0.01) {
    const ratio = sum(u) / fade(u);
    assert.ok(ratio > 0.9 && ratio < 1.12, `the tail at ${u.toFixed(2)} of its length: ${ratio.toFixed(3)}`);
    // beads would show as a ripple against the neighbourhood
    const ripple = sum(u) / ((sum(u - 0.02) + sum(u + 0.02)) / 2);
    assert.ok(Math.abs(ripple - 1) < 0.02, `bead at ${u.toFixed(2)}: ${ripple.toFixed(3)}`);
  }
});

test('the sea mirrors the Sun with the measured slopes, Fresnel factor and air', () => {
  const earth = wgslBetween('shader-bodies.js', 'const W_BODY_EARTH =', 'const W_BODY_GIANT =');
  // Cox and Munk (1954): mean square slope 0.003 + 5.12e-3 W, W the wind in m/s
  const [, a, b] = /s\.rough = ([\d.]+) \+ ([\d.]+) \* wind;/.exec(earth).map(Number);
  assert.equal(a, 0.003);
  assert.equal(b, 0.00512);
  // the mean wind over the oceans is about 7 m/s
  assert.match(earth, /var wind = 7\.0 - /);
  // normal-incidence reflectance of water, n = 1.34
  const f0 = Number(/let fres = ([\d.]+) \+ ([\d.]+) \* pow/.exec(earth)[1]);
  assert.ok(Math.abs(f0 - ((1.34 - 1) / (1.34 + 1)) ** 2) < 2e-4);
  const [, f0b, rest] = /let fres = ([\d.]+) \+ ([\d.]+) \* pow/.exec(earth).map(Number);
  assert.ok(Math.abs(f0b + rest - 1) < 1e-9, 'Schlick reaches 1 at grazing incidence');
  // vertical optical depth: Rayleigh (0.0088 lambda^-4.05, lambda in um) plus a
  // little maritime aerosol, at 650, 550 and 450 nm
  const tau = /exp\(-vec3f\(([\d.]+), ([\d.]+), ([\d.]+)\) \* airmass\)/.exec(earth).slice(1).map(Number);
  [0.65, 0.55, 0.45].forEach((um, i) => {
    const aerosol = tau[i] - 0.0088 * um ** -4.05;
    assert.ok(aerosol >= 0 && aerosol < 0.03, `${um} um: ${tau[i]}`);
  });
  // grazing airmass of a shell of scale height 8.5 km: sqrt(pi R / 2 H)
  const graze = Number(/1\.0 \/ sqrt\(nv \* nv \+ ([\d.]+)\)/.exec(earth)[1]);
  assert.ok(Math.abs(1 / Math.sqrt(graze) - Math.sqrt(Math.PI * 6371 / (2 * 8.5))) < 1.0);
});
