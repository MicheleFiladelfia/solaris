// ============================================================================
// shader-sky.js — the baked Milky Way cubemap, its runtime sampler,
// and the native-resolution point-star pass.
// ============================================================================

// ---------------------------------------------------------------------------
// sky: baked once into a cubemap. Stars are gathered per texel from a hash
// grid, so they are crisp at any resolution and never clipped at face seams.
// ---------------------------------------------------------------------------
const W_SKY_COMMON = W_LIB + /*wgsl*/`
struct SKY { g0: vec4f, g1: vec4f, g2: vec4f, face: f32, res: f32, q: f32 };
@group(0) @binding(0) var<uniform> sk: SKY;
fn faceDir(uv: vec2f, face: u32) -> vec3f {
  if (face == 0u) { return normalize(vec3f(1.0, -uv.y, -uv.x)); }
  if (face == 1u) { return normalize(vec3f(-1.0, -uv.y, uv.x)); }
  if (face == 2u) { return normalize(vec3f(uv.x, 1.0, uv.y)); }
  if (face == 3u) { return normalize(vec3f(uv.x, -1.0, -uv.y)); }
  if (face == 4u) { return normalize(vec3f(uv.x, -uv.y, 1.0)); }
  return normalize(vec3f(-uv.x, -uv.y, -1.0));
}
fn galaxy(dir: vec3f) -> vec3f {
  let g = vec3f(dot(sk.g0.xyz, dir), dot(sk.g1.xyz, dir), dot(sk.g2.xyz, dir));
  let lat = asin(clamp(g.z, -1.0, 1.0));
  let lon = atan2(g.y, g.x);
  let core = exp(-pow(abs(lat) / 0.072, 1.42));
  let disk = exp(-pow(abs(lat) / 0.23, 1.9));
  let halo = exp(-sqr(abs(lat) / 0.58));
  let bulge = exp(-pow(length(vec2f(dlon(lon, 0.0), lat * 1.6)) / 0.34, 1.65));
  let clump = fbm(g * 6.8 + vec3f(2.1, 7.4, 3.2), 5);
  let clump2 = fbm(g * vec3f(19.0, 19.0, 29.0) + vec3f(9.0, 1.0, 4.0), 4);
  let clump3 = fbm(g * vec3f(58.0, 58.0, 86.0) + vec3f(1.0, 5.0, 8.0), 3);
  let starCloud = fbm(g * vec3f(135.0, 135.0, 195.0) + vec3f(4.2, 1.8, 6.7), 3);
  let cloud = 0.16 + 0.95 * clump + 0.48 * clump2 + 0.24 * clump3 + 0.16 * starCloud;
  // domain-warped filamentary dust lanes to avoid blobby low-frequency patches
  let dw = vec3f(fbm(g * vec3f(6.5, 6.5, 11.0) + 1.3, 3), fbm(g * vec3f(6.5, 6.5, 11.0) + 7.9, 3), fbm(g * vec3f(6.5, 6.5, 11.0) + 14.2, 3)) - 0.5;
  let gw = g + dw * 0.18;
  let dust = fbm(gw * vec3f(14.0, 14.0, 28.0) + vec3f(4.0, 9.0, 2.0), 5);
  let dustFine = ridged(gw * vec3f(34.0, 34.0, 62.0) + vec3f(2.0, 5.0, 8.0), 3, 0.004);
  let lane = pow(clamp01((dust - 0.36) / 0.52), 1.45) * (0.28 + 0.72 * core + 0.35 * disk);
  let laneFine = smoothstep(0.46, 0.88, dustFine) * (0.22 + 0.78 * core);
  let rift = exp(-sqr(dlon(lon, 0.30) / 0.62)) * exp(-sqr(lat / 0.055));
  let coal = exp(-sqr(length(vec2f(dlon(lon, -0.62) / 0.19, lat / 0.12))));
  let ext = clamp(lane * 0.58 + laneFine * 0.20 + rift * 0.48 + coal * 0.54, 0.0, 0.82);
  let bright = (core * 0.46 + disk * 0.22 + halo * 0.060) * cloud
    + bulge * 0.70 + core * 0.11 + starCloud * 0.030 * disk;
  let vis = bright * (1.0 - ext * 0.82);
  let warm = mix(vec3f(0.54, 0.68, 1.0), vec3f(1.0, 0.88, 0.70), clamp(core * 0.42 + bulge * 0.72, 0.0, 1.0));
  let hii = smoothstep(0.68, 0.90, clump2) * exp(-sqr(abs(lat) / 0.045)) * (0.55 + 0.45 * sin(lon * 7.0 + clump3 * 8.0));
  let lmc = exp(-sqr(length(vec2f(dot(dir, vec3f(-0.45, 0.03, -0.89)), dot(dir, vec3f(0.10, -0.80, -0.42))) - vec2f(0.13, 0.02)) / 0.050)) * (0.65 + 0.7 * clump2);
  let smc = exp(-sqr(length(vec2f(dot(dir, vec3f(-0.38, 0.20, -0.90)), dot(dir, vec3f(-0.12, -0.85, -0.50))) - vec2f(-0.20, -0.10)) / 0.038)) * (0.65 + 0.7 * clump3);
  let m31D = normalize(vec3f(0.84, 0.37, 0.39));
  let m31Off = dir - m31D * dot(dir, m31D);
  let m31 = exp(-pow(length(vec2f(dot(m31Off, vec3f(-0.4, 0.9, 0.0)), dot(m31Off, vec3f(0.3, 0.1, -0.95)) * 3.1)) / 0.028, 1.7)) * step(0.94, dot(dir, m31D));
  let m42D = normalize(vec3f(0.15, 0.87, -0.47));
  let m42 = exp(-pow(length(dir - m42D) / 0.016, 1.7)) * (0.55 + 0.45 * clump2);
  let m45D = normalize(vec3f(0.51, 0.85, 0.07));
  let m45 = exp(-sqr(length(dir - m45D) / 0.018));
  return warm * vis * 0.0460
    + vec3f(0.40, 0.55, 0.95) * (disk * 0.11 + halo * 0.052) * cloud * 0.0072
    + vec3f(0.78, 0.84, 1.0) * (lmc * 0.90 + smc * 0.55) * 0.0032
    + vec3f(1.0, 0.91, 0.76) * m31 * 0.0055
    + vec3f(0.95, 0.45, 0.72) * m42 * 0.0065
    + vec3f(0.58, 0.78, 1.0) * m45 * 0.0050
    + vec3f(1.0, 0.34, 0.42) * hii * 0.0045;
}
`;

const W_SKY = W_LIB + /*wgsl*/`
@group(0) @binding(0) var<uniform> U: Uni;
@group(0) @binding(1) var tSky: texture_cube<f32>;
@group(0) @binding(2) var sSky: sampler;
struct O { @builtin(position) p: vec4f, @location(0) ndc: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> O {
  var q = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var o: O; o.p = vec4f(q[i], 0.0, 1.0); o.ndc = q[i]; return o;
}
fn displayToAU(r: f32) -> f32 {
  return select(pow(max(r, 0.0) / 1300.0, 1.0 / 0.6), r / 23481.0, U.misc3.w > 0.5);
}
fn auToDisplay(au: f32) -> f32 {
  return select(1300.0 * pow(au, 0.6), au * 23481.0, U.misc3.w > 0.5);
}
// Context beyond the planets, drawn as navigation ink once the camera is far
// out. The heliosphere is shaped by the interstellar wind (from ecliptic lon
// 255.4, lat 5.2; IBEX): the termination shock at ~90 AU, the heliopause at
// ~120 AU toward the nose, stretching into a long tail. The Oort cloud is a
// faint haze from ~2,000 to 100,000 AU with density falling as r^-3.5.
fn outerContext(dir: vec3f, jitter: f32) -> vec3f {
  if ((i32(U.origin.w + 0.5) & 16) == 0) { return vec3f(0.0); }
  let sunRel = U.sun.xyz;
  let camAU = displayToAU(length(sunRel));
  var col = vec3f(0.0);
  if (camAU > 22.0) {
    let nose = vec3f(-0.2510, -0.9637, 0.0906);
    let rMax = auToDisplay(430.0);
    let tc = dot(sunRel, dir);
    let b2 = dot(sunRel, sunRel) - tc * tc;
    if (b2 < rMax * rMax) {
      let half = sqrt(rMax * rMax - b2);
      let t0 = max(tc - half, 0.0);
      let t1 = tc + half;
      if (t1 > t0) {
        let ds = (t1 - t0) / 64.0;
        var hp = 0.0;
        var ts = 0.0;
        for (var k = 0; k < 64; k++) {
          let p = dir * (t0 + (f32(k) + jitter) * ds) - sunRel;
          let rd = length(p);
          let au = displayToAU(rd);
          let cth = clamp(dot(p / max(rd, 1e-3), nose), -1.0, 1.0);
          let th = acos(cth);
          let hpR = min(120.0 * th / max(sqrt(1.0 - cth * cth), 0.28), 420.0);
          let tsR = 88.0 * (1.0 + 0.16 * (1.0 - cth));
          let tailFade = 1.0 - smoothstep(2.0, 2.7, th);
          hp += exp(-sqr((au - hpR) / (hpR * 0.07))) * tailFade;
          ts += exp(-sqr((au - tsR) / (tsR * 0.05)));
        }
        let w = ds / rMax;
        col += (vec3f(0.30, 0.48, 1.0) * hp * 0.0055 + vec3f(1.0, 0.62, 0.30) * ts * 0.0035) * w * 64.0
          * smoothstep(22.0, 55.0, camAU);
      }
    }
  }
  if (camAU > 250.0) {
    // Oort haze: column density through the r^-3.5 shell, log-spaced samples
    var oort = 0.0;
    for (var k = 0; k < 16; k++) {
      let au = 1500.0 * pow(70.0, f32(k) / 15.0);
      let rD = auToDisplay(au);
      let tc = dot(U.sun.xyz, dir);
      let b2 = dot(U.sun.xyz, U.sun.xyz) - tc * tc;
      // the ray crosses each shell radius twice when it passes inside it
      let inside = select(0.0, 1.0, b2 < rD * rD) * select(1.0, 2.0, length(U.sun.xyz) > rD);
      oort += inside * pow(au / 1500.0, -1.5) * smoothstep(1500.0, 3000.0, au);
    }
    col += vec3f(0.62, 0.70, 0.86) * oort * 0.0009 * smoothstep(250.0, 900.0, camAU);
  }
  return col;
}
fn hgPhase(g: f32, c: f32) -> f32 {
  let v = max(1.0 + g * g - 2.0 * g * c, 1e-4);
  return (1.0 - g * g) / (12.566 * v * sqrt(v));
}
// Zodiacal light and gegenschein: sunlight scattered by the interplanetary
// dust cloud, integrated along the view ray from the camera's true position.
// Density is the COBE/DIRBE smooth cloud (Kelsall 1998: r^-1.34, vertical
// profile exp(-4.14 |sin b|^0.942)), lit as 1/r^2, with Hong's (1985)
// three-term phase function whose back-scatter lobe makes the gegenschein.
// From Earth it rivals the Milky Way; by Jupiter it has faded ~400x.
fn zodiacalLight(dir: vec3f, jitter: f32) -> f32 {
  let camAU = displayToAU(length(U.sun.xyz));
  if (camAU > 12.0) { return 0.0; }
  let cam = -normalize(U.sun.xyz) * camAU;
  let smax = camAU + 6.0;
  var tot = 0.0;
  for (var k = 0; k < 12; k++) {
    let u0 = f32(k) / 12.0;
    let u1 = f32(k + 1) / 12.0;
    let um = (f32(k) + jitter) / 12.0;
    let sAU = smax * um * um;
    let p = cam + dir * sAU;
    let r = max(length(p), 0.05);
    let n = pow(r, -1.34) * exp(-4.14 * pow(abs(p.z) / r, 0.942)) * (1.0 - smoothstep(3.5, 6.0, r));
    let c = -dot(p, dir) / r;
    let ph = 0.665 * hgPhase(0.70, c) + 0.330 * hgPhase(-0.20, c) + 0.005 * hgPhase(-0.81, c);
    tot += n / (r * r) * ph * smax * (u1 * u1 - u0 * u0);
  }
  return min(tot * 0.03, 0.02);
}
@fragment fn fs(in: O) -> @location(0) vec4f {
  let dir = normalize(U.fwd.xyz + U.rgt.xyz * (in.ndc.x * U.rgt.w) + U.upv.xyz * (in.ndc.y * U.fwd.w));
  // sampled before any branch: the derivatives need uniform control flow
  let galaxySky = textureSample(tSky, sSky, dir).rgb;
  // Behind the world that fills the view nothing of the sky can show: U.occl
  // lies a pixel or two inside its disc, where the surface is opaque, so the
  // zodiacal light and the outer context are skipped there.
  if (U.occl.w > 0.0) {
    let tc = dot(U.occl.xyz, dir);
    if (tc > 0.0 && dot(U.occl.xyz, U.occl.xyz) - tc * tc < U.occl.w * U.occl.w) { return vec4f(0.0, 0.0, 0.0, 1.0); }
  }
  let jitter = hash13(vec3f(in.p.xy, 7.0));
  let zod = zodiacalLight(dir, 0.5);
  return vec4f((galaxySky + vec3f(0.98, 0.90, 0.78) * zod + outerContext(dir, jitter)) * U.misc2.y, 1.0);
}
`;

// ---------------------------------------------------------------------------
// point stars: analytic native-resolution sprites. Positions are fixed on the
// celestial sphere. The core is a Gaussian integrated over each pixel's area,
// so a star's light is shared out exactly among the pixels it falls on: its
// total does not depend on where it lands between pixel centres, and faint
// stars no longer twinkle as the view turns. Bright stars add a glare halo and
// faint diffraction spikes, so the sky stays photographic at every field of view.
// ---------------------------------------------------------------------------
const W_STARS = W_LIB + /*wgsl*/`
struct Star { p: vec4f, c: vec4f };
@group(0) @binding(0) var<uniform> U: Uni;
@group(0) @binding(1) var<storage, read> ST: array<Star>;
struct O { @builtin(position) p: vec4f, @location(0) uv: vec2f, @location(1) col: vec3f, @location(2) spikes: f32, @location(3) rpx: f32 };
// Standard deviation of the core in screen pixels (full width at half maximum 1.2 px).
const STAR_SIGMA = 0.5;
// Light of a star of flux 1 summed over all its pixels, in pixel units.
const STAR_ENERGY = 1.6;
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> O {
  var o: O;
  let s = ST[ii];
  let d = s.p.xyz;
  let zf = dot(d, U.fwd.xyz);
  let corner = vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - 1.0;
  let eff = s.p.w * U.misc2.y * max(U.misc2.z, 1e-6);
  // behind the camera, too faint to reach the display, or behind the world
  // that fills the view (U.occl lies a pixel or two inside its disc)
  var hidden = zf <= 0.02 || eff < 2e-5;
  if (U.occl.w > 0.0) {
    let tc = dot(U.occl.xyz, d);
    hidden = hidden || (tc > 0.0 && dot(U.occl.xyz, U.occl.xyz) - tc * tc < U.occl.w * U.occl.w);
  }
  if (hidden) { o.p = vec4f(9.0, 9.0, 0.0, 1.0); o.uv = vec2f(0.0); o.col = vec3f(0.0); o.spikes = 0.0; o.rpx = 1.0; return o; }
  let ndc = vec2f(dot(d, U.rgt.xyz) / U.rgt.w, dot(d, U.upv.xyz) / U.fwd.w) / zf;
  // The sprite covers the whole core (half a pixel plus 3.2 sigma) and the
  // Moffat glare halo out to where it falls below ~1/300 of white after
  // exposure, so a bright star shows a larger glow, as in an eye or a camera,
  // while its peak saturates like any real sensor.
  let reach = 1.3 * pow(max(eff, 1e-4) * 18.0, 0.31);
  let rpx = clamp(reach, 0.5 + 3.2 * STAR_SIGMA, 46.0);
  // a photo renders more pixels per degree: stretch the PSF so a star keeps
  // the angular size (and brightness) it has on screen; rpx stays in screen px
  let size = vec2f(rpx * 2.0 * U.scr.z, rpx * 2.0 * U.scr.w) * max(U.solar.w, 1.0);
  o.p = vec4f((ndc + corner * size) * zf, 0.0, zf);
  o.uv = corner;
  o.col = s.c.rgb * s.p.w;
  o.spikes = select(0.0, 1.0, s.p.w > 0.28);
  o.rpx = rpx;
  return o;
}
// erf(x), Winitzki's approximation (absolute error below 1.3e-4)
fn erfA(x: f32) -> f32 {
  let x2 = min(x * x, 16.0);
  let a = 0.147 * x2;
  return sign(x) * sqrt(1.0 - exp(-x2 * (1.27324 + a) / (1.0 + a)));
}
@fragment fn fs(in: O) -> @location(0) vec4f {
  let r2 = dot(in.uv, in.uv);
  if (r2 > 1.0) { discard; }
  let px = in.uv * in.rpx; // offset from the star in screen pixels
  // A render pixel is 1/k screen pixel wide (k > 1 in photos): integrate over
  // its area, then scale by k^2 so the downsampled photo keeps the energy.
  let k = max(U.solar.w, 1.0);
  let h = 0.5 / k;
  let w = 0.70710678 / STAR_SIGMA;
  let cx = erfA((px.x + h) * w) - erfA((px.x - h) * w);
  let cy = erfA((px.y + h) * w) - erfA((px.y - h) * w);
  let core = 0.25 * cx * cy * k * k * STAR_ENERGY;
  let rp = sqrt(r2) * in.rpx;
  let win = smoothstep(1.0, 0.55, r2);
  let halo = 0.055 / pow(1.0 + rp * rp / 1.6, 1.6);
  let sp = (exp(-abs(px.x) * 1.6 - abs(px.y) * 0.22) + exp(-abs(px.y) * 1.6 - abs(px.x) * 0.22)) * in.spikes * 0.012
    * smoothstep(0.6, 2.0, rp);
  let a = core + (halo + sp) * win;
  return vec4f(in.col * a * U.misc2.y, 1.0);
}
`;

// ---------------------------------------------------------------------------
// C8 compute bake: reuse the galaxy()/faceDir() half of the fragment shader and
// write each face directly into an rgba16float storage texture. No render pass
// and no fullscreen quad are involved in the sky bake anymore.
// ---------------------------------------------------------------------------
const W_SKYBAKE_COMPUTE = W_SKY_COMMON + /*wgsl*/`
@group(0) @binding(1) var tSkyOut: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let res = u32(sk.res);
  if (id.x >= res || id.y >= res) { return; }
  let uv = vec2f((f32(id.x) + 0.5) / sk.res * 2.0 - 1.0,
                 (f32(id.y) + 0.5) / sk.res * 2.0 - 1.0);
  textureStore(tSkyOut, vec2i(id.xy), vec4f(galaxy(faceDir(uv, u32(sk.face))), 1.0));
}
`;

// ---------------------------------------------------------------------------
// C8 compute mip chain for the galaxy cubemap. Each face/mip is a 2D view, so
// a plain 2x2 box filter writes straight into rgba16float storage textures.
// One dispatch per level keeps the write→read dependency explicit.
// ---------------------------------------------------------------------------
const W_SKY_MIP_COMPUTE = /*wgsl*/`
@group(0) @binding(0) var tSrc: texture_2d<f32>;
@group(0) @binding(1) var tDst: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let dstSize = textureDimensions(tDst);
  if (id.x >= dstSize.x || id.y >= dstSize.y) { return; }
  let s = vec2i(id.xy * 2u);
  let a = textureLoad(tSrc, s, 0).rgb;
  let b = textureLoad(tSrc, s + vec2i(1, 0), 0).rgb;
  let c = textureLoad(tSrc, s + vec2i(0, 1), 0).rgb;
  let d = textureLoad(tSrc, s + vec2i(1, 1), 0).rgb;
  textureStore(tDst, vec2i(id.xy), vec4f((a + b + c + d) * 0.25, 1.0));
}
`;
