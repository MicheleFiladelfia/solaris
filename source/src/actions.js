// ============================================================================
// actions.js — user commands that touch more than one subsystem.
// The input layer maps keys/buttons to these; each action is idempotent and
// leaves the UI refreshed.
// ============================================================================

/** Start a short guided Grand Tour through the system. */
function startTour() {
  const ids = ['sun', 'mercury', 'venus', 'earth', 'moon', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto'];
  const queue = ids.map((id) => BODY.findIndex((body) => body.id === id)).filter((index) => index >= 0);
  if (!queue.length) return;
  tour = { queue, index: 0, wait: 0 };
  startTravel(queue[0]);
  playUiTone(523, 0.03);
  announceSr(T('srTourStart'));
  showToast(T('tourStart'), 2600);
}

/** Advance the guided tour after each arrival; movement input cancels it. */
function updateTour(dt) {
  if (!tour || travel) return;
  tour.wait += dt;
  if (tour.wait < 4.5) return;
  tour.wait = 0;
  tour.index++;
  if (tour.index >= tour.queue.length) {
    tour = null;
    playUiTone(392, 0.03);
    announceSr(T('srTourEnd'));
    showToast(T('tourEnd'), 2600);
    return;
  }
  startTravel(tour.queue[tour.index]);
  playUiTone(659, 0.024);
  announceSr(T('srTourStop').replace('{name}', BODY[tour.queue[tour.index]].name));
}

/** Toggle compressed vs 1:1 heliocentric distances. */
function toggleTrueScale() {
  trueScale = !trueScale;
  orbitEpochDays = clock.simDays;
  orbitPathData = buildHeliocentricOrbitPaths(orbitEpochDays);
  gpuQueue.writeBuffer(orbitPathBuffer, 0, orbitPathData);
  updateWorld(clock.simDays);
  worldNeedsUpdate = true;
  snapPose(focus, 0.82, 0.30);
  travel = null;
  try {
    const url = new URL(location.href);
    if (trueScale) url.searchParams.set('scale', 'true');
    else url.searchParams.delete('scale');
    history.replaceState(null, '', url.toString());
  } catch { /* file:// can refuse */ }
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

/** Copy a deep link preserving the focused world and exact simulation instant. */
function copyShareLink() {
  const url = new URL(location.href);
  url.searchParams.delete('shot');
  url.searchParams.delete('dbg');
  const date = formatDate(clock.simDays);
  const time = formatTime(clock.simDays);
  if (date !== '—' && time !== '—') {
    url.searchParams.set('date', `${date}T${time.replace(' UTC', '')}Z`);
  }
  url.hash = '#' + BODY[focus].id;
  const href = url.toString();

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

/** Photo mode hides the HUD; it also closes any popover. */
function togglePhotoMode() {
  photoMode = !photoMode;
  if (photoMode) {
    openPopover(null);
    showToast(T('toastPhoto'), 2800);
  }
  bodyElement.className = (menuOpen ? 'm' : 'g') + (photoMode && !menuOpen ? ' photo' : '');
}

/** Switch EN/IT and persist the choice. */
function toggleLanguage() {
  lang = lang === 'en' ? 'it' : 'en';
  saveSetting('solarisLang', lang);
  applyLanguage();
}
