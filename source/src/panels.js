// ============================================================================
// panels.js — the world picker and the astronomical-events popover.
// Both are transient UI: they build their own buttons every time they open.
// ============================================================================

let firstPickButton = null;
let popoverReturnFocus = null;

/** Toggle a popover ('pick' or 'evp'); opening one closes the other. */
function openPopover(id) {
  // the tour and photo mode hide every panel: opening one leaves them
  if (id && id !== activePopover) {
    stopTour();
    if (photoMode) togglePhotoMode();
  }
  const wasOpen = activePopover;
  activePopover = activePopover === id ? null : id;
  if (!wasOpen && activePopover) popoverReturnFocus = document.activeElement;
  if (activePopover) infoVisible = false;

  $('pick').className = activePopover === 'pick' ? 'pop on' : 'pop';
  $('evp').className = activePopover === 'evp' ? 'pop on' : 'pop';
  $('pick').inert = menuOpen || activePopover !== 'pick';
  $('evp').inert = menuOpen || activePopover !== 'evp';

  // A pointer-locked mouse cannot reach the popover: release it so the picker
  // is actually clickable. The pointerlockchange handler sees activePopover
  // and avoids reopening the menu in response.
  if (activePopover && document.pointerLockElement === canvas) document.exitPointerLock?.();

  if (activePopover) playUiTone(540, 0.014);
  if (activePopover === 'pick') {
    buildPicker($('pks').value);
    setTimeout(() => { if (activePopover === 'pick') $('pks').focus(); }, 20);
  }
  if (activePopover === 'evp') {
    buildEvents();
    // opened from the keyboard (a click takes the focus off the button), the
    // focus moves into the list, as it moves to the search field of the picker
    if (document.activeElement === $('bev')) $('evl').querySelector('button')?.focus();
  }
  if (!activePopover) { popoverReturnFocus?.focus?.(); popoverReturnFocus = null; }

  const setExpanded = (elementId, expanded) => $(elementId)?.setAttribute('aria-expanded', String(!!expanded));
  setExpanded('fo', activePopover === 'pick');
  setExpanded('bev', activePopover === 'evp');
  updateHud();
}

function pickerGroups() {
  return [
    ['star', T('gStar')],
    ['planet', T('gPlanets')],
    ['dwarf', T('gDwarfs')],
    ['asteroid', T('gAsteroids')],
    ['moon', T('gMoons')],
    ['probe', T('gProbes')],
  ];
}

function bodyMatchesQuery(body, query) {
  if (!query) return true;
  return body.name.toLowerCase().includes(query) || body.id.includes(query);
}

function createPickerButton(body, index) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = (!freeView && index === focus) ? 'pi on' : 'pi';
  const parentName = body.parent > 0 ? BODY[body.parent].name : '';
  button.innerHTML = `<span>${body.name}</span><small>${parentName}</small>`;
  button.onclick = () => {
    playUiTone(660, 0.024);
    openPopover(null);
    startTravel(index);
  };
  return button;
}

/** Rebuild the searchable list of all worlds and spacecraft. */
function buildPicker(query = '') {
  const normalizedQuery = query.trim().toLowerCase();
  const list = $('pkl');
  list.replaceChildren();
  firstPickButton = null;

  for (const [groupKey, groupLabel] of pickerGroups()) {
    const matches = [];
    for (let i = 0; i < BODY.length; i++) {
      const body = BODY[i];
      if (body.group !== groupKey || !bodyMatchesQuery(body, normalizedQuery)) continue;
      matches.push([i, body]);
    }
    if (!matches.length) continue;

    const heading = document.createElement('div');
    heading.className = 'pg';
    heading.textContent = groupLabel;
    list.appendChild(heading);

    for (const [index, body] of matches) {
      const button = createPickerButton(body, index);
      if (!firstPickButton) firstPickButton = button;
      list.appendChild(button);
    }
  }

  if (!firstPickButton) {
    const empty = document.createElement('div');
    empty.className = 'pe';
    empty.textContent = T('noMatch');
    list.appendChild(empty);
  }
}

/** Rebuild the astronomical-event bookmark list. */
function buildEvents() {
  const list = $('evl');
  list.replaceChildren();

  const events = [...EVENTS].sort((a, b) => Date.parse(a[2]) - Date.parse(b[2]));
  for (const event of events) {
    const [, title, isoDate, targetId, view] = event;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pi';
    button.innerHTML = `<span>${title}</span><small>${isoDate.slice(0, 10)}</small>`;
    button.onclick = () => {
      playUiTone(720, 0.024);
      clock.simDays = timestampToSimulationDay(Date.parse(isoDate));
      updateWorld(clock.simDays);
      lastSimulatedDay = clock.simDays;
      worldNeedsUpdate = false;
      setSpeed(REALTIME_INDEX);
      const targetIndex = BODY.findIndex((body) => body.id === targetId);
      openPopover(null);
      if (targetIndex >= 0) startTravel(targetIndex, false, view);
    };
    list.appendChild(button);
  }
}
