// ============================================================================
// pointer.js — mouse look, drag/pinch, wheel zoom, and the touch fly pad.
// Never moves the camera directly except through camera.js helpers.
// ============================================================================

const activePointers = new Map();
let previousPinchDistance = 0;
let pointerDragged = false;
let hadPointerLock = false;
let touchPadElement = null;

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
    if (activePointers.size === 0) pointerDragged = false;
    activePointers.set(event.pointerId, {
      x: event.clientX, y: event.clientY,
      startX: event.clientX, startY: event.clientY,
    });
    if (activePointers.size === 2) previousPinchDistance = 0;
  });
}

/** Drag to look, two-finger pinch to zoom. */
function bindPointerMove() {
  addEventListener('pointermove', (event) => {
    if (document.pointerLockElement === canvas || !activePointers.has(event.pointerId) || menuOpen) return;

    const pointer = activePointers.get(event.pointerId);
    const dx = event.clientX - pointer.x;
    const dy = event.clientY - pointer.y;
    pointer.x = event.clientX;
    pointer.y = event.clientY;

    if (!pointerDragged && hypot(event.clientX - pointer.startX, event.clientY - pointer.startY) >= 5) {
      pointerDragged = true;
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
      }
      previousPinchDistance = distance;
      pointerDragged = true;
    }
  });

  const endPointer = (event) => {
    activePointers.delete(event.pointerId);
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
    previousPinchDistance = 0;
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
    if (menuOpen || travel || activePopover) return;
    if (event.altKey) {
      setFov(fovDegrees * (event.deltaY > 0 ? 1.12 : 0.89));
      updateHud();
      return;
    }
    zoomTowardFocus(-event.deltaY * 0.0012);
  }, { passive: true });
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
      else if (key === 'u') movement.up = value;
      else if (key === 'd') movement.down = value;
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

