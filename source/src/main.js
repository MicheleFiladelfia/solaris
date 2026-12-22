// ============================================================================
// main.js — composition root: boot sequence and the frame loop.
// Everything else lives in a focused module; this file wires them together.
// ============================================================================

// ---------------------------------------------------------------------------
// Frame loop
// ---------------------------------------------------------------------------
let lastFrameTime = 0;
/** Set by window.__bench() so the page's own frames do not mix with the measured ones. */
let frameLoopHeld = false;

// Telemetry counters.
let fps = 0;
let fpsFrames = 0;
let fpsSeconds = 0;
let adaptiveSeconds = 0;
let adaptiveFrames = 0;
let adaptiveCooldown = 0;
let adaptiveSamples = [];
let detailSeconds = 0;
let detailFrames = 0;
let detailCooldown = 0;
let orbitEpochDays = 0;

/**
 * Re-sample heliocentric paths when the clock has moved far from their epoch.
 * At year-per-second rates the epoch is crossed every second, so the paths use
 * the cheap Keplerian form and are refined once time slows down again.
 */
let orbitPathsFast = false;
function refreshOrbitEpochIfNeeded() {
  // A cut of the tour may jump decades: the exact rebuild (~0.15 s) would freeze it.
  const jump = !!tour && (orbitPathsFast || abs(clock.simDays - orbitEpochDays) >= 3650);
  const fast = abs(simulationSpeed) > 250 || jump;
  const stale = abs(clock.simDays - orbitEpochDays) >= (fast && !jump ? 7300 : 3650);
  if (!stale && !(orbitPathsFast && !fast)) return;
  orbitEpochDays = clock.simDays;
  orbitPathsFast = fast;
  orbitPathData = buildHeliocentricOrbitPaths(orbitEpochDays, fast);
  gpuQueue.writeBuffer(orbitPathBuffer, 0, orbitPathData);
}

/** Recompute the world only when the simulation clock actually moved. */
function updateWorldIfNeeded() {
  refreshOrbitEpochIfNeeded();
  if (!worldNeedsUpdate && clock.simDays === lastSimulatedDay && !lightObserverMoved(camera)) return;
  updateWorld(clock.simDays, camera);
  lastSimulatedDay = clock.simDays;
  worldNeedsUpdate = false;
}

/**
 * Translate the camera with the focused body. This is what makes close-range
 * navigation stable while a planet moves around its orbit.
 */
function followFocusedBody() {
  const body = BODY[focus];

  if (!followFocus) {
    lastFocusIndex = focus;
    lastFocusPosition[0] = body.pos[0];
    lastFocusPosition[1] = body.pos[1];
    lastFocusPosition[2] = body.pos[2];
    return;
  }

  if (focus !== lastFocusIndex) {
    lastFocusIndex = focus;
    lastFocusPosition[0] = body.pos[0];
    lastFocusPosition[1] = body.pos[1];
    lastFocusPosition[2] = body.pos[2];
  }

  const dx = body.pos[0] - lastFocusPosition[0];
  const dy = body.pos[1] - lastFocusPosition[1];
  const dz = body.pos[2] - lastFocusPosition[2];
  lastFocusPosition[0] = body.pos[0];
  lastFocusPosition[1] = body.pos[1];
  lastFocusPosition[2] = body.pos[2];

  camera.x += dx;
  camera.y += dy;
  camera.z += dz;
  if (travel) {
    travel.sx += dx;
    travel.sy += dy;
    travel.sz += dz;
  }
}

function updateExposure(dt) {
  exposureTarget = tour ? tourExposureAt(tour.t) : computeExposureTarget();
  if (headlessMode) {
    exposure = exposureTarget;
    return;
  }
  // Adapt exposure in logarithmic (EV) space so transitions between outer and
  // inner planets never hang in a multi-second white-out.
  const safeCur = max(exposure, 1e-4);
  const safeTgt = max(exposureTarget, 1e-4);
  const smoothing = 1 - exp(-dt * 5.0);
  exposure = Math.pow(2, Math.log2(safeCur) + (Math.log2(safeTgt) - Math.log2(safeCur)) * smoothing);
}

/** Ambient audio follows the Sun, the camera speed, and the focused world. */
function updateSceneAudio() {
  const sunProximity = clamp(1 - hypot(camera.x, camera.y, camera.z) / 2600, 0, 1);
  const cameraSpeed = hypot(camera.velocityX, camera.velocityY, camera.velocityZ);
  const focusedKind = BODY[focus].kind;
  const isGiant = focusedKind >= 6 && focusedKind <= 9;
  updateAmbience(sunProximity, clamp(cameraSpeed / 120, 0, 1), isGiant, !!movement.warp, sonificationWeights());
}

const sonicVoices = { sun: 0, earth: 0, jupiter: 0, saturn: 0, plasma: 0, io: 0 };
const sonicIndex = {};
/** 1 within ~15 radii of a world, fading out by ~1,500 radii. */
function proximityWeight(id, near = 15, decades = 2) {
  const i = sonicIndex[id] ?? (sonicIndex[id] = BODY.findIndex((b) => b.id === id));
  if (i < 0) return 0;
  const b = BODY[i];
  const d = hypot(b.pos[0] - camera.x, b.pos[1] - camera.y, b.pos[2] - camera.z) / max(b.R, 1e-6);
  return clamp(1 - Math.log10(max(d, near) / near) / decades, 0, 1);
}
function sonificationWeights() {
  sonicVoices.sun = proximityWeight('sun', 3, 1.2);
  sonicVoices.earth = proximityWeight('earth');
  sonicVoices.jupiter = proximityWeight('jupiter');
  sonicVoices.saturn = proximityWeight('saturn');
  // Io-controlled decametric emission peaks near Io phases ~90 and ~240 deg
  const io = BODY[sonicIndex.io ?? (sonicIndex.io = BODY.findIndex((b) => b.id === 'io'))];
  const ioPhase = io ? (io.locked * 180 / PI + 360) % 360 : 0;
  sonicVoices.io = max(Math.exp(-(((ioPhase - 90) / 25) ** 2)), Math.exp(-(((ioPhase - 240) / 25) ** 2)));
  const r = hypot(camera.x, camera.y, camera.z);
  const au = trueScale ? r / AU_IN_EARTH_RADII : (r / ORBIT_SCALE) ** (1 / ORBIT_EXPONENT);
  sonicVoices.plasma = smoothstep(110, 160, au);
  return sonicVoices;
}

/**
 * Labels follow their worlds every frame (a 30 Hz refresh made them trail a
 * moving planet); the minimap does not need more than 15 Hz.
 */
function updatePeripheralUI() {
  if (menuOpen || photoMode || (tour && !tour.labels)) return;
  const now = performance.now();
  updateLabels();
  if (minimapVisible && (lastMinimapTime < 0 || now - lastMinimapTime > 66)) {
    drawMinimap();
  }
}

function updateTelemetry(dt) {
  clock.hudSeconds += dt;
  if (clock.hudSeconds > 0.25) {
    clock.hudSeconds = 0;
    updateHud();
  }

  if (!hud) return;
  fpsFrames++;
  fpsSeconds += dt;
  if (fpsSeconds <= 0.5) return;

  fps = fpsFrames / fpsSeconds;
  fpsFrames = 0;
  fpsSeconds = 0;
  info.textContent = `${fps.toFixed(0)} ${T('fps')} · ${(1000 / max(fps, 1)).toFixed(1)} ms\n`
    + `${renderWidth}×${renderHeight} (${(renderWidth * 100 / displayWidth) | 0}%) · `
    + `${BODY.length} ${T('worlds')}`
    + (perfMode ? `\nGPU ${gpuFrameMs.toFixed(2)} ms` : '');
}

/** Hold 60 fps by trimming shader octaves/particles before touching resolution. */
function updateDynamicDetail(dt) {
  if (headlessMode || !detailAdaptive || dt <= 0 || document.hidden) return;
  perfDetail += clamp(perfDetailTarget - perfDetail, -0.12 * dt, 0.12 * dt);
  detailCooldown = max(0, detailCooldown - dt);
  detailSeconds += dt;
  detailFrames++;
  if (detailSeconds <= 1.5) return;
  // During the tour quality only changes in the dark middle of a flight or at a
  // cut.
  if (!tourAdaptWindow()) return;
  // Prefer the GPU's own frame time: requestAnimationFrame also measures the
  // compositor, background throttling and CPU hitches the ladder cannot fix.
  const averageFrameSeconds = gpuFrameMs > 0 ? gpuFrameMs / 1000 : detailSeconds / max(detailFrames, 1);
  const detailFloor = native60Mode ? 0.3 : 0.6;
  if (averageFrameSeconds > 0.022 && perfDetailTarget > detailFloor && detailCooldown <= 0) {
    perfDetailTarget = max(detailFloor, perfDetailTarget - 0.1);
    detailCooldown = 2.0;
  } else if (averageFrameSeconds < 0.012 && perfDetailTarget < 1 && detailCooldown <= 0) {
    perfDetailTarget = min(1, perfDetailTarget + 0.05);
    detailCooldown = 8.0;
  }
  detailSeconds = 0;
  detailFrames = 0;
}

// Frame pacing over the last two seconds, against the display's own period.
const pacingMissed = new Float32Array(120);
const pacingIntervals = new Float32Array(120).fill(1 / 60);
const pacingSorted = new Float32Array(120);
let pacingIndex = 0;
let pacingLate = 0;
let displayPeriod = 1 / 60;

/** Forget the late frames of the past (they had a cause that is over). */
function resetFramePacing() {
  pacingMissed.fill(0);
  pacingLate = gpuBehind = 0;
}

/** Count the frames that missed a refresh (dt in seconds, unclamped). */
function trackFramePacing(dt) {
  if (dt <= 0.002 || dt > 0.25) return; // first frame, or a hidden tab
  pacingIndex = (pacingIndex + 1) % pacingMissed.length;
  pacingIntervals[pacingIndex] = dt;
  if (pacingIndex % 30 === 0) {
    // The refresh period is a short but common interval: after a freeze a
    // browser fires a few callbacks in a row, and taking the shortest one made
    // every punctual frame that followed look late. It may only creep up, so a
    // struggling GPU does not pass for a slower display.
    pacingSorted.set(pacingIntervals);
    pacingSorted.sort();
    displayPeriod = min(displayPeriod * 1.006, pacingSorted[24]);
  }
  const missed = dt > displayPeriod * 1.5 ? 1 : 0;
  pacingLate += missed - pacingMissed[pacingIndex];
  pacingMissed[pacingIndex] = missed;
}

// Work piles up on the GPU for several frames before the first one is dropped.
// Every eighth frame of the tour, time how long the queue takes to drain.
let gpuBehind = 0; // samples in a row with more than 2.5 refreshes of backlog
let gpuProbeBusy = false;
let gpuProbeFrame = 0;
function probeGpuBacklog() {
  if (!tour) { gpuBehind = 0; return; }
  if (gpuProbeBusy || gpuProbeFrame++ % 8) return;
  gpuProbeBusy = true;
  const submitted = performance.now();
  gpuQueue.onSubmittedWorkDone().then(() => {
    gpuBehind = performance.now() - submitted > displayPeriod * 2500 ? gpuBehind + 1 : 0;
    gpuProbeBusy = false;
  }).catch(() => { gpuProbeBusy = false; });
}

/**
 * Resolution of the tour. A glide shows every dropped frame and the average
 * rate hardly notices, so the tour does not wait for it. Costly shots declare
 * their share of the pixels (`px` in TOUR_KEYS), taken up under a cut or in the
 * middle of a flight. When work still piles up or frames are late the picture
 * softens at once, and recovers step by step under later cuts and flights.
 * Shader detail is left alone: at 60% it saves 5% of a frame, half the pixels
 * save half of it.
 */
const tourPace = { relief: 1, wait: 0, calm: 0 };
function updateTourResolution(dt) {
  if (!tour) {
    if (tourPixels !== 1) { tourPixels = tourPace.relief = 1; resizeRenderer(true); }
    return;
  }
  if (!tourAdaptive || document.hidden) return;
  tourPace.wait -= dt;
  tourPace.calm += dt;
  const struggling = gpuBehind > 1 || pacingLate > pacingMissed.length * 0.05;
  const hidden = tourAdaptWindow();
  if (struggling) {
    tourPace.calm = 0;
    if (tourPace.wait <= 0 && tourPace.relief > 0.5) {
      tourPace.relief = max(0.5, tourPace.relief * 0.8);
      tourPace.wait = 1;
      resetFramePacing();
    }
  } else if (hidden && tourPace.calm > 6 && tourPace.relief < 1) {
    tourPace.relief = min(1, tourPace.relief * 1.2);
    tourPace.calm = 0;
  }
  const wanted = (hidden ? tourPixelShare() : tour.px) * tourPace.relief;
  if (hidden) tour.px = tourPixelShare();
  if (abs(wanted - tourPixels) < 0.02) return;
  tourPixels = wanted;
  resizeRenderer(true);
}

/** Hold 60 fps by nudging the render scale, with hysteresis to avoid churn. */
function updateAdaptiveResolution(dt) {
  // Dynamic resolution is opt-in: destroying/recreating every HDR target was
  // visible as a black flash on slower GPUs. `?adaptive=1` restores it for
  // users who prefer a steadier frame rate over a stable native image.
  if (!adaptiveMode || dt <= 0 || document.hidden || tour) return; // the tour paces itself
  adaptiveCooldown = max(0, adaptiveCooldown - dt);
  adaptiveSeconds += dt;
  adaptiveFrames++;
  if (gpuFrameMs > 0) {
    adaptiveSamples.push(gpuFrameMs);
    if (adaptiveSamples.length > 120) adaptiveSamples.shift();
  }
  if (adaptiveSeconds <= 1.5) return;

  const averageFrameSeconds = adaptiveSeconds / max(adaptiveFrames, 1);
  let p95 = 0;
  if (adaptiveSamples.length > 12) {
    const sorted = [...adaptiveSamples].sort((a, b) => a - b);
    p95 = sorted[Math.floor(sorted.length * 0.95)] / 1000;
  }
  const maximumPixels = min(2560 * 1440, displayWidth * displayHeight);

  // The controller watches p95, not just the mean: a 60 Hz target needs the
  // slow tail under 16.6 ms, not only a fast median.
  // A change of resolution is a visible step in sharpness: make it while the
  // view is moving (a fly-to, free flight, a tour flight), where it cannot be
  // seen, unless the frame rate is really suffering.
  const moving = !!travel || !!tour || !!cinematicOrbitTime || (camera.thrustHold || 0) > 0
    || abs(look.smoothedX) + abs(look.smoothedY) + abs(look.accumulatorX) + abs(look.accumulatorY) > 1e-4;
  const severe = p95 > 0.026;
  if ((p95 > 0.017 || averageFrameSeconds > 0.020) && (moving || severe) && pixelBudget > PIXMIN && adaptiveCooldown <= 0) {
    pixelBudget = max(PIXMIN, pixelBudget * (severe ? 0.85 : 0.92));
    adaptiveCooldown = 2.0;
    resizeRenderer(true);
  } else if (moving && p95 > 0 && p95 < 0.012 && averageFrameSeconds < 0.012 && pixelBudget < maximumPixels && adaptiveCooldown <= 0) {
    pixelBudget = min(maximumPixels, pixelBudget * 1.04);
    adaptiveCooldown = 12.0;
    resizeRenderer(true);
  }

  adaptiveSeconds = 0;
  adaptiveFrames = 0;
  adaptiveSamples = [];
}

function frame(now) {
  requestAnimationFrame(frame);
  if (frameLoopHeld) return;

  if (!lastFrameTime) lastFrameTime = now;
  let dt = (now - lastFrameTime) / 1000;
  lastFrameTime = now;
  // The tour is waiting on black for its shaders; behind the title screen a
  // still picture is better than one that stutters while they compile.
  if (tour?.preparing || (tourWarming && compilesStall && menuOpen)) return;
  trackFramePacing(dt);
  if (dt > 0.1) dt = 0.1;
  if (dt < 0) dt = 0;

  simulationSpeed = tour ? tourRate() : SPEEDS[speedIndex];
  if (tour || simulationSpeed !== 0) {
    clock.animSeconds += dt * (tour ? 1 : Math.sign(simulationSpeed));
  }
  if (tour) advanceTourClock(dt);
  else if (!headlessMode && simulationSpeed) {
    const unclamped = clock.simDays + dt * simulationSpeed;
    clock.simDays = clampSimulationDays(unclamped);
    // The ephemerides are valid from 1800 to 2100: stop at the edge instead of
    // silently freezing the clock at a year-per-second rate.
    if (clock.simDays !== unclamped) {
      setSpeed(PAUSE_INDEX);
      showToast(T('toastRangeEnd'), 2800);
    }
  }

  updateWorldIfNeeded();
  refreshStarEpoch();
  followFocusedBody();
  updateCamera(dt);
  updateExposure(dt);
  // Resizing empties the canvas: do it before drawing, or this frame is lost
  // and the screen blinks.
  updateTourResolution(dt);
  updateAdaptiveResolution(dt);
  renderFrame();
  probeGpuBacklog();
  updateSceneAudio();
  updatePeripheralUI();
  updateTelemetry(dt);
  syncViewUrl(dt);
  updateDynamicDetail(dt);
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
await setLoadingProgress(T('loadingRead'), 0.10, 500);
buildBodies();
// Scale is a first-class view mode: ?scale=true opens in real 1:1 distances,
// while the default cinematic scale remains friendly for navigation.
if (queryParams.get('scale') === 'true' || queryParams.get('scale') === '1') trueScale = true;
applyHashFocus();

await setLoadingProgress(T('loadingChart'), 0.22, 900);
initGpuBuffers();
initGpuTextures();
initSurfaceBakeTextures();
initFieldBakeTextures();
initGpuBindings();

await setLoadingProgress(T('loadingShaders'), 0.34, 400);
initGpuPipelines();
initSurfaceBakePipeline();
bakeSkyCubemap();

// Start at real time (or ?date= / fixed day for deterministic screenshots), then
// place the camera on a lit three-quarter view of the focused world.
const dateFromQuery = headlessMode ? null : parseDateQuery(queryParams.get('date'));
clock.simDays = headlessMode ? 9500 : (dateFromQuery ?? currentSimulationDay());
orbitEpochDays = clock.simDays;
orbitPathData = buildHeliocentricOrbitPaths(orbitEpochDays);
gpuQueue.writeBuffer(orbitPathBuffer, 0, orbitPathData);
updateWorld(clock.simDays);
lastSimulatedDay = clock.simDays;
worldNeedsUpdate = false;
snapPose(focus, 0.95, 0.30);
travel = null;
exposure = exposureTarget = computeExposureTarget();
applyViewUrlSettings();
const sharedView = applyViewUrlCamera();

initLabels();
initMinimapInteraction();
initInput();
setupResizeHandler();
resizeRenderer(true);

await setLoadingProgress(T('loadingSky'), 0.55, 2400);
await setLoadingProgress(T('loadingLight'), 0.9, 900);
renderFrame();
await gpuQueue.onSubmittedWorkDone();
await setLoadingProgress(T('loadingReady'), 1.0, 160);

$('l').inert = true;
applyLanguage();
updateHud();

if (headlessMode) {
  bodyElement.className = 'g';
  menuOpen = false;
  exposure = exposureTarget;
  $('u').inert = true;
  $('tu').setAttribute('aria-expanded', 'false');
  $('lab').inert = false;
  $('hud').inert = false;
  $('tip').inert = false;
  $('map').inert = !minimapVisible;
} else if (sharedView) {
  // A shared view opens straight into it, without the start menu.
  experienceBegun = true;
  setMenuOpen(false);
} else {
  setMenuOpen(true);
}

window.__ready = true;
warmTourFromTitle();
requestAnimationFrame((time) => {
  lastFrameTime = time;
  frame(time);
});
