// ============================================================================
// app-state.js — mutable state shared by the camera, renderer, and UI.
// Keeping it in one place makes the frame loop's inputs and outputs explicit;
// nothing here talks to the DOM or the GPU by itself.
// ============================================================================

/** Camera pose/velocity. Rotation is yaw/pitch; the basis vectors are derived. */
const camera = {
  x: 0, y: 0, z: 0,
  yaw: 0, pitch: 0,
  forwardX: 0, forwardY: 0, forwardZ: 0,
  rightX: 0, rightY: 0, rightZ: 0,
  upX: 0, upY: 0, upZ: 0,
  velocityX: 0, velocityY: 0, velocityZ: 0,
};

/** Simulation day (J2000-relative), animation seconds, and HUD refresh timer. */
const clock = { simDays: 0, animSeconds: 0, hudSeconds: 0 };

/** Digital movement inputs, shared by keyboard and touch pad. */
const movement = { forward: 0, backward: 0, left: 0, right: 0, up: 0, down: 0, rise: 0, sink: 0, warp: 0 };

/** Raw and smoothed look deltas (pointer movement is integrated across frames). */
const look = { pendingX: 0, pendingY: 0, accumulatorX: 0, accumulatorY: 0, smoothedX: 0, smoothedY: 0 };

// ---------------------------------------------------------------------------
// Navigation and view flags
// ---------------------------------------------------------------------------
let focus = 6;              // index into BODY
let travel = null;          // active camera fly-to, or null
let eventLook = -1;         // body an event view faces (exposure follows it while in frame)
let cinematicOrbitTime = 0; // 0 = off; otherwise phase of the orbit camera
let followFocus = true;     // translate the camera with the focused body
let freeView = false;       // G: six-degree-of-freedom flight, no world as reference
let orbitDrag = null;       // active right-drag orbit gesture
let tour = null;            // active guided Grand Tour, or null
let menuOpen = true;
let hud = false;
let labels = true;
let orbits = true;
// the minimap would cover the clock on a phone; N or the Map button shows it
let minimapVisible = !headlessMode && !(typeof innerWidth === "number" && innerWidth < 600);
let infoVisible = false;
let photoMode = false;
let photoFilter = 0; // 0 none, 1 mono, 2 warm, 3 cool
// Render pixels per on-screen pixel while a photo is captured (1 otherwise):
// pixel-sized effects (star glare, bloom) keep their angular size in a 4K still.
let photoPixelScale = 1;
let toneMapper = toneMapperIndex(queryParams.get('tone')); // 0 ACES, 1 AgX, 2 PBR Neutral
let activePopover = null;   // 'pick' | 'evp' | null
/** The menu, photo mode and the tour fade the HUD out: its buttons must not answer either. */
const hudHidden = () => menuOpen || photoMode || !!tour;

// ---------------------------------------------------------------------------
// Application lifecycle
// ---------------------------------------------------------------------------
let loadProgress = 0;
let deviceDead = false;
let experienceBegun = false;

// ---------------------------------------------------------------------------
// Follow-body bookkeeping. When the focused body moves, the whole camera is
// translated by the same delta so close-range navigation feels stable.
// ---------------------------------------------------------------------------
let lastFocusIndex = -1;
let worldNeedsUpdate = true;
let lastSimulatedDay = NaN;
const lastFocusPosition = new Float64Array(3);

// ---------------------------------------------------------------------------
// Field of view
// ---------------------------------------------------------------------------
let fovDegrees = 50;
let tanHalfFov = tan(0.5 * 50 * DEG);
// Near plane. 0.01 (64 km) unless a small world is closer than that: then a
// power of two below 30% of the gap to its surface, so a camera a few km over
// Phobos or a comet nucleus does not clip it (see updateNearPlane).
const NEAR_MAX = 0.01;
let NEAR = NEAR_MAX;

// ---------------------------------------------------------------------------
// Time controls. The palette is ordered from 10 years/s backwards to 10
// years/s forwards, with zero in the middle. Above 200 d/s the heliocentric
// orbit lines switch to their cheap Keplerian form (see main.js).
// ---------------------------------------------------------------------------
const YEAR_DAYS = 365.25;
const SPEEDS = [
  -10 * YEAR_DAYS, -5 * YEAR_DAYS, -2 * YEAR_DAYS, -YEAR_DAYS,
  -200, -40, -7, -1.5, -0.5, -0.1, -1 / 24, -1 / 1440, -1 / 86400,
  0,
  1 / 86400, 1 / 1440, 1 / 48, 1 / 24, 0.1, 0.5, 1.5, 7, 40, 200,
  YEAR_DAYS, 2 * YEAR_DAYS, 5 * YEAR_DAYS, 10 * YEAR_DAYS,
];
const SPEED_LABELS = I18N.en.speeds;
const PAUSE_INDEX = SPEEDS.indexOf(0);
const REALTIME_INDEX = SPEEDS.indexOf(1 / 86400);
let speedIndex = REALTIME_INDEX;
let simulationSpeed = 0;
let resumeSpeedIndex = REALTIME_INDEX;

/** Select a time speed; pausing remembers the last non-paused speed. */
function setSpeed(index) {
  speedIndex = clamp(index, 0, SPEEDS.length - 1);
  if (speedIndex !== PAUSE_INDEX) resumeSpeedIndex = speedIndex;
}

// ---------------------------------------------------------------------------
// Exposure (auto-adapted each frame)
// ---------------------------------------------------------------------------
let exposure = 1;
let exposureTarget = 1;
