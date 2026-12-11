// ============================================================================
// i18n.js — language preference and the compact EN/IT dictionary.
// All user-facing strings live here; the rest of the app only calls T(key).
// ============================================================================

const LANGUAGE_STORAGE_KEY = 'solarisLang';

/** Read the persisted language, or auto-detect Italian from the browser locale. */
function loadLanguage() {
  try {
    const saved = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (saved === 'it' || saved === 'en') return saved;
  } catch {
    // Storage can be unavailable; fall back to browser locale detection.
  }
  return typeof navigator !== 'undefined' && navigator.language && navigator.language.toLowerCase().startsWith('it')
    ? 'it'
    : 'en';
}

let lang = loadLanguage();

const I18N = {
  en: {
    title: 'Solaris — an ultrarealistic solar system, made of code',
    brand: 'WebGPU · no assets · one file',
    engine: 'Solaris · procedural ephemeris engine',
    loading: 'Loading',
    loadingWake: 'Waking the graphics device…', loadingRead: 'Reading the ephemerides…', loadingChart: 'Charting the continents…', loadingShaders: 'Compiling shaders…', loadingSky: 'Baking the sky…', loadingLight: 'Lighting the worlds…', loadingReady: 'Ready.',
    errWebGpu: 'This scene needs WebGPU. Try a current Chrome or Edge.', errAdapter: 'No compatible WebGPU adapter was found. Try a current Chrome or Edge.', errLost: 'The graphics device was lost. Reload the page to try again.',
    errTitle: 'WebGPU required',
    errHint: 'Solaris renders entirely on the GPU via WebGPU. Open this page in Chrome 113+, Edge 113+, Safari 26+, or a WebGPU-enabled Firefox.',
    reload: 'Reload', tryLow: 'Try Low Detail',
    sub: 'An ultrarealistic solar system, computed from Keplerian elements and procedural matter. Every world is drawn from mathematics — no textures, no models, no engine.',
    begin: 'Begin', resume: 'Resume', detail: 'Detail', high: 'High', med: 'Medium', low: 'Low',
    now: 'Now', orbits: 'Orbits', labels: 'Labels', map: 'Map', orbit: 'Orbit', sound: 'Sound',
    info: 'Info', photo: 'Photo', snap: 'Snap', share: 'Share', scale1: '1:1', events: 'Events', menu: 'Menu',
    toastSnap: 'Snapshot saved', toastSnap4k: '4K snapshot saved', toastSnap8k: '8K snapshot saved', filter: 'Filter', filterNone: 'None', filterMono: 'Mono', filterWarm: 'Warm', filterCool: 'Cool', toneMapping: 'Tone map', toneAces: 'ACES', toneAgx: 'AgX', tonePbr: 'PBR Neutral', toastRings: 'Inside the rings · WASD to fly', toastLink: 'View link copied', toastLinkFail: 'Could not copy link',
    toastPhoto: 'Photo mode · Press F or Esc to exit', noMatch: 'No matching worlds',
    followOn: 'Follow target on · G to release', followOff: 'Free camera · G to follow target',
    tourStart: 'Grand Tour started · move to cancel', tourEnd: 'Grand Tour complete',
    srTourStart: 'Grand Tour started. Press Y again to stop.', srTourStop: 'Grand Tour: now visiting {name}.', srTourEnd: 'Grand Tour complete.',
    search: 'Search 61 worlds & probes…', type: 'Type', radius: 'Radius', mass: 'Mass', grav: 'Gravity',
    canvasLabel: 'Interactive 3D solar system, focused on {name}. Use Tab for the world picker and the HUD buttons for navigation.',
    srWorld: 'Focused on {name}.', srTime: 'Time speed: {speed}.', srScale: 'Scale: {scale}.',
    temp: 'Temp', day: 'Day', year: 'Orbit', dist: 'Camera distance', sunDist: 'From Sun', phase: 'Phase angle', illum: 'Illuminated', fov: 'FOV', speed: 'Camera speed',
    orbVel: 'Orbital speed', lightTime: 'Light time', relEarth: 'vs Earth', parent: 'Parent', moons: 'Moons & probes',
    gStar: 'Star', gPlanets: 'Planets', gDwarfs: 'Dwarf Planets & Comet', gAsteroids: 'Asteroids', gMoons: 'Moons', gProbes: 'Spacecraft',
    keys: [
      ['W A S D', 'Fly · <b>Space</b> up · <b>Shift</b> down · <b>Option/Alt</b> fast · <b>Scroll</b> zoom'],
      ['1 – 9, 0', 'Travel to Sun, Mercury … Pluto (repeat for moons) · <b>Tab</b> all 61 worlds'],
      ['[ ] · R · G', 'Previous / next world · recenter view · <b>\\</b> orbit cam · <b>G</b> follow target · <b>Y</b> Grand Tour · <b>B</b> inside Saturn’s rings'],
      [', . · P T', 'Reverse / speed up / pause / real-time Now'],
      ['Z X C', 'Telescope FOV zoom in / out / reset 50° · <b>+ / -</b> exposure EV'],
      ['O L N I', 'Orbits · labels · minimap · scientific info'],
      ['F K U V', 'Photo mode · PNG snapshot (4K/8K) · filter · 1:1 true scale'],
      ['Ctrl / Cmd + K', 'Command palette · search every world'],
      ['H M Esc', 'Telemetry · sound · menu'],
    ],
    footer: 'Scale: body sizes and moon distances are true; heliocentric distances are compressed by default (toggle <b>V</b> for 1:1 scale). Orbits, IAU poles, planet phases and eclipses are approximate.',
    hint: '<b>WASD</b> fly · <b>RMB</b> orbit · <b>Tab</b> worlds · <b>Z/X</b> FOV ·',
    speeds: ['-200 d / s', '-40 d / s', '-1 wk / s', '-1.5 d / s', '-12 h / s', '-2.4 h / s', '-1 h / s', '-1 min / s', '-1 s / s', 'paused', 'real time', '1 min / s', '30 min / s', '1 h / s', '2.4 h / s', '12 h / s', '1.5 d / s', '1 wk / s', '40 d / s', '200 d / s'],
    types: { 'G2V Star': 'Star', 'Terrestrial': 'Terrestrial', 'Gas Giant': 'Gas Giant', 'Ice Giant': 'Ice Giant', 'Dwarf Planet': 'Dwarf Planet', 'Comet': 'Comet', 'Asteroid': 'Asteroid', 'Moon': 'Moon', 'Spacecraft': 'Spacecraft', 'World': 'World' },
    tips: { bn: 'Jump to real-time UTC (T)', bev: 'Astronomical events', bslow: 'Slower / reverse time (,)', bpause: 'Pause / resume time (P)', bfast: 'Faster time (.)', sp: 'Cycle time speed (, / .)', bp: 'Previous world', fo: 'Open world picker (Tab)', bnx: 'Next world', dp: 'Jump to date', to: 'Toggle orbits (O)', tl: 'Toggle labels (L)', tm: 'Toggle minimap (N)', ti: 'Scientific info (I)', tc: 'Cinematic orbit (\\)', tv: 'Toggle 1:1 true scale (V)', tf: 'Photo mode (F)', tk: 'Save PNG snapshot (K)', tshare: 'Copy shareable link', ts: 'Toggle sound (M)', tlang: 'Switch language', ulng: 'Switch language', tu: 'Menu (Esc)', map: 'Minimap' },
    mapLabel: 'Solar system minimap. Press Enter to open the world picker.',
    searchLabel: 'Search worlds and spacecraft',
    scaleTrue: '1:1', scaleCompressed: 'CINEMATIC', exposure: 'EXPOSURE',
    scaleTrueTip: 'Heliocentric distances are 1:1; body sizes are real.',
    scaleCompressedTip: 'Heliocentric distances are compressed for navigation; press V for 1:1 scale.',
    traveling: 'TRAVEL',
    fps: 'fps', worlds: 'worlds',
  },
  it: {
    title: 'Solaris — un sistema solare ultrarealistico, fatto di codice',
    brand: 'WebGPU · nessun asset · un solo file',
    engine: 'Solaris · motore di effemeridi procedurali',
    loading: 'Caricamento',
    loadingWake: 'Risveglio del dispositivo grafico…', loadingRead: 'Lettura delle effemeridi…', loadingChart: 'Disegno dei continenti…', loadingShaders: 'Compilazione degli shader…', loadingSky: 'Cottura del cielo…', loadingLight: 'Illuminazione dei mondi…', loadingReady: 'Pronto.',
    errWebGpu: 'Questa scena richiede WebGPU. Prova una versione recente di Chrome o Edge.', errAdapter: 'Nessun adapter WebGPU compatibile trovato. Prova una versione recente di Chrome o Edge.', errLost: 'Il dispositivo grafico è stato perso. Ricarica la pagina per riprovare.',
    errTitle: 'WebGPU richiesto',
    errHint: 'Solaris viene renderizzato interamente su GPU tramite WebGPU. Apri questa pagina in Chrome 113+, Edge 113+, Safari 26+ o Firefox con WebGPU attivo.',
    reload: 'Ricarica', tryLow: 'Prova Dettaglio Basso',
    sub: 'Un sistema solare ultrarealistico calcolato da effemeridi kepleriane e materia procedurale. Ogni mondo nasce dalla matematica — nessuna texture, nessun modello, nessun motore.',
    begin: 'Inizia', resume: 'Riprendi', detail: 'Dettaglio', high: 'Alto', med: 'Medio', low: 'Basso',
    now: 'Ora', orbits: 'Orbite', labels: 'Nomi', map: 'Mappa', orbit: 'Orbita', sound: 'Audio',
    info: 'Info', photo: 'Foto', snap: 'Scatta', share: 'Condividi', scale1: '1:1', events: 'Eventi', menu: 'Menu',
    toastSnap: 'Snapshot salvato', toastSnap4k: 'Snapshot 4K salvato', toastSnap8k: 'Snapshot 8K salvato', filter: 'Filtro', filterNone: 'Nessuno', filterMono: 'Mono', filterWarm: 'Caldo', filterCool: 'Freddo', toneMapping: 'Tone map', toneAces: 'ACES', toneAgx: 'AgX', tonePbr: 'PBR Neutral', toastRings: 'Dentro gli anelli · WASD per volare', toastLink: 'Link copiato', toastLinkFail: 'Impossibile copiare il link',
    toastPhoto: 'Modalità foto · Premi F o Esc per uscire', noMatch: 'Nessun mondo trovato',
    followOn: 'Inseguimento attivo · G per liberare', followOff: 'Camera libera · G per inseguire il target',
    tourStart: 'Grand Tour avviato · muoviti per annullare', tourEnd: 'Grand Tour completato',
    srTourStart: 'Grand Tour avviato. Premi Y per fermarlo.', srTourStop: 'Grand Tour: ora visiti {name}.', srTourEnd: 'Grand Tour completato.',
    search: 'Cerca 61 mondi e sonde…', type: 'Tipo', radius: 'Raggio', mass: 'Massa', grav: 'Gravità',
    canvasLabel: 'Sistema solare 3D interattivo, centrato su {name}. Usa Tab per il selettore dei mondi e i pulsanti HUD per la navigazione.',
    srWorld: 'Mondo selezionato: {name}.', srTime: 'Velocità del tempo: {speed}.', srScale: 'Scala: {scale}.',
    temp: 'Temp.', day: 'Giorno', year: 'Orbita', dist: 'Distanza camera', sunDist: 'Dal Sole', phase: 'Angolo di fase', illum: 'Illuminazione', fov: 'FOV', speed: 'Velocità camera',
    orbVel: 'Velocità orbitale', lightTime: 'Tempo luce', relEarth: 'vs Terra', parent: 'Pianeta madre', moons: 'Lune e sonde',
    gStar: 'Stella', gPlanets: 'Pianeti', gDwarfs: 'Pianeti Nani e Cometa', gAsteroids: 'Asteroidi', gMoons: 'Lune', gProbes: 'Sonde Spaziali',
    keys: [
      ['W A S D', 'Volo · <b>Spazio</b> su · <b>Shift</b> giù · <b>Option/Alt</b> veloce · <b>Scroll</b> zoom'],
      ['1 – 9, 0', 'Vai al Sole, Mercurio … Plutone (ripeti per le lune) · <b>Tab</b> tutti i 61 mondi'],
      ['[ ] · R · G', 'Mondo precedente / successivo · ricentra · <b>\\</b> orbita cinematografica · <b>G</b> insegui il target · <b>Y</b> Grand Tour · <b>B</b> dentro gli anelli di Saturno'],
      [', . · P T', 'Indietro / avanti nel tempo · pausa · <b>T</b> ora reale'],
      ['Z X C', 'Zoom telescopico FOV / reset 50° · <b>+ / -</b> esposizione EV'],
      ['O L N I', 'Orbite · nomi · minimappa · scheda scientifica'],
      ['F K U V', 'Modalità foto · snapshot PNG (4K/8K) · filtro · scala reale 1:1'],
      ['Ctrl / Cmd + K', 'Palette comandi · cerca ogni mondo'],
      ['H M Esc', 'Telemetria · audio · menu'],
    ],
    footer: 'Scala: dimensioni dei corpi e distanze lunari sono reali; le distanze eliocentriche sono compresse (premi <b>V</b> per la scala 1:1). Orbite, poli IAU, fasi planetarie ed eclissi sono approssimativi.',
    hint: '<b>WASD</b> vola · <b>RMB</b> orbita · <b>Tab</b> mondi · <b>Z/X</b> FOV ·',
    speeds: ['-200 g / s', '-40 g / s', '-1 sett / s', '-1.5 g / s', '-12 h / s', '-2.4 h / s', '-1 h / s', '-1 min / s', '-1 s / s', 'in pausa', 'tempo reale', '1 min / s', '30 min / s', '1 h / s', '2.4 h / s', '12 h / s', '1.5 g / s', '1 sett / s', '40 g / s', '200 g / s'],
    types: { 'G2V Star': 'Stella', 'Terrestrial': 'Terrestre', 'Gas Giant': 'Gigante Gassoso', 'Ice Giant': 'Gigante di Ghiaccio', 'Dwarf Planet': 'Pianeta Nano', 'Comet': 'Cometa', 'Asteroid': 'Asteroide', 'Moon': 'Luna', 'Spacecraft': 'Sonda Spaziale', 'World': 'Mondo' },
    tips: { bn: "Vai all'ora UTC reale (T)", bev: 'Eventi astronomici', bslow: 'Rallenta / inverti tempo (,)', bpause: 'Pausa / riprendi tempo (P)', bfast: 'Accelera tempo (.)', sp: 'Cambia velocità (, / .)', bp: 'Mondo precedente', fo: 'Apri il selettore dei mondi (Tab)', bnx: 'Mondo successivo', dp: 'Salta a una data', to: 'Mostra/nascondi orbite (O)', tl: 'Mostra/nascondi nomi (L)', tm: 'Mostra/nascondi minimappa (N)', ti: 'Scheda scientifica (I)', tc: 'Orbita cinematografica (\\)', tv: 'Scala reale 1:1 (V)', tf: 'Modalità foto (F)', tk: 'Salva snapshot PNG (K)', tshare: 'Copia link condivisibile', ts: 'Attiva/disattiva audio (M)', tlang: 'Cambia lingua', ulng: 'Cambia lingua', tu: 'Menu (Esc)', map: 'Minimappa' },
    mapLabel: 'Minimappa del sistema solare. Premi Invio per aprire il selettore dei mondi.',
    searchLabel: 'Cerca mondi e sonde spaziali',
    scaleTrue: '1:1', scaleCompressed: 'CINEMATICA', exposure: 'ESPOSIZIONE',
    scaleTrueTip: 'Distanze eliocentriche 1:1; dimensioni dei corpi reali.',
    scaleCompressedTip: 'Distanze eliocentriche compresse per la navigazione; premi V per la scala 1:1.',
    traveling: 'VIAGGIO',
    fps: 'fps', worlds: 'mondi',
  },
};

/** Translate a dictionary key, falling back to English and then to the key itself. */
const T = (key) => (I18N[lang] && I18N[lang][key]) || I18N.en[key] || key;
