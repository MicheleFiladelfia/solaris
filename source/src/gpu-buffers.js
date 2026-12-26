// ============================================================================
// gpu-buffers.js — every storage/uniform buffer the frame loop writes.
// Allocations happen once at boot; the scene module only uploads data.
// ============================================================================

const MAX_BODIES = 128;
// Planets, major moons, and the tracked asteroids can all cast an umbra. The
// old 10-caster / >30 R_earth filter silently removed the Moon and the
// Galileans, so eclipses resolved in the ephemeris but never appeared on screen.
// Eight nearest casters keep the Moon and the Galileans without turning the
// atmosphere raymarch into a 24-caster loop. Eclipses need only the local
// satellite and its parent.
const MAX_SHADOW_CASTERS = 8;
const MAX_MARKERS = 64;

// Scene uniforms + per-body / per-caster instance records.
let uniformFloats;
let sunVisBuffer;
let uniformBuffer;
let bodyFloats;
let bodyBuffer;
let velocityFloats;
let velocityBuffer;
let prevBodyFloats;
let prevBodyBuffer;
let casterFloats;
let casterBuffer;

// Orbit paths.
const ORBIT_INK_FLOATS = 4 + 24 * 4 + 4 + 24 * 4; // struct Ink in W_ORBIT
let orbitPathData;
let orbitPathBuffer;
let moonOrbitData;
let moonOrbitBuffer;
let orbitDimValues;
let orbitHotValues;
let orbitMoonValues;
let orbitDimUniformBuffer;
let orbitHotUniformBuffer;
let orbitMoonUniformBuffer;
let moonOrbitVelocityFloats;
let moonOrbitVelocityBuffer;

// Asteroid belts.
let beltData;
let kuiperData;
let beltBuffer;
let kuiperBuffer;
let BELT_INSTANCE_COUNT;
let TROJAN_INSTANCE_COUNT;
let KUIPER_INSTANCE_COUNT;
let beltVisibleBuffer;
let beltIndirectBuffer;
let kuiperVisibleBuffer;
let kuiperIndirectBuffer;
const beltIndirectValues = new Uint32Array([4, 0, 0, 0]);
const kuiperIndirectValues = new Uint32Array([4, 0, 0, 0]);
let beltNearParamsFloats;
let beltNearParamsBuffer;

// Sub-pixel world / probe markers.
let markerFloats;
let markerBuffer;
let histogramBuffer;
let histogramReadBuffer;
let histogramClear;
let histogramPending = false;
let histogramExposure = 1;
let histogramStats = null;

/** Pack one body's centre, rotation and axes for the motion-vector pass. */
function writeVelocityBody(data, index, body) {
  const offset = index * 20;
  data[offset] = body.pos[0];
  data[offset + 1] = body.pos[1];
  data[offset + 2] = body.pos[2];
  data[offset + 3] = body.R;
  data[offset + 4] = body.mat[0];
  data[offset + 5] = body.mat[1];
  data[offset + 6] = body.mat[2];
  data[offset + 7] = body.seed;
  data[offset + 8] = body.mat[3];
  data[offset + 9] = body.mat[4];
  data[offset + 10] = body.mat[5];
  data[offset + 11] = body.parent;
  data[offset + 12] = body.mat[6];
  data[offset + 13] = body.mat[7];
  data[offset + 14] = body.mat[8];
  data[offset + 15] = body.phase;
  const axes = body.axes;
  data[offset + 16] = axes ? axes[0] : body.R;
  data[offset + 17] = axes ? axes[1] : body.R;
  data[offset + 18] = axes ? axes[2] : body.pol || body.R;
  data[offset + 19] = body.kind;
}

/** Create the scene, orbit, belt, and marker buffers. Call after buildBodies(). */
function initGpuBuffers() {
  uniformFloats = new Float32Array(92);
  uniformBuffer = device.createBuffer({
    size: uniformFloats.byteLength,
    usage: BUFFER_USAGE.UNIFORM | BUFFER_USAGE.COPY_DST,
  });
  // Sun disc visibility measured by W_SUNVIS, copied into U.sunv.w each frame.
  sunVisBuffer = device.createBuffer({
    size: 16,
    usage: BUFFER_USAGE.STORAGE | BUFFER_USAGE.COPY_SRC | BUFFER_USAGE.COPY_DST,
  });
  gpuQueue.writeBuffer(sunVisBuffer, 0, new Float32Array([1, 1, 1, 1]));

  bodyFloats = new Float32Array(MAX_BODIES * 32);
  bodyBuffer = device.createBuffer({
    size: bodyFloats.byteLength,
    usage: BUFFER_USAGE.STORAGE | BUFFER_USAGE.COPY_DST,
  });

  // Motion-vector pass: one world-space centre + radius per catalogue body,
  // plus the previous frame's copy. Indexed by BODY index, not draw slot.
  // Five vec4 per body: centre+radius, body->world rows 0/1/2, axes+kind.
  velocityFloats = new Float32Array(MAX_BODIES * 20);
  velocityBuffer = device.createBuffer({
    size: velocityFloats.byteLength,
    usage: BUFFER_USAGE.STORAGE | BUFFER_USAGE.COPY_DST,
  });
  prevBodyFloats = new Float32Array(MAX_BODIES * 20);
  prevBodyBuffer = device.createBuffer({
    size: prevBodyFloats.byteLength,
    usage: BUFFER_USAGE.STORAGE | BUFFER_USAGE.COPY_DST,
  });
  for (let i = 0; i < BODY.length; i++) {
    writeVelocityBody(prevBodyFloats, i, BODY[i]);
  }

  casterFloats = new Float32Array(MAX_SHADOW_CASTERS * 4);
  casterBuffer = device.createBuffer({
    size: casterFloats.byteLength,
    usage: BUFFER_USAGE.STORAGE | BUFFER_USAGE.COPY_DST,
  });

  // Heliocentric orbit polylines, sampled once the clock is set (main.js),
  // then again by the 1:1 scale toggle and as the epoch moves.
  orbitPathBuffer = device.createBuffer({
    size: HELIOCENTRIC_PATH_FLOATS * 4,
    usage: BUFFER_USAGE.STORAGE | BUFFER_USAGE.COPY_DST,
  });

  // Up to eight local moon orbits around the focused planet.
  moonOrbitData = new Float32Array(8 * MOON_N * 4);
  moonOrbitBuffer = device.createBuffer({
    size: moonOrbitData.byteLength,
    usage: BUFFER_USAGE.STORAGE | BUFFER_USAGE.COPY_DST,
  });

  // Orbit-line style (vec4), per-path body position info (24 vec4), the
  // camera-relative anchor of the path points (vec4), and the offsets that pin
  // each path to its body (24 vec4).
  orbitDimValues = new Float32Array(ORBIT_INK_FLOATS);
  orbitHotValues = new Float32Array(ORBIT_INK_FLOATS);
  orbitMoonValues = new Float32Array(ORBIT_INK_FLOATS);
  const inkBuffer = () => device.createBuffer({ size: ORBIT_INK_FLOATS * 4, usage: BUFFER_USAGE.UNIFORM | BUFFER_USAGE.COPY_DST });
  orbitDimUniformBuffer = inkBuffer();
  orbitHotUniformBuffer = inkBuffer();
  orbitMoonUniformBuffer = inkBuffer();
  moonOrbitVelocityFloats = new Float32Array(12);
  moonOrbitVelocityBuffer = device.createBuffer({ size: 48, usage: BUFFER_USAGE.UNIFORM | BUFFER_USAGE.COPY_DST });

  // Asteroid belts: main belt + Trojans solved as one instance buffer, then
  // the Kuiper belt as a second one.
  BELT_INSTANCE_COUNT = qualityLevel > 1 ? 9000 : 26000;
  TROJAN_INSTANCE_COUNT = qualityLevel > 1 ? 1500 : 4000;
  KUIPER_INSTANCE_COUNT = qualityLevel > 1 ? 8000 : 20000;

  beltData = buildBelt(BELT_INSTANCE_COUNT, 2.06, 3.34, 11 * DEG, 3, TROJAN_INSTANCE_COUNT);
  kuiperData = buildBelt(KUIPER_INSTANCE_COUNT, 30.0, 76.0, 30 * DEG, 8, 0, 1);
  beltBuffer = device.createBuffer({ size: beltData.byteLength, usage: BUFFER_USAGE.STORAGE | BUFFER_USAGE.COPY_DST });
  kuiperBuffer = device.createBuffer({ size: kuiperData.byteLength, usage: BUFFER_USAGE.STORAGE | BUFFER_USAGE.COPY_DST });
  gpuQueue.writeBuffer(beltBuffer, 0, beltData);
  gpuQueue.writeBuffer(kuiperBuffer, 0, kuiperData);
  const beltTotal = BELT_INSTANCE_COUNT + TROJAN_INSTANCE_COUNT;
  const indirectUsage = BUFFER_USAGE.STORAGE | BUFFER_USAGE.INDIRECT | BUFFER_USAGE.COPY_DST | BUFFER_USAGE.COPY_SRC;
  beltVisibleBuffer = device.createBuffer({ size: beltTotal * 4, usage: BUFFER_USAGE.STORAGE | BUFFER_USAGE.COPY_DST });
  beltIndirectBuffer = device.createBuffer({ size: 16, usage: indirectUsage });
  kuiperVisibleBuffer = device.createBuffer({ size: KUIPER_INSTANCE_COUNT * 4, usage: BUFFER_USAGE.STORAGE | BUFFER_USAGE.COPY_DST });
  kuiperIndirectBuffer = device.createBuffer({ size: 16, usage: indirectUsage });
  gpuQueue.writeBuffer(beltIndirectBuffer, 0, beltIndirectValues);
  gpuQueue.writeBuffer(kuiperIndirectBuffer, 0, kuiperIndirectValues);

  beltNearParamsFloats = new Float32Array(60); // 15 vec4f = 240 bytes (6 cascade levels)
  beltNearParamsBuffer = device.createBuffer({
    size: beltNearParamsFloats.byteLength,
    usage: BUFFER_USAGE.UNIFORM | BUFFER_USAGE.COPY_DST,
  });

  histogramClear = new Uint32Array(256);
  histogramBuffer = device.createBuffer({
    size: histogramClear.byteLength,
    usage: BUFFER_USAGE.STORAGE | BUFFER_USAGE.COPY_SRC | BUFFER_USAGE.COPY_DST,
  });
  histogramReadBuffer = device.createBuffer({
    size: histogramClear.byteLength,
    usage: BUFFER_USAGE.MAP_READ | BUFFER_USAGE.COPY_DST,
  });

  markerFloats = new Float32Array(MAX_MARKERS * 8);
  markerBuffer = device.createBuffer({
    size: markerFloats.byteLength,
    usage: BUFFER_USAGE.STORAGE | BUFFER_USAGE.COPY_DST,
  });
}
