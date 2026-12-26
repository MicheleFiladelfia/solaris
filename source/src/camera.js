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

/**
 * Before a teleport, show the world as seen from next to the destination.
 * Positions are light-time corrected for the current camera, which may be
 * light-hours away: a low-orbit spacecraft is then most of an orbit away from
 * where a nearby observer sees it, and as soon as the next frame re-times the
 * world for the new camera the pose lands on the wrong side of Earth (an
 * empty starfield instead of the planet behind the ISS). Geometric positions
 * are what an observer beside the destination sees.
 */
function settleWorldForTeleport() {
  if (lightTimeOn) updateWorld(clock.simDays);
}

/** Teleport to a body’s presentation pose and resync the follow bookkeeping. */
function snapPose(index, azimuth = 0.75, elevation = 0.32, distanceMultiplier = 1, side = 0) {
  settleWorldForTeleport();
  camera.upside = 1;
  const position = bodyPose(index, azimuth, elevation, distanceMultiplier, side);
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

/** Start the eased fly-to animation toward body `index`. */
function startTravel(index, instant, view) {
  stopTour();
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
  createTravel(index, view);
}

const TRAVEL_TURN = 0.55; // fraction of a fly-to spent turning toward the destination

/** The animated fly-to toward `index` (focus already set). */
function createTravel(index, view) {
  updateCameraBasis();
  const body = BODY[index];
  const destination = eventViewPose(index, view) || bodyPose(index, 0.82, 0.30);
  const travelDistance = hypot(destination[0] - camera.x, destination[1] - camera.y, destination[2] - camera.z);
  // The world being left: the previous focus, or in free view the nearest one.
  const from = travelOrigin(index);
  // A nearby moon should not take as long as a trip from the Sun to Neptune;
  // the approach is exponential, so the time grows with the log of the ratio.
  // ...and a world behind the camera needs time to turn to: the slerp covers
  // the first TRAVEL_TURN of the trip and its peak rate stays near 120 °/s.
  const lookAt = view ? BODY.find((item) => item.id === view.look) || body : body;
  const toTarget = normalize3([lookAt.pos[0] - camera.x, lookAt.pos[1] - camera.y, lookAt.pos[2] - camera.z]);
  const turnDeg = Math.acos(clamp(toTarget[0] * camera.forwardX + toTarget[1] * camera.forwardY + toTarget[2] * camera.forwardZ, -1, 1)) / DEG;
  travel = {
    t: 0,
    dur: clamp(max(1.0 + Math.log10(1 + travelDistance / max(body.R, 0.1)) * 0.62, 1.5 * turnDeg / (TRAVEL_TURN * 120)), 1.2, 4.6),
    sx: camera.x, sy: camera.y, sz: camera.z,
    // start point and departure control point relative to the destination,
    // which the camera co-moves with (followFocusedBody)
    rel: [camera.x - body.pos[0], camera.y - body.pos[1], camera.z - body.pos[2]],
    from,
    q0: quatFromBasis([camera.rightX, camera.rightY, camera.rightZ], [camera.upX, camera.upY, camera.upZ],
      [-camera.forwardX, -camera.forwardY, -camera.forwardZ]),
    // an event can arrive looking at another body through a narrow field
    lookIndex: view ? BODY.findIndex((item) => item.id === view.look) : -1,
    view: view || null,
    fov0: fovDegrees, fov1: view ? view.fov : fovDegrees,
    lift: 0,
  };
  travelLift(index);
  camera.roll = 0;
}

/** The world a fly-to leaves: the old focus if the camera is near it, else the nearest. */
function travelOrigin(destinationIndex) {
  let best = -1;
  let bestScore = Infinity;
  for (let i = 0; i < BODY.length; i++) {
    if (i === destinationIndex) continue;
    const body = BODY[i];
    const d = hypot(camera.x - body.pos[0], camera.y - body.pos[1], camera.z - body.pos[2]);
    const score = d / max(body.R, 1e-3);
    if (score < bestScore) { bestScore = score; best = i; }
  }
  // only a world the camera is visibly close to shapes the departure
  return bestScore < 400 ? best : -1;
}

/**
 * Fly-to path: a cubic arc that leaves the old world straight out along the
 * camera's offset and comes down the destination's offset from outside, lifts
 * out of the ecliptic and bows around the Sun and the destination. The arc
 * parameter is eased in logit space, so departure and arrival are
 * exponential: the distance to the world shrinks by the same factor every
 * moment instead of crawling for most of the trip and then lurching in.
 */
const travelPathOut = new Float64Array(3);
function travelPath(destination, progress) {
  const body = BODY[focus];
  const pa = [body.pos[0] + travel.rel[0], body.pos[1] + travel.rel[1], body.pos[2] + travel.rel[2]];
  const pb = destination;
  const chord = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
  const distance = hypot(chord[0], chord[1], chord[2]);
  if (distance < 1e-9) { travelPathOut.set(pb); return travelPathOut; }
  const cd = [chord[0] / distance, chord[1] / distance, chord[2] / distance];
  const reach = 0.32 * distance;
  // leave: away from the old world, leaning toward the destination
  let outA = cd;
  let dA = distance;
  if (travel.from >= 0) {
    const a = BODY[travel.from];
    const off = [pa[0] - a.pos[0], pa[1] - a.pos[1], pa[2] - a.pos[2]];
    dA = max(hypot(off[0], off[1], off[2]), 1e-9);
    outA = normalize3([off[0] / dA + cd[0] * 1.2, off[1] / dA + cd[1] * 1.2, off[2] / dA + cd[2] * 1.2]);
  }
  // arrive: down the destination's offset, from outside
  const offB = [pb[0] - body.pos[0], pb[1] - body.pos[1], pb[2] - body.pos[2]];
  const dB = max(hypot(offB[0], offB[1], offB[2]), 1e-9);
  // (mostly along the offset, so the last stretch is a straight descent and
  // the world does not swing across the view on arrival)
  const outB = normalize3([offB[0] / dB - cd[0] * 0.6, offB[1] / dB - cd[1] * 0.6, offB[2] / dB - cd[2] * 0.6]);
  const c1 = [pa[0] + outA[0] * reach, pa[1] + outA[1] * reach, pa[2] + outA[2] * reach + 0.08 * distance];
  const c2 = [pb[0] + outB[0] * reach, pb[1] + outB[1] * reach, pb[2] + outB[2] * reach + 0.08 * distance];
  // keep clear of the Sun and of the destination itself
  const clear = (center, safe) => {
    if (!(safe > 0)) return;
    for (const bu of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      const bi = 1 - bu;
      const w0 = bi * bi * bi, w1 = 3 * bi * bi * bu, w2 = 3 * bi * bu * bu, w3 = bu * bu * bu;
      const dx = w0 * pa[0] + w1 * c1[0] + w2 * c2[0] + w3 * pb[0] - center[0];
      const dy = w0 * pa[1] + w1 * c1[1] + w2 * c2[1] + w3 * pb[1] - center[1];
      const dz = w0 * pa[2] + w1 * c1[2] + w2 * c2[2] + w3 * pb[2] - center[2];
      const dp = hypot(dx, dy, dz);
      if (dp >= safe) continue;
      const away = normalize3([dx, dy, dz + safe * 0.6]);
      const push = 1.4 * (safe - dp);
      for (const c of [c1, c2]) { c[0] += away[0] * push; c[1] += away[1] * push; c[2] += away[2] * push; }
    }
  };
  if (focus !== 0 && travel.from !== 0) {
    const sun = BODY[0];
    const fromA = hypot(pa[0] - sun.pos[0], pa[1] - sun.pos[1], pa[2] - sun.pos[2]);
    const fromB = hypot(pb[0] - sun.pos[0], pb[1] - sun.pos[1], pb[2] - sun.pos[2]);
    clear(sun.pos, min(sun.R * 6, 0.85 * fromA, 0.85 * fromB));
  }
  clear(body.pos, min(body.R * (body.ring ? 2.8 : 2.2), 0.85 * hypot(pa[0] - body.pos[0], pa[1] - body.pos[1], pa[2] - body.pos[2]), 0.85 * dB));
  // Arrival: log-polar about the destination. Its distance shrinks by the same
  // factor every moment and its bearing turns evenly, so the world ahead
  // never swings across the view at cruise speed. The arc above owns the
  // departure (it clears the old world and the Sun) and hands over to it.
  const ra = hypot(travel.rel[0], travel.rel[1], travel.rel[2]);
  const qa = [travel.rel[0] / ra, travel.rel[1] / ra, travel.rel[2] / ra];
  const qb = [offB[0] / dB, offB[1] / dB, offB[2] / dB];
  const bearing = slerp3(qa, qb, progress);
  const lift = travel.lift * Math.sin(PI * progress);
  const bz = normalize3([bearing[0], bearing[1], bearing[2] + lift]);
  const radius = Math.exp(Math.log(ra) + (Math.log(dB) - Math.log(ra)) * progress);
  const hand = smoothstep(0.04, 0.5, progress);
  const u0 = clamp(0.4 * dA / distance, 1e-9, 0.25);
  const u1 = 1 - clamp(0.4 * dB / distance, 1e-9, 0.25);
  const logit = (x) => Math.log(x / (1 - x));
  const l = logit(u0) + (logit(u1) - logit(u0)) * progress;
  const u = clamp((1 / (1 + Math.exp(-l)) - u0) / (u1 - u0), 0, 1);
  const iu = 1 - u;
  const b0 = iu * iu * iu, b1 = 3 * iu * iu * u, b2 = 3 * iu * u * u, b3 = u * u * u;
  // Hand over in log distance and direction about the destination, not in a
  // straight mix: the arc's fast cruise then never shows up as a sideways
  // sweep of the world ahead.
  const rel = [0, 0, 0];
  for (let k = 0; k < 3; k++) rel[k] = b0 * pa[k] + b1 * c1[k] + b2 * c2[k] + b3 * pb[k] - body.pos[k];
  const rArc = max(hypot(rel[0], rel[1], rel[2]), 1e-9);
  const dir = slerp3([rel[0] / rArc, rel[1] / rArc, rel[2] / rArc], bz, hand);
  const r = Math.exp(Math.log(rArc) + (Math.log(radius) - Math.log(rArc)) * hand);
  for (let k = 0; k < 3; k++) travelPathOut[k] = body.pos[k] + dir[k] * r;
  return travelPathOut;
}

/** Great-circle interpolation between unit vectors (any axis when opposite). */
function slerp3(a, b, t) {
  const d = clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1);
  const th = Math.acos(d);
  if (th < 1e-6) return [a[0], a[1], a[2]];
  let c = [b[0] - a[0] * d, b[1] - a[1] * d, b[2] - a[2] * d];
  let cl = hypot(c[0], c[1], c[2]);
  if (cl < 1e-6) { c = cross3(a, abs(a[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]); cl = hypot(c[0], c[1], c[2]); }
  const ca = cos(th * t), sa = sin(th * t);
  return [a[0] * ca + c[0] / cl * sa, a[1] * ca + c[1] / cl * sa, a[2] * ca + c[2] / cl * sa];
}

/** Lift out of the ecliptic that keeps the log-polar leg clear of the Sun. */
function travelLift(index) {
  travel.lift = 0;
  if (index === 0) return;
  const sun = BODY[0];
  const destination = eventViewPose(index, travel.view) || bodyPose(index, 0.82, 0.30);
  const p = new Float64Array(3);
  for (const lift of [0, 0.5, 1.0, 1.6]) {
    travel.lift = lift;
    let worst = Infinity;
    for (let i = 1; i < 40; i++) {
      p.set(travelPath(destination, i / 40));
      worst = min(worst, hypot(p[0] - sun.pos[0], p[1] - sun.pos[1], p[2] - sun.pos[2]) / sun.R);
    }
    if (worst > 4) return;
  }
}

/** Height of a point above a body's ring plane (Infinity outside the annulus). */
const ringAltitudePole = new Float64Array(3);
function ringAltitude(body, x, y, z) {
  return heightOverRing(body, bodyPoleTo(ringAltitudePole, body), x, y, z);
}

/** Jump to a spot just above the sunlit face of Saturn's B ring. */
function diveIntoRings() {
  stopTour(); // first: it brings back the user's date, and the Sun with it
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
  eventLook = -1;
  travel = null;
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

/** Smallest semi-axis: the closest any point of the surface comes to the centre. */
function innerRadius(body) {
  return body.axes ? min(body.axes[0], body.axes[1], body.axes[2]) : physicalRadius(body);
}

/** Keep the camera outside every body sphere, optionally killing inward velocity. */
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
    const radius = physicalRadius(body);
    const margin = min(0.02, radius * 0.1);
    let surfaceRadius = radius;
    if (distance < radius * max(clearanceScale, atmosphereClearance) + margin && body.axes) {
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
  // ease in and out of the logit ramp, so the exponential cruise starts and
  // stops at rest, without a jerk
  const eased = progress * progress * progress * (progress * (progress * 6 - 15) + 10);
  const destination = eventViewPose(focus, travel.view) || bodyPose(focus, 0.82, 0.30);
  const position = travelPath(destination, eased);
  camera.x = position[0];
  camera.y = position[1];
  camera.z = position[2];
  pushCameraOutOfBodies(1.12, false);

  const body = BODY[travel.lookIndex >= 0 ? travel.lookIndex : focus];
  if (travel.fov1 !== travel.fov0) setFov(travel.fov0 * Math.pow(travel.fov1 / travel.fov0, smoothstep(0.4, 1, progress)));
  // Orientation: a quaternion slerp from the view at departure to the one
  // that frames the destination (ecliptic north up, no roll), so a world
  // behind the camera is reached by an even turn, never a whip through a
  // degenerate direction.
  const target = quatLook([body.pos[0] - camera.x, body.pos[1] - camera.y, body.pos[2] - camera.z], [0, 0, 1]);
  // q and -q are the same rotation: keep the target on one side for the whole
  // trip (the first frame takes the short way), or the slerp jumps when the
  // two orientations pass 180 degrees apart
  const ref = travel.qt || travel.q0;
  if (target[0] * ref[0] + target[1] * ref[1] + target[2] * ref[2] + target[3] * ref[3] < 0) {
    target[0] = -target[0]; target[1] = -target[1]; target[2] = -target[2]; target[3] = -target[3];
  }
  travel.qt = target;
  const q = quatSlerp(travel.q0, target, smoothstep(0, TRAVEL_TURN, progress));
  const back = quatRotate(q, [0, 0, 1]);
  setCameraFromBasis([-back[0], -back[1], -back[2]], quatRotate(q, [0, 1, 0]));
  if (progress >= 1) {
    camera.roll = 0;
    updateCameraBasis();
    travel = null;
  }
  return true;
}

/** Spherical interpolation between unit quaternions, as given (no sign flip). */
function quatSlerp(a, b, t) {
  let d = clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3], -1, 1);
  const s = 1;
  if (d > 0.9995) {
    const out = [a[0] + (b[0] * s - a[0]) * t, a[1] + (b[1] * s - a[1]) * t, a[2] + (b[2] * s - a[2]) * t, a[3] + (b[3] * s - a[3]) * t];
    const l = Math.hypot(out[0], out[1], out[2], out[3]) || 1;
    return [out[0] / l, out[1] / l, out[2] / l, out[3] / l];
  }
  const th = Math.acos(d);
  const sn = Math.sin(th);
  const wa = Math.sin((1 - t) * th) / sn, wb = Math.sin(t * th) / sn * s;
  return [a[0] * wa + b[0] * wb, a[1] * wa + b[1] * wb, a[2] * wa + b[2] * wb, a[3] * wa + b[3] * wb];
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
  const basis = eqBasis(pole, eqBasisScratch);
  const ax = basis[0], ay = basis[1], az = basis[2], bx = basis[3], by = basis[4], bz = basis[5];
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

/**
 * Distance to the nearest surface (clamped at zero) and that body's radius,
 * in one shared object that the next call overwrites.
 */
const nearestSurfaceState = { distance: 0, radius: 1 };
function nearestSurface() {
  let nearest = 1e12;
  let radius = 1;
  for (const body of BODY) {
    const bodyRadius = physicalRadius(body);
    const distance = hypot(body.pos[0] - camera.x, body.pos[1] - camera.y, body.pos[2] - camera.z) - bodyRadius;
    if (distance < nearest) { nearest = distance; radius = bodyRadius; }
  }
  // slow down inside a ring system, so its fragments can be looked at
  for (const body of BODY) {
    if (!body.ring || body.ring[2] <= 0.1) continue;
    const height = ringAltitude(body, camera.x, camera.y, camera.z);
    if (height < nearest) { nearest = height; radius = body.R * 0.0002; }
  }
  nearestSurfaceState.distance = max(nearest, 0);
  nearestSurfaceState.radius = radius;
  return nearestSurfaceState;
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
function toggleFreeView() {
  stopTour();
  const on = !freeView;
  freeView = on;
  followFocus = !on;
  cinematicOrbitTime = 0;
  // an event view ends here: free view exposes for the nearest world
  eventLook = -1;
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
  if (tour || travel) cancelGlide();
  if (updateTravelCamera(dt)) return;
  updateGlide(dt);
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

/**
 * Dolly toward the focused body's centre, or forward along the view in Free
 * View. With a cursor (`ndcX`, `ndcY` in -1..1) a zoom in moves along the ray
 * under it instead, so the point under the cursor stays put, as on a map.
 */
function zoomTowardFocus(fraction, ndcX = null, ndcY = null) {
  fraction = clamp(fraction, -0.35, 0.35);
  let rayX = 0, rayY = 0, rayZ = 0;
  const cursor = ndcX !== null && fraction > 0;
  if (cursor) {
    updateCameraBasis();
    const tx = ndcX * tanHalfFov * (renderWidth / max(renderHeight, 1));
    const ty = ndcY * tanHalfFov;
    rayX = camera.forwardX + camera.rightX * tx + camera.upX * ty;
    rayY = camera.forwardY + camera.rightY * tx + camera.upY * ty;
    rayZ = camera.forwardZ + camera.rightZ * tx + camera.upZ * ty;
    const l = hypot(rayX, rayY, rayZ);
    rayX /= l; rayY /= l; rayZ /= l;
  }
  if (freeView) {
    updateCameraBasis();
    const step = fraction * max(nearestSurface().distance, 0.05);
    camera.x += (cursor ? rayX : camera.forwardX) * step;
    camera.y += (cursor ? rayY : camera.forwardY) * step;
    camera.z += (cursor ? rayZ : camera.forwardZ) * step;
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
  if (cursor) {
    // the ray under the cursor against the world's bounding sphere
    const b = dx * rayX + dy * rayY + dz * rayZ;
    const solid = physicalRadius(body);
    const h = b * b - (dx * dx + dy * dy + dz * dz - solid * solid);
    const hit = h > 0 ? b - Math.sqrt(h) : -1;
    if (hit > 0) {
      const step = fraction * hit;
      camera.x += rayX * step;
      camera.y += rayY * step;
      camera.z += rayZ * step;
      pushCameraOutOfBodies(1.035, false);
      travel = null;
      cinematicOrbitTime = 0;
      return;
    }
  }
  const step = fraction * max(distance - inner, inner * 0.15);
  camera.x += dx / distance * step;
  camera.y += dy / distance * step;
  camera.z += dz / distance * step;
  pushCameraOutOfBodies(1.035, false);
  travel = null;
  cinematicOrbitTime = 0;
}

// ---------------------------------------------------------------------------
// Glide: wheel zoom and drag orbit are queued and eased in over a few frames
// instead of jumping per event, and an orbit flicked at release keeps
// turning and slows to a stop.
// ---------------------------------------------------------------------------
const glide = {
  zoom: 0,            // pending change of log(altitude)
  cursor: false, ndcX: 0, ndcY: 0,
  orbitX: 0, orbitY: 0, // pending orbit, pixels
  vx: 0, vy: 0,       // orbit speed, pixels per second
  dragging: false, coasting: false, lastMove: 0,
};

/** Queue a zoom step (`fraction` of the altitude, positive = closer). */
function queueZoom(fraction, ndcX = null, ndcY = null) {
  glide.zoom = clamp(glide.zoom + Math.log(1 - clamp(fraction, -0.35, 0.35)), -3, 3);
  glide.cursor = ndcX !== null;
  if (glide.cursor) { glide.ndcX = ndcX; glide.ndcY = ndcY; }
  travel = null;
  cinematicOrbitTime = 0;
}

/** Queue an orbit drag of (dx, dy) pixels. */
function queueOrbit(dx, dy) {
  glide.orbitX += dx;
  glide.orbitY += dy;
  glide.dragging = true;
  glide.coasting = false;
  glide.lastMove = performance.now();
  travel = null;
  cinematicOrbitTime = 0;
}

/** The orbit drag ended: coast on if the pointer was still moving. */
function releaseOrbit() {
  if (!glide.dragging) return;
  glide.dragging = false;
  glide.coasting = performance.now() - glide.lastMove < 90 && hypot(glide.vx, glide.vy) > 40;
  if (!glide.coasting) glide.vx = glide.vy = 0;
}

/** Stop every queued zoom and orbit (a grab, a fly-to, the tour). */
function cancelGlide() {
  glide.zoom = glide.orbitX = glide.orbitY = glide.vx = glide.vy = 0;
  glide.dragging = glide.coasting = false;
}

function updateGlide(dt) {
  if (!dt) return;
  if (abs(glide.zoom) > 1e-5) {
    const part = glide.zoom * (1 - exp(-dt * 11));
    glide.zoom -= part;
    if (glide.cursor) zoomTowardFocus(1 - exp(part), glide.ndcX, glide.ndcY);
    else zoomTowardFocus(1 - exp(part));
  } else glide.zoom = 0;
  if (glide.orbitX || glide.orbitY) {
    const k = 1 - exp(-dt * 26);
    let ax = glide.orbitX * k, ay = glide.orbitY * k;
    if (abs(glide.orbitX) < 0.01 && abs(glide.orbitY) < 0.01) { ax = glide.orbitX; ay = glide.orbitY; }
    glide.orbitX -= ax;
    glide.orbitY -= ay;
    orbitCameraBy(ax, ay);
    const w = 1 - exp(-dt * 18);
    glide.vx += (ax / dt - glide.vx) * w;
    glide.vy += (ay / dt - glide.vy) * w;
  } else if (glide.dragging) {
    // holding still: the flick speed dies away
    const w = 1 - exp(-dt * 18);
    glide.vx -= glide.vx * w;
    glide.vy -= glide.vy * w;
  }
  if (glide.coasting) {
    const thrusting = movement.forward || movement.backward || movement.left
      || movement.right || movement.rise || movement.sink || movement.up || movement.down;
    if (thrusting || hypot(glide.vx, glide.vy) < 3) {
      glide.coasting = false;
      glide.vx = glide.vy = 0;
    } else {
      orbitCameraBy(glide.vx * dt, glide.vy * dt);
      const decay = exp(-dt * 2.4);
      glide.vx *= decay;
      glide.vy *= decay;
    }
  }
}
