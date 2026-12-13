// ============================================================================
// rings.js — instanced ring-boulder data.
// Samples the real radial regions of Saturn/Uranus/Neptune/Jupiter, then gives
// each particle a Keplerian orbit, a steep power-law size, vertical thickness,
// albedo, and the ring style consumed by the shader.
// ============================================================================

// Each region is [innerRadius, outerRadius, opticalWeight] in planet radii.
const SATURN_RING_REGIONS = [
  [1.108, 1.242, 0.06], // D ring
  [1.236, 1.532, 0.18], // C ring
  [1.524, 1.955, 0.95], // B ring
  [1.948, 2.032, 0.05], // Cassini division
  [2.024, 2.270, 0.55], // A ring
  [2.308, 2.330, 0.32], // F ring
];
const URANUS_RING_REGIONS = [
  [1.634, 1.670, 0.72], [1.744, 1.758, 0.80], [1.780, 1.796, 0.80],
  [1.842, 1.896, 0.90], [1.950, 1.964, 0.55], [1.992, 2.012, 1.00],
];

// Every named gap the ring shader carves out, as [centre, halfWidth] in planet
// radii. The particle sampler rejects these so boulders never sit inside a gap
// that the analytic ring surface paints as empty.
const SATURN_GAPS = [
  [1.2870, 0.0030], // Colombo
  [1.4565, 0.0022], // Maxwell
  [1.4700, 0.0014], // Bond
  [1.4955, 0.0014], // Dawes
  [1.9535, 0.0020], // Huygens
  [2.2145, 0.0028], // Encke
  [2.2655, 0.0009], // Keeler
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
  for (const [center, halfWidth] of SATURN_GAPS) {
    if (Math.abs(radius - center) < halfWidth) return true;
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

function ringBandNoise(r, seed) {
  const b0 = ringValueNoise1D(r * 18 + seed * 1.3);
  const b1 = ringValueNoise1D(r * 55 + seed * 3.7 + 11.1);
  const b2 = ringValueNoise1D(r * 145 + seed * 7.1 + 29.3);
  const b3 = ringValueNoise1D(r * 380 + seed * 13.3 + 53.7);
  const b4 = ringValueNoise1D(r * 960 + seed * 19.9 + 89.1);
  return {
    coarse: b0 * 0.60 + b1 * 0.40,
    mid: b2 * 0.62 + b3 * 0.38,
    fine: b3 * 0.45 + b4 * 0.55,
  };
}

const ringPlateau = (r, start, end, edge = 0.0010) =>
  smoothstep(start - edge, start + edge, r) * (1 - smoothstep(end - edge, end + edge, r));

const ringGap = (r, center, halfWidth, depth = 0.96, edgeScale = 0.35) =>
  1 - depth * (1 - smoothstep(halfWidth * edgeScale, halfWidth, abs(r - center)));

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
 * No external texture file is involved; the mipmapped rgba16float GPU texture
 * is built from this function at boot.
 */
function buildSaturnRingLut(size = 4096) {
  const inner = 1.110;
  const outer = 2.330;
  const values = new Float32Array(size);
  const albedo = new Float32Array(size);
  const warmth = new Float32Array(size);
  const dust = new Float32Array(size);

  const cPlateaus = [
    [1.242, 1.281, 0.135],
    [1.401, 1.409, 0.100],
    [1.416, 1.424, 0.110],
    [1.432, 1.441, 0.120],
    [1.448, 1.454, 0.110],
    [1.473, 1.482, 0.140],
    [1.486, 1.493, 0.130],
    [1.500, 1.507, 0.170],
  ];

  for (let i = 0; i < size; i++) {
    const r = inner + (outer - inner) * (i / (size - 1));
    const bands = ringBandNoise(r, 5.6);
    let tau = 0;
    let alb = 0.35;
    let warm = 0;
    let dst = 0.10;

    if (r < 1.238) {
      // D ring: faint dusty veil + discrete D68, D72, D73 ringlets.
      const wD = ringPlateau(r, 1.112, 1.237, 0.004);
      tau = wD * (0.003 + 0.022 * smoothstep(1.165, 1.236, r))
        + ringPeak(r, 1.1230, 0.0016, 0.022)
        + ringPeak(r, 1.1900, 0.0018, 0.028)
        + ringPeak(r, 1.2140, 0.0016, 0.024);
      alb = 0.24;
      warm = -0.10;
      dst = 0.88;
    } else if (r < 1.5265) {
      // C ring: cool smoky crepe sheet with crisp plateaus + embedded ringlets.
      const wC = ringPlateau(r, 1.2385, 1.5265, 0.0012);
      let pTau = 0;
      let pMask = 0;
      for (const [ps, pe, pa] of cPlateaus) {
        const w = ringPlateau(r, ps, pe, 0.0008);
        pTau += w * pa;
        pMask = max(pMask, w);
      }
      tau = wC * (0.055 + 0.055 * smoothstep(1.240, 1.515, r) + 0.14 * smoothstep(1.506, 1.5265, r) + pTau);
      tau *= max(0.60, 1 + 0.14 * bands.coarse + 0.18 * bands.mid + 0.10 * bands.fine);
      tau *= ringGap(r, 1.2870, 0.0030, 0.94)
        * ringGap(r, 1.4565, 0.0022, 0.96)
        * ringGap(r, 1.4700, 0.0014, 0.88)
        * ringGap(r, 1.4955, 0.0014, 0.92);
      const titan = ringPeak(r, 1.2882, 0.00050, 0.68);
      const maxwell = ringPeak(r, 1.4577, 0.00045, 0.88);
      tau += titan + maxwell;

      alb = 0.26 + 0.15 * smoothstep(1.25, 1.52, r) + 0.07 * pMask + 0.03 * bands.mid;
      warm = -0.22 + 0.25 * smoothstep(1.30, 1.52, r) + 0.15 * pMask + 0.08 * bands.coarse;
      if (titan > 0.04) {
        const k = clamp(titan / 0.68, 0, 1);
        alb = mix(alb, 0.56, k);
        warm = mix(warm, 0.15, k);
      }
      if (maxwell > 0.04) {
        const k = clamp(maxwell / 0.88, 0, 1);
        alb = mix(alb, 0.64, k);
        warm = mix(warm, 0.35, k);
      }
      dst = 0.16;
    } else if (r < 1.9510) {
      // B ring: four distinct zones (B1 inner ramp, B2 bright plateau,
      // B3 opaque core, B4 grooved outer zone with sharp dark lanes).
      const wB = ringPlateau(r, 1.5265, 1.9510, 0.0008);
      const b1ToB2 = smoothstep(1.638, 1.646, r);
      const b2ToB3 = smoothstep(1.720, 1.730, r);
      const b3ToB4 = smoothstep(1.830, 1.840, r);

      const tauB1 = 0.88 + 0.72 * smoothstep(1.528, 1.635, r);
      const tauB2 = 2.15 + 0.55 * smoothstep(1.650, 1.715, r);
      const tauB3 = 3.25 + 0.65 * smoothstep(1.740, 1.810, r);
      const tauB4 = 2.25 - 0.50 * smoothstep(1.880, 1.946, r) + 0.35 * ringPlateau(r, 1.946, 1.9510, 0.0012);

      let bTau = mix(tauB1, tauB2, b1ToB2);
      bTau = mix(bTau, tauB3, b2ToB3);
      bTau = mix(bTau, tauB4, b3ToB4);

      const grooveMod = 1 + 0.18 * bands.coarse + 0.16 * bands.mid + 0.11 * bands.fine;
      bTau *= max(0.55, grooveMod);
      bTau *= ringGap(r, 1.8550, 0.0024, 0.42)
        * ringGap(r, 1.8820, 0.0022, 0.48)
        * ringGap(r, 1.9120, 0.0025, 0.45)
        * ringGap(r, 1.9380, 0.0020, 0.52);
      tau = wB * bTau;

      const innerBorder = 1 - smoothstep(1.527, 1.558, r);
      const outerRim = ringPlateau(r, 1.944, 1.9510, 0.0015);
      let bAlb = mix(0.73 + 0.09 * smoothstep(1.53, 1.64, r), 0.87, b1ToB2);
      bAlb = mix(bAlb, 0.91, b2ToB3);
      bAlb = mix(bAlb, 0.86, b3ToB4);
      bAlb += 0.06 * outerRim + 0.055 * bands.coarse + 0.045 * bands.mid + 0.025 * bands.fine;
      bAlb -= 0.08 * innerBorder;
      alb = clamp(bAlb, 0.58, 0.96);

      let bWarm = mix(0.54, 0.64, b1ToB2);
      bWarm = mix(bWarm, 0.70, b2ToB3);
      bWarm = mix(bWarm, 0.48, b3ToB4);
      bWarm += 0.22 * innerBorder - 0.14 * outerRim + 0.24 * bands.coarse + 0.16 * bands.mid;
      warm = clamp(bWarm, -0.2, 1.0);
      dst = 0.04;
    } else if (r < 2.0271) {
      // Cassini Division: smoky taupe dust sheet, Huygens/Laplace gaps,
      // embedded bright ringlets, and the Cassini triple bright band.
      const wCas = ringPlateau(r, 1.9510, 2.0271, 0.0008);
      const triple = ringPlateau(r, 1.9840, 1.9890, 0.0008) * 0.085
        + ringPlateau(r, 1.9970, 2.0005, 0.0007) * 0.095
        + ringPlateau(r, 2.0030, 2.0120, 0.0009) * 0.110;
      const outerRamp = 0.045 * smoothstep(2.014, 2.026, r);
      tau = wCas * (0.075 + 0.035 * smoothstep(1.970, 2.022, r) + triple + outerRamp);
      tau *= max(0.70, 1 + 0.14 * bands.mid + 0.08 * bands.fine);
      tau *= ringGap(r, 1.9535, 0.0020, 0.97)
        * ringGap(r, 1.9630, 0.0012, 0.82)
        * ringGap(r, 1.9695, 0.0011, 0.80)
        * ringGap(r, 1.9750, 0.0012, 0.84)
        * ringGap(r, 1.9815, 0.0010, 0.78)
        * ringGap(r, 1.9910, 0.0017, 0.90)
        * ringGap(r, 1.9958, 0.0009, 0.78)
        * ringGap(r, 2.0015, 0.0010, 0.82);
      const huygens = ringPeak(r, 1.9562, 0.00050, 0.85);
      const strange = ringPeak(r, 1.9585, 0.00032, 0.30);
      const laplace = ringPeak(r, 1.9912, 0.00035, 0.36);
      tau += huygens + strange + laplace;

      const tBright = clamp((triple + outerRamp) / 0.11, 0, 1);
      alb = 0.36 + 0.14 * tBright + 0.03 * bands.mid;
      warm = -0.18 + 0.16 * tBright;
      if (huygens > 0.04) {
        const k = clamp(huygens / 0.85, 0, 1);
        alb = mix(alb, 0.72, k);
        warm = mix(warm, 0.35, k);
      }
      if (strange + laplace > 0.04) {
        const k = clamp((strange + laplace) / 0.36, 0, 1);
        alb = mix(alb, 0.58, k);
        warm = mix(warm, 0.12, k);
      }
      dst = 0.34;
    } else if (r < 2.2695) {
      // A ring: silky silver-ivory sheet, inner bright collar, Encke & Keeler gaps.
      const wA = ringPlateau(r, 2.0271, 2.2695, 0.0008);
      const innerCollar = ringPlateau(r, 2.0275, 2.0540, 0.003);
      let aTau = 0.50 + 0.08 * innerCollar + 0.06 * smoothstep(2.060, 2.170, r) + 0.10 * smoothstep(2.175, 2.240, r);
      aTau *= max(0.80, 1 + 0.06 * bands.coarse + 0.06 * bands.mid + 0.04 * bands.fine);
      aTau *= ringGap(r, 2.2145, 0.0028, 0.99, 0.45) * ringGap(r, 2.2655, 0.00065, 0.96, 0.35);
      const pan = ringPeak(r, 2.2156, 0.00024, 0.26);
      const keelerEdges = ringPeak(r, 2.2643, 0.00045, 0.14) + ringPeak(r, 2.2667, 0.00045, 0.14);
      tau = wA * (aTau + pan + keelerEdges);

      alb = 0.78 + 0.09 * smoothstep(2.035, 2.220, r) + 0.03 * innerCollar + 0.025 * bands.coarse + 0.018 * bands.mid;
      warm = 0.08 + 0.14 * smoothstep(2.035, 2.180, r) - 0.12 * smoothstep(2.200, 2.265, r) + 0.08 * bands.coarse;
      dst = mix(0.06, 0.75, clamp(pan / 0.26, 0, 1));
    } else if (r < 2.320) {
      // Roche division: ultra-faint dusty lane between A and F rings.
      tau = 0.0025 * ringPlateau(r, 2.271, 2.318, 0.002);
      alb = 0.35;
      warm = -0.10;
      dst = 0.90;
    } else {
      // F ring baseline core (braided multi-strand detail is overlaid in W_RING).
      tau = ringPeak(r, 2.3245, 0.00065, 0.14);
      alb = 0.68;
      warm = -0.18;
      dst = 0.96;
    }

    values[i] = clamp(tau, 0, 4.5);
    albedo[i] = clamp(alb, 0.05, 0.96);
    warmth[i] = clamp(warm, -1, 1);
    dust[i] = clamp(dst, 0, 1);
  }
  return { values, albedo, warmth, dust, inner, outer };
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
 * Build packed ring particles: radius (planet radii), angle, vertical offset,
 * physical radius, albedo, seed, reserved, style.
 * style: 0 Saturn, 1 Uranus, 2 Neptune, 3 Jupiter.
 */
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
 * Local optical depth of the Saturn ring slab: radial profile, B-ring spokes
 * and the F-ring braid. Pure and shared with the regression suite so the
 * Monte Carlo LUT can be calibrated against the doubling LUT at the same tau.
 */
function saturnTauAt(values, inner, outer, r, angle) {
  const normalized = clamp((r - inner) / (outer - inner), 0, 1);
  const x = normalized * (values.length - 1);
  const i = floor(x);
  const f = x - i;
  const a = values[i] || 0;
  const b = values[min(i + 1, values.length - 1)] || a;
  let tau = a + (b - a) * f;
  // B-ring spokes: a slow azimuthal modulation that fades out at the edges.
  const spokeBand = smoothstep(1.56, 1.64, r) * (1 - smoothstep(1.84, 1.90, r));
  const spokes = 0.5 + 0.5 * sin(3.0 * angle + r * 42.0) * sin(5.0 * angle - r * 17.0 + 0.7);
  tau *= max(0.55, 1.0 + spokeBand * (spokes - 0.5) * 0.85);
  // Braided F ring just outside the A ring.
  const braid = 0.5 + 0.5 * sin(3.0 * angle + r * 240.0);
  if (r > 2.305 && r < 2.335) tau += 0.12 * (0.55 + 0.75 * braid);
  return tau;
}

/**
 * Non-axisymmetric 3D Monte Carlo ring-on-ring LUT. The ring is sampled on a
 * radial x azimuthal x elevation grid; backward photons start at the local
 * bottom face and travel toward the Sun through a finite-thickness slab, so the
 * full optical depth is traversed. The
 * optical depth includes the measured radial profile, B-ring spokes and the
 * braided F ring, and every photon can scatter laterally and azimuthally.
 * First-collision distances are stratified (variance reduction); the stored
 * transmittance is the escape fraction, so T + absorbed = 1 by construction.
 */
function buildRingShadowLut(radiusSamples = 64, phiSamples = 24, muSamples = 12, samples = 128) {
  const width = max(2, radiusSamples);
  const height = max(2, phiSamples);
  const depth = max(2, muSamples);
  const profile = buildSaturnRingLut(1024);
  const inner = profile.inner;
  const outer = profile.outer;
  const profileValues = profile.values;
  const tauAt = (r, angle) => saturnTauAt(profileValues, inner, outer, r, angle);
  const halfThickness = 0.00004;
  const totalThickness = halfThickness * 2;
  const albedo = 0.8;
  const data = new Float32Array(width * height * depth * 4);
  for (let z = 0; z < depth; z++) {
    const mu = max(z / (depth - 1), 0.0005);
    const horizontal = sqrt(max(1 - mu * mu, 0));
    for (let y = 0; y < height; y++) {
      const phi = (y / (height - 1)) * TAU;
      for (let x = 0; x < width; x++) {
        const radius = inner + (outer - inner) * (x / (width - 1));
        const random = createRandom((x * 73856093) ^ (y * 19349663) ^ (z * 83492791) ^ 0x9e3779b9);
        let transmitted = 0;
        for (let sample = 0; sample < samples; sample++) {
          // Enter through the bottom face: a ray crossing the slab must
          // traverse the full optical depth, not half of it from the mid-plane.
          // Starting at z=0 measured only tau/2 and made the MC transmission
          // systematically too high relative to the doubling LUT.
          let px = radius * cos(phi);
          let py = radius * sin(phi);
          let pz = -halfThickness;
          let dx = horizontal;
          let dy = 0;
          let dz = mu;
          let escaped = false;
          for (let bounce = 0; bounce < 20; bounce++) {
            const r = hypot(px, py);
            if (r < inner || r > outer) { escaped = true; break; }
            const tau = tauAt(r, atan2(py, px));
            if (tau <= 0) { escaped = true; break; }
            const density = tau / totalThickness;
            // Stratify the first collision distance, then use the deterministic
            // stream for the scattering directions; this cuts variance at the
            // low-transmission grazing angles without changing the estimator.
            const u = bounce === 0 ? (sample + 0.5) / samples : random();
            const distance = -Math.log(max(1 - u, 1e-9)) / density;
            const nextX = px + dx * distance;
            const nextY = py + dy * distance;
            const nextZ = pz + dz * distance;
            const nextR = hypot(nextX, nextY);
            // Only a photon that exits through the sunward face contributes to
            // transmission. A radial exit leaves the local annulus, and a
            // downward exit is back-reflection: both are losses for this
            // estimator, not transmitted light.
            if (nextR < inner || nextR > outer || nextZ < -halfThickness) { break; }
            if (nextZ > halfThickness) { escaped = true; break; }
            px = nextX; py = nextY; pz = nextZ;
            if (random() > albedo) break;
            const cosT = 2 * random() - 1;
            const sinT = sqrt(max(1 - cosT * cosT, 0));
            const scatterPhi = 2 * PI * random();
            let ux, uy, uz;
            if (abs(dz) < 0.999) {
              const norm = hypot(dx, dy) || 1;
              ux = -dy / norm; uy = dx / norm; uz = 0;
            } else {
              ux = 1; uy = 0; uz = 0;
            }
            const vx = dy * uz - dz * uy;
            const vy = dz * ux - dx * uz;
            const vz = dx * uy - dy * ux;
            const nx = dx * cosT + (ux * cos(scatterPhi) + vx * sin(scatterPhi)) * sinT;
            const ny = dy * cosT + (uy * cos(scatterPhi) + vy * sin(scatterPhi)) * sinT;
            const nz = dz * cosT + (uz * cos(scatterPhi) + vz * sin(scatterPhi)) * sinT;
            const norm = hypot(nx, ny, nz) || 1;
            dx = nx / norm; dy = ny / norm; dz = nz / norm;
          }
          if (escaped) transmitted++;
        }
        const tOut = clamp(transmitted / samples, 0, 1);
        const offset = ((z * height + y) * width + x) * 4;
        data[offset] = tOut;
        data[offset + 1] = 0;
        data[offset + 2] = 1 - tOut;
        data[offset + 3] = 1;
      }
    }
  }
  return { width, height, depth, data };
}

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
    // handful of 8 km clumps is the visual compromise; the rest stay sub-km so
    // a close pass does not turn the rings into confetti.
    let sizeKm = 0.05 + 2.0 * Math.pow(sizeBias, 5.0) + 8.0 * Math.pow(sizeBias, 28.0);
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
