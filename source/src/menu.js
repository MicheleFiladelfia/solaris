// ============================================================================
// menu.js — the start menu shell and pointer-lock lifecycle.
// Owns the inert-state matrix and the transition into free flight.
// ============================================================================

/** Open/close the menu and set every panel's inert state consistently. */
function setMenuOpen(open) {
  if (deviceDead) return;
  menuOpen = open;
  if (open) {
    photoMode = false;
    photoFilter = 0;
    stopTour();
    openPopover(null);
  }

  applyBodyClass();
  $('u').inert = !open;
  $('card').inert = open || !infoVisible;
  $('tu').setAttribute('aria-expanded', String(open));

  if (open) {
    releaseMovementKeys();
    for (const button of touchPadElement?.querySelectorAll('button.on') || []) button.classList.remove('on');
    activePointers.clear();
    document.exitPointerLock?.();
  } else {
    $('d').innerHTML = `<span></span>${T('resume')}`;
    updateHud();
  }

  if (open) setTimeout(() => menuOpen && $('d').focus(), 100);
  else document.activeElement?.blur?.();
}

/**
 * Page-level mode classes: menu or game, photo mode, cinematic tour. A HUD that
 * is faded out is also inert: its buttons take pointer events of their own, so
 * transparent ones would still be pressed by a click on the view.
 */
function applyBodyClass() {
  // after a fatal error the page shows only the message (showFatalError)
  if (deviceDead) return;
  bodyElement.className = (menuOpen ? 'm' : 'g')
    + (photoMode && !menuOpen ? ' photo' : '')
    + (tour && !menuOpen ? ' tour' + (tour.preparing ? ' tp' : '') + (tour.labels ? ' tl' : '') + (tour.speed >= 5 ? ' tq' : '') : '')
    + (freeView ? ' fv' : '');
  const hidden = hudHidden();
  for (const id of ['lab', 'hud', 'tip', 'touch']) $(id).inert = hidden;
  mapCanvas.inert = hidden || !minimapVisible;
  $('photobar').inert = menuOpen || !photoMode;
}

/** Start the cinematic tour straight from the start menu. */
function beginTour() {
  experienceBegun = true;
  ensureAudioStarted();
  if (document.pointerLockElement) document.exitPointerLock?.();
  startTour();
  setMenuOpen(false);
}

/** Dismiss the menu and, on desktop, capture the mouse for flight. */
function beginExperience() {
  experienceBegun = true;
  ensureAudioStarted();
  setMenuOpen(false);
  cinematicOrbitTime = 0;
  if (!coarsePointer) requestPointerLockOnCanvas();
}

function bindMenu() {
  for (const id of ['u', 'lab', 'pick', 'evp', 'card', 'photobar']) if ($(id)) $(id).inert = true;
  $('d').onclick = beginExperience;
  $('dtour').onclick = beginTour;
  $('u').addEventListener('click', (event) => {
    if (event.target === $('u') && experienceBegun) setMenuOpen(false);
  });

  bindWheel();

  $('q').querySelectorAll('button').forEach((button, index) => {
    const selected = index === qualityLevel;
    button.setAttribute('aria-pressed', String(selected));
    if (selected) {
      button.className = 'on';
    } else {
      button.onclick = () => restartWithQuality(index);
    }
  });

  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === canvas;
    if (!headlessMode && hadPointerLock && !locked && !menuOpen && !activePopover && !tour && !photoMode) {
      showToast(T('toastCursorFree'), 2800);
    }
    hadPointerLock = locked;
  });

  // Keep keyboard focus inside the modal start menu.
  document.addEventListener('keydown', (event) => {
    if (!menuOpen || event.code !== 'Tab') return;
    const focusable = [...document.querySelectorAll('#u button:not([disabled])')];
    if (!focusable.length) return;
    const current = focusable.indexOf(document.activeElement);
    const next = (current + (event.shiftKey ? -1 : 1) + focusable.length) % focusable.length;
    event.preventDefault();
    focusable[next].focus();
  });
}
