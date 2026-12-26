// ============================================================================
// math.js — scalar helpers, deterministic randomness, and 3x3 orientation math.
// Everything in this file is pure: no DOM, no WebGPU, no simulation state.
// ============================================================================

// Short aliases keep the many trigonometric formulas readable.
const {
  sin, cos, tan, atan, atan2, asin, acos, sqrt, abs, floor,
  min, max, round, PI, pow, exp, log2, hypot, imul, SQRT2,
} = Math;

const DEG = PI / 180;
const TAU = PI * 2;
/** Obliquity of the ecliptic at J2000 (23.4392911°). */
const EPS = 23.4392911 * DEG;

const clamp = (value, lower, upper) => (value < lower ? lower : value > upper ? upper : value);
const mix = (a, b, t) => a + (b - a) * t;

/** Hermite smoothstep between two edges. */
const smoothstep = (edge0, edge1, x) => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * Fraction of the solar disc still visible when a spherical caster of angular
 * radius `caster` is `separation` radians from the Sun's centre and the Sun has
 * angular radius `sun`. This is the exact circle-circle overlap, not a linear
 * penumbra ramp: it gives a real umbra when the caster is larger than the Sun,
 * a dark antumbra for an annular eclipse, and the correct partial phase.
 */
function sunVisibilityFraction(caster, sun, separation) {
  const a = max(caster, 0);
  const b = max(sun, 1e-6);
  const d = max(separation, 0);
  if (d >= a + b) return 1;
  if (d <= abs(b - a)) return a >= b ? 0 : 1 - (a * a) / (b * b);
  const a2 = a * a;
  const b2 = b * b;
  const d2 = d * d;
  const x = clamp((d2 + a2 - b2) / (2 * d * a), -1, 1);
  const y = clamp((d2 + b2 - a2) / (2 * d * b), -1, 1);
  const triangle = 0.5 * sqrt(max((-d + a + b) * (d + a - b) * (d - a + b) * (d + a + b), 0));
  const overlap = a2 * acos(x) + b2 * acos(y) - triangle;
  return clamp(1 - overlap / (PI * b2), 0, 1);
}

/**
 * Deterministic mulberry32 pseudo-random generator.
 * Ships the same star/belt/ring distribution on every load and screenshot.
 */
function createRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = imul(t ^ (t >>> 15), t | 1);
    t ^= t + imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// 3x3 row-major matrices. Body-local +Z is the true IAU 3D pole.
// ---------------------------------------------------------------------------
const identityMatrix3 = () => new Float64Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);

/**
 * Free-flight speed in world units per second. It grows with the height above
 * the nearest world, and never drops below a fraction of that world's radius
 * per second, so skimming a planet still crosses it in a few seconds.
 */
function flightSpeed(surface, warp, maxSpeed = 1200) {
  const speed = clamp(max(surface.distance * 0.55, surface.radius * 0.22), 0.004, maxSpeed);
  return speed * (warp ? 6 : 1);
}

/**
 * Speed cap for free flight. In 1:1 scale the planets are ~70x further apart
 * than in the cinematic layout (Neptune is 700 000 Earth radii out, not
 * 10 000), so a fixed cap turned a trip to the outer system into an hour.
 */
const flightSpeedCap = (isTrueScale) => (isTrueScale ? 6e4 : 400);
/**
 * Hard ceiling on the camera speed, boost and hold ramp included (world units
 * per second): Earth to Neptune takes about six seconds in the cinematic
 * layout, three at 1:1 — fast, but always a journey one can follow.
 */
const flightSpeedLimit = (isTrueScale, sunDistance = 0) =>
  // far out among the comets the limit grows, or the heliopause and the Oort
  // cloud would be hours away
  (isTrueScale ? 2.4e5 : 1600) * Math.max(1, sunDistance / (isTrueScale ? 2.3e6 : 15000));

/**
 * Height of a point above the ring plane of a body, or Infinity when it is not
 * over the ring annulus. `body` needs pos, R, ring [inner, outer] and `pole`.
 */
function heightOverRing(body, pole, x, y, z) {
  const dx = x - body.pos[0];
  const dy = y - body.pos[1];
  const dz = z - body.pos[2];
  const axial = dx * pole[0] + dy * pole[1] + dz * pole[2];
  const radial = hypot(dx - axial * pole[0], dy - axial * pole[1], dz - axial * pole[2]) / body.R;
  if (radial < body.ring[0] - 0.04 || radial > body.ring[1] + 0.04) return Infinity;
  return Math.abs(axial);
}

/**
 * 3D Euclidean distance from a point to a body's ring annulus [inner, outer]
 * in the equatorial plane. Smooth everywhere (no jump at the annulus edges).
 */
function distanceToRing(body, pole, x, y, z) {
  const dx = x - body.pos[0];
  const dy = y - body.pos[1];
  const dz = z - body.pos[2];
  const axial = dx * pole[0] + dy * pole[1] + dz * pole[2];
  const radial = hypot(dx - axial * pole[0], dy - axial * pole[1], dz - axial * pole[2]) / body.R;
  const dr = radial < body.ring[0] ? body.ring[0] - radial : radial > body.ring[1] ? radial - body.ring[1] : 0;
  return hypot(axial, dr * body.R);
}

/** Convert an IAU equatorial pole (RA/Dec degrees) to an ecliptic unit vector. */
function iauPoleToEcliptic(raDeg, decDeg, out = [0, 0, 0]) {
  const ra = raDeg * DEG;
  const dec = decDeg * DEG;
  const cosObliquity = cos(-EPS);
  const sinObliquity = sin(-EPS);
  const x = cos(dec) * cos(ra);
  const y = cos(dec) * sin(ra);
  const z = sin(dec);
  out[0] = x;
  out[1] = cosObliquity * y - sinObliquity * z;
  out[2] = sinObliquity * y + cosObliquity * z;
  return out;
}

/**
 * Build two unit vectors perpendicular to `pole` into `out`:
 * [ax, ay, az, bx, by, bz] (row-major rows, not columns).
 */
const eqBasisScratch = new Float64Array(6);
function eqBasis(pole, out) {
  const px = pole[0], py = pole[1], pz = pole[2];
  let ax, ay, az;
  if (hypot(px, py) < 1e-6) {
    ax = 1; ay = 0; az = 0;
  } else {
    const length = hypot(px, py) || 1;
    ax = -py / length; ay = px / length; az = 0;
  }
  const bx = py * az - pz * ay;
  const by = pz * ax - px * az;
  const bz = px * ay - py * ax;
  out[0] = ax; out[1] = ay; out[2] = az;
  out[3] = bx; out[4] = by; out[5] = bz;
  return out;
}

/** Body -> world rotation (row-major) from IAU pole + sidereal spin angle. */
function bodyRotationMatrix(pole, spin, out) {
  const basis = eqBasis(pole, eqBasisScratch);
  const ax = basis[0], ay = basis[1], az = basis[2], bx = basis[3], by = basis[4], bz = basis[5];
  const cs = cos(spin);
  const ss = sin(spin);
  out[0] = ax * cs + bx * ss; out[1] = -ax * ss + bx * cs; out[2] = pole[0];
  out[3] = ay * cs + by * ss; out[4] = -ay * ss + by * cs; out[5] = pole[1];
  out[6] = az * cs + bz * ss; out[7] = -az * ss + bz * cs; out[8] = pole[2];
  return out;
}

/**
 * IAU WGCCRE measures the prime meridian W from the node of the body's equator
 * on the ICRF equator (RA = alpha0 + 90 deg), while eqBasis() starts at the node
 * on the ecliptic. This is the angle between the two, to be added to W.
 */
function iauMeridianOffset(pole, raDeg) {
  const basis = eqBasis(pole, eqBasisScratch);
  const ax = basis[0], ay = basis[1], az = basis[2], bx = basis[3], by = basis[4], bz = basis[5];
  const node = iauPoleToEcliptic(raDeg + 90, 0);
  return Math.atan2(node[0] * bx + node[1] * by + node[2] * bz, node[0] * ax + node[1] * ay + node[2] * az);
}

/**
 * Body -> world rotation of a tidally locked world: longitude 0 (the +x axis)
 * points at the parent, as in the IAU frames of every synchronous satellite.
 */
function lockedRotationMatrix(pole, towardParent, out) {
  const pl = Math.hypot(pole[0], pole[1], pole[2]) || 1;
  const zx = pole[0] / pl, zy = pole[1] / pl, zz = pole[2] / pl;
  const d = towardParent[0] * zx + towardParent[1] * zy + towardParent[2] * zz;
  let xx = towardParent[0] - zx * d, xy = towardParent[1] - zy * d, xz = towardParent[2] - zz * d;
  const xl = Math.hypot(xx, xy, xz) || 1;
  xx /= xl; xy /= xl; xz /= xl;
  out[0] = xx; out[1] = zy * xz - zz * xy; out[2] = zx;
  out[3] = xy; out[4] = zz * xx - zx * xz; out[5] = zy;
  out[6] = xz; out[7] = zx * xy - zy * xx; out[8] = zz;
  return out;
}

/** Moon orbit plane -> world rotation (row-major), relative to the parent equator. */
function orbitRotationMatrix(pole, inc, node, out) {
  const basis = eqBasis(pole, eqBasisScratch);
  const ax = basis[0], ay = basis[1], az = basis[2], bx = basis[3], by = basis[4], bz = basis[5];
  const cn = cos(node), sn = sin(node);
  const ci = cos(inc), si = sin(inc);
  const ux = ax * cn + bx * sn, uy = ay * cn + by * sn, uz = az * cn + bz * sn;
  const vx = -ax * sn + bx * cn, vy = -ay * sn + by * cn, vz = -az * sn + bz * cn;
  out[0] = ux; out[1] = vx * ci + pole[0] * si; out[2] = -vx * si + pole[0] * ci;
  out[3] = uy; out[4] = vy * ci + pole[1] * si; out[5] = -vy * si + pole[1] * ci;
  out[6] = uz; out[7] = vz * ci + pole[2] * si; out[8] = -vz * si + pole[2] * ci;
  return out;
}

// ---------------------------------------------------------------------------
// Display scale. Directions stay exact; only the heliocentric radius is
// compressed (or 1:1 when the user toggles true scale).
// ---------------------------------------------------------------------------
let trueScale = false;
const AU_IN_EARTH_RADII = AU_KM / EARTH_RADIUS_KM;

/** Heliocentric display radius for a distance expressed in AU. */
function compressHeliocentricRadius(rAU) {
  return trueScale ? rAU * AU_IN_EARTH_RADII : ORBIT_SCALE * pow(rAU, ORBIT_EXPONENT);
}

/** Earth sidereal rotation angle, calibrated so Greenwich faces the Sun at the J2000 epoch. */
const earthRotationAngle = (days) => (280.46061837 + 360.98564736629 * days) * DEG + PI;


/**
 * Auto-exposure offset from the scene's mean log-luminance. The target keeps
 * the average of the exposed frame near 0.10, clamped to +/-2.5 stops so a
 * night-side or sunlit limb view never swings the whole exposure.
 */
function histogramEV(meanLum) {
  return clamp(Math.log2(0.10 / max(meanLum, 1e-5)), -2.5, 2.5);
}


/**
 * Display transform selector. 0 ACES (default), 1 AgX, 2 Khronos PBR Neutral.
 * Kept as a plain function so quality.js can resolve the query parameter
 * before the rest of the math module is initialised.
 */
function toneMapperIndex(name) {
  const key = String(name || '').toLowerCase();
  if (key === 'agx') return 1;
  if (key === 'pbr' || key === 'pbrneutral' || key === 'neutral') return 2;
  return 0;
}

/**
 * Camera offset of a shared link (`cam=x,y,z`, in radii of the focused body),
 * or null. It takes three numbers, not all close to zero: a camera left at the
 * centre of a world has no direction to be pushed out along. It also stays
 * within one light-year (c times a Julian year), far beyond anything drawn,
 * because a larger offset overflows the positions into Infinity and NaN.
 */
function parseLinkOffset(text, bodyRadius) {
  const parts = String(text ?? '').split(',');
  if (parts.length !== 3) return null;
  const offset = parts.map((part) => (part.trim() ? Number(part) : NaN));
  if (!offset.every(Number.isFinite)) return null;
  const length = hypot(offset[0], offset[1], offset[2]);
  const lightYear = SPEED_OF_LIGHT_KMS * 365.25 * 86400 / EARTH_RADIUS_KM;
  if (!(length > 1e-6) || !(length * bodyRadius < lightYear)) return null;
  return offset;
}


/** Number of mip levels for a power-of-two texture whose base edge is `base`. */
function mipChainLevels(base) {
  return 1 + Math.floor(Math.log2(max(base, 1)));
}

/** Edge length of mip `level` for a square power-of-two texture. */
function mipChainSize(base, level) {
  return Math.max(1, base >> level);
}


/** Number of mip levels in the half-resolution Hi-Z depth pyramid. */
function hiZLevelCount(width, height) {
  return 1 + Math.floor(Math.log2(Math.max(1, Math.max(width, height))));
}

// Geometric albedos (V) for apparent magnitudes of unresolved worlds.
const GEOMETRIC_ALBEDO = {
  mercury: 0.142, venus: 0.689, earth: 0.434, moon: 0.12, mars: 0.17, jupiter: 0.538, saturn: 0.499,
  uranus: 0.488, neptune: 0.442, pluto: 0.52, charon: 0.41, ceres: 0.09, vesta: 0.42, pallas: 0.16,
  hygiea: 0.07, eris: 0.96, makemake: 0.82, haumea: 0.8, io: 0.63, europa: 0.67, ganymede: 0.43,
  callisto: 0.22, titan: 0.22, rhea: 0.95, iapetus: 0.3, dione: 1.0, tethys: 1.23, enceladus: 1.38,
  triton: 0.72, titania: 0.35, oberon: 0.31, ariel: 0.53, umbriel: 0.26, phobos: 0.07, deimos: 0.07,
};
/** Apparent visual magnitude of a body seen from an AU position. */
function apparentMagnitude(body, at, observer) {
  const r = max(hypot(at[0], at[1], at[2]), 1e-6);
  const vx = observer[0] - at[0], vy = observer[1] - at[1], vz = observer[2] - at[2];
  const delta = max(hypot(vx, vy, vz), 1e-9);
  const cosAlpha = clamp(-(at[0] * vx + at[1] * vy + at[2] * vz) / (r * delta), -1, 1);
  const alpha = acos(cosAlpha);
  const phase = max((sin(alpha) + (PI - alpha) * cosAlpha) / PI, 1e-5);
  const albedo = GEOMETRIC_ALBEDO[body.id] ?? 0.25;
  const radiusAU = body.R * EARTH_RADIUS_KM / AU_KM;
  let m = -26.74 - 2.5 * Math.log10(albedo * (radiusAU / delta) ** 2 * phase / (r * r));
  if (body.id === 'saturn' && body.pole) {
    // the rings add up to ~1.3 mag when wide open (Meeus ch. 41)
    const sinB = abs(vx * body.pole[0] + vy * body.pole[1] + vz * body.pole[2]) / delta;
    m += -2.6 * sinB + 1.25 * sinB * sinB;
  }
  return m;
}

// The photosphere is ~1e5-1e6 times brighter than sunlit ring ice, so the Sun
// seen through a ring stays saturated until the direct transmission falls
// below ~1e-5 (only the B ring's dense core hides it).
const SUN_RING_CONTRAST = 2e5;
/** Share of Saturn's ring sheet left right around the camera, between the separate fragments (W_RING, rings.js). */
const RING_SHEET_FLOOR = 0.30;
/** Perceived fraction (0..1) of the Sun's disc and glare left behind a ring of direct transmission T. */
function sunThroughRing(transmission) {
  return clamp(transmission * SUN_RING_CONTRAST, 0, 1);
}

/**
 * How strongly a navigation marker shows (0..1) for a world of apparent
 * magnitude `magnitude` seen `sunSeparation` rad from a Sun of angular radius
 * `sunRadius` rad. A bright world in open sky gets the full dot; a faint one
 * keeps only a dim hint, so Venus outshines Mars as it does in the sky; inside
 * the Sun's glare (a few degrees beyond its disc) the dot fades out, as the
 * world itself would be lost there.
 */
function markerVisibility(magnitude, sunSeparation, sunRadius) {
  const bright = clamp((6.5 - magnitude) / 6.5, 0.12, 1);
  const glareEdge = sunRadius * 2 + 0.02;
  const glare = smoothstep(glareEdge, glareEdge + 0.1, sunSeparation);
  return bright * glare;
}

/**
 * Lunar phase from the Sun-Earth-Moon elongation (deg) and the sense of the
 * Moon's offset from the Sun: name key and illuminated fraction (0..1).
 */
function lunarPhase(elongationDeg, waxing) {
  const fraction = (1 - Math.cos(elongationDeg * Math.PI / 180)) / 2;
  let key;
  if (elongationDeg < 10) key = 'phaseNew';
  else if (elongationDeg > 170) key = 'phaseFull';
  else if (elongationDeg >= 80 && elongationDeg <= 100) key = waxing ? 'phaseFirstQuarter' : 'phaseLastQuarter';
  else if (elongationDeg < 80) key = waxing ? 'phaseWaxingCrescent' : 'phaseWaningCrescent';
  else key = waxing ? 'phaseWaxingGibbous' : 'phaseWaningGibbous';
  return { key, fraction };
}

/**
 * Season of a world from its pole and heliocentric position (ecliptic
 * vectors) and its orbit's inclination and node (deg): the subsolar latitude
 * and whether it is rising. Returns { key, subsolarDeg }, or null for a world
 * with almost no axial tilt.
 */
function planetSeason(pole, position, inclinationDeg = 0, nodeDeg = 0) {
  const r = Math.hypot(position[0], position[1], position[2]) || 1;
  const rx = position[0] / r, ry = position[1] / r, rz = position[2] / r;
  const I = inclinationDeg * Math.PI / 180, node = nodeDeg * Math.PI / 180;
  const nx = Math.sin(I) * Math.sin(node), ny = -Math.sin(I) * Math.cos(node), nz = Math.cos(I);
  const obliquity = Math.acos(Math.max(-1, Math.min(1, Math.abs(pole[0] * nx + pole[1] * ny + pole[2] * nz)))) * 180 / Math.PI;
  if (obliquity < 3) return null;
  const subsolarDeg = Math.asin(Math.max(-1, Math.min(1, -(pole[0] * rx + pole[1] * ry + pole[2] * rz)))) * 180 / Math.PI;
  // prograde motion: v ~ n x r_hat; the Sun's direction moves the opposite way
  const vx = ny * rz - nz * ry, vy = nz * rx - nx * rz, vz = nx * ry - ny * rx;
  const rising = -(pole[0] * vx + pole[1] * vy + pole[2] * vz) > 0;
  let key;
  if (subsolarDeg >= 0) key = rising ? 'seasonNSpring' : 'seasonNSummer';
  else key = rising ? 'seasonNWinter' : 'seasonNAutumn';
  return { key, subsolarDeg };
}

// ---------------------------------------------------------------------------
// Solar cycles 5-26: year of minimum and peak 13-month smoothed sunspot number
// (SILSO v2.0). Cycle 25 peaked near 160 in late 2024; cycle 26 is a
// projection, and later cycles repeat an average 11-year, 140 cycle. The
// sunspot, corona and aurora shaders read the same table (W_SOLAR_TABLE).
const SOLAR_CYCLES = [
  [1798.3, 82.0], [1810.6, 81.2], [1823.3, 119.2], [1833.9, 244.9], [1843.5, 219.9],
  [1855.9, 186.2], [1867.2, 234.0], [1878.9, 124.4], [1890.2, 146.5], [1902.0, 107.1],
  [1913.6, 175.7], [1923.6, 130.2], [1933.8, 198.6], [1944.2, 218.7], [1954.3, 285.0],
  [1964.9, 156.6], [1976.5, 232.9], [1986.8, 212.5], [1996.4, 180.3], [2008.9, 116.4],
  [2019.9, 160.0], [2030.9, 140.0],
];

/** Fast-rise, slow-decay profile of one cycle, 1 at maximum (x = 0.40). */
function cycleShape(x) {
  if (x < 0 || x >= 1.6) return 0;
  const w = x < 0.4 ? 0.17 : 0.30;
  return Math.exp(-(((x - 0.4) / w) ** 2));
}

/**
 * Solar activity at `days` from J2000: { activity } with 1 = sunspot number
 * 180, { phase } of the current cycle (0 at minimum). Mirrors the WGSL
 * solarActivity() in shader-lib.js.
 */
function solarActivity(days) {
  const n = SOLAR_CYCLES.length;
  const start = (k) => (SOLAR_CYCLES[k][0] - 2000) * 365.25 - 0.5;
  let activity = 0;
  let phase = 0;
  for (let k = 0; k < n; k++) {
    const length = k === n - 1 ? 4017.6 : start(k + 1) - start(k);
    const x = (days - start(k)) / length;
    activity += SOLAR_CYCLES[k][1] / 180 * cycleShape(x);
    if (x >= 0 && x < 1) phase = x;
  }
  const last = start(n - 1) + 4017.6;
  if (days >= last) {
    const x = (((days - last) / 4017.6) % 1 + 1) % 1;
    activity = 0.778 * (cycleShape(x) + cycleShape(x + 1));
    phase = x;
  }
  return { activity, phase };
}
