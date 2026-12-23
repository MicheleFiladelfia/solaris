// ============================================================================
// actions.js — user commands that touch more than one subsystem.
// The input layer maps keys/buttons to these; each action is idempotent and
// leaves the UI refreshed.
// ============================================================================

/**
 * Switch between compressed and 1:1 heliocentric distances and rebuild what
 * depends on them (orbit paths, body positions). Leaves the camera alone.
 */
function setTrueScale(on) {
  if (trueScale === !!on) return false;
  trueScale = !!on;
  orbitEpochDays = clock.simDays;
  orbitPathData = buildHeliocentricOrbitPaths(orbitEpochDays);
  gpuQueue.writeBuffer(orbitPathBuffer, 0, orbitPathData);
  updateWorld(clock.simDays);
  lastSimulatedDay = clock.simDays;
  worldNeedsUpdate = true;
  return true;
}

/** Toggle compressed vs 1:1 heliocentric distances. */
function toggleTrueScale() {
  setTrueScale(!trueScale);
  snapPose(focus, 0.82, 0.30);
  travel = null;
  showToast(trueScale ? T('scaleTrueTip') : T('scaleCompressedTip'), 2600);
  updateHud();
}

/**
 * Render a still into a 2D canvas of outWidth x outHeight. In photo mode the
 * frame is rendered `supersample` times larger and box-filtered down (4 samples
 * per pixel at 2x), at full detail and with pixel-sized effects (star glare,
 * bloom) stretched to keep the angular size they have on screen. Everything
 * happens in one task: the WebGPU canvas is read before it is presented, so no
 * animation frame (or adaptive resize) can run in between, then the
 * interactive targets are restored.
 */
function captureStill(outWidth, outHeight, supersample) {
  const screenHeight = renderHeight;
  const savedDetail = perfDetail;
  const savedDetailTarget = perfDetailTarget;
  const renderW = outWidth * supersample;
  const renderH = outHeight * supersample;
  const resize = renderW !== renderWidth || renderH !== renderHeight;
  let out = null;
  try {
    perfDetail = perfDetailTarget = 1;
    photoPixelScale = renderH / max(screenHeight, 1);
    if (resize) resizeRenderer(true, renderW, renderH);
    renderFrame();
    out = document.createElement('canvas');
    out.width = outWidth;
    out.height = outHeight;
    const context = out.getContext('2d', { alpha: false });
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(canvas, 0, 0, renderW, renderH, 0, 0, outWidth, outHeight);
  } finally {
    photoPixelScale = 1;
    perfDetail = savedDetail;
    perfDetailTarget = savedDetailTarget;
    if (resize) resizeRenderer(true);
    renderFrame();
  }
  return out;
}

/**
 * Output size and supersampling of a photo-mode still: 3840x2160 (or 7680x4320)
 * in a 16:9 window. Any other window keeps its own shape, so the picture is
 * framed as on screen, within the same long side and number of pixels.
 */
function photoCaptureSize() {
  const snap8k = queryParams.has('snap8k');
  const long = snap8k ? 7680 : 3840;
  const aspect = displayWidth / max(displayHeight, 1);
  const scale = min(long / max(aspect, 1), sqrt(long * long * 9 / 16 / aspect));
  const width = round(scale * aspect / 2) * 2;
  const height = round(scale / 2) * 2;
  const limit = device?.limits?.maxTextureDimension2D || 8192;
  const supersample = width * 2 <= limit && height * 2 <= limit ? 2 : 1;
  return { width, height, supersample, snap8k };
}

/** Render the current frame and download it as a PNG. */
function saveSnapshot() {
  // Photo mode renders a supersampled 4K (or opt-in 8K) still; outside it the
  // download is the frame as it is on screen. ?snap8k selects 7680x4320.
  let still;
  let suffix = '';
  let toast = 'toastSnap';
  try {
    if (photoMode) {
      const size = photoCaptureSize();
      still = captureStill(size.width, size.height, size.supersample);
      suffix = size.snap8k ? '-8k' : '-4k';
      toast = size.snap8k ? 'toastSnap8k' : 'toastSnap4k';
    } else {
      still = captureStill(renderWidth, renderHeight, 1);
    }
  } catch (error) {
    console.warn('snapshot failed', error);
    return;
  }
  still.toBlob((blob) => {
    if (!blob) return;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `solaris-${BODY[focus].id}-${formatDate(clock.simDays)}${suffix}.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 2000);
    showToast(T(toast));
  });
}

// ---------------------------------------------------------------------------
// Shareable view URLs. The address bar always describes the current view:
// focused world (#hash), camera offset from it in body radii, view angles, roll,
// FOV, time rate, scale and the view toggles. `date` is written only when
// the clock is not simply following real time, so reloading a live view
// still opens at "now".
// ---------------------------------------------------------------------------
const VIEW_URL_KEYS = ['shot', 'dbg', 'date', 'cam', 'look', 'roll', 'fov', 'speed', 'orbits', 'names', 'map', 'info', 'tone', 'follow', 'scale'];
const TONE_NAMES = ['aces', 'agx', 'pbr'];
const speedSlug = (index) => SPEED_LABELS[index].replace(/\s+/g, '');
let lastViewUrl = '';
let viewUrlSeconds = 0;

/** The URL that reproduces the current view. */
function buildViewUrl() {
  const url = new URL(location.href);
  const params = url.searchParams;
  for (const key of VIEW_URL_KEYS) params.delete(key);

  const following = speedIndex === REALTIME_INDEX && abs(clock.simDays - currentSimulationDay()) < 2 / 1440;
  if (!following) {
    const date = formatDate(clock.simDays);
    const time = formatTime(clock.simDays);
    if (date !== '—' && time !== '—') params.set('date', `${date}T${time.replace(' UTC', '')}Z`);
  }
  if (speedIndex !== REALTIME_INDEX) params.set('speed', speedSlug(speedIndex));
  if (trueScale) params.set('scale', 'true');

  const body = BODY[focus];
  const radius = max(body.R, 1e-9);
  const offset = [camera.x - body.pos[0], camera.y - body.pos[1], camera.z - body.pos[2]]
    .map((value) => Number((value / radius).toPrecision(7)));
  params.set('cam', offset.join(','));
  params.set('look', `${camera.yaw.toFixed(4)},${camera.pitch.toFixed(4)}`);
  const roll = (camera.roll || 0) + (camera.upside < 0 ? PI : 0);
  if (abs(roll) > 5e-4) params.set('roll', (roll / DEG).toFixed(2));
  if (abs(fovDegrees - 50) > 0.05) params.set('fov', fovDegrees.toFixed(1));
  if (!orbits) params.set('orbits', '0');
  if (!labels) params.set('names', '0');
  if (!minimapVisible) params.set('map', '0');
  if (infoVisible) params.set('info', '1');
  if (toneMapper) params.set('tone', TONE_NAMES[toneMapper]);
  if (!followFocus) params.set('follow', '0');
  url.search = params.toString().replace(/%2C/g, ',');
  url.hash = '#' + body.id;
  return url.toString();
}

/** Keep the address bar in step with the view (throttled; never during a tour or fly-to). */
function syncViewUrl(dt) {
  if (headlessMode || menuOpen || tour || travel) return;
  viewUrlSeconds += dt;
  if (viewUrlSeconds < 1) return;
  viewUrlSeconds = 0;
  const href = buildViewUrl();
  if (href === lastViewUrl) return;
  lastViewUrl = href;
  try { history.replaceState(null, '', href); } catch { /* file:// can refuse */ }
}

/** Apply the toggles and rates of a shared link (before the first frame). */
function applyViewUrlSettings() {
  if (headlessMode) return;
  const params = queryParams;
  if (params.get('orbits') === '0') orbits = false;
  if (params.get('names') === '0') labels = false;
  if (params.get('map') === '0') minimapVisible = false;
  if (params.get('info') === '1') infoVisible = true;
  if (params.get('follow') === '0') { freeView = true; followFocus = false; }
  const fov = parseFloat(params.get('fov'));
  if (Number.isFinite(fov)) setFov(fov);
  const speed = params.get('speed');
  if (speed) {
    const index = SPEED_LABELS.findIndex((_, i) => speedSlug(i) === speed);
    if (index >= 0) setSpeed(index);
  }
}

/** Restore a shared camera pose; returns true when the link carried one. */
function applyViewUrlCamera() {
  if (headlessMode) return false;
  const offset = (queryParams.get('cam') || '').split(',').map(Number);
  const angles = (queryParams.get('look') || '').split(',').map(Number);
  if (offset.length !== 3 || !offset.every(Number.isFinite)) return false;
  const body = BODY[focus];
  camera.x = body.pos[0] + offset[0] * body.R;
  camera.y = body.pos[1] + offset[1] * body.R;
  camera.z = body.pos[2] + offset[2] * body.R;
  if (angles.length === 2 && angles.every(Number.isFinite)) {
    camera.yaw = angles[0];
    const steepest = freeView ? PI / 2 : 1.53;
    camera.pitch = clamp(angles[1], -steepest, steepest);
    // free view keeps any roll; elsewhere the view is either upright or, after
    // a dive onto the southern face of the rings, upside down
    const roll = parseFloat(queryParams.get('roll')) * DEG;
    if (freeView && Number.isFinite(roll)) camera.roll = roll;
    else if (cos(roll) < 0) camera.upside = -1;
  } else {
    lookAt(camera.x, camera.y, camera.z, body.pos[0], body.pos[1], body.pos[2]);
  }
  pushCameraOutOfBodies(1.0, false);
  lastFocusIndex = focus;
  lastFocusPosition[0] = body.pos[0];
  lastFocusPosition[1] = body.pos[1];
  lastFocusPosition[2] = body.pos[2];
  exposure = exposureTarget = computeExposureTarget();
  return true;
}

/** Copy the link of the current view. */
function copyShareLink() {
  const href = buildViewUrl();
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(href).then(
      () => showToast(T('toastLink')),
      () => showToast(T('toastLinkFail')),
    );
    return;
  }

  try {
    const input = document.createElement('input');
    input.value = href;
    document.body.appendChild(input);
    input.select();
    const ok = document.execCommand('copy');
    input.remove();
    showToast(ok ? T('toastLink') : T('toastLinkFail'));
  } catch {
    showToast(T('toastLinkFail'));
  }
}

/** Next filter of a photo: none, mono, warm, cool. */
function cyclePhotoFilter() {
  if (!photoMode) return;
  photoFilter = (photoFilter + 1) % 4;
  showToast(`${T('filter')} · ${T(['filterNone', 'filterMono', 'filterWarm', 'filterCool'][photoFilter])}`);
}

/** Photo mode hides the HUD and reveals the capture controls. */
function togglePhotoMode() {
  photoMode = !photoMode;
  if (photoMode) {
    openPopover(null);
    document.exitPointerLock?.();
    showToast(T(touchDevice ? 'toastPhotoTouch' : 'toastPhoto'), 2800);
  } else {
    // a filter is part of the photo, not of the view: leaving photo mode drops it
    photoFilter = 0;
  }
  applyBodyClass();
}
