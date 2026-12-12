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
  [1.638, 1.646, 0.70], [1.716, 1.728, 0.85], [1.784, 1.798, 0.70],
  [1.850, 1.870, 0.95], [1.930, 1.980, 0.65], [1.990, 2.010, 0.55],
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

/**
 * Build a 1D Saturn optical-depth lookup table entirely at runtime. The same
 * region boundaries and named gaps as `saturnRingTau` are used, but without
 * the per-pixel filament octaves: this is the table sampled by shadow rays,
 * which are evaluated many times per atmosphere pixel. No texture file is
 * involved; the texture is generated from this function at boot.
 */
function buildSaturnRingLut(size = 4096) {
  const inner = 1.110;
  const outer = 2.330;
  const values = new Float32Array(size);
  const gaps = SATURN_GAPS;
  for (let i = 0; i < size; i++) {
    const r = inner + (outer - inner) * (i / (size - 1));
    let tau = 0;
    if (r >= 1.110 && r < 1.238) tau = 0.004 + 0.032 * clamp((r - 1.170) / 0.067, 0, 1);
    else if (r < 1.527) {
      tau = 0.050
        + 0.135 * clamp((r - 1.240) / 0.018, 0, 1) * (1 - clamp((r - 1.283) / 0.029, 0, 1))
        + 0.050 * clamp((r - 1.395) / 0.030, 0, 1)
        + 0.095 * clamp((r - 1.470) / 0.030, 0, 1);
    } else if (r < 1.951) {
      tau = 1.20 + 1.35 * clamp((r - 1.630) / 0.060, 0, 1)
        + 0.65 * clamp((r - 1.850) / 0.080, 0, 1)
        - 0.55 * clamp((r - 1.936) / 0.015, 0, 1);
    } else if (r < 2.027) tau = 0.050 + 0.030 * clamp((r - 1.975) / 0.045, 0, 1);
    else if (r < 2.269) {
      tau = 0.38 + 0.16 * clamp((r - 2.035) / 0.040, 0, 1)
        + 0.20 * clamp((r - 2.190) / 0.025, 0, 1)
        - 0.10 * clamp((r - 2.250) / 0.016, 0, 1);
    }
    for (const [center, halfWidth] of gaps) {
      const d = abs(r - center);
      if (d < halfWidth) tau *= 0.08 + 0.92 * (d / halfWidth);
    }
    values[i] = clamp(tau, 0, 4.5);
  }
  return { values, inner, outer };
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
