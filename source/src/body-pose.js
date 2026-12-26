// ============================================================================
// body-pose.js — presentation framing.
// Given a body, produce a lit three-quarter camera position at a distance
// appropriate for its kind. This is UI/presentation, not physics.
// ============================================================================

const POSE = new Float64Array(3);

/** Unit direction from a body toward the Sun (with a stable fallback at the origin). */
function sunwardDirection(body) {
  let x = -body.pos[0];
  let y = -body.pos[1];
  let z = -body.pos[2];
  let length = hypot(x, y, z);
  if (length < 1e-6) {
    x = 0.15; y = 0.30; z = 1;
    length = hypot(x, y, z);
  }
  return [x / length, y / length, z / length];
}

/**
 * Radius of the solid body, for collisions, the near plane, zoom and
 * altitudes. Spacecraft are drawn as markers and keep `R` (0.012, ~76 km)
 * only to size labels and picking; physically they are ~100 m across. Using
 * `R` pushed the camera 84 km off the ISS, so the pose meant to frame it at
 * 2 km against Earth showed an empty starfield.
 */
const PROBE_PHYSICAL_RADIUS = 0.1 * KM_TO_EARTH_RADII;
const physicalRadius = (body) => (body.probe ? PROBE_PHYSICAL_RADIUS : body.R);

/** Radius of a sphere wholly inside the body; bodyShape() digs at most 1.44 times its amplitude. */
const solidRadius = (body) => (body.axes ? min(body.axes[0], body.axes[1], body.axes[2]) : min(body.R, body.pol)) * (1 - 1.44 * (body.shape || 0)) * 0.998;

/** Third column of the row-major body rotation = the body's IAU pole. */
const bodyPole = (body) => [body.mat[2], body.mat[5], body.mat[8]];
/** bodyPole() into `out`, for the frame loop. */
function bodyPoleTo(out, body) {
  out[0] = body.mat[2]; out[1] = body.mat[5]; out[2] = body.mat[8];
  return out;
}

/**
 * Orthonormal basis used to place the camera: `sunwardInPlane` is the Sun
 * direction projected onto the equator, `sideways` is perpendicular to it.
 */
function equatorialPoseBasis(sunward, pole) {
  const dot = sunward[0] * pole[0] + sunward[1] * pole[1] + sunward[2] * pole[2];
  let ex = sunward[0] - pole[0] * dot;
  let ey = sunward[1] - pole[1] * dot;
  let ez = sunward[2] - pole[2] * dot;
  let length = hypot(ex, ey, ez);
  if (length < 1e-5) { ex = 1; ey = 0; ez = 0; length = 1; }
  ex /= length; ey /= length; ez /= length;

  const sideways = [
    pole[1] * ez - pole[2] * ey,
    pole[2] * ex - pole[0] * ez,
    pole[0] * ey - pole[1] * ex,
  ];
  return { sunwardInPlane: [ex, ey, ez], sideways };
}

function viewDistanceFor(body, distanceMultiplier) {
  // Spacecraft are 10^5 times smaller than a planet: frame them at their own
  // scale. The old Earth-radii fallback (1.8/4.0) put the camera 25 000 km
  // from a 100 m probe, so every probe shot was an empty starfield with a
  // label. LEO probes are framed at ~2 km with Earth filling the background;
  // L2 and deep-space probes at ~8 km.
  if (body.probe) return (body.probe.mode === 'kepler-earth' ? 0.00032 : 0.0013) * distanceMultiplier;
  return body.R * (VIEW_DISTANCE_IN_RADII[body.kind] || 6) * distanceMultiplier;
}

/**
 * A lit three-quarter view of a body, sized for its kind.
 * Returns a shared [x, y, z] array (valid until the next call).
 */
function bodyPose(index, azimuth, elevation, distanceMultiplier = 1, side = 0) {
  const body = BODY[index];
  const sunward = sunwardDirection(body);
  const pole = bodyPole(body);
  const { sunwardInPlane, sideways } = equatorialPoseBasis(sunward, pole);

  // Never look exactly edge-on at a ring system: the rings would vanish.
  // Also default thick-ringed worlds to their sunlit ring face unless a
  // specific hemisphere (`side` = +1 / -1) is requested.
  const hasThickRings = body.ring && body.ring[2] > 0.1;
  const elevationFloor = side ? 0.12 : hasThickRings ? 0.46 : 0.14;
  let poseElevation = max(elevation, elevationFloor);
  if (hasThickRings) {
    const sunDot = sunward[0] * pole[0] + sunward[1] * pole[1] + sunward[2] * pole[2];
    const ringSide = side || (sunDot < -0.005 ? -1 : 1);
    poseElevation = max(abs(elevation), elevationFloor) * ringSide;
  }

  const ce = cos(azimuth), se = sin(azimuth);
  const cl = cos(poseElevation), sl = sin(poseElevation);
  const dx = (sunwardInPlane[0] * ce + sideways[0] * se) * cl + pole[0] * sl;
  const dy = (sunwardInPlane[1] * ce + sideways[1] * se) * cl + pole[1] * sl;
  const dz = (sunwardInPlane[2] * ce + sideways[2] * se) * cl + pole[2] * sl;
  const directionLength = hypot(dx, dy, dz) || 1;
  const distance = viewDistanceFor(body, distanceMultiplier);

  POSE[0] = body.pos[0] + dx / directionLength * distance;
  POSE[1] = body.pos[1] + dy / directionLength * distance;
  POSE[2] = body.pos[2] + dz / directionLength * distance;
  return POSE;
}
