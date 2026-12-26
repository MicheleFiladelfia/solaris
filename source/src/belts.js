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
const KIRKWOOD_GAPS = [ // centre (AU), width (AU), depth
  2.065, 0.020, 0.92,
  2.50, 0.035, 0.97,
  2.82, 0.022, 0.86,
  2.95, 0.028, 0.75,
  3.27, 0.025, 0.82,
];
function mainBeltDensity(a) {
  let density = 1;
  for (let i = 0; i < KIRKWOOD_GAPS.length; i += 3) {
    density *= 1 - KIRKWOOD_GAPS[i + 2] * exp(-pow((a - KIRKWOOD_GAPS[i]) / KIRKWOOD_GAPS[i + 1], 2));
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
      5.202887 + (random() - 0.5) * 0.004,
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

/**
 * Local volume density [0, 1] of the three asteroid swarms at heliocentric
 * (rAU, sinLat, lon) given Jupiter's current ecliptic longitude.
 * Returns { kind, density }: 0=none, 1=main belt, 2=Trojans L4/L5, 3=Kuiper.
 * The frame loop passes its own `out`.
 */
function beltSwarmDensity(rAU, sinLat, lon, jupiterLon, out = { kind: 0, density: 0 }) {
  let bestKind = 0;
  let bestDensity = 0;

  if (rAU >= 1.95 && rAU <= 3.45) {
    const rad = smoothstep(1.95, 2.15, rAU) * (1 - smoothstep(3.25, 3.45, rAU));
    const vert = exp(-pow(sinLat / 0.14, 2));
    const d1 = rad * mainBeltDensity(rAU) * vert;
    if (d1 > bestDensity) { bestKind = 1; bestDensity = d1; }
  }

  if (rAU >= 4.55 && rAU <= 5.85) {
    const dL4 = ((((lon - (jupiterLon + PI / 3)) % TAU) + TAU + PI) % TAU) - PI;
    const dL5 = ((((lon - (jupiterLon - PI / 3)) % TAU) + TAU + PI) % TAU) - PI;
    const az = max(exp(-pow(dL4 / (18 * DEG), 2)), 0.85 * exp(-pow(dL5 / (18 * DEG), 2)));
    const rad = exp(-pow((rAU - 5.203) / 0.35, 2));
    const vert = exp(-pow(sinLat / 0.25, 2));
    const d2 = az * rad * vert * 0.72;
    if (d2 > bestDensity) { bestKind = 2; bestDensity = d2; }
  }

  if (rAU >= 29.5 && rAU <= 68.0) {
    const cold = exp(-pow((rAU - 45.0) / 4.2, 2));
    const plutino = 0.55 * exp(-pow((rAU - 39.4) / 2.2, 2));
    const scattered = 0.30 * smoothstep(29.5, 35.0, rAU) * (1 - smoothstep(56.0, 68.0, rAU));
    const rad = min(1, cold + plutino + scattered);
    const vert = min(1, exp(-pow(sinLat / 0.18, 2)) + 0.35 * exp(-pow(sinLat / 0.35, 2)));
    const d3 = rad * vert * 0.65;
    if (d3 > bestDensity) { bestKind = 3; bestDensity = d3; }
  }

  out.kind = bestDensity <= 0.005 ? 0 : bestKind;
  out.density = bestDensity <= 0.005 ? 0 : bestDensity;
  return out;
}
