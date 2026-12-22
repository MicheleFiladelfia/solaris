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
// style: alpha, half width (px), 1 for moon orbits
// info[i]: position of the body along path i (0..1), direction of motion, alpha
// anchor: moon paths are relative to their planet; its camera-relative centre
// pin[i]: offset from path i, at info.x, to the true centre of its body
struct Ink { style: vec4f, info: array<vec4f, 24>, anchor: vec4f, pin: array<vec4f, 24> };
@group(0) @binding(2) var<uniform> C: Ink;
struct O {
  @builtin(position) p: vec4f,
  @location(0) a: f32,
  @location(1) side: f32,
  @location(2) col: vec3f,
  @location(3) t: f32,
  @location(4) @interpolate(flat) id: u32
};
fn inkColor(i: u32) -> vec3f {
  var c = array<vec3f, 8>(
    vec3f(0.62, 0.55, 0.48), vec3f(0.95, 0.72, 0.36), vec3f(0.24, 0.56, 1.00), vec3f(1.00, 0.36, 0.16),
    vec3f(0.92, 0.64, 0.40), vec3f(0.95, 0.80, 0.44), vec3f(0.36, 0.84, 0.90), vec3f(0.30, 0.44, 1.00));
  if (i < 8u) { return c[i]; }
  return vec3f(0.48, 0.50, 0.55);
}
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> O {
  var o: O;
  let moon = C.style.z > 0.5;
  let segs = select(${ORBIT_SEG}u, ${MOON_SEG}u, moon);
  let orbit = ii / segs;
  let seg = ii % segs;
  let base = orbit * (segs + 1u) + seg;
  // two triangles: (end, side)
  var ends = array<u32, 6>(0u, 1u, 0u, 0u, 1u, 1u);
  var sides = array<f32, 6>(-1.0, -1.0, 1.0, 1.0, -1.0, 1.0);
  let shift = select(-U.origin.xyz, C.anchor.xyz, moon);
  // Bend the line onto its body: the full offset on the segment that holds
  // it, fading over a few percent of the path to either side.
  let slot = min(orbit, 23u);
  var pinned = array<vec3f, 2>();
  for (var k = 0u; k < 2u; k++) {
    let gap = abs(fract(f32(seg + k) / f32(segs) - C.info[slot].x + 0.5) - 0.5);
    pinned[k] = C.pin[slot].xyz * exp(-sqr(max(gap - 1.5 / f32(segs), 0.0) / 0.04));
  }
  var pts = array<vec3f, 2>(P[base].xyz + shift + pinned[0], P[base + 1u].xyz + shift + pinned[1]);
  var v = array<vec3f, 2>(
    vec3f(dot(pts[0], U.rgt.xyz), dot(pts[0], U.upv.xyz), dot(pts[0], U.fwd.xyz)),
    vec3f(dot(pts[1], U.rgt.xyz), dot(pts[1], U.upv.xyz), dot(pts[1], U.fwd.xyz)));
  let near = U.upv.w;
  if (v[0].z < near && v[1].z < near) { o.p = vec4f(9.0, 9.0, 0.0, 1.0); return o; }
  if (v[0].z < near) { v[0] = mix(v[0], v[1], (near - v[0].z) / (v[1].z - v[0].z)); }
  if (v[1].z < near) { v[1] = mix(v[1], v[0], (near - v[1].z) / (v[0].z - v[1].z)); }
  let half = U.scr.xy * 0.5;
  let s0 = v[0].xy / (v[0].z * vec2f(U.rgt.w, U.fwd.w)) * half;
  let s1 = v[1].xy / (v[1].z * vec2f(U.rgt.w, U.fwd.w)) * half;
  let along = s1 - s0;
  let nrm = vec2f(-along.y, along.x) / max(length(along), 1e-5);
  let e = ends[vi];
  let hw = C.style.y * max(U.scr.y / 1100.0, 0.85) + 0.8;
  let s = select(s0, s1, e == 1u) + nrm * sides[vi] * hw;
  let z = v[e].z;
  o.p = vec4f(s / half * z, near, z);
  o.side = sides[vi] * hw;
  let dist = length(pts[e]);
  o.a = select(smoothstep(8.0, 110.0, dist), smoothstep(0.2, 4.0, dist), moon);
  o.col = select(inkColor(orbit), vec3f(0.55, 0.62, 0.72), moon);
  o.t = f32(seg + e) / f32(segs);
  o.id = orbit;
  return o;
}
@fragment fn fs(in: O) -> @location(0) vec4f {
  let hw = C.style.y * max(U.scr.y / 1100.0, 0.85) + 0.8;
  let cover = 1.0 - smoothstep(hw - 1.5, hw, abs(in.side));
  let info = C.info[min(in.id, 23u)];
  // brightest just behind the body, fading around the orbit it has travelled
  let behind = fract((info.x - in.t) * info.y);
  let trail = 0.22 + 0.78 * pow(1.0 - behind, 2.2);
  let al = C.style.x * info.z * in.a * cover * trail;
  // Orbit lines are navigation ink, not physical light: undo the scene's
  // auto-exposure so they do not turn into blazing white ropes around Neptune.
  let exposureComp = 1.0 / clamp(U.misc2.z, 0.08, 1000.0);
  return vec4f(in.col * al * exposureComp, al);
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
  // Sub-pixel grains are drawn as a 0.6 px splat (minimum footprint so the
  // rasteriser emits fragments). Their energy is then the true area over the
  // splat area, so the splat carries exactly the grain's flux.
  let px = clamp(pxTrue, 0.6, 12.0);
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
  // Flux-conserving unresolved splats: the grain's true footprint over the
  // splat footprint. Many grains sharing a pixel add up, which is the physical
  // column-density effect. The old max(cover^2, 0.42) and 0.060 per-grain
  // floors were not physical and produced the bright wall near Neptune.
  // The belt's visible dust band belongs in a density pass (B0.1-d).
  var energy = clamp((pxTrue * pxTrue) / (px * px), 0.0, 1.0);
  o.seed = fract(cls * 31.7 + a.p0.x * 3.1);
  o.big = clamp((px - 1.2) / 3.0, 0.0, 1.0);
  o.light = vec3f(dot(toSun, U.rgt.xyz), dot(toSun, U.upv.xyz), -dot(toSun, U.fwd.xyz));
  o.col = col * albedo * flux * phase * energy * 2.4;
  // Real asteroids are far too faint to be seen from an overview distance. Like
  // the orbit lines, the system map marks a sparse sample of them as ink, so
  // the belts read as swarms of separate objects (never as a solid cloud).
  let ink = U.prevCam.w;
  let pick = VIS[ii] % select(7u, 8u, cls > 1.0);
  if (ink > 0.001 && pick == 0u) {
    let tone = select(vec3f(0.55, 0.46, 0.34), vec3f(0.30, 0.44, 0.62), cls > 1.0);
    // The ink only makes sense while the swarm is resolved into separate
    // dots: seen from far outside (say 100+ AU) the whole belt is a few dozen
    // pixels wide and thousands of dots would merge into a glowing ellipse
    // that looks like a galaxy. Fade it out with the belt's on-screen radius.
    let beltPx = length(wp) / zf * (U.scr.y * 0.5) / U.fwd.w;
    let resolved = smoothstep(35.0, 150.0, beltPx);
    let inkCol = tone * (0.45 + 0.85 * fract(cls * 53.1 + a.p1.y)) * ink * resolved / clamp(U.misc2.z, 0.08, 1000.0);
    let size = max(px, 0.95 * U.scr.y / 900.0 + 0.15);
    o.p = vec4f((ndc + corner * vec2f(size * 3.8 * U.scr.z, size * 3.8 * U.scr.w)) * zf, U.upv.w, zf);
    o.col = max(o.col, inkCol * select(0.42, 0.28, cls > 1.0));
    o.big = -1.0;
  }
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
  // map ink (big < 0) is a plain Gaussian: a flat disc 3 px wide looks square
  var mask = mix(max(point, floorDisc), rock, max(in.big, 0.0));
  if (in.big < 0.0) { mask = exp(-r2 * 3.4) * smoothstep(1.0, 0.7, rr) * 0.80; }
  let glint = exp(-r2 * 26.0) * 0.30 * max(in.big, 0.0);
  // resolved members are lit spheres, not flat dots
  let nz = sqrt(max(1.0 - r2, 0.0));
  let nl = clamp(in.light.x * in.c.x + in.light.y * in.c.y + in.light.z * nz, 0.0, 1.0);
  let lit = mix(1.0, smoothstep(0.0, 0.22, nl) * (0.30 + 0.90 * nl), max(in.big, 0.0) * 0.9);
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
  // camera-relative centre; cull at the live near plane, which drops far
  // below 0.01 next to a small body (a spacecraft seen from 10 km)
  let d = m.xyz;
  let zf = dot(d, U.fwd.xyz);
  if (zf <= U.upv.w) { o.p = vec4f(9.0); o.uv = vec2f(0.0); o.col = vec3f(0.0); o.vis = 0.0; return o; }
  let ndc = vec2f(dot(d, U.rgt.xyz) / zf / U.rgt.w, dot(d, U.upv.xyz) / zf / U.fwd.w);
  // radius in pixels at 900 lines, quad twice as large to hold the soft halo
  let px = clamp(m.w, 1.0, 4.0) * 2.0 * max(U.scr.y / 900.0, 0.8) * 2.0 / U.scr.y;
  o.p = vec4f((ndc + corner * vec2f(px * U.scr.y / U.scr.x, px)) * zf, U.upv.w, zf);
  o.uv = corner; o.col = c.rgb; o.vis = c.w;
  return o;
}
@fragment fn fs(in: O) -> @location(0) vec4f {
  let r = length(in.uv);
  if (r > 1.0) { discard; }
  // a soft-edged disc: a hard rim a few pixels wide reads as a square
  let core = 1.0 - smoothstep(0.24, 0.68, r);
  let halo = sqr(1.0 - r) * 0.18;
  // kept below the tone-mapper shoulder so each world keeps its own colour
  let a = (core * 0.58 + halo) * in.vis;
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
  let d = bPos - U.origin.xyz;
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
  let ro = w2bv(m0, m1, m2, U.origin.xyz - C[base].xyz) / axes;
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
@group(0) @binding(2) var<storage, read> VIS: array<u32>;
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
  let a = AST[VIS[ii]];
  let cur = beltPos(a, U.misc.x);
  let prev = beltPos(a, U.taa.w);
  let c = projectBelt(cur, U.origin.xyz, U.fwd.xyz, U.rgt.xyz, U.upv.xyz, U.rgt.w, U.fwd.w);
  if (c.z <= 0.01) { o.p = vec4f(9.0); o.vel = vec2f(0.0); o.valid = 0.0; return o; }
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
struct PV { current: vec4f, previous: vec4f, anchor: vec4f };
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
  let d = P[ii * stride + vi].xyz + PVU.anchor.xyz;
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

// ---------------------------------------------------------------------------
// Near-field 3D asteroid swarms (Main Belt, Jupiter Trojans, Kuiper Belt):
// six persistent nested co-rotating 3D Cartesian grids with NO inner deletion
// and NO 1e-9 depth pop. Far asteroids use an analytic ellipsoid impostor
// (vsFar/fsFar) and promote smoothly into full 3D raymarched rocks up close.
// ---------------------------------------------------------------------------
const W_BELTNEAR = W_LIB + /*wgsl*/`
struct BN {
  v0: vec4f, // cosA, sinA, jupiterLon, beltKind (1=main, 2=trojan, 3=kuiper)
  v1: vec4f, // nearest body camera-relative xyz, exclusion radius
  v2: vec4f, // baseCell, trueScale, densityScale, reserved
  lvlBase: array<vec4f, 6>, // ix0, iy0, iz0, cell
  lvlOff:  array<vec4f, 6>, // offX, offY, offZ (Float64 i0*cell - rotCam), reach
};
@group(0) @binding(0) var<uniform> U: Uni;
@group(0) @binding(1) var<uniform> BNU: BN;
const BN_LEVELS: u32 = 6u;
const BN_XY: u32 = 12u;
const BN_Z: u32 = 10u;
const BN_PER_LVL: u32 = 1440u;
fn pcg3(v0: vec3u) -> vec3f {
  var v = v0 * 1664525u + vec3u(1013904223u);
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> vec3u(16u);
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return vec3f(v >> vec3u(8u)) / 16777216.0;
}
fn qrot(q: vec4f, v: vec3f, conj: f32) -> vec3f {
  let u = q.xyz * conj;
  return v + 2.0 * cross(u, cross(u, v) + q.w * v);
}
fn qmul(a: vec4f, b: vec4f) -> vec4f {
  return vec4f(
    a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    a.w * b.w - dot(a.xyz, b.xyz));
}
fn rayDir(p: vec2f) -> vec3f {
  let uv = vec2f(p.x * U.scr.z * 2.0 - 1.0, 1.0 - p.y * U.scr.w * 2.0) + U.taa.xy;
  return normalize(U.fwd.xyz + U.rgt.xyz * (uv.x * U.rgt.w) + U.upv.xyz * (uv.y * U.fwd.w));
}
fn depthOf(t: f32, rd: vec3f) -> f32 {
  return clamp(U.upv.w / max(t * dot(rd, U.fwd.xyz), 1e-6), 0.0, 0.99999);
}
fn raySphere(ro: vec3f, rd: vec3f, r: f32) -> vec2f {
  let b = dot(ro, rd);
  let h = b * b - (dot(ro, ro) - r * r);
  if (h < 0.0) { return vec2f(-1.0, -1.0); }
  return vec2f(-b - sqrt(h), -b + sqrt(h));
}
fn bnMainDensity(a: f32) -> f32 {
  var d = 1.0;
  let centers = array<vec3f, 5>(
    vec3f(2.065, 0.020, 0.92),
    vec3f(2.50,  0.035, 0.97),
    vec3f(2.82,  0.022, 0.86),
    vec3f(2.95,  0.028, 0.75),
    vec3f(3.27,  0.025, 0.82)
  );
  for (var i = 0; i < 5; i++) {
    let q = (a - centers[i].x) / centers[i].y;
    d *= 1.0 - centers[i].z * exp(-q * q);
  }
  let baseProfile = 0.32 + 0.68 * exp(-sqr((a - 2.72) / 0.62));
  let families = 1.0
    + 0.26 * exp(-sqr((a - 2.28) / 0.09))
    + 0.30 * exp(-sqr((a - 2.55) / 0.10))
    + 0.20 * exp(-sqr((a - 3.05) / 0.08));
  return clamp(d * baseProfile * families, 0.01, 1.0);
}
fn bnDensity(rAU: f32, sinLat: f32, lon: f32, jupLon: f32, kind: i32) -> f32 {
  if (kind == 1) {
    if (rAU < 1.95 || rAU > 3.45) { return 0.0; }
    let rad = smoothstep(1.95, 2.15, rAU) * (1.0 - smoothstep(3.25, 3.45, rAU));
    let vert = exp(-sqr(sinLat / 0.14));
    return rad * bnMainDensity(rAU) * vert;
  }
  if (kind == 2) {
    if (rAU < 4.55 || rAU > 5.85) { return 0.0; }
    let dL4 = dlon(lon, jupLon + PI / 3.0);
    let dL5 = dlon(lon, jupLon - PI / 3.0);
    let az = max(exp(-sqr(dL4 / (18.0 * PI / 180.0))), 0.85 * exp(-sqr(dL5 / (18.0 * PI / 180.0))));
    let rad = exp(-sqr((rAU - 5.203) / 0.35));
    let vert = exp(-sqr(sinLat / 0.25));
    return az * rad * vert * 0.72;
  }
  if (kind == 3) {
    if (rAU < 29.5 || rAU > 68.0) { return 0.0; }
    let cold = exp(-sqr((rAU - 45.0) / 4.2));
    let plutino = 0.55 * exp(-sqr((rAU - 39.4) / 2.2));
    let scattered = 0.30 * smoothstep(29.5, 35.0, rAU) * (1.0 - smoothstep(56.0, 68.0, rAU));
    let rad = min(1.0, cold + plutino + scattered);
    let vert = min(1.0, exp(-sqr(sinLat / 0.18)) + 0.35 * exp(-sqr(sinLat / 0.35)));
    return rad * vert * 0.65;
  }
  return 0.0;
}
struct O {
  @builtin(position) p: vec4f,
  @location(0) @interpolate(flat) centre: vec4f, // camera-to-asteroid, radius
  @location(1) @interpolate(flat) rot: vec4f,
  @location(2) @interpolate(flat) axes: vec4f,   // triaxial ratios, seed
  @location(3) @interpolate(flat) col: vec3f,
  @location(4) @interpolate(flat) sun: vec3f,
  @location(5) @interpolate(flat) fadePix: vec2f, // x: outer fade, y: screen radius (px)
};
fn evalBeltRock(vi: u32, ii: u32, isFar: bool) -> O {
  var o: O;
  o.p = vec4f(9.0, 9.0, 0.0, 1.0);
  let level = ii / BN_PER_LVL;
  if (level >= BN_LEVELS) { return o; }
  let rem = ii % BN_PER_LVL;
  let dx = i32(rem % BN_XY) - 6;
  let dy = i32((rem / BN_XY) % BN_XY) - 6;
  let dz = i32(rem / (BN_XY * BN_XY)) - 5;
  let base = BNU.lvlBase[level];
  let off = BNU.lvlOff[level];
  let cell = base.w;
  let reach = off.w;
  let ix = i32(base.x) + dx;
  let iy = i32(base.y) + dy;
  let iz = i32(base.z) + dz;
  let h  = pcg3(vec3u(bitcast<u32>(ix), bitcast<u32>(iy), bitcast<u32>(iz) ^ (level * 2654435761u)));
  let h2 = pcg3(vec3u(bitcast<u32>(iy) + 17u, bitcast<u32>(iz) ^ (level + 7u), bitcast<u32>(ix) + 3u));
  let h3 = pcg3(vec3u(bitcast<u32>(iz) + 31u, bitcast<u32>(ix) + 11u, bitcast<u32>(iy) ^ (level + 19u)));
  let relRot = off.xyz + (vec3f(f32(dx), f32(dy), f32(dz)) + 0.12 + 0.76 * h) * cell;
  let cosA = BNU.v0.x;
  let sinA = BNU.v0.y;
  let d = vec3f(relRot.x * cosA - relRot.y * sinA, relRot.x * sinA + relRot.y * cosA, relRot.z);
  if (BNU.v1.w > 0.0 && length(d - BNU.v1.xyz) < BNU.v1.w) { return o; }
  let wp = U.origin.xyz + d;
  let rDisp = max(length(wp), 1e-4);
  let rAU = select(pow(rDisp / ORBIT_SCALE, 1.0 / ORBIT_EXPONENT), rDisp / AU_IN_EARTH_RADII, BNU.v2.y > 0.5);
  let sinLat = wp.z / rDisp;
  let lon = atan2(wp.y, wp.x);
  let kind = i32(BNU.v0.w + 0.5);
  let locDens = bnDensity(rAU, sinLat, lon, BNU.v0.z, kind);
  if (h2.x > locDens * BNU.v2.z) { return o; }
  let size = cell * (0.0040 + 0.012 * pow(max(h2.y, 1e-6), 3.0));
  let dist = length(d);
  let zf = dot(d, U.fwd.xyz);
  let jitter = (fract(h3.x * 7.13 + h3.z * 3.7) - 0.5) * 0.24;
  // Persistent cascades: NO inner fade so coarser asteroids stay until near-clip.
  var fade = 1.0 - smoothstep(reach * (0.68 + jitter), reach * (0.98 + jitter * 0.15), dist);
  fade *= smoothstep(size * 1.9, size * 3.2, dist) * smoothstep(size * 1.5, size * 2.4, zf);
  if (fade <= 0.01 || dist < size * 1.9 || zf <= size * 1.5) { return o; }
  // screen pixels (see W_RINGNEAR): a photo keeps the screen's level of detail
  let pix = size * (U.scr.y * 0.5) / (zf * U.fwd.w) / max(U.solar.w, 1.0);
  if (pix < 0.35) { return o; }
  if (isFar && pix >= 4.2) { return o; }
  if (!isFar && pix < 2.8) { return o; }
  let ndc = vec2f(dot(d, U.rgt.xyz) / U.rgt.w, dot(d, U.upv.xyz) / U.fwd.w) / zf;
  let padScale = select(1.48, 1.22, isFar);
  let padPx = select(2.0, 1.5, isFar);
  let ext = vec2f(1.0 / U.rgt.w, 1.0 / U.fwd.w) * (size * padScale / zf) * (dist / zf) + padPx * U.scr.zw;
  if (abs(ndc.x) > 1.05 + ext.x || abs(ndc.y) > 1.05 + ext.y) { return o; }
  let corner = vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - 1.0;
  o.p = vec4f((ndc + corner * ext) * zf, U.upv.w, zf);
  o.centre = vec4f(d, size);
  let u1 = h3.x; let u2 = h3.y * TAU; let u3 = h3.z * TAU;
  let q0 = vec4f(sqrt(1.0 - u1) * sin(u2), sqrt(1.0 - u1) * cos(u2), sqrt(u1) * sin(u3), sqrt(u1) * cos(u3));
  let spinAxis = normalize(vec3f(h.x - 0.5, h2.y - 0.5, h3.z - 0.5) + vec3f(0.0, 0.0, 1e-4));
  let spinAng = U.cam.w * (0.04 + 0.16 * h3.z) * select(-1.0, 1.0, h2.z > 0.5);
  let qs = vec4f(spinAxis * sin(spinAng * 0.5), cos(spinAng * 0.5));
  o.rot = normalize(qmul(q0, qs));
  o.axes = vec4f(1.0, 0.52 + 0.40 * h2.z, 0.36 + 0.38 * h.y, h3.x * 97.0 + h3.y * 13.0);
  o.sun = normalize(U.sun.xyz - d);
  var matCol = vec3f(0.46, 0.43, 0.39);
  var albedo = 0.08;
  if (kind == 1) {
    if (h3.y < 0.70) {
      matCol = mix(vec3f(0.40, 0.38, 0.35), vec3f(0.56, 0.52, 0.47), h.z);
      albedo = mix(0.05, 0.11, h3.x);
    } else if (h3.y < 0.92) {
      matCol = mix(vec3f(0.68, 0.59, 0.47), vec3f(0.79, 0.71, 0.59), h.z);
      albedo = mix(0.14, 0.26, h3.x);
    } else {
      matCol = mix(vec3f(0.70, 0.70, 0.68), vec3f(0.84, 0.85, 0.83), h.z);
      albedo = mix(0.18, 0.32, h3.x);
    }
  } else if (kind == 2) {
    matCol = mix(vec3f(0.52, 0.36, 0.28), vec3f(0.66, 0.48, 0.38), h.z);
    albedo = mix(0.045, 0.095, h3.x);
  } else {
    if (h3.y < 0.60) {
      matCol = mix(vec3f(0.68, 0.74, 0.84), vec3f(0.86, 0.89, 0.94), h.z);
      albedo = mix(0.08, 0.24, h3.x);
    } else {
      matCol = mix(vec3f(0.66, 0.44, 0.34), vec3f(0.78, 0.58, 0.46), h.z);
      albedo = mix(0.06, 0.16, h3.x);
    }
  }
  let physFlux = 1.0 / max(rAU * rAU, 0.25);
  let expFlux = 0.95 / max(U.misc2.z, 0.12);
  let flux = max(physFlux, expFlux);
  o.col = matCol * albedo * flux * 2.2;
  o.fadePix = vec2f(fade, pix);
  return o;
}
@vertex fn vsFar(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> O {
  return evalBeltRock(vi, ii, true);
}
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> O {
  return evalBeltRock(vi, ii, false);
}
@fragment fn fsFar(in: O) -> @location(0) vec4f {
  let rd = rayDir(in.p.xy);
  let size = in.centre.w;
  let ro = qrot(in.rot, -in.centre.xyz, -1.0) / size;
  let rl = qrot(in.rot, rd, -1.0);
  let ax = in.axes.xyz;
  let roe = ro / ax;
  let rle = rl / ax;
  let aE = dot(rle, rle);
  let bE = dot(roe, rle);
  let cE = dot(roe, roe) - 1.0;
  let hE = bE * bE - aE * cE;
  let pixAng = 2.0 * U.fwd.w / U.scr.y;
  let invA = 1.0 / max(aE, 1e-6);
  let tNear = (-bE - sqrt(max(hE, 0.0))) * invA;
  if (tNear <= 0.0 && hE >= 0.0) { discard; }
  let minAx = min(ax.x, min(ax.y, ax.z));
  let sgnDist = select(-sqrt(max(-hE, 0.0) * invA), sqrt(max(hE, 0.0) * invA), hE >= 0.0) * minAx;
  let cover = clamp(0.5 + sgnDist / max(max(tNear, 0.05) * pixAng, 1e-6), 0.0, 1.0);
  if (cover < 0.01) { discard; }
  let tc = max((-bE - sqrt(max(hE, 0.0))) * invA, -bE * invA);
  let pl = ro + rl * max(tc, 0.0);
  let n = normalize(pl / (ax * ax));
  let Ll = qrot(in.rot, in.sun, -1.0);
  let V = -rl;
  let mu0 = max(dot(n, Ll), 0.0);
  let mu = max(dot(n, V), 0.05);
  let direct = mix(mu0, 2.0 * mu0 / (mu0 + mu), 0.55);
  let opp = 1.0 + 0.28 * pow(max(dot(V, Ll), 0.0), 6.0);
  let col = in.col * (direct * opp * 1.7 + 0.004);
  let pixFade = smoothstep(0.35, 1.4, in.fadePix.y);
  let lodKeep = 1.0 - smoothstep(3.6, 4.2, in.fadePix.y);
  let alpha = cover * in.fadePix.x * pixFade * lodKeep;
  if (alpha < 0.005) { discard; }
  return vec4f(col * alpha, alpha);
}
fn astSdf(p: vec3f, axes: vec3f, seed: f32) -> f32 {
  let q = p / axes;
  let e = (length(q) - 1.0) * min(axes.x, min(axes.y, axes.z));
  let s = p * 2.0 + seed;
  let lump = (vnoise(s) - 0.5) * 0.28 + (vnoise(s * 2.4 + 7.0) - 0.5) * 0.16 + (vnoise(s * 5.2 + 3.0) - 0.5) * 0.07;
  let pit = max(0.0, vnoise(p * 3.8 - seed * 1.3) - 0.68) * 0.24;
  return e - lump + pit;
}
struct FO { @location(0) col: vec4f, @builtin(frag_depth) d: f32 };
@fragment fn fs(in: O) -> FO {
  var o: FO;
  let rd = rayDir(in.p.xy);
  let size = in.centre.w;
  let ro = qrot(in.rot, -in.centre.xyz, -1.0) / size;
  let rl = qrot(in.rot, rd, -1.0);
  let bs = raySphere(ro, rl, 1.42);
  if (bs.y <= 0.0) { discard; }
  let pixAng = 2.0 * U.fwd.w / U.scr.y;
  let maxSteps = i32(clamp(16.0 + in.fadePix.y * max(U.solar.w, 1.0) * 1.2 * U.tone.z, 18.0, 38.0));
  var t = max(bs.x, 0.0);
  var minD = 1e9;
  var minT = t;
  var hit = false;
  for (var i = 0; i < 38; i++) {
    if (i >= maxSteps) { break; }
    let dd = astSdf(ro + rl * t, in.axes.xyz, in.axes.w);
    let cone = dd / max(t * pixAng, 1e-6);
    if (cone < minD) { minD = cone; minT = t; }
    if (dd < max(0.0018, t * pixAng * 0.25)) { hit = true; break; }
    t += dd * 0.78;
    if (t > bs.y) { break; }
  }
  if (!hit && minD < 0.0) { hit = true; t = minT; }
  let cover = select(clamp(0.5 - minD, 0.0, 1.0), 1.0, hit);
  if (cover < 0.01) { discard; }
  let tc = select(minT, t, hit);
  let pl = ro + rl * tc;
  let ee = vec2f(0.014, -0.014);
  let n = normalize(ee.xyy * astSdf(pl + ee.xyy, in.axes.xyz, in.axes.w) + ee.yyx * astSdf(pl + ee.yyx, in.axes.xyz, in.axes.w)
    + ee.yxy * astSdf(pl + ee.yxy, in.axes.xyz, in.axes.w) + ee.xxx * astSdf(pl + ee.xxx, in.axes.xyz, in.axes.w));
  let Ll = qrot(in.rot, in.sun, -1.0);
  let V = -rl;
  let mu0 = max(dot(n, Ll), 0.0);
  let mu = max(dot(n, V), 0.05);
  let direct = mix(mu0, 2.0 * mu0 / (mu0 + mu), 0.55);
  let opp = 1.0 + 0.28 * pow(max(dot(V, Ll), 0.0), 6.0);
  let tex = 0.80 + 0.38 * vnoise(pl * 10.0 + in.axes.w) - 0.10 * smoothstep(0.55, 0.85, vnoise(pl * 3.2 - in.axes.w));
  let col = in.col * tex * (direct * opp * 1.7 + 0.004);
  let lodW = smoothstep(2.8, 3.7, in.fadePix.y);
  let alpha = cover * in.fadePix.x * lodW;
  if (alpha < 0.01) { discard; }
  o.col = vec4f(col * alpha, alpha);
  o.d = depthOf(tc * size, rd);
  return o;
}
`;
