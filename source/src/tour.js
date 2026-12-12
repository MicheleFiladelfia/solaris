// ============================================================================
// tour.js — the cinematic tour: one continuous journey from the Sun to Pluto.
//
// The tour is a timeline of camera keys. Consecutive keys on the same world
// form a "run" (a new run also starts on a key marked `shot`): spherical
// coordinates in a body-centred frame (azimuth from the sunward direction, or
// from an eclipse site, elevation over the equator, distance in radii)
// interpolated with time-based Hermite splines. Between two runs the camera
// flies: an arc that lifts out of the ecliptic and bends around the Sun and
// every world it passes, with the distance from the departure world growing
// exponentially and the distance to the destination shrinking exponentially.
// Flights can dolly-zoom: hold the world left behind at a constant size while
// the camera pulls away (zoomOut), or lock onto the destination and let the
// stars rush past while it approaches (zoomIn). The orientation of every frame
// is a quaternion, and the whole pose is low-pass filtered over a Gaussian
// window in body-relative log-polar coordinates, so the camera glides.
//
// The date starts on 2034-03-19, the eve of the total solar eclipse over the
// Sahara (and Saturn's rings are near their widest). The clock is a
// precomputed function of tour time: close to a surface it barely moves; on the
// ground under the Moon's shadow it runs at 30 s per second; when the camera
// pulls back it speeds up so moons visibly orbit; during flights it can jump
// hours or days so each world arrives with its best side lit.
// ============================================================================

const TOUR_SLOW = 1 / 240;        // days per second near a surface (6 min/s)
const TOUR_ECLIPSE_GUESS = 12496.93; // 2034-03-20 10:19 UT, greatest eclipse (Chad)
const TOUR_START_DAY = TOUR_ECLIPSE_GUESS - 1.0;
const TOUR_ECLIPSE_RATE = 1 / 2880; // 30 s per second under the shadow
const TOUR_FADE_IN = 1.8;
const TOUR_FADE_OUT = 1.6;
const TOUR_TABLE_STEP = 1 / 60;
const TOUR_SPEEDS = [0.5, 1, 2, 5];
// Gaussian smoothing of the final pose (tour seconds, weights): sigma 0.5 s.
const TOUR_SMOOTH = Array.from({ length: 13 }, (_, i) => {
  const offset = (i - 6) * 0.2;
  return [offset, Math.exp(-0.5 * (offset / 0.5) ** 2)];
});

// Feature directions in the body frame used by surf(): [lon, lat] in radians.
const TOUR_FEATURES = {
  africa: () => [0.30, 0.30],
  valles: () => [-1.22, -0.17], // 70 W, 10 S: the middle of the canyon
  grs: (day) => [1.14372 - 0.0053833 * day, -0.385], // must match lonF in surf()
  heart: () => [2.97, 0.28], // Sputnik Planitia, 170 E, 16 N
};

/**
 * Keys. `dt` is the time to the next key: inside a run it is a camera move,
 * on the last key of a run it is the flight to the next world.
 * Per-run options (read from the run's first key): frame ('sun', 'ecliptic',
 * 'sunFrame', 'site'), toward, look, sunSide, litRings, level, levelUp
 * ('radial'), system, ground, shot (start a new run on the same world).
 * Per-key values: az, el, d, fov, w (look blend), hz (horizon blend), ax/ay
 * (aim), level, ev (exposure, stops), sun (true-size Sun 0..1), music
 * (intensity 0..1), rate (days/s), labels, cap (caption), arrive (constraints
 * solved during the flight in), zoomIn (on an arrival key) and zoomOut (on the
 * key a flight leaves from), cue ([name, offset seconds]), id.
 */
const TOUR_KEYS = [
  // --- The Sun ---------------------------------------------------------------
  { body: 'sun', frame: 'ecliptic', dt: 3.6, az: 0.35, el: 0.24, d: 5.2, fov: 44, music: 0.16,
    cap: { k: 'Our star · 1.39 million km across', t: 'The Sun', p: 'Every second it turns four million tonnes of matter into light.' } },
  { body: 'sun', dt: 3.6, az: 0.80, el: 0.12, d: 3.5, fov: 42, music: 0.24 },
  { body: 'sun', dt: 4.8, az: 1.20, el: 0.06, d: 2.9, fov: 46, music: 0.32 },
  // --- Mercury: a transit, the planet a black disc on the Sun, then around ---
  // At true scale the Sun is only ~0.7 deg across from here: stand far back
  // with a long lens so the planet is a small disc on it (az/el = separation).
  { body: 'mercury', dt: 3.2, az: PI - 0.30, el: 0.02, d: 700, fov: 3.0, ev: -1.2, music: 0.45,
    cap: { k: 'A transit · 0.39 AU', t: 'Mercury', p: 'Silhouetted on the Sun. A solar day here lasts 176 Earth days — longer than its year.' } },
  { body: 'mercury', dt: 3.0, az: PI - 0.003, el: 0.0015, d: 620, fov: 2.6, ev: -1.4, music: 0.4 },
  { body: 'mercury', dt: 3.6, az: PI - 0.009, el: 0.004, d: 380, fov: 3.4, ev: -0.8, music: 0.42 },
  { body: 'mercury', dt: 3.0, az: 2.05, el: 0.22, d: 8.5, fov: 34 },
  { body: 'mercury', dt: 4.4, az: 1.45, el: 0.14, d: 4.6, fov: 38 },
  // --- Venus: day side, then into its shadow where the air rings the Sun ------
  { body: 'venus', dt: 3.0, az: 1.05, el: 0.22, d: 5.6, fov: 40,
    cap: { k: '0.72 AU', t: 'Venus', p: 'Acid clouds hide a surface at 465 °C under ninety times our air pressure.' } },
  { body: 'venus', dt: 3.0, az: 1.95, el: 0.12, d: 4.4, fov: 42 },
  { body: 'venus', dt: 3.0, az: 2.75, el: 0.06, d: 4.6, fov: 40, music: 0.45 },
  { body: 'venus', dt: 4.6, az: PI - 0.03, el: 0.015, d: 5.2, fov: 36, music: 0.55 },
  // --- Earth: the Moon's shadow on the Sahara, then totality from the ground --
  { body: 'earth', dt: 3.6, az: 0.30, el: 0.44, d: 4.8, fov: 40, arrive: { eclipse: 'totality', lead: 1.0 },
    cap: { k: 'Home · 1 AU · 20 March 2034', t: 'Earth', p: 'That dark stain on the Sahara is the shadow of the Moon, racing east at 2,500 km/h.' } },
  { body: 'earth', dt: 3.2, az: 0.06, el: 0.31, d: 2.6, fov: 40, music: 0.3 },
  // down into the shadow: a new shot over the eclipse site, turning with the ground
  { body: 'earth', shot: true, frame: 'site', ground: true, levelUp: 'radial', look: 'sun',
    dt: 3.4, az: 0.0, el: 0.0, d: 1.12, fov: 46, hz: 0.35, level: 0.6, sun: 1, music: 0.12 },
  { body: 'earth', id: 'ground', dt: 3.0, az: 0, el: 0, d: 1.0004, fov: 64, w: 1, hz: 0.82, level: 1, sun: 1, ev: 1.0,
    rate: TOUR_ECLIPSE_RATE, music: 0.04, cue: ['bloom', 2.4] },
  { body: 'earth', id: 'totality', dt: 3.4, az: 0, el: 0, d: 1.0004, fov: 9, w: 1, hz: 0, level: 1, sun: 1, ev: 0.4,
    rate: TOUR_ECLIPSE_RATE, music: 0.85, bloom: true,
    capFor: 5.4, cap: { k: 'Chad · 10:19 UT · 4 minutes 9 seconds', t: 'Total eclipse', p: 'The Moon covers the Sun exactly, and the corona appears in a darkened sky.' } },
  { body: 'earth', dt: 2.6, az: 0, el: 0, d: 1.0004, fov: 7.5, w: 1, hz: 0, level: 1, sun: 1, ev: 0.4,
    rate: TOUR_ECLIPSE_RATE, music: 0.9, bloom: true },
  { body: 'earth', dt: 3.0, az: 0, el: 0, d: 1.0004, fov: 16, w: 1, hz: 0, level: 1, sun: 1, ev: 0,
    rate: TOUR_ECLIPSE_RATE, music: 0.7 },
  { body: 'earth', dt: 2.8, az: 0.05, el: 0.04, d: 1.35, fov: 46, w: 0, hz: 1, level: 0.8, sun: 0.4, music: 0.5 },
  { body: 'earth', dt: 3.6, az: 0.30, el: 0.20, d: 2.6, fov: 44, w: 0, hz: 0, level: 0, sun: 0, music: 0.55 },
  // a new shot in the Sun's frame, so the camera no longer turns with the ground
  { body: 'earth', shot: true, dt: 3.0, az: 1.75, el: 0.40, d: 3.0, fov: 44,
    capFor: 4.6, cap: { k: 'Night side · Cities & polar aurora', t: 'City lights', p: 'A blue line of air, barely 100 km thick, separates us from space.' } },
  { body: 'earth', dt: 3.0, az: 2.30, el: 0.52, d: 3.3, fov: 44 },
  // pull back: the Moon circles the Earth
  { body: 'earth', dt: 3.0, az: 2.10, el: 0.45, d: 26, fov: 44, rate: 0.2 },
  { body: 'earth', dt: 3.4, az: 1.75, el: 0.55, d: 150, fov: 46, rate: 0.45, labels: true,
    cap: { k: '384,400 km', t: 'Earth and Moon', p: 'The Moon circles us every 27.3 days, always showing the same face.' } },
  { body: 'earth', dt: 4.4, az: 1.60, el: 0.55, d: 165, fov: 46, rate: 0.45, labels: true },
  // --- Earthrise: a telephoto view low over the limb, as from Apollo 8 --------
  { body: 'moon', id: 'earthrise', frame: 'sun', toward: 'earth', look: 'earth', sunSide: true, level: 'surface',
    dt: 3.4, az: 1.955, el: 0.04, d: 1.08, fov: 11, w: 1, ay: -0.014, rate: 1 / 1440, arrive: { moonPhase: 50 },
    cap: { k: 'Over the lunar horizon', t: 'Earthrise', p: 'What Apollo 8 saw on Christmas Eve 1968.' } },
  { body: 'moon', dt: 3.4, az: 1.91, el: 0.04, d: 1.08, fov: 11, w: 1, ay: -0.034, rate: 1 / 1440 },
  { body: 'moon', dt: 6.0, az: 1.86, el: 0.05, d: 1.08, fov: 11.5, w: 1, ay: -0.052, rate: 1 / 1440 },
  // --- Mars ------------------------------------------------------------------
  { body: 'mars', dt: 2.8, az: 0.15, el: 0.36, d: 5.0, fov: 40,
    arrive: { facing: 'valles', at: 0.45 },
    cap: { k: 'The red planet · 1.52 AU', t: 'Mars', p: 'Iron-oxide dust, polar ice and a canyon as long as a continent.' } },
  { body: 'mars', dt: 3.0, az: 0.58, el: 0.20, d: 3.5, fov: 42 },
  { body: 'mars', dt: 2.8, az: 1.05, el: 0.14, d: 3.3, fov: 42 },
  { body: 'mars', dt: 3.0, az: 1.15, el: 0.30, d: 15, fov: 44, rate: 0.02, labels: true },
  { body: 'mars', dt: 6.6, az: 1.30, el: 0.32, d: 18, fov: 44, rate: 0.02, labels: true, music: 0.5 },
  // --- Jupiter & Io: the giant locks in and the stars rush past ---------------
  { body: 'jupiter', dt: 3.2, az: 0.05, el: 0.24, d: 5.4, fov: 36, zoomIn: true,
    arrive: { facing: 'grs', at: 0.40 },
    cap: { k: 'King of the planets · 5.2 AU', t: 'Jupiter', p: 'The Great Red Spot is a storm wider than the Earth.' } },
  { body: 'jupiter', dt: 3.0, az: 0.42, el: 0.09, d: 3.8, fov: 40 },
  { body: 'jupiter', dt: 2.8, az: 0.80, el: 0.05, d: 3.4, fov: 42 },
  { body: 'jupiter', dt: 3.6, az: 0.65, el: 0.16, d: 52, fov: 44, rate: 0.12, labels: true,
    cap: { k: 'Io · Europa · Ganymede · Callisto', t: 'The Galilean moons', p: 'A miniature solar system: Io circles Jupiter in less than two days.' } },
  { body: 'jupiter', dt: 4.8, az: 0.82, el: 0.18, d: 60, fov: 44, rate: 0.12, labels: true },
  { body: 'io', dt: 2.8, az: 0.70, el: 0.14, d: 5.0, fov: 42,
    cap: { k: 'Most volcanic world in the Solar System', t: 'Io', p: 'Tidal flexing from Jupiter melts its interior into glowing lava lakes.' } },
  { body: 'io', dt: 6.4, az: 1.25, el: 0.08, d: 3.4, fov: 44, level: 0.3 },
  // --- Saturn: physical ring equator, full 3D dive inside the rings, eclipse -
  { body: 'saturn', litRings: true, dt: 3.2, az: 0.22, el: 0.34, d: 6.4, fov: 46,
    cap: { k: 'Lord of the rings · 9.5 AU', t: 'Saturn', p: 'Rings 280,000 km wide and only tens of metres thick.' } },
  { body: 'saturn', dt: 3.0, az: 0.58, el: 0.14, d: 3.8, fov: 48, level: 0.5 },
  { body: 'saturn', dt: 3.0, az: 0.82, el: 0.014, d: 2.45, fov: 54, level: 0.92, rate: 1 / 1440 },
  { body: 'saturn', dt: 3.4, az: 0.96, el: 0.00055, d: 2.12, fov: 58, level: 0.98, ax: 0.58, rate: 1 / 1440, music: 0.6,
    cap: { k: 'Inside the A ring · Ice boulders in orbit', t: 'Into the rings', p: 'Every shard of ice follows its own orbit; the inner ones overtake the outer.' } },
  { body: 'saturn', dt: 3.6, az: 1.18, el: 0.00022, d: 1.88, fov: 60, level: 0.98, ax: 0.72, rate: 1 / 1440, music: 0.6 },
  { body: 'saturn', dt: 3.4, az: 1.45, el: 0.00055, d: 1.72, fov: 56, level: 0.96, ax: 0.44, rate: 1 / 1440 },
  { body: 'saturn', dt: 3.2, az: 2.15, el: 0.032, d: 3.8, fov: 48, level: 0.55 },
  { body: 'saturn', dt: 3.0, az: PI - 0.12, el: 0.045, d: 4.3, fov: 44, music: 0.55,
    cap: { k: 'With the Sun behind the planet', t: 'Eclipse', p: 'Backlit, the dusty rings glow and the night side shines in ringlight.' } },
  { body: 'saturn', dt: 2.8, az: PI - 0.04, el: 0.055, d: 4.5, fov: 44, music: 0.6 },
  { body: 'saturn', litRings: true, dt: 3.2, az: PI - 0.48, el: 0.24, d: 38, fov: 46, rate: 0.15, labels: true },
  { body: 'saturn', dt: 4.8, az: PI - 0.60, el: 0.28, d: 45, fov: 46, rate: 0.15, labels: true },
  { body: 'enceladus', dt: 2.8, az: 2.35, el: -0.22, d: 6.0, fov: 42,
    cap: { k: 'Cryovolcanic plumes · Saturn’s E ring', t: 'Enceladus', p: 'Jets of water ice erupt from south-polar fractures into Saturn’s E ring.' } },
  { body: 'enceladus', dt: 6.4, az: 2.65, el: -0.10, d: 3.8, fov: 44, music: 0.5 },
  // --- Uranus & its ring system ----------------------------------------------
  { body: 'uranus', litRings: true, dt: 3.2, az: 0.45, el: 0.42, d: 5.2, fov: 42,
    cap: { k: 'The tilted giant · 19 AU', t: 'Uranus', p: 'Knocked onto its side, its narrow dark rings orbit an extreme 98° tilt.' } },
  { body: 'uranus', dt: 3.0, az: 0.95, el: 0.26, d: 3.7, fov: 44 },
  { body: 'uranus', dt: 3.4, az: 0.85, el: 0.32, d: 42, fov: 44, rate: 0.15, labels: true },
  { body: 'uranus', dt: 5.8, az: 0.98, el: 0.35, d: 48, fov: 44, rate: 0.15, labels: true, music: 0.5 },
  // --- Neptune ---------------------------------------------------------------
  { body: 'neptune', dt: 3.2, az: 1.28, el: 0.22, d: 5.2, fov: 38, zoomIn: true,
    cap: { k: 'The windiest world · 30 AU', t: 'Neptune', p: 'Sunlight is 900 times fainter here, yet its clouds race at 2,000 km/h.' } },
  { body: 'neptune', dt: 3.2, az: 2.40, el: 0.10, d: 3.6, fov: 44 },
  { body: 'neptune', dt: 3.2, az: 2.45, el: 0.30, d: 28, fov: 44, rate: 0.15, labels: true },
  { body: 'neptune', dt: 5.8, az: 2.35, el: 0.32, d: 33, fov: 44, rate: 0.15, labels: true },
  // --- Pluto -----------------------------------------------------------------
  { body: 'pluto', dt: 3.0, az: 0.05, el: 0.40, d: 5.2, fov: 40,
    arrive: { facing: 'heart', at: 0.50 },
    cap: { k: 'Beyond Neptune · 35 AU', t: 'Pluto', p: 'A heart-shaped glacier of nitrogen ice, a thousand kilometres wide.' } },
  { body: 'pluto', dt: 3.0, az: 0.52, el: 0.22, d: 3.6, fov: 42 },
  { body: 'pluto', dt: 3.4, az: 0.62, el: 0.35, d: 38, fov: 44, rate: 0.3, labels: true },
  { body: 'pluto', dt: 7.0, az: 0.72, el: 0.38, d: 44, fov: 44, rate: 0.3, labels: true, zoomOut: true, music: 0.6 },
  // --- Finale: the whole system, a year every dozen seconds -------------------
  { body: 'sun', frame: 'ecliptic', system: true, dt: 6.0, az: 2.20, el: 0.70, d: 1.20, fov: 50, rate: 36, music: 1,
    cap: { k: 'Eight planets · five dwarfs · dozens of moons', t: 'The Solar System', p: 'Every world on its real orbit, at its true distance.' } },
  { body: 'sun', dt: 6.0, az: 2.45, el: 0.80, d: 1.38, fov: 50, rate: 36, music: 0.9 },
  { body: 'sun', dt: 0, az: 2.60, el: 0.86, d: 1.48, fov: 50, rate: 36, music: 0.6 },
];

const TOUR_DEFAULT_KEY = { az: 0, el: 0.2, d: 4, fov: 45, w: 0, hz: 0, ax: 0, ay: 0, level: 0, ev: 0, sun: 0, music: 0.38 };
let tourSpeed = 1;

let tourPlan = null;
let tourTurnCommit = false; // the centre pose of a frame records the turn's angles

const tourBodyIndex = (id) => BODY.findIndex((body) => body.id === id);
const tourSmoother = (x) => { const s = clamp(x, 0, 1); return s * s * s * (s * (s * 6 - 15) + 10); };
const tourSmooth = (x) => { const s = clamp(x, 0, 1); return s * s * (3 - 2 * s); };

// ---------------------------------------------------------------------------
// quaternions (x, y, z, w) for the camera orientation
// ---------------------------------------------------------------------------

/**
 * Rotation whose matrix columns are right, up and back. The camera looks
 * along -back: (right, up, back) is right-handed, (right, up, forward) is not.
 */
function quatFromBasis(r, u, f) {
  // matrix columns: X = right, Y = up, Z = back
  const m00 = r[0], m10 = r[1], m20 = r[2];
  const m01 = u[0], m11 = u[1], m21 = u[2];
  const m02 = f[0], m12 = f[1], m22 = f[2];
  const trace = m00 + m11 + m22;
  let x, y, z, w;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    w = 0.25 / s; x = (m21 - m12) * s; y = (m02 - m20) * s; z = (m10 - m01) * s;
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    w = (m21 - m12) / s; x = 0.25 * s; y = (m01 + m10) / s; z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    w = (m02 - m20) / s; x = (m01 + m10) / s; y = 0.25 * s; z = (m12 + m21) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    w = (m10 - m01) / s; x = (m02 + m20) / s; y = (m12 + m21) / s; z = 0.25 * s;
  }
  const l = Math.hypot(x, y, z, w) || 1;
  return [x / l, y / l, z / l, w / l];
}

function quatRotate(q, v) {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}

const normalize3 = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Orientation looking along `forward` with `upHint` as close to screen-up as possible. */
function quatLook(forward, upHint) {
  const f = normalize3(forward);
  let r = cross3(f, upHint);
  if (Math.hypot(r[0], r[1], r[2]) < 1e-6) r = cross3(f, [1, 0, 0]);
  r = normalize3(r);
  const u = cross3(r, f);
  return quatFromBasis(r, u, [-f[0], -f[1], -f[2]]);
}

const quatForward = (q) => { const b = quatRotate(q, [0, 0, 1]); return [-b[0], -b[1], -b[2]]; };

// ---------------------------------------------------------------------------
// timeline construction
// ---------------------------------------------------------------------------

/** Positions of every body at `days`. */
function tourSetDay(days) {
  clock.simDays = clampSimulationDays(days);
  updateWorld(clock.simDays);
  lastSimulatedDay = clock.simDays;
  worldNeedsUpdate = false;
}

/** Signed angle, about the pole, from the sunward direction to a surface feature. */
function tourFeatureAngle(body, lon, lat) {
  const feature = featureWorldDirection(body, lon, lat);
  const { sunwardInPlane, sideways } = equatorialPoseBasis(sunwardDirection(body), bodyPole(body));
  return atan2(dot3(feature, sideways), dot3(feature, sunwardInPlane));
}

/** First day >= start on which the feature sits `angle` east of the subsolar meridian. */
function tourFacingDay(start, body, feature, angle) {
  const period = abs(body.spin || 0);
  if (!period) return start;
  const omega = TAU / body.spin; // negative for retrograde rotators
  let day = start;
  for (let pass = 0; pass < 2; pass++) {
    tourSetDay(day);
    const [lon, lat] = feature(day);
    let wait = (angle - tourFeatureAngle(body, lon, lat)) / omega;
    if (pass === 0) wait = ((wait % period) + period) % period;
    else wait = ((wait + 0.5 * period) % period + period) % period - 0.5 * period; // small correction
    day += wait;
  }
  return max(start, day);
}

/** Phase angle of the Earth seen from the Moon (degrees, 0 = full Earth). */
function tourEarthPhase(day) {
  tourSetDay(day);
  const earth = BODY[3];
  const moon = BODY[tourBodyIndex('moon')];
  const sx = -earth.pos[0], sy = -earth.pos[1], sz = -earth.pos[2];
  const mx = moon.pos[0] - earth.pos[0], my = moon.pos[1] - earth.pos[1], mz = moon.pos[2] - earth.pos[2];
  const cosine = (sx * mx + sy * my + sz * mz) / (hypot(sx, sy, sz) * hypot(mx, my, mz) || 1);
  return Math.acos(clamp(cosine, -1, 1)) / DEG;
}

/**
 * The Moon's shadow axis in display coordinates: the line from the Sun's
 * centre through the Moon's, and where it meets the Earth. Display distances
 * to the Sun are compressed, so this (not the true geometry) is what puts the
 * Moon exactly over the Sun on screen.
 */
function tourEclipseAxis() {
  const earth = BODY[3];
  const moon = BODY[tourBodyIndex('moon')];
  const sun = BODY[0].pos;
  const k = normalize3([moon.pos[0] - sun[0], moon.pos[1] - sun[1], moon.pos[2] - sun[2]]);
  const oc = [moon.pos[0] - earth.pos[0], moon.pos[1] - earth.pos[1], moon.pos[2] - earth.pos[2]];
  const b = dot3(oc, k);
  const radius = earth.R;
  const c = dot3(oc, oc) - radius * radius;
  const h = b * b - c;
  // closest approach of the axis to the Earth's centre (in radii)
  const miss = Math.sqrt(max(dot3(oc, oc) - b * b, 0)) / radius;
  const t = h >= 0 ? -b - Math.sqrt(h) : -b;
  const point = [oc[0] + k[0] * t, oc[1] + k[1] * t, oc[2] + k[2] * t];
  return { k, miss, normal: normalize3(point), point };
}

/** Display Sun radius scale that gives the true angular size seen from the Earth. */
function tourTrueSunScale() {
  const earth = BODY[3];
  const display = Math.hypot(earth.pos[0], earth.pos[1], earth.pos[2]);
  const trueDistance = max(earth.rAU || 1, 0.9) * AU_IN_EARTH_RADII;
  const base = trueScale ? SUN_RADIUS_TRUE : SUN_RADIUS_DISPLAY;
  return SUN_RADIUS_TRUE * display / trueDistance / base;
}

let tourEclipseCache = null;
/** Greatest eclipse of 2034-03-20 (searched once). */
function tourGreatestEclipse() {
  if (!tourEclipseCache) tourEclipseCache = findGreatestEclipse(TOUR_ECLIPSE_GUESS, 0.1, 1 / 720);
  return tourEclipseCache;
}

/** The eclipse site in the Earth's body frame, from the display shadow axis at `day`. */
function tourEclipseSite(day) {
  tourSetDay(day);
  const earth = BODY[3];
  const axis = tourEclipseAxis();
  const m = earth.mat, n = axis.normal;
  const local = normalize3([
    m[0] * n[0] + m[3] * n[1] + m[6] * n[2],
    m[1] * n[0] + m[4] * n[1] + m[7] * n[2],
    m[2] * n[0] + m[5] * n[1] + m[8] * n[2],
  ]);
  const ax = earth.axes ? earth.axes[0] : earth.R;
  const ay = earth.axes ? earth.axes[1] : earth.R;
  const az = earth.axes ? earth.axes[2] : earth.pol;
  const surface = 1 / Math.hypot(local[0] / ax, local[1] / ay, local[2] / az);
  return { local, radius: surface / earth.R, miss: axis.miss };
}

/** Build times, runs, the clock table and the arrival dates (once per tour start). */
function buildTourPlan() {
  const keys = TOUR_KEYS.map((key) => ({ ...key }));
  let time = 0;
  keys.forEach((key, i) => {
    key.t = time;
    key.i = i;
    key.index = tourBodyIndex(key.body);
    time += key.dt;
  });
  const total = time;
  // runs: consecutive keys on the same world share the run options of the first
  const runs = [];
  for (let i = 0; i < keys.length; i++) {
    if (i === 0 || keys[i].body !== keys[i - 1].body || keys[i].shot) runs.push({ first: i, last: i, opts: keys[i] });
    else runs[runs.length - 1].last = i;
    keys[i].run = runs.length - 1;
  }
  // per-key rate (days/s), default slow
  for (const key of keys) key.rate = key.rate ?? TOUR_SLOW;

  // base clock integral on a fine table
  const steps = Math.ceil(total / TOUR_TABLE_STEP) + 2;
  const base = new Float64Array(steps);
  const rateAt = (t) => {
    let i = 0;
    while (i < keys.length - 2 && keys[i + 1].t <= t) i++;
    const a = keys[i], b = keys[i + 1];
    const s = a.dt > 0 ? tourSmooth((t - a.t) / a.dt) : 0;
    return Math.exp(mix(Math.log(a.rate), Math.log(b.rate), s));
  };
  for (let i = 1; i < steps; i++) {
    const t0 = (i - 1) * TOUR_TABLE_STEP;
    base[i] = base[i - 1] + 0.5 * (rateAt(t0) + rateAt(t0 + TOUR_TABLE_STEP)) * TOUR_TABLE_STEP;
  }
  const plan = { keys, runs, total, base, extras: [], rateAt, site: null, cues: [], turnTracks: new Map() };
  tourPlan = plan;

  // Solve the arrival constraints in order: each adds a wait to its flight in.
  for (let i = 1; i < keys.length; i++) {
    const key = keys[i];
    if (key.litRings) {
      const arrivalBase = tourDayAt(key.t);
      tourSetDay(arrivalBase);
      key.litSide = dot3(sunwardDirection(BODY[key.index]), bodyPole(BODY[key.index])) < 0 ? -1 : 1;
    }
    if (!key.arrive) continue;
    const flight = keys[i - 1];
    const arrivalBase = tourDayAt(key.t);
    const body = BODY[key.index];
    let day = arrivalBase;
    if (key.arrive.eclipse) {
      // Land the greatest eclipse `lead` seconds after the target key, and
      // stand where the display shadow axis meets the ground at that instant.
      const target = keys.find((k) => k.id === key.arrive.eclipse);
      const greatest = tourGreatestEclipse().day;
      const lookahead = tourDayAt(target.t + (key.arrive.lead || 0)) - arrivalBase;
      day = greatest - lookahead;
      plan.site = tourEclipseSite(greatest);
    }
    if (key.arrive.moonPhase != null) {
      const target = key.arrive.phaseKey ? keys.find((k) => k.id === key.arrive.phaseKey) : key;
      const lookahead = tourDayAt(target.t) - arrivalBase;
      // The phase recurs twice a month (waxing and waning): take the first
      // date that is close enough, so the wait stays short.
      let bestError = Infinity;
      for (let step = 0; step < 124; step++) {
        const candidate = arrivalBase + 0.5 + step * 0.25;
        const error = abs(tourEarthPhase(candidate + lookahead) - key.arrive.moonPhase);
        if (error < bestError) { bestError = error; day = candidate; }
        if (error < 3) break;
      }
      if (key.arrive.facing) day -= 0.5; // the facing wait below adds up to one rotation
    }
    if (key.arrive.facing) day = tourFacingDay(day, body, TOUR_FEATURES[key.arrive.facing], key.arrive.at);
    plan.extras.push({ t0: flight.t, dt: flight.dt, days: max(0, day - arrivalBase) });
  }

  // Runs over rings lit from the south (and their moons' runs that follow)
  // keep ecliptic south up, so the levelled roll never wraps through 180 deg.
  runs.forEach((run, r) => {
    const body = BODY[run.opts.index];
    const previous = runs[r - 1];
    run.south = (run.opts.litRings && (run.opts.litSide ?? 1) < 0)
      || (!!previous && previous.south && body.parent > 0 && body.parent === previous.opts.index);
  });

  // Music cues: a swell into every chapter and a hit on arrival, plus the
  // keys' own cues (totality).
  for (let i = 1; i < keys.length; i++) {
    const key = keys[i];
    if (key.cap && key.run !== keys[i - 1].run) {
      plan.cues.push({ t: key.t, name: 'rise' }, { t: key.t + 0.05, name: 'hit' });
    }
    if (key.cue) plan.cues.push({ t: key.t + key.cue[1], name: key.cue[0] });
  }
  plan.cues.sort((a, b) => a.t - b.t);
  return plan;
}

/** Simulation day at tour time t. */
function tourDayAt(t) {
  const plan = tourPlan;
  const x = clamp(t, 0, plan.total) / TOUR_TABLE_STEP;
  const i = Math.min(Math.floor(x), plan.base.length - 2);
  let day = TOUR_START_DAY + mix(plan.base[i], plan.base[i + 1], x - i);
  for (const extra of plan.extras) {
    day += extra.days * tourSmoother(((t - extra.t0) / extra.dt - 0.18) / 0.64);
  }
  return day;
}

// ---------------------------------------------------------------------------
// camera poses
// ---------------------------------------------------------------------------

/** Run frame: reference axis (sunward, toward a body, or Earth's side for the Sun) and pole. */
function tourFrame(body, opts) {
  let reference;
  if (opts.toward) {
    const other = BODY[tourBodyIndex(opts.toward)];
    reference = normalize3([other.pos[0] - body.pos[0], other.pos[1] - body.pos[1], other.pos[2] - body.pos[2]]);
  } else if (opts.frame === 'ecliptic') {
    reference = normalize3(BODY[3].pos);
  } else if (opts.frame === 'site' && tourPlan?.site) {
    // the eclipse site, carried round by the Earth's rotation
    const m = body.mat, l = tourPlan.site.local;
    reference = [
      m[0] * l[0] + m[1] * l[1] + m[2] * l[2],
      m[3] * l[0] + m[4] * l[1] + m[5] * l[2],
      m[6] * l[0] + m[7] * l[1] + m[8] * l[2],
    ];
  } else {
    reference = sunwardDirection(body);
  }
  let pole = opts.frame === 'ecliptic' ? [0, 0, 1] : bodyPole(body);
  if (opts.frame === 'sunFrame' || opts.frame === 'site') {
    // Tilt the frame's equator to contain the reference: az = PI is exactly
    // opposite it (anti-sunward, inside the planet's shadow), whatever the
    // season, and az = el = 0 stands straight over an eclipse site.
    const along = dot3(pole, reference);
    pole = normalize3([pole[0] - reference[0] * along, pole[1] - reference[1] * along, pole[2] - reference[2] * along]);
  }
  return { ...equatorialPoseBasis(reference, pole), pole };
}

/** Hermite interpolation of one key field across a run, in tour time. */
function tourRunValue(run, field, t, log) {
  const keys = tourPlan.keys;
  const value = (i) => {
    const v = keys[i][field] ?? TOUR_DEFAULT_KEY[field];
    return log ? Math.log(v) : v;
  };
  if (run.first === run.last) return log ? Math.exp(value(run.first)) : value(run.first);
  let i = run.first;
  while (i < run.last - 1 && keys[i + 1].t <= t) i++;
  const a = keys[i], b = keys[i + 1];
  const h = b.t - a.t;
  const s = clamp((t - a.t) / h, 0, 1);
  const slope = (k) => {
    if (k === run.first) return 0.5 * (value(k + 1) - value(k)) / (keys[k + 1].t - keys[k].t);
    if (k === run.last) return 0.5 * (value(k) - value(k - 1)) / (keys[k].t - keys[k - 1].t);
    const s0 = (value(k) - value(k - 1)) / (keys[k].t - keys[k - 1].t);
    const s1 = (value(k + 1) - value(k)) / (keys[k + 1].t - keys[k].t);
    if (s0 * s1 <= 0) return 0;
    const avg = (value(k + 1) - value(k - 1)) / (keys[k + 1].t - keys[k - 1].t);
    return Math.sign(s0) * min(abs(avg), 2 * min(abs(s0), abs(s1)));
  };
  const m0 = slope(i) * h, m1 = slope(i + 1) * h;
  const s2 = s * s, s3 = s2 * s;
  const r = (2 * s3 - 3 * s2 + 1) * value(i) + (s3 - 2 * s2 + s) * m0 + (-2 * s3 + 3 * s2) * value(i + 1) + (s3 - s2) * m1;
  return log ? Math.exp(r) : r;
}

/** Camera offset from the run's body for the run state at time t (world units). */
function tourRunPose(run, t) {
  const opts = run.opts;
  const body = BODY[opts.index ?? tourBodyIndex(opts.body)];
  let az = tourRunValue(run, 'az', t);
  let el = tourRunValue(run, 'el', t);
  const lit = opts.litRings ? (opts.litSide ?? (dot3(sunwardDirection(body), bodyPole(body)) < 0 ? -1 : 1)) : 0;
  if (lit) el *= lit;
  let distance = tourRunValue(run, 'd', t, true);
  if (opts.frame === 'site' && tourPlan?.site) {
    // heights over the real ellipsoid surface, so d = 1.0004 is 2.5 km up
    distance = (tourPlan.site.radius + distance - 1) * body.R;
  } else distance *= opts.system ? compressHeliocentricRadius(30.1) : body.R;
  const { sunwardInPlane, sideways, pole } = tourFrame(body, opts);
  let side = 1;
  if (opts.sunSide && dot3(sunwardDirection(body), sideways) < 0) side = -1;
  const ce = cos(el), se = sin(el), ca = cos(az), sa = sin(az) * side;
  const offset = [
    ((sunwardInPlane[0] * ca + sideways[0] * sa) * ce + pole[0] * se) * distance,
    ((sunwardInPlane[1] * ca + sideways[1] * sa) * ce + pole[1] * se) * distance,
    ((sunwardInPlane[2] * ca + sideways[2] * sa) * ce + pole[2] * se) * distance,
  ];
  return {
    body, offset,
    position: [body.pos[0] + offset[0], body.pos[1] + offset[1], body.pos[2] + offset[2]],
    fov: tourRunValue(run, 'fov', t),
    w: tourRunValue(run, 'w', t),
    hz: tourRunValue(run, 'hz', t),
    ax: tourRunValue(run, 'ax', t),
    ay: tourRunValue(run, 'ay', t),
    level: tourRunValue(run, 'level', t),
    ev: tourRunValue(run, 'ev', t),
    sun: clamp(tourRunValue(run, 'sun', t), 0, 1),
    music: tourRunValue(run, 'music', t),
    elSide: lit || (el >= 0 ? 1 : -1),
  };
}

/** Orientation for a run state seen from `position`. */
function tourRunOrientation(run, state, position) {
  const opts = run.opts;
  const body = state.body;
  let forward = normalize3([body.pos[0] - position[0], body.pos[1] - position[1], body.pos[2] - position[2]]);
  if (opts.look && (state.w > 0 || state.hz > 0)) {
    const other = BODY[tourBodyIndex(opts.look)];
    let toward = normalize3([other.pos[0] - position[0], other.pos[1] - position[1], other.pos[2] - position[2]]);
    if (state.hz > 0) {
      // lower the gaze to the horizon under what it looks at
      const up = normalize3([position[0] - body.pos[0], position[1] - body.pos[1], position[2] - body.pos[2]]);
      const along = dot3(toward, up);
      const flat = normalize3([toward[0] - up[0] * along, toward[1] - up[1] * along, toward[2] - up[2] * along]);
      toward = normalize3([mix(toward[0], flat[0], state.hz), mix(toward[1], flat[1], state.hz), mix(toward[2], flat[2], state.hz)]);
    }
    const w = max(state.w, state.hz);
    forward = normalize3([mix(forward[0], toward[0], w), mix(forward[1], toward[1], w), mix(forward[2], toward[2], w)]);
  }
  const radialUp = opts.level === 'surface' || opts.levelUp === 'radial';
  // Level the horizon (local vertical, or the ring-plane normal on the
  // camera's side) instead of ecliptic north; the roll is blended as an angle,
  // so even a half-turn (skimming the south face of the rings) is smooth.
  // Over rings lit from the south the levelled up is ecliptic south: start
  // from that hemisphere, or blending the roll would wrap through 180 deg.
  let hint = [0, 0, run.south ? -1 : 1];
  let siteUp = null;
  if (opts.frame === 'site' && tourPlan?.site) {
    // Over the eclipse site, up is the site's vertical; looking straight
    // down, the top of the frame faces the Sun's azimuth.
    siteUp = tourFrame(body, opts).sunwardInPlane;
    const sun = normalize3([BODY[0].pos[0] - body.pos[0], BODY[0].pos[1] - body.pos[1], BODY[0].pos[2] - body.pos[2]]);
    const along = dot3(sun, siteUp);
    const sunFlat = normalize3([sun[0] - siteUp[0] * along, sun[1] - siteUp[1] * along, sun[2] - siteUp[2] * along]);
    // (seen from below, the Sun's side of the sky is the bottom of the frame)
    const facing = dot3(forward, siteUp);
    const k = -Math.sign(facing) * 3 * smoothstep(0.8, 0.99, abs(facing));
    hint = normalize3([siteUp[0] + sunFlat[0] * k, siteUp[1] + sunFlat[1] * k, siteUp[2] + sunFlat[2] * k]);
  }
  let q = quatLook(forward, hint);
  let level = opts.level === 'surface' ? 1 : state.level;
  if (level > 0) {
    let vertical;
    if (siteUp) vertical = siteUp;
    else if (radialUp) {
      vertical = normalize3([position[0] - body.pos[0], position[1] - body.pos[1], position[2] - body.pos[2]]);
    } else {
      const p = bodyPole(body);
      const side = state.elSide;
      vertical = [p[0] * side, p[1] * side, p[2] * side];
    }
    // looking (almost) along the vertical, the horizon has no direction
    level *= smoothstep(0.999, 0.7, abs(dot3(forward, vertical)));
    const levelled = quatLook(forward, vertical);
    const roll = angleAbout(quatRotate(q, [0, 1, 0]), quatRotate(levelled, [0, 1, 0]), forward);
    q = quatLook(forward, rotateAbout(quatRotate(q, [0, 1, 0]), forward, roll * level));
  }
  if (state.ax || state.ay) {
    // composition offsets: yaw about screen-up, then pitch about screen-right
    const r = quatRotate(q, [1, 0, 0]), u = quatRotate(q, [0, 1, 0]);
    const f = quatForward(q);
    const cy = cos(state.ax), sy = sin(state.ax);
    let f2 = [f[0] * cy - r[0] * sy, f[1] * cy - r[1] * sy, f[2] * cy - r[2] * sy];
    const cp = cos(state.ay), sp = sin(state.ay);
    f2 = [f2[0] * cp + u[0] * sp, f2[1] * cp + u[1] * sp, f2[2] * cp + u[2] * sp];
    q = quatLook(f2, u);
  }
  return q;
}

/** Rotate `v` about unit `axis` by `angle` (Rodrigues). */
function rotateAbout(v, axis, angle) {
  const c = cos(angle), sn = sin(angle), k = dot3(axis, v) * (1 - c);
  const x = cross3(axis, v);
  return [v[0] * c + x[0] * sn + axis[0] * k, v[1] * c + x[1] * sn + axis[1] * k, v[2] * c + x[2] * sn + axis[2] * k];
}

/** Wrap an angle difference into (-PI, PI]. */
const wrapAngle = (a) => a - TAU * Math.round(a / TAU);

/** Signed angle from a to b about axis n (all unit, a and b perpendicular to n). */
const angleAbout = (a, b, n) => atan2(dot3(cross3(a, b), n), dot3(a, b));

/**
 * Blend two orientations like a camera operator: pan in azimuth about the
 * ecliptic pole and tilt in elevation (stable even for a half-turn, unlike a
 * great circle between near-opposite axes), then roll by the interpolated
 * angle between the two screen-ups.
 */
/** Stable great-circle rotation axis from fa toward fb (with orthogonal fallback near pi). */
function tourTurnAxis(fa, fb, fallback) {
  const c = cross3(fa, fb);
  const cl = Math.hypot(c[0], c[1], c[2]);
  if (cl > 1e-5) return [c[0] / cl, c[1] / cl, c[2] / cl];
  const seed = fallback || (abs(fa[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0]);
  const p = cross3(fa, seed);
  const pl = Math.hypot(p[0], p[1], p[2]);
  if (pl > 1e-5) return [p[0] / pl, p[1] / pl, p[2] / pl];
  return normalize3(cross3(fa, [0, 1, 0]));
}

/**
 * Blend two orientations via coordinate-free 3D unit-vector slerp and
 * parallel-transported screen-up interpolation (no ecliptic-pole gimbal flip).
 */
function tourTurn(qa, qb, w, reference) {
  if (w <= 0) return qa;
  if (w >= 1) return qb;
  const fa = quatForward(qa), fb = quatForward(qb);
  const ua = quatRotate(qa, [0, 1, 0]), ub = quatRotate(qb, [0, 1, 0]);
  // The turn axis is the reference axis made perpendicular to the view; when
  // the view swings close to that axis, hand over smoothly to the great-circle
  // axis (a hard switch here made the view jump for a frame).
  let n = tourTurnAxis(fa, fb, null);
  if (reference?.axis) {
    const r = reference.axis;
    const d = dot3(r, fa);
    const p = [r[0] - fa[0] * d, r[1] - fa[1] * d, r[2] - fa[2] * d];
    const pl = Math.hypot(p[0], p[1], p[2]);
    const k = smoothstep(0.03, 0.25, pl);
    if (k >= 1) n = [p[0] / pl, p[1] / pl, p[2] / pl];
    else if (k > 0) {
      const side = dot3(p, n) < 0 ? -1 : 1; // never blend through opposite axes
      n = normalize3([
        n[0] * side * (1 - k) + p[0] / pl * k,
        n[1] * side * (1 - k) + p[1] / pl * k,
        n[2] * side * (1 - k) + p[2] / pl * k,
      ]);
    }
  }
  const e1 = fa;
  const e2 = normalize3(cross3(n, e1));
  const phi = atan2(dot3(fb, e2), dot3(fb, e1));
  const beta = Math.asin(clamp(dot3(fb, n), -1, 1));
  // Keep the direction chosen at the start of the turn only for near half-turns
  // (where the short way can flip sides); otherwise the shortest arc is
  // continuous and the wrap could jump when the live target swings past.
  // Once a flight's turn has begun, its pan and roll angles are unwrapped
  // against the last frame's, so a target swinging behind the camera never
  // flips the turn the other way round; the first frame takes the short way
  // (or, for a near half-turn, the side chosen at the start of the turn).
  const track = reference?.track;
  const unwrap = (value, previous, first) => (previous == null ? first : value + TAU * Math.round((previous - value) / TAU));
  const phiCont = unwrap(phi, track?.phi,
    reference?.theta0 == null || reference.theta0 < 2.6 ? phi : reference.theta0 + wrapAngle(phi - reference.theta0));
  const phiW = phiCont * w;
  const betaW = beta * w;
  const cpw = cos(phiW), spw = sin(phiW);
  const cpe = cos(phiCont), spe = sin(phiCont);
  const cbw = cos(betaW), sbw = sin(betaW);
  const e1Mid = [e1[0] * cpw + e2[0] * spw, e1[1] * cpw + e2[1] * spw, e1[2] * cpw + e2[2] * spw];
  const e1End = [e1[0] * cpe + e2[0] * spe, e1[1] * cpe + e2[1] * spe, e1[2] * cpe + e2[2] * spe];
  const f = normalize3([e1Mid[0] * cbw + n[0] * sbw, e1Mid[1] * cbw + n[1] * sbw, e1Mid[2] * cbw + n[2] * sbw]);
  const axisMid = normalize3(cross3(e1Mid, n));
  const axisEnd = normalize3(cross3(e1End, n));
  const uaT = rotateAbout(rotateAbout(ua, n, phiW), axisMid, betaW);
  const ub0 = rotateAbout(ub, axisEnd, -beta);
  const ub1 = rotateAbout(ub0, n, -(phiCont - phiW));
  const ubT = rotateAbout(ub1, axisMid, betaW);
  const rollDelta = angleAbout(uaT, ubT, f);
  const rollCont = unwrap(rollDelta, track?.roll,
    reference?.rollRef == null || abs(reference.rollRef) < 2.6 ? rollDelta : reference.rollRef + wrapAngle(rollDelta - reference.rollRef));
  if (track && tourTurnCommit) { track.phi = phiCont; track.roll = rollCont; }
  const roll = rollCont * w;
  return quatLook(f, rotateAbout(uaT, f, roll));
}

/** The segment at tour time t: a run, or the flight leaving key `from`. */
function tourSegment(t) {
  const keys = tourPlan.keys;
  let i = 0;
  while (i < keys.length - 1 && keys[i + 1].t <= t) i++;
  const key = keys[i];
  const next = keys[i + 1];
  if (next && next.run !== key.run) return { flight: true, from: key, to: next, s: clamp((t - key.t) / key.dt, 0, 1) };
  return { flight: false, run: tourPlan.runs[key.run] };
}

/**
 * Weight of the pan from the world left behind to the next one: it starts a
 * little before the flight and ends half-way, so even a half-turn is gentle.
 */
const TOUR_TURN_LEAD = 1.2;
// A dolly-zoom departure holds the world left behind first, then whips round.
const tourTurnWeight = (t, flightKey) => (flightKey.zoomOut
  ? tourSmoother((t - (flightKey.t + 0.26 * flightKey.dt)) / (0.36 * flightKey.dt))
  : tourSmoother((t - (flightKey.t - TOUR_TURN_LEAD)) / (TOUR_TURN_LEAD + 0.5 * flightKey.dt)));

/** Turn reference, computed once per frame per flight (the smoothing window asks a dozen times). */
function tourTurnReference(runA, runB, flightKey, nextKey) {
  const cache = tourPlan.turnCache;
  if (cache && cache.has(flightKey.i)) return cache.get(flightKey.i);
  const reference = tourTurnReferenceUncached(runA, runB, flightKey, nextKey);
  if (!tourPlan.turnTracks.has(flightKey.i)) tourPlan.turnTracks.set(flightKey.i, { phi: null, roll: null });
  reference.track = tourPlan.turnTracks.get(flightKey.i);
  if (cache) cache.set(flightKey.i, reference);
  return reference;
}

/** Rotation axis and roll delta at the start of the turn out of run A into run B. */
function tourTurnReferenceUncached(runA, runB, flightKey, nextKey) {
  const start = tourRunPose(runA, flightKey.t - TOUR_TURN_LEAD);
  const qa = tourRunOrientation(runA, start, start.position);
  const qb = tourRunOrientation(runB, tourRunPose(runB, nextKey.t), start.position);
  const fa = quatForward(qa), fb = quatForward(qb);
  const ua = quatRotate(qa, [0, 1, 0]), ub = quatRotate(qb, [0, 1, 0]);
  const axis = tourTurnAxis(fa, fb, null);
  const theta0 = Math.acos(clamp(dot3(fa, fb), -1, 1));
  const fMid = theta0 > 1e-5 ? rotateAbout(fa, axis, theta0 * 0.5) : fa;
  const uaMid = theta0 > 1e-5 ? rotateAbout(ua, axis, theta0 * 0.5) : ua;
  const ubMid = theta0 > 1e-5 ? rotateAbout(ub, axis, -theta0 * 0.5) : ub;
  return { axis, theta0, rollRef: angleAbout(uaMid, ubMid, fMid) };
}

/** Full camera pose at tour time t, from the current world state. */
function tourPose(t) {
  const segment = tourSegment(t);
  if (!segment.flight) {
    const run = segment.run;
    const state = tourRunPose(run, t);
    let q = tourRunOrientation(run, state, state.position);
    const keys = tourPlan.keys;
    const last = keys[run.last], next = keys[run.last + 1];
    if (next && t > last.t - TOUR_TURN_LEAD) {
      const nextRun = tourPlan.runs[next.run];
      const qb = tourRunOrientation(nextRun, tourRunPose(nextRun, next.t), state.position);
      q = tourTurn(q, qb, tourTurnWeight(t, last), tourTurnReference(run, nextRun, last, next));
    }
    return { position: state.position, q, fov: state.fov, ev: state.ev, sun: state.sun, music: state.music };
  }
  const { from, to, s } = segment;
  const runA = tourPlan.runs[from.run], runB = tourPlan.runs[to.run];
  const a = tourRunPose(runA, from.t);
  const b = tourRunPose(runB, to.t);
  const pa = a.position, pb = b.position;
  const chord = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
  const distance = Math.hypot(chord[0], chord[1], chord[2]) || 1;
  // Cubic arc: leave A straight out along the camera's offset and come into B
  // straight down its offset, so neither world swings across the frame at the
  // ends; lift out of the ecliptic, and bow around the Sun if the chord grazes it.
  const dA = Math.hypot(a.offset[0], a.offset[1], a.offset[2]);
  const dB = Math.hypot(b.offset[0], b.offset[1], b.offset[2]);
  // The tangents lean toward the other world so the arc never wraps around one.
  const moonToParent = a.body.parent > 0 && BODY[a.body.parent] === b.body;
  const parentToMoon = b.body.parent > 0 && BODY[b.body.parent] === a.body;
  const parentBody = moonToParent ? b.body : parentToMoon ? a.body : null;
  const reach = 0.32 * distance;
  const cd = [chord[0] / distance, chord[1] / distance, chord[2] / distance];
  const uA = [a.offset[0] / dA, a.offset[1] / dA, a.offset[2] / dA];
  let outA;
  if (moonToParent) {
    const relA = [pa[0] - b.body.pos[0], pa[1] - b.body.pos[1], pa[2] - b.body.pos[2]];
    const rA = Math.hypot(relA[0], relA[1], relA[2]) || 1;
    const uOut = [relA[0] / rA, relA[1] / rA, relA[2] / rA];
    outA = normalize3([uOut[0] * 1.1 + cd[0] * 0.45, uOut[1] * 1.1 + cd[1] * 0.45, uOut[2] * 1.1 + cd[2] * 0.45 + 0.55]);
  } else {
    const behind = smoothstep(-0.2, -0.75, dot3(uA, cd));
    let latX = 0, latY = 0, latZ = 0;
    if (behind > 0) {
      let lat = cross3([0, 0, 1], uA);
      if (Math.hypot(lat[0], lat[1], lat[2]) < 1e-4) lat = [1, 0, 0];
      lat = normalize3(lat);
      // swing out on the side the chord leans to; a smooth sign, or the arc
      // jumps across when a moving destination crosses the plane
      const sideways = clamp(dot3(lat, cd) / 0.15, -1, 1) * behind * 1.4;
      latX = lat[0] * sideways;
      latY = lat[1] * sideways;
      latZ = lat[2] * sideways;
    }
    outA = normalize3([uA[0] + cd[0] * 1.2 + latX, uA[1] + cd[1] * 1.2 + latY, uA[2] + cd[2] * 1.2 + latZ]);
  }
  const outB = normalize3([b.offset[0] / dB - cd[0] * 1.2, b.offset[1] / dB - cd[1] * 1.2, b.offset[2] / dB - cd[2] * 1.2]);
  const c1 = [pa[0] + outA[0] * reach, pa[1] + outA[1] * reach, pa[2] + outA[2] * reach + 0.10 * distance];
  const c2 = [pb[0] + outB[0] * reach, pb[1] + outB[1] * reach, pb[2] + outB[2] * reach + 0.10 * distance];
  if (a.body.kind !== 0 || runA.opts.system) {
    const along = clamp(-dot3(pa, chord) / (distance * distance), 0, 1);
    const closest = [pa[0] + chord[0] * along, pa[1] + chord[1] * along, pa[2] + chord[2] * along];
    const closestDistance = Math.hypot(closest[0], closest[1], closest[2]);
    const mid = [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, (pa[2] + pb[2]) / 2];
    const safe = max(BODY[0].R * 6, 0.35 * Math.hypot(mid[0], mid[1], mid[2]));
    if (closestDistance < safe) {
      const away = closestDistance > 1e-6 ? normalize3(closest) : [0, 0, 1];
      const push = 1.4 * (safe - closestDistance);
      for (const c of [c1, c2]) { c[0] += away[0] * push; c[1] += away[1] * push; c[2] += away[2] * push; }
    }
  }
  // Keep the arc clear of the worlds at either end (and of a moon's parent):
  // a transit or eclipse framing can sit right behind a planet, and the
  // straight way in would go through it.
  const clearOf = [a.body, b.body];
  if (parentBody && !clearOf.includes(parentBody)) clearOf.push(parentBody);
  for (const body of clearOf) {
    const fromA = Math.hypot(pa[0] - body.pos[0], pa[1] - body.pos[1], pa[2] - body.pos[2]);
    const fromB = Math.hypot(pb[0] - body.pos[0], pb[1] - body.pos[1], pb[2] - body.pos[2]);
    const wanted = body === parentBody ? body.R * (body.ring ? 4.5 : 4.0) : body.R * (body.ring ? 2.8 : 2.2);
    const safe = min(wanted, 0.85 * fromA, 0.85 * fromB);
    if (!(safe > body.R)) continue;
    const pushClear = (pt) => {
      const dx = pt[0] - body.pos[0], dy = pt[1] - body.pos[1], dz = pt[2] - body.pos[2];
      const dp = Math.hypot(dx, dy, dz);
      if (dp >= safe) return;
      const away = normalize3([dx, dy, dz + safe * 0.6]);
      const push = 1.4 * (safe - dp);
      for (const c of [c1, c2]) { c[0] += away[0] * push; c[1] += away[1] * push; c[2] += away[2] * push; }
    };
    const rel = [body.pos[0] - pa[0], body.pos[1] - pa[1], body.pos[2] - pa[2]];
    const along = clamp(dot3(rel, chord) / (distance * distance), 0, 1);
    pushClear([pa[0] + chord[0] * along, pa[1] + chord[1] * along, pa[2] + chord[2] * along]);
    for (const bu of [0.1, 0.25, 0.5, 0.75, 0.9]) {
      const bi = 1 - bu;
      const w0 = bi * bi * bi, w1 = 3 * bi * bi * bu, w2 = 3 * bi * bu * bu, w3 = bu * bu * bu;
      pushClear([
        w0 * pa[0] + w1 * c1[0] + w2 * c2[0] + w3 * pb[0],
        w0 * pa[1] + w1 * c1[1] + w2 * c2[1] + w3 * pb[1],
        w0 * pa[2] + w1 * c1[2] + w2 * c2[2] + w3 * pb[2],
      ]);
    }
  }
  // Exponential departure and arrival: logit of the arc parameter is linear in eased time.
  const u0 = clamp(0.4 * dA / distance, 1e-9, 0.25);
  const u1 = 1 - clamp(0.4 * dB / distance, 1e-9, 0.25);
  const eased = mix(s, tourSmoother(s), 0.6);
  const logit = (x) => Math.log(x / (1 - x));
  const l = mix(logit(u0), logit(u1), eased);
  const u = clamp((1 / (1 + Math.exp(-l)) - u0) / (u1 - u0), 0, 1);
  const iu = 1 - u;
  const b0 = iu * iu * iu, b1 = 3 * iu * iu * u, b2 = 3 * iu * u * u, b3 = u * u * u;
  const position = [
    b0 * pa[0] + b1 * c1[0] + b2 * c2[0] + b3 * pb[0],
    b0 * pa[1] + b1 * c1[1] + b2 * c2[1] + b3 * pb[1],
    b0 * pa[2] + b1 * c1[2] + b2 * c2[2] + b3 * pb[2],
  ];
  // Turn from the world left behind to the one ahead in the first half of the
  // flight: the view axis swings along a great circle (a yaw-like pan when the
  // two are opposite) while screen-up blends separately, so a half-turn never
  // rolls the horizon over.
  const qa = tourRunOrientation(runA, a, position);
  const qb = tourRunOrientation(runB, b, position);
  const q = tourTurn(qa, qb, tourTurnWeight(t, from), tourTurnReference(runA, runB, from, to));
  // a slightly wider lens in mid-flight sells the speed
  let fov = mix(a.fov, b.fov, tourSmooth(s)) + 7 * Math.sin(PI * s) ** 2;
  // Dolly zooms: the lens that keeps a world at the size it had at its key.
  const lockedFov = (state, reference) => {
    const body = state.body;
    const now = Math.hypot(position[0] - body.pos[0], position[1] - body.pos[1], position[2] - body.pos[2]);
    return 2 * Math.atan(tan(0.5 * state.fov * DEG) * reference / max(now, 1e-9)) / DEG;
  };
  if (from.zoomOut) {
    const hold = 1 - tourSmooth((s - 0.2) / 0.36);
    if (hold > 0) fov = Math.exp(mix(Math.log(fov), Math.log(max(lockedFov(a, dA), 0.8)), hold));
  }
  if (to.zoomIn) {
    const lock = tourSmooth((s - 0.55) / 0.22);
    if (lock > 0) fov = Math.exp(mix(Math.log(fov), Math.log(max(lockedFov(b, dB), 1.2)), lock));
  }
  // Music swells through every flight.
  const base = mix(a.music, b.music, s);
  const music = base + (0.92 - base) * Math.sin(PI * s) ** 0.8;
  return {
    position, q, fov, music,
    ev: mix(a.ev, b.ev, tourSmooth((s - 0.3) / 0.4)),
    sun: mix(a.sun, b.sun, tourSmooth((s - 0.25) / 0.5)),
  };
}

/** Exposure for the segment at t: a world's own, blended in log space during flights. */
function tourExposureAt(t) {
  const exposureFor = (index) => {
    const saved = focus;
    focus = index;
    const value = computeExposureTarget();
    focus = saved;
    return max(value, 1e-4);
  };
  const segment = tourSegment(t);
  if (!segment.flight) return exposureFor(segment.run.opts.index) * 2 ** tourRunValue(segment.run, 'ev', t);
  const runA = tourPlan.runs[segment.from.run], runB = tourPlan.runs[segment.to.run];
  const ea = exposureFor(segment.from.index) * 2 ** tourRunValue(runA, 'ev', segment.from.t);
  const eb = exposureFor(segment.to.index) * 2 ** tourRunValue(runB, 'ev', segment.to.t);
  return Math.exp(mix(Math.log(ea), Math.log(eb), tourSmooth((segment.s - 0.3) / 0.4)));
}

// ---------------------------------------------------------------------------
// lifecycle
// ---------------------------------------------------------------------------

/** Begin (or restart) the cinematic tour. */
function startTour() {
  if (!TOUR_KEYS.every((key) => tourBodyIndex(key.body) >= 0)) return;
  travel = null;
  cinematicOrbitTime = 0;
  orbitDrag = null;
  releaseMovementKeys();
  const saved = { days: clock.simDays, speedIndex, orbits, labels, fov: fovDegrees, freeView, followFocus, minimapVisible, trueScale, focus };
  // The tour flies at true distances: the scale the user had is restored after.
  setTrueScale(true);
  $('fade').style.transition = '';
  buildTourPlan();
  tour = { t: 0, saved, caption: -1, labels: false, speed: tourSpeed, cue: 0 };
  freeView = false;
  followFocus = true;
  orbits = true;
  labels = true;
  infoVisible = false;
  openPopover(null);
  tourSeek(0);
  setTourSpeed(tourSpeed);
  applyBodyClass();
  startMusic();
  announceSr(T('srTourStart'));
}

/**
 * Leave the tour, restoring the user's clock, scale and view toggles. An
 * interrupted tour leaves the camera where it was relative to the world in
 * view; a finished one goes back to the title screen.
 */
function stopTour(completed = false) {
  if (!tour) return;
  const saved = tour.saved;
  tour = null;
  stopMusic(completed ? 3.5 : 1.2);
  sunRadiusScale = 1;
  updateSunRadius();
  const held = BODY[focus];
  const offset = [camera.x - held.pos[0], camera.y - held.pos[1], camera.z - held.pos[2]];
  clock.simDays = saved.days;
  const rescaled = setTrueScale(saved.trueScale);
  updateWorld(clock.simDays);
  lastSimulatedDay = clock.simDays;
  worldNeedsUpdate = true;
  camera.x = held.pos[0] + offset[0];
  camera.y = held.pos[1] + offset[1];
  camera.z = held.pos[2] + offset[2];
  // Mid-flight, a 1:1 offset means nothing in the compressed layout.
  if (rescaled && Math.hypot(offset[0], offset[1], offset[2]) > 200 * held.R) snapPose(focus, 0.9, 0.3);
  setSpeed(saved.speedIndex);
  orbits = saved.orbits;
  labels = saved.labels;
  minimapVisible = saved.minimapVisible;
  freeView = !!saved.freeView;
  followFocus = !freeView;
  setFov(saved.fov);
  // The camera keeps its last framing: resync the follow bookkeeping so the
  // clock jump back to the user's date carries the camera with the body.
  lastFocusIndex = focus;
  lastFocusPosition[0] = BODY[focus].pos[0];
  lastFocusPosition[1] = BODY[focus].pos[1];
  lastFocusPosition[2] = BODY[focus].pos[2];
  camera.roll = 0;
  $('fade').style.opacity = '0';
  $('cap').className = '';
  bodyElement.classList.remove('tl', 'tq');
  applyBodyClass();
  if (completed) {
    // Back to the title screen, over the world the user started from, with
    // the slow menu orbit fading in out of the tour's last black frame.
    focus = saved.focus;
    snapPose(focus, 0.95, 0.30);
    travel = null;
    lastFocusIndex = focus;
    lastFocusPosition[0] = BODY[focus].pos[0];
    lastFocusPosition[1] = BODY[focus].pos[1];
    lastFocusPosition[2] = BODY[focus].pos[2];
    exposure = exposureTarget = computeExposureTarget();
    cinematicOrbitTime = 0;
    experienceBegun = false;
    const fade = $('fade');
    fade.style.transition = '';
    fade.style.opacity = '1';
    void fade.offsetWidth; // commit the black frame before fading out of it
    fade.style.transition = 'opacity 1.6s ease';
    fade.style.opacity = '0';
    $('d').innerHTML = `<span></span>${T('begin')}`;
    playUiTone(392, 0.03);
    announceSr(T('srTourEnd'));
    setMenuOpen(true);
  }
  updateHud();
}

function toggleTour() {
  if (tour) stopTour();
  else startTour();
}

/** Tour playback speed: 0.5x, 1x, 2x or 5x (5x also hides every caption). */
function setTourSpeed(speed) {
  tourSpeed = TOUR_SPEEDS.includes(speed) ? speed : 1;
  if (tour) tour.speed = tourSpeed;
  for (const button of document.querySelectorAll('#tourspeed button')) {
    button.setAttribute('aria-pressed', String(Number(button.dataset.speed) === tourSpeed));
  }
  bodyElement.classList.toggle('tq', !!tour && tourSpeed >= 5);
}

/** Jump the tour clock (skips, headless poses). */
function tourSeek(t) {
  if (!tour) return;
  tour.t = clamp(t, 0, tourPlan.total);
  // cues behind the new time are spent
  tour.cue = tourPlan.cues.findIndex((cue) => cue.t >= tour.t - 0.05);
  if (tour.cue < 0) tour.cue = tourPlan.cues.length;
  tourSetDay(tourDayAt(tour.t));
}

/** Arrow keys: jump to the flight into the next (or previous) captioned world. */
function skipTourShot(delta) {
  if (!tour) return;
  const keys = tourPlan.keys;
  const chapters = [0];
  for (let i = 1; i < keys.length; i++) {
    if (keys[i].cap && keys[i].run !== keys[i - 1].run) chapters.push(keys[i - 1].t);
  }
  const t = tour.t;
  let target;
  if (delta > 0) target = chapters.find((c) => c > t + 0.5);
  else target = [...chapters].reverse().find((c) => c < t - 2.5) ?? 0;
  if (target == null) { stopTour(true); return; }
  tourPlan.turnTracks = new Map();
  tourSeek(target);
}

/** Current simulation rate (for the HUD and audio). */
const tourRate = () => (tour && tourPlan ? tourPlan.rateAt(tour.t) * (tour.speed || 1) : 0);

/** Advance the tour clock (before the world update, so the camera sees this frame's bodies). */
function advanceTourClock(dt) {
  if (!tour || headlessMode) return;
  // A hitch must not become a jump: the clock never advances more than two frames at once.
  tour.t += min(dt, 1 / 30) * (tour.speed || 1);
  if (tour.t >= tourPlan.total) { stopTour(true); return; }
  clock.simDays = clampSimulationDays(tourDayAt(tour.t));
}

/** Adaptive quality may only change in the dark middle of a flight, never on a world. */
function tourAdaptWindow() {
  if (!tour) return true;
  const segment = tourSegment(tour.t);
  return segment.flight && segment.s > 0.3 && segment.s < 0.7;
}

/** Is the eclipse shot (or a flight into or out of it) on the ground? */
function tourOnGround(segment) {
  if (!segment.flight) return !!segment.run.opts.ground;
  return !!(tourPlan.runs[segment.from.run].opts.ground && tourPlan.runs[segment.to.run].opts.ground);
}

/** Drive the score from the tour: intensity, totality's bloom, and the cues ahead. */
function updateTourMusic(intensity, dt) {
  if (!music.playing) return;
  const keys = tourPlan.keys;
  const t = tour.t;
  let bloom = 0;
  for (const key of keys) if (key.bloom && t >= key.t - 0.6 && t < key.t + key.dt) bloom = 1;
  updateMusic(intensity, bloom, dt);
  if (!audioContext) return;
  const speed = tour.speed || 1;
  const now = audioContext.currentTime;
  const riser = min(1.6, 2.4 / speed);
  while (tour.cue < tourPlan.cues.length) {
    const cue = tourPlan.cues[tour.cue];
    const lead = cue.name === 'rise' ? riser : 0;
    const audioAt = now + (cue.t - t) / speed;
    if (audioAt - lead > now + MUSIC_LOOKAHEAD) break;
    if (audioAt > now - 0.25) {
      if (cue.name === 'rise') playMusicCue('rise', audioAt - riser, 1);
      else playMusicCue(cue.name, audioAt, 1);
    }
    tour.cue++;
  }
}

/** Place the camera; returns true while the tour owns it. */
function updateTourCamera(dt = 0) {
  if (!tour) return false;
  const t = tour.t;
  const segment = tourSegment(t);
  focus = segment.flight ? segment.to.index : segment.run.opts.index;
  tourPlan.turnCache = new Map();

  // Low-pass the pose over a Gaussian window. Positions are averaged in
  // log-polar coordinates about the world in view (directions summed, log
  // distances averaged), so an exponential approach or a close orbit is
  // smoothed without cutting corners; during a flight the two ends' averages
  // are blended. Quaternions are averaged on the hemisphere of the centre.
  tourTurnCommit = true;
  const centre = tourPose(t);
  tourTurnCommit = false;
  const window = tour.raw ? [[0, 1]] : TOUR_SMOOTH;
  const refs = segment.flight ? [BODY[segment.from.index], BODY[segment.to.index]] : [BODY[segment.run.opts.index]];
  const sums = refs.map(() => [0, 0, 0, 0]);
  let qx = 0, qy = 0, qz = 0, qw = 0, fov = 0, weights = 0;
  for (const [offset, weight] of window) {
    const pose = offset === 0 ? centre : tourPose(clamp(t + offset, 0, tourPlan.total));
    let q = pose.q;
    if (q[0] * centre.q[0] + q[1] * centre.q[1] + q[2] * centre.q[2] + q[3] * centre.q[3] < 0) q = [-q[0], -q[1], -q[2], -q[3]];
    refs.forEach((body, k) => {
      const dx = pose.position[0] - body.pos[0], dy = pose.position[1] - body.pos[1], dz = pose.position[2] - body.pos[2];
      const d = Math.hypot(dx, dy, dz) || 1e-9;
      const sum = sums[k];
      sum[0] += dx / d * weight; sum[1] += dy / d * weight; sum[2] += dz / d * weight;
      sum[3] += Math.log(d) * weight;
    });
    qx += q[0] * weight; qy += q[1] * weight; qz += q[2] * weight; qw += q[3] * weight;
    fov += Math.log(pose.fov) * weight;
    weights += weight;
  }
  const positions = refs.map((body, k) => {
    const sum = sums[k];
    const dir = normalize3([sum[0], sum[1], sum[2]]);
    const d = Math.exp(sum[3] / weights);
    return [body.pos[0] + dir[0] * d, body.pos[1] + dir[1] * d, body.pos[2] + dir[2] * d];
  });
  const blend = segment.flight ? tourSmooth((segment.s - 0.25) / 0.5) : 0;
  const position = positions.length > 1
    ? [mix(positions[0][0], positions[1][0], blend), mix(positions[0][1], positions[1][1], blend), mix(positions[0][2], positions[1][2], blend)]
    : positions[0];
  camera.x = position[0];
  camera.y = position[1];
  camera.z = position[2];
  const ql = Math.hypot(qx, qy, qz, qw) || 1;
  const q = [qx / ql, qy / ql, qz / ql, qw / ql];
  const forward = quatForward(q);
  const up = quatRotate(q, [0, 1, 0]);
  camera.yaw = atan2(forward[1], forward[0]);
  // no pitch limit: a turn may pass close to the zenith, and the roll below keeps the basis exact
  camera.pitch = Math.asin(clamp(forward[2], -0.9999999, 0.9999999));
  const cp = cos(camera.pitch), sp = sin(camera.pitch), cy = cos(camera.yaw), sy = sin(camera.yaw);
  const r0 = [sy, -cy, 0], u0 = [-sp * cy, -sp * sy, cp];
  camera.roll = atan2(-dot3(up, r0), dot3(up, u0));
  camera.upside = 1;
  camera.velocityX = camera.velocityY = camera.velocityZ = 0;
  // The shots are framed for 16:9: a narrower or portrait window widens the
  // view (partly, keeping the worlds large) so they never overflow the sides.
  const aspect = renderWidth / max(renderHeight, 1);
  const widen = aspect < 16 / 9 ? ((16 / 9) / aspect) ** 0.6 : 1;
  setFov(2 * Math.atan(tan(0.5 * Math.exp(fov / weights) * DEG) * widen) / DEG);
  pushCameraOutOfBodies(1.01, false, tourOnGround(segment) ? 3 : -1);
  // The eclipse needs the Sun at its true angular size seen from the Earth.
  const sunScale = centre.sun > 0 ? Math.exp(mix(0, Math.log(tourTrueSunScale()), centre.sun)) : 1;
  if (sunScale !== sunRadiusScale) {
    sunRadiusScale = sunScale;
    updateSunRadius();
  }
  updateTourMusic(centre.music, dt);

  // Fades, caption, labels and progress.
  const fade = max(1 - t / TOUR_FADE_IN, (t - (tourPlan.total - TOUR_FADE_OUT)) / TOUR_FADE_OUT);
  $('fade').style.opacity = String(clamp(fade, 0, 1));
  const keys = tourPlan.keys;
  let captionIndex = -1;
  for (let i = 0; i < keys.length; i++) {
    if (keys[i].cap && t >= keys[i].t + 0.4) captionIndex = i;
  }
  if (captionIndex !== tour.caption && captionIndex >= 0) {
    const cap = keys[captionIndex].cap;
    $('capk').textContent = cap.k;
    $('capt').textContent = cap.t;
    $('capp').textContent = cap.p;
    tour.caption = captionIndex;
    if (captionIndex > 0) announceSr(T('srTourStop').replace('{name}', cap.t));
  }
  const captionRunEnd = captionIndex >= 0 ? keys[tourPlan.runs[keys[captionIndex].run].last].t : 0;
  const captionOn = captionIndex >= 0 && t < min(keys[captionIndex].t + 0.4 + (keys[captionIndex].capFor || 4.8), captionRunEnd - 0.2)
    && t < tourPlan.total - 1.2;
  const captionClass = captionOn ? 'on' : '';
  if ($('cap').className !== captionClass) $('cap').className = captionClass;
  const showLabels = !segment.flight && (tour.speed || 1) < 5
    && keys.some((k) => k.run === segment.run.opts.run && k.labels && t >= k.t - 0.6 && t < k.t + k.dt + 0.2);
  if (showLabels !== tour.labels) {
    tour.labels = showLabels;
    bodyElement.classList.toggle('tl', showLabels);
  }
  $('tourbar').style.width = `${(100 * t / tourPlan.total).toFixed(2)}%`;
  return true;
}
