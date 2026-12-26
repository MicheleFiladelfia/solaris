// ============================================================================
// pointer.js — mouse look, drag/pinch, wheel zoom, and the touch fly pad.
// Never moves the camera directly except through camera.js helpers.
// ============================================================================

const activePointers = new Map();
let previousPinchDistance = 0;
let pointerDragged = false;
let hadPointerLock = false;
let touchPadElement = null;
let tourSwipe = null;

function requestPointerLockOnCanvas() {
  ensureAudioStarted();
  const request = canvas.requestPointerLock?.();
  if (request?.catch) request.catch(() => 0);
}

/** Pointer-locked mouse look. */
function bindLockedMouseLook() {
  addEventListener('mousemove', (event) => {
    if (document.pointerLockElement !== canvas) return;
    look.pendingX += event.movementX;
    look.pendingY += event.movementY;
  });
}

/** Start a drag/pinch gesture on the canvas. */
function bindPointerDown() {
  canvas.addEventListener('pointerdown', (event) => {
    if (menuOpen || document.pointerLockElement === canvas) return;
    if (activePopover) openPopover(null);
    // On a phone the tour reads swipes (skip) and a tap (take the controls)
    // when the finger lifts; a mouse click still stops it at once.
    if (tour && event.pointerType === 'touch') {
      tourSwipe = { x: event.clientX, y: event.clientY, id: event.pointerId };
      return;
    }
    stopTour();
    // grabbing the view stops a coasting orbit
    cancelGlide();
    if (event.button === 2) {
      orbitDrag = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
      travel = null;
      cinematicOrbitTime = 0;
      canvas.setPointerCapture?.(event.pointerId);
      return;
    }
    if (activePointers.size === 0) pointerDragged = false;
    activePointers.set(event.pointerId, {
      x: event.clientX, y: event.clientY,
      startX: event.clientX, startY: event.clientY,
    });
    if (activePointers.size === 2) previousPinchDistance = 0;
  });
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());
}

/** Drag to look, two-finger pinch to zoom. */
function bindPointerMove() {
  addEventListener('pointermove', (event) => {
    if (menuOpen) return;

    // Right-drag orbits the focused body. This is the missing third control
    // axis: left-drag looks, wheel dollies, right-drag orbits.
    if (orbitDrag && (event.buttons & 2) !== 0) {
      const dx = event.clientX - orbitDrag.x;
      const dy = event.clientY - orbitDrag.y;
      orbitDrag.x = event.clientX;
      orbitDrag.y = event.clientY;
      queueOrbit(dx, dy);
      return;
    }

    if (document.pointerLockElement === canvas || !activePointers.has(event.pointerId)) return;

    const pointer = activePointers.get(event.pointerId);
    const dx = event.clientX - pointer.x;
    const dy = event.clientY - pointer.y;
    pointer.x = event.clientX;
    pointer.y = event.clientY;

    if (!pointerDragged && hypot(event.clientX - pointer.startX, event.clientY - pointer.startY) >= 5) {
      pointerDragged = true;
    }

    if (activePointers.size === 1 && pointerDragged && event.pointerType === 'touch' && !freeView) {
      // Touch: one finger orbits the selected world, the natural phone gesture.
      travel = null;
      cinematicOrbitTime = 0;
      queueOrbit(dx * 1.15, dy * 1.15);
      return;
    }

    if (activePointers.size === 1 && pointerDragged) {
      travel = null;
      cinematicOrbitTime = 0;
      const sensitivity = event.pointerType === 'touch' ? -1.4 : 1.4;
      look.pendingX += dx * sensitivity;
      look.pendingY += dy * sensitivity;
      return;
    }

    if (activePointers.size === 2) {
      const [first, second] = activePointers.values();
      const distance = hypot(first.x - second.x, first.y - second.y);
      if (previousPinchDistance > 0) {
        travel = null;
        cinematicOrbitTime = 0;
        zoomTowardFocus((distance - previousPinchDistance) * 0.005);
        // two fingers moving together look around (each finger reports
        // its own move, so half the motion per event)
        if (event.pointerType === 'touch') {
          look.pendingX -= dx * 0.7;
          look.pendingY -= dy * 0.7;
        }
      }
      previousPinchDistance = distance;
      pointerDragged = true;
    }
  });

  const endPointer = (event) => {
    if (tourSwipe && tourSwipe.id === event.pointerId) {
      const dx = event.clientX - tourSwipe.x;
      const dy = event.clientY - tourSwipe.y;
      tourSwipe = null;
      if (tour && event.type === 'pointerup') {
        if (abs(dx) > 60 && abs(dx) > abs(dy) * 1.5) skipTourShot(dx < 0 ? 1 : -1);
        else if (hypot(dx, dy) < 12) stopTour();
      }
      return;
    }
    if (orbitDrag && orbitDrag.pointerId === event.pointerId) orbitDrag = null;
    activePointers.delete(event.pointerId);
    // a flick keeps the world turning (an aborted gesture does not)
    if (!orbitDrag && activePointers.size === 0) {
      if (event.type === 'pointerup') releaseOrbit();
      else cancelGlide();
    }
    if (activePointers.size < 2) previousPinchDistance = 0;
  };
  addEventListener('pointerup', endPointer);
  addEventListener('pointercancel', endPointer);
}

/** Reset gestures when the window loses focus. */
function bindPointerReset() {
  addEventListener('blur', () => {
    releaseMovementKeys();
    activePointers.clear();
    orbitDrag = null;
    previousPinchDistance = 0;
    cancelGlide();
    for (const button of touchPadElement?.querySelectorAll('button.on') || []) button.classList.remove('on');
  });
}

/** A click (not a drag) captures the mouse for free flight. */
function bindCanvasClick() {
  canvas.addEventListener('click', () => {
    if (pointerDragged) {
      pointerDragged = false;
      return;
    }
    if (!menuOpen && !travel && !coarsePointer && !activePopover) requestPointerLockOnCanvas();
  });
}

function bindPointerLook() {
  bindLockedMouseLook();
  bindPointerDown();
  bindPointerMove();
  bindPointerReset();
  bindCanvasClick();
}

function bindWheel() {
  addEventListener('wheel', (event) => {
    // A trackpad pinch arrives as Ctrl+wheel: zoom the view, not the web page.
    const pinch = event.ctrlKey;
    if (pinch) event.preventDefault();
    if (menuOpen || travel || activePopover) return;
    // Scrolling a panel (info card, lists, toolbar) must not move the camera.
    if (event.target?.closest?.('#card,#pick,#evp,#hud,#tip,#i')) return;
    // Shift is the descent key, and most systems turn Shift+wheel into a
    // sideways scroll. Any other sideways scroll (a trackpad swipe) is not a
    // zoom: it must not end the tour or narrow the field of view.
    const deltaY = event.deltaY || (event.shiftKey ? event.deltaX : 0);
    if (!deltaY) return;
    stopTour();
    if (event.altKey) {
      setFov(fovDegrees * (deltaY > 0 ? 1.12 : 0.89));
      updateHud();
      return;
    }
    // line-based wheels (deltaMode 1) report ~3 units a notch, pixels ~100
    const pixels = deltaY * (event.deltaMode === 1 ? 33 : 1);
    // eased in over a few frames, toward the point under the cursor
    if (document.pointerLockElement === canvas) queueZoom(-pixels * (pinch ? 0.010 : 0.0012));
    else {
      const rect = canvas.getBoundingClientRect();
      queueZoom(-pixels * (pinch ? 0.010 : 0.0012),
        ((event.clientX - rect.left) / max(rect.width, 1)) * 2 - 1,
        1 - ((event.clientY - rect.top) / max(rect.height, 1)) * 2);
    }
  }, { passive: false });
}

/** Touch fly pad for phones/tablets. Feeds the same movement object as WASD. */
function initTouchPad() {
  touchPadElement = $('touch');
  if (!touchPadElement) return;

  for (const button of touchPadElement.querySelectorAll('button[data-k]')) {
    const key = button.dataset.k;
    const set = (value) => {
      if (key === 'f') movement.forward = value;
      else if (key === 'b') movement.backward = value;
      else if (key === 'l') movement.left = value;
      else if (key === 'r') movement.right = value;
      else if (key === 'u') movement.rise = value;
      else if (key === 'd') movement.sink = value;
      button.classList.toggle('on', !!value);
    };

    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      button.setPointerCapture?.(event.pointerId);
      ensureAudioStarted();
      travel = null;
      cinematicOrbitTime = 0;
      set(1);
    });

    const end = (event) => { event.preventDefault(); set(0); };
    button.addEventListener('pointerup', end);
    button.addEventListener('pointercancel', end);
    button.addEventListener('lostpointercapture', () => set(0));
  }
}

