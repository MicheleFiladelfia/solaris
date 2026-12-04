// ============================================================================
// eclipse.js — Besselian-equivalent solar-eclipse predictor.
//
// The Sun-Moon shadow axis is built directly from the geocentric ephemerides;
// local circumstances use the observer's topocentric Sun/Moon vectors on the
// WGS84 ellipsoid. Greatest eclipse is found by minimising the distance from
// Earth's centre to the shadow axis, and contacts are refined by bisection.
// No external data or textures are used.
// ============================================================================

const WGS84_A = 6378.137;
const WGS84_F = 1 / 298.257223563;
const WGS84_E2 = WGS84_F * (2 - WGS84_F);
const SUN_RADIUS_KM = 696340;
const MOON_RADIUS_KM = 1737.4;

/** Rotate an ecliptic vector into the equatorial frame. */
function eclipticToEquatorial(v, out) {
  const ce = cos(EPS), se = sin(EPS);
  out[0] = v[0];
  out[1] = v[1] * ce - v[2] * se;
  out[2] = v[1] * se + v[2] * ce;
  return out;
}

/** Geocentric observer position (km) on the WGS84 ellipsoid. */
function observerGeocentric(latitude, longitude, days, out = new Float64Array(3)) {
  const lat = clamp(latitude, -89.999, 89.999) * DEG;
  const theta = (earthRotationAngle(days) - PI + longitude * DEG) % TAU;
  const sinLat = sin(lat), cosLat = cos(lat);
  const n = WGS84_A / sqrt(1 - WGS84_E2 * sinLat * sinLat);
  out[0] = n * cosLat * cos(theta);
  out[1] = n * cosLat * sin(theta);
  out[2] = n * (1 - WGS84_E2) * sinLat;
  return out;
}

/** Geocentric Sun and Moon in equatorial km at a simulation day. */
function eclipseBodies(days) {
  const earth = vsop87Position('earth', days);
  const auKm = AU_IN_EARTH_RADII * 6371; // one AU in km
  const sunEcl = [-earth.x * auKm, -earth.y * auKm, -earth.z * auKm];
  const lunar = lunarGeocentricPosition(days);
  const moonEcl = [lunar.x, lunar.y, lunar.z];
  const sun = eclipticToEquatorial(sunEcl, new Float64Array(3));
  const moon = eclipticToEquatorial(moonEcl, new Float64Array(3));
  return { sun, moon };
}

/** Point on the shadow axis nearest Earth's centre, in equatorial km. */
function shadowAxisClosest(days) {
  const { sun, moon } = eclipseBodies(days);
  const dx = moon[0] - sun[0];
  const dy = moon[1] - sun[1];
  const dz = moon[2] - sun[2];
  const length = hypot(dx, dy, dz) || 1;
  const kx = dx / length, ky = dy / length, kz = dz / length;
  const along = moon[0] * kx + moon[1] * ky + moon[2] * kz;
  const px = moon[0] - kx * along;
  const py = moon[1] - ky * along;
  const pz = moon[2] - kz * along;
  return { px, py, pz, kx, ky, kz, distance: hypot(px, py, pz), moonDistance: length };
}

/** Convert a geocentric equatorial point to geographic coordinates. */
function equatorialToGeographic(point, days) {
  const radius = hypot(point[0], point[1], point[2]) || 1;
  const latitude = asin(clamp(point[2] / radius, -1, 1)) / DEG;
  let longitude = atan2(point[1], point[0]) - (earthRotationAngle(days) - PI);
  longitude = (((longitude / DEG + 180) % 360) + 360) % 360 - 180;
  return { latitude, longitude, radius };
}

/**
 * Local topocentric eclipse circumstances. Returns null if the Sun is below
 * the horizon. `magnitude` follows the standard definition: 1 means the lunar
 * and solar discs touch internally; >1 is total.
 */
function eclipseLocal(days, latitude, longitude, options = {}) {
  const observer = observerGeocentric(latitude, longitude, days);
  const { sun, moon } = eclipseBodies(days);
  const sunTopo = [sun[0] - observer[0], sun[1] - observer[1], sun[2] - observer[2]];
  const moonTopo = [moon[0] - observer[0], moon[1] - observer[1], moon[2] - observer[2]];
  const sunDistance = hypot(sunTopo[0], sunTopo[1], sunTopo[2]) || 1;
  const moonDistance = hypot(moonTopo[0], moonTopo[1], moonTopo[2]) || 1;
  const cosSep = clamp((sunTopo[0] * moonTopo[0] + sunTopo[1] * moonTopo[1] + sunTopo[2] * moonTopo[2])
    / (sunDistance * moonDistance), -1, 1);
  const separation = acos(cosSep);
  const sunAngular = atan(SUN_RADIUS_KM / sunDistance);
  const moonAngular = atan(MOON_RADIUS_KM / moonDistance);
  const magnitude = (sunAngular + moonAngular - separation) / (2 * sunAngular);
  const visibility = sunVisibilityFraction(moonAngular, sunAngular, separation);
  const obscuration = 1 - visibility;
  const altitude = options.noHorizon ? 1 : (() => {
    // Local zenith = observer direction; Sun altitude is the angle above it.
    const up = [observer[0] / (hypot(observer[0], observer[1], observer[2]) || 1),
      observer[1] / (hypot(observer[0], observer[1], observer[2]) || 1),
      observer[2] / (hypot(observer[0], observer[1], observer[2]) || 1)];
    const sinAlt = (sunTopo[0] * up[0] + sunTopo[1] * up[1] + sunTopo[2] * up[2]) / sunDistance;
    return asin(clamp(sinAlt, -1, 1)) / DEG;
  })();
  return {
    separation: separation / DEG,
    sunAngular: sunAngular / DEG,
    moonAngular: moonAngular / DEG,
    magnitude,
    obscuration,
    visibility,
    total: separation <= moonAngular - sunAngular,
    annular: sunAngular > moonAngular && separation <= sunAngular - moonAngular,
    altitude,
  };
}

/** Minimum shadow-axis distance around a guess day; returns time/location. */
function findGreatestEclipse(guessDay, windowDays = 0.2, stepDays = 1 / 1440) {
  let bestDay = guessDay;
  let bestDistance = Infinity;
  for (let day = guessDay - windowDays; day <= guessDay + windowDays; day += stepDays) {
    const axis = shadowAxisClosest(day);
    if (axis.distance < bestDistance) {
      bestDistance = axis.distance;
      bestDay = day;
    }
  }
  // Golden-section refinement around the coarse minimum.
  let lo = bestDay - stepDays;
  let hi = bestDay + stepDays;
  const phi = (sqrt(5) - 1) / 2;
  for (let i = 0; i < 32; i++) {
    const a = hi - phi * (hi - lo);
    const b = lo + phi * (hi - lo);
    if (shadowAxisClosest(a).distance < shadowAxisClosest(b).distance) hi = b;
    else lo = a;
  }
  const day = (lo + hi) / 2;
  const axis = shadowAxisClosest(day);
  const radius = 6378.137;
  const offset = sqrt(max(radius * radius - axis.distance * axis.distance, 0));
  const near = [
    axis.px - axis.kx * offset,
    axis.py - axis.ky * offset,
    axis.pz - axis.kz * offset,
  ];
  const location = equatorialToGeographic(near, day);
  return {
    day,
    distance: axis.distance,
    latitude: location.latitude,
    longitude: location.longitude,
    point: near,
    axis,
  };
}

/** Refine a contact time between two days where `f` changes sign. */
function refineContact(f, a, b) {
  let lo = a, hi = b;
  const fa = f(lo);
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    const fm = f(mid);
    if ((fa < 0) !== (fm < 0)) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
}

/**
 * Local contact times for a total/annular eclipse. Returns first/second/third/
 * fourth contact days and the central duration in seconds.
 */
function eclipseContacts(days, latitude, longitude, windowDays = 0.12) {
  const sunPlus = (d) => {
    const local = eclipseLocal(d, latitude, longitude, { noHorizon: true });
    return local.separation - (local.sunAngular + local.moonAngular);
  };
  const inner = (d) => {
    const local = eclipseLocal(d, latitude, longitude, { noHorizon: true });
    return local.separation - Math.abs(local.moonAngular - local.sunAngular);
  };
  const step = 1 / 1440;
  let first = null, second = null, third = null, fourth = null;
  let prevPlus = sunPlus(days - windowDays);
  let prevInner = inner(days - windowDays);
  for (let d = days - windowDays + step; d <= days + windowDays; d += step) {
    const plus = sunPlus(d);
    if (prevPlus >= 0 && plus < 0 && first === null) first = refineContact(sunPlus, d - step, d);
    if (prevPlus < 0 && plus >= 0 && fourth === null) fourth = refineContact(sunPlus, d - step, d);
    const inn = inner(d);
    if (prevInner >= 0 && inn < 0 && second === null) second = refineContact(inner, d - step, d);
    if (prevInner < 0 && inn >= 0 && third === null) third = refineContact(inner, d - step, d);
    prevPlus = plus;
    prevInner = inn;
  }
  const duration = second !== null && third !== null ? (third - second) * 86400 : 0;
  return { first, second, third, fourth, duration };
}
