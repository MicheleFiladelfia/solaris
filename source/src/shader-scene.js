// ============================================================================
// shader-scene.js — GPU-solved scene overlays:
//   W_ORBIT  heliocentric and local moon orbit polylines
//   W_BELT   main-belt / Trojan / Kuiper instances
//   W_MARK   screen-space markers for sub-pixel worlds and probes
// ============================================================================

// ---------------------------------------------------------------------------
// orbit lines
// ---------------------------------------------------------------------------
const W_ORBIT = W_LIB + /*wgsl*/`
@group(0) @binding(0) var<uniform> U: Uni;
@group(0) @binding(1) var<storage, read> P: array<vec4f>;
@group(0) @binding(2) var<uniform> C: vec4f;
struct O { @builtin(position) p: vec4f, @location(0) a: f32 };
struct FO { @location(0) col: vec4f };
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> O {
  var o: O;
  let stride = select(${ORBIT_N}u, ${MOON_N}u, C.a < 0.0);
  let wp = P[ii * stride + vi].xyz;
  let d = wp - U.origin.xyz;
  let zf = dot(d, U.fwd.xyz);
  let xc = dot(d, U.rgt.xyz) / U.rgt.w;
  let yc = dot(d, U.upv.xyz) / U.fwd.w;
  // exact homogeneous clip coordinates: hardware clips zf < near cleanly with zero streaking
  o.p = vec4f(xc, yc, U.upv.w, zf);
  o.a = select(smoothstep(8.0, 110.0, length(d)), smoothstep(0.2, 4.0, length(d)), C.a < 0.0);
  return o;
}
@fragment fn fs(in: O) -> FO {
  var o: FO;
  let al = abs(C.a) * in.a;
  // Orbit lines are navigation ink, not physical light: undo the scene's
  // auto-exposure so they do not turn into blazing white ropes around Neptune.
  let exposureComp = 1.0 / clamp(U.misc2.z, 0.08, 1000.0);
  o.col = vec4f(C.rgb * al * exposureComp, al);
  return o;
}
`;

// ---------------------------------------------------------------------------
// asteroid / Kuiper belts: Kepler solved per instance on the GPU, drawn as
// screen-space splats with a size floor, so millions of kilometres of debris
// read as a dust band instead of vanishing sub-pixel.
// ---------------------------------------------------------------------------
const W_BELT = W_LIB + /*wgsl*/`
@group(0) @binding(0) var<uniform> U: Uni;
struct A { p0: vec4f, p1: vec4f };
@group(0) @binding(1) var<storage, read> AST: array<A>;
@group(0) @binding(2) var<storage, read> VIS: array<u32>;
struct O {
  @builtin(position) p: vec4f,
  @location(0) c: vec2f,
  @location(1) seed: f32,
  @location(2) big: f32,
  @location(3) col: vec3f,
  @location(4) light: vec3f
};
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> O {
  var o: O;
  let a = AST[VIS[ii]];
  let e = a.p0.y;
  let n = 0.01720209895 / pow(a.p0.x, 1.5); // mean motion in rad/day
  var M = (a.p1.y + n * U.misc.x) % TAU;
  if (M > PI) { M -= TAU; } else if (M < -PI) { M += TAU; }
  var E = M;
  for (var i = 0; i < 4; i++) { E -= (E - e * sin(E) - M) / (1.0 - e * cos(E)); }
  let xv = a.p0.x * (cos(E) - e);
  let yv = a.p0.x * sqrt(max(1.0 - e * e, 0.0)) * sin(E);
  let rr = sqrt(xv * xv + yv * yv) + 1e-6;
  let u = atan2(yv, xv) + a.p1.x;
  let ci = cos(a.p0.z);
  let si = sin(a.p0.z);
  let cn = cos(a.p0.w);
  let sn = sin(a.p0.w);
  let x = rr * (cn * cos(u) - sn * sin(u) * ci);
  let y = rr * (sn * cos(u) + cn * sin(u) * ci);
  let z = rr * (sin(u) * si);
  let dsp = select(ORBIT_SCALE * pow(rr, ORBIT_EXPONENT), rr * AU_IN_EARTH_RADII, U.misc3.w > 0.5) / rr;
  let wp = vec3f(x, y, z) * dsp;
  let d = wp - U.origin.xyz;
  let zf = dot(d, U.fwd.xyz);
  let corner = vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - 1.0;
  if (zf <= 0.01) { o.p = vec4f(9.0); o.c = vec2f(0.0); o.seed = 0.0; o.big = 0.0; o.col = vec3f(0.0); o.light = vec3f(0.0); return o; }
  let ndc = vec2f(dot(d, U.rgt.xyz) / zf / U.rgt.w, dot(d, U.upv.xyz) / zf / U.fwd.w);
  // flux-conserving sub-pixel handling (see the ring particle pass)
  let pxTrue = a.p1.z * KM_W * (U.scr.y * 0.5) / (zf * U.fwd.w);
  // A single-belt grain is far below one pixel from anywhere in the system, and
  // a flux-conserving splat of that size integrates to nothing. The floor keeps
  // every grain at least one pixel across so the swarm reads as a dust band
  // with visible grains instead of an empty sky.
  let px = clamp(pxTrue, 1.10, 12.0);
  let sz = px * 1.45;
  let ndc2 = ndc + corner * vec2f(sz * 2.0 * U.scr.z, sz * 2.0 * U.scr.w);
  o.p = vec4f(ndc2 * zf, U.upv.w, zf);
  o.c = corner;
  let cls = a.p1.w;
  var col = vec3f(0.44, 0.40, 0.35); // C-type, carbonaceous
  if (cls > 1.0) { col = vec3f(0.46, 0.61, 0.78); } // Kuiper ice
  else if (cls > 0.93) { col = vec3f(0.72, 0.70, 0.65); } // M-type metallic
  else if (cls > 0.72) { col = vec3f(0.67, 0.58, 0.46); } // S-type stony
  col = mix(col, vec3f(0.74, 0.68, 0.58), fract(cls * 17.3));
  let albedo = mix(0.055, 0.30, fract(cls * 7.37 + 0.21));
  // Solar irradiance falls as 1/r^2. This is the single most important
  // correction for the belt: the old 1/r^0.8 compressed the outer system by
  // almost two orders of magnitude and made the Kuiper belt glow like a wall.
  let flux = 1.0 / (a.p0.x * a.p0.x);
  let toSun = normalize(-wp);
  let toCam = normalize(U.origin.xyz - wp);
  let cosPhase = dot(toSun, toCam);
  let phase = 0.03 + 0.97 * pow(clamp(cosPhase * 0.5 + 0.5, 0.0, 1.0), 1.65);
  // Flux-conserving unresolved splats: a grain whose true footprint is much
  // smaller than one pixel covers only that fraction of the pixel. The old
  // max(cover^2, 0.42) floor is what accumulated 50k bright dots into the
  // rectangular "wall" seen near Neptune.
  var energy = clamp((pxTrue * pxTrue) / 1.21, 0.0, 1.0);
  // The main belt keeps a whisper of unresolved dust so the orrery still
  // reads as a belt; the Kuiper belt gets no floor, which is what removes the
  // bright rectangular wall seen from Neptune.
  let unresolvedDust = select(0.0, 0.060, a.p0.x < 10.0);
  energy = max(energy, unresolvedDust);
  o.seed = fract(cls * 31.7 + a.p0.x * 3.1);
  o.big = clamp((px - 1.2) / 3.0, 0.0, 1.0);
  o.light = vec3f(dot(toSun, U.rgt.xyz), dot(toSun, U.upv.xyz), -dot(toSun, U.fwd.xyz));
  o.col = col * albedo * flux * phase * energy * 2.4;
  return o;
}
@fragment fn fs(in: O) -> @location(0) vec4f {
  let r2 = dot(in.c, in.c);
  if (r2 > 1.0) { discard; }
  let rr = sqrt(r2);
  let edge = 0.80 + 0.12 * sin(atan2(in.c.y, in.c.x) * 3.0 + in.seed * 19.0) + 0.07 * sin(atan2(in.c.y, in.c.x) * 5.0 - in.seed * 11.0);
  let rock = smoothstep(edge, edge * 0.30, rr) * (0.62 + 0.38 * sqrt(max(1.0 - r2, 0.0)));
  let point = exp(-r2 * 4.8);
  // A grain sitting on the sub-pixel size floor covers the whole footprint, so
  // it is drawn as a small disc: the Gaussian core of a 1-pixel splat would
  // fade to almost nothing and the belt would read as an empty sky.
  let floorDisc = 0.85 * smoothstep(1.0, 0.55, rr);
  let mask = mix(max(point, floorDisc), rock, in.big);
  let glint = exp(-r2 * 26.0) * 0.30 * in.big;
  // resolved members are lit spheres, not flat dots
  let nz = sqrt(max(1.0 - r2, 0.0));
  let nl = clamp(in.light.x * in.c.x + in.light.y * in.c.y + in.light.z * nz, 0.0, 1.0);
  let lit = mix(1.0, smoothstep(0.0, 0.22, nl) * (0.30 + 0.90 * nl), in.big * 0.9);
  return vec4f(in.col * (mask * lit + glint), mask);
}
`;


// ---------------------------------------------------------------------------
// map markers: when a world is smaller than a few pixels, a small dot keeps it
// findable (the orbit line alone does not say where the planet is today)
// ---------------------------------------------------------------------------
const W_MARK = W_LIB + /*wgsl*/`
@group(0) @binding(0) var<uniform> U: Uni;
@group(0) @binding(1) var<storage, read> M: array<vec4f>;
struct O { @builtin(position) p: vec4f, @location(0) uv: vec2f, @location(1) col: vec3f, @location(2) vis: f32 };
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> O {
  var o: O;
  let m = M[ii * 2u];
  let c = M[ii * 2u + 1u];
  let corner = vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - 1.0;
  let d = m.xyz - U.origin.xyz;
  let zf = dot(d, U.fwd.xyz);
  if (zf <= 0.01) { o.p = vec4f(9.0); o.uv = vec2f(0.0); o.col = vec3f(0.0); o.vis = 0.0; return o; }
  let ndc = vec2f(dot(d, U.rgt.xyz) / zf / U.rgt.w, dot(d, U.upv.xyz) / zf / U.fwd.w);
  let px = clamp(m.w, 1.2, 3.2) * 2.0 / U.scr.y;
  o.p = vec4f((ndc + corner * vec2f(px * U.scr.y / U.scr.x, px)) * zf, U.upv.w, zf);
  o.uv = corner; o.col = c.rgb; o.vis = c.w;
  return o;
}
@fragment fn fs(in: O) -> @location(0) vec4f {
  let r = length(in.uv);
  if (r > 1.0) { discard; }
  let a = smoothstep(1.0, 0.15, r) * in.vis;
  let exposureComp = 1.0 / clamp(U.misc2.z, 0.08, 1000.0);
  return vec4f(in.col * a * exposureComp, a);
}
`;

// ---------------------------------------------------------------------------
// Motion vectors for the TAA history. One quad per catalogue body, using the
// previous world centre uploaded by scene-instances. The fragment stores the
// screen-space UV displacement; a zero flag leaves the depth reprojection in
// charge for static geometry and the sky.
// ---------------------------------------------------------------------------
const W_VELOCITY = W_LIB + /*wgsl*/`
@group(0) @binding(0) var<uniform> U: Uni;
@group(0) @binding(1) var<storage, read> C: array<vec4f>;
@group(0) @binding(2) var<storage, read> P: array<vec4f>;
struct VO {
  @builtin(position) p: vec4f,
  @location(0) @interpolate(flat) vel: vec2f,
  @location(1) @interpolate(flat) valid: f32,
  @location(2) @interpolate(flat) id: u32,
};
fn projectQuadV(bPos: vec3f, r: f32, scale: f32, pad: f32, corner: vec2f) -> vec4f {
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
fn b2wv(m0: vec3f, m1: vec3f, m2: vec3f, v: vec3f) -> vec3f {
  return vec3f(dot(m0, v), dot(m1, v), dot(m2, v));
}
fn w2bv(m0: vec3f, m1: vec3f, m2: vec3f, v: vec3f) -> vec3f {
  return vec3f(m0.x * v.x + m1.x * v.y + m2.x * v.z,
               m0.y * v.x + m1.y * v.y + m2.y * v.z,
               m0.z * v.x + m1.z * v.y + m2.z * v.z);
}
fn velRay(uv: vec2f) -> vec3f {
  let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  return normalize(U.fwd.xyz + U.rgt.xyz * (ndc.x * U.rgt.w) + U.upv.xyz * (ndc.y * U.fwd.w));
}
fn projectWorld(w: vec3f, cam: vec3f, fwd: vec3f, rgt: vec3f, up: vec3f, tanX: f32, tanY: f32) -> vec2f {
  let d = w - cam;
  let zf = dot(d, fwd);
  if (zf <= 1e-5) { return vec2f(-9.0); }
  let ndc = vec2f(dot(d, rgt) / (zf * tanX), dot(d, up) / (zf * tanY));
  return vec2f(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
}
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VO {
  var o: VO;
  let base = ii * 5u;
  let current = C[base].xyz;
  let previous = P[base].xyz;
  let radius = C[base].w;
  let moved = length(current - previous);
  let corner = vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - 1.0;
  o.p = projectQuadV(current, radius + moved * 0.55, 1.05, 0.003, corner);
  o.vel = vec2f(0.0);
  o.valid = 0.0;
  o.id = ii;
  return o;
}
@fragment fn fs(in: VO) -> @location(0) vec4f {
  let base = in.id * 5u;
  let axes = C[base + 4u].xyz;
  let m0 = C[base + 1u].xyz;
  let m1 = C[base + 2u].xyz;
  let m2 = C[base + 3u].xyz;
  let p0 = P[base + 1u].xyz;
  let p1 = P[base + 2u].xyz;
  let p2 = P[base + 3u].xyz;
  let rd = velRay(in.p.xy * U.scr.zw);
  let ro = w2bv(m0, m1, m2, C[base].xyz - U.cam.xyz) / axes;
  let rdo = w2bv(m0, m1, m2, rd) / axes;
  let a = dot(rdo, rdo);
  let b = 2.0 * dot(ro, rdo);
  let c = dot(ro, ro) - 1.0;
  let disc = b * b - 4.0 * a * c;
  if (disc <= 0.0 || a < 1e-8) { return vec4f(0.0); }
  let t = (-b - sqrt(disc)) / (2.0 * a);
  if (t <= 0.0) { return vec4f(0.0); }
  let q = ro + rdo * t;
  let local = q * axes;
  let curWorld = C[base].xyz + b2wv(m0, m1, m2, local);
  let prevWorld = P[base].xyz + b2wv(p0, p1, p2, local);
  let uvPrev = projectWorld(prevWorld, U.prevCam.xyz, U.prevFwd.xyz, U.prevRgt.xyz, U.prevUp.xyz, U.prevRgt.w, U.prevFwd.w);
  if (uvPrev.x < -1.0) { return vec4f(0.0); }
  let velocity = in.p.xy * U.scr.zw - uvPrev;
  let valid = select(0.0, 1.0, length(velocity) > 2e-6 && length(curWorld - prevWorld) > 1e-7);
  return vec4f(velocity, valid, 1.0);
}
`;


// ---------------------------------------------------------------------------
// Belt/Kuiper motion vectors. The orbital position is evaluated at the current
// and previous simulation days; the screen-space difference becomes the TAA
// history offset. This covers the GPU-solved dust grains that the opaque-body
// velocity pass cannot see.
// ---------------------------------------------------------------------------
const W_BELT_VELOCITY = W_LIB + /*wgsl*/`
@group(0) @binding(0) var<uniform> U: Uni;
struct A { p0: vec4f, p1: vec4f };
@group(0) @binding(1) var<storage, read> AST: array<A>;
struct VO {
  @builtin(position) p: vec4f,
  @location(0) @interpolate(flat) vel: vec2f,
  @location(1) @interpolate(flat) valid: f32,
};
fn beltPos(a: A, days: f32) -> vec3f {
  let e = a.p0.y;
  let n = 0.01720209895 / pow(a.p0.x, 1.5);
  var M = (a.p1.y + n * days) % TAU;
  if (M > PI) { M -= TAU; } else if (M < -PI) { M += TAU; }
  var E = M;
  for (var i = 0; i < 4; i++) { E -= (E - e * sin(E) - M) / (1.0 - e * cos(E)); }
  let xv = a.p0.x * (cos(E) - e);
  let yv = a.p0.x * sqrt(max(1.0 - e * e, 0.0)) * sin(E);
  let rr = sqrt(xv * xv + yv * yv) + 1e-6;
  let u = atan2(yv, xv) + a.p1.x;
  let ci = cos(a.p0.z);
  let si = sin(a.p0.z);
  let cn = cos(a.p0.w);
  let sn = sin(a.p0.w);
  let x = rr * (cn * cos(u) - sn * sin(u) * ci);
  let y = rr * (sn * cos(u) + cn * sin(u) * ci);
  let z = rr * (sin(u) * si);
  let dsp = select(ORBIT_SCALE * pow(rr, ORBIT_EXPONENT), rr * AU_IN_EARTH_RADII, U.misc3.w > 0.5) / rr;
  return vec3f(x, y, z) * dsp;
}
fn projectBelt(w: vec3f, cam: vec3f, fwd: vec3f, rgt: vec3f, up: vec3f, tanX: f32, tanY: f32) -> vec3f {
  let d = w - cam;
  let zf = dot(d, fwd);
  if (zf <= 0.01) { return vec3f(-9.0); }
  let ndc = vec2f(dot(d, rgt) / (zf * tanX), dot(d, up) / (zf * tanY));
  return vec3f(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5, zf);
}
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VO {
  var o: VO;
  let a = AST[ii];
  let cur = beltPos(a, U.misc.x);
  let prev = beltPos(a, U.taa.w);
  let c = projectBelt(cur, U.origin.xyz, U.fwd.xyz, U.rgt.xyz, U.upv.xyz, U.rgt.w, U.fwd.w);
  let p = projectBelt(prev, U.prevCam.xyz, U.prevFwd.xyz, U.prevRgt.xyz, U.prevUp.xyz, U.prevRgt.w, U.prevFwd.w);
  var velocity = vec2f(0.0);
  var valid = 0.0;
  if (c.z > 0.0 && p.z > 0.0) {
    velocity = c.xy - p.xy;
    valid = select(0.0, 1.0, length(velocity) > 2e-6);
  }
  let corner = vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - 1.0;
  let px = clamp(a.p1.z * KM_W * (U.scr.y * 0.5) / (max(c.z, 1e-4) * U.fwd.w), 1.10, 12.0);
  let size = vec2f(px * 2.0 * U.scr.z, px * 2.0 * U.scr.w) * 1.6;
  let ndc = c.xy * 2.0 - 1.0;
  o.p = vec4f((ndc + corner * size) * c.z, U.upv.w, c.z);
  o.vel = velocity;
  o.valid = valid;
  return o;
}
@fragment fn fs(in: VO) -> @location(0) vec4f {
  return vec4f(in.vel, in.valid, 1.0);
}
`;

// Moon-orbit motion vectors: the path vertices move with the parent body, so
// the screen displacement is the parent's current-vs-previous projection.
const W_ORBIT_VELOCITY = W_LIB + /*wgsl*/`
@group(0) @binding(0) var<uniform> U: Uni;
@group(0) @binding(1) var<storage, read> P: array<vec4f>;
struct PV { current: vec4f, previous: vec4f };
@group(0) @binding(2) var<uniform> PVU: PV;
struct VO {
  @builtin(position) p: vec4f,
  @location(0) @interpolate(flat) vel: vec2f,
  @location(1) @interpolate(flat) valid: f32,
};
fn projectOrbitVertex(w: vec3f, cam: vec3f, fwd: vec3f, rgt: vec3f, up: vec3f, tanX: f32, tanY: f32) -> vec3f {
  let d = w - cam;
  let zf = dot(d, fwd);
  if (zf <= 1e-4) { return vec3f(-9.0); }
  let ndc = vec2f(dot(d, rgt) / (zf * tanX), dot(d, up) / (zf * tanY));
  return vec3f(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5, zf);
}
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VO {
  var o: VO;
  let stride = ${MOON_N}u;
  let wp = P[ii * stride + vi].xyz;
  let d = wp - U.origin.xyz;
  let zf = dot(d, U.fwd.xyz);
  let xc = dot(d, U.rgt.xyz) / U.rgt.w;
  let yc = dot(d, U.upv.xyz) / U.fwd.w;
  o.p = vec4f(xc, yc, U.upv.w, zf);
  let c = projectOrbitVertex(PVU.current.xyz, U.origin.xyz, U.fwd.xyz, U.rgt.xyz, U.upv.xyz, U.rgt.w, U.fwd.w);
  let p = projectOrbitVertex(PVU.previous.xyz, U.prevCam.xyz, U.prevFwd.xyz, U.prevRgt.xyz, U.prevUp.xyz, U.prevRgt.w, U.prevFwd.w);
  var velocity = vec2f(0.0);
  var valid = 0.0;
  if (c.z > 0.0 && p.z > 0.0) {
    velocity = c.xy - p.xy;
    valid = select(0.0, 1.0, length(velocity) > 2e-6);
  }
  o.vel = velocity;
  o.valid = valid;
  return o;
}
@fragment fn fs(in: VO) -> @location(0) vec4f {
  return vec4f(in.vel, in.valid, 1.0);
}
`;

// ---------------------------------------------------------------------------
// GPU frustum culling for the asteroid/Kuiper belts. Visible instance indices
// are compacted with an atomic counter that doubles as the indirect instance
// count, so the render pass only touches on-screen grains.
// ---------------------------------------------------------------------------
const W_BELT_CULL = W_LIB + /*wgsl*/`
@group(0) @binding(0) var<uniform> U: Uni;
struct A { p0: vec4f, p1: vec4f };
@group(0) @binding(1) var<storage, read> AST: array<A>;
@group(0) @binding(2) var<storage, read_write> VIS: array<u32>;
@group(0) @binding(3) var<storage, read_write> IND: array<atomic<u32>>;
@group(1) @binding(0) var tHiZ: texture_2d<f32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let ii = id.x;
  if (ii >= arrayLength(&AST) || f32(ii) >= f32(arrayLength(&AST)) * U.tone.z) { return; }
  let a = AST[ii];
  let e = a.p0.y;
  let n = 0.01720209895 / pow(a.p0.x, 1.5);
  var M = (a.p1.y + n * U.misc.x) % TAU;
  if (M > PI) { M -= TAU; } else if (M < -PI) { M += TAU; }
  var E = M;
  for (var i = 0; i < 4; i++) { E -= (E - e * sin(E) - M) / (1.0 - e * cos(E)); }
  let xv = a.p0.x * (cos(E) - e);
  let yv = a.p0.x * sqrt(max(1.0 - e * e, 0.0)) * sin(E);
  let rr = sqrt(xv * xv + yv * yv) + 1e-6;
  let u = atan2(yv, xv) + a.p1.x;
  let ci = cos(a.p0.z);
  let si = sin(a.p0.z);
  let cn = cos(a.p0.w);
  let sn = sin(a.p0.w);
  let x = rr * (cn * cos(u) - sn * sin(u) * ci);
  let y = rr * (sn * cos(u) + cn * sin(u) * ci);
  let z = rr * (sin(u) * si);
  let dsp = select(ORBIT_SCALE * pow(rr, ORBIT_EXPONENT), rr * AU_IN_EARTH_RADII, U.misc3.w > 0.5) / rr;
  let wp = vec3f(x, y, z) * dsp;
  let d = wp - U.origin.xyz;
  let zf = dot(d, U.fwd.xyz);
  if (zf <= 0.01) { return; }
  let ndc = vec2f(dot(d, U.rgt.xyz) / zf / U.rgt.w, dot(d, U.upv.xyz) / zf / U.fwd.w);
  if (abs(ndc.x) > 1.35 || abs(ndc.y) > 1.35) { return; }
  // Hi-Z occlusion: the previous frame's half-resolution minimum-depth
  // pyramid rejects grains behind opaque bodies. The small depth margin keeps
  // the one-frame lag conservative during camera motion.
  if (U.tone.y > 0.5 && U.prevUp.w > 0.5) {
    // Reproject the grain onto the camera that produced the depth pyramid.
    let pd = wp - U.prevCam.xyz;
    let pz = dot(pd, U.prevFwd.xyz);
    if (pz > 0.01) {
      let pndc = vec2f(dot(pd, U.prevRgt.xyz) / pz / U.prevRgt.w,
                       dot(pd, U.prevUp.xyz) / pz / U.prevFwd.w);
      if (abs(pndc.x) <= 1.0 && abs(pndc.y) <= 1.0) {
        let uv = vec2f(pndc.x * 0.5 + 0.5, 0.5 - pndc.y * 0.5);
        let dims = vec2f(textureDimensions(tHiZ, 0));
        let coord = vec2i(clamp(uv, vec2f(0.0), vec2f(0.9999)) * dims);
        let occluder = textureLoad(tHiZ, coord, 0).r;
        let zParticle = U.upv.w / pz;
        if (occluder > 1e-6 && zParticle < occluder * 0.97) { return; }
      }
    }
  }
  let slot = atomicAdd(&IND[1], 1u);
  if (slot < arrayLength(&VIS)) { VIS[slot] = ii; }
}
`;
