// ============================================================================
// tour.js — the cinematic tour: a scripted sequence of camera shots.
//
// Each shot is anchored to one body. Its camera keys are spherical
// coordinates in a body-centred frame — azimuth from the sunward direction
// (or from the direction to another body, `toward`), elevation over the
// body's equator, distance in body radii — and are interpolated with a
// Catmull-Rom spline on an eased clock, so every move starts and lands
// softly. Shots cut through black with a letterbox, a title card and a
// caption; each one has its own time rate (and optionally its own date) so
// clouds drift, moons slide and the finale shows the planets circling.
// ============================================================================

const TOUR_FADE = 0.85;

/**
 * Key fields (all optional except where a shot needs them):
 *   az, el   radians in the shot frame      d     distance / body radius
 *   fov      degrees                        w     look blend toward `look`
 *   ax, ay   aim offsets (yaw, pitch) in radians, for composition
 */
const TOUR_SHOTS = [
  {
    body: 'sun', dur: 13, speed: 1 / 24, ecliptic: true,
    kicker: 'Our star · 1.39 million km across', title: 'The Sun',
    text: 'Every second the Sun turns four million tonnes of matter into light. Its granules, sunspots and prominences follow the real eleven-year cycle.',
    keys: [{ az: 0.55, el: 0.22, d: 5.2, fov: 46 }, { az: 0.80, el: 0.12, d: 3.6, fov: 42 }, { az: 0.98, el: 0.05, d: 2.7, fov: 38 }],
  },
  {
    body: 'mercury', dur: 11, speed: 1 / 24,
    kicker: 'Closest to the Sun · 0.39 AU', title: 'Mercury',
    text: 'A scorched, cratered world where one solar day lasts 176 Earth days — longer than its year.',
    keys: [{ az: 1.30, el: 0.30, d: 3.4, fov: 44 }, { az: 1.10, el: 0.18, d: 2.2, fov: 40 }],
  },
  {
    body: 'venus', dur: 11, speed: 1 / 24,
    kicker: 'Earth’s veiled twin', title: 'Venus',
    text: 'Sulfuric-acid clouds reflect three quarters of the sunlight. Beneath them the ground bakes at 465 °C under ninety times our air pressure.',
    keys: [{ az: 2.05, el: 0.24, d: 3.6, fov: 44 }, { az: 1.70, el: 0.12, d: 2.5, fov: 40 }],
  },
  {
    body: 'earth', dur: 14, speed: 1 / 72,
    kicker: 'Home · 1 AU', title: 'Earth',
    text: 'The only world known to carry life. Oceans glint, clouds drift and the terminator slides across real coastlines.',
    keys: [{ az: 0.35, el: 0.30, d: 3.9, fov: 44 }, { az: 0.85, el: 0.20, d: 2.6, fov: 40 }, { az: 1.32, el: 0.12, d: 1.75, fov: 38 }],
  },
  {
    body: 'earth', dur: 13, speed: 1 / 96,
    kicker: 'Night side', title: 'City lights',
    text: 'Cities trace the coastlines while the aurora flickers over the poles. A blue line of air, barely 100 km thick, is all that separates us from space.',
    keys: [{ az: 2.30, el: 0.40, d: 3.2, fov: 42 }, { az: 2.10, el: 0.30, d: 2.6, fov: 40 }, { az: 1.92, el: 0.22, d: 2.2, fov: 38 }],
  },
  {
    // Camera low over the sunlit side of the Moon, sliding toward the
    // Earth-facing hemisphere: the Earth climbs over the limb. The date is the
    // next one on which the Earth, seen from the Moon, is a gibbous disc, so
    // the ground below has the Sun ~40 degrees up.
    body: 'moon', dur: 15, speed: 1 / 1440, toward: 'earth', look: 'earth', earthPhase: 50, sunSide: true, level: 'surface',
    kicker: 'Over the lunar horizon', title: 'Earthrise',
    text: 'Apollo 8 saw this on Christmas Eve 1968: the Earth rising over the grey limb of the Moon as the spacecraft rounded its far side.',
    keys: [{ az: 2.02, el: 0.05, d: 1.08, fov: 34, w: 0.80 }, { az: 1.90, el: 0.05, d: 1.08, fov: 32, w: 0.82 }, { az: 1.78, el: 0.05, d: 1.08, fov: 30, w: 0.85 }],
  },
  {
    body: 'mars', dur: 13, speed: 1 / 96,
    kicker: 'The red planet · 1.52 AU', title: 'Mars',
    text: 'Iron-oxide dust, ice caps of water and carbon dioxide, and Valles Marineris — a canyon system as long as the United States is wide.',
    keys: [{ az: 0.30, el: 0.40, d: 3.6, fov: 44 }, { az: 0.75, el: 0.22, d: 2.2, fov: 40 }, { az: 1.10, el: 0.10, d: 1.45, fov: 38 }],
  },
  {
    body: 'jupiter', dur: 14, speed: 1 / 360,
    kicker: 'King of the planets · 5.2 AU', title: 'Jupiter',
    text: 'Eleven Earths would fit across it. The Great Red Spot is a storm wider than our planet that has raged for at least 190 years.',
    keys: [{ az: 0.25, el: 0.32, d: 4.6, fov: 44 }, { az: 0.60, el: 0.18, d: 2.6, fov: 40 }, { az: 0.95, el: 0.06, d: 1.55, fov: 36 }],
  },
  {
    body: 'io', dur: 12, speed: 1 / 360, toward: 'jupiter', look: 'jupiter',
    kicker: 'Moon of Jupiter', title: 'Io',
    text: 'Squeezed by Jupiter’s tides, Io is the most volcanic world known: hundreds of active vents repaint its sulfur plains.',
    keys: [{ az: 3.55, el: 0.18, d: 7.5, fov: 46, w: 0.28 }, { az: 3.30, el: 0.10, d: 4.6, fov: 44, w: 0.16 }],
  },
  {
    body: 'saturn', dur: 15, speed: 1 / 360, litRings: true, date: 10579.3,
    kicker: 'Lord of the rings · 9.5 AU', title: 'Saturn',
    text: 'Its rings span 280,000 km yet are only tens of metres thick: countless shards of water ice, from dust grains to house-sized boulders.',
    keys: [{ az: 0.15, el: 0.62, d: 6.0, fov: 46 }, { az: 0.70, el: 0.45, d: 4.4, fov: 42 }, { az: 1.25, el: 0.28, d: 3.3, fov: 40 }],
  },
  {
    body: 'saturn', dur: 14, speed: 1 / 1440, litRings: true, date: 10579.6, level: 'pole', levelAmount: 0.85,
    kicker: 'Skimming the A ring', title: 'Into the rings',
    text: 'Every fragment follows its own Keplerian orbit: the inner ones overtake the outer, and moonlets sweep clean the Encke and Keeler gaps.',
    keys: [{ az: 0.55, el: 0.30, d: 3.1, fov: 48 }, { az: 0.78, el: 0.10, d: 2.55, fov: 52 }, { az: 0.95, el: 0.012, d: 2.18, fov: 56 }],
  },
  {
    // Sun-aligned frame: az = PI is exactly anti-sunward, so the camera
    // slides into the planet's shadow and the Sun sets behind the limb.
    body: 'saturn', dur: 14, speed: 1 / 360, sunFrame: true, date: 10579,
    kicker: 'With the Sun behind the planet', title: 'Eclipse at Saturn',
    text: 'Backlit, the dusty rings glow by forward scattering and the night side shines in ringlight — a view only Cassini has seen.',
    keys: [{ az: PI - 0.34, el: 0.10, d: 5.6, fov: 48 }, { az: PI - 0.20, el: 0.06, d: 4.6, fov: 46 }, { az: PI - 0.10, el: 0.04, d: 4.1, fov: 44 }],
  },
  {
    body: 'uranus', dur: 12, speed: 1 / 360,
    kicker: 'The tilted giant · 19 AU', title: 'Uranus',
    text: 'Knocked onto its side by an ancient collision, Uranus spends 42 years with each pole facing the Sun.',
    keys: [{ az: 0.40, el: 0.35, d: 4.8, fov: 44 }, { az: 0.95, el: 0.22, d: 3.0, fov: 40 }],
  },
  {
    body: 'neptune', dur: 12, speed: 1 / 360,
    kicker: 'The windiest world · 30 AU', title: 'Neptune',
    text: 'Sunlight here is 900 times fainter than at Earth, yet its methane-blue clouds race at 2,000 km/h.',
    keys: [{ az: 3.95, el: 0.30, d: 4.2, fov: 44 }, { az: 3.45, el: 0.16, d: 2.8, fov: 40 }],
  },
  {
    // Sputnik Planitia (20 N, 180 E) turned toward a low morning Sun.
    body: 'pluto', dur: 12, speed: 1 / 96, facing: [180, 20, 0.55],
    kicker: 'Beyond Neptune · 35 AU', title: 'Pluto',
    text: 'A heart-shaped glacier of nitrogen ice a thousand kilometres wide, and a moon so large that the two circle a point in empty space.',
    keys: [{ az: -0.45, el: 0.45, d: 4.6, fov: 44 }, { az: 0.05, el: 0.30, d: 2.6, fov: 40 }],
  },
  {
    body: 'sun', dur: 17, speed: 30, ecliptic: true, system: true, orbits: true,
    kicker: 'Eight planets · five dwarfs · dozens of moons', title: 'The Solar System',
    text: 'Every world is moving on its real orbit as you watch, a year every twelve seconds. Now the controls are yours.',
    keys: [{ az: 0.9, el: 0.10, d: 0.10, fov: 50 }, { az: 1.6, el: 0.45, d: 0.55, fov: 50 }, { az: 2.3, el: 0.95, d: 1.35, fov: 50 }],
  },
];

const TOUR_DEFAULT_KEY = { az: 0.8, el: 0.2, d: 4, fov: 45, w: 0, ax: 0, ay: 0 };

/** Catmull-Rom through evenly spaced keys; `log` interpolates in log space. */
function tourSample(keys, field, u, log) {
  const value = (i) => {
    const key = keys[clamp(i, 0, keys.length - 1)];
    const v = key[field] ?? TOUR_DEFAULT_KEY[field];
    return log ? Math.log(v) : v;
  };
  if (keys.length === 1) return log ? Math.exp(value(0)) : value(0);
  const s = clamp(u, 0, 1) * (keys.length - 1);
  const i = Math.min(Math.floor(s), keys.length - 2);
  const f = s - i;
  const p0 = value(i - 1), p1 = value(i), p2 = value(i + 1), p3 = value(i + 2);
  const r = 0.5 * (2 * p1 + (p2 - p0) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f
    + (3 * p1 - p0 - 3 * p2 + p3) * f * f * f);
  return log ? Math.exp(r) : r;
}

/** Eased shot clock: mostly smootherstep, with a little linear motion left at the cuts. */
function tourEase(u) {
  const x = clamp(u, 0, 1);
  const smoother = x * x * x * (x * (x * 6 - 15) + 10);
  return mix(x, smoother, 0.7);
}

const tourBodyIndex = (id) => BODY.findIndex((body) => body.id === id);

/** Positions of every body at `days` (the tour jumps the clock between shots). */
function tourSetDay(days) {
  clock.simDays = clampSimulationDays(days);
  updateWorld(clock.simDays);
  lastSimulatedDay = clock.simDays;
  worldNeedsUpdate = false;
}

/**
 * First day within one lunation of `start` on which the Earth, seen from the
 * Moon, has the requested phase angle (degrees; 0 = full Earth).
 */
function tourEarthPhaseDay(start, phaseDegrees) {
  const earth = BODY[3];
  const moon = BODY[tourBodyIndex('moon')];
  let best = start;
  let bestError = Infinity;
  for (let step = 0; step < 120; step++) {
    const day = start + step * 0.25;
    tourSetDay(day);
    const sx = -earth.pos[0], sy = -earth.pos[1], sz = -earth.pos[2];
    const mx = moon.pos[0] - earth.pos[0], my = moon.pos[1] - earth.pos[1], mz = moon.pos[2] - earth.pos[2];
    const cosine = (sx * mx + sy * my + sz * mz) / (hypot(sx, sy, sz) * hypot(mx, my, mz) || 1);
    const error = abs(Math.acos(clamp(cosine, -1, 1)) / DEG - phaseDegrees);
    if (error < bestError) { bestError = error; best = day; }
  }
  return best;
}

/** Signed angle, about the pole, from the sunward direction to a surface feature. */
function tourFeatureAngle(body, lon, lat) {
  const feature = featureWorldDirection(body, lon * DEG, lat * DEG);
  const { sunwardInPlane, sideways } = equatorialPoseBasis(sunwardDirection(body), bodyPole(body));
  return atan2(
    feature[0] * sideways[0] + feature[1] * sideways[1] + feature[2] * sideways[2],
    feature[0] * sunwardInPlane[0] + feature[1] * sunwardInPlane[1] + feature[2] * sunwardInPlane[2],
  );
}

/** Next day on which a surface feature sits `angle` radians from the subsolar meridian. */
function tourFacingDay(start, body, [lon, lat, angle]) {
  tourSetDay(start);
  const period = body.spin;
  if (!period) return start;
  const omega = TAU / period; // negative for retrograde rotators
  let wait = (angle - tourFeatureAngle(body, lon, lat)) / omega;
  wait = ((wait % abs(period)) + abs(period)) % abs(period);
  return start + wait;
}

/** Begin (or restart) the cinematic tour from the first shot. */
function startTour() {
  if (!TOUR_SHOTS.every((shot) => tourBodyIndex(shot.body) >= 0)) return;
  travel = null;
  cinematicOrbitTime = 0;
  orbitDrag = null;
  releaseMovementKeys();
  tour = {
    index: -1, t: 0, total: 0, startDays: 0,
    saved: {
      days: clock.simDays, speedIndex, orbits, labels, fov: fovDegrees, followFocus, minimapVisible,
    },
  };
  infoVisible = false;
  openPopover(null);
  enterTourShot(0);
  applyBodyClass();
  playUiTone(523, 0.03);
  announceSr(T('srTourStart'));
}

/** Leave the tour, restoring the user's clock and view toggles. */
function stopTour(completed = false) {
  if (!tour) return;
  const saved = tour.saved;
  tour = null;
  clock.simDays = saved.days;
  worldNeedsUpdate = true;
  setSpeed(saved.speedIndex);
  orbits = saved.orbits;
  labels = saved.labels;
  minimapVisible = saved.minimapVisible;
  followFocus = true;
  setFov(saved.fov);
  // The camera keeps its last framing: resync the follow bookkeeping so the
  // clock jump back to the user's date carries the camera with the body.
  lastFocusIndex = focus;
  lastFocusPosition[0] = BODY[focus].pos[0];
  lastFocusPosition[1] = BODY[focus].pos[1];
  lastFocusPosition[2] = BODY[focus].pos[2];
  camera.roll = 0;
  $('fade').style.opacity = '0';
  $('cap').className = '';
  applyBodyClass();
  if (completed) {
    playUiTone(392, 0.03);
    announceSr(T('srTourEnd'));
    showToast(T('tourEnd'), 3200);
  }
  updateHud();
}

function toggleTour() {
  if (tour) stopTour();
  else startTour();
}

/** Jump to shot `index` (clamped); past the last shot the tour completes. */
function enterTourShot(index) {
  if (!tour) return;
  if (index >= TOUR_SHOTS.length) { stopTour(true); return; }
  tour.index = max(0, index);
  tour.t = 0;
  const shot = TOUR_SHOTS[tour.index];
  focus = tourBodyIndex(shot.body);
  let start = shot.date ?? tour.saved.days;
  if (shot.earthPhase != null) start = tourEarthPhaseDay(start, shot.earthPhase);
  if (shot.facing) start = tourFacingDay(start, BODY[focus], shot.facing);
  tour.startDays = start;
  tourSetDay(start);
  orbits = !!shot.orbits;
  $('capk').textContent = shot.kicker;
  $('capt').textContent = shot.title;
  $('capp').textContent = shot.text;
  $('cap').className = '';
  if (tour.index > 0) {
    playUiTone(659, 0.018);
    announceSr(T('srTourStop').replace('{name}', shot.title));
  }
}

function skipTourShot(delta) {
  if (!tour) return;
  enterTourShot(clamp(tour.index + delta, 0, TOUR_SHOTS.length));
}

/** Advance the tour clock (before the world update, so the camera sees this frame's bodies). */
function advanceTourClock(dt) {
  if (!tour || headlessMode) return;
  const shot = TOUR_SHOTS[tour.index];
  tour.t += dt;
  if (tour.t >= shot.dur) {
    enterTourShot(tour.index + 1);
    if (!tour) return;
  }
  const current = TOUR_SHOTS[tour.index];
  clock.simDays = clampSimulationDays(tour.startDays + tour.t * current.speed);
}

/** Shot frame: reference axis (sunward or toward a body) and pole. */
function tourFrame(body, shot) {
  let reference;
  if (shot.toward) {
    const other = BODY[tourBodyIndex(shot.toward)];
    const dx = other.pos[0] - body.pos[0], dy = other.pos[1] - body.pos[1], dz = other.pos[2] - body.pos[2];
    const length = hypot(dx, dy, dz) || 1;
    reference = [dx / length, dy / length, dz / length];
  } else if (shot.ecliptic) {
    // The Sun has no sunward direction: frame it from Earth's side instead.
    const earth = BODY[3];
    const length = hypot(earth.pos[0], earth.pos[1], earth.pos[2]) || 1;
    reference = [earth.pos[0] / length, earth.pos[1] / length, earth.pos[2] / length];
  } else {
    reference = sunwardDirection(body);
  }
  let pole = shot.ecliptic ? [0, 0, 1] : bodyPole(body);
  if (shot.sunFrame) {
    // Tilt the frame's equator to contain the Sun: az = PI is then exactly
    // anti-sunward whatever the season.
    const along = pole[0] * reference[0] + pole[1] * reference[1] + pole[2] * reference[2];
    const px = pole[0] - reference[0] * along, py = pole[1] - reference[1] * along, pz = pole[2] - reference[2] * along;
    const length = hypot(px, py, pz) || 1;
    pole = [px / length, py / length, pz / length];
  }
  return { ...equatorialPoseBasis(reference, pole), pole };
}

/** Place the camera for the current shot; returns true while the tour owns the camera. */
function updateTourCamera() {
  if (!tour) return false;
  const shot = TOUR_SHOTS[tour.index];
  const body = BODY[focus];
  const u = tourEase(tour.t / shot.dur);
  const keys = shot.keys;
  const az = tourSample(keys, 'az', u) + (shot.facing ? shot.facing[2] : 0);
  let el = tourSample(keys, 'el', u);
  if (shot.litRings) {
    // Look at the sunlit face of the rings, whichever side the season lights.
    const sun = sunwardDirection(body);
    const pole = bodyPole(body);
    if (sun[0] * pole[0] + sun[1] * pole[1] + sun[2] * pole[2] < 0) el = -el;
  }
  let distance = tourSample(keys, 'd', u, true);
  // The finale is framed in units of Neptune's orbit, in either scale mode.
  distance *= shot.system ? compressHeliocentricRadius(30.1) : body.R;

  const { sunwardInPlane, sideways, pole } = tourFrame(body, shot);
  let sideSign = 1;
  if (shot.sunSide) {
    // Mirror the shot onto whichever side of the frame the Sun is on.
    const sun = sunwardDirection(body);
    sideSign = sun[0] * sideways[0] + sun[1] * sideways[1] + sun[2] * sideways[2] < 0 ? -1 : 1;
  }
  const ce = cos(el), se = sin(el), ca = cos(az), sa = sin(az) * sideSign;
  const dx = (sunwardInPlane[0] * ca + sideways[0] * sa) * ce + pole[0] * se;
  const dy = (sunwardInPlane[1] * ca + sideways[1] * sa) * ce + pole[1] * se;
  const dz = (sunwardInPlane[2] * ca + sideways[2] * sa) * ce + pole[2] * se;
  camera.x = body.pos[0] + dx * distance;
  camera.y = body.pos[1] + dy * distance;
  camera.z = body.pos[2] + dz * distance;
  camera.upside = 1;

  // Look at the body, optionally swung toward a second body (Earth over the
  // lunar horizon, Jupiter behind Io).
  let lx = body.pos[0] - camera.x, ly = body.pos[1] - camera.y, lz = body.pos[2] - camera.z;
  let length = hypot(lx, ly, lz) || 1;
  lx /= length; ly /= length; lz /= length;
  if (shot.look) {
    const other = BODY[tourBodyIndex(shot.look)];
    let ox = other.pos[0] - camera.x, oy = other.pos[1] - camera.y, oz = other.pos[2] - camera.z;
    const otherLength = hypot(ox, oy, oz) || 1;
    const w = tourSample(keys, 'w', u);
    lx = mix(lx, ox / otherLength, w); ly = mix(ly, oy / otherLength, w); lz = mix(lz, oz / otherLength, w);
    length = hypot(lx, ly, lz) || 1;
    lx /= length; ly /= length; lz /= length;
  }
  camera.yaw = atan2(ly, lx) + tourSample(keys, 'ax', u);
  camera.pitch = clamp(atan2(lz, hypot(lx, ly)) + tourSample(keys, 'ay', u), -1.5, 1.5);
  camera.velocityX = camera.velocityY = camera.velocityZ = 0;
  camera.roll = 0;
  if (shot.level) {
    // Level the horizon: roll so the local vertical (away from the body
    // centre, or along the ring-plane normal) points up the screen.
    updateCameraBasis();
    let vx = camera.x - body.pos[0], vy = camera.y - body.pos[1], vz = camera.z - body.pos[2];
    if (shot.level === 'pole') {
      const p = bodyPole(body);
      const side = vx * p[0] + vy * p[1] + vz * p[2] >= 0 ? 1 : -1;
      vx = p[0] * side; vy = p[1] * side; vz = p[2] * side;
    }
    const along = vx * camera.forwardX + vy * camera.forwardY + vz * camera.forwardZ;
    vx -= camera.forwardX * along; vy -= camera.forwardY * along; vz -= camera.forwardZ * along;
    camera.roll = atan2(-(vx * camera.rightX + vy * camera.rightY + vz * camera.rightZ),
      vx * camera.upX + vy * camera.upY + vz * camera.upZ) * (shot.levelAmount ?? 1);
  }
  setFov(tourSample(keys, 'fov', u));
  pushCameraOutOfBodies(1.01, false);

  // Fades, caption and progress.
  const fadeIn = tour.index === 0 ? TOUR_FADE * 2 : TOUR_FADE;
  const fade = max(1 - tour.t / fadeIn, (tour.t - (shot.dur - TOUR_FADE)) / TOUR_FADE);
  $('fade').style.opacity = String(clamp(fade, 0, 1));
  const captionOn = tour.t > 1.1 && tour.t < shot.dur - 1.7;
  const captionClass = captionOn ? 'on' : '';
  if ($('cap').className !== captionClass) $('cap').className = captionClass;
  const elapsed = TOUR_SHOTS.slice(0, tour.index).reduce((sum, s) => sum + s.dur, 0) + tour.t;
  const total = TOUR_SHOTS.reduce((sum, s) => sum + s.dur, 0);
  $('tourbar').style.width = `${(100 * elapsed / total).toFixed(2)}%`;
  return true;
}
