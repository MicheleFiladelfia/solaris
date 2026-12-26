// ============================================================================
// dom.js — the DOM shell and the boot/error UI.
// No simulation logic lives here: only element lookup, the loading progress
// bar, and the fatal-error presentation used before the renderer exists.
// ============================================================================

const $ = (id) => document.getElementById(id);
const canvas = $('c');
const mapCanvas = $('map');
const mapContext = mapCanvas.getContext('2d');
const info = $('i');
const bodyElement = document.body;
/** Phones and tablets: touch-first controls (orbit, pinch, swipe). */
const touchDevice = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

$('s').textContent = T('loadingWake');
$('lk').textContent = T('engine');
$('brand').textContent = T('brand');

/**
 * Advance the boot progress bar and optionally await its animation.
 * Headless screenshots and reduced-motion users skip the animation entirely.
 */
const setLoadingProgress = (message, target, durationMs) => {
  if (!deviceDead) $('s').textContent = message;

  const bar = $('b');
  bar.setAttribute('aria-valuenow', String(Math.round(target * 100)));
  if (headlessMode || reducedMotion) {
    bar.style.transform = `scaleX(${target})`;
    loadProgress = target;
    return Promise.resolve();
  }

  const duration = Math.min(durationMs, 240);
  const animation = bar.animate(
    { transform: [`scaleX(${loadProgress})`, `scaleX(${target})`] },
    { duration, fill: 'forwards', easing: 'cubic-bezier(.3,.5,.5,1)' },
  );
  loadProgress = target;
  return Promise.race([
    animation.finished.catch(() => 0),
    new Promise((resolve) => setTimeout(resolve, document.hidden ? 0 : duration + 80)),
  ]);
};

let toastTimer = 0;

/** Show a transient status toast at the bottom center of the screen. */
function showToast(message, durationMs = 2200) {
  if (headlessMode) return;
  const toast = $('toast');
  if (!toast) return;
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.className = 'on';
  toastTimer = setTimeout(() => { toast.className = ''; }, durationMs);
}

/** Show a fatal startup error and make every interactive panel inert. */
function showFatalError(message, options = {}) {
  bodyElement.className = 'e';
  // the canvas too: a click beside the message would capture the mouse
  for (const id of ['c', 'u', 'lab', 'hud', 'tip', 'photobar', 'map', 'pick', 'evp', 'card', 'touch']) {
    if ($(id)) $(id).inert = true;
  }
  $('l').inert = true;
  $('wt').textContent = T('errTitle');
  $('wm').textContent = message;
  $('wh').textContent = T('errHint');
  const reloadBtn = $('wr');
  reloadBtn.textContent = T('reload');
  reloadBtn.onclick = () => location.reload();
  const lowBtn = $('wl');
  if (options.allowLowDetail && qualityLevel < 2) {
    lowBtn.hidden = false;
    lowBtn.textContent = T('tryLow');
    lowBtn.onclick = () => restartWithQuality(2);
  } else {
    lowBtn.hidden = true;
  }
  $('w').className = 'on';
  // the rest of the page is inert now: the keyboard starts on the first action
  reloadBtn.focus();
}

/** Abort boot when WebGPU is unavailable; the wrapper reports the message. */
function failWithoutWebGpu(message) {
  showFatalError(message);
  const error = new Error('webgpu unavailable');
  error.handled = true;
  throw error;
}
