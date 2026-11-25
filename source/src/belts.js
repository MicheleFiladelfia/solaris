// ============================================================================
// belts.js — GPU-instance data for the main belt, Jupiter Trojans, and the
// Kuiper belt. Each instance stores Keplerian elements plus a size and a
// spectral class; the shader solves the orbit per frame. The distributions
// are deterministic (seeded RNG) so screenshots and revisits are stable.
// ============================================================================

/** Rayleigh-distributed positive sample, used for eccentricity/inclination. */
function rayleighSample(random, sigma) {
  return sigma * sqrt(-2 * Math.log(max(1e-9, 1 - random())));
}

/**
 * Main-belt surface density at semimajor axis `a` (AU).
 * Kirkwood gaps at the 3:1, 5:2, 7:3, 2:1 and 3:2 resonances, a broad belt
 * profile, and three collisional families (Vesta, Flora, Themis).
 */
function mainBeltDensity(a) {
  let density = 1;
  for (const [center, width, strength] of [
    [2.065, 0.020, 0.92],
    [2.50, 0.035, 0.97],
    [2.82, 0.022, 0.86],
    [2.95, 0.028, 0.75],
    [3.27, 0.025, 0.82],
  ]) {
    density *= 1 - strength * exp(-pow((a - center) / width, 2));
  }

  const baseProfile = 0.32 + 0.68 * exp(-pow((a - 2.72) / 0.62, 2));
  const families = 1
    + 0.26 * exp(-pow((a - 2.28) / 0.09, 2))
    + 0.30 * exp(-pow((a - 2.55) / 0.10, 2))
    + 0.20 * exp(-pow((a - 3.05) / 0.08, 2));

  return clamp(density * baseProfile * families, 0.01, 1);
}

/** Steep power-law radius in km, capped so a few boulders cannot dominate. */
function randomAsteroidRadius(random) {
  return Math.min(160, 0.20 * Math.pow(max(random(), 1e-8), -2 / 3));
}

/**
 * The classical Kuiper belt: cold classical, plutino/resonant, and scattered
 * populations, sampled in the proportions that make the outer system read
 * correctly from a distance.
 */
function fillKuiperBelt(pushInstance, count, maxInclination, random) {
  for (let written = 0; written < count; written++) {
    const population = random();
    let a, e, inc;

    if (population < 0.72) {
      // Cold classical belt.
      a = 42.5 + 5.2 * random();
      e = Math.min(0.18, rayleighSample(random, 0.05));
      inc = Math.min(maxInclination, rayleighSample(random, 6 * DEG));
    } else if (population < 0.90) {
      // Plutinos near the 3:2 resonance.
      a = 39.4 + (random() - 0.5) * 0.5;
      e = 0.15 + 0.15 * random();
      inc = Math.min(maxInclination, rayleighSample(random, 12 * DEG));
    } else {
      // Scattered disk.
      a = 48 + 28 * random();
      e = 0.20 + 0.35 * random();
      inc = Math.min(maxInclination, rayleighSample(random, 15 * DEG));
    }

    pushInstance(
      a, e, inc,
      random() * TAU, random() * TAU, random() * TAU,
      randomAsteroidRadius(random),
      1.0 + 0.3 * random(),
    );
  }
}

/** The main asteroid belt between Mars and Jupiter. */
function fillMainBelt(pushInstance, count, aMin, aMax, maxInclination, random) {
  let written = 0;
  while (written < count) {
    const a = aMin + (aMax - aMin) * random();
    if (random() > mainBeltDensity(a)) continue;

    // Eccentricity and inclination both rise toward the outer belt.
    const radialFraction = clamp((a - 2) / 1.3, 0, 1);
    const e = Math.min(0.30, rayleighSample(random, 0.050 + 0.022 * radialFraction) + 0.005);
    const inc = Math.min(
      maxInclination,
      rayleighSample(random, (6.5 + 5.5 * radialFraction) * DEG),
    );

    pushInstance(
      a, e, inc,
      random() * TAU, random() * TAU, random() * TAU,
      randomAsteroidRadius(random),
      random(),
    );
    written++;
  }
}

/**
 * Jupiter L4/L5 Trojans. L4/L5 are defined by mean longitude relative to
 * Jupiter (±60°), so the element jitter stays small or the two clouds smear
 * into a ring. The 60/40 split matches the observed leading/trailing asymmetry.
 */
function fillJupiterTrojans(pushInstance, count, random) {
  const jupiter = PLANETS[4].el;
  const nodeAtJ2000 = jupiter[5] * DEG;
  const perihelionAtJ2000 = (jupiter[4] - jupiter[5]) * DEG;
  const meanAnomalyAtJ2000 = (jupiter[3] - jupiter[4]) * DEG;

  for (let i = 0; i < count; i++) {
    const librationCenter = (i % 5 < 3 ? 1 : -1) * 60 * DEG;
    const librationSpread = (random() + random() - 1) * 8 * DEG;

    const node = nodeAtJ2000 + (random() - 0.5) * 0.16;
    const perihelion = perihelionAtJ2000 + (random() - 0.5) * 0.16;

    pushInstance(
      5.203 + (random() - 0.5) * 0.16,
      Math.min(0.22, rayleighSample(random, 0.042) + 0.008),
      Math.min(30 * DEG, rayleighSample(random, 9 * DEG)),
      node,
      perihelion,
      meanAnomalyAtJ2000 + librationCenter + librationSpread,
      randomAsteroidRadius(random) * 0.9,
      0.35 + 0.65 * random(),
    );
  }
}

/**
 * Build packed instanced-orbit data: a, e, inc, node, peri, M0, radius, type.
 * `mode === 1` selects the Kuiper-belt distribution.
 */
function buildBelt(count, aMin, aMax, maxInclination, seed, trojanCount = 0, mode = 0) {
  const random = createRandom(seed);
  const data = new Float32Array((count + trojanCount) * 8);
  let writeIndex = 0;

  const pushInstance = (a, e, inc, node, perihelion, meanAnomaly, radius, type) => {
    const offset = writeIndex++ * 8;
    data[offset] = a;
    data[offset + 1] = e;
    data[offset + 2] = inc;
    data[offset + 3] = node;
    data[offset + 4] = perihelion;
    data[offset + 5] = meanAnomaly;
    data[offset + 6] = radius;
    data[offset + 7] = type;
  };

  if (mode === 1) fillKuiperBelt(pushInstance, count, maxInclination, random);
  else fillMainBelt(pushInstance, count, aMin, aMax, maxInclination, random);

  if (trojanCount) fillJupiterTrojans(pushInstance, trojanCount, random);

  return data;
}
