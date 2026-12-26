// ============================================================================
// quality.js — quality preset, device capability detection, and persisted
// user preferences. This file must load before anything that allocates GPU
// resources, because it decides texture sizes, sample counts, and particle
// budgets.
// ============================================================================

const queryParams = new URLSearchParams(location.search);
const coarsePointer = matchMedia('(pointer:coarse)').matches;
const deviceMemoryGb = navigator.deviceMemory;

/** Persist a small preference without ever throwing in private browsing. */
function saveSetting(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage can be unavailable; the app still works with in-memory defaults.
  }
}

function readSavedQualityLevel() {
  try {
    return parseInt(localStorage.getItem('solaris') || '', 10);
  } catch {
    return NaN;
  }
}

/**
 * Quality levels: 0 = high, 1 = medium, 2 = low.
 * An explicit `?q=` wins; otherwise a previously persisted choice wins; the
 * last resort is a conservative guess based on pointer type and device memory.
 */
function resolveQualityLevel() {
  const qualityParam = (queryParams.get('q') || '').toLowerCase();
  if (qualityParam === 'low') return 2;
  if (qualityParam === 'medium') return 1;
  if (qualityParam === 'high') return 0;

  const savedLevel = readSavedQualityLevel();
  if (savedLevel >= 0 && savedLevel <= 2) return savedLevel;
  if (coarsePointer) return deviceMemoryGb > 7 ? 1 : 2;
  return deviceMemoryGb <= 4 ? 2 : 0;
}

const qualityLevel = resolveQualityLevel();

/** Reload with another preset. A `q` in the link outranks the saved choice, so it changes too. */
function restartWithQuality(level) {
  saveSetting('solaris', String(level));
  const url = new URL(location.href);
  if (url.searchParams.has('q')) url.searchParams.set('q', ['high', 'medium', 'low'][level]);
  if (url.href === location.href) location.reload();
  else location.replace(url.href);
}

/** Was the graphics device already lost in this tab in the last ten minutes? Records this loss. */
function deviceLostAgain() {
  try {
    const last = Number(sessionStorage.getItem('solarisLost'));
    sessionStorage.setItem('solarisLost', String(Date.now()));
    return Date.now() - last < 6e5;
  } catch {
    return true;
  }
}
/** Headless screenshot mode: fixed clock, no menu, no adaptive resolution. */
const headlessMode = queryParams.has('shot');
/** Opt-in temporal supersampling; off by default because it needs a reset on camera motion. */
const taaMode = queryParams.has('taa');
const native60Mode = queryParams.has('native60');
const renderMatch = /^(\d+)x(\d+)$/.exec(queryParams.get('render') || '');
const forcedRenderWidth = renderMatch ? Math.max(320, Math.min(7680, parseInt(renderMatch[1], 10))) : 0;
const forcedRenderHeight = renderMatch ? Math.max(200, Math.min(4320, parseInt(renderMatch[2], 10))) : 0;
const adaptiveMode = !native60Mode && (queryParams.has('adaptive') || (qualityLevel === 0 && !headlessMode && !queryParams.has('noadaptive')));
// The tour paces itself at every quality level: a glide shows each dropped frame.
const tourAdaptive = !native60Mode && !headlessMode && !queryParams.has('noadaptive');
// Detail ladder: quality drops before resolution, so the render targets never
// have to be recreated. `?detail=0.7` pins it for benchmarks.
const detailParam = parseFloat(queryParams.get('detail') || '');
const detailAdaptive = !Number.isFinite(detailParam);
const dofMode = queryParams.has('dof');
const histogramMode = queryParams.has('histogram');
const ssaoMode = queryParams.has('ssao');
let perfDetail = detailAdaptive ? 1 : Math.max(0.5, Math.min(1, detailParam));
// The controller sets the target; perfDetail eases toward it so a change of
// budget fades in over a couple of seconds instead of popping.
let perfDetailTarget = perfDetail;

// Derived feature budgets. Every GPU allocation reads these instead of
// hard-coding its own thresholds.
// WebGPU only guarantees 1×/4× MSAA for these HDR targets on all adapters.
const msaaRequested = queryParams.get('msaa') === '4' || queryParams.has('msaa4') || queryParams.has('msaa');
// FXAA 1x is the default even on high: 4x MSAA multiplies the memory and the
// bandwidth of every HDR target. ?msaa=4 restores the quality-first MSAA path.
const AA = taaMode ? 4 : (qualityLevel > 1 || !msaaRequested) ? 1 : 4;   // MSAA sample count (TAA needs a multisampled depth resolve)
const OCT = qualityLevel > 1 ? 3 : qualityLevel ? 4 : 6; // octaves for procedural detail
const SKY = qualityLevel > 1 ? 512 : 1024;           // cubemap face size
const DPRMAX = qualityLevel > 1 ? 1 : qualityLevel ? 1.2 : 1.35;
const PIXEL_BUDGET = qualityLevel > 1 && !headlessMode ? 90e4 : 1600 * 900; // pixels rendered at most
const PIXMIN = qualityLevel > 1 ? 32e4 : 36e4;       // adaptive-resolution floor
const RING_PART_N = qualityLevel > 1 ? 7000 : qualityLevel ? 16000 : 26000;
/** Radii shaded per pixel of Saturn's ring sheet, at most (W_RING). */
const RING_TAPS = qualityLevel > 1 ? 2 : qualityLevel ? 3 : 5;
const RING_NEAR_LEVELS = 8;
const RING_NEAR_GRID = qualityLevel > 1 ? 34 : qualityLevel ? 44 : 56;
/** Bloom pyramid levels, half to 1/64 of the render size (W_BLOOM_*). */
const BLOOM_N = 6;
