// ============================================================================
// minimap.js — interactive 2D orrery. The projection is radial/power-law so
// the inner planets stay separable while the Kuiper belt still fits.
// ============================================================================

const mapPoints = []; // screenX, screenY, bodyIndex, ... (flat) for hit-testing
const mapBodies = []; // the worlds drawn, rebuilt on every redraw
const mapPoint = new Float64Array(2); // mapProject() output
let lastMinimapTime = -1;
// CSS size of the minimap, cached by a ResizeObserver: reading clientWidth at
// 15 Hz, right after the labels have written their transforms, forced a
// synchronous style/layout flush in the frame loop.
let mapCssSize = 0;
// Marker colours as CSS strings, built once per body instead of per redraw.
const mapBodyColors = new Map();

function mapBodyColor(body) {
  let color = mapBodyColors.get(body.id);
  if (!color) {
    const [r, g, b] = markerColorFor(body);
    color = `rgb(${round(r * 255)},${round(g * 255)},${round(b * 255)})`;
    mapBodyColors.set(body.id, color);
  }
  return color;
}

// Projection of the current redraw, set by setMapProjection().
let mapHalf = 0;
let mapRadius = 0;
let mapOuterRadius = 1;

/** Fit the world-XY -> minimap-CSS-pixel projection to the current size. */
function setMapProjection(cssSize) {
  mapHalf = cssSize * 0.5;
  mapRadius = mapHalf - 12;
  mapOuterRadius = trueScale ? 70 * AU_IN_EARTH_RADII : 21000;
}

/** Project world (x, y) into `mapPoint`, in minimap CSS pixels. */
function mapProject(x, y) {
  const worldRadius = hypot(x, y);
  if (worldRadius < 1e-3) {
    mapPoint[0] = mapHalf;
    mapPoint[1] = mapHalf;
    return mapPoint;
  }
  const normalized = min(worldRadius / mapOuterRadius, 1.04);
  // True scale keeps radial distance linear; the cinematic view is a
  // power-law orrery so the inner planets remain separable.
  const scale = (trueScale ? normalized : pow(normalized, 0.56)) * mapRadius / worldRadius;
  mapPoint[0] = mapHalf + x * scale;
  mapPoint[1] = mapHalf - y * scale;
  return mapPoint;
}

/** Cardinal tick marks around the rim. */
function drawCompassTicks(context, half) {
  context.strokeStyle = 'rgba(255,255,255,0.12)';
  context.lineWidth = 1;
  for (let i = 0; i < 4; i++) {
    const angle = i * PI * 0.5;
    context.beginPath();
    context.moveTo(half + cos(angle) * (half - 5), half + sin(angle) * (half - 5));
    context.lineTo(half + cos(angle) * (half - 1), half + sin(angle) * (half - 1));
    context.stroke();
  }
}

/** Every heliocentric orbit, with the focused one highlighted. */
function drawMapOrbits(context, hotBody) {
  for (let m = 0; m < mapBodies.length; m++) {
    const bodyIndex = mapBodies[m];
    const body = BODY[bodyIndex];
    if (!body.el) continue;

    context.beginPath();
    for (let sample = 0; sample <= ORBIT_SEG; sample += 64) {
      const offset = (body.orbitIdx * ORBIT_N + sample) * 4;
      const point = mapProject(orbitPathData[offset], orbitPathData[offset + 1]);
      if (sample === 0) context.moveTo(point[0], point[1]);
      else context.lineTo(point[0], point[1]);
    }
    if (body.el[1] < 1) context.closePath();
    context.strokeStyle = bodyIndex === hotBody
      ? 'rgba(205,205,200,0.30)'
      : body.group === 'dwarf'
        ? 'rgba(190,190,190,0.08)'
        : 'rgba(180,180,180,0.07)';
    context.lineWidth = bodyIndex === hotBody ? 1.2 : 0.8;
    context.stroke();
  }
}

/** Camera position + 2D field-of-view cone. */
function drawMapCameraCone(context) {
  const cameraPoint = mapProject(camera.x, camera.y);
  const cameraX = cameraPoint[0], cameraY = cameraPoint[1];
  const cameraHeading = atan2(-camera.forwardY, camera.forwardX);
  const coneLength = 22;
  const halfFov = 0.5 * fovDegrees * DEG;

  context.beginPath();
  context.moveTo(cameraX, cameraY);
  context.arc(cameraX, cameraY, coneLength, cameraHeading - halfFov, cameraHeading + halfFov);
  context.closePath();
  context.fillStyle = 'rgba(255,215,150,0.14)';
  context.fill();

  context.beginPath();
  context.arc(cameraX, cameraY, 2.1, 0, TAU);
  context.fillStyle = 'rgba(255,255,255,0.85)';
  context.fill();
}

function drawMapBody(context, body, bodyIndex, x, y, isHot) {
  if (isHot) {
    context.beginPath();
    context.arc(x, y, 6.5, 0, TAU);
    context.strokeStyle = '#ffb765';
    context.lineWidth = 1.2;
    context.stroke();
  }

  const dotRadius = bodyIndex === 0 ? 3.5 : isHot ? 3.0 : body.group === 'dwarf' ? 1.8 : 2.1;
  context.beginPath();
  context.arc(x, y, dotRadius, 0, TAU);
  context.fillStyle = bodyIndex === 0 ? '#ffd480' : mapBodyColor(body);
  context.fill();
}

/** Name of the focused world, drawn last with a dark outline so no dot covers it. */
let mapLabelIndex = -1;
let mapLabelName = '';
function drawMapLabel(context, pointX, pointY, half) {
  // Keep the focused label inside the minimap: flip it toward the centre.
  const radialDistance = hypot(pointX - half, pointY - half);
  const rightSide = radialDistance < half * 0.45 ? pointX < half : pointX > half;
  context.font = '500 8px ui-monospace,monospace';
  context.fillStyle = '#ffb765';
  context.textAlign = rightSide ? 'right' : 'left';
  context.textBaseline = 'middle';
  if (mapLabelIndex !== focus) {
    mapLabelIndex = focus;
    mapLabelName = BODY[focus].name.toUpperCase();
  }
  const x = pointX + (rightSide ? -9 : 9);
  context.strokeStyle = 'rgba(8,10,16,0.9)';
  context.lineWidth = 3;
  context.lineJoin = 'round';
  context.strokeText(mapLabelName, x, pointY);
  context.fillText(mapLabelName, x, pointY);
}

/** Redraw the minimap and refresh its hit-test points. */
function drawMinimap() {
  if (!mapContext) return;
  lastMinimapTime = performance.now();

  const cssSize = mapCssSize || 164;
  const dpr = min(devicePixelRatio || 1, 2);
  const pixelSize = round(cssSize * dpr);
  if (mapCanvas.width !== pixelSize || mapCanvas.height !== pixelSize) {
    mapCanvas.width = pixelSize;
    mapCanvas.height = pixelSize;
  }

  const context = mapContext;
  const half = cssSize * 0.5;
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  context.clearRect(0, 0, cssSize, cssSize);
  drawCompassTicks(context, half);

  const focusedBody = BODY[focus];
  // Highlight the focused heliocentric world, or the parent of a moon/probe.
  // Free view clears any active planet highlight.
  const hotBody = freeView ? -1 : (focusedBody.el ? focus : focusedBody.parent > 0 ? focusedBody.parent : focus);

  mapBodies.length = 0;
  mapBodies.push(0);
  for (let i = 1; i < BODY.length; i++) {
    if (BODY[i].el) mapBodies.push(i);
  }
  if (hotBody >= 0 && !mapBodies.includes(hotBody)) mapBodies.push(hotBody);

  setMapProjection(cssSize);
  drawMapOrbits(context, hotBody);
  drawMapCameraCone(context);

  mapPoints.length = 0;
  let hotFound = false;
  let hotX = 0;
  let hotY = 0;
  for (let m = 0; m < mapBodies.length; m++) {
    const bodyIndex = mapBodies[m];
    const body = BODY[bodyIndex];
    const point = mapProject(body.pos[0], body.pos[1]);
    const x = point[0], y = point[1];
    const isHot = !freeView && (bodyIndex === focus || (bodyIndex > 0 && bodyIndex === hotBody));
    mapPoints.push(x, y, bodyIndex);
    drawMapBody(context, body, bodyIndex, x, y, isHot);
    if (isHot) { hotFound = true; hotX = x; hotY = y; }
  }
  if (hotFound) drawMapLabel(context, hotX, hotY, half);
}

/** Click a world to travel there; Enter/Space opens the world picker. */
function initMinimapInteraction() {
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver((entries) => {
      const size = entries[entries.length - 1].contentRect.width;
      if (size > 0) mapCssSize = size;
    }).observe(mapCanvas);
  }
  mapCanvas.addEventListener('click', (event) => {
    if (menuOpen) return;
    mapCanvas.blur(); // or Space would open the picker instead of ascending
    if (activePopover) openPopover(null);
    ensureAudioStarted();

    const rect = mapCanvas.getBoundingClientRect();
    const clickX = event.clientX - rect.left;
    const clickY = event.clientY - rect.top;
    let nearest = -1;
    let nearestDistance = 20;
    for (let i = 0; i < mapPoints.length; i += 3) {
      const distance = hypot(mapPoints[i] - clickX, mapPoints[i + 1] - clickY);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearest = mapPoints[i + 2];
      }
    }
    if (nearest >= 0) startTravel(nearest);
  });

  mapCanvas.addEventListener('keydown', (event) => {
    if (event.code === 'Enter' || event.code === 'Space') {
      event.preventDefault();
      openPopover('pick');
    }
  });
}
