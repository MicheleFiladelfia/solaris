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
    openPopover(null);
  }

  bodyElement.className = (open ? 'm' : 'g') + (photoMode && !open ? ' photo' : '');
  $('u').inert = !open;
  $('lab').inert = open;
  $('hud').inert = open;
  $('tip').inert = open;
  $('touch').inert = open;
  $('map').inert = open || !minimapVisible;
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

/** Dismiss the menu and, on desktop, capture the mouse for flight. */
function beginExperience() {
  experienceBegun = true;
  ensureAudioStarted();
  setMenuOpen(false);
  cinematicOrbitTime = 0;
  if (!coarsePointer) requestPointerLockOnCanvas();
}

function bindMenu() {
  for (const id of ['u', 'lab', 'pick', 'evp', 'card']) $(id).inert = true;
  $('d').onclick = beginExperience;
  $('u').addEventListener('click', (event) => {
    if (event.target === $('u') && experienceBegun) setMenuOpen(false);
  });

  bindWheel();

  $('q').querySelectorAll('button:not(#ulng)').forEach((button, index) => {
    const selected = index === qualityLevel;
    button.setAttribute('aria-pressed', String(selected));
    if (selected) {
      button.className = 'on';
    } else {
      button.onclick = () => {
        saveSetting('solaris', String(index));
        location.reload();
      };
    }
  });

  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === canvas;
    if (!headlessMode && hadPointerLock && !locked && !menuOpen && !activePopover) setMenuOpen(true);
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
