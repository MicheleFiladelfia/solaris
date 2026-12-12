// ============================================================================
// labels.js — HTML labels that track worlds on screen.
// Labels are collision-aware: the focused body wins, planets beat moons, and
// a label hidden behind a nearer body (or another label) is removed.
// ============================================================================

const labelContainer = $('lab');
const labelElements = [];
const placedLabels = []; // flat [x, y, width] triples

/** Create one hidden button per body; the frame loop shows them as needed. */
function initLabels() {
  labelContainer.replaceChildren();
  labelElements.length = 0;
  for (let i = 0; i < BODY.length; i++) {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = BODY[i].probe ? 'lb pr hide' : 'lb hide';
    element.textContent = BODY[i].name;
    element.tabIndex = -1;
    element.disabled = true;
    element.onclick = (event) => {
      event.stopPropagation();
      if (!menuOpen) startTravel(i);
    };
    labelContainer.appendChild(element);
    labelElements.push(element);
  }
}

function hideLabelElement(element) {
  element.disabled = true;
  element.tabIndex = -1;
  if (!element.classList.contains('hide')) element.classList.add('hide');
  if (element.style.opacity) element.style.opacity = '0';
}

/**
 * Decide whether body `index` is allowed to show a label in this view.
 * When a focused world fills the frame, only its own moons remain useful.
 */
function shouldShowLabel(body, index, closeUp, sysFocus, solarSystemFar) {
  if (!labels) return false;
  // The tour names only the system on screen: the world and its larger moons.
  if (tour) return (index === focus || BODY[index].parent === focus) && BODY[index].R * 6371 > 150;
  // Zoomed far out: replace "Sun" with "Solar System" and hide tiny overlapping worlds.
  if (solarSystemFar) return index === 0;
  // The Sun is labelled whenever it is not the world filling the frame: from
  // the outer system it is the one landmark everything else clusters around.
  if (body.kind === 0) return !closeUp;
  if (sysFocus < 0) return !!body.el;
  const focused = BODY[sysFocus];
  const isFocused = index === sysFocus;
  const isMoonOfFocus = body.parent === sysFocus && sysFocus !== 0;
  const isSiblingMoon = body.parent === focused.parent && focused.orbit;
  if (!(body.el || isFocused || isMoonOfFocus || isSiblingMoon)) return false;
  if (closeUp && (isFocused || !isMoonOfFocus)) return false;
  return true;
}

/** True when a nearer body covers the label's anchor point. */
function isLabelOccluded(index, screenPoint, angularScale) {
  for (let j = 0; j < BODY.length; j++) {
    if (j === index || bodyDistances[j] >= bodyDistances[index]) continue;
    const angularRadius = atan2(BODY[j].R, max(bodyDistances[j], BODY[j].R));
    const otherPoint = project(BODY[j].pos[0], BODY[j].pos[1], BODY[j].pos[2]);
    if (otherPoint
      && angularRadius * angularScale > 3
      && hypot(otherPoint[0] - screenPoint[0], otherPoint[1] - screenPoint[1]) < angularRadius * angularScale * 1.02) {
      return true;
    }
  }
  return false;
}

/** True when the proposed label box overlaps one already placed this frame. */
function overlapsPlacedLabel(x, centerY, width) {
  for (let i = 0; i < placedLabels.length; i += 3) {
    const placedX = placedLabels[i];
    const placedY = placedLabels[i + 1];
    const placedWidth = placedLabels[i + 2];
    if (x < placedX + placedWidth + 6
      && placedX < x + width + 6
      && abs(placedY - centerY) < 14) {
      return true;
    }
  }
  return false;
}

/** Reposition every label. Called at most every other frame. */
function updateLabels() {
  const cssWidth = canvas.clientWidth;
  const cssHeight = canvas.clientHeight;
  const angularScale = (cssHeight * 0.5) / tanHalfFov;
  const sysFocus = freeView ? activeSystemFocus() : focus;
  const closeUp = sysFocus >= 0 && atan2(BODY[sysFocus].R, max(bodyDistances[sysFocus], BODY[sysFocus].R)) > 0.1;
  const outerOrbitRadius = compressHeliocentricRadius(30.1);
  const outerSpanPx = (outerOrbitRadius / max(bodyDistances[0], 1)) * angularScale;
  const solarSystemFar = !tour && !closeUp && bodyDistances[0] > outerOrbitRadius * 2.5 && outerSpanPx < 72;
  if (labelElements[0]) {
    const sunLabel = solarSystemFar ? T('solarSystem') : BODY[0].name;
    if (labelElements[0].textContent !== sunLabel) labelElements[0].textContent = sunLabel;
  }

  for (const element of labelElements) hideLabelElement(element);

  const candidates = [];
  for (let i = 0; i < BODY.length; i++) {
    if (!BODY[i].unlaunched && shouldShowLabel(BODY[i], i, closeUp, sysFocus, solarSystemFar)) candidates.push(i);
  }
  // Focus first, then the Sun, planets, then the rest: important labels win the space.
  candidates.sort((a, b) => (a === sysFocus ? -1 : b === sysFocus ? 1 : BODY[a].kind - BODY[b].kind));
  const sunPoint = project(BODY[0].pos[0], BODY[0].pos[1], BODY[0].pos[2]);

  placedLabels.length = 0;
  for (const index of candidates) {
    const body = BODY[index];
    const element = labelElements[index];
    const point = project(body.pos[0], body.pos[1], body.pos[2]);
    if (!point
      || point[0] < -20 || point[1] < -20
      || point[0] > cssWidth + 20 || point[1] > cssHeight + 20) {
      hideLabelElement(element);
      continue;
    }

    if (isLabelOccluded(index, point, angularScale)) {
      hideLabelElement(element);
      continue;
    }

    // A world that sits within a few pixels of its primary has merged into
    // it (Mercury on the Sun from 100 AU, a moon on its planet from afar):
    // its label would only mislabel the primary.
    if (index !== sysFocus && index !== 0) {
      const primaryPoint = body.parent > 0
        ? project(BODY[body.parent].pos[0], BODY[body.parent].pos[1], BODY[body.parent].pos[2])
        : sunPoint;
      if (primaryPoint && hypot(primaryPoint[0] - point[0], primaryPoint[1] - point[1]) < 12) {
        hideLabelElement(element);
        continue;
      }
    }

    const angularRadius = atan2(body.R, max(bodyDistances[index], body.R)) * angularScale;
    const labelX = point[0] + max(angularRadius, 0) + 12;
    const labelWidth = element.textContent.length * 6.6 + 14;
    if (overlapsPlacedLabel(labelX, point[1], labelWidth)) {
      hideLabelElement(element);
      continue;
    }

    placedLabels.push(labelX, point[1], labelWidth);
    element.disabled = false;
    element.tabIndex = 0;
    if (element.classList.contains('hide')) element.classList.remove('hide');
    element.style.transform = `translate(${labelX.toFixed(1)}px,${point[1].toFixed(1)}px) translate(0,-50%)`;
    element.style.opacity = (!freeView && index === focus) || solarSystemFar ? '1.0' : '0.78';
  }
}
