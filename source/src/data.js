// ============================================================================
// data.js — display scales, JPL orbital elements, IAU poles, metadata.
// This file is declarative: no functions, no side effects.
// 1 world unit = 1 Earth radius = 6371 km.
// ============================================================================
const ORBIT_SCALE = 1300;      // Earth's orbit, in world units (true would be 23481)
const ORBIT_EXPONENT = 0.6;    // display radius = ORBIT_SCALE * AU^ORBIT_EXPONENT
const SUN_DISPLAY_SCALE = 0.5; // compressed Sun radius (1.0 in 1:1 true-scale mode)
const SUN_RADIUS_TRUE = 696340 / EARTH_RADIUS_KM;
const SUN_RADIUS_DISPLAY = SUN_RADIUS_TRUE * SUN_DISPLAY_SCALE;
const KM_TO_EARTH_RADII = 1 / EARTH_RADIUS_KM;
const ORBIT_SEG = 4096, ORBIT_N = ORBIT_SEG + 1;
const MOON_SEG = 512, MOON_N = MOON_SEG + 1;
// Ring opacity multiplier above which a ring system is optically thick enough
// to hide what lies behind it. Saturn (tau of order 1) writes depth; the dust
// sheets of Jupiter, Uranus and Neptune (tau of order 1e-2) do not.
const RING_OCCLUSION_OPACITY = 0.5;

// JPL approximate positions of the major planets + J2000 IAU north pole [RA deg, Dec deg]
const PLANETS = [
  { id: 'mercury', name: 'Mercury', kind: 1, r: 2439.7, pole: [281.01, 61.45], spin: 58.6462, w0: 329.5988, wdot: 6.1385108, seed: 1.7,
    el: [0.38709927, 0.20563593, 7.00497902, 252.25032350, 77.45779628, 48.33076593, 0.00000037, 0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081],
    meta: ['Terrestrial', '3.30×10²³ kg', '3.7 m/s²', '167 °C', '58.6 d', '88.0 d'] },
  { id: 'venus', name: 'Venus', kind: 2, r: 6051.8, pole: [272.76, 67.16], spin: -243.018, w0: 160.20, wdot: -1.4813688, seed: 4.2,
    el: [0.72333566, 0.00677672, 3.39467605, 181.97909950, 131.60246718, 76.67984255, 0.00000390, -0.00004107, -0.00078890, 58517.81538729, 0.00268329, -0.27769418],
    meta: ['Terrestrial', '4.87×10²⁴ kg', '8.87 m/s²', '464 °C', '-243 d', '224.7 d'] },
  { id: 'earth', name: 'Earth', kind: 3, r: 6371.0, pole: [0.0, 90.0], spin: 0.99726968, seed: 7.3,
    el: [1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0.0, 0.00000562, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0.0],
    meta: ['Terrestrial', '5.97×10²⁴ kg', '9.81 m/s²', '15 °C', '23.9 h', '365.25 d'] },
  { id: 'mars', name: 'Mars', kind: 5, r: 3389.5, axes: [3396.2, 3396.2, 3376.2], pole: [317.68, 52.89], spin: 1.02595676, w0: 176.630, wdot: 350.89198226, seed: 9.1,
    el: [1.52371034, 0.09339410, 1.84969142, -4.55343205, -23.94362959, 49.55953891, 0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343],
    meta: ['Terrestrial', '6.42×10²³ kg', '3.72 m/s²', '-65 °C', '24.6 h', '687 d'] },
  { id: 'jupiter', name: 'Jupiter', kind: 6, r: 69911, axes: [71492, 71492, 66854], flat: 0.06487, pole: [268.06, 64.50], spin: 0.41354, w0: 284.95, wdot: 870.5360000, seed: 2.4, ring: [1.40, 2.25, 0.035, 0.1235],
    el: [5.20288700, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909, -0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106],
    meta: ['Gas Giant', '1.90×10²⁷ kg', '24.79 m/s²', '-110 °C', '9.9 h', '11.86 y'] },
  { id: 'saturn', name: 'Saturn', kind: 7, r: 58232, axes: [60268, 60268, 54364], flat: 0.09796, pole: [40.59, 83.54], spin: 0.44401, w0: 38.90, wdot: 810.7939024, seed: 5.6,
    // ring: [inner, outer, opacity multiplier, particle period at 1 Rp in days].
    // Saturn's multiplier is 1 because the ring profile is the true
    // optical depth of each region (B ~2.5, A ~0.6, C ~0.1).
    ring: [1.11, 2.34, 1.0, 0.1660],
    el: [9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448, -0.00125060, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794],
    meta: ['Gas Giant', '5.68×10²⁶ kg', '10.44 m/s²', '-140 °C', '10.7 h', '29.45 y'] },
  { id: 'uranus', name: 'Uranus', kind: 8, r: 25362, axes: [25559, 25559, 24973], flat: 0.02293, pole: [257.31, -15.18], spin: -0.71833, w0: 203.81, wdot: -501.1600928, seed: 8.8, ring: [1.58, 2.12, 0.38, 0.1220],
    el: [19.18916464, 0.04725744, 0.77263783, 313.23810451, 170.95427630, 74.01692503, -0.00196176, -0.00004397, -0.00242939, 428.48202785, 0.40805281, 0.04240589],
    meta: ['Ice Giant', '8.68×10²⁵ kg', '8.69 m/s²', '-195 °C', '-17.2 h', '84.0 y'] },
  { id: 'neptune', name: 'Neptune', kind: 9, r: 24622, axes: [24764, 24764, 24341], flat: 0.01708, pole: [299.36, 43.46], spin: 0.67125, w0: 253.18, wdot: 536.3128492, seed: 3.9, ring: [1.7, 2.6, 0.05, 0.1070],
    el: [30.06992276, 0.00859048, 1.77004347, -55.12002969, 44.96476227, 131.78422574, 0.00026291, 0.00005105, 0.00035372, 218.45945325, -0.32241464, -0.00508664],
    meta: ['Ice Giant', '1.02×10²⁶ kg', '11.15 m/s²', '-200 °C', '16.1 h', '164.8 y'] },
  { id: 'pluto', name: 'Pluto', kind: 10, r: 1188.3, pole: [132.99, -6.16], spin: -6.3872, w0: 302.695, wdot: 56.3625225, seed: 6.1,
    el: [39.48211675, 0.24882730, 17.14001206, 238.92903833, 224.06891629, 110.30393684, -0.00031596, 0.00005170, 0.00004818, 145.20780515, -0.04062942, -0.01183482],
    meta: ['Dwarf Planet', '1.30×10²² kg', '0.62 m/s²', '-229 °C', '-6.39 d', '247.9 y'] },
];

// Additional dwarf planets & Comet 1P/Halley (heliocentric Keplerian elements)
const DWARFS = [
  { id: 'ceres', name: 'Ceres', kind: 27, r: 469.7, axes: [482.1, 482.1, 445.9], flat: 0.07, pole: [291.42, 66.76], spin: 0.3781, seed: 3.1,
    el: [2.7675, 0.07582, 10.593, 168.6, 153.9, 80.305, 0, 0, 0, 7816.7, 0, 0],
    meta: ['Dwarf Planet', '9.38×10²⁰ kg', '0.28 m/s²', '-105 °C', '9.07 h', '4.60 y'] },
  { id: 'haumea', name: 'Haumea', kind: 27, r: 816, axes: [1050, 840, 537], flat: 0.36, pole: [282.6, 13.0], spin: 0.1631, seed: 5.9,
    // ring discovered in the 2017 stellar occultation (Ortiz et al., Nature):
    // radius 2,287 km (2.18 equatorial radii), ~70 km wide, optical depth ~0.5
    ring: [2.10, 2.26, 1.0, 0.5],
    el: [43.13, 0.195, 28.19, 210.4, 360.8, 121.9, 0, 0, 0, 127.0, 0, 0],
    meta: ['Dwarf Planet', '4.01×10²¹ kg', '0.40 m/s²', '-241 °C', '3.92 h', '283.3 y'] },
  { id: 'makemake', name: 'Makemake', kind: 27, r: 715, pole: [265.0, 62.0], spin: 0.951, seed: 8.2,
    el: [45.43, 0.161, 28.98, 165.6, 374.5, 79.6, 0, 0, 0, 117.6, 0, 0],
    meta: ['Dwarf Planet', '3.10×10²¹ kg', '0.50 m/s²', '-243 °C', '22.8 h', '306.2 y'] },
  { id: 'eris', name: 'Eris', kind: 27, r: 1163, pole: [140.0, 40.0], spin: 1.079, seed: 4.7,
    el: [67.78, 0.436, 44.04, 205.9, 187.4, 35.95, 0, 0, 0, 64.5, 0, 0],
    meta: ['Dwarf Planet', '1.65×10²² kg', '0.82 m/s²', '-243 °C', '25.9 h', '559.0 y'] },
  { id: 'halley', name: '1P/Halley', kind: 29, r: 15, axes: [15, 8, 8], flat: 0.35, pole: [290.0, 45.0], spin: 2.2, seed: 9.7, shape: 0.16, comet: true,
    // 1986 osculating elements (q 0.5871 AU); the mean anomaly is anchored to
    // the real perihelion dates, since planetary perturbations change the
    // period by more than a year from one return to the next.
    el: [17.866, 0.96714, 162.2627, 236.9, 169.75, 58.42, 0, 0, 0, 477.96, 0, 0],
    perihelia: [-59946.5, -32763.29, -5074.04, 22488.79, 49028.0],
    meta: ['Comet', '2.2×10¹⁴ kg', '0.0003 m/s²', '-70 °C', '52.8 h', '75.3 y'] },
  // Two great comets on their JPL osculating orbits (perihelion 1997-04-01 and
  // 2020-07-03). Hale-Bopp's 60 km nucleus made it ~25x as active as Halley
  // at the same distance, and active far beyond Jupiter's orbit.
  { id: 'halebopp', name: 'C/1995 O1 Hale-Bopp', kind: 29, r: 30, axes: [33, 29, 28], pole: [30.0, 40.0], spin: 0.47, seed: 3.3, shape: 0.12, comet: true, cometScale: 25,
    el: [186.0, 0.995086, 89.43, 0, 53.06, 282.47, 0, 0, 0, 0, 0, 0],
    perihelia: [-927535.69, -1005.36, 925524.97],
    meta: ['Comet', '~10¹⁶ kg', '—', '—', '11.3 h', '~2,530 y'] },
  { id: 'neowise', name: 'C/2020 F3 NEOWISE', kind: 29, r: 2.5, axes: [2.8, 2.4, 2.3], pole: [150.0, -30.0], spin: 0.32, seed: 7.1, shape: 0.14, comet: true, cometScale: 3,
    el: [359.4, 0.99918, 128.94, 0, 98.29, 61.01, 0, 0, 0, 0, 0, 0],
    perihelia: [-2481123.64, 7489.18, 2496102.0],
    meta: ['Comet', '~10¹³ kg', '—', '—', '7.6 h', '~6,800 y'] },
  // The three known interstellar visitors, on their real unbound orbits (JPL
  // SBDB osculating elements). For e > 1 the slots read [q, e, i, perihelion
  // time in days from J2000, longitude of perihelion, node].
  { id: 'oumuamua', name: '1I/ʻOumuamua', kind: 28, r: 0.0575, axes: [0.0575, 0.0555, 0.0095], pole: [0.0, 90.0], spin: 0.306, seed: 6.1, shape: 0.08,
    el: [0.255912, 1.201134, 122.7417, 6460.988, 266.4074, 24.5969, 0, 0, 0, 0, 0, 0],
    meta: ['Interstellar Object', '—', '—', '—', '7.3 h (tumbling)', 'unbound'] },
  { id: 'borisov', name: '2I/Borisov', kind: 29, r: 0.4, axes: [0.45, 0.38, 0.36], pole: [40.0, 30.0], spin: 0.4, seed: 2.9, shape: 0.12, comet: true,
    el: [2.006548, 3.356633, 44.0526, 7281.049, 157.2725, 308.1489, 0, 0, 0, 0, 0, 0],
    meta: ['Interstellar Comet', '—', '—', '—', '—', 'unbound'] },
  { id: 'atlas3i', name: '3I/ATLAS', kind: 29, r: 1.0, axes: [1.1, 0.95, 0.9], pole: [120.0, -20.0], spin: 0.673, seed: 4.4, shape: 0.12, comet: true,
    el: [1.35648, 6.13941, 175.1131, 9432.98, 90.1673, 322.1574, 0, 0, 0, 0, 0, 0],
    meta: ['Interstellar Comet', '—', '—', '—', '16.2 h', 'unbound'] },
];

// The three largest main-belt asteroids: real J2000 elements, radii and IAU poles.
// These are tracked worlds in their own right, so the belt is not just a texture.
const ASTEROIDS = [
  { id: 'vesta', name: 'Vesta', kind: 31, r: 262.7, axes: [286, 279, 223], flat: 0.22, pole: [309.0, 42.0], spin: 0.2226, seed: 2.3, shape: 0.07,
    el: [2.3615, 0.0887, 7.14, 172.04, 151.18, 103.81, 0, 0, 0, 999.0, 0, 0],
    meta: ['Asteroid', '2.59×10²⁰ kg', '0.22 m/s²', '-108 °C', '5.34 h', '3.63 y'] },
  { id: 'pallas', name: 'Pallas', kind: 31, r: 272.0, axes: [290, 272, 238], flat: 0.15, pole: [180.0, -10.0], spin: 0.3256, seed: 6.7, shape: 0.05,
    el: [2.7727, 0.2313, 34.84, 388.28, 310.05, 173.10, 0, 0, 0, 661.0, 0, 0],
    meta: ['Asteroid', '2.04×10²⁰ kg', '0.21 m/s²', '-108 °C', '7.81 h', '4.62 y'] },
  { id: 'hygiea', name: 'Hygiea', kind: 31, r: 216.5, axes: [225, 215, 210], flat: 0.10, pole: [280.0, 30.0], spin: 0.5790, seed: 8.4, shape: 0.025,
    el: [3.1415, 0.1125, 3.83, 464.50, 312.32, 283.20, 0, 0, 0, 548.0, 0, 0],
    meta: ['Asteroid', '8.67×10¹⁹ kg', '0.16 m/s²', '-120 °C', '13.9 h', '5.57 y'] },
];

// moons: a in km from parent's centre, P in days, e = eccentricity.
// inc/node are measured from the parent's equator, except frame:'ecl' which
// measures them from the ecliptic (needed for Earth's Moon). Retrograde orbits
// are expressed entirely by inc > 90, not by a negative period.
const MOONS = [
  // phase = mean anomaly at J2000 (rad); node/w in degrees. The Moon carries
  // its real secular rates so nodes regress and eclipses land on the right day.
  { id: 'moon', name: 'Moon', parent: 'earth', kind: 4, r: 1737.4, a: 384400, P: 27.55455, e: 0.0549, inc: 5.145, node: 125.0445, w: -41.6913, phase: 2.3556, nodeRate: -0.0529539, wRate: 0.164358, frame: 'ecl', seed: 2.2 },
  { id: 'phobos', name: 'Phobos', parent: 'mars', kind: 28, r: 11.27, axes: [13.0, 11.4, 9.1], a: 9376, P: 0.31891, e: 0.0151, inc: 1.1, node: 40, phase: 1.7, seed: 5.1, shape: 0.12 },
  { id: 'deimos', name: 'Deimos', parent: 'mars', kind: 28, r: 6.2, axes: [7.5, 6.1, 5.2], a: 23463, P: 1.26244, e: 0.0003, inc: 1.8, node: 20, phase: 4.4, seed: 6.2, shape: 0.1 },
  // Galileans: J2000 mean longitudes (Meeus) minus each node, so the Laplace
  // resonance L1 - 3 L2 + 2 L3 = 180 deg holds and mutual eclipses are real.
  { id: 'io', name: 'Io', parent: 'jupiter', kind: 11, r: 1821.6, a: 421700, P: 1.7691378, e: 0.0041, inc: 0.04, node: 0, phase: 1.85142, seed: 3.3 },
  { id: 'europa', name: 'Europa', parent: 'jupiter', kind: 12, r: 1560.8, a: 671034, P: 3.5511810, e: 0.0090, inc: 0.47, node: 90, phase: 1.49629, seed: 7.7 },
  { id: 'ganymede', name: 'Ganymede', parent: 'jupiter', kind: 13, r: 2634.1, a: 1070412, P: 7.1545530, e: 0.0013, inc: 0.2, node: 180, phase: -1.03744, seed: 4.6 },
  { id: 'callisto', name: 'Callisto', parent: 'jupiter', kind: 14, r: 2410.3, a: 1882709, P: 16.6890184, e: 0.0074, inc: 0.19, node: 270, phase: 3.04461, seed: 9.4 },
  { id: 'mimas', name: 'Mimas', parent: 'saturn', kind: 28, r: 198.2, axes: [207.8, 196.7, 190.6], a: 185539, P: 0.942422, e: 0.0196, inc: 1.57, node: 0, phase: 3.1, seed: 2.8 },
  { id: 'enceladus', name: 'Enceladus', parent: 'saturn', kind: 16, r: 252.1, a: 238042, P: 1.370218, e: 0.0047, inc: 0.01, node: 30, phase: 5.4, seed: 8.3 },
  { id: 'tethys', name: 'Tethys', parent: 'saturn', kind: 21, r: 531.1, a: 294619, P: 1.887802, e: 0.0001, inc: 1.12, node: 50, phase: 0.6, seed: 4.1 },
  { id: 'dione', name: 'Dione', parent: 'saturn', kind: 21, r: 561.4, a: 377396, P: 2.736915, e: 0.0022, inc: 0.02, node: 95, phase: 3.9, seed: 6.4 },
  { id: 'rhea', name: 'Rhea', parent: 'saturn', kind: 21, r: 763.8, a: 527108, P: 4.518212, e: 0.0013, inc: 0.35, node: 70, phase: 1.4, seed: 1.9 },
  { id: 'titan', name: 'Titan', parent: 'saturn', kind: 15, r: 2574.7, a: 1221870, P: 15.945421, e: 0.0288, inc: 0.35, node: 120, phase: 2.7, seed: 3.7 },
  { id: 'iapetus', name: 'Iapetus', parent: 'saturn', kind: 22, r: 734.5, a: 3560820, P: 79.3215, e: 0.0286, inc: 15.47, node: 200, phase: 4.2, seed: 6.8 },
  { id: 'ariel', name: 'Ariel', parent: 'uranus', kind: 25, r: 578.9, a: 190900, P: 2.520379, e: 0.0012, inc: 0.26, node: 0, phase: 5.965002, seed: 5.5 },
  { id: 'umbriel', name: 'Umbriel', parent: 'uranus', kind: 26, r: 584.7, a: 266000, P: 4.144177, e: 0.0039, inc: 0.13, node: 60, phase: 4.089336, seed: 7.1 },
  { id: 'titania', name: 'Titania', parent: 'uranus', kind: 23, r: 788.9, a: 435910, P: 8.705872, e: 0.0011, inc: 0.34, node: 130, phase: 2.324584, seed: 2.9 },
  { id: 'oberon', name: 'Oberon', parent: 'uranus', kind: 24, r: 761.4, a: 583520, P: 13.463239, e: 0.0014, inc: 0.06, node: 210, phase: 5.976856, seed: 8.6 },
  { id: 'triton', name: 'Triton', parent: 'neptune', kind: 17, r: 1353.4, a: 354759, P: 5.876854, e: 0.00002, inc: 156.9, node: -153.646, phase: 1.889564, seed: 4.8 },
  { id: 'charon', name: 'Charon', parent: 'pluto', kind: 18, r: 606, a: 19591, P: 6.387230, e: 0.0002, inc: 0.08, node: 0, phase: 5.606744, seed: 9.2 },
  // Outer/irregular moons: JPL Horizons osculating elements at 2026-01-01
  // (parent-centred, ecliptic J2000) propagated with a fixed mean period.
  // phase is the J2000 mean anomaly back-propagated from that epoch, so the
  // 2026 positions match Horizons; mean elements drift over decades.
  { id: 'phoebe', name: 'Phoebe', parent: 'saturn', kind: 32, r: 106.5, axes: [109.2, 108.7, 101.5], a: 12895732, P: 550.30, e: 0.1818352, inc: 172.804619, node: 271.047105, w: 11.805701, phase: 0.8457342864, frame: 'ecl', seed: 7.4, shape: 0.07 },
  { id: 'hyperion', name: 'Hyperion', parent: 'saturn', kind: 33, r: 135.0, axes: [180.1, 133.0, 102.5], a: 1476019.8, P: 21.1746, e: 0.0946513, inc: 27.052589, node: 169.491309, w: 81.988744, phase: 2.0640401406, frame: 'ecl', seed: 3.8, shape: 0.24 },
  { id: 'nereid', name: 'Nereid', parent: 'neptune', kind: 32, r: 170, axes: [178, 170, 155], a: 5514512.1, P: 360.209, e: 0.7458624, inc: 5.041370, node: 319.374803, w: 296.756048, phase: 3.8235733053, frame: 'ecl', seed: 6.1, shape: 0.09 },
  { id: 'proteus', name: 'Proteus', parent: 'neptune', kind: 32, r: 210, axes: [210, 202, 198], a: 117674.6, P: 1.12284, e: 0.0004109, inc: 29.059024, node: 48.712175, w: 337.311110, phase: 4.4992130969, frame: 'ecl', seed: 8.9, shape: 0.1 },
  // Minor Uranian irregulars: JPL Horizons osculating elements at 2026-12-04,
  // retrograde ecliptic orbits, phase back-propagated to J2000. 2050 drift is
  // documented in the regression test (1.5M km Sycorax, 0.5M km Caliban).
  { id: 'caliban', name: 'Caliban', parent: 'uranus', kind: 32, r: 36, axes: [36, 34, 32], a: 7163105.2, P: 579.2029, e: 0.0784289, inc: 139.508938, node: 175.711371, w: 344.018315, phase: 0.279432717, frame: 'ecl', seed: 4.3, shape: 0.13 },
  { id: 'sycorax', name: 'Sycorax', parent: 'uranus', kind: 32, r: 75, axes: [75, 72, 68], a: 12239117.36, P: 1293.61154, e: 0.46186997, inc: 154.344046, node: 259.932042, w: 22.611951, phase: 4.765174867, frame: 'ecl', seed: 9.8, shape: 0.13 },

  { id: 'prospero', name: 'Prospero', parent: 'uranus', kind: 32, r: 25, axes: [25, 24, 22], a: 16207802.9, P: 1971.355512, e: 0.38532074, inc: 143.946978, node: 323.967172, w: 178.497457, phase: 4.185994259, frame: 'ecl', seed: 3.1, shape: 0.13 },
  { id: 'setebos', name: 'Setebos', parent: 'uranus', kind: 32, r: 24, axes: [24, 23, 21], a: 17347420.2, P: 2182.886111, e: 0.47788594, inc: 149.995793, node: 254.817082, w: 8.828364, phase: 2.555927438, frame: 'ecl', seed: 4.4, shape: 0.13 },
  { id: 'stephano', name: 'Stephano', parent: 'uranus', kind: 32, r: 16, axes: [16, 15, 14], a: 7961385.0, P: 678.674715, e: 0.15588778, inc: 141.625128, node: 190.118153, w: 33.180893, phase: 4.537522202, frame: 'ecl', seed: 5.2, shape: 0.13 },
  { id: 'trinculo', name: 'Trinculo', parent: 'uranus', kind: 32, r: 9, axes: [9, 8, 7], a: 8496780.6, P: 748.273448, e: 0.20958692, inc: 166.20316, node: 199.798436, w: 167.174918, phase: 2.981182737, frame: 'ecl', seed: 6.6, shape: 0.13 },
  { id: 'francisco', name: 'Francisco', parent: 'uranus', kind: 32, r: 11, axes: [11, 10, 9], a: 4277366.3, P: 267.265801, e: 0.1395122, inc: 147.503338, node: 103.959972, w: 124.491933, phase: 0.521985463, frame: 'ecl', seed: 7.2, shape: 0.13 },
  { id: 'margaret', name: 'Margaret', parent: 'uranus', kind: 32, r: 10, axes: [10, 9, 8], a: 14361601.9, P: 1644.307579, e: 0.86778363, inc: 50.027527, node: 17.916004, w: 73.470279, phase: 5.633432233, frame: 'ecl', seed: 8.4, shape: 0.13 },
  { id: 'ferdinand', name: 'Ferdinand', parent: 'uranus', kind: 32, r: 10, axes: [10, 9, 8], a: 20691535.8, P: 2843.595524, e: 0.32233298, inc: 168.020461, node: 228.638589, w: 175.652106, phase: 0.563822076, frame: 'ecl', seed: 2.7, shape: 0.13 },
  { id: 'halimede', name: 'Halimede', parent: 'neptune', kind: 32, r: 31, axes: [31, 30, 28], a: 16571987.6, P: 1876.53033, e: 0.25220884, inc: 112.800701, node: 218.147523, w: 156.218685, phase: 4.008884423, frame: 'ecl', seed: 3.9, shape: 0.13 },
  { id: 'sao', name: 'Sao', parent: 'neptune', kind: 32, r: 22, axes: [22, 21, 19], a: 48965724.7, P: 9530.857364, e: 0.16908314, inc: 122.393155, node: 321.849002, w: 145.461646, phase: 2.998463634, frame: 'ecl', seed: 5.1, shape: 0.13 },
  { id: 'laomedeia', name: 'Laomedeia', parent: 'neptune', kind: 32, r: 21, axes: [21, 20, 18], a: 22204346.6, P: 2910.386629, e: 0.13721301, inc: 53.10752, node: 59.694162, w: 65.197399, phase: 0.200056382, frame: 'ecl', seed: 6.3, shape: 0.13 },
  { id: 'psamathe', name: 'Psamathe', parent: 'neptune', kind: 32, r: 20, axes: [20, 19, 17], a: 23599541.1, P: 3188.959671, e: 0.40462383, inc: 39.060013, node: 48.422061, w: 139.416858, phase: 2.764366076, frame: 'ecl', seed: 7.8, shape: 0.13 },
  { id: 'neso', name: 'Neso', parent: 'neptune', kind: 32, r: 30, axes: [30, 29, 27], a: 49312663.7, P: 9632.330676, e: 0.73604275, inc: 142.635813, node: 74.005337, w: 110.107562, phase: 3.343144271, frame: 'ecl', seed: 9.1, shape: 0.13 },
];

// iconic spacecraft tracked in real time
// Probe state vectors: JPL Horizons, 2026-12-04 12:00 TDB, ecliptic J2000,
// km and km/s. LEO probes use an Earth-centred two-body propagation; Voyager
// uses its heliocentric state with linear interstellar propagation; JWST is
// anchored to the Sun-Earth L2 point with the local halo offset measured at
// the same epoch (sunward, transverse, north, km).
const PROBES = [
  { id: 'iss', launch: '1998-11-20', name: 'ISS', parent: 'earth', mode: 'kepler-earth', epoch: 9834,
    state: [-3885.614462534179, -1271.223457739532, 5416.498381077567,
      6.283037006818851, -1.401007317602842, 4.166938410646853], mu: 398600.4418,
    meta: ['Spacecraft', '420 t', '—', '21 °C', '92.9 m', 'LEO 408 km'] },
  { id: 'hubble', launch: '1990-04-24', name: 'Hubble', parent: 'earth', mode: 'kepler-earth', epoch: 9834,
    state: [-6665.596494847594, 1543.473057434800, -148.0667310402455,
      -1.703051208388968, -7.410453063201004, -0.7128851302392936], mu: 398600.4418,
    meta: ['Spacecraft', '11.1 t', '—', '15 °C', '95.4 m', 'LEO 535 km'] },
  { id: 'jwst', launch: '2021-12-25', name: 'JWST', parent: 'earth', mode: 'l2', epoch: 9834,
    l2Distance: 1500000, l2Offset: [146004, 240282, -346459],
    meta: ['Spacecraft', '6.2 t', '—', '-233 °C', '—', 'Sun–Earth L2'] },
  // Before the last planetary encounter the Voyagers follow their flyby
  // sequence (planet, closest approach UTC, distance from the centre in km)
  // instead of the straight interstellar track.
  { id: 'voyager1', launch: '1977-09-05', name: 'Voyager 1', parent: 'sun', mode: 'state', epoch: 9834,
    flybys: [['jupiter', '1979-03-05T12:05:00Z', 348890], ['saturn', '1980-11-12T23:46:00Z', 184300]],
    state: [-4823053130.904042, -20544521780.26886, 14864265754.37829,
      -2.069205527375360, -13.61140425249139, 9.831322115029032],
    meta: ['Spacecraft', '722 kg', '—', '-270 °C', '—', 'Interstellar'] },
  { id: 'voyager2', launch: '1977-08-20', name: 'Voyager 2', parent: 'sun', mode: 'state', epoch: 9834,
    flybys: [['jupiter', '1979-07-09T22:29:00Z', 721670], ['saturn', '1981-08-26T03:24:00Z', 161000],
      ['uranus', '1986-01-24T17:59:00Z', 107000], ['neptune', '1989-08-25T03:56:00Z', 29240]],
    state: [5990924493.404827, -15829293096.54811, -13482488041.54243,
      4.203449748994037, -9.340151587184511, -11.31581507284281],
    meta: ['Spacecraft', '722 kg', '—', '-270 °C', '—', 'Interstellar'] },
];

// Jets at Jupiter's cloud tops, south to north: name, planetographic latitude
// (degrees), speed in System III (m/s, eastward positive). Means of the Voyager,
// Hubble, Cassini and New Horizons profiles: J. H. Rogers, "Reference list of
// Jupiter's Jets", British Astronomical Association, 2013,
// britastro.org/jupiter/reference/jup_jets/ref_jets.htm
// The shader shears the clouds with them and keeps the eddies in between.
const JUPITER_JETS = [
  ['S6', -66.9, 29.4], ['S5', -61.0, 25.3], ['S4', -52.7, 41.1], ['S3', -43.1, 42.7], ['S2', -36.3, 38.2],
  ['STBS', -32.3, -16.4], ['STBN', -26.5, 49.0], ['SEBS', -19.5, -58.6], ['SEBN', -7.2, 139.7], ['CEC', -0.4, 75.9],
  ['NEBS', 7.2, 108.7], ['NEBN', 17.0, -21.5], ['NTBS', 23.7, 148.5], ['NTBN', 31.1, -26.8], ['NNTBS', 35.1, 37.3],
  ['NNTBN', 39.3, -17.8], ['N3', 42.7, 22.3], ['N4', 47.4, 21.3], ['N5', 55.8, 20.6], ['N6', 63.8, 19.6], ['N7', 68.4, 31.1],
];

// Zonal mean colour of Jupiter's clouds: [planetographic latitude (deg), R, G, B],
// linear reflectances. They are measured on Cassini's true-colour mosaic of 29
// December 2000 (NASA/JPL/SSI, PIA04866) and divided by its illumination and by
// the limb darkening that the shader applies. The belts are then deepened by up to
// 30 %, because the light filaments drawn over them raise their mean. The balance
// follows the albedos of the whole planet, 0.443 in B, 0.538 in V and 0.513 in Rc
// (Mallama et al. 2017, Icarus 282, 19): the mosaic is pinker than that.
const JUPITER_TINT = [
  [-90, 0.199, 0.207, 0.182], [-76, 0.191, 0.196, 0.172], [-66, 0.2, 0.198, 0.17],
  [-60, 0.215, 0.197, 0.137], [-55, 0.237, 0.207, 0.151], [-53, 0.274, 0.238, 0.187],
  [-50.5, 0.329, 0.291, 0.252], [-47, 0.328, 0.289, 0.246], [-45.5, 0.303, 0.26, 0.203],
  [-44, 0.268, 0.228, 0.174], [-42.5, 0.271, 0.232, 0.178], [-41, 0.328, 0.279, 0.229],
  [-38.5, 0.317, 0.26, 0.209], [-36, 0.341, 0.293, 0.226], [-34.5, 0.38, 0.328, 0.258],
  [-32, 0.431, 0.38, 0.328], [-29, 0.411, 0.38, 0.335], [-27.8, 0.432, 0.399, 0.351],
  [-26.5, 0.504, 0.472, 0.415], [-24.5, 0.505, 0.473, 0.416], [-23, 0.448, 0.377, 0.307],
  [-21.7, 0.269, 0.199, 0.129], [-19.5, 0.273, 0.199, 0.126], [-18, 0.245, 0.172, 0.105],
  [-16, 0.298, 0.225, 0.144], [-14, 0.346, 0.27, 0.184], [-12, 0.309, 0.238, 0.157],
  [-10, 0.333, 0.269, 0.184], [-8.6, 0.407, 0.35, 0.276], [-7.4, 0.438, 0.423, 0.373],
  [-5.5, 0.534, 0.509, 0.448], [-4, 0.54, 0.526, 0.463], [-2, 0.514, 0.478, 0.42],
  [0, 0.53, 0.488, 0.43], [2, 0.494, 0.451, 0.397], [4, 0.512, 0.46, 0.397],
  [5.5, 0.473, 0.396, 0.313], [6.7, 0.368, 0.31, 0.231], [8, 0.252, 0.191, 0.121],
  [10, 0.267, 0.17, 0.096], [11, 0.257, 0.151, 0.08], [13, 0.273, 0.176, 0.099],
  [15, 0.261, 0.18, 0.104], [17, 0.307, 0.234, 0.153], [19, 0.333, 0.271, 0.191],
  [20.3, 0.363, 0.305, 0.234], [21.7, 0.464, 0.438, 0.386], [23, 0.458, 0.427, 0.375],
  [24.4, 0.475, 0.424, 0.356], [25.3, 0.353, 0.297, 0.226], [26, 0.278, 0.25, 0.2],
  [27, 0.225, 0.157, 0.09], [28, 0.298, 0.232, 0.148], [29.2, 0.425, 0.365, 0.29],
  [31, 0.421, 0.392, 0.345], [33, 0.417, 0.39, 0.343], [34.4, 0.385, 0.349, 0.281],
  [36, 0.299, 0.249, 0.174], [38, 0.258, 0.208, 0.142], [42, 0.266, 0.224, 0.158],
  [44.5, 0.256, 0.221, 0.155], [47, 0.239, 0.213, 0.154], [52, 0.217, 0.197, 0.135],
  [58, 0.192, 0.176, 0.123], [64, 0.185, 0.179, 0.146], [76, 0.186, 0.19, 0.168],
  [90, 0.199, 0.207, 0.182],
];

// atmosphere: thickness in radii, density 0..1 (fog), colour
const ATMO = {
  0: [0.05, 0.15, 1.0, 0.75, 0.55],
  // Venus: 90 bar CO2 under a 20 km H2SO4 aerosol deck. The haze shell reaches
  // ~450 km above the cloud tops, so it is the thickest limb veil of the
  // terrestrial planets, and its colour is cream rather than orange.
  2: [0.072, 0.85, 1.0, 0.93, 0.74],
  3: [0.020, 1.0, 0.32, 0.58, 1.0],
  5: [0.02, 0.22, 0.95, 0.6, 0.45],
  6: [0.008, 0.3, 0.90, 0.88, 0.86],
  7: [0.02, 0.28, 0.96, 0.88, 0.7],
  8: [0.03, 0.24, 0.65, 0.9, 0.85],
  9: [0.026, 0.26, 0.44, 0.74, 1.0],
  10: [0.02, 0.12, 0.55, 0.72, 1.0],
  15: [0.1, 0.55, 1.0, 0.62, 0.28],
  16: [0.006, 0.020, 0.85, 0.95, 1.0],
  // Io: a patchy ~1 nbar SO2 envelope; the glow pass draws its umbrella plumes.
  11: [0.004, 0.02, 0.8, 0.88, 1.0],
  17: [0.015, 0.08, 0.7, 0.85, 0.9],
  29: [0.45, 0.25, 0.65, 0.86, 1.0],
};

// travel preset distances, in body radii
const VIEW_DISTANCE_IN_RADII = { 0: 4.6, 1: 4.0, 2: 4.4, 3: 4.2, 4: 6.2, 5: 4.0, 6: 4.0, 7: 5.6, 8: 4.8, 9: 4.6, 10: 5.4, 27: 5.2, 29: 26.0, 31: 5.6, 32: 5.6, 33: 5.0 };
