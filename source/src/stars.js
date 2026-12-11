// ============================================================================
// stars.js — the sky's star catalogue and synthetic background.
// Directions are stored in the galactic frame, then rotated into ecliptic
// space. Each star carries a blackbody colour and a flux; the point-star
// shader turns them into native-resolution PSFs, so they never blur with FOV.
// ============================================================================

/** Decode the packed Yale Bright Star Catalogue (see tools/stars.mjs). */
function decodeStarCatalog() {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const text = STAR_CATALOG_DATA;
  const bytes = new Uint8Array(Math.floor(text.replace(/=+$/, '').length * 3 / 4));
  let buffer = 0, bits = 0, written = 0;
  for (let i = 0; i < text.length && text[i] !== '='; i++) {
    buffer = (buffer << 6) | alphabet.indexOf(text[i]);
    bits += 6;
    if (bits >= 8) { bits -= 8; bytes[written++] = (buffer >> bits) & 255; }
  }
  const n = STAR_CATALOG_COUNT;
  const catalog = {
    n,
    ra: new Float64Array(n), dec: new Float64Array(n), mag: new Float32Array(n),
    bv: new Float32Array(n), pmRa: new Float32Array(n), pmDec: new Float32Array(n),
  };
  const read = (bit, width) => {
    let value = 0;
    for (let b = 0; b < width; b++, bit++) value |= ((bytes[bit >> 3] >> (bit & 7)) & 1) << b;
    return value;
  };
  const signed12 = (v) => (v & 2048 ? v - 4096 : v);
  const MAS = PI / 180 / 3600 / 1000;
  for (let k = 0; k < n; k++) {
    const bit = k * 80;
    catalog.ra[k] = read(bit, 20) / 1048576 * TAU;
    catalog.dec[k] = (read(bit + 20, 20) / 1048575 - 0.5) * PI;
    catalog.mag[k] = read(bit + 40, 8) / 30 - 1.6;
    catalog.bv[k] = read(bit + 48, 7) / 50 - 0.4;
    catalog.pmRa[k] = signed12(read(bit + 55, 12)) * 4 * MAS; // mu_alpha*, rad/yr
    catalog.pmDec[k] = signed12(read(bit + 67, 12)) * 4 * MAS;
  }
  return catalog;
}

let starCatalogCache = null;
const starCatalog = () => (starCatalogCache ||= decodeStarCatalog());

/**
 * Ecliptic J2000 direction of catalogue star k at `years` after J2000: the
 * proper motion carries each star along its own great circle (Barnard-class
 * movers shift by arcminutes across 1800-2100).
 */
function catalogStarDirection(k, years, out) {
  const c = starCatalog();
  const dec = c.dec[k] + c.pmDec[k] * years;
  const ra = c.ra[k] + c.pmRa[k] * years / max(cos(c.dec[k]), 1e-3);
  const cd = cos(dec);
  const x = cd * cos(ra), y = cd * sin(ra), z = sin(dec);
  // equatorial J2000 -> ecliptic J2000
  const ce = 0.9174821430652418, se = 0.3977769691083922;
  out[0] = x;
  out[1] = ce * y + se * z;
  out[2] = -se * y + ce * z;
  return out;
}


/**
 * Ecliptic → galactic rotation, so the Milky Way runs through the real zodiac.
 * Returns three basis vectors (the galactic axes expressed in ecliptic space).
 */
function galacticMatrix() {
  const obliquity = 23.4392911 * DEG;
  const equatorial = (ra, dec) => [cos(dec) * cos(ra), cos(dec) * sin(ra), sin(dec)];

  const galacticPole = equatorial(192.85948 * DEG, 27.12825 * DEG);
  let galacticCenter = equatorial(266.40499 * DEG, -28.93617 * DEG);
  const centerDotPole = galacticCenter[0] * galacticPole[0]
    + galacticCenter[1] * galacticPole[1]
    + galacticCenter[2] * galacticPole[2];
  galacticCenter = [
    galacticCenter[0] - galacticPole[0] * centerDotPole,
    galacticCenter[1] - galacticPole[1] * centerDotPole,
    galacticCenter[2] - galacticPole[2] * centerDotPole,
  ];
  const centerLength = hypot(...galacticCenter);
  galacticCenter = galacticCenter.map((component) => component / centerLength);

  const galacticY = [
    galacticPole[1] * galacticCenter[2] - galacticPole[2] * galacticCenter[1],
    galacticPole[2] * galacticCenter[0] - galacticPole[0] * galacticCenter[2],
    galacticPole[0] * galacticCenter[1] - galacticPole[1] * galacticCenter[0],
  ];

  const cosObliquity = cos(-obliquity);
  const sinObliquity = sin(-obliquity);
  const toEcliptic = (v) => [
    v[0],
    cosObliquity * v[1] - sinObliquity * v[2],
    sinObliquity * v[1] + cosObliquity * v[2],
  ];

  return [toEcliptic(galacticCenter), toEcliptic(galacticY), toEcliptic(galacticPole)];
}

/**
 * Approximate blackbody colour for a B-V index, normalised to the brightest
 * channel. The formula is the standard Tanner Helland fit.
 */
function starColorFromBv(bv) {
  const bvIndex = clamp(bv, -0.35, 2.0);
  const temperature = clamp(
    4600 * (1 / (0.92 * bvIndex + 1.7) + 1 / (0.92 * bvIndex + 0.62)),
    1900,
    26000,
  );
  const temperatureHundreds = temperature / 100;
  let r, g, bl;

  if (temperatureHundreds <= 66) {
    r = 255;
    g = clamp(99.4708025861 * Math.log(temperatureHundreds) - 161.1195681661, 0, 255);
    bl = temperatureHundreds <= 19
      ? 0
      : clamp(138.5177312231 * Math.log(temperatureHundreds - 10) - 305.0447927307, 0, 255);
  } else {
    r = clamp(329.698727446 * Math.pow(temperatureHundreds - 60, -0.1332047592), 0, 255);
    g = clamp(288.1221695283 * Math.pow(temperatureHundreds - 60, -0.0755148492), 0, 255);
    bl = 255;
  }

  const brightest = Math.max(r, g, bl, 1);
  return [r / brightest, g / brightest, bl / brightest];
}

/**
 * Galactic latitude sampler. Most stars sit near the plane (|b| < 1.56 rad),
 * with a narrow disc component and a wider halo component; 25% are isotropic.
 */
function sampleGalacticLatitude(random) {
  const component = random();
  if (component >= 0.75) return Math.asin(random() * 2 - 1);

  const scaleHeight = component < 0.45 ? 0.075 : 0.24;
  for (;;) {
    const latitude = (random() < 0.5 ? -1 : 1)
      * Math.log(1 / Math.max(1e-6, 1 - random()))
      * scaleHeight;
    if (Math.abs(latitude) <= 1.56) return latitude;
  }
}

/** B-V distribution: mostly cool G/K/M stars with a hot-star tail. */
function sampleSpectralClass(random) {
  const bucket = random();
  if (bucket < 0.52) return 0.65 + random() * 0.95;
  if (bucket < 0.82) return 0.25 + random() * 0.42;
  if (bucket < 0.95) return -0.05 + random() * 0.30;
  return -0.30 + random() * 0.25;
}

/**
 * Build packed star data: direction (3), flux, colour (3), PSF size.
 * The catalogue stars come first (brightest first), then a synthetic
 * magnitude-limited field fills the rest.
 */
function buildStars(count, seed, epochDays = 0) {
  const random = createRandom(seed);
  const galactic = galacticMatrix();
  const data = new Float32Array(count * 8);
  let written = 0;

  const pushStar = (direction, magnitude, bv) => {
    if (written >= count) return;
    const offset = written++ * 8;
    const color = starColorFromBv(bv);

    data[offset] = direction[0];
    data[offset + 1] = direction[1];
    data[offset + 2] = direction[2];
    // Magnitude → display flux. The synthetic sky is normalized around mag 6.
    data[offset + 3] = 0.030 * pow(10, -0.4 * (magnitude - 6.0));
    data[offset + 4] = color[0];
    data[offset + 5] = color[1];
    data[offset + 6] = color[2];
    data[offset + 7] = 0.75 + clamp((6.5 - magnitude) * 0.16, 0, 1.65);
  };

  // Every naked-eye star is real: the Yale Bright Star Catalogue, at the
  // epoch's proper-motion positions. The synthetic sky only adds the fainter
  // field below the catalogue limit.
  const catalog = starCatalog();
  const years = epochDays / 365.25;
  const direction = [0, 0, 0];
  for (let k = 0; k < catalog.n && written < count; k++) {
    pushStar(catalogStarDirection(k, years, direction), catalog.mag[k], catalog.bv[k]);
  }

  while (written < count) {
    const latitude = sampleGalacticLatitude(random);
    let longitude = random() * TAU;
    if (random() < 0.20) longitude = (random() * 2 - 1) * 0.95;

    const cosLatitude = cos(latitude);
    const gx = cosLatitude * cos(longitude);
    const gy = cosLatitude * sin(longitude);
    const gz = sin(latitude);

    // Galactic → ecliptic, using the columns of the rotation matrix.
    const dx = galactic[0][0] * gx + galactic[1][0] * gy + galactic[2][0] * gz;
    const dy = galactic[0][1] * gx + galactic[1][1] * gy + galactic[2][1] * gz;
    const dz = galactic[0][2] * gx + galactic[1][2] * gy + galactic[2][2] * gz;
    const length = hypot(dx, dy, dz) || 1;

    // star counts grow ~4x per magnitude: most of the field sits near 9
    let magnitude = 9.0 + Math.log10(max(random(), 1e-6)) / 0.6;
    if (magnitude < 6.7) magnitude = 6.7 + random() * 0.6;
    const bv = sampleSpectralClass(random);
    pushStar([dx / length, dy / length, dz / length], magnitude, bv);
  }

  return data;
}
