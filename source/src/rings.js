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
    // Neptune: a broad dusty sheet plus the narrow Adams ring.
    return random() < 0.24
      ? 2.18 + (random() - 0.5) * 0.06
      : 1.72 + 0.86 * Math.pow(random(), 0.6);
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
    // centimetres to metres, with a handful of hundred-metre moonlets. The old
    // 90 km chunks would be small moons and read as confetti at close range.
    let sizeKm = 0.10 + 5.0 * Math.pow(sizeBias, 5.0) + 14.0 * Math.pow(sizeBias, 28.0);
    if (random() < 0.05) sizeKm = 0.8 + 7.0 * random();

    const albedoBase = style === 0 ? saturnRingAlbedo(radius) : 0.30 + 0.30 * random();
    // Per-particle spread around the regional value, so no two neighbours read
    // as copies of the same pebble.
    const albedo = clamp(albedoBase * (0.82 + 0.36 * random()), 0, 1);
    sizeKm *= 0.72 + 0.62 * albedoBase;
    const offset = written++ * 8;

    data[offset] = radius;
    data[offset + 1] = random() * TAU;
    data[offset + 2] = (random() - 0.5) * 0.0004;    data[offset + 3] = sizeKm * KM_TO_EARTH_RADII;
    data[offset + 4] = albedo;
    data[offset + 5] = random();
    data[offset + 6] = 1;
    data[offset + 7] = style;
  }

  return data;
}
