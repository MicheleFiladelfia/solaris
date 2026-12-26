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
 * Effective temperature (K) of a star from its B-V colour index: Ballesteros
 * (2012, EPL 97, 34008), which treats the star as a blackbody seen through the
 * B and V filters. It gives 5,780 K for the Sun's B-V of 0.65 (IAU nominal
 * 5,772 K) and 10,100 K for B-V = 0.
 */
function bvTemperature(bv) {
  const index = clamp(bv, -0.35, 2.0);
  return clamp(4600 * (1 / (0.92 * index + 1.7) + 1 / (0.92 * index + 0.62)), 1900, 26000);
}

/**
 * Colour of a blackbody in linear sRGB, scaled to unit luminance (Y = 1),
 * with the D65 white of the display. Planck's law (second radiation constant
 * c2 = 1.438777e-2 m K, CODATA 2018) is integrated from 380 to 780 nm against
 * the CIE 1931 2-degree colour-matching functions, in the multi-lobe Gaussian
 * fit of Wyman, Sloan & Shirley (2013, JCGT 2(2)), then converted with the
 * XYZ to linear sRGB matrix of IEC 61966-2-1. Unit luminance keeps a star's
 * V magnitude as its brightness (V is close to the eye's response): a red
 * giant is not dimmed by its colour, a hot star is not brightened.
 */
function blackbodyRgb(kelvin, out = [0, 0, 0]) {
  const lobe = (x, mean, below, above) => {
    const t = (x - mean) / (x < mean ? below : above);
    return Math.exp(-0.5 * t * t);
  };
  let X = 0, Y = 0, Z = 0;
  for (let nm = 380; nm <= 780; nm += 5) {
    const metres = nm * 1e-9;
    const radiance = 1 / (metres ** 5 * Math.expm1(1.438777e-2 / (metres * kelvin)));
    X += radiance * (1.056 * lobe(nm, 599.8, 37.9, 31.0) + 0.362 * lobe(nm, 442.0, 16.0, 26.7) - 0.065 * lobe(nm, 501.1, 20.4, 26.2));
    Y += radiance * (0.821 * lobe(nm, 568.8, 46.9, 40.5) + 0.286 * lobe(nm, 530.9, 16.3, 31.1));
    Z += radiance * (1.217 * lobe(nm, 437.0, 11.8, 36.0) + 0.681 * lobe(nm, 459.0, 26.0, 13.8));
  }
  out[0] = max(0, (3.2406 * X - 1.5372 * Y - 0.4986 * Z) / Y);
  out[1] = max(0, (-0.9689 * X + 1.8758 * Y + 0.0415 * Z) / Y);
  out[2] = max(0, (0.0557 * X - 0.2040 * Y + 1.0570 * Z) / Y);
  return out;
}

// B-V in steps of 0.02 from -0.4, the resolution of the packed catalogue.
const STAR_COLOR_STEPS = 128;
let starColorTable = null;

/** Linear sRGB colour of a star of index B-V, at unit luminance (table built once). */
function starColorFromBv(bv) {
  if (!starColorTable) {
    starColorTable = new Float32Array(STAR_COLOR_STEPS * 3);
    const rgb = [0, 0, 0];
    for (let i = 0; i < STAR_COLOR_STEPS; i++) {
      blackbodyRgb(bvTemperature(i / 50 - 0.4), rgb);
      starColorTable.set(rgb, i * 3);
    }
  }
  const position = clamp((bv + 0.4) * 50, 0, STAR_COLOR_STEPS - 1);
  const i = Math.min(Math.floor(position), STAR_COLOR_STEPS - 2);
  const f = position - i;
  const t = starColorTable;
  return [
    t[i * 3] + (t[i * 3 + 3] - t[i * 3]) * f,
    t[i * 3 + 1] + (t[i * 3 + 4] - t[i * 3 + 1]) * f,
    t[i * 3 + 2] + (t[i * 3 + 5] - t[i * 3 + 2]) * f,
  ];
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
