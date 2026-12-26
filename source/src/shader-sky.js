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
// skyBakeTable() in stars.js: channel extinction, population colours, count,
// then four vec4 per object (deepSkyTable())
struct SkyTable { head: array<vec4f, 6>, rows: array<vec4f, 192> };
@group(0) @binding(2) var<uniform> st: SkyTable;
fn faceDir(uv: vec2f, face: u32) -> vec3f {
  if (face == 0u) { return normalize(vec3f(1.0, -uv.y, -uv.x)); }
  if (face == 1u) { return normalize(vec3f(-1.0, -uv.y, uv.x)); }
  if (face == 2u) { return normalize(vec3f(uv.x, 1.0, uv.y)); }
  if (face == 3u) { return normalize(vec3f(uv.x, -1.0, -uv.y)); }
  if (face == 4u) { return normalize(vec3f(uv.x, -uv.y, 1.0)); }
  return normalize(vec3f(-uv.x, -uv.y, -1.0));
}
// The Galaxy seen from the Sun, integrated along each line of sight once at
// startup. Lengths in kpc, from Bland-Hawthorn & Gerhard (2016, ARA&A 54,
// 529) unless noted: the Sun 8.2 kpc from the centre and 25 pc above the
// plane; a thin disc of scale length 2.6 and height 0.30, a thick disc of
// 2.0 and 0.9; a boxy bar (the G2 model of Dwek et al. 1995, ApJ 445, 716:
// 1.58 x 0.62 x 0.43 kpc) at 27 deg to the Sun-centre line, near end at
// l > 0, carrying a third of the light, about its share of the stellar mass;
// dust 134 pc thick (Drimmel & Spergel 2001, ApJ 556, 181) with a scale
// length of 3.2 kpc and 1.0 mag of V extinction per kpc near the Sun, which
// gives the ~30 mag measured towards the centre (Rieke & Lebofsky 1985, ApJ
// 288, 618), reddening each channel by the Cardelli law; four logarithmic arms of pitch
// 12.8 deg (Vallee 2008, AJ 135, 1301), the Sagittarius arm crossing the
// line to the centre 1.3 kpc inside the Sun, holding young stars, dust and
// ionised gas. Light from the nearest few hundred parsecs is left out: those
// stars are drawn as points. Nearby dark clouds dim only what lies behind
// them. The patchiness of dust and star clouds is noise in direction, larger
// near the Sun than far away.
const GAL_STEPS = 48;
const GAL_S0 = 0.03;
const GAL_LOG_SPAN = 6.9077553; // ln(30 kpc / 0.03 kpc)
const R_SUN = 8.2;
const Z_SUN = 0.025;
const BAR_COS = 0.8910065; // 27 deg
const BAR_SIN = 0.4539905;
const ARM_TAN = 0.2272; // tan(12.8 deg)
const ARM_PHASE = -3.0389; // 4 ln(6.9 / 8.2) / tan(12.8 deg)
const DUST_KAPPA = 0.921; // V optical depth per kpc at the Sun (1.0 mag)
const LOS_RADIANCE = 0.0055; // display radiance of the integral (S10_RADIANCE scale)
fn galaxy(dir: vec3f) -> vec3f {
  let g = vec3f(dot(sk.g0.xyz, dir), dot(sk.g1.xyz, dir), dot(sk.g2.xyz, dir));
  let kext = st.head[0].xyz;
  let cDisk = st.head[1].xyz;
  let cOld = st.head[2].xyz;
  let cYoung = st.head[3].xyz;
  let cHii = st.head[4].xyz;
  // patchy dust, star clouds and ionised gas: noise in direction, stretched
  // along the plane, its domain slightly warped
  let ws = vec3f(5.0, 5.0, 8.0);
  let gw = g + (vec3f(fbm(g * ws + 1.3, 3), fbm(g * ws + 7.9, 3), fbm(g * ws + 14.2, 3)) - 0.5) * 0.12;
  let nNear = fbm(gw * vec3f(5.0, 5.0, 13.0) + vec3f(4.0, 9.0, 2.0), 5);
  let nFar = fbm(gw * vec3f(34.0, 34.0, 61.0) + vec3f(2.0, 5.0, 8.0), 5);
  let fil = ridged(gw * vec3f(36.0, 36.0, 90.0) + vec3f(9.0, 3.0, 1.0), 3, 0.0);
  let nearPatch = 3.2 * pow(clamp01((nNear - 0.42) * 2.6), 1.5);
  let farPatch = 0.6 + 2.8 * pow(clamp01((nFar - 0.35) * 2.0), 2.5) * (0.75 + 0.5 * fil);
  let darkShape = clamp01(0.2 + 1.6 * (fbm(gw * vec3f(24.0, 24.0, 30.0) + vec3f(3.1, 4.1, 5.9), 4) - 0.25));
  let clouds = 0.5 + 0.8 * fbm(g * vec3f(26.0, 26.0, 47.0) + vec3f(3.3, 8.1, 0.7), 5)
    + 0.6 * fbm(g * vec3f(90.0, 90.0, 150.0) + vec3f(1.1, 2.2, 3.3), 3)
    + 0.45 * fbm(g * vec3f(280.0, 280.0, 400.0) + vec3f(5.1, 0.2, 7.3), 2);
  let hiiPatch = sqr(clamp01((fbm(g * vec3f(30.0, 30.0, 60.0) + vec3f(7.7, 1.2, 4.4), 4) - 0.45) * 3.5));

  // named objects: light added on top, dark clouds kept for the integral
  var light = vec3f(0.0);
  var darkTau: array<f32, 16>;
  var darkKpc: array<f32, 16>;
  var nDark = 0;
  let count = i32(st.head[5].x);
  for (var i = 0; i < count; i++) {
    let c = st.rows[i * 4];
    let a = st.rows[i * 4 + 1];
    let b = st.rows[i * 4 + 2];
    let k = st.rows[i * 4 + 3];
    if (dot(g, c.xyz) < b.w) { continue; }
    let u = dot(g, a.xyz);
    let v = dot(g, b.xyz);
    let r2 = u * u + v * v;
    var profile = exp(-0.5 * r2);
    if (a.w > 1.5) { profile = exp(-0.5 * sqr((sqrt(r2) - 1.0) / max(k.w, 1e-3))); }
    else if (a.w > 0.5) { profile = exp(-sqrt(r2)); }
    if (c.w > 0.5) {
      if (nDark < 16) { darkTau[nDark] = k.x * profile * darkShape * 1.5; darkKpc[nDark] = k.w; nDark++; }
    } else {
      light += k.xyz * profile;
    }
  }

  var tau = 0.0;
  var col = vec3f(0.0);
  var sPrev = 0.0;
  for (var j = 0; j < GAL_STEPS; j++) {
    let s = GAL_S0 * exp(GAL_LOG_SPAN * (f32(j) + 0.5) / f32(GAL_STEPS));
    let sNext = GAL_S0 * exp(GAL_LOG_SPAN * f32(j + 1) / f32(GAL_STEPS));
    let ds = sNext - sPrev;
    let p = vec3f(s * g.x - R_SUN, s * g.y, s * g.z + Z_SUN);
    let R = max(length(p.xy), 0.05);
    let az = abs(p.z);
    let arm = sqr(sqr(0.5 + 0.5 * cos(4.0 * (atan2(p.y, -p.x) + log(R / R_SUN) / ARM_TAN) - ARM_PHASE)));
    let inner = 1.0 - exp(-sqr(R / 3.0));
    let resolved = smoothstep(0.35, 1.5, s);
    let thin = resolved * exp(-(R - R_SUN) / 2.6 - az / 0.30) * inner;
    let thick = resolved * 0.03 * exp(-(R - R_SUN) / 2.0 - az / 0.9);
    let ba = -p.x * BAR_COS + p.y * BAR_SIN;
    let bc = p.x * BAR_SIN + p.y * BAR_COS;
    let rs2 = sqrt(sqr(sqr(ba / 1.58) + sqr(bc / 0.62)) + sqr(sqr(p.z / 0.43)));
    let bulge = 30.0 * exp(-0.5 * rs2);
    let clump = mix(1.0, clouds, smoothstep(0.3, 2.0, s));
    let young = 0.25 * thin * (0.2 + 1.2 * arm) * exp(az * (1.0 / 0.30 - 1.0 / 0.10));
    let dust = exp(-(R - R_SUN) / 3.2 - az / 0.134) * (0.5 + 1.2 * arm) * (1.0 - exp(-sqr(R / 2.5)));
    var dtau = DUST_KAPPA * dust * mix(nearPatch, farPatch, smoothstep(0.15, 0.8, s)) * ds;
    for (var m = 0; m < nDark; m++) {
      if (darkKpc[m] >= sPrev && darkKpc[m] < sNext) { dtau += darkTau[m]; }
    }
    let hii = 0.6 * arm * arm * exp(-(R - R_SUN) / 3.5 - az / 0.06) * hiiPatch * inner * smoothstep(0.4, 1.5, s);
    let emit = (thin + thick) * clump * cDisk + young * clump * cYoung + bulge * cOld + hii * cHii;
    col += emit * exp(-(tau + 0.5 * dtau) * kext) * ds;
    tau += dtau;
    sPrev = sNext;
  }
  return col * LOS_RADIANCE + light;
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
// Standard deviation of the core in screen pixels (full width at half maximum 1 px).
const STAR_SIGMA = 0.42;
// Light of a star of flux 1 summed over all its pixels, in pixel units.
const STAR_ENERGY = 1.4;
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
