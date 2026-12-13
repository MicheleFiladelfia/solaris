// ============================================================================
// shader-lib.js — WGSL building blocks shared by every pass:
//   · physical/display constants injected from the JS catalogue
//   · hashing, noise and filtered procedural layers
//   · ring plane intersections and ring shadowing
//   · the common scene bindings and the fullscreen triangle
// ============================================================================

// W_LIB — constants, hashing, noise, colour helpers.
// W_RINGS — analytic ring-plane intersection and ring shadows.
// W_BIND — the shared scene bindings (camera, bodies, shadow casters).
// W_QUAD — the fullscreen triangle used by the post chain.
// The solar-cycle record is shared with solarActivity() in math.js.
const W_SOLAR_TABLE = 'const SOLAR_N = ' + SOLAR_CYCLES.length + ';\nconst SOLAR_CYCLES = array<vec2f, ' + SOLAR_CYCLES.length + '>('
  + SOLAR_CYCLES.map(([year, peak]) => 'vec2f(' + ((year - 2000) * 365.25 - 0.5).toFixed(1) + ', ' + (peak / 180).toFixed(3) + ')').join(', ')
  + ');\n';
const W_LIB = W_SOLAR_TABLE + /*wgsl*/`
// x*x: pow() with a negative base is undefined in WGSL (NaN on D3D/Vulkan), and slower.
fn sqr(x: f32) -> f32 { return x * x; }
const PI: f32 = 3.14159265;
const TAU: f32 = 6.28318531;
const ORBIT_SCALE: f32 = ${ORBIT_SCALE.toFixed(3)};
const ORBIT_EXPONENT: f32 = ${ORBIT_EXPONENT.toFixed(4)};
const KM_W: f32 = ${KM_TO_EARTH_RADII.toFixed(9)};
const AU_IN_EARTH_RADII: f32 = ${AU_IN_EARTH_RADII.toFixed(3)};

fn clamp01(x: f32) -> f32 { return clamp(x, 0.0, 1.0); }
// Fast-rise, slow-decay profile of one cycle, 1 at maximum (x = 0.40).
fn cycleShape(x: f32) -> f32 {
  let w = select(0.30, 0.17, x < 0.4);
  let q = (x - 0.4) / w;
  return select(0.0, exp(-q * q), x >= 0.0 && x < 1.6);
}
// x: activity (1 = a typical maximum), y: phase of the current cycle (0 at
// minimum, ~0.40 at maximum, 1 at the next minimum).
fn solarActivity(t: f32) -> vec2f {
  var act = 0.0;
  var phase = 0.0;
  for (var k = 0; k < SOLAR_N; k++) {
    let e = SOLAR_CYCLES[k];
    let len = select(SOLAR_CYCLES[min(k + 1, SOLAR_N - 1)].x - e.x, 4017.6, k == SOLAR_N - 1);
    let x = (t - e.x) / len;
    if (x >= 0.0 && x < 1.6) {
      act += e.y * cycleShape(x);
      if (x < 1.0) { phase = x; }
    }
  }
  let last = SOLAR_CYCLES[SOLAR_N - 1].x + 4017.6;
  if (t >= last) {
    let x = fract((t - last) / 4017.6);
    act = 0.778 * (cycleShape(x) + cycleShape(x + 1.0));
    phase = x;
  }
  return vec2f(act, phase);
}
// Visible fraction of the solar disc during an occultation. Exact overlap of
// two circles: a larger caster produces a true umbra (0), a smaller one an
// antumbra, and the partial phase follows the lens area rather than a linear
// ramp. This is what makes the 2026 total eclipse a dark spot with a wide,
// soft penumbra instead of a one-pixel dot.
fn sunVisibility(caster: f32, sun: f32, separation: f32) -> f32 {
  let a = max(caster, 0.0);
  let b = max(sun, 1e-6);
  let d = max(separation, 0.0);
  if (d >= a + b) { return 1.0; }
  if (d <= abs(b - a)) { return select(1.0 - (a * a) / (b * b), 0.0, a >= b); }
  let a2 = a * a;
  let b2 = b * b;
  let d2 = d * d;
  let x = clamp((d2 + a2 - b2) / (2.0 * d * a), -1.0, 1.0);
  let y = clamp((d2 + b2 - a2) / (2.0 * d * b), -1.0, 1.0);
  let triangle = 0.5 * sqrt(max((-d + a + b) * (d + a - b) * (d - a + b) * (d + a + b), 0.0));
  let overlap = a2 * acos(x) + b2 * acos(y) - triangle;
  return clamp(1.0 - overlap / (PI * b2), 0.0, 1.0);
}
fn dlon(a: f32, b: f32) -> f32 { return atan2(sin(a - b), cos(a - b)); }
fn hash13(p: vec3f) -> f32 { var p3 = fract(p * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
fn hash33(p: vec3f) -> vec3f { var p3 = fract(p * vec3f(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yxz + 33.33); return fract((p3.xxy + p3.yxx) * p3.zyx); }
fn cityGrid(p: vec3f, scale: f32, fp: f32, threshold: f32, seed: f32) -> f32 {
  let ps = p * scale;
  let cell = floor(ps);
  let rnd = hash33(cell + vec3f(seed));
  if (rnd.x < threshold) { return 0.0; }
  let center = cell + vec3f(0.22) + vec3f(0.56) * hash33(cell + vec3f(seed * 1.7 + 19.3));
  let dist = length(ps - center);
  let dotR = clamp(max(0.11, fp * scale * 0.75), 0.11, 0.34);
  let falloff = exp(-(dist * dist) / max(dotR * dotR, 1e-4));
  let energy = (0.11 / dotR) * (0.11 / dotR);
  return falloff * (0.30 + 0.70 * rnd.y) * mix(energy, 1.0, 0.35);
}

struct Uni {
  cam: vec4f,   // xyz camera, w animation seconds
  fwd: vec4f,   // xyz forward, w tanY
  rgt: vec4f,   // xyz right, w tanX
  upv: vec4f,   // xyz up, w near
  sun: vec4f,   // xyz sun centre, w solar angular radius (rad)
  sunc: vec4f,  // rgb solar irradiance, w sun display radius
  scr: vec4f,   // width, height, 1/w, 1/h
  misc: vec4f,  // sim days, octaves, reserved, atmosphere steps
  misc2: vec4f, // shadow casters, star brightness, exposure, reserved
  misc3: vec4f, // sun screen uv, flare visibility, true-scale flag, reserved
  origin: vec4f, // camera position in absolute world units (orbit / belt / marker shaders); w = debug flags
  taa: vec4f, // subpixel jitter xy (NDC), history weight, reset flag
  prevFwd: vec4f, // previous-frame camera forward xyz, tanHalfFov
  prevRgt: vec4f, // previous-frame camera right xyz, tanX
  prevUp: vec4f, // previous-frame camera up xyz, valid flag
  prevCam: vec4f, // previous-frame absolute camera position xyz, reserved
  fx: vec4f, // focus distance (world units), aperture, DOF enable, photo filter id
  tone: vec4f, // display transform: 0 ACES, 1 AgX, 2 PBR Neutral; y Hi-Z valid, z detail, w SSAO
  bake: vec4f, // baked-surface record slot + 1 (0 none), texel footprint (radii), last mip, reserved
};

fn vnoise(p: vec3f) -> f32 {
  let i = floor(p); let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let x1 = mix(mix(hash13(i), hash13(i + vec3f(1.0, 0.0, 0.0)), u.x), mix(hash13(i + vec3f(0.0, 1.0, 0.0)), hash13(i + vec3f(1.0, 1.0, 0.0)), u.x), u.y);
  let x2 = mix(mix(hash13(i + vec3f(0.0, 0.0, 1.0)), hash13(i + vec3f(1.0, 0.0, 1.0)), u.x), mix(hash13(i + vec3f(0.0, 1.0, 1.0)), hash13(i + vec3f(1.0, 1.0, 1.0)), u.x), u.y);
  return mix(x1, x2, u.z);
}
fn fbm(p0: vec3f, oct: i32) -> f32 {
  var q = p0; var a = 0.5; var s = 0.0;
  for (var i = 0; i < oct; i++) { s += a * vnoise(q); q = q.yzx * 2.02 + vec3f(17.3, 9.1, 3.7); a *= 0.5; }
  return s;
}
// per-octave LOD fade: fp = pixel footprint in the same units as p0
fn fbmL(p0: vec3f, oct: i32, fp: f32) -> f32 {
  var q = p0; var a = 0.5; var s = 0.0; var n = 0.0;
  for (var i = 0; i < oct; i++) {
    let w = clamp(1.0 - fp * pow(2.0, f32(i)) * 3.4, 0.0, 1.0) * a;
    // an unresolved octave contributes its mean: dropping it to zero made clouds
    // and terrain appear or vanish with the viewing distance
    s += (a - w) * 0.5;
    if (w > 0.0) { s += w * vnoise(q); }
    n += a;
    q = q.yzx * 2.02 + vec3f(17.3, 9.1, 3.7); a *= 0.5;
  }
  return s / max(n, 1e-4);
}
fn ridged(p0: vec3f, oct: i32, fp: f32) -> f32 {
  var q = p0; var a = 0.5; var s = 0.0; var n = 0.0;
  for (var i = 0; i < oct; i++) {
    let w = clamp(1.0 - fp * pow(2.0, f32(i)) * 3.4, 0.0, 1.0) * a;
    s += (a - w) * 0.62;
    if (w > 0.0) { s += w * (1.0 - abs(vnoise(q) * 2.0 - 1.0)); }
    n += a;
    q = q.zxy * 2.11 + vec3f(5.1, 27.7, 13.3); a *= 0.5;
  }
  return s / max(n, 1e-4);
}
// Zero-mean, contrast-preserving filtered fbm. fbmL() normalises by the full
// octave budget, so a faded octave leaves a large constant bias and almost no
// amplitude; fbmC divides by the weight that actually survived, which keeps the
// requested contrast at every zoom level and decays to zero when nothing is
// resolvable.
fn fbmC(p0: vec3f, oct: i32, fp: f32) -> f32 {
  var q = p0; var a = 0.5; var s = 0.0; var w = 0.0;
  for (var i = 0; i < oct; i++) {
    let f = clamp(1.0 - fp * pow(2.0, f32(i)) * 3.4, 0.0, 1.0);
    if (f > 0.0) { s += f * a * (vnoise(q) - 0.5); w += f * a; }
    q = q.yzx * 2.02 + vec3f(17.3, 9.1, 3.7); a *= 0.5;
  }
  return s / max(w, 1e-4);
}

struct Crater { h: f32, a: f32, g: vec3f };
fn zeroCrater() -> Crater { var c: Crater; c.h = 0.0; c.a = 0.0; c.g = vec3f(0.0); return c; }
fn craters(p: vec3f, cell: f32, seed: f32, fp: f32) -> Crater {
  let base = floor(p * cell);
  var hSum = 0.0; var aSum = 0.0; var grad = vec3f(0.0);
  for (var z = -1; z <= 1; z++) {
    for (var y = -1; y <= 1; y++) {
      for (var x = -1; x <= 1; x++) {
        let id = base + vec3f(f32(x), f32(y), f32(z));
        let h = hash33(id + seed);
        // Impact statistics follow a power law (cumulative N(>d) ~ d^-2.5):
        // most craters are small, a few are basins. h.x^2.6 biases the size
        // distribution hard toward small craters while keeping the rare large
        // basin in play, so a field no longer reads as one repeated stamp size.
        let frac = 0.05 + 0.42 * pow(h.x, 2.6);
        let rad = frac / cell;
        if (rad <= fp * 0.2182) { continue; }
        // wider per-cell jitter breaks the implicit grid without letting
        // neighbours overlap their centers
        let ctr = (id + vec3f(0.55) + (h.yzx - 0.5) * 0.72) / cell;
        let dv = p - ctr;
        let d = length(dv);
        let d2 = max(d * d, 1e-6);
        let irreg = 1.0 + smoothstep(0.025, 0.08, rad) * (0.07 * (dv.x * dv.y / d2) * (h.z - 0.5) + 0.05 * (dv.y * dv.z / d2) * (h.y - 0.5));
        let t = (d / rad) * irreg;
        if (t > 1.15) { continue; }
        let w = clamp(rad / max(fp, 1e-7) * 0.55 - 0.12, 0.0, 1.0);
        // Morphology scales with size the way real craters do: small craters
        // are deep simple bowls with a sharp rim; large ones are shallow
        // complex basins with a wide rim ramp, a flat floor and central peaks.
        let big = smoothstep(0.16, 0.46, frac);
        let bowl = -(0.30 + 0.12 * h.z) * (1.0 - 0.42 * big) * max(1.0 - t * t, 0.0);
        let rimW = 0.13 + 0.20 * big;
        let rimE = exp(-sqr((t - 0.94) / rimW));
        let rim = 0.16 * (1.0 - 0.45 * big) * rimE;
        let hasPeak = smoothstep(0.62, 0.90, h.x) * smoothstep(0.032, 0.068, rad) * big;
        let peakE = exp(-sqr(t / 0.18));
        let peak = 0.15 * hasPeak * peakE;
        hSum += (bowl + rim + peak) * w;
        let rayPat = 0.5 + 0.5 * sin((dv.x * 13.0 + dv.y * 17.0 + dv.z * 11.0) / max(d, 1e-5) * 2.2 + h.z * 20.0);
        let ejecta = smoothstep(0.72, 0.96, h.z) * smoothstep(0.35, 0.85, rayPat) * exp(-max(t - 0.82, 0.0) * 2.4) * 0.28;
        aSum += ((h.y - 0.42) * 0.5 * exp(-sqr((t - 0.72) / 0.55)) + ejecta) * w;
        // slope in dimensionless radial units (depth scales with radius so small craters stay realistic)
        let bowlSlope = select(0.0, 0.52 * (1.0 - 0.42 * big) * t, t < 1.0);
        let rimSlope = -0.12 * (1.0 - 0.45 * big) * rimE * 2.0 * (t - 0.94) / (rimW * rimW);
        let peakSlope = -0.15 * hasPeak * peakE * 2.0 * t / (0.18 * 0.18);
        let slope = clamp(bowlSlope + rimSlope + peakSlope, -1.6, 1.6);
        grad += (dv / max(d, 1e-6)) * slope * w;
      }
    }
  }
  var c: Crater;
  c.h = hSum; c.a = aSum; c.g = grad;
  return c;
}
// jittered-grid Worley cells: the convective granulation pattern on a stellar
// photosphere, and the supergranular network that lanes sunspots.
fn granule(p: vec3f, scale: f32) -> f32 {
  let q = p * scale;
  let ip = floor(q);
  var f1 = 9.0;
  for (var i = 0; i < 8; i++) {
    let gi = u32(i);
    let g = vec3f(f32(gi & 1u), f32((gi >> 1u) & 1u), f32((gi >> 2u) & 1u)) - 0.5;
    let id = ip + g;
    let j = hash33(id);
    f1 = min(f1, length(q - (id + j)));
  }
  return clamp(f1, 0.0, 1.0);
}
fn warpP(p: vec3f, freq: f32, amp: f32) -> vec3f {
  return normalize(p + (vec3f(fbm(p * freq, 2), fbm(p * freq + 9.0, 2), fbm(p * freq + 19.0, 2)) - 0.5) * amp);
}
fn craters3(p: vec3f, seed: f32, fp: f32, w1: f32, w2: f32, w3: f32) -> Crater {
  var out: Crater;
  out.h = 0.0; out.a = 0.0; out.g = vec3f(0.0);
  if (fp < 0.296) {
    let c1 = craters(p, 6.5, seed, fp);
    out.h += c1.h * w1; out.a += c1.a * w1; out.g += c1.g * w1;
  }
  if (fp < 0.128) {
    let c2 = craters(p, 15.0, seed + 4.0, fp);
    out.h += c2.h * w2; out.a += c2.a * w2; out.g += c2.g * w2;
  }
  if (fp < 0.060) {
    let c3 = craters(p, 32.0, seed + 8.0, fp);
    out.h += c3.h * w3; out.a += c3.a * w3; out.g += c3.g * w3;
  }
  return out;
}
fn saturnRingTint(warmth: f32, r: f32) -> vec3f {
  let cool = vec3f(0.87, 0.90, 0.93);
  let mid = vec3f(0.95, 0.91, 0.84);
  let warm = vec3f(1.00, 0.87, 0.67);
  let c = select(mix(mid, warm, clamp(warmth, 0.0, 1.0)), mix(mid, cool, clamp(-warmth, 0.0, 1.0)), warmth < 0.0);
  let cMask = 1.0 - smoothstep(1.515, 1.535, r);
  let casMask = smoothstep(1.946, 1.954, r) * (1.0 - smoothstep(2.023, 2.031, r));
  let smoky = max(cMask, casMask * 0.85);
  return mix(c, vec3f(0.84, 0.82, 0.80), smoky * 0.34);
}
`;

const W_RINGS = /*wgsl*/`
// optical depth of a ring at r (planet equatorial radii).
// q: 0 Saturn, 1 Uranus, 2 Neptune, 3 Jupiter gossamer dust.
fn gauss(x: f32, c: f32, w: f32) -> f32 { return exp(-sqr((x - c) / w)); }
// Soft radial window whose shoulders widen to the sampling footprint.
fn rwin(x: f32, a: f32, b: f32, s: f32) -> f32 {
  return smoothstep(a - s, a + s, x) * (1.0 - smoothstep(b - s, b + s, x));
}
// Narrow gap: a multiplicative notch that never gets thinner than the
// footprint, so an unresolved gap fades out instead of aliasing into moire.
fn rgap(x: f32, c: f32, hw: f32, depth: f32, s: f32) -> f32 {
  let w = max(hw, s * 1.4);
  return 1.0 - depth * (1.0 - smoothstep(w * 0.35, w, abs(x - c)));
}
// Narrow bright ringlet. When the footprint is wider than the ringlet the
// profile is broadened and the amplitude scaled down to conserve flux.
fn rring(x: f32, c: f32, hw: f32, amp: f32, s: f32) -> f32 {
  let w = max(hw, s * 1.8);
  return amp * (hw / w) * exp(-sqr((x - c) / w));
}
// Level of detail for one radial octave: freq is cycles per planet radius, so
// freq * s is cycles per pixel, so this fades an octave out below ~1.5 pixels
// per cycle and halves it at three, which keeps the rings from moiring.
fn lod(s: f32, freq: f32) -> f32 { return clamp(1.0 - s * freq * 1.5, 0.0, 1.0); }

// One octave of radial ring structure, faded to nothing before it can alias.
// Using explicit single octaves (rather than fbm) keeps every scale under the
// same footprint control, so no hidden high octave moires at distance.
fn ringNoise(x: f32, freq: f32, s: f32, seed: f32) -> f32 {
  let q = vec3f(x * freq, seed * 0.37 + freq * 0.013, 1.7 + freq * 0.0011);
  return (vnoise(q) - 0.5) * lod(s, freq);
}

// Saturn normal optical depth. detail = 0 returns only the broad regions and
// named gaps (shadow rays sample this many times per pixel); 1 adds the full
// ringlet, density-wave and filament structure.
fn saturnRingTau(r: f32, seed: f32, s: f32, detail: i32, ang: f32) -> f32 {
  // Region boundaries and optical depths follow the Cassini UVIS / RSS radial
  // profiles: D 0.006-0.04, C 0.09-0.23, B 1.2-3.2, Cassini division 0.05-0.08,
  // A 0.4-0.8, F ~0.1. Returning a real optical depth lets the slab
  // reflectance below saturate in the B ring and stay translucent in the C.
  let dRing = rwin(r, 1.110, 1.238, s) * (0.004 + 0.032 * smoothstep(1.17, 1.237, r));
  // C ring: the dense C1 plateau (1.24-1.29), the faint C2 trough, then the C3
  // plateau that brightens into the B ring edge.
  let cRing = rwin(r, 1.239, 1.527, s) * (0.050
    + 0.135 * smoothstep(1.240, 1.258, r) * (1.0 - smoothstep(1.283, 1.312, r))
    + 0.050 * smoothstep(1.395, 1.425, r)
    + 0.095 * smoothstep(1.470, 1.500, r));
  // The B ring steps up at its inner "plateau" near 1.64 Rp and again toward
  // the outer edge, where it becomes the optically thickest part of the system.
  let bRing = rwin(r, 1.527, 1.951, s) * (1.20 + 1.35 * smoothstep(1.630, 1.690, r)
    + 0.65 * smoothstep(1.850, 1.930, r) - 0.55 * smoothstep(1.936, 1.951, r));
  let cass = rwin(r, 1.951, 2.027, s) * (0.050 + 0.030 * smoothstep(1.975, 2.020, r));
  // A ring: a dark inner band, the mid-A brightening, and the wave-grooved
  // outer third that ends at the sharp outer edge.
  let aRing = rwin(r, 2.027, 2.269, s) * (0.38 + 0.16 * smoothstep(2.035, 2.075, r)
    + 0.20 * smoothstep(2.190, 2.215, r) - 0.10 * smoothstep(2.250, 2.266, r));
  var tau = dRing + cRing + bRing + cass + aRing;
  // Radial structure as explicit single octaves, each faded out before it can
  // alias. The ~1300 km octave is what gives the rings their banded look at
  // moderate zoom; the finest survives only when the camera is close.
  let f0 = lod(s, 58.0);
  let f1 = lod(s, 240.0);
  let f2 = lod(s, 1500.0);
  let f3 = lod(s, 6400.0);
  var grain = 0.62 * ringNoise(r, 44.0, s, seed) + 0.56 * ringNoise(r, 150.0, s, seed + 5.0);
  if (detail > 0) {
    // Shadow rays call this five times per pixel, so the expensive octaves are
    // only evaluated for the ring pass itself.
    grain += 0.50 * ringNoise(r, 520.0, s, seed + 11.0)
      + 0.44 * ringNoise(r, 1800.0, s, seed + 17.0)
      + 0.38 * ringNoise(r, 6200.0, s, seed + 23.0);
    // Spiral density waves: three wave trains in the A ring (the Mimas 2:1 and
    // Janus 7:6 resonances plus the fine Prometheus train). Wavelengths of
    // 600-1500 km are the ones that actually read at moderate zoom; each train
    // carries its own footprint LOD so it fades out instead of moiring. They
    // are spiral, not circular, so they shear with azimuth.
    let aw = smoothstep(2.075, 2.105, r) * (1.0 - smoothstep(2.240, 2.268, r));
    let w1 = sin(r * TAU * 82.0 + ang * 1.6);
    let w2 = sin(r * TAU * 183.0 - ang * 2.4);
    let w3 = sin(r * TAU * 380.0 + ang * 3.8);
    tau += aw * (0.13 * lod(s, 82.0) * w1 + 0.09 * lod(s, 183.0) * w2 + 0.06 * lod(s, 380.0) * w3);
  }
  tau *= max(1.0 + grain, 0.10);
  // Named gaps: Colombo, Maxwell, Bond, Dawes, Huygens, Encke, Keeler.
  tau *= rgap(r, 1.2870, 0.0030, 0.92, s);
  tau *= rgap(r, 1.4565, 0.0022, 0.95, s);
  tau *= rgap(r, 1.4700, 0.0014, 0.85, s);
  tau *= rgap(r, 1.4955, 0.0014, 0.90, s);
  tau *= rgap(r, 1.9535, 0.0020, 0.75, s);
  tau *= rgap(r, 2.2145, 0.0028, 0.98, s);
  tau *= rgap(r, 2.2655, 0.0009, 0.92, s);
  if (detail > 0) {
    // Ringlets: the Titan and Maxwell ringlets sit inside their gaps, the rest
    // are the classical B- and A-ring arcs.
    tau += rring(r, 1.2884, 0.0006, 0.55, s);
    tau += rring(r, 1.4588, 0.0008, 0.60, s);
    tau += rring(r, 1.5950, 0.0060, 0.30, s) + rring(r, 1.6720, 0.0035, 0.26, s)
      + rring(r, 1.8050, 0.0070, 0.26, s) + rring(r, 1.9050, 0.0045, 0.24, s);
    tau += rring(r, 1.9820, 0.0030, 0.26, s) + rring(r, 2.0120, 0.0040, 0.22, s);
    // A ring: the Huygens edge ringlet, the Encke-gap edges and the Pan ringlet.
    tau += rring(r, 2.0700, 0.0035, 0.24, s) + rring(r, 2.1350, 0.0045, 0.26, s);
    tau += rring(r, 2.2110, 0.0012, 0.30, s) + rring(r, 2.2180, 0.0012, 0.34, s);
    tau += rring(r, 2.2155, 0.0010, 0.60, s); // Pan ringlet inside the Encke gap
    // Keeler gap shepherd edges.
    tau += rring(r, 2.2640, 0.0007, 0.45, s) + rring(r, 2.2670, 0.0007, 0.40, s);
  }
  // The A-ring outer edge is a sharp density drop at 2.269 R. Ease it over
  // the sampling footprint so a grazing limb does not read as a detached
  // white triangular shard.
  tau *= 1.0 - smoothstep(2.267 - s * 1.5, 2.272 + s * 1.5, r);
  // F ring: a narrow braided ringlet just outside A. The core wanders with
  // azimuth (the braid) and its clumps brighten and dim along the orbit.
  let braid = 0.5 + 0.5 * sin(ang * 3.0 + r * 240.0);
  tau += rring(r, 2.3235 + 0.0011 * sin(ang * 2.0), 0.0015, 0.13 * (0.55 + 0.75 * braid), s);
  tau += rring(r, 2.3235 + 0.0006 * sin(ang * 5.0 + 1.1), 0.0007, 0.08, s);
  return clamp(tau, 0.0, 4.5);
}

// Soft-edged arc of a ring: u in turns, centre and full width in degrees.
fn arcBox(u: f32, centreDeg: f32, widthDeg: f32) -> f32 {
  let d = abs((fract(u - centreDeg / 360.0 + 0.5) - 0.5) * 360.0);
  return 1.0 - smoothstep(widthDeg * 0.5 - 0.4, widthDeg * 0.5 + 0.4, d);
}
fn ringDensity(r: f32, seed: f32, q: f32, ang: f32, fp: f32) -> f32 {
  if (q < 0.5) {
    return saturnRingTau(r, seed, max(fp * 0.85, 0.00045), 1, ang);
  }
  if (q > 3.5) {
    // Haumea: one narrow ring at 2,287 km, in its equator and in a 3:1
    // spin-orbit resonance with the elongated body
    return 0.5 * gauss(r, 2.178, max(0.017, fp * 0.7));
  }
  if (q < 1.5) {
    let aa900 = clamp(1.0 - fp * 1200.0, 0.0, 1.0);
    let n = mix(0.5, fbm(vec3f(r * 900.0 + seed * 5.0, seed * 2.0, 4.0), 3), aa900);
    // The ten narrow rings at their measured radii (units of 25,559 km):
    // 6, 5, 4, alpha, beta, eta, gamma, delta, lambda and the broad, dense
    // epsilon ring. Each keeps its integrated optical depth once unresolved.
    let fw = max(fp * 0.55, 0.0);
    let wn = max(0.0011, fw);
    let we = max(0.0042, fw);
    let narrow = (0.30 * gauss(r, 1.637, wn) + 0.45 * gauss(r, 1.652, wn) + 0.35 * gauss(r, 1.666, wn)
      + 0.42 * gauss(r, 1.750, wn) + 0.38 * gauss(r, 1.787, wn) + 0.25 * gauss(r, 1.846, wn)
      + 0.55 * gauss(r, 1.863, wn) + 0.48 * gauss(r, 1.890, wn) + 0.18 * gauss(r, 1.957, wn)) * 0.0014 / wn;
    let epsilon = gauss(r, 2.001, we) * 0.0042 / we;
    let sheet = 0.06 * smoothstep(1.58, 1.66, r) * (1.0 - smoothstep(1.96, 2.06, r));
    return (narrow * 1.9 + epsilon * 2.1 + sheet) * (0.76 + 0.24 * n) * 1.35;
  }
  if (q < 2.5) {
    // Neptune (Voyager 2, 1989), radii in units of 24,764 km: the broad faint
    // Galle ring (41,900 km), narrow Le Verrier (53,200 km), the Lassell
    // plateau out to Arago (57,200 km) and the narrow Adams ring (62,930 km).
    // Narrow rings keep their integrated depth once unresolved, so from afar
    // they fade the way the real, tau ~ 1e-2 system does.
    let aa760 = clamp(1.0 - fp * 1000.0, 0.0, 1.0);
    let n = mix(0.5, fbm(vec3f(r * 760.0 + seed * 3.0, seed, 2.0), 3), aa760);
    let fw = fp * 0.7;
    let galle = 0.10 * smoothstep(1.62, 1.67, r) * (1.0 - smoothstep(1.71, 1.76, r));
    let lassell = 0.07 * smoothstep(2.15, 2.17, r) * (1.0 - smoothstep(2.29, 2.32, r));
    let wl = max(0.0046, fw);
    let wg = max(0.0030, fw);
    let wa = max(0.0016, fw);
    let leverrier = 0.55 * gauss(r, 2.148, wl) * 0.0046 / wl;
    let arago = 0.12 * gauss(r, 2.310, wg) * 0.0030 / wg;
    // The Adams ring's material is gathered into arcs held by a resonance
    // with Galatea; they co-rotate at 820.1185 deg/day, i.e. 283.81 deg/day
    // in the planet's frame. Fraternite (10 deg) and the two Egalite arcs
    // persist; Liberte and Courage have faded since 2003 (Keck, de Pater).
    let u = fract(ang / TAU - fract(U.misc.x * 0.78834903));
    let arcs = arcBox(u, 252.0, 10.0) + 0.9 * arcBox(u, 261.0, 2.5) + 0.9 * arcBox(u, 264.8, 2.5)
      + 0.30 * arcBox(u, 276.0, 4.0) + 0.25 * arcBox(u, 284.0, 1.2);
    let adams = gauss(r, 2.541, wa) * 0.0016 / wa * (0.05 + 1.10 * arcs);
    return (galle + lassell + leverrier + arago + adams) * (0.65 + 0.35 * n) * 0.40;
  }
  let aa520 = clamp(1.0 - fp * 700.0, 0.0, 1.0);
  let n = mix(0.5, fbm(vec3f(r * 520.0 + seed * 5.0, seed * 2.0, 7.0), 3), aa520);
  let main = smoothstep(1.40, 1.52, r) * (1.0 - smoothstep(2.05, 2.25, r)) * 0.38;
  let ringlet = 0.10 * gauss(r, 1.72, max(0.006, fp * 0.7)) + 0.08 * gauss(r, 1.81, max(0.008, fp * 0.7)) + 0.07 * gauss(r, 1.90, max(0.01, fp * 0.7));
  // Jupiter's main ring has a normal optical depth of order 1e-5: a whisper
  return (main + ringlet) * (0.65 + 0.35 * n) * 0.035;
}
fn phaseRay(cosT: f32) -> f32 { return 0.75 * (1.0 + cosT * cosT); }
fn phaseHG(cosT: f32, g: f32) -> f32 { let g2 = g * g; return (1.0 - g2) / (4.0 * PI * pow(1.0 + g2 - 2.0 * g * cosT, 1.5)); }
`;

const W_BIND = /*wgsl*/`
struct Body {
  c: vec4f,  // centre xyz, bounding radius
  e: vec4f,  // ellipsoid radii xyz, kind
  m0: vec4f, // body->world row 0, seed
  m1: vec4f,
  m2: vec4f, // row 2, spin phase
  g: vec4f,  // atmosphere thickness (radii, <0 none), ring inner, ring outer, ring opacity
  k: vec4f,  // tint rgb, ring style
  s: vec4f,  // solar flux, atmosphere density, flags, ring seed
};
@group(0) @binding(0) var<uniform> U: Uni;
@group(0) @binding(1) var<storage, read> B: array<Body>;
@group(0) @binding(2) var<storage, read> S: array<vec4f>;
@group(0) @binding(3) var tSky: texture_cube<f32>;
@group(0) @binding(4) var sSky: sampler;
@group(0) @binding(5) var tLand: texture_2d<f32>;
@group(0) @binding(6) var sLand: sampler;
@group(0) @binding(7) var tRingLut: texture_2d<f32>;
@group(0) @binding(8) var sRingLut: sampler;
@group(0) @binding(9) var tRingMs: texture_2d<f32>;
@group(0) @binding(10) var sRingMs: sampler;
@group(0) @binding(11) var tRingShadow: texture_3d<f32>;
@group(0) @binding(12) var sRingShadow: sampler;
@group(0) @binding(13) var tBakeA: texture_cube<f32>;
@group(0) @binding(14) var tBakeB: texture_cube<f32>;
@group(0) @binding(15) var sBake: sampler;

fn b2w(b: Body, v: vec3f) -> vec3f { return vec3f(dot(b.m0.xyz, v), dot(b.m1.xyz, v), dot(b.m2.xyz, v)); }
fn w2b(b: Body, v: vec3f) -> vec3f {
  return vec3f(b.m0.x * v.x + b.m1.x * v.y + b.m2.x * v.z, b.m0.y * v.x + b.m1.y * v.y + b.m2.y * v.z, b.m0.z * v.x + b.m1.z * v.y + b.m2.z * v.z);
}
fn rayDir(p: vec2f) -> vec3f {
  let uv = vec2f(p.x * U.scr.z * 2.0 - 1.0, 1.0 - p.y * U.scr.w * 2.0) + U.taa.xy;
  return normalize(U.fwd.xyz + U.rgt.xyz * (uv.x * U.rgt.w) + U.upv.xyz * (uv.y * U.fwd.w));
}
fn depthOf(t: f32, rd: vec3f) -> f32 { return clamp(U.upv.w / max(t * dot(rd, U.fwd.xyz), 1e-6), 0.0, 0.99999); }
fn raySphere(ro: vec3f, rd: vec3f, r: f32) -> vec2f {
  let b = dot(ro, rd);
  let c = dot(ro, ro) - r * r;
  let h = b * b - c;
  if (h < 0.0) { return vec2f(-1.0, -1.0); }
  let sq = sqrt(h);
  return vec2f(-b - sq, -b + sq);
}
fn projectQuad(bPos: vec3f, r: f32, scale: f32, pad: f32, corner: vec2f) -> vec4f {
  let d = bPos - U.cam.xyz;
  let dist = length(d);
  let zf = dot(d, U.fwd.xyz);
  let rs = r * scale;
  if (zf <= -rs) { return vec4f(9.0, 9.0, 0.0, 1.0); }
  if (zf <= rs * 1.15 || dist <= rs * 1.35) { return vec4f(corner, 0.0, 1.0); }
  let cx = dot(d, U.rgt.xyz) / zf / U.rgt.w;
  let cy = dot(d, U.upv.xyz) / zf / U.fwd.w;
  let k = rs / max(zf - rs, 1e-4);
  let ex = k * sqrt(1.0 / (U.rgt.w * U.rgt.w) + cx * cx) + pad;
  let ey = k * sqrt(1.0 / (U.fwd.w * U.fwd.w) + cy * cy) + pad;
  return vec4f(vec2f(cx, cy) + corner * vec2f(ex, ey), 0.0, 1.0);
}
fn shadowCast(ro: vec3f, rd: vec3f, kind: u32) -> vec3f {
  var lit = vec3f(1.0);
  let n = i32(U.misc2.x);
  // Use the TRUE solar angular radius for the umbra/penumbra. The displayed
  // Sun is deliberately enlarged in cinematic scale; using that radius made a
  // solar eclipse impossible because the Moon's umbra was drowned in a 2.4°
  // penumbra.
  let sunA = clamp(U.misc.z, 0.00005, 0.08);
  for (var i = 0; i < n; i++) {
    let sp = S[i];
    let oc = sp.xyz - ro;
    if (length(oc) < sp.w * 1.08) { continue; }
    let tc = dot(oc, rd);
    if (tc <= 0.0) { continue; }
    let d = length(oc - rd * tc);
    let caster = sp.w / tc;
    if (d >= (caster + sunA) * tc) { continue; }
    let fac = sunVisibility(caster, sunA, d / tc);
    if (kind == 4u) { lit *= mix(vec3f(0.16, 0.028, 0.008), vec3f(1.0), fac); }
    else { lit *= fac; }
  }
  return lit;
}
// Cheaper variant of ringDensity for shadow rays, which are integrated many
// times per pixel by the atmosphere march. It keeps the region boundaries and
// the named gaps and drops the unresolvable ringlet texture.
fn ringDensityCoarse(r: f32, seed: f32, q: f32, ang: f32, fp: f32) -> f32 {
  if (q < 0.5) { return saturnRingTau(r, seed, max(fp * 0.85, 0.00045), 0, ang); }
  return ringDensity(r, seed, q, ang, fp);
}
// Runtime-generated 8192-texel mipmapped RGBA16F Saturn profile LUT:
// r = tau (0..4.5), g = single-scattering albedo, b = warmth (-1..1), a = dust (0..1).
fn ringLutSample(b: Body, r: f32, fp: f32) -> vec4f {
  let span = max(b.g.z - b.g.y, 1e-4);
  let norm = clamp((r - b.g.y) / span, 0.0, 1.0);
  let lod = clamp(log2(max(fp * 8192.0 / span * 0.85, 1.0)), 0.0, 12.0);
  let raw = textureSampleLevel(tRingLut, sRingLut, vec2f(norm, 0.5), lod);
  return vec4f(raw.r * 4.5, raw.g, raw.b, raw.a);
}
fn ringLutTau(b: Body, r: f32) -> f32 {
  return ringLutSample(b, r, 0.0).r;
}
fn ringLutTauLod(b: Body, r: f32, fp: f32) -> f32 {
  return ringLutSample(b, r, fp).r;
}
// Ring slab reflectance/transmittance from the runtime doubling/adding LUT.
// rg = (R, T); x = tau/4.5, y = single-scattering albedo.
fn ringDoubling(tau: f32, albedo: f32) -> vec2f {
  return textureSampleLevel(tRingMs, sRingMs, vec2f(clamp(tau / 4.5, 0.0, 1.0), clamp(albedo, 0.0, 1.0)), 0.0).rg;
}
// Ring-on-ring shadow at low solar elevation. The Monte Carlo 3D LUT includes
// both local slab extinction and neighbouring-zone attenuation; dividing by
// the local slab transmittance isolates the excess optical depth from other
// radii without double-darkening the local slab.
fn ringSelfShadow(b: Body, pObj: vec3f, sunDir: vec3f) -> f32 {
  if (b.k.w >= 0.5) { return 1.0; }
  let mu = abs(sunDir.z);
  if (mu > 0.065) { return 1.0; }
  let r = length(pObj.xy) / b.e.x;
  let nr = clamp((r - b.g.y) / max(b.g.z - b.g.y, 1e-4), 0.0, 1.0);
  let ang = atan2(pObj.y, pObj.x);
  let sunAng = atan2(sunDir.y, sunDir.x);
  let relative = fract((ang - sunAng) / TAU);
  let tMc = textureSampleLevel(tRingShadow, sRingShadow, vec3f(nr, relative, clamp(mu, 0.0, 1.0)), 0.0).r;
  let tauLocal = ringLutTau(b, r);
  let tLocal = ringDoubling(clamp(tauLocal / max(mu, 0.008), 0.0, 4.5), 0.80).y;
  let excess = clamp(tMc / max(tLocal, 0.08), 0.32, 1.15);
  return mix(1.0, excess, 1.0 - smoothstep(0.006, 0.055, mu));
}
fn ringShadow(b: Body, hitObj: vec3f, sunObj: vec3f, footprint: f32) -> f32 {
  if (b.g.w <= 0.0) { return 1.0; }
  let den = sunObj.z;
  if (abs(den) < 1e-4) { return 1.0; }
  let t = -hitObj.z / den;
  if (t <= 0.0) { return 1.0; }
  let q = hitObj + sunObj * t;
  let r = length(q.xy) / b.e.x;
  // The Sun subtends a finite disc, so the shadow is radially smeared by its
  // angular radius as seen from the ring plane. Averaging *transmittance* over
  // that smear (rather than the optical depth) produces a crisp physical penumbra.
  let solarDr = clamp((t / max(b.e.x, 1e-4)) * U.misc.z, 0.00025, 0.014);
  let dr = max(solarDr, footprint * 1.35);
  if (r < b.g.y - dr || r > b.g.z + dr) { return 1.0; }
  let ang = atan2(q.y, q.x);
  let elev = max(abs(den), 0.22);
  var sum = 0.0;
  var wsum = 0.0;
  // Saturn reads a cheap mipmapped LUT, so it can afford a finer smear.
  let half = select(2, 4, b.k.w < 0.5);
  for (var i = -half; i <= half; i++) {
    let x = f32(i) / f32(half);
    let w = sqrt(max(1.0 - x * x, 1e-3));
    // a real branch: select() would also run the procedural path for Saturn
    var tauSample: f32;
    if (b.k.w < 0.5) { tauSample = ringLutTauLod(b, r + dr * x, dr * 0.35); }
    else { tauSample = ringDensityCoarse(r + dr * x, b.s.w, b.k.w, ang, dr); }
    sum += w * exp(-tauSample * b.g.w / elev);
    wsum += w;
  }
  return sum / wsum;
}
`;
const W_QUAD = /*wgsl*/`
struct O { @builtin(position) p: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> O {
  var q = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var o: O; o.p = vec4f(q[i], 0.0, 1.0); o.uv = vec2f(q[i].x * 0.5 + 0.5, 0.5 - q[i].y * 0.5); return o;
}
`;

// No-op compute pass used only to bracket whole-frame GPU timestamps.
const W_NOOP = /*wgsl*/`
@compute @workgroup_size(1)
fn main() {}
`;
