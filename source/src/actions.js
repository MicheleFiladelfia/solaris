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

/** Render the current frame and download it as a PNG. */
function saveSnapshot() {
  // Photo mode renders a true 4K (or opt-in 8K) still, then restores the
  // interactive targets. ?snap8k selects the 7680x4320 path.
  const highResolution = photoMode;
  const snap8k = queryParams.has('snap8k');
  const snapW = snap8k ? 7680 : 3840;
  const snapH = snap8k ? 4320 : 2160;
  const restore = () => {
    resizeRenderer(true);
    renderFrame();
  };
  renderFrame();
  if (!highResolution) {
    canvas.toBlob((blob) => {
      if (!blob) return;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `solaris-${BODY[focus].id}-${formatDate(clock.simDays)}.png`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 2000);
      showToast(T('toastSnap'));
    });
    return;
  }

  resizeRenderer(true, snapW, snapH);
  renderFrame();
  gpuQueue.onSubmittedWorkDone().then(() => {
    const fallback = setTimeout(restore, 5000);
    canvas.toBlob((blob) => {
      clearTimeout(fallback);
      restore();
      if (!blob) return;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `solaris-${BODY[focus].id}-${formatDate(clock.simDays)}-${snap8k ? '8k' : '4k'}.png`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 2000);
      showToast(T(snap8k ? 'toastSnap8k' : 'toastSnap4k'));
    });
  }).catch(restore);
}

// ---------------------------------------------------------------------------
// Shareable view URLs. The address bar always describes the current view:
// focused world (#hash), camera offset from it in body radii, view angles,
// FOV, time rate, scale and the view toggles. `date` is written only when
// the clock is not simply following real time, so reloading a live view
// still opens at "now".
// ---------------------------------------------------------------------------
const VIEW_URL_KEYS = ['shot', 'dbg', 'date', 'cam', 'look', 'fov', 'speed', 'orbits', 'names', 'map', 'info', 'tone', 'follow', 'scale'];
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
    camera.pitch = clamp(angles[1], -1.53, 1.53);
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

/** Photo mode hides the HUD and reveals the capture prompt & controls. */
function togglePhotoMode() {
  photoMode = !photoMode;
  if (photoMode) {
    openPopover(null);
    document.exitPointerLock?.();
    showToast(T('toastPhoto'), 2800);
  }
  if ($('photobar')) $('photobar').inert = menuOpen || !photoMode;
  applyBodyClass();
}
