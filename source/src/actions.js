// ============================================================================
// actions.js — user commands that touch more than one subsystem.
// The input layer maps keys/buttons to these; each action is idempotent and
// leaves the UI refreshed.
// ============================================================================

/** Toggle compressed vs 1:1 heliocentric distances. */
function toggleTrueScale() {
  trueScale = !trueScale;
  orbitPathData = buildHeliocentricOrbitPaths();
  gpuQueue.writeBuffer(orbitPathBuffer, 0, orbitPathData);
  updateWorld(clock.simDays);
  worldNeedsUpdate = true;
  snapPose(focus, 0.82, 0.30);
  travel = null;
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
  });
}

/** Photo mode hides the HUD; it also closes any popover. */
function togglePhotoMode() {
  photoMode = !photoMode;
  if (photoMode) openPopover(null);
  bodyElement.className = (menuOpen ? 'm' : 'g') + (photoMode && !menuOpen ? ' photo' : '');
}

/** Switch EN/IT and persist the choice. */
function toggleLanguage() {
  lang = lang === 'en' ? 'it' : 'en';
  saveSetting('solarisLang', lang);
  applyLanguage();
}
