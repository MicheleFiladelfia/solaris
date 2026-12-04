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
  // Local zenith = observer direction; Sun altitude is the angle above it.
  const observerLength = hypot(observer[0], observer[1], observer[2]) || 1;
  const sinAlt = (sunTopo[0] * observer[0] + sunTopo[1] * observer[1] + sunTopo[2] * observer[2])
    / (observerLength * sunDistance);
  const altitude = asin(clamp(sinAlt, -1, 1)) / DEG;
  return {
    separation: separation / DEG,
    sunAngular: sunAngular / DEG,
    moonAngular: moonAngular / DEG,
    magnitude,
    moonDistanceKm: moonDistance,
    obscuration,
    visibility,
    total: separation <= moonAngular - sunAngular,
    annular: sunAngular > moonAngular && separation <= sunAngular - moonAngular,
    altitude,
  };
}

/** Central point on Earth at a given day, or null if the axis misses. */
function eclipseCentralPoint(day) {
  const axis = shadowAxisClosest(day);
  if (axis.distance >= 6378.137) return null;
  const offset = sqrt(max(6378.137 * 6378.137 - axis.distance * axis.distance, 0));
  const point = [
    axis.px - axis.kx * offset,
    axis.py - axis.ky * offset,
    axis.pz - axis.kz * offset,
  ];
  return equatorialToGeographic(point, day);
}

/** Great-circle bearing from point 1 to point 2, radians. */
function greatCircleBearing(lat1, lon1, lat2, lon2) {
  const p1 = lat1 * DEG, p2 = lat2 * DEG;
  const dl = (lon2 - lon1) * DEG;
  return atan2(sin(dl) * cos(p2), cos(p1) * sin(p2) - sin(p1) * cos(p2) * cos(dl));
}

/** Destination point from a start, bearing (radians) and distance (km). */
function greatCircleDestination(latitude, longitude, bearing, distance) {
  const delta = distance / 6371;
  const p1 = latitude * DEG, l1 = longitude * DEG;
  const sinP2 = sin(p1) * cos(delta) + cos(p1) * sin(delta) * cos(bearing);
  const p2 = asin(clamp(sinP2, -1, 1));
  const l2 = l1 + atan2(sin(bearing) * sin(delta) * cos(p1), cos(delta) - sin(p1) * sinP2);
  return { latitude: p2 / DEG, longitude: ((l2 / DEG + 540) % 360) - 180 };
}

/**
 * Umbra/antumbra path width on the ground. The cone diameter is projected onto
 * the curved surface by 1/sin(altitude).
 */
function eclipsePathWidth(local) {
  const moonDistance = MOON_RADIUS_KM / tan(max(local.moonAngular * DEG, 1e-6));
  const angularDiff = Math.abs(local.moonAngular - local.sunAngular) * DEG;
  const altitude = max(sin(local.altitude * DEG), sin(25 * DEG));
  return 2 * moonDistance * angularDiff / altitude;
}

/** Path width and northern/southern limit coordinates at one central point. */
function eclipsePathLimits(day) {
  const central = eclipseCentralPoint(day);
  if (!central) return null;
  const local = eclipseLocal(day, central.latitude, central.longitude, { noHorizon: true });
  if (local.altitude <= 0) return null;
  const width = eclipsePathWidth(local);
  const before = eclipseCentralPoint(day - 2 / 1440);
  const after = eclipseCentralPoint(day + 2 / 1440);
  let bearing = 0;
  if (before && after) {
    bearing = greatCircleBearing(before.latitude, before.longitude, after.latitude, after.longitude);
  } else if (after) {
    bearing = greatCircleBearing(central.latitude, central.longitude, after.latitude, after.longitude);
  } else if (before) {
    bearing = greatCircleBearing(before.latitude, before.longitude, central.latitude, central.longitude);
  }
  let north = greatCircleDestination(central.latitude, central.longitude, bearing + PI / 2, width / 2);
  let south = greatCircleDestination(central.latitude, central.longitude, bearing - PI / 2, width / 2);
  if (north.latitude < south.latitude) {
    const swap = north; north = south; south = swap;
  }
  return {
    ...central,
    width,
    bearing,
    north,
    south,
    magnitude: local.magnitude,
    altitude: local.altitude,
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

/** Greatest central-line duration in a time interval. */
function findGreatestDuration(startDay, endDay, stepMinutes = 2) {
  let best = null;
  const step = stepMinutes / 1440;
  for (let day = startDay; day <= endDay; day += step) {
    const central = eclipseCentralPoint(day);
    if (!central) continue;
    const contacts = eclipseContacts(day, central.latitude, central.longitude, 0.025);
    if (!best || contacts.duration > best.duration) {
      best = {
        day,
        latitude: central.latitude,
        longitude: central.longitude,
        duration: contacts.duration,
      };
    }
  }
  if (!best) return null;
  // Refine around the coarse maximum at 20-second resolution.
  const lo = best.day - step;
  const hi = best.day + step;
  let refined = best;
  for (let day = lo; day <= hi; day += 20 / 86400) {
    const central = eclipseCentralPoint(day);
    if (!central) continue;
    const contacts = eclipseContacts(day, central.latitude, central.longitude, 0.025);
    if (contacts.duration > refined.duration) {
      refined = { day, latitude: central.latitude, longitude: central.longitude, duration: contacts.duration };
    }
  }
  return refined;
}

/**
 * Complete path table: central line, northern/southern limits, width and
 * (optionally) central duration. Times are UT ISO strings.
 */
function eclipsePathTable(guessDay, stepMinutes = 2, includeDuration = false) {
  const scanStep = 1 / 1440;
  let start = null;
  let end = null;
  for (let day = guessDay - 0.35; day <= guessDay + 0.35; day += scanStep) {
    if (!eclipseCentralPoint(day)) continue;
    if (start === null) start = day;
    end = day;
  }
  if (start === null) return null;
  const step = stepMinutes / 1440;
  const rows = [];
  for (let day = start; day <= end; day += step) {
    const limits = eclipsePathLimits(day);
    if (!limits) continue;
    const contacts = includeDuration
      ? eclipseContacts(day, limits.latitude, limits.longitude, 0.025)
      : null;
    rows.push({
      day,
      utc: new Date(EPOCH + day * 864e5).toISOString(),
      latitude: limits.latitude,
      longitude: limits.longitude,
      north: limits.north,
      south: limits.south,
      width: limits.width,
      magnitude: limits.magnitude,
      altitude: limits.altitude,
      duration: contacts ? contacts.duration : null,
    });
  }
  return {
    start,
    end,
    rows,
    greatestDuration: findGreatestDuration(start, end, 2),
  };
}
