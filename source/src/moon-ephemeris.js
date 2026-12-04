// ============================================================================
// moon-ephemeris.js — Galilean satellite theory (Meeus ch. 44) and the
// parent-relative conversion into the simulation's ecliptic frame.
// The satellite formula is the classic low-accuracy Meeus series; the raw
// x/y/z values are apparent sky-plane coordinates in planet radii, so they are
// rotated by the Earth→planet line of sight and the ecliptic north pole.
// No external data file is needed.
// ============================================================================

const GALILEAN_IDS = ['io', 'europa', 'ganymede', 'callisto'];
const GALILEAN_RADII = [5.9057, 9.3966, 14.9883, 26.3627];

/** Apparent sky-plane Galilean coordinates in Jupiter radii. */
function galileanSkyPositions(jde) {
  const d = jde - 2451545.0;
  const p = PI / 180;
  const V = 172.74 * p + 0.00111588 * p * d;
  const M = 357.529 * p + 0.9856003 * p * d;
  const sV = sin(V);
  const N = 20.02 * p + 0.0830853 * p * d + 0.329 * p * sV;
  const J = 66.115 * p + 0.9025179 * p * d - 0.329 * p * sV;
  const sM = sin(M), cM = cos(M);
  const sN = sin(N), cN = cos(N);
  const s2M = sin(2 * M), c2M = cos(2 * M);
  const s2N = sin(2 * N), c2N = cos(2 * N);
  const A = 1.915 * p * sM + 0.02 * p * s2M;
  const B = 5.555 * p * sN + 0.168 * p * s2N;
  const K = J + A - B;
  const R = 1.00014 - 0.01671 * cM - 0.00014 * c2M;
  const r = 5.20872 - 0.25208 * cN - 0.00611 * c2N;
  const sK = sin(K), cK = cos(K);
  const delta = sqrt(r * r + R * R - 2 * r * R * cK);
  const psi = asin((R / delta) * sK);
  const lambda = 34.35 * p + 0.083091 * p * d + 0.329 * p * sV + B;
  const DS = 3.12 * p * sin(lambda + 42.8 * p);
  const DE = DS - 2.22 * p * sin(psi) * cos(lambda + 22 * p)
    - ((1.3 * p * (r - delta)) / delta) * sin(lambda - 100.5 * p);
  const dd = d - delta / 173;
  const u1 = 163.8069 * p + 203.4058646 * p * dd + psi - B;
  const u2 = 358.414 * p + 101.2916335 * p * dd + psi - B;
  const u3 = 5.7176 * p + 50.234518 * p * dd + psi - B;
  const u4 = 224.8092 * p + 21.48798 * p * dd + psi - B;
  const G = 331.18 * p + 50.310482 * p * dd;
  const H = 87.45 * p + 21.569231 * p * dd;
  const c1 = 0.473 * p * sin(2 * (u1 - u2));
  const c2 = 1.065 * p * sin(2 * (u2 - u3));
  const c3 = 0.165 * p * sin(G);
  const c4 = 0.843 * p * sin(H);
  const r1 = 5.9057 - 0.0244 * cos(2 * (u1 - u2));
  const r2 = 9.3966 - 0.0882 * cos(2 * (u2 - u3));
  const r3 = 14.9883 - 0.0216 * cos(G);
  const r4 = 26.3627 - 0.1939 * cos(H);
  const sDE = sin(DE), cDE = cos(DE);
  const xy = (u, radius) => {
    const su = sin(u), cu = cos(u);
    return [radius * su, -radius * cu * sDE, -radius * cu * cDE];
  };
  return [xy(u1 + c1, r1), xy(u2 + c2, r2), xy(u3 + c3, r3), xy(u4 + c4, r4)];
}

/** Rotate a sky-plane vector (east, north, line-of-sight) into ecliptic axes. */
function skyPlaneToEcliptic(sky, earth, planet, out) {
  let vx = planet.x - earth.x;
  let vy = planet.y - earth.y;
  let vz = planet.z - earth.z;
  const viewLength = hypot(vx, vy, vz) || 1;
  vx /= viewLength; vy /= viewLength; vz /= viewLength;
  // East = normalize(ecliptic north × view).
  let ex = -vy;
  let ey = vx;
  let ez = 0;
  const eastLength = hypot(ex, ey) || 1;
  ex /= eastLength; ey /= eastLength; ez = 0;
  // North = view × east.
  const nx = vy * ez - vz * ey;
  const ny = vz * ex - vx * ez;
  const nz = vx * ey - vy * ex;
  const [x, y, z] = sky;
  out[0] = x * ex + y * nx + z * vx;
  out[1] = x * ey + y * ny + z * vy;
  out[2] = x * ez + y * nz + z * vz;
  return out;
}

/**
 * Parent-relative ecliptic offsets for the four Galilean moons, in km.
 * The caller supplies the parent position only for the display conversion.
 */
function galileanParentOffsets(days) {
  const earthPos = vsop87Position('earth', days);
  const jupiterPos = vsop87Position('jupiter', days);
  if (!earthPos || !jupiterPos) return null;
  const sky = galileanSkyPositions(2451545.0 + days);
  const jupiterRadiusKm = 71492;
  const out = new Float64Array(4 * 3);
  for (let i = 0; i < 4; i++) {
    const offset = skyPlaneToEcliptic(sky[i], earthPos, jupiterPos, new Float64Array(3));
    out[i * 3] = offset[0] * jupiterRadiusKm;
    out[i * 3 + 1] = offset[1] * jupiterRadiusKm;
    out[i * 3 + 2] = offset[2] * jupiterRadiusKm;
  }
  return out;
}
