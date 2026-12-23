// ============================================================================
// minimap.js — interactive 2D orrery. The projection is radial/power-law so
// the inner planets stay separable while the Kuiper belt still fits.
// ============================================================================

const mapPoints = []; // [screenX, screenY, bodyIndex] for hit-testing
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

/** Build a world-XY -> minimap-CSS-pixel projector for the current size. */
function createMapProjection(cssSize) {
  const half = cssSize * 0.5;
  const radius = half - 12;
  const outerRadius = trueScale ? 70 * AU_IN_EARTH_RADII : 21000;

  return (x, y) => {
    const worldRadius = hypot(x, y);
    if (worldRadius < 1e-3) return [half, half];
    const normalized = min(worldRadius / outerRadius, 1.04);
    // True scale keeps radial distance linear; the cinematic view is a
    // power-law orrery so the inner planets remain separable.
    const scale = (trueScale ? normalized : pow(normalized, 0.56)) * radius / worldRadius;
    return [half + x * scale, half - y * scale];
  };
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
function drawMapOrbits(context, mapBodies, hotBody, toMap) {
  for (const bodyIndex of mapBodies) {
    const body = BODY[bodyIndex];
    if (!body.el) continue;

    context.beginPath();
    for (let sample = 0; sample <= ORBIT_SEG; sample += 64) {
      const offset = (body.orbitIdx * ORBIT_N + sample) * 4;
      const point = toMap(orbitPathData[offset], orbitPathData[offset + 1]);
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
function drawMapCameraCone(context, toMap) {
  const cameraPoint = toMap(camera.x, camera.y);
  const cameraHeading = atan2(-camera.forwardY, camera.forwardX);
  const coneLength = 22;
  const halfFov = 0.5 * fovDegrees * DEG;

  context.beginPath();
  context.moveTo(cameraPoint[0], cameraPoint[1]);
  context.arc(cameraPoint[0], cameraPoint[1], coneLength, cameraHeading - halfFov, cameraHeading + halfFov);
  context.closePath();
  context.fillStyle = 'rgba(255,215,150,0.14)';
  context.fill();

  context.beginPath();
  context.arc(cameraPoint[0], cameraPoint[1], 2.1, 0, TAU);
  context.fillStyle = 'rgba(255,255,255,0.85)';
  context.fill();
}

function drawMapBody(context, body, bodyIndex, point, isHot) {
  if (isHot) {
    context.beginPath();
    context.arc(point[0], point[1], 6.5, 0, TAU);
    context.strokeStyle = '#ffb765';
    context.lineWidth = 1.2;
    context.stroke();
  }

  const dotRadius = bodyIndex === 0 ? 3.5 : isHot ? 3.0 : body.group === 'dwarf' ? 1.8 : 2.1;
  context.beginPath();
  context.arc(point[0], point[1], dotRadius, 0, TAU);
  context.fillStyle = bodyIndex === 0 ? '#ffd480' : mapBodyColor(body);
  context.fill();
}

/** Name of the focused world, drawn last with a dark outline so no dot covers it. */
function drawMapLabel(context, point, half) {
  // Keep the focused label inside the minimap: flip it toward the centre.
  const radialDistance = hypot(point[0] - half, point[1] - half);
  const rightSide = radialDistance < half * 0.45 ? point[0] < half : point[0] > half;
  context.font = '500 8px ui-monospace,monospace';
  context.fillStyle = '#ffb765';
  context.textAlign = rightSide ? 'right' : 'left';
  context.textBaseline = 'middle';
  const name = BODY[focus].name.toUpperCase();
  const x = point[0] + (rightSide ? -9 : 9);
  context.strokeStyle = 'rgba(8,10,16,0.9)';
  context.lineWidth = 3;
  context.lineJoin = 'round';
  context.strokeText(name, x, point[1]);
  context.fillText(name, x, point[1]);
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

  const mapBodies = [0];
  for (let i = 1; i < BODY.length; i++) {
    if (BODY[i].el) mapBodies.push(i);
  }
  if (hotBody >= 0 && !mapBodies.includes(hotBody)) mapBodies.push(hotBody);

  const toMap = createMapProjection(cssSize);
  drawMapOrbits(context, mapBodies, hotBody, toMap);
  drawMapCameraCone(context, toMap);

  mapPoints.length = 0;
  let hotPoint = null;
  for (const bodyIndex of mapBodies) {
    const body = BODY[bodyIndex];
    const point = toMap(body.pos[0], body.pos[1]);
    const isHot = !freeView && (bodyIndex === focus || (bodyIndex > 0 && bodyIndex === hotBody));
    mapPoints.push([point[0], point[1], bodyIndex]);
    drawMapBody(context, body, bodyIndex, point, isHot);
    if (isHot) hotPoint = point;
  }
  if (hotPoint) drawMapLabel(context, hotPoint, half);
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
    for (const [pointX, pointY, bodyIndex] of mapPoints) {
      const distance = hypot(pointX - clickX, pointY - clickY);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearest = bodyIndex;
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
