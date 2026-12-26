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
let adaptiveHold = 0; // seconds before pixels may be given back
let detailSeconds = 0;
let detailFrames = 0;
let detailCooldown = 0;
let detailHold = 0; // seconds before detail may be given back
let orbitEpochDays = 0;

/**
 * Re-sample heliocentric paths when the clock has moved far from their epoch.
 * At year-per-second rates the epoch is crossed every second, so the paths use
 * the cheap Keplerian form and are refined once time slows down again.
 */
let orbitPathsFast = false;
function refreshOrbitEpochIfNeeded() {
  // A cut of the tour may jump decades: the exact rebuild would freeze it.
  const jump = !!tour && (orbitPathsFast || abs(clock.simDays - orbitEpochDays) >= 3650);
  const fast = abs(simulationSpeed) > 250 || jump;
  const stale = abs(clock.simDays - orbitEpochDays) >= (fast && !jump ? 7300 : 3650);
  if (!stale && !(orbitPathsFast && !fast)) return;
  orbitEpochDays = clock.simDays;
  orbitPathsFast = fast;
  orbitPathData = buildHeliocentricOrbitPaths(orbitEpochDays, fast, orbitPathData);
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

/** Frame time to hold: 60 fps, or every refresh of a slower display. */
const frameTarget = () => max(displayPeriod, 1 / 60);

/**
 * Does this GPU keep up with its display? The queue must drain within a frame:
 * that time includes the browser's own latency, so it is no measure of the load.
 */
const keepsUp = (averageFrameSeconds) => averageFrameSeconds < frameTarget() * 1.1
  && gpuDrainMs > 0 && gpuDrainMs < frameTarget() * 1000;

/** Hold 60 fps by trimming shader octaves/particles before touching resolution. */
function updateDynamicDetail(dt) {
  if (headlessMode || !detailAdaptive || dt <= 0 || document.hidden) return;
  perfDetail += clamp(perfDetailTarget - perfDetail, -0.12 * dt, 0.12 * dt);
  detailCooldown = max(0, detailCooldown - dt);
  detailHold = max(0, detailHold - dt);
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
  if (averageFrameSeconds > frameTarget() * 1.3 && perfDetailTarget > detailFloor && detailCooldown <= 0) {
    perfDetailTarget = max(detailFloor, perfDetailTarget - 0.1);
    detailCooldown = 2.0;
    detailHold = 8.0;
  } else if (keepsUp(averageFrameSeconds) && perfDetailTarget < 1 && detailHold <= 0) {
    perfDetailTarget = min(1, perfDetailTarget + 0.05);
    detailHold = 8.0;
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
// Every eighth frame, time how long the queue takes to drain.
let gpuDrainMs = 0; // smoothed
let gpuBehind = 0; // samples in a row of the tour with more than 2.5 refreshes of backlog
let gpuProbeBusy = false;
let gpuProbeFrame = 0;
let gpuProbeSubmitted = 0;
function gpuProbeDrained() {
  const took = performance.now() - gpuProbeSubmitted;
  gpuDrainMs += (took - gpuDrainMs) * 0.1;
  gpuBehind = tour && took > displayPeriod * 2500 ? gpuBehind + 1 : 0;
  gpuProbeBusy = false;
}
function gpuProbeFailed() { gpuProbeBusy = false; }
function probeGpuBacklog() {
  if (headlessMode || gpuProbeBusy || gpuProbeFrame++ % 8) return;
  gpuProbeBusy = true;
  gpuProbeSubmitted = performance.now();
  gpuQueue.onSubmittedWorkDone().then(gpuProbeDrained).catch(gpuProbeFailed);
}

/**
 * Resolution of the tour. A glide shows every dropped frame and the average
 * rate hardly notices, so the tour does not wait for it. It starts at full size
 * and learns what this machine can carry: when work piles up or frames are late
 * the picture softens at once, and the load that proved too much (pixels times
 * the shot's relative `cost` in TOUR_KEYS) limits the heavier shots to come
 * before they appear. The limit is raised step by step under later cuts and
 * flights, waiting longer after each step that failed. Shader detail is left
 * alone: it saves little, the pixels save in proportion.
 */
const TOUR_MIN_PIXELS = 0.4;
const tourPace = { capacity: Infinity, wait: 0, calm: 0, patience: 3 };
function updateTourResolution(dt) {
  if (!tour) {
    if (tourPixels !== 1) { tourPixels = 1; resizeRenderer(true); }
    return;
  }
  if (!tourAdaptive || document.hidden) return;
  tourPace.wait -= dt;
  tourPace.calm += dt;
  const struggling = gpuBehind > 1 || pacingLate > pacingMissed.length * 0.05;
  const hidden = tourAdaptWindow();
  if (struggling) {
    tourPace.calm = 0;
    if (tourPace.wait <= 0 && tourPixels > TOUR_MIN_PIXELS) {
      tourPace.capacity = tourPixels * tour.cost * 0.8;
      tourPace.patience = min(tourPace.patience * 2, 60);
      tourPace.wait = 1;
      resetFramePacing();
    }
  } else if (hidden && tourPixels < 1 && tourPace.calm > tourPace.patience) {
    tourPace.capacity *= 1.2;
    tourPace.calm = 0;
  }
  if (hidden) tour.cost = tourShotCost();
  const wanted = clamp(tourPace.capacity / tour.cost, TOUR_MIN_PIXELS, 1);
  if (wanted === tourPixels || (wanted < 1 && abs(wanted - tourPixels) < 0.02)) return;
  tourPixels = wanted;
  resizeRenderer(true);
}

/**
 * Hold the frame rate by nudging the render scale, with hysteresis to avoid
 * churn. Times are judged against the display's refresh and the GPU's own
 * backlog, so the same rule serves any machine. `?noadaptive` turns it off.
 */
function updateAdaptiveResolution(dt) {
  if (!adaptiveMode || dt <= 0 || document.hidden || tour) return; // the tour paces itself
  adaptiveCooldown = max(0, adaptiveCooldown - dt);
  adaptiveHold = max(0, adaptiveHold - dt);
  adaptiveSeconds += dt;
  adaptiveFrames++;
  if (adaptiveSeconds <= 1.5) return;

  const averageFrameSeconds = adaptiveSeconds / max(adaptiveFrames, 1);
  // A change of resolution is a visible step in sharpness: make it while the
  // view is moving (a fly-to, free flight, a tour flight), where it cannot be
  // seen, unless the frame rate is really suffering.
  const moving = !!travel || !!tour || !!cinematicOrbitTime || (camera.thrustHold || 0) > 0
    || abs(look.smoothedX) + abs(look.smoothedY) + abs(look.accumulatorX) + abs(look.accumulatorY) > 1e-4;
  const severe = averageFrameSeconds > frameTarget() * 1.6;
  if (averageFrameSeconds > frameTarget() * 1.2 && (moving || severe) && pixelBudget > PIXMIN && adaptiveCooldown <= 0) {
    pixelBudget = max(PIXMIN, pixelBudget * (severe ? 0.85 : 0.92));
    adaptiveCooldown = 2.0;
    adaptiveHold = 12.0;
    resizeRenderer(true);
  } else if (moving && keepsUp(averageFrameSeconds) && pixelBudget < PIXEL_BUDGET && adaptiveHold <= 0) {
    pixelBudget = min(PIXEL_BUDGET, pixelBudget * 1.04);
    adaptiveHold = 12.0;
    resizeRenderer(true);
  }

  adaptiveSeconds = 0;
  adaptiveFrames = 0;
}

function frame(now) {
  requestAnimationFrame(frame);
  // A lost device draws nothing; the HUD refresh would also undo the inert
  // state of the fatal-error screen.
  if (frameLoopHeld || deviceDead) return;

  if (!lastFrameTime) lastFrameTime = now;
  let dt = (now - lastFrameTime) / 1000;
  lastFrameTime = now;
  // The tour is waiting on black for its shaders; behind the title screen a
  // still picture is better than one that stutters while they compile.
  if (tour?.preparing || (tourWarming && compilesStall && menuOpen)) return;
  trackFramePacing(dt);
  const frameSeconds = max(dt, 0);
  if (dt > 0.1) dt = 0.1;
  if (dt < 0) dt = 0;

  simulationSpeed = tour ? tourRate() : SPEEDS[speedIndex];
  if (tour || simulationSpeed !== 0) {
    clock.animSeconds += dt * (tour ? 1 : Math.sign(simulationSpeed));
  }
  if (tour) advanceTourClock(dt);
  else if (!headlessMode && simulationSpeed) {
    const unclamped = clock.simDays + simulationStepDays(frameSeconds, simulationSpeed);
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
// The pipelines compile while the clock, the orbits and the world are set up.
const pipelinesBuilt = initGpuPipelines();
initSurfaceBakePipeline();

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

await pipelinesBuilt;
bakeSkyCubemap();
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
