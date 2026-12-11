// ============================================================================
// camera.js — pose, collision, fly-to animation, and the two projections
// (3D direction and screen space). All state lives in app-state.js.
// ============================================================================

/** Clamp and apply a vertical field of view (degrees). */
function setFov(degrees) {
  fovDegrees = clamp(degrees, 1.0, 65.0);
  tanHalfFov = tan(0.5 * fovDegrees * DEG);
}

/** Place the camera at (x,y,z) and aim it at (targetX,targetY,targetZ). */
function lookAt(x, y, z, targetX, targetY, targetZ) {
  camera.x = x;
  camera.y = y;
  camera.z = z;
  const dx = targetX - x;
  const dy = targetY - y;
  const dz = targetZ - z;
  camera.yaw = atan2(dy, dx);
  camera.pitch = atan2(dz, hypot(dx, dy));
}

/** Derive the forward/right/up basis from yaw and pitch. */
function updateCameraBasis() {
  const cp = cos(camera.pitch);
  const sp = sin(camera.pitch);
  const sy = sin(camera.yaw);
  const cy = cos(camera.yaw);

  camera.forwardX = cp * cy;
  camera.forwardY = cp * sy;
  camera.forwardZ = sp;
  // upside = -1 rolls the view by 180 degrees (see diveIntoRings)
  const flip = camera.upside || 1;
  const rx = sy * flip, ry = -cy * flip, rz = 0;
  const ux = -sp * cy * flip, uy = -sp * sy * flip, uz = cp * flip;
  // An optional roll about the view axis (cinematic tour only: free flight
  // keeps the ecliptic north up so the controls never feel tilted).
  const roll = camera.roll || 0;
  const cr = cos(roll), sr = sin(roll);
  camera.rightX = rx * cr + ux * sr;
  camera.rightY = ry * cr + uy * sr;
  camera.rightZ = rz * cr + uz * sr;
  camera.upX = ux * cr - rx * sr;
  camera.upY = uy * cr - ry * sr;
  camera.upZ = uz * cr - rz * sr;
}

/** Read the world body id from the URL hash; -1 when absent/unknown. */
function hashFocusIndex() {
  const hash = location.hash.slice(1).toLowerCase();
  return hash ? BODY.findIndex((body) => body.id === hash) : -1;
}

/** Apply a #world deep link once the catalogue has been built. */
function applyHashFocus() {
  if (headlessMode) return;
  const index = hashFocusIndex();
  if (index >= 0) focus = index;
}

/** Teleport to a body’s presentation pose and resync the follow bookkeeping. */
function snapPose(index, azimuth = 0.75, elevation = 0.32, distanceMultiplier = 1) {
  camera.upside = 1;
  const position = bodyPose(index, azimuth, elevation, distanceMultiplier);
  const body = BODY[index];
  lookAt(position[0], position[1], position[2], body.pos[0], body.pos[1], body.pos[2]);

  // A snap is a teleport: resync the follow-body bookkeeping so the next
  // frame does not add the world-space scale jump a second time.
  lastFocusIndex = index;
  lastFocusPosition[0] = body.pos[0];
  lastFocusPosition[1] = body.pos[1];
  lastFocusPosition[2] = body.pos[2];
  camera.velocityX = camera.velocityY = camera.velocityZ = 0;
  exposure = exposureTarget = computeExposureTarget();
}

/** Start the eased fly-to animation toward body `index`. */
function startTravel(index, instant) {
  focus = index;
  camera.upside = 1;
  cinematicOrbitTime = 0;
  camera.velocityX = camera.velocityY = camera.velocityZ = 0;
  look.accumulatorX = look.accumulatorY = look.smoothedX = look.smoothedY = 0;

  if (!headlessMode) {
    try { history.replaceState(null, '', '#' + BODY[index].id); } catch { /* file:// can refuse */ }
  }

  updateHud();
  if (instant || reducedMotion) {
    snapPose(index);
    travel = null;
    return;
  }

  const cp = cos(camera.pitch);
  const sp = sin(camera.pitch);
  const sy = sin(camera.yaw);
  const cy = cos(camera.yaw);
  const destination = bodyPose(index, 0.82, 0.30);
  const travelDistance = hypot(destination[0] - camera.x, destination[1] - camera.y, destination[2] - camera.z);
  // A nearby moon should not take as long as a trip from the Sun to Neptune.
  travel = {
    t: 0,
    dur: clamp(0.85 + Math.log10(1 + travelDistance / max(BODY[index].R, 0.1)) * 0.72, 1.05, 4.2),
    sx: camera.x, sy: camera.y, sz: camera.z,
    fx0: cp * cy, fy0: cp * sy, fz0: sp,
  };
}

/** Height of a point above a body's ring plane (Infinity outside the annulus). */
function ringAltitude(body, x, y, z) {
  return heightOverRing(body, bodyPole(body), x, y, z);
}

/** Jump to a spot just above the sunlit face of Saturn's B ring. */
function diveIntoRings() {
  const index = BODY.findIndex((body) => body.id === 'saturn');
  const body = BODY[index];
  const pole = bodyPole(body);
  const sun = sunwardDirection(body);
  const lift = sun[0] * pole[0] + sun[1] * pole[1] + sun[2] * pole[2];
  // radial unit vector toward the Sun side, and the direction of orbital motion
  let radial = [sun[0] - pole[0] * lift, sun[1] - pole[1] * lift, sun[2] - pole[2] * lift];
  const length = hypot(...radial) || 1;
  radial = radial.map((v) => v / length);
  const along = [
    pole[1] * radial[2] - pole[2] * radial[1],
    pole[2] * radial[0] - pole[0] * radial[2],
    pole[0] * radial[1] - pole[1] * radial[0],
  ];
  const side = lift >= 0 ? 1 : -1;
  const at = (r, a, h) => [0, 1, 2].map((i) => body.pos[i]
    + body.R * (radial[i] * r + along[i] * a + pole[i] * side * h));
  focus = index;
  travel = null;
  stopTour();
  cinematicOrbitTime = 0;
  followFocus = true;
  camera.velocityX = camera.velocityY = camera.velocityZ = 0;
  lookAt(...at(1.75, 0, 0.0005), ...at(1.751, 0.006, -0.0002));
  // roll the view so that the rings are the floor, whichever face is sunlit
  camera.upside = pole[2] * side >= 0 ? 1 : -1;
  updateCameraBasis();
}

/** Keep the camera outside every body sphere, optionally killing inward velocity. */
/** Smallest semi-axis: the closest any point of the surface comes to the centre. */
function innerRadius(body) {
  return body.axes ? min(body.axes[0], body.axes[1], body.axes[2]) : body.R;
}

function pushCameraOutOfBodies(clearanceScale, cancelVelocity) {
  for (const body of BODY) {
    const dx = camera.x - body.pos[0];
    const dy = camera.y - body.pos[1];
    const dz = camera.z - body.pos[2];
    const distance = hypot(dx, dy, dz);
    // Atmospheres are part of the collision volume: a 1.035 R sphere let the
    // camera glide inside Earth's blue limb and through Venus' haze.
    const atmosphereClearance = body.atmo ? 1 + body.atmo[0] + 0.02 : 1;
    let surfaceRadius = body.R;
    if (distance < body.R * max(clearanceScale, atmosphereClearance) + 0.02 && body.axes) {
      // Elongated bodies: measure the clearance from the ellipsoid along the
      // radial line, not from the bounding sphere (Hyperion's short axis is
      // 0.68 of its long one, so the sphere kept the camera far off its side).
      const m = body.mat;
      const lx = (m[0] * dx + m[3] * dy + m[6] * dz) / body.axes[0];
      const ly = (m[1] * dx + m[4] * dy + m[7] * dz) / body.axes[1];
      const lz = (m[2] * dx + m[5] * dy + m[8] * dz) / body.axes[2];
      const scaled = hypot(lx, ly, lz);
      if (scaled > 1e-12) surfaceRadius = distance / scaled;
    }
    const minimumDistance = surfaceRadius * max(clearanceScale, atmosphereClearance) + 0.02;
    if (distance >= minimumDistance || distance <= 1e-9) continue;

    const nx = dx / distance;
    const ny = dy / distance;
    const nz = dz / distance;
    camera.x = body.pos[0] + nx * minimumDistance;
    camera.y = body.pos[1] + ny * minimumDistance;
    camera.z = body.pos[2] + nz * minimumDistance;

    if (cancelVelocity) {
      const inwardSpeed = camera.velocityX * nx + camera.velocityY * ny + camera.velocityZ * nz;
      if (inwardSpeed < 0) {
        camera.velocityX -= nx * inwardSpeed;
        camera.velocityY -= ny * inwardSpeed;
        camera.velocityZ -= nz * inwardSpeed;
      }
    }
  }
  // Rings are swarms of separate fragments: the camera flies straight through.

}

/** Advance an active fly-to; returns true while it owns the camera. */
function updateTravelCamera(dt) {
  if (!travel) return false;

  travel.t += dt;
  const progress = min(1, travel.t / travel.dur);
  const eased = progress * progress * progress * (progress * (progress * 6 - 15) + 10); // smootherstep
  const destination = bodyPose(focus, 0.82, 0.30);

  camera.x = travel.sx + (destination[0] - travel.sx) * eased;
  camera.y = travel.sy + (destination[1] - travel.sy) * eased;
  camera.z = travel.sz + (destination[2] - travel.sz) * eased;
  pushCameraOutOfBodies(1.12, false);

  const body = BODY[focus];
  const dx = body.pos[0] - camera.x;
  const dy = body.pos[1] - camera.y;
  const dz = body.pos[2] - camera.z;
  const distance = hypot(dx, dy, dz) || 1;

  // Blend the look direction from the old forward vector to the target.
  const blend = smoothstep(0, 0.38, progress);
  let lx = mix(travel.fx0, dx / distance, blend);
  let ly = mix(travel.fy0, dy / distance, blend);
  let lz = mix(travel.fz0, dz / distance, blend);
  let length = hypot(lx, ly, lz);
  if (length < 1e-4) {
    lx = dx / distance; ly = dy / distance; lz = dz / distance; length = 1;
  }
  lx /= length; ly /= length; lz /= length;

  camera.yaw = atan2(ly, lx);
  camera.pitch = atan2(lz, hypot(lx, ly));
  if (progress >= 1) travel = null;
  return true;
}

/** Slow cinematic orbit used by the menu and the Space command. */
function updateCinematicCamera(dt, body) {
  if (reducedMotion) {
    const position = bodyPose(focus, 0.90, body.ring ? 0.42 : 0.24);
    lookAt(position[0], position[1], position[2], body.pos[0], body.pos[1], body.pos[2]);
    return;
  }

  cinematicOrbitTime = (cinematicOrbitTime || 0.1) + dt * (menuOpen ? 0.04 : 0.14);
  const azimuth = 0.85 + 0.52 * sin(cinematicOrbitTime);
  const elevation = (body.ring ? 0.42 : 0.24) + 0.10 * cos(cinematicOrbitTime * 0.7);
  const position = bodyPose(focus, azimuth, elevation);
  lookAt(position[0], position[1], position[2], body.pos[0], body.pos[1], body.pos[2]);
}

/** Right-drag orbit around the focused body, preserving the orbit radius. */
function orbitCameraBy(dx, dy) {
  const body = BODY[focus];
  const pole = bodyPole(body);
  const [ax, ay, az, bx, by, bz] = eqBasis(pole);
  const ox = camera.x - body.pos[0];
  const oy = camera.y - body.pos[1];
  const oz = camera.z - body.pos[2];
  const distance = max(hypot(ox, oy, oz), innerRadius(body) * 1.08);
  const wx = ox * ax + oy * ay + oz * az;
  const wy = ox * bx + oy * by + oz * bz;
  const wz = ox * pole[0] + oy * pole[1] + oz * pole[2];
  // the dive into the rings may have rolled the view upside down
  const roll = camera.upside || 1;
  let azimuth = atan2(wy, wx) - dx * roll * 0.006;
  let elevation = clamp(asin(clamp(wz / distance, -1, 1)) + dy * roll * 0.006, -1.38, 1.38);
  const ce = cos(elevation);
  const se = sin(elevation);
  const ca = cos(azimuth);
  const sa = sin(azimuth);
  const nx = (ax * ca + bx * sa) * ce + pole[0] * se;
  const ny = (ay * ca + by * sa) * ce + pole[1] * se;
  const nz = (az * ca + bz * sa) * ce + pole[2] * se;
  lookAt(
    body.pos[0] + nx * distance,
    body.pos[1] + ny * distance,
    body.pos[2] + nz * distance,
    body.pos[0], body.pos[1], body.pos[2],
  );
  travel = null;
  cinematicOrbitTime = 0;
  camera.velocityX = camera.velocityY = camera.velocityZ = 0;
}

/** Distance to the nearest surface (clamped at zero) and that body's radius. */
function nearestSurface() {
  let nearest = 1e12;
  let radius = 1;
  for (const body of BODY) {
    const distance = hypot(body.pos[0] - camera.x, body.pos[1] - camera.y, body.pos[2] - camera.z) - body.R;
    if (distance < nearest) { nearest = distance; radius = body.R; }
  }
  // slow down inside a ring system, so its fragments can be looked at
  for (const body of BODY) {
    if (!body.ring || body.ring[2] <= 0.1) continue;
    const height = ringAltitude(body, camera.x, camera.y, camera.z);
    if (height < nearest) { nearest = height; radius = body.R * 0.0002; }
  }
  return { distance: max(nearest, 0), radius };
}

/** Free flight: integrate look smoothing, then thrust with surface-aware speed. */
function updateFreeFlightCamera(dt) {
  // Telescope FOV zooms make the same mouse motion more precise.
  const lookSmoothing = 1 - exp(-dt * 30);
  const fovScale = fovDegrees / 50;
  look.accumulatorX += look.pendingX * 0.0020 * fovScale;
  look.accumulatorY += look.pendingY * 0.0020 * fovScale;
  look.pendingX = 0;
  look.pendingY = 0;

  const appliedX = look.accumulatorX * lookSmoothing;
  const appliedY = look.accumulatorY * lookSmoothing;
  look.accumulatorX -= appliedX;
  look.accumulatorY -= appliedY;
  look.smoothedX += appliedX;
  look.smoothedY += appliedY;

  const yawDelta = look.smoothedX * lookSmoothing;
  const pitchDelta = look.smoothedY * lookSmoothing;
  look.smoothedX -= yawDelta;
  look.smoothedY -= pitchDelta;

  camera.yaw -= yawDelta * (camera.upside || 1);
  camera.pitch = clamp(camera.pitch - pitchDelta * (camera.upside || 1), -1.53, 1.53);

  // Holding a thrust key ramps the speed up by up to 3x over ~2.5 s, so long
  // cruises do not need the boost key while short taps stay precise.
  const thrusting = movement.forward || movement.backward || movement.left
    || movement.right || movement.up || movement.down;
  camera.thrustHold = thrusting ? min((camera.thrustHold || 0) + dt, 4) : 0;
  const holdRamp = 1 + 2 * smoothstep(0.6, 3.0, camera.thrustHold);
  const speedBase = flightSpeed(nearestSurface(), movement.warp, flightSpeedCap(trueScale)) * holdRamp;
  const cp = cos(camera.pitch);
  const sp = sin(camera.pitch);
  const sy = sin(camera.yaw);
  const cy = cos(camera.yaw);

  const forward = movement.forward - movement.backward;
  const strafe = movement.right - movement.left;
  const vertical = (movement.up - movement.down) * (camera.upside || 1);

  const thrustX = (cp * cy * forward + sy * strafe - sp * cy * vertical) * speedBase;
  const thrustY = (cp * sy * forward - cy * strafe - sp * sy * vertical) * speedBase;
  const thrustZ = (sp * forward + cp * vertical) * speedBase;

  const thrustSmoothing = 1 - exp(-dt * 5);
  camera.velocityX += (thrustX - camera.velocityX) * thrustSmoothing;
  camera.velocityY += (thrustY - camera.velocityY) * thrustSmoothing;
  camera.velocityZ += (thrustZ - camera.velocityZ) * thrustSmoothing;

  camera.x += camera.velocityX * dt;
  camera.y += camera.velocityY * dt;
  camera.z += camera.velocityZ * dt;
  pushCameraOutOfBodies(1.035, true);
}

/** Update the camera for this frame. */
function updateCamera(dt) {
  if (updateTourCamera()) return;
  if (updateTravelCamera(dt)) return;
  if (cinematicOrbitTime || (menuOpen && !headlessMode && !experienceBegun)) {
    updateCinematicCamera(dt, BODY[focus]);
    return;
  }
  updateFreeFlightCamera(dt);
}

/** Project a world position to CSS pixels; null when behind the near plane. */
function project(x, y, z) {
  const dx = x - camera.x;
  const dy = y - camera.y;
  const dz = z - camera.z;
  const forwardDistance = dx * camera.forwardX + dy * camera.forwardY + dz * camera.forwardZ;
  if (forwardDistance <= 0.05) return null;

  const cssWidth = canvas.clientWidth;
  const cssHeight = canvas.clientHeight;
  const screenX = (dx * camera.rightX + dy * camera.rightY + dz * camera.rightZ)
    / (forwardDistance * tanHalfFov * (renderWidth / renderHeight));
  const screenY = (dx * camera.upX + dy * camera.upY + dz * camera.upZ)
    / (forwardDistance * tanHalfFov);

  return [
    (screenX * 0.5 + 0.5) * cssWidth,
    (0.5 - screenY * 0.5) * cssHeight,
  ];
}

/** Dolly toward the focused body's centre, not along the current view. */
function zoomTowardFocus(fraction) {
  const body = BODY[focus];
  const dx = body.pos[0] - camera.x;
  const dy = body.pos[1] - camera.y;
  const dz = body.pos[2] - camera.z;
  const inner = innerRadius(body);
  const distance = max(hypot(dx, dy, dz), inner * 1.05);
  const step = clamp(fraction, -0.35, 0.35) * max(distance - inner, inner * 0.15);
  camera.x += dx / distance * step;
  camera.y += dy / distance * step;
  camera.z += dz / distance * step;
  travel = null;
  cinematicOrbitTime = 0;
}
