// ============================================================================
// keyboard.js — keyboard commands, HUD button wiring, and list navigation.
// Translates keys/buttons into state changes or calls to actions.js.
// ============================================================================

/** Clear all digital movement keys. */
function releaseMovementKeys() {
  movement.forward = movement.backward = movement.left = movement.right = 0;
  movement.up = movement.down = movement.rise = movement.sink = movement.warp = 0;
}

// ---------------------------------------------------------------------------
// Keyboard commands
// ---------------------------------------------------------------------------

function toggleTelemetry() {
  hud = !hud;
  info.className = hud ? 'on' : '';
}

function toggleInfoCard() {
  infoVisible = !infoVisible;
  if (infoVisible) openPopover(null);
}

function toggleCinematicOrbit() {
  stopTour();
  eventLook = -1; // the orbit faces the focused world, not an event's target
  if (!cinematicOrbitTime && freeView) {
    const sysIdx = activeSystemFocus();
    if (sysIdx >= 0) focus = sysIdx;
    freeView = false;
    followFocus = true;
    applyBodyClass();
  }
  cinematicOrbitTime = cinematicOrbitTime ? 0 : 0.05;
}

function travelPreviousBody() {
  startTravel((focus + BODY.length - 1) % BODY.length);
}

function travelNextBody() {
  startTravel((focus + 1) % BODY.length);
}

/** Back to the present, running at real time (what "Now" promises). */
function jumpToNow() {
  clock.simDays = currentSimulationDay();
  setSpeed(REALTIME_INDEX);
}

function togglePause() {
  setSpeed(speedIndex === PAUSE_INDEX ? resumeSpeedIndex : PAUSE_INDEX);
}

function stepSpeed(delta) {
  setSpeed(speedIndex + delta);
}

function handleEscape() {
  if (tour) stopTour();
  else if (photoMode) togglePhotoMode();
  else if (activePopover) openPopover(null);
  else if (infoVisible && !menuOpen) infoVisible = false;
  else if (menuOpen) {
    experienceBegun = true;
    setMenuOpen(false);
    if (!coarsePointer) requestPointerLockOnCanvas();
  } else setMenuOpen(true);
}

/** Cycles through a planet and its moons; used by the digit shortcuts. */
function cycleFocusGroup(index) {
  if (index <= 0) return false;

  const group = [index];
  for (let i = 10; i < BODY.length; i++) {
    if (BODY[i].parent === index && !BODY[i].probe) group.push(i);
  }

  const position = group.indexOf(focus);
  if (position < 0 || group.length <= 1) return false;
  startTravel(group[(position + 1) % group.length]);
  return true;
}

function focusByDigit(digit) {
  const index = digit === 0 ? 9 : digit - 1; // 1 → Sun, 2 → Mercury, …, 0 → Pluto
  if (!cycleFocusGroup(index)) startTravel(index);
}

/** Apply a movement key. Returns true when the key was a movement key. */
function applyMovementKey(code, value) {
  let matched = true;
  switch (code) {
    case 'KeyW': movement.forward = value; break;
    case 'KeyS': movement.backward = value; break;
    case 'KeyA': movement.left = value; break;
    case 'KeyD': movement.right = value; break;
    // Space/Shift always move up/down; E/Q do too, except in free view
    // where they roll the camera.
    case 'Space': movement.rise = value; break;
    case 'KeyE': movement.up = value; break;
    case 'ShiftLeft':
    case 'ShiftRight': movement.sink = value; break;
    case 'KeyQ': movement.down = value; break;
    case 'ControlLeft':
    case 'ControlRight':
    case 'AltLeft':
    case 'AltRight': movement.warp = value; return true; // boost alone does not cancel a tour
    default: matched = false;
  }
  if (matched && value) {
    stopTour();
    travel = null;
    cinematicOrbitTime = 0;
  }
  return matched;
}

/** Execute a one-shot command key. */
function handleCommandKey(event) {
  if (event.key === '+' || event.code === 'Equal' || event.code === 'NumpadAdd') {
    stepSpeed(1);
    updateHud();
    return;
  }
  if (event.key === '-' || event.code === 'Minus' || event.code === 'NumpadSubtract') {
    stepSpeed(-1);
    updateHud();
    return;
  }
  switch (event.code) {
    case 'KeyH': toggleTelemetry(); break;
    case 'KeyL': labels = !labels; break;
    case 'KeyO': orbits = !orbits; break;
    case 'KeyN': minimapVisible = !minimapVisible; break;
    case 'KeyI': toggleInfoCard(); break;
    case 'Tab': event.preventDefault(); openPopover('pick'); break;
    case 'KeyF': togglePhotoMode(); break;
    case 'KeyK': if (photoMode) saveSnapshot(); else togglePhotoMode(); break;
    case 'KeyV': stopTour(); travel = null; toggleTrueScale(); break;
    case 'KeyZ': setFov(fovDegrees * 0.82); break;
    case 'KeyX': setFov(fovDegrees / 0.82); break;
    case 'KeyC': setFov(50); break;
    case 'KeyT': jumpToNow(); break;
    case 'KeyU':
      cyclePhotoFilter();
      break;
    case 'KeyJ':
      toneMapper = (toneMapper + 1) % 3;
      showToast(`${T('toneMapping')} · ${T(['toneAces', 'toneAgx', 'tonePbr'][toneMapper])}`);
      break;
    case 'KeyM': toggleMute(); break;
    case 'KeyG':
      toggleFreeView();
      break;
    case 'KeyB':
      diveIntoRings();
      showToast(T('toastRings'));
      break;
    case 'KeyY':
      toggleTour();
      break;
    case 'Escape': handleEscape(); break;
    case 'Backslash': travel = null; toggleCinematicOrbit(); break;
    case 'KeyR': travel = null; startTravel(focus); break;
    case 'KeyP': togglePause(); break;
    case 'Comma': stepSpeed(-1); break;
    case 'Period': stepSpeed(1); break;
    case 'BracketLeft': travel = null; travelPreviousBody(); break;
    case 'BracketRight': travel = null; travelNextBody(); break;
    default:
      if (event.code.length === 6 && event.code.startsWith('Digit')) {
        travel = null;
        focusByDigit(event.code.charCodeAt(5) - 48);
      }
  }

  updateHud();
}

/** Key-down dispatcher: flight keys are held, command keys fire once. */
function handleKeyState(event) {
  if (tour && (event.code === 'ArrowRight' || event.code === 'ArrowLeft')) {
    skipTourShot(event.code === 'ArrowRight' ? 1 : -1);
    return;
  }
  // 1-4 pick the tour speed (0.5x, 1x, 2x, 5x) instead of a world; the other
  // digits do nothing, or a slip of the finger would end the tour
  if (tour && /^Digit\d$/.test(event.code)) {
    const speed = TOUR_SPEEDS[event.code.charCodeAt(5) - 49];
    if (speed) setTourSpeed(speed);
    return;
  }
  if (applyMovementKey(event.code, 1)) return;
  if (event.repeat) return;
  handleCommandKey(event);
}

// ---------------------------------------------------------------------------
// HUD buttons and popover keyboard navigation
// ---------------------------------------------------------------------------

function bindButton(id, handler) {
  $(id).addEventListener('click', (event) => {
    ensureAudioStarted();
    // before the handler: a panel gives the focus back to where it was, and
    // Space would then press this button again instead of ascending
    if (event.detail) event.currentTarget.blur();
    handler(event);
    playUiTone();
    updateHud();
  });
}

function bindTourSpeedButtons() {
  $('tourspeed').setAttribute('aria-label', T('tourSpeed'));
  for (const button of document.querySelectorAll('#tourspeed button')) {
    button.addEventListener('click', (event) => {
      setTourSpeed(Number(button.dataset.speed));
      if (event.detail) button.blur();
    });
  }
}

function bindHudButtons() {
  bindTourSpeedButtons();
  bindButton('bn', jumpToNow);
  bindButton('bev', () => openPopover('evp'));
  bindButton('bslow', () => setSpeed(speedIndex - 1));
  bindButton('bpause', togglePause);
  bindButton('bfast', () => setSpeed(speedIndex + 1));
  bindButton('sp', () => setSpeed((speedIndex + 1) % SPEEDS.length));
  bindButton('bp', travelPreviousBody);
  bindButton('bnx', travelNextBody);
  bindButton('fo', () => openPopover('pick'));
  bindButton('to', () => { orbits = !orbits; });
  bindButton('tl', () => { labels = !labels; });
  bindButton('tm', () => { minimapVisible = !minimapVisible; });
  bindButton('ti', toggleInfoCard);
  bindButton('tc', toggleCinematicOrbit);
  bindButton('tg', () => toggleFreeView());
  bindButton('tv', toggleTrueScale);
  bindButton('tf', togglePhotoMode);
  bindButton('tfi', cyclePhotoFilter);
  bindButton('tk', () => { if (photoMode) saveSnapshot(); });
  bindButton('texit', () => { if (photoMode) togglePhotoMode(); });
  bindButton('tshare', copyShareLink);
  bindButton('ts', () => { toggleMute(); });
  $('tu').addEventListener('click', () => setMenuOpen(true));
}

function bindSearch() {
  $('pks').addEventListener('input', (event) => buildPicker(event.target.value));
  $('pks').addEventListener('keydown', (event) => {
    if (event.code === 'Enter' || event.code === 'NumpadEnter') {
      if (firstPickButton) { event.preventDefault(); firstPickButton.click(); }
    } else if (event.code === 'ArrowDown' && firstPickButton) {
      event.preventDefault();
      firstPickButton.focus();
    }
  });
}

/** Roving focus for the picker/event lists. */
function bindListKeyboardNavigation(boxId, searchId) {
  $(boxId).addEventListener('keydown', (event) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.code)) return;

    const items = [...$(boxId).querySelectorAll('button.pi')];
    if (!items.length) return;
    event.preventDefault();

    if (event.code === 'Home') { items[0].focus(); return; }
    if (event.code === 'End') { items[items.length - 1].focus(); return; }

    const currentIndex = items.indexOf(document.activeElement);
    if (event.code === 'ArrowUp' && currentIndex <= 0 && searchId) {
      $(searchId).focus();
      return;
    }

    const nextIndex = currentIndex < 0
      ? 0
      : (currentIndex + (event.code === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[nextIndex].focus();
  });
}

/**
 * A date picked with the mouse gives the keyboard back to the flight at once.
 * A typed one changes at every digit, and its year goes through 0002, 0020 and
 * 0202: skip those, and keep the field until Enter, Escape or a click elsewhere.
 */
function bindDateInput() {
  const input = $('dp');
  let typing = false;
  input.addEventListener('pointerdown', () => { typing = false; });
  input.addEventListener('keydown', (event) => {
    typing = true;
    if (event.code === 'Enter' || event.code === 'NumpadEnter') input.blur();
  });
  input.addEventListener('change', () => {
    const timestamp = Date.parse(input.value + 'T12:00:00Z');
    if (input.validity.valid && !Number.isNaN(timestamp)) {
      clock.simDays = timestampToSimulationDay(timestamp);
      updateWorld(clock.simDays, camera);
      lastSimulatedDay = clock.simDays;
      worldNeedsUpdate = false;
      updateHud();
    }
    if (!typing) input.blur();
  });
}

function bindHashChange() {
  addEventListener('hashchange', () => {
    if (headlessMode || loadProgress < 1) return;
    const index = hashFocusIndex();
    if (index >= 0 && index !== focus) startTravel(index);
  });
}

// ---------------------------------------------------------------------------
// Global keyboard
// ---------------------------------------------------------------------------

const FLIGHT_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyE', 'KeyQ', 'Space', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight',
]);
const isBoostOrFlightKey = (code) => FLIGHT_KEYS.has(code);

function isTextInput(target) {
  return !!target && target.tagName === 'INPUT';
}

function bindGlobalKeyboard() {
  addEventListener('keydown', (event) => {
    // a lost device leaves nothing to command: keys must not bring the HUD back over its message
    if (loadProgress < 1 || deviceDead) return;

    if ((event.ctrlKey || event.metaKey) && event.code === 'KeyK') {
      event.preventDefault();
      if (menuOpen) {
        experienceBegun = true;
        setMenuOpen(false);
      }
      openPopover('pick');
      return;
    }

    if (isTextInput(event.target)) {
      if (event.code === 'Escape') {
        openPopover(null);
        event.target.blur();
      }
      return;
    }

    // While a picker/events popover is open, let Tab, Enter and Space drive it
    // instead of the flight controls; Escape closes it.
    if (activePopover) {
      if (event.code === 'Escape') {
        event.preventDefault();
        openPopover(null);
      }
      return;
    }

    if (menuOpen && !['KeyH', 'KeyM', 'Escape'].includes(event.code)) return;

    // Do not steal Space/Enter from a focused button.
    const interactive = event.target?.closest?.('button,a,input,textarea,select,[contenteditable="true"]');
    if (interactive && (event.code === 'Space' || event.code === 'Enter' || event.code === 'NumpadEnter')) return;
    // Tab opens the picker from the view. On a control, or with Shift, it moves
    // the focus as on any page, so that every button can be reached.
    if (event.code === 'Tab' && (event.shiftKey || interactive || event.target?.closest?.('#hud,#map'))) return;

    // Browser and OS shortcuts (Cmd+R, Cmd+F, Cmd+W ...) are not ours.
    if (event.metaKey) {
      releaseMovementKeys();
      return;
    }
    // Ctrl is the fast-flight modifier: Ctrl alone, or Ctrl held with a flight
    // key, belongs to us. Any other Ctrl combination stays with the browser.
    if (event.ctrlKey) {
      if (isBoostOrFlightKey(event.code)) {
        event.preventDefault();
        ensureAudioStarted();
        applyMovementKey(event.code, 1);
      }
      return;
    }
    if (event.altKey || event.code === 'Space') event.preventDefault();

    ensureAudioStarted();
    handleKeyState(event);
  });

  addEventListener('keyup', (event) => {
    // macOS swallows the keyup of letters released while Cmd is held: without
    // this the camera keeps flying on its own.
    if (event.key === 'Meta') releaseMovementKeys();
    if (event.key === 'Control') movement.warp = 0;
    // also from a text field: a key held while the picker opened is released there
    applyMovementKey(event.code, 0);
  });
}

// ---------------------------------------------------------------------------
// Pointer, touch, and wheel
// ---------------------------------------------------------------------------
