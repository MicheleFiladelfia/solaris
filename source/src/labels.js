// ============================================================================
// labels.js — HTML labels that track worlds on screen.
// Labels are collision-aware: the focused body wins, planets beat moons, and
// a label hidden behind a nearer body (or another label) is removed.
//
// Placement runs every frame so a label stays glued to its moving world. It
// is cheap by construction: each body is projected once into a typed array,
// the DOM is never read inside the loop (no forced layout), and an element is
// written only when its state or position actually changed.
// ============================================================================

const labelContainer = $('lab');
const labelElements = [];
const placedLabels = []; // flat [x, y, width] triples
const labelCandidates = [];
let labelScreen = new Float32Array(0); // projected x, y per body (CSS px)
let labelProjected = new Uint8Array(0); // 1 when the body is in front of the camera
let labelShown = new Uint8Array(0); // state written to the DOM
let labelX = new Float32Array(0);
let labelY = new Float32Array(0);
let labelOpacity = new Float32Array(0);
let labelWidth = new Float32Array(0);
let labelPlaced = new Uint8Array(0); // placed this frame
const labelPoint = [0, 0];
/** Screen space of the two HUD bars (CSS px): right and lower edge of the top one, right edge and height of the bottom one. */
const labelKeepOut = { topRight: 0, topBottom: 0, tipRight: 0, tipHeight: 0 };

/** Create one hidden button per body; the frame loop shows them as needed. */
function initLabels() {
  labelContainer.replaceChildren();
  labelElements.length = 0;
  const n = BODY.length;
  labelScreen = new Float32Array(n * 2);
  labelProjected = new Uint8Array(n);
  labelShown = new Uint8Array(n);
  labelX = new Float32Array(n).fill(NaN);
  labelY = new Float32Array(n).fill(NaN);
  labelOpacity = new Float32Array(n);
  labelWidth = new Float32Array(n);
  labelPlaced = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = BODY[i].probe ? 'lb pr hide' : 'lb hide';
    element.textContent = BODY[i].name;
    element.tabIndex = -1;
    element.disabled = true;
    element.onclick = (event) => {
      event.stopPropagation();
      if (event.detail) element.blur(); // or Space would press it again instead of ascending
      if (!menuOpen) startTravel(i);
    };
    labelContainer.appendChild(element);
    labelElements.push(element);
    labelWidth[i] = estimateLabelWidth(BODY[i].name);
  }
  watchHudBars();
}

/** Measure the HUD bars when they change size, never inside the frame loop. */
function watchHudBars() {
  if (typeof ResizeObserver !== 'function') return;
  const top = $('hud');
  const tip = $('tip');
  const observer = new ResizeObserver(() => {
    labelKeepOut.topRight = top.offsetLeft + top.offsetWidth;
    labelKeepOut.topBottom = top.offsetTop + top.offsetHeight;
    const last = tip.lastElementChild;
    labelKeepOut.tipRight = tip.offsetLeft + min(tip.offsetWidth, last.offsetLeft + last.offsetWidth);
    labelKeepOut.tipHeight = innerHeight - tip.offsetTop;
  });
  observer.observe(top);
  observer.observe(tip);
}

/** True when a label would sit on the clock or the button bar (both hidden in the tour). */
function overlapsHud(x, y, cssHeight) {
  if (tour) return false;
  return (x < labelKeepOut.topRight + 6 && y < labelKeepOut.topBottom + 8)
    || (x < labelKeepOut.tipRight + 6 && y > cssHeight - labelKeepOut.tipHeight - 8);
}

/** Monospace 10 px with 0.2 em tracking: ~6.6 px a glyph plus padding. */
function estimateLabelWidth(text) {
  return text.length * 6.6 + 14;
}

/** Rename a label (only the Sun changes, to "Solar System" from far away). */
function setLabelText(index, text) {
  const element = labelElements[index];
  if (!element || element.textContent === text) return;
  element.textContent = text;
  labelWidth[index] = estimateLabelWidth(text);
}

function hideLabel(index) {
  if (!labelShown[index]) return;
  labelShown[index] = 0;
  const element = labelElements[index];
  element.disabled = true;
  element.tabIndex = -1;
  element.classList.add('hide');
  element.style.opacity = '0';
  labelOpacity[index] = 0;
}

function showLabel(index, x, y, opacity) {
  const element = labelElements[index];
  if (!labelShown[index]) {
    labelShown[index] = 1;
    element.disabled = false;
    element.tabIndex = 0;
    element.classList.remove('hide');
    labelX[index] = NaN;
  }
  // Sub-pixel steps keep slow drifts smooth; skip writes that would not move it.
  if (!(abs(x - labelX[index]) < 0.05 && abs(y - labelY[index]) < 0.05)) {
    labelX[index] = x;
    labelY[index] = y;
    element.style.transform = `translate(${x.toFixed(2)}px,${y.toFixed(2)}px) translate(0,-50%)`;
  }
  if (labelOpacity[index] !== opacity) {
    labelOpacity[index] = opacity;
    element.style.opacity = opacity === 1 ? '1' : '0.78';
  }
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

/** Screen radius (CSS px) of body `j` from its current distance. */
function labelBodyRadiusPx(j, angularScale) {
  return atan2(BODY[j].R, max(bodyDistances[j], BODY[j].R)) * angularScale;
}

/** True when a nearer body covers the label's anchor point. */
function isLabelOccluded(index, x, y, angularScale) {
  const distance = bodyDistances[index];
  for (let j = 0; j < BODY.length; j++) {
    if (j === index || !labelProjected[j] || bodyDistances[j] >= distance) continue;
    const radius = labelBodyRadiusPx(j, angularScale);
    if (radius > 3 && hypot(labelScreen[2 * j] - x, labelScreen[2 * j + 1] - y) < radius * 1.02) return true;
  }
  return false;
}

/**
 * True when the proposed label box overlaps one already placed this frame.
 * A label that was visible last frame needs a smaller gap to stay: the
 * hysteresis stops two labels at the edge of touching from flickering.
 */
function overlapsPlacedLabel(x, centerY, width, gap) {
  for (let i = 0; i < placedLabels.length; i += 3) {
    const placedX = placedLabels[i];
    const placedY = placedLabels[i + 1];
    const placedWidth = placedLabels[i + 2];
    if (x < placedX + placedWidth + gap
      && placedX < x + width + gap
      && abs(placedY - centerY) < 14 - (6 - gap)) {
      return true;
    }
  }
  return false;
}

let labelSortFocus = -1;
function compareLabelPriority(a, b) {
  if (a === labelSortFocus) return -1;
  if (b === labelSortFocus) return 1;
  return BODY[a].kind - BODY[b].kind || a - b;
}

/** Reposition every label. Runs every frame; touches the DOM only on change. */
function updateLabels() {
  const n = BODY.length;
  if (labelShown.length !== n) return;
  const cssWidth = viewCssWidth;
  const cssHeight = viewCssHeight;
  const angularScale = (cssHeight * 0.5) / tanHalfFov;
  const sysFocus = freeView ? activeSystemFocus() : focus;
  const closeUp = sysFocus >= 0 && atan2(BODY[sysFocus].R, max(bodyDistances[sysFocus], BODY[sysFocus].R)) > 0.1;
  const outerOrbitRadius = compressHeliocentricRadius(30.1);
  const outerSpanPx = (outerOrbitRadius / max(bodyDistances[0], 1)) * angularScale;
  const solarSystemFar = !tour && !closeUp && bodyDistances[0] > outerOrbitRadius * 2.5 && outerSpanPx < 72;
  setLabelText(0, solarSystemFar ? T('solarSystem') : BODY[0].name);

  // One projection per body, shared by placement, occlusion and merging.
  for (let i = 0; i < n; i++) {
    const p = BODY[i].pos;
    labelProjected[i] = projectTo(labelPoint, p[0], p[1], p[2]) ? 1 : 0;
    labelScreen[2 * i] = labelPoint[0];
    labelScreen[2 * i + 1] = labelPoint[1];
  }

  labelCandidates.length = 0;
  for (let i = 0; i < n; i++) {
    if (!BODY[i].unlaunched && shouldShowLabel(BODY[i], i, closeUp, sysFocus, solarSystemFar)) labelCandidates.push(i);
  }
  // Focus first, then the Sun, planets, then the rest: important labels win the space.
  labelSortFocus = sysFocus;
  labelCandidates.sort(compareLabelPriority);

  placedLabels.length = 0;
  labelPlaced.fill(0);
  for (let c = 0; c < labelCandidates.length; c++) {
    const index = labelCandidates[c];
    const body = BODY[index];
    if (!labelProjected[index]) continue;
    const x = labelScreen[2 * index];
    const y = labelScreen[2 * index + 1];
    if (x < -20 || y < -20 || x > cssWidth + 20 || y > cssHeight + 20) continue;
    if (isLabelOccluded(index, x, y, angularScale)) continue;

    // A world that sits within a few pixels of its primary has merged into
    // it (Mercury on the Sun from 100 AU, a moon on its planet from afar):
    // its label would only mislabel the primary.
    if (index !== sysFocus && index !== 0) {
      const primary = body.parent > 0 ? body.parent : 0;
      if (labelProjected[primary]) {
        const separation = hypot(labelScreen[2 * primary] - x, labelScreen[2 * primary + 1] - y);
        if (separation < (labelShown[index] ? 10 : 12)) continue;
      }
    }

    const left = x + max(labelBodyRadiusPx(index, angularScale), 0) + 12;
    const width = labelWidth[index];
    if (overlapsHud(left, y, cssHeight)) continue;
    if (overlapsPlacedLabel(left, y, width, labelShown[index] ? 2 : 6)) continue;

    placedLabels.push(left, y, width);
    labelPlaced[index] = 1;
    showLabel(index, left, y, (!freeView && index === focus) || solarSystemFar ? 1 : 0.78);
  }
  for (let i = 0; i < n; i++) if (!labelPlaced[i]) hideLabel(i);
}
