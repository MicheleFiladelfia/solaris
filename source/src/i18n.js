// ============================================================================
// i18n.js — every user-facing string. The app is English-only; the rest of
// the code still goes through T(key) so wording lives in one place.
// ============================================================================

const lang = 'en';

/**
 * The fast-flight modifier shown to the user. Ctrl and Alt both work, but on
 * Windows and Linux Ctrl+W closes the tab and no page can prevent it.
 */
const BOOST_KEY = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform || '') ? 'Ctrl' : 'Alt';

const I18N = {
  en: {
    title: 'Solaris — an ultrarealistic solar system, made of code',
    brand: 'WebGPU · no assets · one file',
    engine: 'Solaris · procedural ephemeris engine',
    loading: 'Loading',
    loadingWake: 'Waking the graphics device…', loadingRead: 'Reading the ephemerides…', loadingChart: 'Charting the continents…', loadingShaders: 'Compiling shaders…', loadingSky: 'Baking the sky…', loadingLight: 'Lighting the worlds…', loadingReady: 'Ready.',
    errWebGpu: 'This browser does not offer WebGPU.', errInsecure: 'WebGPU only works on a secure page: open this address over HTTPS or from localhost.', errAdapter: 'No compatible graphics adapter was found. Check that hardware acceleration is on.', errLost: 'The graphics device was lost. Reload the page to try again.',
    errTitle: 'WebGPU required',
    errHint: 'Solaris renders entirely on the GPU via WebGPU. Open this page in Chrome 113+, Edge 113+, Safari 26+, or a WebGPU-enabled Firefox.',
    reload: 'Reload', tryLow: 'Try Low Detail',
    sub: 'An ultrarealistic solar system, computed from Keplerian elements and procedural matter. Every world is drawn from mathematics — no textures, no models, no engine.',
    begin: 'Free explore', resume: 'Resume', beginTour: 'Cinematic tour', tourHint: 'From the Sun to Pluto and back in under four minutes', exploreHint: 'Fly anywhere yourself', detail: 'Detail', high: 'High', med: 'Medium', low: 'Low',
    now: 'Now', orbits: 'Orbits', labels: 'Names', map: 'Map', orbit: 'Auto-orbit', freeView: 'Free view', sound: 'Sound',
    info: 'Info', photo: 'Photo', snap: 'Snap (K)', exit: 'Exit', photoHint: 'Press K to snap · U filter', share: 'Share', scale1: '1:1', events: 'Events', menu: 'Menu',
    toastSnap: 'Snapshot saved', toastSnap4k: '4K snapshot saved', toastSnap8k: '8K snapshot saved', filter: 'Filter', filterNone: 'None', filterMono: 'Mono', filterWarm: 'Warm', filterCool: 'Cool', toneMapping: 'Tone map', toneAces: 'ACES', toneAgx: 'AgX', tonePbr: 'PBR Neutral', toastRings: 'Inside the rings · WASD to fly', toastLink: 'View link copied', toastLinkFail: 'Could not copy link',
    toastPhoto: 'Photo mode · Press K to snap · F or Esc to exit', toastCursorFree: 'Cursor unlocked · Click sky to look · Esc for menu', noMatch: 'No matching worlds', solarSystem: 'Solar System',
    followOn: 'Follow target on · G to release', followOff: 'Free camera · G to follow target',
    freeOn: 'Free view · no reference world · mouse to turn, Q/E to roll · G to return',
    freeOnTouch: 'Free view · no reference world · drag to turn, use the flight pad',
    freeOff: 'Following the selected world again',
    regionKuiper: 'Kuiper belt', regionHeliosheath: 'heliosheath', regionInterstellar: 'interstellar space', regionOort: 'Oort cloud',
    tourStart: 'Cinematic tour · Esc or any flight key to leave', tourSkip: 'Esc exit · → next · ← previous', tourSpeed: 'Tour speed', tourLoad: 'Loading the tour', tourOdo: 'Light from the Sun', tourWarp: '{n} × the speed of light', toastRangeEnd: 'Ephemerides cover 1800–2100: time paused at the edge',
    srTourStart: 'Cinematic tour started. Press Escape to stop.', srTourStop: 'Tour: {name}.', srTourEnd: 'Tour complete.',
    search: 'Search 66 worlds & probes…', type: 'Type', radius: 'Radius', mass: 'Mass', grav: 'Gravity',
    canvasLabel: 'Interactive 3D solar system, focused on {name}. Use Tab for the world picker and the HUD buttons for navigation.',
    srWorld: 'Focused on {name}.', srTime: 'Time speed: {speed}.', srScale: 'Scale: {scale}.',
    temp: 'Temp', day: 'Day', year: 'Orbit', dist: 'Camera distance', sunDist: 'From Sun', phase: 'Phase angle', meteors: 'Meteors', sporadic: 'Sporadic', lunarPhase: 'Lunar phase', season: 'Season', subsolar: 'Sun overhead at', seasonNSpring: 'Northern spring', seasonNSummer: 'Northern summer', seasonNAutumn: 'Northern autumn', seasonNWinter: 'Northern winter', dustSeason: 'dust season', phaseNew: 'New Moon', phaseWaxingCrescent: 'Waxing crescent', phaseFirstQuarter: 'First quarter', phaseWaxingGibbous: 'Waxing gibbous', phaseFull: 'Full Moon', phaseWaningGibbous: 'Waning gibbous', phaseLastQuarter: 'Last quarter', phaseWaningCrescent: 'Waning crescent', illum: 'Illuminated', fov: 'FOV', speed: 'Camera speed',
    dustStorm: 'global dust storm',
    weather: 'Weather', sl9Scars: 'Shoemaker-Levy 9 impact scars', sebFading: 'South Equatorial Belt fading', sebFaded: 'South Equatorial Belt faded', sebRevival: 'SEB revival outbreak', greatWhiteSpot: 'Great White Spot', darkSpot: 'dark spot',
    sunspots: 'Sunspot number', cycleMin: 'solar minimum', cycleRising: 'cycle rising', cycleMax: 'solar maximum', cycleFalling: 'cycle declining',
    orbVel: 'Orbital speed', lightTime: 'Light time', relEarth: 'vs Earth', parent: 'Parent', moons: 'Moons & probes',
    gStar: 'Star', gPlanets: 'Planets', gDwarfs: 'Dwarf Planets & Comets', gAsteroids: 'Asteroids', gMoons: 'Moons', gProbes: 'Spacecraft',
    keysTouch: [
      ['One finger', 'Orbit the selected world'],
      ['Pinch', 'Zoom in and out'],
      ['Two fingers', 'Drag to look around'],
      ['Tap a name', 'Fly to that world · tap the world name at the top for all 66'],
      ['Tour', 'Swipe left / right to skip · tap to take the controls'],
      ['Free view', 'The flight pad appears: fly anywhere, no reference world'],
    ],
    hintTouch: 'drag orbit · pinch zoom · two fingers look ·',
    keys: [
      ['W A S D', `Fly · <b>Space</b> up · <b>Shift</b> down · <b>${BOOST_KEY}</b> fast · <b>Scroll</b> zoom`],
      ['1 – 9, 0', 'Travel to Sun, Mercury … Pluto (repeat for moons) · <b>Tab</b> all 66 worlds'],
      ['[ ] · R · G', 'Previous / next world · recenter view · <b>\\</b> orbit cam · <b>G</b> free view (Q/E roll) · <b>Y</b> cinematic tour · <b>B</b> inside Saturn’s rings'],
      ['+ - · , .', 'Faster / slower or reverse time · <b>P</b> pause · <b>T</b> real-time Now'],
      ['Z X C', 'Telescope FOV zoom in / out / reset 50°'],
      ['O L N I', 'Orbit lines · names · minimap · scientific info'],
      ['F K U V', 'Photo mode (<b>K</b> snapshot inside) · filter · 1:1 true scale'],
      ['Ctrl / Cmd + K', 'Command palette · search every world'],
      ['H M Esc', 'Telemetry · sound · menu'],
    ],
    footer: 'Scale: body sizes and moon distances are true; heliocentric distances are compressed by default (toggle <b>V</b> for 1:1 scale). Orbits, IAU poles, planet phases and eclipses are approximate.',
    hint: `<b>WASD</b> fly · <b>${BOOST_KEY}</b> fast · <b>RMB</b> orbit · <b>Tab</b> worlds ·`,
    speeds: [
      '-10 yr / s', '-5 yr / s', '-2 yr / s', '-1 yr / s',
      '-200 d / s', '-40 d / s', '-1 wk / s', '-1.5 d / s', '-12 h / s',
      '-2.4 h / s', '-1 h / s', '-1 min / s', '-1 s / s', 'paused',
      'real time', '1 min / s', '30 min / s', '1 h / s', '2.4 h / s',
      '12 h / s', '1.5 d / s', '1 wk / s', '40 d / s', '200 d / s',
      '1 yr / s', '2 yr / s', '5 yr / s', '10 yr / s',
    ],
    types: { 'G2V Star': 'Star', 'Terrestrial': 'Terrestrial', 'Gas Giant': 'Gas Giant', 'Ice Giant': 'Ice Giant', 'Dwarf Planet': 'Dwarf Planet', 'Comet': 'Comet', 'Asteroid': 'Asteroid', 'Moon': 'Moon', 'Spacecraft': 'Spacecraft', 'World': 'World' },
    tips: { bn: 'Jump to real-time UTC (T)', bev: 'Astronomical events', bslow: 'Slower / reverse time (- / ,)', bpause: 'Pause / resume time (P)', bfast: 'Faster time (+ / .)', sp: 'Cycle time speed (- / +)', bp: 'Previous world', fo: 'Open world picker (Tab)', bnx: 'Next world', dp: 'Jump to date', to: 'Show or hide orbit lines (O)', tl: 'Show or hide names (L)', tm: 'Toggle minimap (N)', ti: 'Scientific info (I)', tc: 'Slowly circle the selected world (\\)', tg: 'Free view: fly with no reference world, Q/E roll (G)', tv: 'Toggle 1:1 true scale (V)', tf: 'Photo mode — hide HUD & snap PNG (F)', tk: 'Save high-res PNG snapshot (K)', texit: 'Exit photo mode (F / Esc)', tshare: 'Copy shareable link', ts: 'Toggle sound (M)', tu: 'Menu (Esc)', map: 'Minimap' },
    mapLabel: 'Solar system minimap. Press Enter to open the world picker.',
    searchLabel: 'Search worlds and spacecraft',
    scaleTrue: '1:1', scaleCompressed: 'CINEMATIC',
    scaleTrueTip: 'Heliocentric distances are 1:1; body sizes are real.',
    scaleCompressedTip: 'Heliocentric distances are compressed for navigation; press V for 1:1 scale.',
    traveling: 'TRAVEL',
    fps: 'fps', worlds: 'worlds',
  },
};

/** Translate a dictionary key, falling back to English and then to the key itself. */
const T = (key) => I18N.en[key] ?? key;
