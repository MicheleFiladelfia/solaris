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
 * Galactic axes in J2000 equatorial coordinates: the centre (l = 0, b = 0),
 * l = 90 deg and the north galactic pole, from the J2000 positions of the
 * pole (RA 192.85948, Dec 27.12825) and the centre (RA 266.40499, Dec
 * -28.93617) of Liu, Zhu & Zhang (2011, A&A 526, A16), made orthogonal.
 */
function galacticBasisEquatorial() {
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
  return [galacticCenter, galacticY, galacticPole];
}

/**
 * Ecliptic → galactic rotation, so the Milky Way runs through the real zodiac.
 * Returns three basis vectors (the galactic axes expressed in ecliptic space).
 */
function galacticMatrix() {
  const cosObliquity = cos(-EPS);
  const sinObliquity = sin(-EPS);
  const toEcliptic = (v) => [
    v[0],
    cosObliquity * v[1] - sinObliquity * v[2],
    sinObliquity * v[1] + cosObliquity * v[2],
  ];
  return galacticBasisEquatorial().map(toEcliptic);
}

/** Galactic unit vector of a J2000 position (degrees). */
function equatorialToGalactic(raDeg, decDeg) {
  const ra = raDeg * DEG, dec = decDeg * DEG;
  const v = [cos(dec) * cos(ra), cos(dec) * sin(ra), sin(dec)];
  return galacticBasisEquatorial().map((axis) => axis[0] * v[0] + axis[1] * v[1] + axis[2] * v[2]);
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
 * CIE 1931 2-degree colour-matching functions at `nm`, in the multi-lobe
 * Gaussian fit of Wyman, Sloan & Shirley (2013, JCGT 2(2)), into out[0..2].
 */
function cieXyzBar(nm, out) {
  const lobe = (mean, below, above) => {
    const t = (nm - mean) / (nm < mean ? below : above);
    return Math.exp(-0.5 * t * t);
  };
  out[0] = 1.056 * lobe(599.8, 37.9, 31.0) + 0.362 * lobe(442.0, 16.0, 26.7) - 0.065 * lobe(501.1, 20.4, 26.2);
  out[1] = 0.821 * lobe(568.8, 46.9, 40.5) + 0.286 * lobe(530.9, 16.3, 31.1);
  out[2] = 1.217 * lobe(437.0, 11.8, 36.0) + 0.681 * lobe(459.0, 26.0, 13.8);
  return out;
}

/**
 * CIE XYZ to linear sRGB (D65 white, IEC 61966-2-1), scaled to unit
 * luminance; colours outside the sRGB gamut are clipped at zero.
 */
function xyzToUnitRgb(X, Y, Z, out) {
  out[0] = max(0, (3.2406 * X - 1.5372 * Y - 0.4986 * Z) / Y);
  out[1] = max(0, (-0.9689 * X + 1.8758 * Y + 0.0415 * Z) / Y);
  out[2] = max(0, (0.0557 * X - 0.2040 * Y + 1.0570 * Z) / Y);
  return out;
}

/**
 * Colour of a blackbody in linear sRGB, scaled to unit luminance (Y = 1),
 * with the D65 white of the display. Planck's law (second radiation constant
 * c2 = 1.438777e-2 m K, CODATA 2018) is integrated from 380 to 780 nm against
 * the CIE colour-matching functions. Unit luminance keeps a star's V
 * magnitude as its brightness (V is close to the eye's response): a red giant
 * is not dimmed by its colour, a hot star is not brightened. `scatter`
 * multiplies the spectrum by (550 nm / wavelength)^scatter: the light of a
 * star reflected by small dust grains, which scatter blue light more.
 */
function blackbodyRgb(kelvin, out = [0, 0, 0], scatter = 0) {
  const cmf = [0, 0, 0];
  let X = 0, Y = 0, Z = 0;
  for (let nm = 380; nm <= 780; nm += 5) {
    const metres = nm * 1e-9;
    const radiance = (550 / nm) ** scatter / (metres ** 5 * Math.expm1(1.438777e-2 / (metres * kelvin)));
    cieXyzBar(nm, cmf);
    X += radiance * cmf[0];
    Y += radiance * cmf[1];
    Z += radiance * cmf[2];
  }
  return xyzToUnitRgb(X, Y, Z, out);
}

/** Colour of a spectrum of emission lines, [[wavelength nm, relative energy], ...]. */
function emissionLineRgb(lines, out = [0, 0, 0]) {
  const cmf = [0, 0, 0];
  let X = 0, Y = 0, Z = 0;
  for (const [nm, energy] of lines) {
    cieXyzBar(nm, cmf);
    X += energy * cmf[0];
    Y += energy * cmf[1];
    Z += energy * cmf[2];
  }
  return xyzToUnitRgb(X, Y, Z, out);
}

/**
 * Interstellar extinction at `nm` relative to the V band, A(lambda)/A(V), for
 * the diffuse interstellar medium (R_V = 3.1): Cardelli, Clayton & Mathis
 * (1989, ApJ 345, 245), optical branch, 303 to 909 nm. It gives 1.32 in B.
 */
function cardelliExtinction(nm, rv = 3.1) {
  const y = 1000 / nm - 1.82;
  const a = 1 + y * (0.17699 + y * (-0.50447 + y * (-0.02427 + y * (0.72085 + y * (0.01979 + y * (-0.77530 + y * 0.32999))))));
  const b = y * (1.41338 + y * (2.28305 + y * (1.07233 + y * (-5.38434 + y * (-0.62251 + y * (5.30260 - y * 2.09002))))));
  return a + b / rv;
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
 * Nebulae, galaxies and dark clouds of the baked sky. Positions are J2000
 * (SIMBAD; NED for the galaxies) or galactic (l, b) for the dark clouds, whose
 * extents are mapped in galactic coordinates (Dobashi et al. 2005, PASJ 57,
 * S1, and the extinction maps of Lombardi, Alves & Lada 2006-2011). Sizes are
 * standard deviations in degrees, `pa` the position angle of the major axis
 * from north through east (galactic north towards +l for l, b rows).
 * Brightness `s` is the peak V surface brightness in S10 (one star of V = 10
 * per square degree, 27.78 mag/arcsec^2), the unit of Leinert et al. (1998,
 * A&AS 127, 1); the extended objects are rounded from their integrated V
 * magnitude over their area. Dark clouds give their peak extinction `av`
 * (mag) and distance `kpc`, so only the light from behind them is dimmed.
 * Kinds: hii (Balmer and [N II] lines), oiii (the doubly ionised core of a
 * bright nebula), refl (a star's light scattered by dust: `kelvin`),
 * stars (unresolved starlight of colour `bv`), dark. `profile` is gauss,
 * expo (a galaxy disc) or ring (a shell of relative width `w`).
 */
function deepSkyObjects() {
  return [
    // Orion Nebula M42 and its doubly ionised core around the Trapezium
    { kind: 'hii', ra: 83.8221, dec: -5.3911, a: 0.30, b: 0.26, pa: 0, s: 350 },
    { kind: 'oiii', ra: 83.8221, dec: -5.3911, a: 0.07, b: 0.06, pa: 0, s: 2500 },
    // Lambda Orionis ring (Sh2-264)
    { kind: 'hii', ra: 83.7845, dec: 9.9342, a: 2.3, b: 2.3, pa: 0, s: 18, profile: 'ring', w: 0.22 },
    // Rosette Nebula around NGC 2244
    { kind: 'hii', ra: 97.98, dec: 4.94, a: 0.55, b: 0.55, pa: 0, s: 60, profile: 'ring', w: 0.35 },
    // California Nebula NGC 1499
    { kind: 'hii', ra: 60.825, dec: 36.42, a: 1.0, b: 0.28, pa: 125, s: 30 },
    // Heart and Soul, IC 1805 and IC 1848
    { kind: 'hii', ra: 38.34, dec: 61.44, a: 0.55, b: 0.5, pa: 0, s: 30 },
    { kind: 'hii', ra: 42.79, dec: 60.43, a: 0.6, b: 0.4, pa: 80, s: 25 },
    // North America Nebula NGC 7000, the Sadr region IC 1318, IC 1396
    { kind: 'hii', ra: 314.82, dec: 44.53, a: 0.6, b: 0.45, pa: 20, s: 90 },
    { kind: 'hii', ra: 305.56, dec: 40.26, a: 1.1, b: 0.8, pa: 40, s: 45 },
    { kind: 'hii', ra: 324.78, dec: 57.50, a: 0.6, b: 0.6, pa: 0, s: 35, profile: 'ring', w: 0.5 },
    // Lagoon M8, Trifid M20, Omega M17, Eagle M16
    { kind: 'hii', ra: 270.904, dec: -24.387, a: 0.24, b: 0.12, pa: 90, s: 600 },
    { kind: 'hii', ra: 270.596, dec: -23.03, a: 0.09, b: 0.09, pa: 0, s: 400 },
    { kind: 'hii', ra: 275.108, dec: -16.177, a: 0.10, b: 0.06, pa: 120, s: 700 },
    { kind: 'hii', ra: 274.70, dec: -13.807, a: 0.12, b: 0.10, pa: 0, s: 250 },
    // Carina Nebula NGC 3372 around Eta Carinae, and its wider glow
    { kind: 'hii', ra: 161.285, dec: -59.868, a: 0.45, b: 0.40, pa: 0, s: 1200 },
    { kind: 'hii', ra: 161.0, dec: -59.6, a: 1.4, b: 1.0, pa: 90, s: 120 },
    // Rho Ophiuchi: blue IC 4604, yellow light of Antares (IC 4606), red Sh2-9
    { kind: 'refl', ra: 246.396, dec: -23.447, a: 0.45, b: 0.35, pa: 30, s: 400, kelvin: 22000 },
    { kind: 'refl', ra: 247.352, dec: -26.432, a: 0.45, b: 0.35, pa: 160, s: 450, kelvin: 3600 },
    { kind: 'hii', ra: 245.297, dec: -25.593, a: 0.40, b: 0.35, pa: 0, s: 150 },
    // Pleiades reflection nebulosity
    { kind: 'refl', ra: 56.75, dec: 24.12, a: 0.35, b: 0.30, pa: 0, s: 300, kelvin: 13000 },
    // Large Magellanic Cloud: disc, bar, Tarantula Nebula 30 Doradus
    { kind: 'stars', ra: 80.894, dec: -69.756, a: 1.6, b: 1.35, pa: 170, s: 110, bv: 0.5, profile: 'expo' },
    { kind: 'stars', ra: 80.0, dec: -69.75, a: 1.3, b: 0.35, pa: 115, s: 240, bv: 0.6 },
    { kind: 'hii', ra: 84.675, dec: -69.101, a: 0.12, b: 0.12, pa: 0, s: 1500 },
    // Small Magellanic Cloud
    { kind: 'stars', ra: 13.187, dec: -72.829, a: 1.1, b: 0.6, pa: 45, s: 140, bv: 0.45 },
    // Andromeda Galaxy M31: disc and bulge; Triangulum Galaxy M33
    { kind: 'stars', ra: 10.6846, dec: 41.2692, a: 0.55, b: 0.17, pa: 35, s: 300, bv: 0.75, profile: 'expo' },
    { kind: 'stars', ra: 10.6846, dec: 41.2692, a: 0.12, b: 0.09, pa: 35, s: 2500, bv: 0.95 },
    { kind: 'stars', ra: 23.462, dec: 30.660, a: 0.2, b: 0.12, pa: 23, s: 110, bv: 0.55, profile: 'expo' },
    // Dark clouds: Coalsack, Rho Ophiuchi and Lupus, the Pipe, the Ophiuchus
    // clouds north of the centre, the Aquila and Cygnus rifts (the Great
    // Rift), Taurus, Chamaeleon, Corona Australis
    { kind: 'dark', l: 301.0, b0: -1.0, a: 1.8, b: 1.3, pa: 100, av: 1.7, kpc: 0.19 },
    { kind: 'dark', l: 353.1, b0: 16.9, a: 1.1, b: 0.6, pa: 60, av: 5.0, kpc: 0.14 },
    { kind: 'dark', l: 355.5, b0: 17.5, a: 3.5, b: 1.2, pa: 60, av: 1.5, kpc: 0.14 },
    { kind: 'dark', l: 339.0, b0: 15.5, a: 3.0, b: 1.2, pa: 120, av: 1.6, kpc: 0.16 },
    { kind: 'dark', l: 0.3, b0: 5.4, a: 3.0, b: 0.6, pa: 120, av: 3.0, kpc: 0.145 },
    { kind: 'dark', l: 5.0, b0: 6.0, a: 8.0, b: 3.0, pa: 80, av: 1.8, kpc: 0.13 },
    { kind: 'dark', l: 26.0, b0: 3.5, a: 9.0, b: 2.5, pa: 80, av: 3.5, kpc: 0.26 },
    { kind: 'dark', l: 12.0, b0: 2.5, a: 5.0, b: 1.5, pa: 75, av: 2.5, kpc: 0.30 },
    { kind: 'dark', l: 50.0, b0: 2.0, a: 8.0, b: 1.6, pa: 90, av: 2.5, kpc: 0.50 },
    { kind: 'dark', l: 78.0, b0: 1.5, a: 9.0, b: 2.0, pa: 95, av: 3.0, kpc: 0.75 },
    { kind: 'dark', l: 172.0, b0: -15.0, a: 5.0, b: 2.5, pa: 50, av: 2.0, kpc: 0.14 },
    { kind: 'dark', l: 297.2, b0: -15.6, a: 1.5, b: 0.8, pa: 0, av: 2.5, kpc: 0.19 },
    { kind: 'dark', l: 359.9, b0: -17.8, a: 1.5, b: 0.5, pa: 120, av: 3.0, kpc: 0.15 },
  ];
}

// Ionised hydrogen: H-alpha, H-beta and H-gamma in the case-B ratios
// 2.86 : 1 : 0.47, with [N II] 658.4 nm at 0.3 of H-alpha, typical of
// Galactic H II regions (Osterbrock & Ferland 2006, Astrophysics of Gaseous
// Nebulae, table 4.4 for 10,000 K).
const HII_LINES = [[656.28, 2.86], [658.35, 0.86], [486.13, 1], [434.05, 0.47]];
// A bright nebula's core: [O III] 500.7 and 495.9 nm (ratio 3 : 1) at three
// times H-beta, as in the Orion Nebula's inner region.
const OIII_LINES = [[656.28, 2.86], [486.13, 1], [434.05, 0.47], [500.7, 3.0], [495.9, 1.0]];
// Rows of four vec4 per object in the sky bake's table (shader-sky.js).
const DEEP_SKY_MAX = 48;
// Display radiance of one S10 in the baked sky.
const S10_RADIANCE = 4.5e-5;

// vec4 slots before the objects in the sky bake's table
const SKY_TABLE_HEADER = 6;

/**
 * Everything the sky bake reads besides its face, as vec4 slots: the
 * extinction of the red, green and blue channels relative to V at 610, 550
 * and 465 nm; the colours of the disc (B-V 0.65), of the bulge and thick
 * disc (B-V 0.9), of young stars in the spiral arms (B-V 0.15) and of
 * ionised hydrogen; the object count; then deepSkyObjects() packed by
 * deepSkyTable(). The integrated colour of the Galaxy, g-r = 0.68 (Licquia,
 * Newman & Bershady 2015, ApJ 809, 96), is B-V of about 0.9 (Jester et al.
 * 2005, AJ 130, 873), that of the bulge and the thick disc.
 */
function skyBakeTable() {
  const { table, count } = deepSkyTable();
  const out = new Float32Array((SKY_TABLE_HEADER + DEEP_SKY_MAX * 4) * 4);
  out.set([cardelliExtinction(610), cardelliExtinction(550), cardelliExtinction(465), 0], 0);
  out.set(blackbodyRgb(bvTemperature(0.65)), 4);
  out.set(blackbodyRgb(bvTemperature(0.9)), 8);
  out.set(blackbodyRgb(bvTemperature(0.15)), 12);
  out.set(emissionLineRgb(HII_LINES), 16);
  out[20] = count;
  out.set(table, SKY_TABLE_HEADER * 4);
  return out;
}

/**
 * Pack deepSkyObjects() for the sky bake: per object four vec4, all in the
 * galactic frame of the shader's `g`:
 *   centre xyz, kind (0 light, 1 dark) | major axis / sigma, profile (0 gauss,
 *   1 expo, 2 ring) | minor axis / sigma, cosine of the cut-off radius |
 *   colour x peak radiance, ring width (light) or tau_V, -, -, distance (dark).
 */
function deepSkyTable() {
  const objects = deepSkyObjects();
  const table = new Float32Array(DEEP_SKY_MAX * 16);
  const basis = galacticBasisEquatorial();
  const toGalactic = (v) => basis.map((axis) => axis[0] * v[0] + axis[1] * v[1] + axis[2] * v[2]);
  const rgb = [0, 0, 0];
  objects.forEach((o, i) => {
    let centre, north, east;
    if (o.kind === 'dark') {
      const l = o.l * DEG, b = o.b0 * DEG;
      centre = [cos(b) * cos(l), cos(b) * sin(l), sin(b)];
      east = [-sin(l), cos(l), 0];
      north = [-sin(b) * cos(l), -sin(b) * sin(l), cos(b)];
    } else {
      const ra = o.ra * DEG, dec = o.dec * DEG;
      centre = toGalactic([cos(dec) * cos(ra), cos(dec) * sin(ra), sin(dec)]);
      east = toGalactic([-sin(ra), cos(ra), 0]);
      north = toGalactic([-sin(dec) * cos(ra), -sin(dec) * sin(ra), cos(dec)]);
    }
    const pa = o.pa * DEG;
    const major = [0, 1, 2].map((k) => (north[k] * cos(pa) + east[k] * sin(pa)) / (o.a * DEG));
    const minor = [0, 1, 2].map((k) => (-north[k] * sin(pa) + east[k] * cos(pa)) / (o.b * DEG));
    const profile = o.profile === 'expo' ? 1 : o.profile === 'ring' ? 2 : 0;
    // beyond 6 sigma (or the ring's outer edge) nothing is drawn
    const reach = o.a * DEG * (profile === 2 ? 1 + 4 * o.w : profile === 1 ? 9 : 4);
    const row = i * 16;
    table.set(centre, row);
    table[row + 3] = o.kind === 'dark' ? 1 : 0;
    table.set(major, row + 4);
    table[row + 7] = profile;
    table.set(minor, row + 8);
    table[row + 11] = cos(min(reach, PI / 2));
    if (o.kind === 'dark') {
      table[row + 12] = o.av / 1.0857; // optical depth in V
      table[row + 15] = o.kpc;
    } else {
      if (o.kind === 'hii') emissionLineRgb(HII_LINES, rgb);
      else if (o.kind === 'oiii') emissionLineRgb(OIII_LINES, rgb);
      else if (o.kind === 'refl') blackbodyRgb(o.kelvin, rgb, 1.5);
      else blackbodyRgb(bvTemperature(o.bv), rgb);
      for (let k = 0; k < 3; k++) table[row + 12 + k] = rgb[k] * o.s * S10_RADIANCE;
      table[row + 15] = o.w || 0;
    }
  });
  return { table, count: objects.length };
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

  // Dark clouds of the baked sky also thin out the faint field behind them
  // (most of these 7th-9th magnitude stars are farther than the clouds).
  const { table: deepSky, count: deepSkyCount } = deepSkyTable();
  const namedExtinction = (x, y, z) => {
    let av = 0;
    for (let i = 0; i < deepSkyCount; i++) {
      const r = i * 16;
      if (deepSky[r + 3] < 0.5 || x * deepSky[r] + y * deepSky[r + 1] + z * deepSky[r + 2] < deepSky[r + 11]) continue;
      const u = x * deepSky[r + 4] + y * deepSky[r + 5] + z * deepSky[r + 6];
      const v = x * deepSky[r + 8] + y * deepSky[r + 9] + z * deepSky[r + 10];
      av += deepSky[r + 12] * 1.0857 * exp(-0.5 * (u * u + v * v));
    }
    return av;
  };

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
    magnitude += 0.85 * namedExtinction(gx, gy, gz);
    const bv = sampleSpectralClass(random);
    pushStar([dx / length, dy / length, dz / length], magnitude, bv);
  }

  return data;
}
