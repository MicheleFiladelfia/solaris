// ============================================================================
// vsop87.js — heliocentric VSOP87D positions for the eight major planets.
// The coefficients live in vsop87-data.js (truncated top terms), so the
// ephemeris is deterministic and single-file, with no external data file.
// ============================================================================

const VSOP87_MILLENNIA_DAYS = 365250;

/**
 * The tables as flat [a, b, c, a, b, c, ...] arrays, one per power of tau
 * (null where a table has none), packed once at load: destructuring the
 * nested term arrays allocated on every term of every frame.
 */
function packVsop87Series(series) {
  const packed = [];
  for (let n = 0; n < 6; n++) {
    const terms = series[String(n)];
    if (!terms) { packed.push(null); continue; }
    const flat = new Float64Array(terms.length * 3);
    for (let i = 0; i < terms.length; i++) {
      flat[i * 3] = terms[i][0];
      flat[i * 3 + 1] = terms[i][1];
      flat[i * 3 + 2] = terms[i][2];
    }
    packed.push(flat);
  }
  return packed;
}
const VSOP87_PACKED = {};
for (const id in VSOP87_DATA) {
  const data = VSOP87_DATA[id];
  VSOP87_PACKED[id] = { L: packVsop87Series(data.L), B: packVsop87Series(data.B), R: packVsop87Series(data.R) };
}

/** Evaluate one packed VSOP series (L, B or R) in its native units. */
function vsop87Series(series, tau) {
  let sum = 0;
  let power = 1;
  for (let n = 0; n < 6; n++) {
    const terms = series[n];
    if (!terms) continue;
    let termSum = 0;
    for (let i = 0; i < terms.length; i += 3) {
      termSum += terms[i] * cos(terms[i + 1] + terms[i + 2] * tau);
    }
    sum += termSum * power;
    power *= tau;
  }
  return sum;
}

/**
 * Heliocentric ecliptic rectangular coordinates in AU from VSOP87D.
 * `days` is days since J2000. Returns null for bodies without a VSOP table
 * (dwarfs, asteroids, Halley), which keep their JPL osculating elements.
 * The last result of each planet is kept: in one frame the light-time pass and
 * the Galilean and Saturnian theories ask for Jupiter and Saturn at the same
 * instant.
 */
const vsop87Last = {};
function vsop87Position(planetId, days, out) {
  const data = VSOP87_PACKED[planetId];
  if (!data) return null;
  const last = vsop87Last[planetId] || (vsop87Last[planetId] = new Float64Array(7).fill(NaN));
  if (last[0] !== days) {
    const tau = days / VSOP87_MILLENNIA_DAYS;
    const longitude = vsop87Series(data.L, tau);
    const latitude = vsop87Series(data.B, tau);
    const radius = vsop87Series(data.R, tau);
    const cosB = cos(latitude);
    last[0] = days;
    last[1] = radius * cosB * cos(longitude);
    last[2] = radius * cosB * sin(longitude);
    last[3] = radius * sin(latitude);
    last[4] = radius;
    last[5] = longitude;
    last[6] = latitude;
  }
  const x = last[1], y = last[2], z = last[3];
  if (out) {
    out[0] = x;
    out[1] = y;
    out[2] = z;
  }
  return { x, y, z, radius: last[4], longitude: last[5], latitude: last[6] };
}

// Heliocentric waypoints of a flyby sequence, in km: Earth at launch, each
// planet at closest approach, then the straight track four years after the
// last encounter, where the outbound path is already nearly straight.
const FLYBY_JOIN_DAYS = 1461;
function flybyWaypoints(probe) {
  if (probe.waypoints) return probe.waypoints;
  const list = [['earth', probe.launch], ...probe.flybys];
  const tmp = new Float64Array(3);
  const points = list.map(([id, iso, flyby]) => {
    const day = (Date.parse(iso) - EPOCH) / MS_PER_DAY;
    vsop87Position(id, day, tmp);
    return { day, id, flyby: flyby || 0, km: [tmp[0] * AU_KM, tmp[1] * AU_KM, tmp[2] * AU_KM] };
  });
  const joinDay = points[points.length - 1].day + FLYBY_JOIN_DAYS;
  const dt = (joinDay - probe.epoch) * 86400;
  points.push({ day: joinDay, id: null, km: [0, 1, 2].map((k) => probe.state[k] + probe.state[k + 3] * dt) });
  probe.waypoints = points;
  return points;
}

/**
 * Heliocentric km of a probe between two waypoints: radius and direction are
 * interpolated separately (a slerp about the Sun), so the cruise arcs around
 * the Sun like a transfer orbit instead of cutting a chord through it.
 */
function flybyCruisePosition(probe, days, out) {
  const points = flybyWaypoints(probe);
  let k = 0;
  while (k < points.length - 2 && days > points[k + 1].day) k++;
  const a = points[k], b = points[k + 1];
  const s = clamp((days - a.day) / (b.day - a.day), 0, 1);
  const ra = hypot(a.km[0], a.km[1], a.km[2]), rb = hypot(b.km[0], b.km[1], b.km[2]);
  const cosW = clamp((a.km[0] * b.km[0] + a.km[1] * b.km[1] + a.km[2] * b.km[2]) / (ra * rb), -1, 1);
  const w = Math.acos(cosW);
  const sw = max(sin(w), 1e-6);
  const fa = w < 1e-4 ? 1 - s : sin((1 - s) * w) / sw;
  const fb = w < 1e-4 ? s : sin(s * w) / sw;
  const r = ra + (rb - ra) * s;
  for (let i = 0; i < 3; i++) out[i] = (a.km[i] / ra * fa + b.km[i] / rb * fb) * r;
  const len = hypot(out[0], out[1], out[2]);
  for (let i = 0; i < 3; i++) out[i] *= r / max(len, 1e-6);
  return k;
}
