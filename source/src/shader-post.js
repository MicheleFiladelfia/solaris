// ============================================================================
// shader-post.js — HDR post chain: compute bloom pyramid, temporal resolve,
// mip generation (also used for the land mask), and the final composite.
// ============================================================================

// ---------------------------------------------------------------------------
// copy blit (debug views): a 13-tap downsample
// ---------------------------------------------------------------------------
const W_BLIT = W_QUAD + /*wgsl*/`
@group(0) @binding(0) var tSrc: texture_2d<f32>;
@group(0) @binding(1) var sSrc: sampler;
@fragment fn fsDown(in: O) -> @location(0) vec4f {
  let t = 1.0 / vec2f(textureDimensions(tSrc));
  let uv = in.uv;
  let a = textureSampleLevel(tSrc, sSrc, uv + t * vec2f(-2.0, 2.0), 0.0);
  let b = textureSampleLevel(tSrc, sSrc, uv + t * vec2f(0.0, 2.0), 0.0);
  let c = textureSampleLevel(tSrc, sSrc, uv + t * vec2f(2.0, 2.0), 0.0);
  let d = textureSampleLevel(tSrc, sSrc, uv + t * vec2f(-2.0, 0.0), 0.0);
  let e = textureSampleLevel(tSrc, sSrc, uv, 0.0);
  let f = textureSampleLevel(tSrc, sSrc, uv + t * vec2f(2.0, 0.0), 0.0);
  let g = textureSampleLevel(tSrc, sSrc, uv + t * vec2f(-2.0, -2.0), 0.0);
  let h = textureSampleLevel(tSrc, sSrc, uv + t * vec2f(0.0, -2.0), 0.0);
  let i2 = textureSampleLevel(tSrc, sSrc, uv + t * vec2f(2.0, -2.0), 0.0);
  let j = textureSampleLevel(tSrc, sSrc, uv + t * vec2f(-1.0, 1.0), 0.0);
  let k = textureSampleLevel(tSrc, sSrc, uv + t * vec2f(1.0, 1.0), 0.0);
  let l = textureSampleLevel(tSrc, sSrc, uv + t * vec2f(-1.0, -1.0), 0.0);
  let m = textureSampleLevel(tSrc, sSrc, uv + t * vec2f(1.0, -1.0), 0.0);
  return (j + k + l + m) * 0.125 * 0.8889 + (a + c + g + i2) * 0.03125 * 0.8889 + (b + d + f + h) * 0.0625 * 0.8889 + e * 0.2222;
}
`;

// the last picture of a tour shot, fading out over the next one (dissolve.js)
const W_DISSOLVE = W_QUAD + /*wgsl*/`
@group(0) @binding(0) var<uniform> D: vec4f; // drift x, drift y, scale, opacity
@group(0) @binding(1) var sSrc: sampler;
@group(0) @binding(2) var tSrc: texture_2d<f32>;
@fragment fn fs(in: O) -> @location(0) vec4f {
  let uv = (in.uv - 0.5 - D.xy) / D.z + 0.5;
  // where the drift uncovers the frame's edge, let the new shot through
  let soft = abs(D.xy) + abs(D.z - 1.0) + 1e-4;
  let inside = smoothstep(vec2f(0.0), soft, min(uv, 1.0 - uv));
  let a = D.w * inside.x * inside.y;
  return vec4f(textureSampleLevel(tSrc, sSrc, uv, 0.0).rgb * a, a);
}
`;

// cubemap mip generation (box filter per face)
const W_MIP = W_QUAD + /*wgsl*/`
@group(0) @binding(0) var tSrc: texture_2d<f32>;
@group(0) @binding(1) var sSrc: sampler;
@fragment fn fs(in: O) -> @location(0) vec4f {
  let d = vec2f(textureDimensions(tSrc));
  let t = 0.5 / d;
  let c = textureSampleLevel(tSrc, sSrc, in.uv + vec2f(-t.x, -t.y), 0.0).rgb;
  let b = textureSampleLevel(tSrc, sSrc, in.uv + vec2f(t.x, -t.y), 0.0).rgb;
  let a = textureSampleLevel(tSrc, sSrc, in.uv + vec2f(-t.x, t.y), 0.0).rgb;
  let e = textureSampleLevel(tSrc, sSrc, in.uv + vec2f(t.x, t.y), 0.0).rgb;
  return vec4f((c + b + a + e) * 0.25, 1.0);
}
`;

// ---------------------------------------------------------------------------
// optional temporal supersampling (static-camera TAA)
// ---------------------------------------------------------------------------
const W_TAA = W_LIB + W_QUAD + /*wgsl*/`
@group(0) @binding(0) var<uniform> U: Uni;
@group(0) @binding(1) var sSrc: sampler;
@group(0) @binding(2) var tScene: texture_2d<f32>;
@group(0) @binding(3) var tHistory: texture_2d<f32>;
@group(0) @binding(4) var tDepth: texture_depth_multisampled_2d;
@group(0) @binding(5) var tVelocity: texture_2d<f32>;
// Local copy of the shared ray constructor: W_TAA deliberately does not pull
// in W_BIND, whose scene buffers are not bound to this fullscreen pass.
fn taaRay(uv: vec2f) -> vec3f {
  let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0) + U.taa.xy;
  return normalize(U.fwd.xyz + U.rgt.xyz * (ndc.x * U.rgt.w) + U.upv.xyz * (ndc.y * U.fwd.w));
}
@fragment fn fs(in: O) -> @location(0) vec4f {
  let texel = vec2f(U.scr.z, U.scr.w);
  let current = textureSampleLevel(tScene, sSrc, in.uv, 0.0).rgb;
  // Neighborhood clamp: animated surfaces and subpixel sparkle must not leave
  // long-lived trails when the history is retained.
  let n0 = textureSampleLevel(tScene, sSrc, in.uv + vec2f(texel.x, 0.0), 0.0).rgb;
  let n1 = textureSampleLevel(tScene, sSrc, in.uv - vec2f(texel.x, 0.0), 0.0).rgb;
  let n2 = textureSampleLevel(tScene, sSrc, in.uv + vec2f(0.0, texel.y), 0.0).rgb;
  let n3 = textureSampleLevel(tScene, sSrc, in.uv - vec2f(0.0, texel.y), 0.0).rgb;
  let lo = min(min(min(current, n0), min(n1, n2)), n3) * 0.92;
  let hi = max(max(max(current, n0), max(n1, n2)), n3) * 1.08;
  // Depth-aware reprojection: reconstruct the world point, then project it
  // through the previous camera. This handles both rotation and translation;
  // the sky has no meaningful depth, so it falls back to direction-only.
  var uvHistory = in.uv;
  var edgeWeight = 0.0;
  if (U.prevUp.w > 0.5) {
    let velocity = textureSampleLevel(tVelocity, sSrc, in.uv, 0.0);
    if (velocity.b > 0.5) {
      // Moving body: use its own screen-space motion vector.
      uvHistory = in.uv - velocity.rg;
      edgeWeight = 1.0;
    } else {
      let rd = taaRay(in.uv);
      var zf = dot(rd, U.prevFwd.xyz);
      var sx = 0.0;
      var sy = 0.0;
      let ip = vec2i(in.p.xy);
      let d0 = textureLoad(tDepth, ip, 0);
      let dx1 = textureLoad(tDepth, ip + vec2i(1, 0), 0);
      let dx0 = textureLoad(tDepth, ip - vec2i(1, 0), 0);
      let dy1 = textureLoad(tDepth, ip + vec2i(0, 1), 0);
      let dy0 = textureLoad(tDepth, ip - vec2i(0, 1), 0);
      let depthEdge = max(max(abs(d0 - dx1), abs(d0 - dx0)), max(abs(d0 - dy1), abs(d0 - dy0)));
      edgeWeight = 1.0 - smoothstep(0.00004, 0.0006, depthEdge);
      if (d0 > 0.00001 && d0 < 0.9999) {
        let denom = max(d0 * dot(rd, U.fwd.xyz), 1e-6);
        let world = U.origin.xyz + rd * (U.upv.w / denom);
        let rel = world - U.prevCam.xyz;
        zf = dot(rel, U.prevFwd.xyz);
        if (zf > 1e-4) {
          sx = dot(rel, U.prevRgt.xyz) / (zf * max(U.prevRgt.w, 1e-4));
          sy = dot(rel, U.prevUp.xyz) / (zf * max(U.prevFwd.w, 1e-4));
        }
      } else if (zf > 1e-5) {
        sx = dot(rd, U.prevRgt.xyz) / (zf * max(U.prevRgt.w, 1e-4));
        sy = dot(rd, U.prevUp.xyz) / (zf * max(U.prevFwd.w, 1e-4));
      }
      uvHistory = vec2f(sx * 0.5 + 0.5, 0.5 - sy * 0.5);
    }
  }
  let inside = all(uvHistory >= vec2f(0.0)) && all(uvHistory <= vec2f(1.0));
  let history = clamp(textureSampleLevel(tHistory, sSrc, clamp(uvHistory, vec2f(0.0), vec2f(1.0)), 0.0).rgb, lo, hi);
  let w = select(0.0, clamp(U.taa.z, 0.0, 0.9) * edgeWeight, inside);
  return vec4f(mix(current, history, w), 1.0);
}
`;

// ---------------------------------------------------------------------------
// composite
// ---------------------------------------------------------------------------
const W_POST = W_LIB + W_QUAD + /*wgsl*/`
@group(0) @binding(0) var<uniform> U: Uni;
@group(0) @binding(1) var sSrc: sampler;
@group(0) @binding(2) var tSrc: texture_2d<f32>;
@group(0) @binding(3) var tBloom: texture_2d<f32>;
@group(0) @binding(4) var tVelocity: texture_2d<f32>;
@group(0) @binding(5) var tDepthResolve: texture_2d<f32>;
@group(0) @binding(6) var tSSAO: texture_2d<f32>;
@group(0) @binding(7) var tBloom2: texture_2d<f32>;
fn aces(x: vec3f) -> vec3f {
  let a = 2.51; let b = 0.03; let c = 2.43; let d = 0.59; let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3f(0.0), vec3f(1.0));
}
// AgX (minimal iolite/Troy Sobotka approximation). The inset/outset matrices
// are the linear-sRGB primaries; the contrast curve is the fitted polynomial.
fn agxContrast(x: vec3f) -> vec3f {
  let x2 = x * x;
  let x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}
fn agx(x: vec3f) -> vec3f {
  let inset = mat3x3f(
    vec3f(0.856627153315983, 0.137318972929847, 0.11189821299995),
    vec3f(0.0951212405381588, 0.761241990602591, 0.0767994186031903),
    vec3f(0.0482516061458583, 0.101439036467562, 0.811302368396859)
  );
  let outset = mat3x3f(
    vec3f(1.1271005818144368, -0.1413297634984383, -0.14132976349843826),
    vec3f(-0.11060664309660323, 1.157823702216272, -0.11060664309660294),
    vec3f(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405)
  );
  var v = inset * max(x, vec3f(0.0));
  v = max(v, vec3f(1e-10));
  v = log2(v);
  v = clamp((v + vec3f(12.47393)) / 16.5, vec3f(0.0), vec3f(1.0));
  v = agxContrast(v);
  v = outset * v;
  return pow(max(v, vec3f(0.0)), vec3f(2.2));
}
// Khronos PBR Neutral: hue-preserving highlight compression for PBR assets.
fn pbrNeutral(x: vec3f) -> vec3f {
  let startCompression = 0.76;
  let desaturation = 0.15;
  let minc = min(x.r, min(x.g, x.b));
  let offset = select(0.04, minc - 6.25 * minc * minc, minc < 0.08);
  var c = x - vec3f(offset);
  let peak = max(c.r, max(c.g, c.b));
  if (peak < startCompression) { return c; }
  let d = 1.0 - startCompression;
  let newPeak = 1.0 - d * d / (peak + d - startCompression);
  c *= newPeak / max(peak, 1e-6);
  let g = 1.0 - 1.0 / (desaturation * (peak - newPeak) + 1.0);
  return mix(c, vec3f(newPeak), g);
}
fn tonemap(x: vec3f) -> vec3f {
  let id = u32(max(U.tone.x, 0.0) + 0.5);
  if (id == 1u) { return agx(x); }
  if (id == 2u) { return pbrNeutral(x); }
  return aces(x);
}
fn hash(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(12.9898, 78.233))) * 43758.5453); }
// PCG hash (Jarzynski & Olano 2020, "Hash functions for GPU rendering", JCGT 9(3))
fn ditherHash(v: u32) -> u32 {
  let s = v * 747796405u + 2891336453u;
  let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
fn luma(c: vec3f) -> f32 { return dot(c, vec3f(0.299, 0.587, 0.114)); }
fn fxaaLuma(c: vec3f) -> f32 {
  // the scene is HDR: compress first, so the edge test sees displayed contrast
  let l = dot(c, vec3f(0.299, 0.587, 0.114)) * U.misc2.z;
  return l / (1.0 + l);
}
fn fxaa(uv: vec2f) -> vec3f {
  // FXAA 3.11 "console": blur only across edges whose contrast is visible,
  // and reject the wide blur when it would leave the local luma range.
  let t = U.scr.zw;
  let m = textureSampleLevel(tSrc, sSrc, uv, 0.0).rgb;
  let lnw = fxaaLuma(textureSampleLevel(tSrc, sSrc, uv + vec2f(-0.5, -0.5) * t, 0.0).rgb);
  let lne = fxaaLuma(textureSampleLevel(tSrc, sSrc, uv + vec2f(0.5, -0.5) * t, 0.0).rgb);
  let lsw = fxaaLuma(textureSampleLevel(tSrc, sSrc, uv + vec2f(-0.5, 0.5) * t, 0.0).rgb);
  let lse = fxaaLuma(textureSampleLevel(tSrc, sSrc, uv + vec2f(0.5, 0.5) * t, 0.0).rgb);
  let lm = fxaaLuma(m);
  let lmin = min(lm, min(min(lnw, lne), min(lsw, lse)));
  let lmax = max(lm, max(max(lnw, lne), max(lsw, lse)));
  if (lmax - lmin < max(0.045, lmax * 0.16)) { return m; }
  var dir = vec2f(-((lnw + lne) - (lsw + lse)), (lnw + lsw) - (lne + lse));
  let reduce = max((lnw + lne + lsw + lse) * 0.03125, 0.0078125);
  let invMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + reduce);
  dir = clamp(dir * invMin, vec2f(-8.0), vec2f(8.0)) * t;
  let a = 0.5 * (textureSampleLevel(tSrc, sSrc, uv - dir * (1.0 / 6.0), 0.0).rgb
    + textureSampleLevel(tSrc, sSrc, uv + dir * (1.0 / 6.0), 0.0).rgb);
  let b = a * 0.5 + 0.25 * (textureSampleLevel(tSrc, sSrc, uv - dir * 0.5, 0.0).rgb
    + textureSampleLevel(tSrc, sSrc, uv + dir * 0.5, 0.0).rgb);
  let lb = fxaaLuma(b);
  return select(b, a, lb < lmin || lb > lmax);
}
@fragment fn fs(in: O) -> @location(0) vec4f {
  let uv = in.uv;
  var sceneCol = textureSampleLevel(tSrc, sSrc, uv, 0.0).rgb;
  if (U.misc2.w > 0.5) { sceneCol = fxaa(uv); }
  if (U.tone.w > 0.5) {
    let ao = textureLoad(tSSAO, vec2i(clamp(uv, vec2f(0.0), vec2f(0.9999)) * vec2f(textureDimensions(tSSAO, 0))), 0).r;
    sceneCol *= mix(1.0, ao, 0.60);
  }
  // C4 chromatic aberration: a sub-pixel radial channel split, photo only.
  if ((i32(U.origin.w + 0.5) & 8) != 0) {
    let ca = (uv - vec2f(0.5)) * 0.0022;
    let baseCol = textureSampleLevel(tSrc, sSrc, uv, 0.0);
    sceneCol.r += textureSampleLevel(tSrc, sSrc, uv + ca, 0.0).r - baseCol.r;
    sceneCol.b += textureSampleLevel(tSrc, sSrc, uv - ca, 0.0).b - baseCol.b;
  }
  // Photo-mode motion blur: the velocity pass is evaluated even when TAA is
  // off, so the shutter can integrate the same per-pixel body/belt motion.
  if ((i32(U.origin.w + 0.5) & 8) != 0) {
    let vel = textureSampleLevel(tVelocity, sSrc, uv, 0.0);
    if (vel.b > 0.5 && length(vel.rg) > 1e-6) {
      var blur = sceneCol;
      for (var i = 1; i <= 4; i++) {
        blur += textureSampleLevel(tSrc, sSrc, clamp(uv - vel.rg * (f32(i) / 4.0), vec2f(0.0), vec2f(1.0)), 0.0).rgb;
      }
      sceneCol = blur / 5.0;
    }
  }
  // Photo-mode depth of field: circle of confusion from the resolved depth,
  // focused on the currently selected world.
  if (U.fx.z > 0.5) {
    let depth = textureLoad(tDepthResolve, vec2i(in.p.xy), 0).r;
    if (depth > 0.00001 && depth < 0.9999) {
      let z = U.upv.w / max(depth, 1e-5);
      let coc = clamp(abs(z - U.fx.x) / max(U.fx.x, 1e-3) * U.fx.y * U.scr.y, 0.0, 8.0);
      if (coc > 0.35) {
        let r = vec2f(coc * U.scr.z, coc * U.scr.w);
        var dof = sceneCol * 2.0;
        dof += textureSampleLevel(tSrc, sSrc, clamp(uv + vec2f(r.x, 0.0), vec2f(0.0), vec2f(1.0)), 0.0).rgb;
        dof += textureSampleLevel(tSrc, sSrc, clamp(uv - vec2f(r.x, 0.0), vec2f(0.0), vec2f(1.0)), 0.0).rgb;
        dof += textureSampleLevel(tSrc, sSrc, clamp(uv + vec2f(0.0, r.y), vec2f(0.0), vec2f(1.0)), 0.0).rgb;
        dof += textureSampleLevel(tSrc, sSrc, clamp(uv - vec2f(0.0, r.y), vec2f(0.0), vec2f(1.0)), 0.0).rgb;
        sceneCol = dof / 6.0;
      }
    }
  }
  var col = sceneCol;
  // One bilinear tap of the core level paints boxy halos around small bright
  // sources; a 3x3 tent rounds them off. The veil's sum is already smooth
  // (13-tap downsamples, tent upsamples): one tap is enough.
  var bl = vec3f(0.0);
  let t1 = 1.0 / vec2f(textureDimensions(tBloom, 0));
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let o = vec2f(f32(x), f32(y));
      let w = f32((2 - abs(x)) * (2 - abs(y))) / 16.0;
      bl += textureSampleLevel(tBloom, sSrc, uv + o * t1, 0.0).rgb * w;
    }
  }
  let bl2 = textureSampleLevel(tBloom2, sSrc, uv, 0.0).rgb;
  // The veil takes 3 % of the light and spreads it over the five octaves of
  // the wide sum, which hold equal energy: the 1/r^2 tail. The core adds the
  // tight halo of the HDR emitters.
  col = mix(col, bl2 * 0.2, 0.03) + bl * 0.05;
  let sunUV = U.misc3.xy;
  // misc3.z holds the CPU sphere occlusion; the GPU depth test of the disc
  // (U.sunv.w) also catches boulders and irregular shapes.
  let sv = U.misc3.z * select(1.0, clamp(U.sunv.w / U.sunx.y, 0.0, 1.0), U.sunx.y > 1e-4);
  if (sv > 0.001) {
    let d = uv - sunUV;
    let da = length(d * vec2f(U.scr.x * U.scr.w, 1.0));
    col += vec3f(1.0, 0.86, 0.68) * exp(-da * 4.4) * (0.013 * sv / max(U.misc2.z, 0.10));
    let g = clamp(sunUV - d * 1.9, vec2f(0.0), vec2f(1.0));
    let edge = smoothstep(0.0, 0.12, min(min(g.x, 1.0 - g.x), min(g.y, 1.0 - g.y)));
    col += textureSampleLevel(tBloom, sSrc, g, 0.0).rgb * (0.012 * sv * edge);
    // C4 starburst: a faint six-spike diffraction pattern around the Sun,
    // energy-scaled by the bloom
    // already integrated above so they never wash out the disc.
    let expComp = max(U.misc2.z, 0.10);
    let ang = atan2(d.y, d.x * U.scr.x * U.scr.w);
    let spikes = pow(abs(cos(ang * 3.0)), 34.0) + 0.35 * pow(abs(cos(ang * 3.0 + 0.52)), 60.0);
    col += vec3f(1.0, 0.92, 0.78) * spikes * exp(-da * 22.0) * (0.016 * sv / expComp);
    // Ciliary corona, as in the eye: fine radial streaks scattered by the
    // lens fibres, a slightly different set at every angle.
    let aStep = ang * 57.2958 * 1.6;
    let s0 = hash(vec2f(floor(aStep), 3.7));
    let s1 = hash(vec2f(floor(aStep) + 1.0, 3.7));
    let streak = pow(mix(s0, s1, smoothstep(0.0, 1.0, fract(aStep))), 7.0);
    col += vec3f(1.0, 0.94, 0.84) * streak * exp(-da * 7.0) * smoothstep(0.004, 0.03, da) * (0.010 * sv / expComp);
    // Lenticular halo: a faint ring, blue inside and red outside.
    let ringR = 0.24;
    let ringT = (da - ringR) / 0.018;
    let ringCol = mix(vec3f(0.35, 0.55, 1.0), vec3f(1.0, 0.55, 0.30), clamp(ringT * 0.5 + 0.5, 0.0, 1.0));
    col += ringCol * exp(-ringT * ringT) * (0.0040 * sv / expComp);
    // Lens ghosts: internal reflections image the Sun along the line
    // through the optical centre, each a soft hexagonal aperture tinted by
    // the coatings; the farther ones are larger and fainter.
    var ghostAt = array<f32, 5>(0.45, 0.82, 1.18, 1.46, 2.05);
    var ghostR = array<f32, 5>(0.018, 0.045, 0.030, 0.085, 0.060);
    var ghostCol = array<vec3f, 5>(vec3f(0.55, 0.85, 1.0), vec3f(1.0, 0.70, 0.35), vec3f(0.45, 1.0, 0.60),
      vec3f(0.65, 0.55, 1.0), vec3f(1.0, 0.85, 0.55));
    let aspect = vec2f(U.scr.x * U.scr.w, 1.0);
    let toCentre = vec2f(0.5) - sunUV;
    for (var k = 0; k < 5; k++) {
      let gp = (uv - (sunUV + toCentre * 2.0 * ghostAt[k])) * aspect;
      // hexagon distance, rotated a little like a six-blade iris
      let q = abs(vec2f(gp.x * 0.966 - gp.y * 0.259, gp.x * 0.259 + gp.y * 0.966));
      let hexD = max(q.x * 0.866 + q.y * 0.5, q.y);
      let disc = smoothstep(ghostR[k], ghostR[k] * 0.72, hexD);
      let rim = exp(-sqr((hexD - ghostR[k] * 0.9) / (ghostR[k] * 0.10))) * 0.6;
      col += ghostCol[k] * (disc * 0.5 + rim) * (0.0024 * sv / expComp) * (0.055 / ghostR[k]) * 2.6;
    }
  }
  col *= U.misc2.z;
  col = tonemap(col);
  let luma = dot(col, vec3f(0.2126, 0.7152, 0.0722));
  col = mix(vec3f(luma), col, 1.08);
  col = pow(max(col, vec3f(0.0)), vec3f(1.0 / 2.2));
  // Photo filters are applied after the display transform, where a real
  // photographic filter would sit. They are opt-in in photo mode.
  let filterId = i32(U.fx.w + 0.5);
  if (filterId == 1) {
    let y = dot(col, vec3f(0.299, 0.587, 0.114));
    col = mix(col, vec3f(y) * vec3f(1.03, 1.0, 0.97), 0.92);
  } else if (filterId == 2) {
    col *= vec3f(1.10, 1.00, 0.84);
  } else if (filterId == 3) {
    col *= vec3f(0.86, 0.98, 1.12);
  }
  let v = length((uv - 0.5) * vec2f(1.06, 1.0)) * 1.32;
  col *= 1.0 - 0.34 * pow(v, 2.3);
  // Triangular dither of one 8-bit step before quantisation: unlike uniform
  // noise its error does not vary with the signal, so the dark gradients of
  // the corona, the zodiacal light and an atmosphere's falloff carry no bands
  // (Lipshitz, Wannamaker & Vanderkooy 1992, J. Audio Eng. Soc. 40, 355).
  let seed = vec2u(in.p.xy) + vec2u(u32(fract(U.cam.w * 0.0137) * 65536.0)) * vec2u(1u, 3u);
  let r0 = ditherHash(seed.x * 1973u + seed.y * 9277u);
  let r1 = ditherHash(r0);
  let u0 = vec3f(vec3u(r0, r0 >> 10u, r0 >> 20u) & vec3u(1023u)) / 1023.0;
  let u1 = vec3f(vec3u(r1, r1 >> 10u, r1 >> 20u) & vec3u(1023u)) / 1023.0;
  col += (u0 + u1 - 1.0) / 255.0;
  return vec4f(col, 1.0);
}
`;

// ---------------------------------------------------------------------------
// Compute depth resolve for photo-mode depth of field. MSAA depth cannot be
// sampled by the single-sample composite, so resolve it to r32float first.
// ---------------------------------------------------------------------------
const W_DEPTH_RESOLVE = /*wgsl*/`
@group(0) @binding(0) var tDepth: texture_depth_multisampled_2d;
@group(0) @binding(1) var tOut: texture_storage_2d<r32float, write>;
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let dims = textureDimensions(tOut);
  if (id.x >= dims.x || id.y >= dims.y) { return; }
  // Larger depth = nearer. The minimum across samples is the farthest
  // surface, which makes the Hi-Z occlusion test conservative.
  var depth = 1.0;
  for (var i = 0u; i < ${AA}u; i++) {
    depth = min(depth, textureLoad(tDepth, vec2i(id.xy), i));
  }
  textureStore(tOut, vec2i(id.xy), vec4f(depth, 0.0, 0.0, 0.0));
}
`;

// ---------------------------------------------------------------------------
// Compute luminance histogram of the resolved HDR scene. Bins are log2
// luminance from 2^-12 to 2^8; a 4-pixel stride keeps the dispatch and the
// atomic traffic small while still sampling ~500k texels at 4K.
// ---------------------------------------------------------------------------
const W_HISTOGRAM = /*wgsl*/`
@group(0) @binding(0) var tScene: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> HIST: array<atomic<u32>>;
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let dims = textureDimensions(tScene);
  let coord = vec2i(id.xy * 4u);
  if (coord.x >= i32(dims.x) || coord.y >= i32(dims.y)) { return; }
  let c = textureLoad(tScene, coord, 0).rgb;
  let lum = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  let t = clamp((log2(max(lum, 1e-5)) + 12.0) / 20.0, 0.0, 0.9999);
  let bin = u32(t * 255.0);
  atomicAdd(&HIST[bin], 1u);
}
`;


// ---------------------------------------------------------------------------
// Hi-Z depth pyramid: each level stores the minimum (farthest) depth of a 2x2
// footprint. Level 0 is half resolution; belt and ring cull passes sample it
// with the previous frame's camera to reject instances behind opaque bodies.
// ---------------------------------------------------------------------------
const W_HIZ_BUILD = /*wgsl*/`
@group(0) @binding(0) var tSrc: texture_2d<f32>;
@group(0) @binding(1) var tDst: texture_storage_2d<r32float, write>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let dims = textureDimensions(tDst);
  if (id.x >= dims.x || id.y >= dims.y) { return; }
  let srcDims = vec2i(textureDimensions(tSrc));
  let s = vec2i(id.xy * 2u);
  let s1 = min(s + vec2i(1, 1), srcDims - vec2i(1, 1));
  let a = textureLoad(tSrc, min(s, srcDims - vec2i(1, 1)), 0).r;
  let b = textureLoad(tSrc, vec2i(min(s.x + 1, srcDims.x - 1), s.y), 0).r;
  let c = textureLoad(tSrc, vec2i(s.x, min(s.y + 1, srcDims.y - 1)), 0).r;
  let d = textureLoad(tSrc, s1, 0).r;
  textureStore(tDst, vec2i(id.xy), vec4f(min(min(a, b), min(c, d)), 0.0, 0.0, 0.0));
}
`;


// Sun disc visibility: 52 taps on the disc in the resolved depth buffer. A tap
// is hidden when something solid lies in front of the Sun's near face, except
// the thick ring sheet of Saturn, whose transmission the CPU already counts
// (U.sunx.z). The result is copied into U.sunv.w at the start of the next
// frame and scales the far glare and the lens flare: a boulder or an irregular
// moon crossing the disc now dims it, which the CPU sphere test cannot see.
const W_SUNVIS = W_LIB + /*wgsl*/`
@group(0) @binding(0) var tDepth: texture_2d<f32>;
@group(0) @binding(1) var<uniform> U: Uni;
@group(0) @binding(2) var<storage, read_write> SV: array<f32>;
var<workgroup> seen: atomic<u32>;
var<workgroup> total: atomic<u32>;
@compute @workgroup_size(8, 8)
fn main(@builtin(local_invocation_id) lid: vec3u, @builtin(local_invocation_index) li: u32) {
  if (li == 0u) { atomicStore(&seen, 0u); atomicStore(&total, 0u); }
  workgroupBarrier();
  let s = U.sun.xyz;
  let z = dot(s, U.fwd.xyz);
  let g = (vec2f(lid.xy) + 0.5) / 4.0 - 1.0;
  if (z > 0.0 && dot(g, g) <= 1.0) {
    atomicAdd(&total, 1u);
    let dims = vec2f(textureDimensions(tDepth));
    let ndc = vec2f(dot(s, U.rgt.xyz) / U.rgt.w, dot(s, U.upv.xyz) / U.fwd.w) / z;
    let rPx = max(tan(U.sun.w) / U.fwd.w * dims.y * 0.5, 0.5) * 0.9;
    let px = vec2f((ndc.x * 0.5 + 0.5) * dims.x, (0.5 - ndc.y * 0.5) * dims.y) + g * rPx;
    var vis = true;
    if (all(px >= vec2f(0.0)) && all(px < dims)) {
      let d = textureLoad(tDepth, vec2i(px), 0).r;
      // depth of the Sun's near face (larger = nearer), with a margin
      let sunD = U.upv.w / max(z - U.sunc.w, 1e-6) * 1.01;
      if (d > sunD) {
        let n = vec2f(px.x / dims.x * 2.0 - 1.0, 1.0 - px.y / dims.y * 2.0);
        let rd = normalize(U.fwd.xyz + U.rgt.xyz * n.x * U.rgt.w + U.upv.xyz * n.y * U.fwd.w);
        let ringD = U.upv.w * dot(rd, U.sunv.xyz) / max(dot(rd, U.fwd.xyz), 1e-6);
        vis = ringD > 0.0 && abs(d - ringD) < ringD * 0.01;
      }
    }
    if (vis) { atomicAdd(&seen, 1u); }
  }
  workgroupBarrier();
  if (li == 0u) {
    let t = atomicLoad(&total);
    SV[0] = select(1.0, f32(atomicLoad(&seen)) / f32(max(t, 1u)), t > 0u);
  }
}
`;

// Single-sample depth resolve for the default FXAA path (no MSAA depth).
const W_DEPTH_RESOLVE_1X = /*wgsl*/`
@group(0) @binding(0) var tDepth: texture_depth_2d;
@group(0) @binding(1) var tOut: texture_storage_2d<r32float, write>;
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let dims = textureDimensions(tOut);
  if (id.x >= dims.x || id.y >= dims.y) { return; }
  textureStore(tOut, vec2i(id.xy), vec4f(textureLoad(tDepth, vec2i(id.xy), 0), 0.0, 0.0, 0.0));
}
`;

// Screen-space ambient occlusion from the resolved depth buffer. Normals are
// reconstructed from neighbouring positions; 8 hemisphere taps reject samples
// behind the surface. This is deliberately opt-in (?ssao=1): it costs a
// half-resolution compute pass and is only meaningful on close-up bodies.
const W_SSAO = W_LIB + /*wgsl*/`
@group(0) @binding(0) var tDepth: texture_2d<f32>;
@group(0) @binding(1) var tOut: texture_storage_2d<r32float, write>;
@group(0) @binding(2) var<uniform> U: Uni;
fn posAt(uv: vec2f) -> vec3f {
  let dims = vec2f(textureDimensions(tDepth));
  let p = vec2i(clamp(uv, vec2f(0.0), vec2f(0.9999)) * dims);
  let d = textureLoad(tDepth, p, 0).r;
  let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let rd = normalize(U.fwd.xyz + U.rgt.xyz * ndc.x * U.rgt.w + U.upv.xyz * ndc.y * U.fwd.w);
  return rd * (U.upv.w / max(d, 1e-5));
}
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let dims = textureDimensions(tOut);
  if (id.x >= dims.x || id.y >= dims.y) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(dims);
  let depthDims = vec2f(textureDimensions(tDepth));
  let depth = textureLoad(tDepth, vec2i(uv * depthDims), 0).r;
  if (depth < 1e-5 || depth > 0.9999) {
    textureStore(tOut, vec2i(id.xy), vec4f(1.0));
    return;
  }
  let p = posAt(uv);
  let texel = 1.0 / depthDims;
  let px = posAt(uv + vec2f(texel.x, 0.0));
  let py = posAt(uv + vec2f(0.0, texel.y));
  var n = normalize(cross(px - p, py - p));
  let toCam = normalize(-p);
  if (dot(n, toCam) < 0.0) { n = -n; }
  let z = length(p);
  var occ = 0.0;
  for (var i = 0; i < 8; i++) {
    let angle = f32(i) * 0.785398 + hash13(vec3f(uv * 931.0, 3.7)) * 1.3;
    let radius = (2.5 + f32(i % 3) * 3.2) * 0.0016;
    let su = uv + vec2f(cos(angle), sin(angle)) * radius;
    if (su.x <= 0.002 || su.x >= 0.998 || su.y <= 0.002 || su.y >= 0.998) { continue; }
    let sd = textureLoad(tDepth, vec2i(su * depthDims), 0).r;
    if (sd < 1e-5 || sd > 0.9999) { continue; }
    let sp = posAt(su);
    let diff = sp - p;
    if (dot(diff, n) > 0.012 * z && length(diff) < z * 0.55) { occ += 1.0; }
  }
  let ao = clamp(1.0 - occ / 8.0 * 0.80, 0.0, 1.0);
  textureStore(tOut, vec2i(id.xy), vec4f(ao));
}
`;

// ---------------------------------------------------------------------------
// Compute bloom, in two parts.
// The core: only the genuinely HDR emitters (Sun, glints, city lights) bloom
// into a tight halo; planet discs are bright but must not be veiled by it.
// The veil: every optic scatters a small share of all the light it passes
// into a wide halo, veiling glare, about 1-3 % for a good camera lens (the
// veiling glare index of ISO 9358). Its point-spread function falls off as
// about 1/r^2 (Spencer, Shirley, Zimmerman & Greenberg 1995, "Physically-based
// glare effects for digital images", SIGGRAPH), which a pyramid of levels,
// each half the size of the last, summed with equal energy reproduces. The
// filters are those of Jimenez 2014 ("Next generation post processing in Call
// of Duty: Advanced Warfare"): a 13-tap downsample and a 3x3 tent upsample,
// which leave no box-shaped halos around small sources.
// ---------------------------------------------------------------------------
const W_BLOOM_PREFILTER_C = W_LIB + /*wgsl*/`
@group(0) @binding(0) var tSrc: texture_2d<f32>;
@group(0) @binding(1) var tDst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(2) var<uniform> U: Uni;
@group(0) @binding(3) var sSrc: sampler;
@group(0) @binding(4) var tVeil: texture_storage_2d<rgba16float, write>;
fn safeRgb(c: vec3f) -> vec3f { return select(vec3f(0.0), clamp(c, vec3f(0.0), vec3f(65000.0)), all(c == c)); }
struct Split { veil: vec3f, core: vec3f }
fn split(c0: vec3f) -> Split {
  let c = safeRgb(c0);
  let lum = max(max(c.r, c.g), c.b) * U.misc2.z;
  // Soft ceiling on both: the Sun's own halo is drawn in the scene, and a
  // saturated point must not swamp the pyramid.
  let capped = c * min(1.0, 6.0 / max(lum, 1e-4));
  return Split(capped, capped * smoothstep(0.0, 1.10, lum - 2.20));
}
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let dims = textureDimensions(tDst);
  if (id.x >= dims.x || id.y >= dims.y) { return; }
  // Four bilinear taps, each the mean of a 2x2 block: a 4x4 box that
  // overlaps its neighbours', so a star that crosses a pixel boundary does
  // not flicker in and out of the bloom.
  let t = 1.0 / vec2f(textureDimensions(tSrc));
  let uv = (vec2f(id.xy) + 0.5) / vec2f(dims);
  let a = split(textureSampleLevel(tSrc, sSrc, uv + t * vec2f(-1.0, -1.0), 0.0).rgb);
  let b = split(textureSampleLevel(tSrc, sSrc, uv + t * vec2f(1.0, -1.0), 0.0).rgb);
  let c = split(textureSampleLevel(tSrc, sSrc, uv + t * vec2f(-1.0, 1.0), 0.0).rgb);
  let d = split(textureSampleLevel(tSrc, sSrc, uv + t * vec2f(1.0, 1.0), 0.0).rgb);
  textureStore(tDst, vec2i(id.xy), vec4f((a.core + b.core + c.core + d.core) * 0.25, 1.0));
  // The emitters also feed the veil, so their halo has the same wide tail.
  let veil = a.veil + b.veil + c.veil + d.veil + a.core + b.core + c.core + d.core;
  textureStore(tVeil, vec2i(id.xy), vec4f(veil * 0.25, 1.0));
}
`;
const W_BLOOM_DOWN_C = /*wgsl*/`
@group(0) @binding(0) var tSrc: texture_2d<f32>;
@group(0) @binding(1) var tDst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(2) var sSrc: sampler;
fn tap(uv: vec2f) -> vec3f { return textureSampleLevel(tSrc, sSrc, uv, 0.0).rgb; }
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let dims = textureDimensions(tDst);
  if (id.x >= dims.x || id.y >= dims.y) { return; }
  let t = 1.0 / vec2f(textureDimensions(tSrc));
  let uv = (vec2f(id.xy) + 0.5) / vec2f(dims);
  // 13 taps: an inner 2x2 box (half the weight) and four overlapping outer
  // boxes, a 6x6 footprint that keeps the energy and rounds the support.
  let inner = tap(uv + t * vec2f(-1.0, -1.0)) + tap(uv + t * vec2f(1.0, -1.0))
    + tap(uv + t * vec2f(-1.0, 1.0)) + tap(uv + t * vec2f(1.0, 1.0));
  let corners = tap(uv + t * vec2f(-2.0, -2.0)) + tap(uv + t * vec2f(2.0, -2.0))
    + tap(uv + t * vec2f(-2.0, 2.0)) + tap(uv + t * vec2f(2.0, 2.0));
  let sides = tap(uv + t * vec2f(0.0, -2.0)) + tap(uv + t * vec2f(-2.0, 0.0))
    + tap(uv + t * vec2f(2.0, 0.0)) + tap(uv + t * vec2f(0.0, 2.0));
  let c = inner * 0.125 + corners * 0.03125 + sides * 0.0625 + tap(uv) * 0.125;
  textureStore(tDst, vec2i(id.xy), vec4f(c, 1.0));
}
`;
// One step of an upsample chain: this level plus the tent-filtered sum of the
// wider ones. The veil adds its octaves with equal energy; the core adds its
// next level at the weight the old two-level bloom gave it.
const W_BLOOM_UP_C = /*wgsl*/`
@group(0) @binding(0) var tCoarse: texture_2d<f32>;
@group(0) @binding(1) var tLevel: texture_2d<f32>;
@group(0) @binding(2) var tDst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(3) var sSrc: sampler;
fn tap(uv: vec2f) -> vec3f { return textureSampleLevel(tCoarse, sSrc, uv, 0.0).rgb; }
fn up(id: vec2u, weight: f32) {
  let dims = textureDimensions(tDst);
  if (id.x >= dims.x || id.y >= dims.y) { return; }
  let t = 1.0 / vec2f(textureDimensions(tCoarse));
  let uv = (vec2f(id.xy) + 0.5) / vec2f(dims);
  var c = tap(uv) * 4.0;
  c += (tap(uv + vec2f(-t.x, 0.0)) + tap(uv + vec2f(t.x, 0.0)) + tap(uv + vec2f(0.0, -t.y)) + tap(uv + vec2f(0.0, t.y))) * 2.0;
  c += tap(uv - t) + tap(uv + t) + tap(uv + vec2f(t.x, -t.y)) + tap(uv + vec2f(-t.x, t.y));
  let own = textureLoad(tLevel, vec2i(id.xy), 0).rgb;
  textureStore(tDst, vec2i(id.xy), vec4f(own + c * (0.0625 * weight), 1.0));
}
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) { up(id.xy, 1.0); }
@compute @workgroup_size(8, 8)
fn mainCore(@builtin(global_invocation_id) id: vec3u) { up(id.xy, 0.64); }
`;
