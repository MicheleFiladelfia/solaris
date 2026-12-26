// ============================================================================
// shader-sun.js — the Sun: photosphere (W_SUN_SURFACE, used by W_BODY) and
// chromosphere, prominences and corona (W_SUN_CORONA, used by W_GLOW).
// Both read the same table of active regions (W_SUN), so a loop at the limb
// stands over the spots that rotate into view a day later.
// Lengths are in solar radii (695,700 km); 0.001 R is 700 km, one granule lane.
// ============================================================================

const W_SUN = /*wgsl*/`
// An active region: a bipolar spot group and its plage.
struct SunRegion {
  c: vec3f,      // centre, body frame
  lead: vec3f,   // tangent toward the leading spot (Joy's law tilt)
  side: vec3f,   // tangent across the pair
  size: f32,     // radius of the leading spot, penumbra included
  sep: f32,      // distance between leader and follower
  spots: f32,    // 0..1 spot growth and decay
  plage: f32,    // 0..1 facular field, outlives the spots
  h: vec3f,
};
const SUN_REGIONS_MAX = 28;
const SUN_REGION_DAYS = 32.0;
// over the whole sphere: about half of them face the camera
fn sunRegionCount() -> f32 { return min(1.0 + 21.0 * max(U.solar.x, 0.0), f32(SUN_REGIONS_MAX)); }
// Birth latitude alone: enough to skip most regions for one hash.
fn sunRegionLat(h: vec3f) -> f32 {
  // butterfly diagram: new spots near 30 deg at minimum, near 8 deg at the end
  let lat0 = 0.50 - 0.36 * clamp01(U.solar.y * 1.15);
  return select(-1.0, 1.0, h.y > 0.5) * clamp(lat0 + (h.z - 0.5) * 0.20, 0.05, 0.62);
}
fn sunRegionHash(i: i32) -> vec3f {
  return hash33(vec3f(f32(i) * 17.1 + 3.0, floor(U.misc.x / SUN_REGION_DAYS + f32(i) * 0.37) * 0.731, 5.0));
}
// Latitude and longitude of a region.
fn sunRegionSite(i: i32, h: vec3f) -> vec2f {
  let age = fract(U.misc.x / SUN_REGION_DAYS + f32(i) * 0.37);
  let lat = sunRegionLat(h);
  // differential rotation (Snodgrass & Ulrich 1990) over the 14.184 deg/day
  // Carrington rate of the body frame
  let s2 = sqr(sin(lat));
  let drift = radians(14.713 - 2.396 * s2 - 1.787 * s2 * s2 - 14.1844) * SUN_REGION_DAYS * (age - 0.5);
  return vec2f(lat, h.x * TAU + drift);
}
fn sunSiteDir(at: vec2f) -> vec3f { return vec3f(cos(at.x) * cos(at.y), cos(at.x) * sin(at.y), sin(at.x)); }
// Does the ray pass farther than sqrt(reach2) from the point c?
fn sunRayMisses(pb: vec3f, rb: vec3f, c: vec3f, reach2: f32) -> bool {
  let v = c - pb;
  return dot(v, v) - sqr(dot(v, rb)) > reach2;
}
fn sunRegion(i: i32, h: vec3f) -> SunRegion {
  var g: SunRegion;
  // every slot hosts one region after another, each for SUN_REGION_DAYS
  let clock = U.misc.x / SUN_REGION_DAYS + f32(i) * 0.37;
  let life = floor(clock);
  let age = clock - life;
  let h2 = hash33(vec3f(life * 1.37, f32(i) * 9.7, 2.0));
  let site = sunRegionSite(i, h);
  let lat = site.x;
  let lon = site.y;
  g.c = vec3f(cos(lat) * cos(lon), cos(lat) * sin(lon), sin(lat));
  let east = vec3f(-sin(lon), cos(lon), 0.0);
  let north = cross(g.c, east);
  // Joy's law: the leader sits closer to the equator
  let tilt = -lat * 0.45 + (h2.y - 0.5) * 0.25;
  g.lead = east * cos(tilt) + north * sin(tilt);
  g.side = cross(g.c, g.lead);
  // most groups are small, a few reach 60,000 km
  let last = clamp01(sunRegionCount() - f32(i));
  g.size = (0.0070 + 0.034 * pow(h2.x, 2.2)) * (0.80 + 0.25 * clamp(U.solar.x, 0.0, 1.4)) * last;
  g.sep = 0.030 + g.size * 2.3;
  g.spots = smoothstep(0.02, 0.22, age) * (1.0 - smoothstep(0.60, 0.92, age));
  g.plage = smoothstep(0.0, 0.15, age) * (1.0 - smoothstep(0.75, 1.0, age)) * last;
  g.h = h2;
  return g;
}
`;

const W_SUN_SURFACE = /*wgsl*/`
// Convection cells: distances to the two nearest cell centres and a random
// value of the nearest one. The centres wander with time, so the cells grow,
// split and vanish like real granules.
fn sunCells(q: vec3f, time: f32) -> vec3f {
  let base = floor(q);
  let f = q - base;
  // the home cell first, so that most of its 26 neighbours are skipped: their
  // centres stay within 0.36 of the middle of the cell
  let h0 = hash33(base);
  let v0 = 0.5 + 0.36 * sin(TAU * h0 + time * (0.6 + 0.8 * h0.yzx)) - f;
  var d1 = dot(v0, v0) + 0.26 * h0.y; var d2 = 9.0; var id = h0.x;
  for (var z = -1; z <= 1; z++) {
    for (var y = -1; y <= 1; y++) {
      for (var x = -1; x <= 1; x++) {
        let g = vec3f(f32(x), f32(y), f32(z));
        let gap = max(abs(g + 0.5 - f) - 0.36, vec3f(0.0));
        if (dot(gap, gap) >= d2 || (x == 0 && y == 0 && z == 0)) { continue; }
        let h = hash33(base + g);
        let v = g + 0.5 + 0.36 * sin(TAU * h + time * (0.6 + 0.8 * h.yzx)) - f;
        // a random head start makes some cells large and others small
        let d = dot(v, v) + 0.26 * h.y;
        if (d < d1) { d2 = d1; d1 = d; id = h.x; } else if (d < d2) { d2 = d; }
      }
    }
  }
  return vec3f(sqrt(d1), sqrt(d2), id);
}

struct SunSpot { umbra: f32, penumbra: f32, glow: f32 };
// One spot in its own frame: q in units of the outer penumbral radius.
fn sunSpot(q0: vec2f, seed: f32, r: f32, fp: f32) -> SunSpot {
  var s: SunSpot;
  let l0 = length(q0);
  if (l0 > 1.7) { return s; }
  let f = fp / r;
  // ragged outline: real spots are never circles
  let bend = vec2f(fbmL(vec3f(q0 * 1.9, seed), 3, f * 1.9), fbmL(vec3f(q0 * 1.9, seed + 7.0), 3, f * 1.9)) - 0.5;
  let q = q0 + bend * 0.62;
  let rho = max(length(q), 1e-4);
  let dir = q / rho;
  let aa = max(f * 0.8, 0.035);
  // pores (below ~7000 km) have no penumbra
  let mature = smoothstep(0.0075, 0.0125, r);
  // Penumbral filaments: threads ~400 km wide running outward, so their count
  // grows with the circumference; they also fray both edges.
  let threads = clamp(r * 1500.0, 10.0, 58.0);
  let fw = f * threads * 0.18;
  var fil = 0.0;
  if (mature > 0.0 && rho > 0.2 && fw < 1.0) {
    // from bundles of threads down to single ones
    fil = fbmC(vec3f(dir * threads * 0.4, rho * 0.9 + seed), 4, fw) * 3.4;
    fil = fil / (1.0 + 1.1 * abs(fil));
  }
  let edge = rho - fil * 0.15;
  let umbraR = mix(0.92, 0.46, mature);
  s.umbra = smoothstep(umbraR + aa + 0.05, umbraR - aa - 0.05, edge);
  // light bridges cut the larger umbrae
  let bridge = exp(-sqr((dot(q, vec2f(cos(seed * 5.0), sin(seed * 5.0))) + bend.x * 0.5) / 0.045))
    * step(0.55, fract(seed * 3.7)) * mature;
  s.umbra *= 1.0 - 0.75 * bridge;
  s.penumbra = mature * smoothstep(1.0 + aa, 1.0 - aa, edge);
  s.glow = fil;
  return s;
}

// Continuum limb darkening I(mu) / I(1) = 1 - u - v + u mu + v mu^2, with u
// and v from Allen's Astrophysical Quantities (Cox 2000, table 14.17, after
// Pierce & Slaughter 1977) interpolated to 615, 550 and 465 nm. The rim keeps
// 36, 30 and 20% of the central intensity: the edge of the disc is sharp and
// orange, not a fade to black, and the mean disc is 81% of the centre at 550 nm.
const SUN_LIMB_U = vec3f(0.849, 0.905, 0.978);
const SUN_LIMB_V = vec3f(-0.209, -0.205, -0.179);
fn sunLimb(mu: f32) -> vec3f {
  return 1.0 - SUN_LIMB_U - SUN_LIMB_V + mu * (SUN_LIMB_U + SUN_LIMB_V * mu);
}

// Photosphere seen in white light through a neutral filter, 1 = disc centre.
fn sunPhotosphere(p: vec3f, viewB: vec3f, mu: f32, fp: f32) -> vec3f {
  // foreshortening stretches the footprint toward the limb
  let fpe = fp / sqrt(max(mu, 0.08));
  let time = U.cam.w * 0.06;
  // Granulation: 1300 km cells, bright centres and thin dark lanes, 14% rms.
  // Below the resolution it averages out, as in every full-disc photograph.
  var light = 1.0;
  let wG = clamp(1.5 - fpe * 1100.0, 0.0, 1.0);
  if (wG > 0.0) {
    // two scales of warp fray the straight Voronoi borders
    let warp = (vec3f(vnoise(p * 640.0), vnoise(p * 640.0 + 31.0), vnoise(p * 640.0 + 67.0)) - 0.5) * 0.66
      + (vec3f(vnoise(p * 1900.0 + 5.0), vnoise(p * 1900.0 + 43.0), vnoise(p * 1900.0 + 71.0)) - 0.5) * 0.24;
    let c = sunCells(p * 520.0 + warp, time);
    let blur = clamp(fpe * 520.0, 0.02, 0.6);
    // plasma wells up in the middle, cools as it spreads, sinks in the lanes
    let gap = c.y - c.x;
    let lane = smoothstep(-0.02 - blur * 0.3, 0.40 + blur, gap);
    let dome = 0.90 + 0.34 * c.z - 0.20 * c.x * c.x;
    var gran = mix(0.30, dome, lane) - 0.72;
    // the finest structure vanishes toward the limb before the granules do
    let wF = clamp(1.0 - fpe * 9000.0, 0.0, 1.0) * smoothstep(0.08, 0.45, mu);
    if (wF > 0.0) { gran += fbmC(p * 2600.0 + vec3f(time * 0.2, 3.0, 9.0), 4, fpe * 2600.0) * 0.26 * wF; }
    // Toward the limb the ray grazes higher layers, where hot and cool plasma
    // differ less, and the near granules hide the lanes behind them: the rms
    // contrast falls steeply from the centre (Sanchez Cuberes et al. 2000).
    light += gran * wG * (0.2 + 0.8 * mu);
  }
  // mesogranules, and what is left of the granulation once it is unresolved
  light += fbmC(p * 95.0 + vec3f(time * 0.02), 4, fpe * 95.0) * 0.085;
  light += fbmC(p * 24.0 + 4.0, 3, fpe * 24.0) * 0.030;
  // Supergranules (30,000 km): magnetic flux collects along their borders as
  // a network of bright points, seen better toward the limb.
  let limbView = pow(1.0 - mu, 1.4) * smoothstep(0.02, 0.16, mu);
  let wS = clamp(1.6 - fpe * 45.0, 0.0, 1.0);
  var net = 0.0;
  if (wS > 0.0) {
    let bend = (vec3f(vnoise(p * 41.0), vnoise(p * 41.0 + 13.0), vnoise(p * 41.0 + 29.0)) - 0.5) * 0.9;
    let c = sunCells(p * 21.0 + bend, 0.0);
    net = exp(-(c.y - c.x) * 9.0) * wS;
  }

  var umbra = 0.0;
  var penumbra = 0.0;
  var filament = 0.0;
  var plage = 0.0;
  let count = i32(ceil(sunRegionCount()));
  for (var i = 0; i < min(count, SUN_REGIONS_MAX); i++) {
    let hi = sunRegionHash(i);
    // no region reaches farther than 0.29 from its centre
    if (abs(p.z - sin(sunRegionLat(hi))) > 0.29) { continue; }
    let g = sunRegion(i, hi);
    let d = p - g.c;
    let reach = g.sep * 1.7 + 0.075;
    let d2 = dot(d, d);
    if (d2 > reach * reach) { continue; }
    let uv = vec2f(dot(d, g.lead), dot(d, g.side));
    let halo = exp(-sqr(uv.x / (g.sep * 0.75 + 0.026)) - sqr(uv.y / (g.sep * 0.42 + 0.022)));
    plage = max(plage, halo * g.plage);
    if (g.spots <= 0.0) { continue; }
    let grow = sqrt(g.spots);
    // The floor of a spot lies ~600 km below the photosphere (Wilson effect):
    // toward the limb the near side of the penumbra narrows.
    let sink = (viewB - p * mu) / max(mu, 0.2) * 0.0009;
    let ws = uv + vec2f(dot(sink, g.lead), dot(sink, g.side));
    for (var k = 0; k < 9; k++) {
      let hk = hash33(vec3f(f32(k) * 5.9 + 1.0, g.h.x * 91.0, g.h.z * 57.0));
      var at = vec2f(g.sep * 0.5, 0.0);
      var r = g.size;
      if (k == 1) { at = vec2f(-g.sep * 0.5, (hk.y - 0.5) * g.size); r *= 0.45 + 0.25 * hk.z; }
      else if (k == 2) { at = vec2f(-g.sep * (0.12 + 0.25 * hk.x), (hk.y - 0.5) * g.size * 2.4); r *= 0.22 + 0.22 * hk.z; }
      else if (k > 2) {
        // pores scattered between the pair
        at = vec2f((hk.x - 0.55) * g.sep * 1.25, (hk.y - 0.5) * (g.size * 2.6 + 0.012));
        r = clamp(g.size * (0.07 + 0.14 * hk.z * hk.z), 0.0011, 0.007);
      }
      r *= grow;
      if (r < fp * 0.35) { continue; }
      let s = sunSpot((ws - at) / r, hk.z * 9.0 + f32(k), r, fpe);
      umbra = max(umbra, s.umbra);
      if (s.penumbra > penumbra) { penumbra = s.penumbra; filament = s.glow; }
    }
  }
  // Faculae: hot walls of small flux tubes. Nearly invisible at the centre of
  // the disc, up to 20-25% brighter than their surroundings near the limb.
  // The filigree of bright points is ragged at every scale.
  if (max(plage, net * 0.5) > 0.02) {
    let frag = clamp01(0.5 + 1.6 * fbmC(p * 230.0 + 17.0, 4, fpe * 230.0));
    let clump = clamp01(0.5 + 1.4 * fbmC(p * 48.0 + 9.0, 3, fpe * 48.0));
    let magnetic = frag * (0.35 + 0.95 * clump) * (0.55 + 0.65 * net) * plage * 1.45 + net * 0.42 * frag * clump;
    let facula = smoothstep(0.20, 0.95, magnetic) * (1.0 - penumbra) * (1.0 - umbra);
    light += facula * (0.05 + 0.80 * limbView);
  }

  // Limb darkening, white at the centre and warm at the rim (sunLimb).
  let quiet = vec3f(1.0, 0.950, 0.900) * sunLimb(mu);
  // darker plasma is cooler, hence redder (Wien: the contrast goes as 1 / lambda);
  // the field of a spot stops the convection, so no granules show inside it
  let glow = max(light, 0.1);
  var col = quiet * vec3f(pow(glow, 0.93), glow, pow(glow, 1.10));
  // 5400 K penumbra and 4000 K umbra against the 5772 K photosphere, with the
  // stray light every telescope adds to the umbra
  let pen = vec3f(0.70, 0.650, 0.590) * (1.0 + filament * 0.60);
  col = mix(col, quiet * pen, clamp01(penumbra));
  let dots = 1.0 + 0.45 * fbmC(p * 420.0, 3, fpe * 420.0);
  col = mix(col, quiet * vec3f(0.170, 0.136, 0.108) * dots, umbra);
  return col;
}
`;

const W_SUN_CORONA = /*wgsl*/`
// Large-scale magnetic field: the neutral line (where the polarity of the
// field flips) is a wavy circle around the Sun, close to the equator at
// minimum and swinging up to the poles at maximum. Streamers stand on it.
// Its three harmonics (sine and cosine weights) are the same for the whole ray.
struct SunNeutral { a: vec3f, b: vec3f };
fn sunNeutralLine(amp: f32, seed: f32) -> SunNeutral {
  let a = U.misc.x * 0.0045 + seed;
  let phase = vec3f(a, a * 1.7 + 1.0, a * 2.3 + 4.0);
  let weight = amp * vec3f(0.78, 0.42, 0.26);
  return SunNeutral(weight * cos(phase), weight * sin(phase));
}
fn sunNeutralZ(h: vec2f, line: SunNeutral) -> f32 {
  let s2 = 2.0 * h.x * h.y;
  let c2 = h.x * h.x - h.y * h.y;
  let s3 = s2 * h.x + c2 * h.y;
  let c3 = c2 * h.x - s2 * h.y;
  return dot(vec3f(h.y, s2, s3), line.a) + dot(vec3f(h.x, c2, c3), line.b);
}
// Electron density relative to its radial mean at direction d, r solar radii.
fn sunStreamers(d: vec3f, r: f32, cyc: f32, line: SunNeutral, line2: SunNeutral) -> f32 {
  let h = d.xy / max(length(d.xy), 1e-4);
  // helmets: closed loops with a wide base that pinch into a stalk by 2.5 R
  let stalk = smoothstep(1.0, 2.6, r);
  let width = mix(0.36, 0.085, sqrt(stalk));
  let z1 = clamp(sunNeutralZ(h, line), -0.93, 0.93);
  let lumps = 0.62 + 0.38 * sin(5.0 * atan2(h.y, h.x) + U.misc.x * 0.011);
  var belt = exp(-sqr((d.z - z1) / width)) * lumps;
  // pseudostreamers at other latitudes, common when the cycle is high
  let z2 = clamp(sunNeutralZ(h.yx, line2) + select(-0.55, 0.55, h.x + h.y > 0.0) * cyc, -0.95, 0.95);
  belt = max(belt, exp(-sqr((d.z - z2) / (width * 0.62))) * mix(0.10, 0.72, cyc));
  // coronal holes: dark, centred on the poles at minimum
  let hole = smoothstep(0.55, 0.90, abs(d.z)) * (1.0 - cyc);
  let base = mix(0.34, 0.05, stalk) * (1.0 - 0.55 * hole);
  return base + (1.05 + 1.1 * stalk) * belt;
}
// Fine rays and polar plumes follow the field lines: traced back to the
// surface, the lines of a dipole spread away from the poles.
fn sunRays(d: vec3f, r: f32, cyc: f32, fp: f32) -> f32 {
  let s = length(d.xy);
  let h = d.xy / max(s, 1e-4);
  let polar = smoothstep(0.30, 0.85, abs(d.z)) * (1.0 - 0.6 * cyc);
  let foot = s * mix(1.0, pow(min(r, 2.6), -0.55), polar);
  let q = vec3f(h * foot, sign(d.z) * sqrt(max(1.0 - foot * foot, 0.0)));
  let broad = fbmL(q * 11.0 + vec3f(0.0, r * 0.18, U.misc.x * 0.004), 2, fp * 11.0);
  let fine = fbmL(q * 46.0 + vec3f(r * 0.22, 7.0, U.misc.x * 0.006), 4, fp * 46.0);
  // plumes stand only in the polar holes: skip their noise elsewhere
  var plume = 0.0;
  if (polar > 0.0) { plume = smoothstep(0.50, 0.72, fbmL(q * 27.0 + 3.0, 2, fp * 27.0)) * polar; }
  return (0.30 + 1.40 * smoothstep(0.24, 0.76, broad)) * (0.40 + 1.20 * smoothstep(0.28, 0.72, fine)) + plume * 0.85;
}
// Brightness of the corona along a ray: pb closest point to the centre and rb
// direction (body frame, solar radii), x = |pb|, behind = distance from the
// camera to that point.
fn sunCorona(pb: vec3f, rb: vec3f, x: f32, behind: f32, cyc: f32, fp: f32) -> f32 {
  var sum = 0.0;
  var total = 0.0;
  let line = sunNeutralLine(mix(0.13, 0.98, cyc), 0.0);
  let line2 = sunNeutralLine(mix(0.20, 0.80, cyc), 2.4);
  // equal steps in angle around the closest approach; electron density falls
  // steeply, so most of the light comes from near the plane of the sky
  for (var i = 0; i < 11; i++) {
    let a = (f32(i) - 5.0) * 0.205;
    let s = x * tan(a);
    let w = sqr(sqr(cos(a)));
    total += w;
    if (behind + s < 0.0) { continue; }
    let p = pb + rb * s;
    let r = length(p);
    sum += w * sunStreamers(p / r, r, cyc, line, line2);
  }
  var rays = 0.0;
  // The rays are sampled on three cones around the axis camera-Sun: there a
  // direction keeps its place on the screen from the limb outward. (The closest
  // point of a slanted ray turns with x, and smeared them into clouds.)
  let toSun = rb * behind - pb;
  let axis = toSun / max(length(toSun), 1e-4);
  let sky = normalize(pb - axis * dot(pb, axis));
  for (var i = -1; i <= 1; i++) {
    rays += sunRays(normalize(sky + axis * (0.42 * f32(i))), x, cyc, fp / x) * select(0.27, 0.46, i == 0);
  }
  // Baumbach's law for the K + F corona, in units of 1e-6 of the disc centre.
  // It spans three decades between 1 and 4 R; a photograph composited from
  // many exposures, like the eye, compresses that range.
  let r1 = max(x, 1.0);
  let r2 = 1.0 / (r1 * r1);
  let r4 = r2 * r2;
  let law = 0.0532 / (r1 * r1 * sqrt(r1)) + 1.425 * r4 * r2 / r1 + 2.565 * r4 * r4 * r4 * r4 / r1;
  return pow(law, 0.55) * (sum / total) * rays;
}

// Plasma standing on the surface as a thin vertical sheet through the Sun's
// centre: the ray meets it in one point, so it keeps its shape as the camera
// moves around it. Returns (u along the sheet, height, 1/|cos|, hit).
fn sunSheet(pb: vec3f, rb: vec3f, behind: f32, c: vec3f, along: vec3f) -> vec4f {
  let m = cross(c, along);
  let den = dot(rb, m);
  let s = -dot(pb, m) / select(den, 1e-4, abs(den) < 1e-4);
  let p = pb + rb * s;
  let r = length(p);
  let front = dot(p, c);
  let ok = behind + s > 0.0 && r > 0.999 && r < 1.22 && front > 0.0 && (length(pb) > 1.0 || s < 0.0);
  return vec4f(atan2(dot(p, along), front), r - 1.0, smoothstep(0.04, 0.45, abs(den)) / max(abs(den), 0.45), select(0.0, 1.0, ok));
}
// Prominences: cool hydrogen hanging in the corona, pink in the light of
// H-alpha. Hedgerows of threads, or arches rooted at both ends.
fn sunProminences(pb: vec3f, rb: vec3f, behind: f32, fp: f32, cyc: f32) -> f32 {
  var sum = 0.0;
  let time = U.cam.w * 0.010;
  let count = 4 + i32(6.0 * cyc);
  for (var i = 0; i < count; i++) {
    let clock = U.misc.x / 45.0 + f32(i) * 0.43;
    let h = hash33(vec3f(f32(i) * 7.3 + 1.0, floor(clock) * 0.913, 8.0));
    let age = fract(clock);
    // filament channels at mid latitudes, and the polar crown near maximum
    let lat = select(-1.0, 1.0, h.y > 0.5) * select(0.25 + 0.55 * h.z, 1.05 + 0.15 * h.z, i % 5 == 4);
    let lon = h.x * TAU;
    let c = vec3f(cos(lat) * cos(lon), cos(lat) * sin(lon), sin(lat));
    // nor any prominence farther than 0.36
    if (sunRayMisses(pb, rb, c, 0.16)) { continue; }
    let h2 = hash33(vec3f(floor(clock) * 1.71, f32(i) * 3.9, 4.0));
    let east = vec3f(-sin(lon), cos(lon), 0.0);
    let turn = (h2.y - 0.5) * 2.2;
    let along = east * cos(turn) + cross(c, east) * sin(turn);
    let hit = sunSheet(pb, rb, behind, c, along);
    let half = 0.07 + 0.17 * h2.x;
    if (hit.w < 0.5 || abs(hit.x) > half) { continue; }
    let life = smoothstep(0.0, 0.12, age) * (1.0 - smoothstep(0.88, 1.0, age));
    let tall = (0.028 + 0.075 * h2.z * h2.z) * (0.75 + 0.5 * vnoise(vec3f(hit.x * 22.0, h.z * 40.0, 1.0)));
    let u = hit.x / half;
    let y = hit.y / tall;
    if (y > 1.5) { continue; }
    let seed = h.z * 31.0;
    // threads sag between the pillars and are drawn out along the field
    let sway = 0.35 * sin(hit.x * 46.0 + seed) * hit.y * 6.0;
    let n = fbmL(vec3f((hit.x + sway * 0.05) * 95.0, hit.y * 30.0 - time * 2.0, seed), 4, fp * 60.0);
    let thread = pow(clamp01(1.0 - abs(n - 0.5) * 5.2), 2.0);
    let pillar = smoothstep(0.35, 0.68, vnoise(vec3f(hit.x * 40.0, hit.y * 5.0, seed + 3.0)));
    let hedge = (0.10 + thread) * (0.25 + pillar) * smoothstep(1.15, 0.45, y) * smoothstep(1.0, 0.75, abs(u));
    let ring = length(vec2f(u + sway * 0.6, y * 0.95)) + (n - 0.5) * 0.55
      + (vnoise(vec3f(hit.x * 30.0, hit.y * 34.0, seed)) - 0.5) * 0.34;
    let arch = (exp(-sqr((ring - 0.78) / 0.10)) + 0.35 * exp(-sqr((ring - 0.56) / 0.06))) * (0.22 + 1.1 * thread) * (0.35 + 1.1 * pillar);
    sum += life * hit.z * select(hedge, arch, h2.y > 0.70);
  }
  return sum;
}
// Million-degree loops joining the two polarities of an active region.
fn sunLoops(pb: vec3f, rb: vec3f, behind: f32, fp: f32) -> f32 {
  var sum = 0.0;
  let count = min(i32(ceil(sunRegionCount())), SUN_REGIONS_MAX);
  for (var i = 0; i < count; i++) {
    let h = sunRegionHash(i);
    // no loop reaches farther than 0.48 from the centre of its region
    if (sunRayMisses(pb, rb, sunSiteDir(sunRegionSite(i, h)), 0.25)) { continue; }
    let g = sunRegion(i, h);
    if (g.plage <= 0.0 || abs(dot(g.c, rb)) > 0.45) { continue; }
    for (var k = 0; k < 3; k++) {
      // the arcade is sheared: each sheet is turned a little and stepped aside
      let turn = (f32(k) - 1.0) * 0.38;
      let along = g.lead * cos(turn) + g.side * sin(turn);
      let hit = sunSheet(pb, rb, behind, normalize(g.c + g.side * (f32(k) - 1.0) * 0.022), along);
      let span = 0.05 + g.sep * 1.1;
      if (hit.w < 0.5 || abs(hit.x) > span * 1.6) { continue; }
      // field lines of a buried dipole: ovals through both feet
      let y = hit.y + 0.010;
      let rho = (hit.x * hit.x + y * y) / y;
      let line = log2(rho / 0.02) * 5.0;
      let n = fbmL(vec3f(line * 2.6, g.h.x * 40.0 + f32(k) * 9.0, hit.x * 6.0), 3, fp * 160.0);
      let strand = pow(clamp01(1.0 - abs(n - 0.5) * 5.0), 2.0);
      sum += g.plage * hit.z * (0.12 + strand) * exp(-sqr(hit.x / span)) * exp(-hit.y / (span * 0.55)) * smoothstep(0.20, 0.10, hit.y);
    }
  }
  return sum;
}
// Chromosphere: a 2000 km layer of hydrogen glow under a forest of spicules,
// jets a few hundred km wide that reach 5000 to 10,000 km and lean with the field
// (Beckers 1968; De Pontieu et al. 2007). Dozens overlap on every line of sight.
fn sunChromosphere(pb: vec3f, rb: vec3f, x: f32, behind: f32, fp: f32) -> f32 {
  let up = max(x - 1.0, 0.0);
  // (the caller fades it out over the disc, below 0.985)
  if (up > 0.022 || x < 0.985) { return 0.0; }
  // Position angle on the screen, as for the corona's rays: from a nearby
  // camera the closest point of the ray slides toward it as the ray rises, and
  // the threads would curl into worms.
  let axis = normalize(rb * behind - pb);
  let sky = pb - axis * dot(pb, axis);
  let d = sky / max(length(sky), 1e-4);
  // the layer, never thinner than a pixel, with the same total light
  let thin = max(0.0010, fp * 0.5);
  let layer = exp(-up / thin) * 0.0006 / thin;
  // from afar the forest is a rim a pixel wide: only its total light is left
  let far = smoothstep(0.0015, 0.006, fp);
  var forest = 0.0;
  if (far < 1.0) {
    let time = U.cam.w * 0.05;
    // Noise cells of 535 km along the limb and 7000 km in height (the radial
    // term): their ridges stand as needles. A slow warp along the limb leans
    // whole bushes of them by up to 20 degrees.
    let along = cross(axis, d);
    let lean = along * (vnoise(d * 140.0) - 0.5) * 900.0 * up;
    let q = d * (1300.0 + 100.0 * up) + lean;
    let ridge = clamp01(1.0 - abs(vnoise(q) + 0.5 * vnoise(q * 2.03 + 11.0) - 0.75) * 5.0);
    // unresolved threads average out
    let strand = mix(0.16, sqr(ridge * ridge), clamp01(1.4 - fp * 1300.0));
    // each thread ends at its own height; the pattern of the tops rises, so
    // jets shoot up and others fall back (time-lapsed like the granules)
    let top = 0.003 + 0.011 * vnoise(q * 0.5 + 29.0 - d * time * 0.4);
    forest = strand * smoothstep(top, top * 0.7, up) * exp(-up / 0.006) * 4.0;
  }
  let scale = max(0.004, fp * 0.5);
  return layer + mix(forest, exp(-up / scale) * 0.0032 / scale, far);
}
`;
