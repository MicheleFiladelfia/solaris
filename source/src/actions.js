// ============================================================================
// actions.js — user commands that touch more than one subsystem.
// The input layer maps keys/buttons to these; each action is idempotent and
// leaves the UI refreshed.
// ============================================================================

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
  renderFrame();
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
