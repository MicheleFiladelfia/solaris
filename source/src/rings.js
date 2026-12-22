// ============================================================================
// rings.js — instanced ring-boulder data.
// Samples the real radial regions of Saturn/Uranus/Neptune/Jupiter, then gives
// each particle a Keplerian orbit, a steep power-law size, vertical thickness,
// albedo, and the ring style consumed by the shader.
// ============================================================================

// Each region is [innerRadius, outerRadius, opticalWeight] in planet radii.
const SATURN_RADIUS_KM = 60268;
const SATURN_RING_INNER = 1.110;
const SATURN_RING_OUTER = 2.340;
const SATURN_RING_REGIONS = [
  [1.112, 1.236, 0.06], // D ring
  [1.236, 1.526, 0.18], // C ring
  [1.526, 1.950, 0.95], // B ring
  [1.957, 2.025, 0.05], // Cassini division
  [2.025, 2.269, 0.55], // A ring
  [2.320, 2.333, 0.32], // F ring
];
const URANUS_RING_REGIONS = [
  [1.634, 1.670, 0.72], [1.744, 1.758, 0.80], [1.780, 1.796, 0.80],
  [1.842, 1.896, 0.90], [1.950, 1.964, 0.55], [1.992, 2.012, 1.00],
];

// Every named gap as [inner km, outer km, optical-depth residual], from the PDS
// Ring-Moon Systems Node table. The profile empties them and the particle
// sampler rejects them, so boulders never sit where the sheet is clear.
const SATURN_GAPS_KM = [
  [77748, 77926, 0.02],   // Colombo
  [87343, 87610, 0.02],   // Maxwell
  [88686, 88723, 0.05],   // Bond
  [90200, 90221, 0.10],   // Dawes
  [117570, 117930, 0.03], // Huygens
  [118188, 118284, 0.05], // Herschel
  [118590, 118628, 0.05], // Russell
  [118930, 118967, 0.05], // Jeffreys
  [119845, 120086, 0.04], // Laplace
  [120231, 120244, 0.20], // Bessel
  [120304, 120316, 0.20], // Barnard
  [133423, 133745, 0.004], // Encke
  [136487, 136522, 0.02], // Keeler
];
// Ringlets as [inner km, outer km, optical depth, albedo, warmth, dust]: dense
// icy ones first, then the faint dusty strands of the Encke gap.
const SATURN_RINGLETS_KM = [
  [77867, 77890, 3.00, 0.58, 0.15, 0.08],   // Titan (Colombo)
  [87480, 87539, 1.60, 0.62, 0.30, 0.06],   // Maxwell
  [88702, 88719, 1.00, 0.56, 0.20, 0.08],   // Bond
  [90138, 90200, 0.55, 0.50, 0.20, 0.08],   // Dawes
  [117806, 117824, 1.50, 0.70, 0.30, 0.06], // Huygens
  [117905, 117911, 0.60, 0.50, 0.10, 0.10], // Strange
  [118234, 118263, 0.12, 0.42, 0.00, 0.15], // Herschel
  [120037, 120078, 1.00, 0.62, 0.20, 0.08], // Laplace
  [133484, 133494, 0.03, 0.60, 0.00, 0.80], // Encke, inner strand
  [133576, 133596, 0.09, 0.62, 0.00, 0.80], // Pan's own ringlet
  [133710, 133720, 0.03, 0.60, 0.00, 0.80], // Encke, outer strand
];

/** Pick a radius from [start, end, weight] regions, proportional to area × weight. */
function pickWeightedRingRadius(random, regions) {
  let totalWeight = 0;
  for (const [start, end, weight] of regions) totalWeight += weight * (end - start);

  let choice = random() * totalWeight;
  for (const [start, end, weight] of regions) {
    const regionWeight = weight * (end - start);
    if (choice <= regionWeight) return start + (end - start) * random();
    choice -= regionWeight;
  }
  return regions[0][0];
}

function sampleRingRadius(random, style) {
  if (style === 0) return pickWeightedRingRadius(random, SATURN_RING_REGIONS);
  if (style === 1) return pickWeightedRingRadius(random, URANUS_RING_REGIONS);
  if (style === 2) {
    // Neptune: the narrow Le Verrier and Adams rings plus the dusty Galle
    // ring and Lassell plateau.
    const pick = random();
    if (pick < 0.12) return 2.148 + (random() - 0.5) * 0.008;
    if (pick < 0.24) return 2.541 + (random() - 0.5) * 0.003;
    if (pick < 0.55) return 1.67 + 0.07 * random();
    return 2.15 + 0.17 * random();
  }
  // Jupiter's faint gossamer rings.
  return 1.41 + 0.83 * random();
}

function isInsideSaturnGap(radius) {
  const km = radius * SATURN_RADIUS_KM;
  for (const [start, end] of SATURN_GAPS_KM) {
    if (km > start && km < end) return true;
  }
  return false;
}

/**
 * Normal reflectance of a Saturnian ring particle at this radius. The C ring is
 * dark, brown, carbon-contaminated regolith; the B ring is nearly pure water
 * ice and the A ring only slightly dirtier; the Cassini division is fine dust.
 */
function saturnRingAlbedo(radius) {
  if (radius < 1.240) return 0.24;
  if (radius < 1.310) return 0.30;
  if (radius < 1.527) return 0.34 + 0.22 * clamp((radius - 1.310) / 0.19, 0, 1);
  if (radius < 1.951) return 0.66 + 0.30 * clamp((radius - 1.660) / 0.27, 0, 1);
  if (radius < 2.027) return 0.32;
  if (radius < 2.270) return 0.70 + 0.14 * clamp((radius - 2.035) / 0.20, 0, 1);
  return 0.62;
}

function ringHash1D(n) {
  const x = sin(n * 127.1 + 311.7) * 43758.5453123;
  return x - floor(x);
}

function ringValueNoise1D(x) {
  const i = floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return mix(ringHash1D(i), ringHash1D(i + 1), u) * 2 - 1;
}

/** One radial octave of plateaus with sharp, irregularly placed edges (-1..1): how dense ring structure actually looks. */
function ringSteps1D(x) {
  const i = floor(x);
  const f = x - i;
  const edge = 0.28 + 0.44 * ringHash1D(i + 0.37);
  return mix(ringHash1D(i), ringHash1D(i + 1), smoothstep(edge - 0.16, edge + 0.16, f)) * 2 - 1;
}

const ringPlateau = (r, start, end, edge) =>
  smoothstep(start - edge, start + edge, r) * (1 - smoothstep(end - edge, end + edge, r));

const ringPeak = (r, center, halfWidth, amp) => {
  const q = (r - center) / halfWidth;
  return abs(q) > 4.5 ? 0 : amp * exp(-q * q);
};

/**
 * Build a 1D multi-channel Saturn radial profile lookup table at runtime:
 *   values: normal optical depth tau (0..4.5)
 *   albedo: single-scattering albedo omega (0.05..0.96)
 *   warmth: Cassini ISS spectral slope (-1 cool ice .. +1 warm champagne-ochre)
 *   dust:   micron-dust fraction (0..1) for Mie forward scattering
 * Edges, gaps, ringlets and the optical depth of every region follow the PDS
 * Ring-Moon Systems Node table "Vital Statistics for Saturn's Rings" (km from
 * Saturn's centre); the plateaus of the C ring are approximate, and the fine
 * structure in between is synthetic, with each region's measured range. No
 * external texture file is involved: the GPU texture is built from this at boot.
 */
function buildSaturnRingLut(size = 4096) {
  const inner = SATURN_RING_INNER;
  const outer = SATURN_RING_OUTER;
  const values = new Float32Array(size);
  const albedo = new Float32Array(size);
  const warmth = new Float32Array(size);
  const dust = new Float32Array(size);

  // [inner km, outer km, extra optical depth]
  const cPlateaus = [
    [76200, 76345, 0.10], [77095, 77200, 0.09], [79215, 79270, 0.12], [82000, 82050, 0.10],
    [84750, 84950, 0.24], [85660, 85925, 0.26], [86370, 86605, 0.28], [88345, 88590, 0.30],
    [89190, 89295, 0.24], [89790, 89940, 0.27], [90405, 90615, 0.30],
  ];

  for (let i = 0; i < size; i++) {
    const r = inner + (outer - inner) * (i / (size - 1));
    const km = r * SATURN_RADIUS_KM;
    // structure at ~2,000, 700, 260, 95 and 35 km
    const s0 = ringValueNoise1D(km / 2050 + 3.1);
    const s1 = ringSteps1D(km / 710 + 17.3);
    const s2 = ringSteps1D(km / 265 + 41.9);
    const s3 = ringSteps1D(km / 96 + 88.7);
    const s4 = ringValueNoise1D(km / 34 + 131.3);
    let tau = 0;
    let alb = 0.35;
    let warm = 0;
    let dst = 0.10;

    if (km < 74491) {
      // D ring: a dusty veil (tau 1e-5..1e-3, lifted to stay visible) with the
      // D68 and D72 ringlets.
      tau = 0.0012 + 0.012 * smoothstep(71500, 74400, km) * (1 + 0.3 * s2)
        + ringPeak(km, 67580, 60, 0.020)
        + ringPeak(km, 71710, 80, 0.026)
        + ringPeak(km, 73200, 110, 0.012);
      alb = 0.24;
      warm = -0.10;
      dst = 0.88;
    } else if (km < 91975) {
      // C ring: a dark sheet that peaks near 83,000 km, long undulations in
      // its inner part, and the plateaus, which crowd toward the B ring.
      const undulation = 0.5 + 0.5 * sin((km - 74600) / 1010 * TAU);
      tau = 0.050 + 0.045 * exp(-(((km - 83000) / 4600) ** 2))
        + 0.026 * undulation * (1 - smoothstep(77600, 80500, km))
        + 0.120 * smoothstep(90650, 91900, km);
      tau *= 1 + 0.16 * s1 + 0.14 * s2 + 0.10 * s3 + 0.06 * s4;
      let plateau = 0;
      for (const [ps, pe, pa] of cPlateaus) {
        const w = ringPlateau(km, ps, pe, 14);
        // brighter shoulders, slightly hollow centre
        const u = clamp((km - ps) / (pe - ps), 0, 1) * 2 - 1;
        tau += w * pa * (0.82 + 0.30 * u * u + 0.12 * s4);
        plateau = max(plateau, w);
      }
      alb = 0.25 + 0.13 * smoothstep(75000, 91500, km) + 0.10 * plateau + 0.025 * s1 + 0.02 * s2;
      warm = -0.12 + 0.36 * smoothstep(80000, 91900, km) + 0.10 * plateau + 0.06 * s0;
      dst = 0.14;
    } else if (km < 117570) {
      // B ring: B1 (tau 1.1-1.5), B2 (flips between 1.5 and >4), B3 (median
      // 3.6), B4 (2-3) and the B5 rim (0.5 to >5). On the lit face even tau 2
      // is nearly opaque, so what the eye sees there is the albedo structure.
      const b2 = smoothstep(98950, 99050, km);
      const b3 = smoothstep(103850, 104150, km);
      const b4 = smoothstep(109900, 110100, km);
      const b5 = smoothstep(116450, 116550, km);
      const flip = smoothstep(-0.25, 0.25, 0.55 * s1 + 0.75 * s2 + 0.25 * s3);
      const t1 = 1.28 + 0.16 * s0 + 0.18 * s1 + 0.14 * s2 + 0.10 * s3;
      const t2 = mix(1.55, 4.20, flip) + 0.25 * s3;
      const t3 = 3.70 + 0.35 * s0 + 0.30 * s2 - 2.1 * smoothstep(0.62, 0.82, s2) * smoothstep(-0.1, 0.4, s3);
      const t4 = 2.45 + 0.25 * s0 + 0.40 * s1 + 0.35 * s2 + 0.20 * s3;
      const t5 = mix(0.70, 4.40, smoothstep(-0.35, 0.35, s2 + 0.7 * s3));
      tau = mix(mix(mix(mix(t1, t2, b2), t3, b3), t4, b4), t5, b5) * (1 + 0.05 * s4);
      tau *= smoothstep(91975, 92020, km);

      alb = mix(mix(mix(mix(0.755, 0.835, b2), 0.900, b3), 0.855, b4), 0.865, b5);
      alb += mix(0.030, 0.022, b3) * s0 + mix(0.055, 0.030, b3) * s1 + 0.040 * s2 + 0.026 * s3 + 0.014 * s4;
      alb += 0.035 * (flip - 0.5) * b2 * (1 - b3);
      alb -= 0.09 * (1 - smoothstep(91975, 93600, km));
      // a few narrow dark lanes in the outer half
      for (const lane of [111020, 112640, 114310, 115480]) alb -= ringPeak(km, lane, 95, 0.085);
      warm = mix(mix(mix(0.66, 0.60, b2), 0.66, b3), 0.42, b4) - 0.12 * b5;
      warm += 0.10 * s0 - 0.16 * s1 * (1 - 0.4 * b3) - 0.10 * s2;
      dst = 0.03;
    } else if (km < 122050) {
      // Cassini Division: not empty. A tau ~0.1 sheet of C-ring-like dark
      // material, cut by the Huygens, Herschel, Russell, Jeffreys and Laplace
      // gaps, with bright bands and a ramp up to the A ring.
      const bands = 0.060 * ringPlateau(km, 118290, 118585, 16)
        + 0.045 * ringPlateau(km, 118970, 119395, 20)
        + 0.070 * ringPlateau(km, 120320, 120560, 18)
        + 0.055 * ringPlateau(km, 120700, 120900, 18);
      const ramp = smoothstep(120900, 122040, km);
      tau = (0.062 + bands + 0.105 * ramp) * (1 + 0.12 * s2 + 0.10 * s3 + 0.06 * s4);
      const bright = clamp(bands / 0.07, 0, 1);
      alb = 0.33 + 0.11 * bright + 0.17 * ramp + 0.02 * s2;
      warm = -0.12 + 0.10 * bright + 0.12 * ramp;
      dst = 0.16;
    } else if (km < 136770) {
      // A ring: denser inner belt, smooth middle, wave-crowded outer third.
      const belt = 1 - smoothstep(122600, 124900, km);
      const calm = ringPlateau(km, 125800, 131500, 900);
      tau = 0.50 + 0.38 * belt - 0.02 * calm + 0.10 * smoothstep(131500, 136500, km);
      tau *= 1 + 0.05 * s0 + mix(0.10, 0.035, calm) * s1 + mix(0.10, 0.035, calm) * s2 + 0.045 * s3 + 0.03 * s4;
      alb = 0.80 + 0.035 * belt + 0.025 * calm - 0.045 * smoothstep(133700, 134200, km)
        + 0.022 * s0 + mix(0.030, 0.014, calm) * s1 + mix(0.022, 0.012, calm) * s2 + 0.010 * s3;
      warm = 0.20 - 0.02 * belt + 0.05 * calm - 0.16 * smoothstep(133400, 136500, km) - 0.05 * s1;
      dst = 0.05;
    } else if (km < 139000) {
      // Roche Division: nearly empty dust.
      tau = 0.0018 * (1 - smoothstep(138700, 139000, km));
      alb = 0.35;
      warm = -0.10;
      dst = 0.90;
    } else {
      // F ring core; the strands are added in W_RING.
      tau = ringPeak(km, 140224, 45, 0.16);
      alb = 0.66;
      warm = -0.10;
      dst = 0.92;
    }

    // Gaps are empty; then the ringlets that live inside them.
    for (const [start, end, residual] of SATURN_GAPS_KM) {
      if (km > start - 20 && km < end + 20) tau *= 1 - (1 - residual) * ringPlateau(km, start, end, 6);
    }
    for (const [start, end, depth, ringletAlbedo, ringletWarmth, ringletDust] of SATURN_RINGLETS_KM) {
      if (km < start - 30 || km > end + 30) continue;
      const w = ringPlateau(km, start, end, 6);
      if (w * depth <= tau) continue;
      const k = clamp(w * depth / (w * depth + tau), 0, 1);
      tau = max(tau, w * depth);
      alb = mix(alb, ringletAlbedo, k);
      warm = mix(warm, ringletWarmth, k);
      dst = mix(dst, ringletDust, k);
    }

    values[i] = clamp(tau, 0, 4.5);
    albedo[i] = clamp(alb, 0.05, 0.96);
    warmth[i] = clamp(warm, -1, 1);
    dust[i] = clamp(dst, 0, 1);
  }
  return { values, albedo, warmth, dust, inner, outer };
}

/**
 * Optical depth seen by the direct solar beam. The profile stops at tau 4.5,
 * but the B-ring core is opaque to stellar occultations (tau > 5-10): against
 * a source as bright as the Sun that difference decides whether it shows, so
 * the dense end is tripled. Same formula in W_RING.
 */
function directBeamTau(tau) {
  return tau * (1 + 2 * smoothstep(2.0, 3.7, tau));
}

/**
 * How much of the continuous sheet is left at distance t (planet radii) from a
 * camera `height` above the ring plane: 1 beyond ~1,400 km, thinning to the
 * unresolved fines where the individual fragments take over. Same formula
 * (without its clumps) in W_RING.
 */
function ringSheetPresence(t, height, slantTau) {
  const x = (Math.log2(Math.max(t, 1e-7)) - Math.log2(0.0022)) / (Math.log2(0.024) - Math.log2(0.0022));
  const floorLevel = mix(RING_SHEET_FLOOR, 0.96, smoothstep(0.5, 1.6, slantTau));
  return mix(floorLevel, 1, Math.max(smoothstep(0, 1, x), smoothstep(0.006, 0.020, height)));
}

/**
 * Direct transmission of a line of sight through a ring sheet, as W_RING draws
 * it: `ro` is the start point relative to the planet centre and `rd` the unit
 * direction, both in the planet's equatorial frame (z = pole), `radius` its
 * equatorial radius in the same units. `tauValues` is the normal optical-depth
 * profile from `inner` to `outer` (planet radii). Returns 1 when the line does
 * not cross the rings, or crosses them only after hitting the planet. Close to
 * the camera the sheet thins out like the shader's near-field dissolve.
 */
function ringLineTransmission(tauValues, inner, outer, opacity, ro, rd, radius) {
  if (Math.abs(rd[2]) < 1e-6) return 1;
  const t = -ro[2] / rd[2];
  if (!(t > 0)) return 1;
  const qx = ro[0] + rd[0] * t;
  const qy = ro[1] + rd[1] * t;
  const r = Math.hypot(qx, qy) / radius;
  if (r < inner || r > outer) return 1;
  // a planet in front of the crossing hides the rest of the line anyway
  const b = (ro[0] * rd[0] + ro[1] * rd[1] + ro[2] * rd[2]) / radius;
  const c = (ro[0] * ro[0] + ro[1] * ro[1] + ro[2] * ro[2]) / (radius * radius) - 1;
  const disc = b * b - c;
  if (disc > 0 && -b - Math.sqrt(disc) > 0 && (-b - Math.sqrt(disc)) * radius < t) return 1;
  const x = (r - inner) / (outer - inner) * (tauValues.length - 1);
  const i = Math.min(Math.floor(x), tauValues.length - 2);
  const tau = (tauValues[i] + (tauValues[i + 1] - tauValues[i]) * (x - i)) * opacity;
  const slab = 1 - Math.exp(-directBeamTau(tau) / Math.abs(rd[2]));
  return 1 - slab * ringSheetPresence(t / radius, Math.abs(ro[2]) / radius, tau / Math.sqrt(Math.abs(rd[2])));
}

const HALF_FLOAT_F32 = new Float32Array(1);
const HALF_FLOAT_U32 = new Uint32Array(HALF_FLOAT_F32.buffer);

/** Convert a JS number to an IEEE-754 binary16 (uint16) value. */
function floatToHalf(value) {
  HALF_FLOAT_F32[0] = clamp(value, -65504, 65504);
  const x = HALF_FLOAT_U32[0];
  const sign = (x >>> 16) & 0x8000;
  const expBits = ((x >>> 23) & 0xff) - 112;
  const mant = x & 0x7fffff;
  if (expBits <= 0) {
    if (expBits < -10) return sign;
    const m = (mant | 0x800000) >> (1 - expBits);
    return sign | ((m + 0x1000) >> 13);
  }
  if (expBits >= 31) return sign | 0x7bff;
  return sign | (expBits << 10) | ((mant + 0x1000) >> 13);
}

/**
 * Build the full mipmapped RGBA16F texture chain for Saturn's rings.
 * Optical depth `tau` is box-averaged; albedo, warmth, and dust are weighted
 * by `tau + 0.01` so dark gaps do not muddy adjacent bright ringlets at distance.
 */
function buildSaturnRingMipChain(size = 8192) {
  const lut = buildSaturnRingLut(size);
  const levels = [];
  let width = size;
  let tauArr = lut.values;
  let albArr = lut.albedo;
  let warmArr = lut.warmth;
  let dustArr = lut.dust;

  while (width >= 1) {
    const half = new Uint16Array(width * 4);
    for (let i = 0; i < width; i++) {
      const o = i * 4;
      half[o] = floatToHalf(tauArr[i] / 4.5);
      half[o + 1] = floatToHalf(albArr[i]);
      half[o + 2] = floatToHalf(warmArr[i]);
      half[o + 3] = floatToHalf(dustArr[i]);
    }
    levels.push({ width, data: half });
    if (width === 1) break;

    const nextWidth = width >> 1;
    const nextTau = new Float32Array(nextWidth);
    const nextAlb = new Float32Array(nextWidth);
    const nextWarm = new Float32Array(nextWidth);
    const nextDust = new Float32Array(nextWidth);
    for (let i = 0; i < nextWidth; i++) {
      const i0 = i * 2;
      const i1 = i0 + 1;
      const t0 = tauArr[i0];
      const t1 = tauArr[i1];
      const w0 = t0 + 0.01;
      const w1 = t1 + 0.01;
      const wSum = w0 + w1;
      nextTau[i] = 0.5 * (t0 + t1);
      nextAlb[i] = (albArr[i0] * w0 + albArr[i1] * w1) / wSum;
      nextWarm[i] = (warmArr[i0] * w0 + warmArr[i1] * w1) / wSum;
      nextDust[i] = (dustArr[i0] * w0 + dustArr[i1] * w1) / wSum;
    }
    tauArr = nextTau;
    albArr = nextAlb;
    warmArr = nextWarm;
    dustArr = nextDust;
    width = nextWidth;
  }
  return { levels, inner: lut.inner, outer: lut.outer };
}

/**
 * Reflection/transmission of a homogeneous slab by repeated adding (doubling)
 * of a thin layer. The first-order thin layer is exact to O(dτ²); the adding
 * recursion is the standard R' = R + T²R/(1-R²), T' = T²/(1-R²). For a
 * conservative slab (ω=1) this preserves R+T=1 exactly, which the regression
 * test checks.
 */
function ringDoublingLayer(tau, omega) {
  const depth = max(tau, 0);
  const albedo = clamp(omega, 0, 1);
  if (depth < 1e-7) return [0, 1];
  const steps = 20;
  const thin = depth / 2 ** steps;
  let R = albedo * thin * 0.5;
  let T = 1 - (1 - albedo) * thin - R;
  for (let i = 0; i < steps; i++) {
    const inv = 1 / max(1 - R * R, 1e-12);
    const nextR = R + T * T * R * inv;
    const nextT = T * T * inv;
    R = nextR;
    T = nextT;
  }
  return [clamp(R, 0, 1), clamp(T, 0, 1)];
}

/** Runtime 2D LUT: x = optical depth 0..4.5, y = single-scattering albedo 0..1. */
function buildRingDoublingLut(tauSamples = 32, omegaSamples = 64) {
  const width = max(2, tauSamples);
  const height = max(2, omegaSamples);
  const data = new Float32Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const omega = y / (height - 1);
    for (let x = 0; x < width; x++) {
      const tau = (x / (width - 1)) * 4.5;
      const [r, t] = ringDoublingLayer(tau, omega);
      const offset = (y * width + x) * 4;
      data[offset] = r;
      data[offset + 1] = t;
      data[offset + 2] = max(1 - r - t, 0);
      data[offset + 3] = 1;
    }
  }
  return { width, height, data };
}


/**
 * Build packed ring particles: radius (planet radii), angle, vertical offset,
 * physical radius, albedo, seed, reserved, style.
 * style: 0 Saturn, 1 Uranus, 2 Neptune, 3 Jupiter.
 */
function buildRingParticles(count, style, seed) {
  const random = createRandom(seed);
  const data = new Float32Array(count * 8);
  let written = 0;

  while (written < count) {
    const radius = sampleRingRadius(random, style);

    // Saturn's gaps are empty: reject the sample and draw another radius.
    if (style === 0 && isInsideSaturnGap(radius)) continue;

    // Steep power law: many pebbles, a handful of boulders. 5% are large
    // "shepherd" chunks that make the ring glints read at close range. The
    // optically thick B ring hosts the biggest clumps (it is self-gravitating),
    // the tenuous C ring only fines.
    const sizeBias = random();
    // Visual boulders, not physical ring grains: real ring particles are
    // centimetres to metres, with a handful of kilometre-scale moonlets. A
    // handful of 5 km clumps is the visual compromise; the rest stay sub-km so
    // a close pass does not turn the rings into confetti.
    let sizeKm = 0.05 + 2.0 * Math.pow(sizeBias, 5.0) + 4.0 * Math.pow(sizeBias, 28.0);
    if (random() < 0.035) sizeKm = 0.8 + 6.0 * random();

    const albedoBase = style === 0 ? saturnRingAlbedo(radius) : 0.30 + 0.30 * random();
    // Per-particle spread around the regional value, so no two neighbours read
    // as copies of the same pebble.
    const albedo = clamp(albedoBase * (0.82 + 0.36 * random()), 0, 1);
    sizeKm *= 0.72 + 0.62 * albedoBase;
    const offset = written++ * 8;

    data[offset] = radius;
    data[offset + 1] = random() * TAU;
    // Real main-ring thickness is metres to a few hundred metres, not the
    // 220 km sheet used before. This is ±0.12 km for Saturn.
    data[offset + 2] = (random() - 0.5) * 0.000004;
    data[offset + 3] = sizeKm * KM_TO_EARTH_RADII;
    data[offset + 4] = albedo;
    data[offset + 5] = random();
    data[offset + 6] = 1;
    data[offset + 7] = style;
  }

  return data;
}
