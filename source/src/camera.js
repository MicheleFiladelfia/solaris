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
/**
 * Camera position for an event view with `limb` (altitude in radii of the
 * focus body): low over its sunlit surface, with the looked-at body `rise`
 * degrees above the horizon, as in Apollo 8's Earthrise. Null otherwise.
 */
const viewPoseOut = new Float64Array(3);
function eventViewPose(index, view) {
  if (!view || !view.limb) return null;
  const body = BODY[index];
  const target = BODY[BODY.findIndex((b) => b.id === view.look)];
  let ex = target.pos[0] - body.pos[0], ey = target.pos[1] - body.pos[1], ez = target.pos[2] - body.pos[2];
  const el = max(hypot(ex, ey, ez), 1e-9); ex /= el; ey /= el; ez /= el;
  // perpendicular mostly toward ecliptic north, so the horizon is nearly
  // level on screen (the camera's up is ecliptic north), tilted 25 deg toward
  // the Sun so the ground is not lit at a bare grazing angle
  let qx = -body.pos[0], qy = -body.pos[1], qz = -body.pos[2];
  const ql = max(hypot(qx, qy, qz), 1e-9);
  let sx = qx / ql * 0.42, sy = qy / ql * 0.42, sz = 0.91;
  const sd = sx * ex + sy * ey + sz * ez;
  sx -= sd * ex; sy -= sd * ey; sz -= sd * ez;
  const sl = max(hypot(sx, sy, sz), 1e-9); sx /= sl; sy /= sl; sz /= sl;
  const r = 1 + view.limb;
  const dip = Math.acos(1 / r);
  const a = PI / 2 + dip - (view.rise ?? 4) * DEG;
  const radius = body.R * r;
  viewPoseOut[0] = body.pos[0] + (cos(a) * ex + sin(a) * sx) * radius;
  viewPoseOut[1] = body.pos[1] + (cos(a) * ey + sin(a) * sy) * radius;
  viewPoseOut[2] = body.pos[2] + (cos(a) * ez + sin(a) * sz) * radius;
  return viewPoseOut;
}

function startTravel(index, instant, view) {
  focus = index;
  if (freeView) {
    freeView = false;
    followFocus = true;
    applyBodyClass();
  }
  eventLook = view ? BODY.findIndex((body) => body.id === view.look) : -1;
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
    const lookIndex = view ? BODY.findIndex((body) => body.id === view.look) : -1;
    if (lookIndex >= 0) {
      const target = BODY[lookIndex];
      const pose = eventViewPose(index, view);
      if (pose) { camera.x = pose[0]; camera.y = pose[1]; camera.z = pose[2]; }
      lookAt(camera.x, camera.y, camera.z, target.pos[0], target.pos[1], target.pos[2]);
      setFov(view.fov);
      exposure = exposureTarget = computeExposureTarget();
    }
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
    // an event can arrive looking at another body through a narrow field
    lookIndex: view ? BODY.findIndex((body) => body.id === view.look) : -1,
    view: view || null,
    fov0: fovDegrees, fov1: view ? view.fov : fovDegrees,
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
  freeView = false;
  applyBodyClass();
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

function pushCameraOutOfBodies(clearanceScale, cancelVelocity, skipIndex = -1) {
  for (let index = 0; index < BODY.length; index++) {
    // the tour's eclipse stands on the ground, under the atmosphere
    if (index === skipIndex) continue;
    const body = BODY[index];
    const dx = camera.x - body.pos[0];
    const dy = camera.y - body.pos[1];
    const dz = camera.z - body.pos[2];
    const distance = hypot(dx, dy, dz);
    // Atmospheres are part of the collision volume: a 1.035 R sphere let the
    // camera glide inside Earth's blue limb and through Venus' haze.
    const atmosphereClearance = body.atmo ? 1 + body.atmo[0] + 0.02 : 1;
    // 0.02 (127 km) above a planet, but a tenth of the size of a small world
    const margin = min(0.02, body.R * 0.1);
    let surfaceRadius = body.R;
    if (distance < body.R * max(clearanceScale, atmosphereClearance) + margin && body.axes) {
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
    const minimumDistance = surfaceRadius * max(clearanceScale, atmosphereClearance) + margin;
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
  const destination = eventViewPose(focus, travel.view) || bodyPose(focus, 0.82, 0.30);

  camera.x = travel.sx + (destination[0] - travel.sx) * eased;
  camera.y = travel.sy + (destination[1] - travel.sy) * eased;
  camera.z = travel.sz + (destination[2] - travel.sz) * eased;
  pushCameraOutOfBodies(1.12, false);

  const body = BODY[travel.lookIndex >= 0 ? travel.lookIndex : focus];
  if (travel.fov1 !== travel.fov0) setFov(travel.fov0 * Math.pow(travel.fov1 / travel.fov0, smoothstep(0.4, 1, progress)));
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
  if (camera.roll) {
    camera.roll *= exp(-dt * 6);
    if (abs(camera.roll) < 1e-4) camera.roll = 0;
  }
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

/** Right-drag orbit around the focused (or approached in Free View) world. */
function orbitCameraBy(dx, dy) {
  let targetIdx = focus;
  if (freeView) {
    const s = proximityBodyState();
    if (s.nearIdx < 0 || s.nearAng <= 0.015) {
      rotateCameraFree(-dx * 0.004, -dy * 0.004, 0);
      travel = null;
      cinematicOrbitTime = 0;
      camera.velocityX = camera.velocityY = camera.velocityZ = 0;
      return;
    }
    targetIdx = s.nearIdx;
  }
  const body = BODY[targetIdx];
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

/** Set yaw/pitch/roll from a forward and an up vector (any orientation). */
function setCameraFromBasis(f, u) {
  camera.yaw = atan2(f[1], f[0]);
  camera.pitch = Math.asin(clamp(f[2], -0.9999999, 0.9999999));
  const cp = cos(camera.pitch), sp = sin(camera.pitch), cy = cos(camera.yaw), sy = sin(camera.yaw);
  camera.roll = atan2(-(u[0] * sy - u[1] * cy), u[0] * -sp * cy + u[1] * -sp * sy + u[2] * cp);
  camera.upside = 1;
  updateCameraBasis();
}

/** Rotate the camera about its own up (yaw), right (pitch) and forward (roll) axes. */
function rotateCameraFree(yaw, pitch, roll) {
  updateCameraBasis();
  let f = [camera.forwardX, camera.forwardY, camera.forwardZ];
  let u = [camera.upX, camera.upY, camera.upZ];
  const r = [camera.rightX, camera.rightY, camera.rightZ];
  const turn = (v, axis, angle) => {
    const c = cos(angle), s = sin(angle), k = (axis[0] * v[0] + axis[1] * v[1] + axis[2] * v[2]) * (1 - c);
    return [
      v[0] * c + (axis[1] * v[2] - axis[2] * v[1]) * s + axis[0] * k,
      v[1] * c + (axis[2] * v[0] - axis[0] * v[2]) * s + axis[1] * k,
      v[2] * c + (axis[0] * v[1] - axis[1] * v[0]) * s + axis[2] * k,
    ];
  };
  f = turn(f, u, yaw);
  f = turn(f, r, pitch); u = turn(u, r, pitch);
  u = turn(u, f, roll);
  // keep the basis orthonormal
  const fl = hypot(f[0], f[1], f[2]);
  f = [f[0] / fl, f[1] / fl, f[2] / fl];
  const d = u[0] * f[0] + u[1] * f[1] + u[2] * f[2];
  u = [u[0] - f[0] * d, u[1] - f[1] * d, u[2] - f[2] * d];
  const ul = hypot(u[0], u[1], u[2]);
  setCameraFromBasis(f, [u[0] / ul, u[1] / ul, u[2] / ul]);
}

/** G: toggle six-degree-of-freedom free view (no world as reference). */
function toggleFreeView(on = !freeView) {
  freeView = on;
  followFocus = !on;
  cinematicOrbitTime = 0;
  if (on) travel = null;
  showToast(on ? T(touchDevice ? 'freeOnTouch' : 'freeOn') : T('freeOff'), 3200);
  applyBodyClass();
  updateHud();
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

  if (freeView) {
    // Six degrees of freedom: the mouse turns about the camera's own axes and
    // Q/E roll it, so there is no "up" and no world to stay level with.
    const roll = (movement.down - movement.up) * 1.6 * dt;
    rotateCameraFree(-yawDelta, -pitchDelta, roll);
  } else {
    camera.yaw -= yawDelta * (camera.upside || 1);
    camera.pitch = clamp(camera.pitch - pitchDelta * (camera.upside || 1), -1.53, 1.53);
    // leaving free view: level the horizon again, gently
    if (camera.roll && !tour) {
      camera.roll *= exp(-dt * 3);
      if (abs(camera.roll) < 1e-4) camera.roll = 0;
    }
  }

  // Holding a thrust key ramps the speed up by up to 3x over ~2.5 s, so long
  // cruises do not need the boost key while short taps stay precise.
  const thrusting = movement.forward || movement.backward || movement.left
    || movement.right || movement.rise || movement.sink || (!freeView && (movement.up || movement.down));
  camera.thrustHold = thrusting ? min((camera.thrustHold || 0) + dt, 4) : 0;
  const holdRamp = 1 + 2 * smoothstep(0.6, 3.0, camera.thrustHold);
  const speedBase = min(
    flightSpeed(nearestSurface(), movement.warp, flightSpeedCap(trueScale)) * holdRamp,
    flightSpeedLimit(trueScale, hypot(camera.x, camera.y, camera.z)),
  );
  updateCameraBasis();

  const forward = movement.forward - movement.backward;
  const strafe = movement.right - movement.left;
  // in free view Q/E roll; Space/Shift still move along the camera's up
  const vertical = freeView ? movement.rise - movement.sink
    : clamp(movement.rise + movement.up - movement.sink - movement.down, -1, 1);

  const thrustX = (camera.forwardX * forward + camera.rightX * strafe + camera.upX * vertical) * speedBase;
  const thrustY = (camera.forwardY * forward + camera.rightY * strafe + camera.upY * vertical) * speedBase;
  const thrustZ = (camera.forwardZ * forward + camera.rightZ * strafe + camera.upZ * vertical) * speedBase;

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
  if (updateTourCamera(dt)) return;
  if (updateTravelCamera(dt)) return;
  if (cinematicOrbitTime || (menuOpen && !headlessMode && !experienceBegun)) {
    updateCinematicCamera(dt, BODY[focus]);
    return;
  }
  updateFreeFlightCamera(dt);
}

/** Project a world position to CSS pixels; null when behind the near plane. */
function project(x, y, z) {
  const out = [0, 0];
  return projectTo(out, x, y, z) ? out : null;
}

/** Allocation-free projection into `out` (CSS pixels); false when behind the camera. */
function projectTo(out, x, y, z) {
  const dx = x - camera.x;
  const dy = y - camera.y;
  const dz = z - camera.z;
  const forwardDistance = dx * camera.forwardX + dy * camera.forwardY + dz * camera.forwardZ;
  if (forwardDistance <= NEAR) return false;

  const cssWidth = viewCssWidth || canvas.clientWidth;
  const cssHeight = viewCssHeight || canvas.clientHeight;
  const screenX = (dx * camera.rightX + dy * camera.rightY + dz * camera.rightZ)
    / (forwardDistance * tanHalfFov * (renderWidth / renderHeight));
  const screenY = (dx * camera.upX + dy * camera.upY + dz * camera.upZ)
    / (forwardDistance * tanHalfFov);
  out[0] = (screenX * 0.5 + 0.5) * cssWidth;
  out[1] = (0.5 - screenY * 0.5) * cssHeight;
  return true;
}

/** Dolly toward the focused body's centre, or forward along view in Free View. */
function zoomTowardFocus(fraction) {
  if (freeView) {
    updateCameraBasis();
    const step = clamp(fraction, -0.35, 0.35) * max(nearestSurface().distance, 0.05);
    camera.x += camera.forwardX * step;
    camera.y += camera.forwardY * step;
    camera.z += camera.forwardZ * step;
    pushCameraOutOfBodies(1.035, false);
    travel = null;
    cinematicOrbitTime = 0;
    return;
  }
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
  pushCameraOutOfBodies(1.035, false);
  travel = null;
  cinematicOrbitTime = 0;
}
