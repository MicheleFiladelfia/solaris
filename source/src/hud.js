// ============================================================================
// hud.js — telemetry bar, scientific info card, and static localization.
// Formatting and DOM updates only; all displayed state comes from app-state.
// ============================================================================

let lastCardBodyIndex = -1;
let lastCardLanguage = '';
let lastA11yState = '';
let srOverride = '';

function announceSr(message) {
  srOverride = message;
  const region = $('sr');
  if (region) region.textContent = message;
}

/** Set the pressed state + class of a toolbar toggle button. */
function setToggleState(id, active) {
  const element = $(id);
  const className = active ? 'tb on' : 'tb';
  const pressed = String(!!active);
  if (element.className === className && element.getAttribute('aria-pressed') === pressed) return;
  element.className = className;
  element.setAttribute('aria-pressed', pressed);
}

/**
 * Write text only when it changed: the HUD refreshes four times a second and
 * an identical write still invalidates style and layout (and a live region
 * may announce it again).
 */
function setText(element, text) {
  if (element && element.textContent !== text) element.textContent = text;
}

function setHtml(element, html) {
  if (element && element._html !== html) {
    element._html = html;
    element.innerHTML = html;
  }
}

const regionScratch = new Float64Array(3);
const HELIO_NOSE = [-0.2510, -0.9637, 0.0906];
/** Where the camera is beyond the planets (same shapes as the sky shader). */
function heliosphereRegion() {
  observerPositionAU(camera, regionScratch);
  const r = hypot(regionScratch[0], regionScratch[1], regionScratch[2]);
  if (r < 30) return '';
  const cosT = (regionScratch[0] * HELIO_NOSE[0] + regionScratch[1] * HELIO_NOSE[1] + regionScratch[2] * HELIO_NOSE[2]) / r;
  const th = Math.acos(clamp(cosT, -1, 1));
  const heliopause = min(120 * th / max(sin(th), 0.28), 420);
  const shock = 88 * (1 + 0.16 * (1 - cosT));
  if (r < 50) return T('regionKuiper');
  if (r < shock) return '';
  if (r < heliopause) return T('regionHeliosheath');
  if (r > 2000 && r < 100000) return T('regionOort');
  return T('regionInterstellar');
}

function formatDistance(earthRadii) {
  const kilometers = earthRadii * EARTH_RADIUS_KM;
  const numLocale = 'en-US';
  if (kilometers > 1.5e7) return (kilometers / AU_KM).toFixed(2) + ' AU';
  if (kilometers > 1e4) return round(kilometers).toLocaleString(numLocale) + ' km';
  // close to a spacecraft or skimming a small moon, whole kilometres read 0
  if (kilometers < 1) return round(kilometers * 1000) + ' m';
  if (kilometers < 100) return kilometers.toFixed(1) + ' km';
  return kilometers.toFixed(0) + ' km';
}

function formatVelocity(earthRadiiPerSecond) {
  const kilometersPerSecond = earthRadiiPerSecond * EARTH_RADIUS_KM;
  if (kilometersPerSecond > 6e4) return (kilometersPerSecond / SPEED_OF_LIGHT_KMS).toFixed(2) + ' c';
  return kilometersPerSecond.toFixed(kilometersPerSecond > 100 ? 0 : 1) + ' km/s';
}

/** Orbital speed for the info card: heliocentric vis-viva or moon circumference / period. */
function orbitalSpeedLabel(body) {
  if (body.probe) return '—';
  if (body.el) return `${orbitalSpeedKmS(body.rAU, body.el[1] >= 1 ? body.el[0] / (1 - body.el[1]) : body.el[0]).toFixed(1)} km/s`;
  if (body.orbit) return `${(TAU * (body.orbit.a * EARTH_RADIUS_KM) / (abs(body.orbit.P) * SECONDS_PER_DAY)).toFixed(2)} km/s`;
  return '—';
}

function relativeRadiusLabel(body) {
  if (body.probe) return '—';
  return body.R >= 10 ? `${body.R.toFixed(1)}×` : `${body.R.toFixed(2)}×`;
}

function phaseLabel(phaseDegrees) {
  const illuminatedPercent = round((1 + cos(phaseDegrees * DEG)) * 50);
  return `${phaseDegrees.toFixed(1)}° (${illuminatedPercent}%)`;
}

/** Rebuild the parent/moon navigation row under the info card. */
function renderMoonLinks(body, bodyIndex = focus) {
  const container = $('cmoons');
  const list = $('cmlist');
  list.replaceChildren();

  const moonIndices = [];
  for (let i = 1; i < BODY.length; i++) {
    if (BODY[i].parent === bodyIndex && bodyIndex !== 0) moonIndices.push(i);
  }

  if (moonIndices.length) {
    setText($('cmlab'), T('moons'));
    for (const moonIndex of moonIndices) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'cmp';
      button.textContent = BODY[moonIndex].name;
      button.onclick = () => { ensureAudioStarted(); startTravel(moonIndex); };
      list.appendChild(button);
    }
    container.className = 'cm on';
    return;
  }

  if (body.parent > 0) {
    setText($('cmlab'), T('parent'));
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'cmp';
    button.textContent = `↑ ${BODY[body.parent].name}`;
    button.onclick = () => { ensureAudioStarted(); startTravel(body.parent); };
    list.appendChild(button);
    container.className = 'cm on';
    return;
  }

  container.className = 'cm';
}

function informationRows(body, phase, cameraDistance, cameraSpeed) {
  const metadata = body.meta || ['World', '—', '—', '—', '—', '—'];
  const numLocale = 'en-US';
  return [
    [T('radius'), body.probe ? '—' : `${round(body.R * EARTH_RADIUS_KM).toLocaleString(numLocale)} km`],
    [T('relEarth'), relativeRadiusLabel(body)],
    [T('mass'), metadata[1]],
    [T('grav'), metadata[2]],
    [T('temp'), metadata[3]],
    [T('day'), metadata[4]],
    [T('year'), metadata[5]],
    [T('orbVel'), orbitalSpeedLabel(body)],
    [T('sunDist'), body.kind === 0 ? '0 AU' : `${(body.rAU || 0).toFixed(2)} AU`],
    [T('lightTime'), body.kind === 0 ? '0s' : formatLightTime(body.rAU)],
    [T('dist'), formatDistance(cameraDistance)],
    [T('phase'), phaseLabel(phase)],
    [T('speed'), formatVelocity(cameraSpeed)],
    ...meteorRow(body),
    ...sunspotRow(body),
    ...weatherRow(body),
    ...lunarPhaseRow(body),
    ...seasonRow(body),
  ];
}

/** Planets and dwarf planets: the season in the northern (IAU) hemisphere. */
function seasonRow(body) {
  if ((body.group !== 'planet' && body.group !== 'dwarf') || !body.pole || !body.pos) return [];
  const season = planetSeason(body.pole, body.pos, body.el ? body.el[2] : 0, body.el ? body.el[5] : 0);
  if (!season) return [];
  const latitude = `${Math.abs(season.subsolarDeg).toFixed(1)}° ${season.subsolarDeg >= 0 ? 'N' : 'S'}`;
  const dustLoad = body.kind === 5 ? body.dust || 1 : 1;
  const dust = dustLoad > 3 ? ` · ${T('dustStorm')}` : dustLoad > 1.8 ? ` · ${T('dustSeason')}` : '';
  return [[T('season'), `${T(season.key)} · ${T('subsolar')} ${latitude}${dust}`]];
}

/** Moon only: its phase as seen from Earth (elongation from the Sun). */
function lunarPhaseRow(body) {
  if (body.id !== 'moon') return [];
  const earth = BODY.find((candidate) => candidate.id === 'earth');
  const sun = BODY[0];
  const sx = sun.pos[0] - earth.pos[0], sy = sun.pos[1] - earth.pos[1], sz = sun.pos[2] - earth.pos[2];
  const mx = body.pos[0] - earth.pos[0], my = body.pos[1] - earth.pos[1], mz = body.pos[2] - earth.pos[2];
  const cosE = (sx * mx + sy * my + sz * mz) / (hypot(sx, sy, sz) * hypot(mx, my, mz) || 1);
  const elongation = Math.acos(Math.max(-1, Math.min(1, cosE))) / DEG;
  // the Moon moves eastward (counter-clockwise seen from ecliptic north):
  // east of the Sun it is waxing
  const waxing = sx * my - sy * mx > 0;
  const phase = lunarPhase(elongation, waxing);
  return [[T('lunarPhase'), `${T(phase.key)} · ${round(phase.fraction * 100)}%`]];
}

/** Earth only: the meteor shower in progress, when one is above the background. */
function meteorRow(body) {
  if (body.kind !== 3) return [];
  const activity = meteorShowerActivity(clock.simDays);
  if (activity.zhr < 5) return [[T('meteors'), `${T('sporadic')} · ZHR ${SPORADIC_ZHR}`]];
  return [[T('meteors'), `${activity.name} · ZHR ${Math.round(activity.zhr)}`]];
}

/** Jupiter, Saturn, Neptune: the dated storms on view right now. */
function weatherRow(body) {
  const list = datedWeather(body.id, clock.simDays);
  if (!list.length) return [];
  return [[T('weather'), list.map(({ key, name }) => (name ? `${T(key)} ${name}` : T(key))).join(' · ')]];
}

/** Sun: smoothed sunspot number and where the current cycle stands. */
function sunspotRow(body) {
  if (body.kind !== 0) return [];
  const { activity, phase } = solarActivity(clock.simDays);
  const stage = phase < 0.12 || phase > 0.9 ? T('cycleMin') : phase < 0.33 ? T('cycleRising') : phase < 0.5 ? T('cycleMax') : T('cycleFalling');
  return [[T('sunspots'), `≈ ${Math.round(activity * 180)} · ${stage}`]];
}

/** Update (or hide) the scientific info card for the focused body. */
function updateInfoCard() {
  const card = $('card');
  const visible = infoVisible && !activePopover && !photoMode;
  card.className = visible ? 'pop on' : 'pop';
  card.inert = menuOpen || !visible;
  if (!visible) return;

  const infoIdx = freeView
    ? (activeSystemFocus() >= 0 ? activeSystemFocus() : max(0, proximityBodyState().nearIdx))
    : focus;
  const body = BODY[infoIdx];
  const metadata = body.meta || ['World', '—', '—', '—', '—', '—'];
  setText($('cn'), body.name);
  setText($('ct'), (T('types') || {})[metadata[0]] || metadata[0]);

  const cameraDistance = max(
    hypot(body.pos[0] - camera.x, body.pos[1] - camera.y, body.pos[2] - camera.z) - physicalRadius(body),
    0,
  );
  const cameraSpeed = hypot(camera.velocityX, camera.velocityY, camera.velocityZ);
  const rows = informationRows(body, bodyPhaseAngleFor(infoIdx), cameraDistance, cameraSpeed);
  setHtml($('cg'), rows.map(([key, value]) => `<div><label>${key}</label><span>${value}</span></div>`).join(''));

  if (lastCardBodyIndex === infoIdx && lastCardLanguage === lang) return;
  lastCardBodyIndex = infoIdx;
  lastCardLanguage = lang;
  renderMoonLinks(body, infoIdx);
}

/** Apply the current language to every static label and tooltip. */
function applyLanguage() {
  document.documentElement.lang = lang;
  document.title = T('title');
  setText($('lk'), T('engine'));
  setText($('brand'), T('brand'));
  $('b').setAttribute('aria-label', T('loading'));
  setText($('usub'), T('sub'));
  setText($('ql'), T('detail'));

  const qualityButtons = $('q').querySelectorAll('button');
  if (qualityButtons.length >= 3) {
    qualityButtons[0].textContent = T('high');
    qualityButtons[1].textContent = T('med');
    qualityButtons[2].textContent = T('low');
  }

  $('d').innerHTML = `<span></span>${experienceBegun ? T('resume') : T('begin')}`;
  $('dtour').innerHTML = `<span></span>${T('beginTour')}`;
  setText($('dh'), T('exploreHint'));
  setText($('dth'), T('tourHint'));
  setText($('odokey'), `${T('tourOdo')} `);
  setText($('tourload'), T('tourLoad'));
  setText($('bn'), T('now'));
  setText($('bev'), T('events'));
  setText($('to'), T('orbits'));
  setText($('tl'), T('labels'));
  setText($('tm'), T('map'));
  setText($('ti'), T('info'));
  setText($('tc'), T('orbit'));
  setText($('tg'), T('freeView'));
  setText($('tv'), T('scale1'));
  setText($('tf'), T('photo'));
  setText($('tk'), T('snap'));
  if ($('texit')) $('texit').textContent = T('exit');
  if ($('photohint')) $('photohint').textContent = T('photoHint');
  setText($('tshare'), T('share'));
  setText($('ts'), T('sound'));
  setText($('tu'), T('menu'));
  $('pks').placeholder = T('search').replace(/\b(43|64|66)\b/, String(BODY.length));
  setText($('sp'), SPEED_LABELS[speedIndex]);
  $('pks').setAttribute('aria-label', T('searchLabel'));
  $('map').setAttribute('aria-label', T('mapLabel'));
  $('keys').innerHTML = (T(touchDevice ? 'keysTouch' : 'keys') || []).map(([key, value]) => `<b>${key}</b><div>${value}</div>`).join('');
  $('ft').innerHTML = T('footer');
  $('hint').innerHTML = T(touchDevice ? 'hintTouch' : 'hint');

  for (const [id, text] of Object.entries(T('tips') || {})) {
    const element = $(id);
    if (!element) continue;
    element.title = text;
    if (id === 'dp') element.setAttribute('aria-label', text);
  }

  if (activePopover === 'pick') buildPicker($('pks').value);
  if (activePopover === 'evp') buildEvents();
  updateInfoCard();
}

/** Refresh the top and bottom telemetry bars. */
function updateHud() {
  const date = formatDate(clock.simDays);
  setText($('dt'), date + '  ' + formatTime(clock.simDays));
  if (document.activeElement !== $('dp') && $('dp').value !== date) $('dp').value = date;
  setText($('sp'), SPEED_LABELS[speedIndex]);
  setText($('bpause'), speedIndex === PAUSE_INDEX ? '▶' : '❚❚');

  const body = BODY[focus];
  const displayName = freeView ? T('freeView') : body.name;
  const canvasLabel = T('canvasLabel').replace('{name}', displayName);
  if (canvas.getAttribute('aria-label') !== canvasLabel) canvas.setAttribute('aria-label', canvasLabel);
  const a11yState = `${freeView ? 'free' : focus}|${speedIndex}|${trueScale}|${lang}`;
  if (a11yState !== lastA11yState) {
    lastA11yState = a11yState;
    const speedLabel = SPEED_LABELS[speedIndex];
    const scaleLabel = trueScale ? T('scaleTrue') : T('scaleCompressed');
    $('sr').textContent = `${T('srWorld').replace('{name}', displayName)} ${T('srTime').replace('{speed}', speedLabel)} ${T('srScale').replace('{scale}', scaleLabel)}`;
  }
  if (srOverride) {
    $('sr').textContent = srOverride;
    srOverride = '';
  }
  setText($('fo'), displayName);
  setText($('fovt'), `${fovDegrees < 10 ? fovDegrees.toFixed(1) : round(fovDegrees)}°`);
  setText($('scalet'), trueScale ? T('scaleTrue') : T('scaleCompressed'));
  $('scalet').title = trueScale ? T('scaleTrueTip') : T('scaleCompressedTip');

  const refIdx = freeView ? max(0, proximityBodyState().nearIdx) : focus;
  const refBody = BODY[refIdx];
  const cameraDistance = max(
    hypot(refBody.pos[0] - camera.x, refBody.pos[1] - camera.y, refBody.pos[2] - camera.z) - physicalRadius(refBody),
    0,
  );
  const region = travel ? '' : heliosphereRegion();
  setText($('distt'), travel
    ? `${T('traveling')} ${Math.min(99, round(100 * travel.t / travel.dur))}%`
    : formatDistance(cameraDistance) + (region ? ` · ${region}` : ''));

  if (mapCanvas.className !== (minimapVisible ? 'on' : '')) mapCanvas.className = minimapVisible ? 'on' : '';
  mapCanvas.inert = menuOpen || !minimapVisible || photoMode;
  if ($('photobar')) $('photobar').inert = menuOpen || !photoMode;

  setToggleState('to', orbits);
  setToggleState('tl', labels);
  setToggleState('tm', minimapVisible);
  setToggleState('ti', infoVisible);
  setToggleState('tc', !!cinematicOrbitTime);
  setToggleState('tg', freeView);
  setToggleState('tv', trueScale);
  setToggleState('tf', photoMode);
  setToggleState('ts', !muted);

  updateInfoCard();
  if (!menuOpen && minimapVisible && !photoMode) drawMinimap();
}
