// ============================================================================
// stars.js — the sky's star catalogue and synthetic background.
// Directions are stored in the galactic frame, then rotated into ecliptic
// space. Each star carries a blackbody colour and a flux; the point-star
// shader turns them into native-resolution PSFs, so they never blur with FOV.
// ============================================================================

const NAMED_STARS = [
  // RA hours, Dec deg, V magnitude, B-V
  [6.75248, -16.7161, -1.46, 0.00], [6.39920, -52.6957, -0.74, 0.15],
  [14.6599, -60.8351, -0.27, 0.71], [14.2610, 19.1824, -0.05, 1.23],
  [18.6156, 38.7837, 0.03, 0.00], [5.27815, 45.9980, 0.08, 0.80],
  [5.24230, -8.2016, 0.13, -0.03], [7.65503, 5.2250, 0.34, 0.42],
  [1.62857, -57.2367, 0.46, -0.16], [5.91953, 7.4070, 0.50, 1.85],
  [14.0637, -60.3730, 0.61, -0.23], [19.8464, 8.8683, 0.77, 0.22],
  [12.4433, -63.0991, 0.77, -0.24], [4.59868, 16.5093, 0.85, 1.54],
  [16.4901, -26.4320, 1.09, 1.83], [13.4199, -11.1613, 1.04, -0.23],
  [7.75526, 28.0262, 1.14, 1.00], [22.9608, -29.6222, 1.16, 0.09],
  [20.6905, 45.2803, 1.25, 0.09], [12.7953, -59.6888, 1.25, -0.23],
  [10.1395, 11.9672, 1.35, -0.11], [6.97707, -28.9721, 1.50, -0.21],
  [7.57665, 31.8883, 1.58, 0.03], [12.5194, -57.1132, 1.59, 1.60],
  [17.5601, -37.1038, 1.62, -0.22], [5.41885, 6.3497, 1.64, -0.22],
  [5.43820, 28.6075, 1.65, -0.13], [9.22000, -69.7172, 1.67, 0.00],
  [5.60356, -1.2019, 1.69, -0.18], [22.1372, -46.9609, 1.74, -0.13],
  [12.9004, 55.9598, 1.77, -0.02], [3.40538, 49.8612, 1.79, 0.48],
  [11.0621, 61.7510, 1.79, 1.07], [7.13986, -26.3932, 1.83, 0.67],
  [18.4029, -34.3846, 1.85, -0.03], [8.37524, -59.5095, 1.86, 1.28],
  [13.7923, 49.3133, 1.86, -0.19], [5.99215, 44.9474, 1.90, 0.08],
  [16.8111, -69.0277, 1.91, 1.44], [6.62854, 16.3993, 1.93, 0.00],
  [20.4275, -56.7351, 1.94, -0.12], [8.74492, -54.7086, 1.96, 0.04],
  [6.37792, -17.9559, 1.98, -0.23], [9.45979, -8.6586, 1.98, 1.44],
  [2.11955, 23.4624, 2.00, 1.15], [2.53019, 89.2641, 1.98, 0.60],
  [10.3328, 19.8415, 2.08, 1.13], [0.72649, -17.9866, 2.04, 1.02],
  [13.3988, 54.9254, 2.23, 0.02], [3.13615, 40.9556, 2.12, -0.05],
  [2.06498, 42.3297, 2.10, 1.37], [17.5822, 12.5600, 2.08, 1.17],
  [15.5781, 26.7147, 2.22, 1.15], [5.58563, 9.9342, 2.23, -0.18],
  [11.8972, 53.6948, 2.37, 0.00], [5.79594, -9.6696, 2.07, -0.16],
  [4.94990, 33.1661, 2.62, 1.53], [7.40158, 8.2893, 2.29, -0.11],
  [17.9434, 51.4889, 2.24, 0.98], [3.77210, 24.1051, 2.87, -0.09],
];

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
 * The 60 brightest catalogue stars are inserted first, then a synthetic
 * magnitude-limited sky fills the rest.
 */
function buildStars(count, seed) {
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

  // Real bright stars: RA is in hours, Dec in degrees.
  for (const [raHours, decDegrees, magnitude, bv] of NAMED_STARS) {
    pushStar(iauPoleToEcliptic(raHours * 15, decDegrees), magnitude, bv);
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

    const magnitude = 7.0 + Math.log10(max(random(), 1e-6)) / 0.6;
    const bv = sampleSpectralClass(random);
    pushStar([dx / length, dy / length, dz / length], magnitude, bv);
  }

  return data;
}
