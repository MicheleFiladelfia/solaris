// ============================================================================
// shots.js — headless verification API used by tools/shoot.mjs.
// These functions are part of the shipped page but are only called by tests.
// ============================================================================

const SHOT_POSES = {
  phoebe: ['phoebe', 0.9, 0.2, 0.8], hyperion: ['hyperion', 0.9, 0.2, 0.8],
  nereid: ['nereid', 0.9, 0.2, 0.8], proteus: ['proteus', 0.9, 0.2, 0.8],
  caliban: ['caliban', 0.9, 0.2, 0.8], sycorax: ['sycorax', 0.9, 0.2, 0.8],
  prospero: ['prospero', 0.9, 0.2, 0.8], setebos: ['setebos', 0.9, 0.2, 0.8],
  stephano: ['stephano', 0.9, 0.2, 0.8], trinculo: ['trinculo', 0.9, 0.2, 0.8],
  francisco: ['francisco', 0.9, 0.2, 0.8], margaret: ['margaret', 0.9, 0.2, 0.8],
  ferdinand: ['ferdinand', 0.9, 0.2, 0.8], halimede: ['halimede', 0.9, 0.2, 0.8],
  sao: ['sao', 0.9, 0.2, 0.8], laomedeia: ['laomedeia', 0.9, 0.2, 0.8],
  psamathe: ['psamathe', 0.9, 0.2, 0.8], neso: ['neso', 0.9, 0.2, 0.8],
  saturn: ['saturn', 0.95, 0.30], jupiter: ['jupiter', 0.85, 0.22], earth: ['earth', 0.8, 0.18],
  moon: ['moon', 0.9, 0.15], mars: ['mars', 0.8, 0.2], venus: ['venus', 0.85, 0.15],
  mercury: ['mercury', 0.8, 0.2], sun: ['sun', 0.7, 0.15], uranus: ['uranus', 1.4, 0.25],
  neptune: ['neptune', 0.8, 0.2], pluto: ['pluto', 0.9, 0.2], io: ['io', 0.9, 0.15],
  europa: ['europa', 0.9, 0.15], titan: ['titan', 0.9, 0.1], saturnlit: ['saturn', 0.28, 0.5],
  halley: ['halley', 1.1, 0.25], halebopp: ['halebopp', 1.1, 0.25, 1, -1005.36], neowise: ['neowise', 1.1, 0.25, 1, 7489.18], ceres: ['ceres', 0.8, 0.2], ceresoccator: ['ceres', 0.8, 0.2, 0.75], phobosstickney: ['phobos', 0.8, 0.2], vestarheasilvia: ['vesta', 0.8, 0.2], mimasherschel: ['mimas', 0.8, 0.2],
  oumuamua: ['oumuamua', 1.0, 0.2], borisov: ['borisov', 1.1, 0.25], atlas3i: ['atlas3i', 1.1, 0.25], eris: ['eris', 0.8, 0.2],
  vesta: ['vesta', 0.8, 0.2], pallas: ['pallas', 0.8, 0.2], hygiea: ['hygiea', 0.8, 0.2],
  phobos: ['phobos', 0.9, 0.15, 0.8], deimos: ['deimos', 0.9, 0.15, 0.8],
  ganymede: ['ganymede', 0.9, 0.15, 0.8], callisto: ['callisto', 0.9, 0.15, 0.8],
  mimas: ['mimas', 0.9, 0.15, 0.8], enceladus: ['enceladus', 0.9, 0.15, 0.8],
  tethys: ['tethys', 0.9, 0.15, 0.8], dione: ['dione', 0.9, 0.15, 0.8],
  rhea: ['rhea', 0.9, 0.15, 0.8], iapetus: ['iapetus', 0.9, 0.15, 0.8],
  ariel: ['ariel', 0.9, 0.15, 0.8], umbriel: ['umbriel', 0.9, 0.15, 0.8],
  titania: ['titania', 0.9, 0.15, 0.8], oberon: ['oberon', 0.9, 0.15, 0.8],
  triton: ['triton', 0.9, 0.15, 0.8], charon: ['charon', 0.9, 0.15, 0.8],
  haumea: ['haumea', 0.9, 0.15, 0.8], makemake: ['makemake', 0.9, 0.15, 0.8],
  iss: ['iss', 0.9, 0.3, 1], hubble: ['hubble', 0.9, 0.3, 1],
  jwst: ['jwst', 0.9, 0.3, 1], voyager1: ['voyager1', 0.9, 0.3, 1], voyager2: ['voyager2', 0.9, 0.3, 1],
  // Eclipse bookmarks: the Moon's umbra on Earth and the Moon inside Earth's
  // shadow. These are the visual checks that the caster list is right.
  eclipse26: ['earth', 0.02, 0.18, 0.52, 9720.241],
  eclipse27: ['earth', 0.02, 0.18, 0.52, 10074.921],
  lunar26: ['moon', 2.15, 0.22, 0.75, 9557.981],
  mercury32: ['mercury', 0.55, 0.25, 0.7, 12004.871],
  saturnclose: ['saturn', 0.95, 0.26, 0.26], ringclose: ['saturn', 0.55, 0.62, 0.38], earthclose: ['earth', 0.8, 0.18, 0.28],
  // Earth at night (city lights, airglow) and on the limb (blue crescent,
  // aurora, terminator reddening).
  earthnight: ['earth', 2.38, 0.30, 0.55], earthlimb: ['earth', 1.52, 0.14, 0.34],
  // Ring-system views: face-on (radial structure) and near edge-on (ansae).
  saturnrings: ['saturn', 0.95, 1.25, 1.45], saturnedge: ['saturn', 0.95, 0.47, 0.72],
  // 2025 ring-plane crossing: the Sun is within a fraction of a degree of the
  // ring plane, so the finite slab casts ring-on-ring shadows across the gaps.
  saturnequinox: ['saturn', 0.95, 0.47, 0.72, 9246.19],
  // 2016: the rings are near their maximum opening and the Sun is 26 deg north
  // of the ring plane, so the ring shadow sweeps across the northern hemisphere.
  saturnwide: ['saturn', 0.95, 0.78, 1.0, 5844],
  // Late 2029: the Sun is 15 deg south of the ring plane, so the ring shadow
  // falls across the northern hemisphere and the northern ring face is unlit.
  saturnshadow: ['saturn', 0.95, 0.60, 0.55, 10579, 1],
  saturnshadowtop: ['saturn', 0.95, 0.95, 0.85, 10579, 1],
  // Unlit face (2016 south), backlit Cassini eclipse, and close ring detail.
  saturnunlit: ['saturn', 0.95, 0.58, 1.0, 5844, -1],
  saturnbacklit: ['saturn', 3.04, 0.22, 1.05, 5844, -1],
  saturnringdetail: ['saturn', 0.68, 0.46, 0.56, 5844, 1],
  // Neptune: the full disc, a close pass over the Great Dark Spot, and the
  // night hemisphere where the HST aurora shows.
  neptuneclose: ['neptune', 0.8, 0.18, 0.62],
  neptunegds: ['neptune', 0.05, 0.10, 0.52, -3781.5], // Voyager 2 flyby
  jupitersl9: ['jupiter', 0.9, 0.2, 0.55, -1985.5], // Shoemaker-Levy 9 scars, 1994-07-25
  neptunenight: ['neptune', 3.94, 0.18, 0.8],
  moonclose: ['moon', 0.9, 0.14, 0.28], jupiterclose: ['jupiter', 0.85, 0.20, 0.26], jupiterwide: ['jupiter', 0.85, 0.20, 0.72], marsclose: ['mars', 0.8, 0.18, 0.26],
  // Jupiter's polar caps: the circumpolar cyclones only read from high elevation.
  jupiterpolar: ['jupiter', 0.85, 1.15, 0.42],
  jupitergrs: ['jupiter', 0.55, 0.16, 0.44],
  venusclose: ['venus', 0.85, 0.15, 0.26],
};

/** Point on Earth's surface where the Sun-Moon axis intersects the globe. */
function eclipseAxisPoint() {
  const earth = BODY.find((body) => body.id === 'earth');
  const moon = BODY.find((body) => body.id === 'moon');
  if (!earth || !moon) return null;
  const axis = solarEclipseAxis(earth.pos, moon.pos, earth.R, moon.R, SUN_RADIUS_TRUE);
  return axis ? axis.point : null;
}

/** Body-frame direction (lon/lat as used by surf()) converted to world space. */
function featureWorldDirection(body, lon, lat) {
  const cl = cos(lat);
  const vx = cos(lon) * cl, vy = sin(lon) * cl, vz = sin(lat);
  return [
    body.mat[0] * vx + body.mat[1] * vy + body.mat[2] * vz,
    body.mat[3] * vx + body.mat[4] * vy + body.mat[5] * vz,
    body.mat[6] * vx + body.mat[7] * vy + body.mat[8] * vz,
  ];
}

/**
 * Aim the camera along a world-space direction at the body, biased toward the
 * Sun for a lit three-quarter presentation. `sunBias` 0 looks straight down
 * the direction, 0.5-0.6 gives the classic three-quarter.
 */
function snapDirectionPose(index, dir, sunBias, distanceMultiplier) {
  const body = BODY[index];
  const sun = sunwardDirection(body);
  let dx = dir[0] + sun[0] * sunBias;
  let dy = dir[1] + sun[1] * sunBias;
  let dz = dir[2] + sun[2] * sunBias;
  const dl = hypot(dx, dy, dz) || 1;
  const distance = viewDistanceFor(body, distanceMultiplier);
  lookAt(body.pos[0] + dx / dl * distance, body.pos[1] + dy / dl * distance, body.pos[2] + dz / dl * distance,
    body.pos[0], body.pos[1], body.pos[2]);
  lastFocusIndex = index;
  lastFocusPosition[0] = body.pos[0];
  lastFocusPosition[1] = body.pos[1];
  lastFocusPosition[2] = body.pos[2];
  camera.velocityX = camera.velocityY = camera.velocityZ = 0;
}

/**
 * Aim the camera at a landmark at a fixed body-frame longitude: Pluto's heart,
 * Iapetus' two-tone split, Syrtis Major, the GRS, Neptune's GDS. A fixed
 * azimuth cannot guarantee the feature faces the camera because the body
 * frame rotates with the orbital phase, so the pose converts the feature
 * direction to world space and looks straight at it.
 */
function snapFeaturePose(index, lon, lat, sunBias, distanceMultiplier) {
  snapDirectionPose(index, featureWorldDirection(BODY[index], lon, lat), sunBias, distanceMultiplier);
}

/**
 * Jump the clock (within one rotation of the body) to the day where the
 * feature is lit at a three-quarter phase, then leave the clock there. A
 * feature at a fixed body-frame longitude is only lit on the days when the
 * rotation carries it into sunlight; aiming the camera without moving the
 * clock frames a dark hemisphere. The drift within one rotation is
 * negligible for framing, so the longitude is kept fixed.
 */
function dayForLitFeature(index, lon, lat, baseDay) {
  const body = BODY[index];
  const period = Math.abs(body.spin) || 1;
  const target = cos(1.05); // ~60 deg solar elongation: three-quarter lit
  let bestDay = baseDay;
  let bestScore = Infinity;
  const steps = 48;
  for (let i = 0; i <= steps; i++) {
    const day = baseDay + (i / steps) * period;
    clock.simDays = day;
    updateWorld(day);
    const dir = featureWorldDirection(body, lon, lat);
    const sun = sunwardDirection(body);
    const cosPhase = dir[0] * sun[0] + dir[1] * sun[1] + dir[2] * sun[2];
    const score = Math.abs(cosPhase - target);
    if (score < bestScore) { bestScore = score; bestDay = day; }
  }
  clock.simDays = bestDay;
  updateWorld(bestDay);
  return bestDay;
}

/**
 * The truncated ELP lunar theory drifts a few tens of arcminutes from the real
 * Moon, so the catalog instant of a lunar eclipse (the pose's fifth entry) is
 * not the simulator's instant. Scan half a day around it for our own minimum
 * elongation from opposition and set the clock there: the pose then shows the
 * totality our ephemeris actually produces.
 */
function lunarEclipseDay(baseDay) {
  const earth = BODY.find((body) => body.id === 'earth') || BODY[3];
  const moon = BODY.find((body) => body.id === 'moon');
  if (!earth || !moon) return baseDay;
  let bestDay = baseDay, bestSep = Infinity;
  for (let i = 0; i <= 40; i++) {
    const day = baseDay + (i / 40 - 0.5) * 0.6;
    clock.simDays = day;
    updateWorld(day);
    const ex = moon.pos[0] - earth.pos[0];
    const ey = moon.pos[1] - earth.pos[1];
    const ez = moon.pos[2] - earth.pos[2];
    const lm = max(hypot(ex, ey, ez), 1e-6);
    const sunLen = max(hypot(earth.pos[0], earth.pos[1], earth.pos[2]), 1e-6);
    const cosE = clamp((-earth.pos[0] * ex - earth.pos[1] * ey - earth.pos[2] * ez) / (sunLen * lm), -1, 1);
    const sep = abs(PI - acos(cosE));
    if (sep < bestSep) { bestSep = sep; bestDay = day; }
  }
  clock.simDays = bestDay;
  updateWorld(bestDay);
  return bestDay;
}

/** Feature-aimed pose table: [lon, lat, sunBias] in the body frame of surf().
 * Neptune's GDS and Jupiter's GRS drift westward (shader formulas), so their
 * longitudes are recomputed from the clock at pose time. */
function featureAimFor(name) {
  const t = clock.simDays;
  if (name === 'pluto') return [2.97, 0.28, 0.35];           // Sputnik Planitia heart
  // the dark leading hemisphere (Cassini Regio) is centred on 270° E, the
  // bright trailing one on 90° E: the sub-Saturn meridian frames the split
  if (name === 'iapetus') return [-0.75, 0.05, 0.0];
  if (name === 'mars') return [2.45, -0.02, 0.5];            // Syrtis / Valles Marineris
  if (name === 'charon') return [0.0, 1.05, 0.55];           // Mordor Macula north cap
  if (name === 'neptunegds') return [-1.85 + 0.0004 * t, -0.32, 0.45];
  if (name === 'jupitergrs') return [...TOUR_FEATURES.grs(t), 0.06];
  if (name === 'jupitersl9') return [-0.55, -0.70, 0.5];         // D, G, Q1, R, S scars
  if (name === 'phobosstickney') return [-49 * DEG, -1 * DEG, 0.5];
  if (name === 'mimasherschel') return [-111.8 * DEG, 1.7 * DEG, 0.5];
  if (name === 'vestarheasilvia') return [301 * DEG, -60 * DEG, 0.5];
  if (name === 'ceresoccator') return [239.3 * DEG, 19.8 * DEG, 0.45]; // Cerealia Facula
  if (name === 'haumea') return [90 * DEG, 0.0, 0.5];          // dark red spot
  return null;
}

/** Apply a named camera pose, render twice, and wait for the GPU to settle. */
// The clock at the first pose is the reference: poses that name a day jump to
// it, every other pose returns here, so the order of --poses never matters.
let shotBaseDay = -1;
window.__shot = async (name) => {
  if (name.startsWith('tour:')) {
    window.__tour(parseFloat(name.slice(5)));
    await gpuQueue.onSubmittedWorkDone();
    return;
  }
  if (typeof tour !== 'undefined' && tour && typeof stopTour === 'function') stopTour();
  if (shotBaseDay < 0) shotBaseDay = clock.simDays;
  // Each shot starts from a known state: special poses below toggle orbits
  // off, and a previous pose must not leak that into the next one. A pose with
  // a date override must also restore the base day for the next special pose.
  orbits = true;
  if (clock.simDays !== shotBaseDay) {
    clock.simDays = shotBaseDay;
    updateWorld(clock.simDays);
  }

  if (name === 'orrery' || name === 'overview') {
    focus = 0;
    travel = null;
    cinematicOrbitTime = 0;
    const overviewRadius = trueScale ? 92 * AU_IN_EARTH_RADII : 5200;
    lookAt(0, overviewRadius * 0.5, overviewRadius * 1.02, 0, 0, 0);
    exposure = 1.5;
    exposureTarget = 1.5;
  } else if (name === 'milky') {
    focus = 0;
    travel = null;
    cinematicOrbitTime = 0;
    orbits = false;
    const direction = iauPoleToEcliptic(266.405, -28.936);
    lookAt(direction[0] * 9000, direction[1] * 9000, direction[2] * 9000,
      direction[0] * 20000, direction[1] * 20000, direction[2] * 20000);
    exposure = exposureTarget = 1.0;
  } else if (name === 'belt') {
    focus = 0;
    travel = null;
    cinematicOrbitTime = 0;
    orbits = false;
    const radius = compressHeliocentricRadius(2.7);
    // Stand outside the belt and a little above its plane, looking back across
    // the annulus: the line of sight crosses the whole width of the belt, so it
    // reads as a dust band. From just inside the inner edge it only crosses
    // ~500 units and the frame stays almost black.
    lookAt(radius + 620, 300, 0, radius - 700, 0, 120);
    exposure = exposureTarget = 1.6;
  } else if (name === 'beltfield') {
    focus = 0;
    travel = null;
    cinematicOrbitTime = 0;
    orbits = false;
    const radius = compressHeliocentricRadius(2.7);
    lookAt(radius, 0, 30, radius, radius * 0.9, 10);
    exposure = exposureTarget = 1.8;
  } else if (name === 'ringencke') {
    const satIdx = BODY.findIndex((body) => body.id === 'saturn');
    focus = satIdx;
    travel = null;
    cinematicOrbitTime = 0;
    orbits = false;
    followFocus = true;
    settleWorldForTeleport();
    const sat = BODY[satIdx];
    const pole = bodyPole(sat);
    const sun = sunwardDirection(sat);
    const { sunwardInPlane, sideways } = equatorialPoseBasis(sun, pole);
    const sunDot = sun[0] * pole[0] + sun[1] * pole[1] + sun[2] * pole[2];
    const side = sunDot < -0.005 ? -1 : 1;
    const at = (r, a, h) => [0, 1, 2].map((k) => sat.pos[k]
      + sat.R * (sunwardInPlane[k] * r + sideways[k] * a + pole[k] * side * h));
    lookAt(...at(2.225, 0, 0.010), ...at(2.14, 0.55, -0.014));
    lastFocusIndex = satIdx;
    lastFocusPosition[0] = sat.pos[0];
    lastFocusPosition[1] = sat.pos[1];
    lastFocusPosition[2] = sat.pos[2];
    camera.velocityX = camera.velocityY = camera.velocityZ = 0;
    camera.upside = pole[2] * side >= 0 ? 1 : -1;
    setFov(50);
    updateCameraBasis();
    exposure = exposureTarget = computeExposureTarget();
  } else {
    const pose = SHOT_POSES[name] || SHOT_POSES.saturn;
    const index = BODY.findIndex((body) => body.id === pose[0]);
    focus = index >= 0 ? index : Math.max(0, BODY.findIndex((body) => body.id === 'saturn'));
    travel = null;
    cinematicOrbitTime = 0;
    // Optional fifth entry: jump the clock so a pose can show a specific season.
    const targetDay = pose[4] === undefined ? shotBaseDay : clampSimulationDays(pose[4]);
    if (clock.simDays !== targetDay) {
      clock.simDays = targetDay;
      updateWorld(clock.simDays);
    }
    if (name.startsWith('lunar') && pose[4] !== undefined) {
      lunarEclipseDay(targetDay);
    }
    // every direction below is read from the world as seen beside the target
    settleWorldForTeleport();
    const aim = featureAimFor(name);
    const probeBody = BODY[focus].probe ? BODY[focus] : null;
    if (aim) {
      // Align the clock first so the feature is actually lit, then aim.
      dayForLitFeature(focus, aim[0], aim[1], targetDay);
      const aimNow = featureAimFor(name); // drift-dependent lon at the new day
      snapFeaturePose(focus, aimNow[0], aimNow[1], aimNow[2], pose[3] || 1);
    } else if (probeBody && probeBody.probe.mode === 'kepler-earth' && probeBody.parent >= 0) {
      // LEO spacecraft: frame them from above with Earth filling the
      // background instead of a side view into empty space.
      const parent = BODY[probeBody.parent];
      let ux = probeBody.pos[0] - parent.pos[0];
      let uy = probeBody.pos[1] - parent.pos[1];
      let uz = probeBody.pos[2] - parent.pos[2];
      const ul = hypot(ux, uy, uz) || 1;
      snapDirectionPose(focus, [ux / ul, uy / ul, uz / ul], 0.55, pose[3] || 1);
    } else if (name === 'eclipse26' || name === 'eclipse27') {
      // Center the Sun-Moon axis on the globe instead of looking at the
      // sub-solar point: at 17:47 UTC the umbra is near the evening limb and
      // the old pose framed the Caribbean, missing the eclipse entirely.
      const axis = eclipseAxisPoint();
      const earth = BODY[focus];
      if (axis) {
        const nx = (axis[0] - earth.pos[0]) / earth.R;
        const ny = (axis[1] - earth.pos[1]) / earth.R;
        const nz = (axis[2] - earth.pos[2]) / earth.R;
        const altitude = earth.R * 1.25;
        lookAt(axis[0] + nx * altitude, axis[1] + ny * altitude, axis[2] + nz * altitude,
          axis[0], axis[1], axis[2]);
        // A date jump moves Earth; resync the follow bookkeeping or the next
        // frame translates the camera by the whole orbital displacement.
        lastFocusIndex = focus;
        lastFocusPosition[0] = earth.pos[0];
        lastFocusPosition[1] = earth.pos[1];
        lastFocusPosition[2] = earth.pos[2];
      } else {
        snapPose(focus, pose[1], pose[2], pose[3] || 1, pose[5] || 0);
      }
    } else {
      snapPose(focus, pose[1], pose[2], pose[3] || 1, pose[5] || 0);
    }
    console.log('pose', name, 'phase', bodyPhaseAngle().toFixed(1));
    exposure = exposureTarget = computeExposureTarget();
  }

  updateHud();
  renderFrame();
  renderFrame();
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
};

window.__info = () => `${renderWidth}x${renderHeight} focus=${BODY[focus].id} bodies=${BODY.length} lv=${qualityLevel} aa=${AA} detail=${perfDetail.toFixed(2)} tone=${['aces','agx','pbr'][toneMapper]}${histogramMode ? ` hist=${histogramExposure.toFixed(2)}` : ''}${timestampQuerySet ? ` frame=${gpuTotalMs.toFixed(2)}ms` : ''}`
  + (timestampQuerySet ? ` gpu=${gpuFrameMs.toFixed(2)}ms` : '')
  + (fieldBake.body >= 0 ? ` field=${BODY[fieldBake.body].id}${fieldBake.ready ? '' : ` ${fieldBake.next}/${fieldBake.jobs.length}`}` : '');

/** Eclipse geometry probe: sub-lunar point, angular radii, visibility. */
window.__eclipse = () => {
  const earth = BODY.find((body) => body.id === 'earth');
  const moon = BODY.find((body) => body.id === 'moon');
  const dx = moon.pos[0] - earth.pos[0];
  const dy = moon.pos[1] - earth.pos[1];
  const dz = moon.pos[2] - earth.pos[2];
  const distance = hypot(dx, dy, dz);
  const nx = dx / distance, ny = dy / distance, nz = dz / distance;
  const point = [earth.pos[0] + nx * earth.R, earth.pos[1] + ny * earth.R, earth.pos[2] + nz * earth.R];
  const toSun = [-point[0], -point[1], -point[2]];
  const toSunLength = hypot(...toSun);
  const toMoon = [moon.pos[0] - point[0], moon.pos[1] - point[1], moon.pos[2] - point[2]];
  const toMoonLength = hypot(...toMoon);
  const cosine = clamp((toSun[0] * toMoon[0] + toSun[1] * toMoon[1] + toSun[2] * toMoon[2])
    / (toSunLength * toMoonLength), -1, 1);
  const caster = moon.R / toMoonLength;
  const sunAng = uniformFloats[30];
  const separation = acos(cosine);
  // The umbra lies on the Sun-Moon axis, not on the sub-lunar point (Earth's
  // radius shifts the latter by nearly a degree of parallax).
  const axisLength = hypot(moon.pos[0], moon.pos[1], moon.pos[2]);
  const ax = moon.pos[0] / axisLength;
  const ay = moon.pos[1] / axisLength;
  const az = moon.pos[2] / axisLength;
  const eProj = earth.pos[0] * ax + earth.pos[1] * ay + earth.pos[2] * az;
  const ePerp2 = earth.pos[0] * earth.pos[0] + earth.pos[1] * earth.pos[1] + earth.pos[2] * earth.pos[2] - eProj * eProj;
  const axisDisc = earth.R * earth.R - ePerp2;
  let axisPoint = null;
  let axisVisibility = null;
  if (axisDisc >= 0) {
    const tAxis = eProj - Math.sqrt(axisDisc);
    axisPoint = [ax * tAxis, ay * tAxis, az * tAxis];
    const sx = -axisPoint[0], sy = -axisPoint[1], sz = -axisPoint[2];
    const sl = hypot(sx, sy, sz);
    const mx = moon.pos[0] - axisPoint[0], my = moon.pos[1] - axisPoint[1], mz = moon.pos[2] - axisPoint[2];
    const ml = hypot(mx, my, mz);
    const c = clamp((sx * mx + sy * my + sz * mz) / (sl * ml), -1, 1);
    axisVisibility = sunVisibilityFraction(moon.R / ml, sunAng, acos(c));
  }
  return {
    distance,
    caster,
    sunAng,
    separation,
    visibility: sunVisibilityFraction(caster, sunAng, separation),
    point,
    screen: project(point[0], point[1], point[2]),
    axisPoint,
    axisVisibility,
    axisScreen: axisPoint ? project(axisPoint[0], axisPoint[1], axisPoint[2]) : null,
  };
};

/** Headless verification: place the camera at an arbitrary distance multiplier. */
window.__projectPoint = (point) => project(point[0], point[1], point[2]);
window.__pose = (id, azimuth = 0.9, elevation = 0.2, distanceMultiplier = 1) => {
  const index = BODY.findIndex((body) => body.id === id);
  if (index < 0) return null;

  focus = index;
  travel = null;
  cinematicOrbitTime = 0;
  snapPose(index, azimuth, elevation, distanceMultiplier);
  exposure = exposureTarget = computeExposureTarget();
  updateHud();
  renderFrame();
  renderFrame();

  return {
    id,
    mul: distanceMultiplier,
    phase: bodyPhaseAngle(),
    expo: exposure,
    dist: hypot(
      camera.x - BODY[index].pos[0],
      camera.y - BODY[index].pos[1],
      camera.z - BODY[index].pos[2],
    ),
  };
};

/** Headless verification: freeze the cinematic tour at `t` seconds. */
window.__tour = (t = 0) => {
  if (!tour) startTour();
  if (!tour) return null;
  tourSeek(t);
  updateTourCamera();
  exposure = exposureTarget = tourExposureAt(tour.t);
  renderFrame();
  renderFrame();
  const body = BODY[focus];
  return {
    t: tour.t, total: tourPlan.total, focus: body.id, fov: fovDegrees, day: clock.simDays,
    altitude: hypot(camera.x - body.pos[0], camera.y - body.pos[1], camera.z - body.pos[2]) / body.R,
    caption: tour.caption >= 0 ? tourPlan.keys[tour.caption].cap.t : null,
  };
};

/** Headless verification: the picture at `t`, within a second of a cut, with its dissolve. */
window.__tourMix = (t) => {
  if (!tour) startTour();
  const cut = Math.max(...tourPlan.cuts.filter((c) => c <= t));
  const step = (at, draw) => {
    tour.t = at;
    tourSetDay(tourDayAt(at));
    updateTourCamera(1 / 60);
    exposure = exposureTarget = tourExposureAt(at);
    if (draw) renderFrame();
  };
  tourSeek(cut - 0.5);
  for (let i = 30; i >= 1; i--) step(cut - i / 60, i <= 2);
  step(cut, true);
  step(t, true);
  return { cut, age: t - cut, flow: tour.flow, alpha: dissolve.alpha, motion: tour.dissolve };
};

/** Tour timeline summary: chapter times, solved waits, and a pose trace for smoothness checks. */
window.__tourPlan = (step = 1 / 30, raw = false, from = 0, to = Infinity) => {
  if (!tour) startTour();
  tour.raw = raw;
  const chapters = tourPlan.keys.filter((k) => k.cap).map((k) => [k.cap.t, +k.t.toFixed(2)]);
  const waits = tourPlan.extras.map((e) => +e.days.toFixed(3));
  // Camera trace: per-frame angular speed of the view axis, log-rate of the
  // distance to the focused body, total rotation rate, how fast the camera goes
  // round that body (deg/s), its angular radius (deg), the lens and the least
  // clearance from any world (its radii from the centre, and which one).
  const trace = [];
  let previous = null;
  for (let t = from; t <= min(to, tourPlan.total); t += step) {
    tourSeek(t);
    updateTourCamera();
    updateCameraBasis();
    const body = BODY[focus];
    const d = [body.pos[0] - camera.x, body.pos[1] - camera.y, body.pos[2] - camera.z];
    const dist = hypot(d[0], d[1], d[2]);
    const sample = {
      t, dist, focus, d,
      f: [camera.forwardX, camera.forwardY, camera.forwardZ],
      u: [camera.upX, camera.upY, camera.upZ],
      r: [camera.rightX, camera.rightY, camera.rightZ],
    };
    if (previous) {
      // view-axis turn rate, and the total rotation rate of the camera frame
      const turn = Math.acos(clamp(dot3(sample.f, previous.f), -1, 1)) / step / DEG;
      const trace3 = dot3(sample.f, previous.f) + dot3(sample.u, previous.u) + dot3(sample.r, previous.r);
      const spin = Math.acos(clamp((trace3 - 1) / 2, -1, 1)) / step / DEG;
      const zoom = previous.focus === focus ? Math.log(dist / previous.dist) / step : 0;
      const p = previous.d;
      const round = previous.focus === focus
        ? Math.acos(clamp((d[0] * p[0] + d[1] * p[1] + d[2] * p[2]) / (dist * previous.dist), -1, 1)) / step / DEG : 0;
      let clearance = Infinity, nearest = -1;
      BODY.forEach((other, i) => {
        const c = hypot(other.pos[0] - camera.x, other.pos[1] - camera.y, other.pos[2] - camera.z) / other.R;
        if (c < clearance) { clearance = c; nearest = i; }
      });
      trace.push([+t.toFixed(3), +turn.toFixed(2), +zoom.toFixed(3), +spin.toFixed(2), +round.toFixed(2),
        +(Math.asin(min(1, body.R / dist)) / DEG).toFixed(4), +fovDegrees.toFixed(2), +clearance.toFixed(3), BODY[nearest].id, body.id]);
    }
    previous = sample;
  }
  // flights: from, to, turn and roll (deg), where a moon ahead stands (deg, as `az`)
  const flights = [...tourPlan.departures].map(([i, { reference }]) => {
    const [a, b] = [tourPlan.keys[i], tourPlan.keys[i + 1]];
    return [a.body, b.body, +(reference.theta0 / DEG).toFixed(0), +(reference.rollRef / DEG).toFixed(0),
      BODY[b.index].parent > 0 ? +tourMoonAzimuth(tourDayAt(b.t), BODY[b.index]).toFixed(0) : null];
  });
  return { total: tourPlan.total, chapters, waits, flights, trace };
};

/** Statistics for the generated asteroid belts. */
window.__belt = () => {
  let minAU = 1e9;
  let maxAU = 0;
  let maxDisplayRadius = 0;
  let maxEccentricity = 0;
  let maxInclination = 0;
  let count = 0;

  for (let i = 0; i < BELT_INSTANCE_COUNT + TROJAN_INSTANCE_COUNT; i++) {
    const semimajorAxis = beltData[i * 8];
    const eccentricity = beltData[i * 8 + 1];
    const inclination = beltData[i * 8 + 2];
    const radius = semimajorAxis * (1 - eccentricity * eccentricity)
      / (1 + eccentricity * Math.cos(beltData[i * 8 + 5]));
    minAU = Math.min(minAU, radius);
    maxAU = Math.max(maxAU, radius);
    maxEccentricity = Math.max(maxEccentricity, eccentricity);
    maxInclination = Math.max(maxInclination, inclination);
    maxDisplayRadius = Math.max(maxDisplayRadius, compressHeliocentricRadius(radius));
    count++;
  }

  const jupiterRadius = Math.hypot(BODY[5].pos[0], BODY[5].pos[1], BODY[5].pos[2]);
  return {
    n: count,
    aminAU: minAU,
    amaxAU: maxAU,
    emax: maxEccentricity,
    incMaxDeg: maxInclination / DEG,
    beltRmax: maxDisplayRadius,
    jupiterR: jupiterRadius,
    ratio: maxDisplayRadius / jupiterRadius,
  };
};

window.__cast = () => ({
  n: drawCounts.caster,
  ids: Array.from(casterIndices.slice(0, drawCounts.caster), (index) => BODY[index].id),
});
window.__bodies = () => BODY.map((body) => ({ id: body.id, pos: Array.from(body.pos), R: body.R, flux: body.flux }));
window.__project = (id) => {
  const body = BODY.find((entry) => entry.id === id);
  if (!body) return null;
  return { id, point: project(body.pos[0], body.pos[1], body.pos[2]), distance: bodyDistances[BODY.indexOf(body)] };
};

window.__hizProbe = async () => {
  const rowBytes = 256;
  const read = device.createBuffer({ size: rowBytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const encoder = device.createCommandEncoder();
  const originX = Math.max(0, Math.floor(hiZTexture.width / 2) - 32);
  const originY = Math.floor(hiZTexture.height / 2);
  encoder.copyTextureToBuffer(
    { texture: hiZTexture, mipLevel: 0, origin: [originX, originY, 0] },
    { buffer: read, bytesPerRow: rowBytes, rowsPerImage: 1 },
    [64, 1, 1],
  );
  gpuQueue.submit([encoder.finish()]);
  await read.mapAsync(GPUMapMode.READ);
  const values = Array.from(new Float32Array(read.getMappedRange(), 0, 64));
  read.unmap();
  read.destroy();
  return JSON.stringify({ min: Math.min(...values), max: Math.max(...values), center: values[32], flag: uniformFloats[69] });
};

window.__gpuHistory = () => JSON.stringify(timestampHistory);
window.__gpuTotalHistory = () => JSON.stringify(timestampTotalHistory);
window.__gpuRaw = () => JSON.stringify(lastTimestampValues);
window.__resetGpuHistory = () => { timestampHistory.length = 0; };

/** Wait until every shader variant the current view asks for is in use. */
async function variantsSettled() {
  for (let i = 0; i < 4; i++) {
    renderFrame();
    if (!sceneVariantsPending.size && i) return;
    await Promise.all([...sceneVariantsPending]);
  }
}

/** Replace the active ?dbg= pass list at run time: __dbgPasses('nosky', 'noglow'). */
window.__dbgPasses = (...names) => { debugPasses.length = 0; debugPasses.push(...names); };

/**
 * Benchmark the current view (needs ?perf=1): `frames` frames back to back with
 * the page's own loop held. Returns the minimum and median GPU time of the
 * scene pass and of the whole frame, and the CPU time of renderFrame(), in ms.
 */
window.__bench = async (frames = 24) => {
  frameLoopHeld = true;
  await variantsSettled();
  await gpuQueue.onSubmittedWorkDone();
  await new Promise((resolve) => setTimeout(resolve, 30));
  timestampHistory.length = 0;
  timestampTotalHistory.length = 0;
  const cpu = [];
  for (let i = 0; i < frames; i++) {
    const t0 = performance.now();
    renderFrame();
    cpu.push(performance.now() - t0);
    if (i % 3 === 2) await gpuQueue.onSubmittedWorkDone();
  }
  await gpuQueue.onSubmittedWorkDone();
  await new Promise((resolve) => setTimeout(resolve, 30));
  const stats = (list) => {
    const sorted = [...list].sort((a, b) => a - b);
    return { min: +(sorted[0] ?? 0).toFixed(3), med: +(sorted[sorted.length >> 1] ?? 0).toFixed(3) };
  };
  const out = { scene: stats(timestampHistory), total: stats(timestampTotalHistory), cpu: stats(cpu) };
  frameLoopHeld = false;
  return out;
};

/** The current view as a base64 PNG of the canvas at render resolution. */
window.__still = async () => {
  await variantsSettled();
  clock.animSeconds = 40; // clouds and lightning follow this clock: compare like with like
  renderFrame();
  renderFrame();
  const still = new OffscreenCanvas(renderWidth, renderHeight);
  still.getContext('2d').drawImage(canvas, 0, 0);
  const bytes = new Uint8Array(await (await still.convertToBlob()).arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(text);
};

window.__hiz = async () => {
  const slots = 2 + ringGroups.length;
  const read = device.createBuffer({
    size: slots * 16,
    usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
  });
  const encoder = device.createCommandEncoder();
  encoder.copyBufferToBuffer(beltIndirectBuffer, 0, read, 0, 16);
  encoder.copyBufferToBuffer(kuiperIndirectBuffer, 0, read, 16, 16);
  for (let i = 0; i < ringGroups.length; i++) {
    encoder.copyBufferToBuffer(ringGroups[i].indirectBuffer, 0, read, 32 + i * 16, 16);
  }
  gpuQueue.submit([encoder.finish()]);
  await read.mapAsync(GPUMapMode.READ);
  const values = Array.from(new Uint32Array(read.getMappedRange()));
  read.unmap();
  read.destroy();
  return JSON.stringify({
    valid: hiZValid,
    levels: hiZLevels,
    belt: values[1],
    kuiper: values[5],
    rings: ringGroups.map((group, i) => values[8 + i * 4 + 1]),
  });
};

window.__probes = () => JSON.stringify(PROBES.map((probe) => {
  const body = BODY.find((item) => item.id === probe.id);
  const parent = BODY[body.parent];
  const km = Math.hypot(
    body.pos[0] - parent.pos[0],
    body.pos[1] - parent.pos[1],
    body.pos[2] - parent.pos[2],
  ) * 6371;
  return {
    id: probe.id, mode: probe.mode,
    parentKm: Math.round(km), rAU: +body.rAU.toFixed(4),
  };
}));
window.__hist = () => (histogramStats ? JSON.stringify(histogramStats) : 'null');
// Photo-mode hooks for headless checks: __photoMode(on) enters/leaves photo
// mode; __photo() captures the still saveSnapshot() would download and
// resolves to its PNG as base64.
window.__photoMode = (on = true) => {
  if (!!on !== photoMode) togglePhotoMode();
  return JSON.stringify({ photoMode, photoFilter });
};
window.__photoFilter = (index = 1) => { photoFilter = index % 4; return photoFilter; };
window.__photo = async () => {
  const size = photoCaptureSize();
  const still = photoMode ? captureStill(size.width, size.height, size.supersample) : captureStill(renderWidth, renderHeight, 1);
  const blob = await new Promise((resolve) => still.toBlob(resolve));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(text);
};
/**
 * Render one frame and read the canvas back from the GPU, as base64 PNG. Unlike
 * __photo() it never goes through the compositor, so it also works on a software
 * adapter (SwiftShader) where drawImage() of the canvas comes back empty.
 */
window.__frame = async () => {
  const width = renderWidth, height = renderHeight;
  const rowBytes = Math.ceil(width * 4 / 256) * 256;
  const read = device.createBuffer({ size: rowBytes * height, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  frameLoopHeld = true;
  try {
    renderFrame();
    const encoder = device.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture: gpuContext.getCurrentTexture() }, { buffer: read, bytesPerRow: rowBytes }, [width, height, 1]);
    gpuQueue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
  } finally {
    frameLoopHeld = false;
  }
  const src = new Uint8Array(read.getMappedRange());
  const image = new ImageData(width, height);
  const bgra = canvasFormat.startsWith('bgra');
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * rowBytes + x * 4, o = (y * width + x) * 4;
      image.data[o] = src[i + (bgra ? 2 : 0)];
      image.data[o + 1] = src[i + 1];
      image.data[o + 2] = src[i + (bgra ? 0 : 2)];
      image.data[o + 3] = 255;
    }
  }
  read.unmap();
  read.destroy();
  const out = new OffscreenCanvas(width, height);
  out.getContext('2d').putImageData(image, 0, 0);
  const bytes = new Uint8Array(await (await out.convertToBlob({ type: 'image/png' })).arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(text);
};
window.__dbg = () => JSON.stringify({
  cam: [camera.x, camera.y, camera.z],
  glide: { ...glide }, orbitDrag, cinematic: cinematicOrbitTime, menuOpen,
  bake: surfaceBake.ready ? BODY[surfaceBake.body].id : (bakePipeline ? 'pending' : 'no-pipeline'),
  yaw: camera.yaw,
  pit: camera.pitch,
  near: NEAR,
  fov: fovDegrees,
  trueScale,
  sat: [BODY[6].pos[0], BODY[6].pos[1], BODY[6].pos[2]],
  satR: BODY[6].R,
  earth: [BODY[3].pos[0], BODY[3].pos[1], BODY[3].pos[2]],
  moon: (() => { const body = BODY.find((item) => item.id === 'moon'); return [body.pos[0], body.pos[1], body.pos[2]]; })(),
  moonR: BODY.find((item) => item.id === 'moon').R,
  earthR: BODY[3].R,
  sunAng: uniformFloats[30],
  ord0: [orbitPathData[0], orbitPathData[1], orbitPathData[2], orbitPathData[2044], orbitPathData[2045], orbitPathData[2046]],
  orbits,
  n: [drawCounts.opaque, drawCounts.glow, drawCounts.ring, drawCounts.caster],
  casters: Array.from(casterIndices.slice(0, drawCounts.caster), (index) => BODY[index].id),
  expo: exposure,
  phase: bodyPhaseAngle(),
  minimapVisible,
  sunVisible,
  infoVisible,
  photoMode,
  lang,
});

/** Besselian-equivalent eclipse prediction for a UT ISO date. */
window.__eclipsePredict = (iso) => {
  const day = (Date.parse(iso) - EPOCH) / 864e5;
  const greatest = findGreatestEclipse(day, 0.25);
  const local = eclipseLocal(greatest.day, greatest.latitude, greatest.longitude, { noHorizon: true });
  const contacts = eclipseContacts(greatest.day, greatest.latitude, greatest.longitude);
  return {
    day: greatest.day,
    utc: new Date(EPOCH + greatest.day * 864e5).toISOString(),
    latitude: greatest.latitude,
    longitude: greatest.longitude,
    magnitude: local.magnitude,
    obscuration: local.obscuration,
    duration: contacts.duration,
    distance: greatest.distance,
    total: local.total,
    annular: local.annular,
  };
};

/** Advance the simulation and render one frame (used by moving-TAA tests). */
window.__advanceSimulation = (days = 0.01) => {
  clock.simDays = clampSimulationDays(clock.simDays + days);
  updateWorld(clock.simDays);
  exposure = exposureTarget = computeExposureTarget();
  updateHud();
  renderFrame();
  return window.__info();
};

/** Complete Besselian-equivalent path table for a UT ISO date. */
window.__eclipsePath = (iso, stepMinutes = 2) => {
  const day = (Date.parse(iso) - EPOCH) / 864e5;
  return eclipsePathTable(day, stepMinutes, false);
};

/** Aim the camera for sky checks: __look(yaw, pitch, fovDeg[, x, y, z]); hides bodies' labels. */
window.__look = (yaw, pitch, fov = 50, x, y, z) => {
  travel = null;
  cinematicOrbitTime = 0;
  followFocus = false;
  if (x !== undefined) { camera.x = x; camera.y = y; camera.z = z; }
  camera.yaw = yaw; camera.pitch = pitch; camera.roll = 0;
  setFov(fov);
  updateCameraBasis();
  exposure = exposureTarget = computeExposureTarget();
  renderFrame();
  renderFrame();
  return window.__info();
};

/** Totality seen from the ground on the shadow axis: __eclipseView('2033-03-30T18:02Z', 0.5, 4, 1). */
window.__eclipseView = (iso, altitudeKm = 0.5, fov = 4, scaleSun = 1, pitchOffset = 0) => {
  window.__day(iso);
  sunRadiusScale = scaleSun ? tourTrueSunScale() : 1;
  updateWorld(clock.simDays);
  const axis = tourEclipseAxis();
  const earth = BODY[3];
  const lift = 1 + altitudeKm / 6371;
  camera.x = earth.pos[0] + axis.point[0] + axis.normal[0] * (lift - 1) * earth.R;
  camera.y = earth.pos[1] + axis.point[1] + axis.normal[1] * (lift - 1) * earth.R;
  camera.z = earth.pos[2] + axis.point[2] + axis.normal[2] * (lift - 1) * earth.R;
  focus = 3;
  const s = BODY[0].pos;
  const dx = s[0] - camera.x, dy = s[1] - camera.y, dz = s[2] - camera.z;
  const out = window.__look(atan2(dy, dx), atan2(dz, hypot(dx, dy)) + pitchOffset, fov);
  return JSON.stringify({ miss: axis.miss, sunScale: sunRadiusScale, info: out });
};

/** Set the simulation date for checks: __day('2026-07-15T12:00:00Z'). */
window.__day = (iso) => {
  clock.simDays = (Date.parse(iso) - EPOCH) / 864e5;
  worldNeedsUpdate = true;
  updateWorldIfNeeded();
  renderFrame();
  return clock.simDays;
};

/** Set the shader animation clock (lightning, aurora, meteors), frozen in shot mode. */
window.__anim = (seconds) => {
  clock.animSeconds = seconds;
  renderFrame();
  return seconds;
};

/** Light-time delays from the camera, in minutes: __light(). */
window.__light = () => {
  updateWorld(clock.simDays, camera);
  const out = {};
  for (let i = 1; i < BODY.length; i++) if (BODY[i].el) out[BODY[i].id] = +(lightDelay[i] * 1440).toFixed(2);
  return JSON.stringify(out);
};

/** Apparent magnitudes of the unresolved worlds from the camera: __mags(). */
window.__mags = () => {
  const obs = observerPositionAU(camera, new Float64Array(3));
  const out = {};
  const at = [0, 0, 0];
  for (let i = 1; i < BODY.length; i++) {
    const b = BODY[i];
    if (b.probe || b.comet) continue;
    const home = b.orbit ? BODY[b.parent] : b;
    if (!home.au) continue;
    for (let a = 0; a < 3; a++) at[a] = home.au[a] + (b.pos[a] - home.pos[a]) / AU_IN_EARTH_RADII;
    out[b.id] = +apparentMagnitude(b, at, obs).toFixed(2);
  }
  return JSON.stringify(out);
};

/**
 * Place the camera in a world's sun-aligned frame, in its radii:
 * __place('saturn', a, b, c) puts it at a·sunward + b·sideways + c·pole (c on
 * the lit ring face when positive), then optionally looks at `lookId`.
 */
window.__place = (id, a, b, c, lookId = id, fov = 50, dyaw = 0, dpitch = 0) => {
  const index = BODY.findIndex((body) => body.id === id);
  const body = BODY[index];
  const sunward = sunwardDirection(body);
  const pole = bodyPole(body);
  const { sunwardInPlane, sideways } = equatorialPoseBasis(sunward, pole);
  const litSide = (sunward[0] * pole[0] + sunward[1] * pole[1] + sunward[2] * pole[2]) < 0 ? -1 : 1;
  focus = index;
  const at = [0, 1, 2].map((k) => body.pos[k] + body.R * (a * sunwardInPlane[k] + b * sideways[k] + c * litSide * pole[k]));
  camera.x = at[0]; camera.y = at[1]; camera.z = at[2];
  return window.__lookAt(lookId, fov, dyaw, dpitch);
};

/**
 * Close-ups of Saturn's rings: __ring(r, h, dr, da, dh, fov) puts the camera at
 * radius r and height h over the sunlit face (negative = unlit face) and looks
 * at the point displaced by dr outward, da along the orbit and dh from the
 * plane, all in planet radii. `angle` turns the spot away from noon.
 */
window.__ring = (r, h, dr = 0, da = 0, dh = 0, fov = 50, angle = 0) => {
  const index = SATURN_INDEX;
  const body = BODY[index];
  const pole = bodyPole(body);
  const sunward = sunwardDirection(body);
  const { sunwardInPlane, sideways } = equatorialPoseBasis(sunward, pole);
  const litSide = (sunward[0] * pole[0] + sunward[1] * pole[1] + sunward[2] * pole[2]) < 0 ? -1 : 1;
  const at = (out, along, up) => [0, 1, 2].map((k) => body.pos[k] + body.R * (
    sunwardInPlane[k] * (out * cos(angle) - along * sin(angle)) + sideways[k] * (out * sin(angle) + along * cos(angle)) + pole[k] * litSide * up));
  focus = index;
  travel = null;
  orbits = false;
  settleWorldForTeleport();
  lookAt(...at(r, 0, h), ...at(r + dr, da, dh));
  lastFocusIndex = index;
  for (let k = 0; k < 3; k++) lastFocusPosition[k] = body.pos[k];
  setFov(fov);
  updateCameraBasis();
  exposure = exposureTarget = computeExposureTarget();
};

/** Where the camera->Sun line crosses Saturn's ring plane, and what the glare scale makes of it. */
window.__sunRing = () => {
  const b = BODY.find((x) => x.id === 'saturn');
  const sd = hypot(camera.x, camera.y, camera.z);
  const d = [-camera.x / sd, -camera.y / sd, -camera.z / sd];
  const m = b.mat;
  const o = [camera.x - b.pos[0], camera.y - b.pos[1], camera.z - b.pos[2]];
  const ro = [0, 1, 2].map((k) => m[k] * o[0] + m[k + 3] * o[1] + m[k + 6] * o[2]);
  const rd = [0, 1, 2].map((k) => m[k] * d[0] + m[k + 3] * d[1] + m[k + 6] * d[2]);
  const t = -ro[2] / rd[2];
  const radius = b.axes ? b.axes[0] : b.R;
  const r = Math.hypot(ro[0] + rd[0] * t, ro[1] + rd[1] * t) / radius;
  return JSON.stringify({ t: t / radius, r, rdz: rd[2], glare: sunGlareScale, visible: sunVisible, axes: b.axes, R: b.R });
};

/** Sun disc visibility measured on the GPU (W_SUNVIS) and the CPU factors: __sunVis(). */
window.__sunVis = async () => {
  const staging = device.createBuffer({ size: 16, usage: BUFFER_USAGE.MAP_READ | BUFFER_USAGE.COPY_DST });
  const encoder = device.createCommandEncoder();
  encoder.copyBufferToBuffer(sunVisBuffer, 0, staging, 0, 16);
  gpuQueue.submit([encoder.finish()]);
  await staging.mapAsync(GPUMapMode.READ);
  const gpu = new Float32Array(staging.getMappedRange().slice(0))[0];
  staging.unmap();
  staging.destroy();
  return JSON.stringify({ gpu, bodies: sunBodyOcclusion, ring: sunRingFactor, measured: sunMeasureThisFrame, glare: Math.min(gpu, sunBodyOcclusion) * sunRingFactor });
};

/** Look from the camera toward a world: __lookAt('jupiter', 20). */
window.__lookAt = (id, fov = 30, dyaw = 0, dpitch = 0) => {
  const b = BODY.find((x) => x.id === id);
  const dx = b.pos[0] - camera.x, dy = b.pos[1] - camera.y, dz = b.pos[2] - camera.z;
  return window.__look(atan2(dy, dx) + dyaw, atan2(dz, hypot(dx, dy)) + dpitch, fov);
};

/** State of a body for checks: __body('halley'). */
window.__body = (id) => {
  const b = BODY.find((x) => x.id === id);
  return JSON.stringify({ rAU: b.rAU, flux: b.flux, R: b.R, pos: Array.from(b.pos) });
};

/**
 * Headless verification of a fly-to: snap to `fromId`, fly to `toId` with a
 * fixed step and report the worst turn rate (°/s), the worst jump in speed
 * between steps, the closest approach to any surface (in that body's radii)
 * and the duration. With `frames`, also the samples [t, distance/R, °/s];
 * with `until`, stop there and leave the camera mid-flight (for a shot).
 */
window.__travel = (fromId, toId, step = 1 / 60, frames = false, until = Infinity) => {
  stopTour();
  freeView = false;
  followFocus = true;
  const from = BODY.findIndex((b) => b.id === fromId);
  const to = BODY.findIndex((b) => b.id === toId);
  if (from < 0 || to < 0) return null;
  focus = from;
  snapPose(from);
  updateCameraBasis();
  // the fly-to itself, even where reduced motion would snap
  focus = to;
  eventLook = -1;
  createTravel(to, null);
  const out = { dur: travel.dur, maxTurn: 0, maxAccel: 0, minClear: Infinity, minClearBody: '', samples: [] };
  let pf = [camera.forwardX, camera.forwardY, camera.forwardZ];
  let pp = [camera.x, camera.y, camera.z];
  let pv = null;
  for (let i = 0; i < 2000 && travel && i * step < until; i++) {
    updateTravelCamera(step);
    updateCameraBasis();
    const f = [camera.forwardX, camera.forwardY, camera.forwardZ];
    const turn = Math.acos(clamp(f[0] * pf[0] + f[1] * pf[1] + f[2] * pf[2], -1, 1)) / DEG / step;
    out.maxTurn = max(out.maxTurn, turn);
    const v = hypot(camera.x - pp[0], camera.y - pp[1], camera.z - pp[2]) / step;
    // log speed change per second, a jerk shows up as a spike
    if (pv !== null && pv > 0 && v > 0) out.maxAccel = max(out.maxAccel, abs(Math.log(v / pv)) / step);
    for (const b of BODY) {
      const c = (hypot(camera.x - b.pos[0], camera.y - b.pos[1], camera.z - b.pos[2]) - b.R) / b.R;
      if (c < out.minClear && b !== BODY[to]) { out.minClear = c; out.minClearBody = b.id; }
    }
    const target = BODY[to];
    if (frames && i % 6 === 0) out.samples.push([+(i * step).toFixed(2), +(hypot(camera.x - target.pos[0], camera.y - target.pos[1], camera.z - target.pos[2]) / target.R).toFixed(2), +turn.toFixed(1)]);
    pf = f; pp = [camera.x, camera.y, camera.z]; pv = v;
  }
  if (until < Infinity) { renderFrame(); renderFrame(); }
  out.maxTurn = +out.maxTurn.toFixed(1);
  out.maxAccel = +out.maxAccel.toFixed(2);
  out.minClear = +out.minClear.toFixed(2);
  return out;
};
