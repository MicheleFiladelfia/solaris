// ============================================================================
// lunar.js — truncated ELP2000-82B / Meeus lunar theory.
// Returns the geocentric ecliptic position of the Moon in kilometres. The
// first 42 longitude, 30 latitude and 30 distance terms of the Meeus tables
// reduce the old mean-element eclipse error from several degrees to a few
// arcminutes, enough for the eclipse bookmarks to actually place the umbra on
// the Earth.
// ============================================================================

// [D, M, M', F, coefficient] for longitude (1e-6 deg).
const LUNAR_LONGITUDE_TERMS = [
  [0, 0, 1, 0, 6288774], [2, 0, -1, 0, 1274027], [2, 0, 0, 0, 658314],
  [0, 0, 2, 0, 213618], [0, 1, 0, 0, -185116], [0, 0, 0, 2, -114332],
  [2, 0, -2, 0, 58793], [2, -1, -1, 0, 57066], [2, 0, 1, 0, 53322],
  [2, -1, 0, 0, 45758], [0, 1, -1, 0, -40923], [1, 0, 0, 0, -34720],
  [0, 1, 1, 0, -30383], [2, 0, 0, -2, 15327], [0, 0, 1, 2, -12528],
  [0, 0, 1, -2, 10980], [4, 0, -1, 0, 10675], [0, 0, 3, 0, 10034],
  [4, 0, -2, 0, 8548], [2, 1, -1, 0, -7888], [2, 1, 0, 0, -6766],
  [1, 0, -1, 0, -5163], [1, 1, 0, 0, 4987], [2, -1, 1, 0, 4036],
  [2, 0, 2, 0, 3994], [4, 0, 0, 0, 3861], [2, 0, -3, 0, 3665],
  [0, 1, -2, 0, -2689], [2, 0, -1, 2, -2602], [2, -1, -2, 0, 2390],
  [1, 0, 1, 0, -2348], [2, -2, 0, 0, 2236], [0, 1, 2, 0, -2120],
  [0, 2, 0, 0, -2069], [2, -2, -1, 0, 2048], [2, 0, 1, -2, -1773],
  [2, 0, 0, 2, -1595], [4, -1, -1, 0, 1215], [0, 0, 2, 2, -1110],
  [3, 0, -1, 0, -892], [2, 1, 1, 0, -810], [4, -1, -2, 0, 759],
];

// [D, M, M', F, coefficient] for latitude (1e-6 deg).
const LUNAR_LATITUDE_TERMS = [
  [0, 0, 0, 1, 5128122], [0, 0, 1, 1, 280602], [0, 0, 1, -1, 277693],
  [2, 0, 0, -1, 173237], [2, 0, -1, 1, 55413], [2, 0, -1, -1, 46271],
  [2, 0, 0, 1, 32573], [0, 0, 2, 1, 17198], [2, 0, 1, -1, 9266],
  [0, 0, 2, -1, 8822], [2, -1, 0, -1, 8216], [2, 0, -2, -1, 4324],
  [2, 0, 1, 1, 4200], [2, 1, 0, -1, -3359], [2, -1, -1, 1, 2463],
  [2, -1, 0, 1, 2211], [2, -1, -1, -1, 2065], [0, 1, -1, -1, -1870],
  [4, 0, -1, -1, 1828], [0, 1, 0, 1, -1794], [0, 0, 0, 3, -1749],
  [0, 1, -1, 1, -1565], [1, 0, 0, 1, -1491], [0, 1, 1, 1, -1475],
  [0, 1, 1, -1, -1410], [0, 1, 0, -1, -1344], [1, 0, 0, -1, -1335],
  [0, 0, 3, 1, 1107], [4, 0, 0, -1, 1021], [4, 0, -1, 1, 833],
];

// [D, M, M', F, coefficient] for distance (1e-3 km).
const LUNAR_DISTANCE_TERMS = [
  [0, 0, 1, 0, -20905355], [2, 0, -1, 0, -3699111], [2, 0, 0, 0, -2955968],
  [0, 0, 2, 0, -569925], [0, 1, 0, 0, 48888], [0, 0, 0, 2, -3149],
  [2, 0, -2, 0, 246158], [2, -1, -1, 0, -152138], [2, 0, 1, 0, -170733],
  [2, -1, 0, 0, -204586], [0, 1, -1, 0, -129620], [1, 0, 0, 0, 108743],
  [0, 1, 1, 0, 104755], [2, 0, 0, -2, 10321], [0, 0, 1, -2, 79661],
  [4, 0, -1, 0, -34782], [0, 0, 3, 0, -23210], [4, 0, -2, 0, -21636],
  [2, 1, -1, 0, 24208], [2, 1, 0, 0, 30824], [1, 0, -1, 0, -8379],
  [2, -1, 1, 0, -16675], [2, 0, 2, 0, -12831], [4, 0, 0, 0, -10445],
  [2, 0, -3, 0, -11650], [0, 1, -2, 0, 14403], [2, 0, -1, 2, -7003],
  [2, -1, -2, 0, 10056], [1, 0, 1, 0, 6322], [2, -2, 0, 0, -9884],
];

/**
 * Solar-eclipse axis geometry. Sun at the origin, all positions in the same
 * length unit. Returns null when the Sun-Moon axis misses the Earth; otherwise
 * the sunward intersection point, angular radii, separation and the fraction of
 * the solar disc still visible there. Pure; used by the eclipse pose and tests.
 */
function solarEclipseAxis(earthPos, moonPos, earthRadius, moonRadius, sunRadius) {
  const axisLength = hypot(moonPos[0], moonPos[1], moonPos[2]);
  if (!(axisLength > 0)) return null;
  const ax = moonPos[0] / axisLength;
  const ay = moonPos[1] / axisLength;
  const az = moonPos[2] / axisLength;
  const projected = earthPos[0] * ax + earthPos[1] * ay + earthPos[2] * az;
  const perp2 = earthPos[0] * earthPos[0] + earthPos[1] * earthPos[1] + earthPos[2] * earthPos[2]
    - projected * projected;
  const disc = earthRadius * earthRadius - perp2;
  if (disc < 0) return null;
  const t = projected - sqrt(disc);
  const point = [ax * t, ay * t, az * t];
  const toSun = [-point[0], -point[1], -point[2]];
  const toMoon = [moonPos[0] - point[0], moonPos[1] - point[1], moonPos[2] - point[2]];
  const sunLength = hypot(toSun[0], toSun[1], toSun[2]);
  const moonLength = hypot(toMoon[0], toMoon[1], toMoon[2]);
  const cosine = clamp((toSun[0] * toMoon[0] + toSun[1] * toMoon[1] + toSun[2] * toMoon[2])
    / (sunLength * moonLength), -1, 1);
  const caster = moonRadius / moonLength;
  const sunAng = sunRadius / sunLength;
  const separation = acos(cosine);
  return {
    point,
    caster,
    sunAng,
    separation,
    visibility: sunVisibilityFraction(caster, sunAng, separation),
  };
}

/** Sum of one table of [D, M, M', F, coefficient] rows, `wave` being sin or cos. */
function lunarSeries(terms, wave, D, M, Mp, F, E, E2) {
  let sum = 0;
  for (let i = 0; i < terms.length; i++) {
    const row = terms[i];
    const m = row[1];
    // Meeus ch. 47: terms in M (the Sun's anomaly) shrink with Earth's
    // eccentricity, by E when |M| = 1 and by E^2 when |M| = 2.
    const mFactor = m === 0 ? 1 : m === 1 || m === -1 ? E : E2;
    sum += row[4] * mFactor * wave((row[0] * D + m * M + row[2] * Mp + row[3] * F) * DEG);
  }
  return sum;
}

/** Longitude/latitude/distance of the Moon, geocentric, at J2000+days. */
function lunarGeocentricPosition(days) {
  const T = days / 36525;
  const T2 = T * T;
  const T3 = T2 * T;
  const T4 = T3 * T;
  const Lp = 218.3164477 + 481267.88123421 * T - 0.0015786 * T2 + T3 / 538841 - T4 / 65194000;
  const D = 297.8501921 + 445267.1114034 * T - 0.0018819 * T2 + T3 / 545868 - T4 / 113065000;
  const M = 357.5291092 + 35999.0502909 * T - 0.0001536 * T2 + T3 / 24490000;
  const Mp = 134.9633964 + 477198.8675055 * T + 0.0087414 * T2 + T3 / 69699 - T4 / 14712000;
  const F = 93.2720950 + 483202.0175233 * T - 0.0036539 * T2 - T3 / 3526000 + T4 / 863310000;
  const A1 = 119.75 + 131.849 * T;
  const A2 = 53.09 + 479264.290 * T;
  const A3 = 313.45 + 481266.484 * T;
  const E = 1 - 0.002516 * T - 0.0000074 * T2;
  const E2 = E * E;

  let sumL = lunarSeries(LUNAR_LONGITUDE_TERMS, sin, D, M, Mp, F, E, E2);
  sumL += 3958 * sin(A1 * DEG) + 1962 * sin((Lp - F) * DEG) + 318 * sin(A2 * DEG);

  let sumB = lunarSeries(LUNAR_LATITUDE_TERMS, sin, D, M, Mp, F, E, E2);
  sumB += -2235 * sin(Lp * DEG) + 382 * sin(A3 * DEG) + 175 * sin((A1 - F) * DEG)
    + 175 * sin((A1 + F) * DEG) + 127 * sin((Lp - Mp) * DEG) - 115 * sin((Lp + Mp) * DEG);

  const sumR = lunarSeries(LUNAR_DISTANCE_TERMS, cos, D, M, Mp, F, E, E2);

  const longitude = (Lp + sumL / 1e6) * DEG;
  const latitude = (sumB / 1e6) * DEG;
  const distance = 385000.56 + sumR / 1000;
  const cosLat = cos(latitude);
  return {
    x: distance * cosLat * cos(longitude),
    y: distance * cosLat * sin(longitude),
    z: distance * sin(latitude),
    longitude, latitude, distance,
  };
}
