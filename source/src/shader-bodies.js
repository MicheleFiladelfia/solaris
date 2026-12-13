// ============================================================================
// shader-bodies.js — all world-surface passes:
//   W_BODY      analytic ellipsoid impostors, atmospheres, clouds, surface detail
//   W_GLOW      sun glow, comet tails, atmospheric limb glow
//   W_RING      analytic ring planes with single scattering
//   W_RINGPART  instanced Keplerian ring particles
// ============================================================================

// ---------------------------------------------------------------------------
// worlds
// ---------------------------------------------------------------------------
// Major meteor showers for earthA(), generated from METEOR_SHOWERS in
// events.js: solar longitude of peak (deg), ZHR, half-width (deg).
const W_METEOR_TABLE = 'const METEOR_SHOWERS = array<vec3f, ' + METEOR_SHOWERS.length + '>('
  + METEOR_SHOWERS.map(([, peak, rate, width]) => 'vec3f(' + peak.toFixed(2) + ', ' + rate.toFixed(1) + ', ' + width.toFixed(2) + ')').join(', ')
  + ');\n';
// Dated weather tables (events.js), compiled into WGSL constants.
const wgslNum = (n) => (Number.isInteger(n) ? n.toFixed(1) : String(n));
const wgslTable = (name, type, rows) => 'const ' + name + ' = array<' + type + ', ' + rows.length + '>('
  + rows.map((r) => type + '(' + r.map(wgslNum).join(', ') + ')').join(', ') + ');\n';
const W_DATED_TABLES = wgslTable('GWS_TABLE', 'vec3f', SATURN_STORMS.map((e) => e.slice(1)))
  + wgslTable('NDS_TABLE', 'vec4f', NEPTUNE_SPOTS.flatMap((e) => [e.slice(1, 5), e.slice(5, 9)]))
  + wgslTable('SEB_TABLE', 'vec4f', SEB_FADES)
  + wgslTable('SL9_TABLE', 'vec3f', SL9_IMPACTS.map((e) => e.slice(1)));
const W_BODY = W_LIB + W_RINGS + W_BIND + W_METEOR_TABLE + W_DATED_TABLES + /*wgsl*/`
struct VS { @builtin(position) p: vec4f, @location(0) @interpolate(flat) id: u32 };
struct FO { @location(0) col: vec4f, @builtin(frag_depth) d: f32 };

@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VS {
  var o: VS;
  let corner = vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - 1.0;
  o.p = projectQuad(B[ii].c.xyz, B[ii].c.w, 1.45, 0.002, corner);
  o.id = ii;
  return o;
}

struct Surf { alb: vec3f, emis: vec3f, bump: vec3f, spec: f32, cloud: f32, rough: f32, ao: f32 };

// Real planetary geography is given in degrees (latitude north, longitude east,
// in each body's IAU frame).
fn geoDir(latD: f32, lonD: f32) -> vec3f {
  let a = radians(latD); let o = radians(lonD);
  return vec3f(cos(a) * cos(o), cos(a) * sin(o), sin(a));
}
// Angular distance from a feature centre, in units of its radius.
fn geoDist(p: vec3f, latD: f32, lonD: f32, radD: f32) -> f32 {
  return length(p - geoDir(latD, lonD)) / radians(radD);
}
// Elliptical region (half-widths in degrees east-west and north-south).
fn geoRegion(p: vec3f, r: vec4f) -> f32 {
  let lat = asin(clamp(p.z, -1.0, 1.0));
  let lon = atan2(p.y, p.x);
  let d = vec2f(dlon(lon, radians(r.y)) * cos(radians(r.x)) / radians(r.z), (lat - radians(r.x)) / radians(r.w));
  return length(d);
}
// Distance (radians) from p to the great-circle segment a-b.
fn geoSegment(p: vec3f, a: vec3f, b: vec3f) -> f32 {
  let ab = b - a;
  let h = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-8), 0.0, 1.0);
  return length(p - normalize(a + ab * h));
}
// A named impact basin at its IAU coordinates: bowl, raised rim and an
// optional central peak, returned as a bump gradient (xyz) and the floor mask
// (w). depth is relative to the basin radius.
fn namedBasin(p: vec3f, latD: f32, lonD: f32, radD: f32, depth: f32, peak: f32) -> vec4f {
  let cc = geoDir(latD, lonD);
  let R = radians(radD);
  let v = p - cc;
  let d = length(v);
  if (d > R * 1.6) { return vec4f(0.0); }
  let dir = v / max(d, 1e-5);
  let w = R * 0.16;
  let bowl = select(0.0, 2.0 * d / (R * R) * depth * R * 0.6, d < R);
  let rim = -2.0 * (d - R) / (w * w) * exp(-sqr((d - R) / w)) * depth * R * 0.06;
  let pw = R * 0.12;
  let cpk = -2.0 * d / (pw * pw) * exp(-sqr(d / pw)) * peak * R * 0.05;
  return vec4f(dir * (bowl + rim + cpk), smoothstep(R, R * 0.8, d));
}
// Bright ejecta ray system around a young crater.
fn rayCrater(p: vec3f, c: vec3f, radius: f32, reach: f32, seed: f32, fp: f32) -> f32 {
  let d = length(p - c);
  if (d > reach * 1.6) { return 0.0; }
  let e1 = normalize(cross(c, vec3f(0.0, 0.0, 1.0)));
  let e2 = cross(c, e1);
  let az = atan2(dot(p, e2), dot(p, e1));
  let ring = vec3f(cos(az), sin(az), 0.0);
  let spokes = smoothstep(0.52, 0.80, fbmL(ring * 14.0 + seed + d * 0.9, 3, fp * 14.0 / max(d, 0.08)));
  let body = spokes * exp(-d / reach * 2.2) * smoothstep(radius * 1.2, radius * 3.0, d);
  let halo = exp(-sqr(d / (radius * 2.6))) * 0.65;
  let wall = exp(-sqr((d - radius) / max(radius * 0.28, fp))) * 0.8;
  let floorD = smoothstep(radius * 0.9, radius * 0.5, d) * 0.25;
  return body + halo + wall - floorD;
}

// City-light hubs: lat, lon (deg), radius (deg), weight ~ log(population).
const CITY_HUBS = array<vec4f, 118>(
  vec4f(51.5, -0.1, 1.9, 1.1),
  vec4f(48.86, 2.35, 1.8, 1.1),
  vec4f(51.4, 7.0, 1.8, 1.0),
  vec4f(52.1, 4.6, 1.4, 0.9),
  vec4f(50.85, 4.35, 1.1, 0.8),
  vec4f(52.5, 13.4, 1.4, 0.9),
  vec4f(53.55, 10.0, 1.1, 0.8),
  vec4f(48.14, 11.58, 1.1, 0.8),
  vec4f(50.1, 8.7, 1.1, 0.8),
  vec4f(45.46, 9.19, 1.6, 1.0),
  vec4f(41.9, 12.5, 1.2, 0.85),
  vec4f(40.85, 14.27, 1.0, 0.8),
  vec4f(40.42, -3.7, 1.4, 0.95),
  vec4f(41.39, 2.17, 1.2, 0.85),
  vec4f(38.72, -9.14, 1.0, 0.75),
  vec4f(48.2, 16.37, 1.1, 0.8),
  vec4f(47.5, 19.04, 1.0, 0.75),
  vec4f(52.23, 21.0, 1.1, 0.75),
  vec4f(50.08, 14.43, 0.9, 0.7),
  vec4f(37.98, 23.73, 1.1, 0.8),
  vec4f(41.0, 28.97, 1.7, 1.0),
  vec4f(39.93, 32.86, 1.1, 0.75),
  vec4f(55.75, 37.62, 2.0, 1.05),
  vec4f(59.93, 30.3, 1.3, 0.8),
  vec4f(50.45, 30.52, 1.1, 0.7),
  vec4f(59.33, 18.07, 0.9, 0.65),
  vec4f(53.48, -2.24, 1.3, 0.85),
  vec4f(30.04, 31.24, 2.0, 1.1),
  vec4f(35.7, 51.4, 1.8, 1.0),
  vec4f(24.7, 46.7, 1.6, 0.95),
  vec4f(25.2, 55.3, 1.5, 1.0),
  vec4f(33.3, 44.4, 1.3, 0.8),
  vec4f(32.08, 34.78, 1.2, 0.9),
  vec4f(6.5, 3.4, 1.6, 0.8),
  vec4f(-4.3, 15.3, 1.3, 0.45),
  vec4f(-26.2, 28.05, 1.6, 0.9),
  vec4f(-1.29, 36.82, 1.0, 0.5),
  vec4f(33.57, -7.59, 1.1, 0.75),
  vec4f(36.75, 3.06, 1.0, 0.7),
  vec4f(9.03, 38.74, 0.9, 0.45),
  vec4f(15.5, 32.56, 1.0, 0.5),
  vec4f(24.86, 67.0, 1.5, 0.85),
  vec4f(31.55, 74.34, 1.4, 0.85),
  vec4f(28.6, 77.2, 2.1, 1.1),
  vec4f(19.08, 72.88, 1.6, 1.0),
  vec4f(22.57, 88.36, 1.6, 0.95),
  vec4f(23.81, 90.41, 1.5, 0.85),
  vec4f(12.97, 77.59, 1.4, 0.9),
  vec4f(13.08, 80.27, 1.2, 0.85),
  vec4f(17.39, 78.49, 1.3, 0.85),
  vec4f(23.02, 72.57, 1.2, 0.8),
  vec4f(18.52, 73.86, 1.1, 0.8),
  vec4f(26.85, 80.95, 1.1, 0.7),
  vec4f(39.9, 116.4, 2.1, 1.15),
  vec4f(39.13, 117.2, 1.5, 1.0),
  vec4f(31.23, 121.47, 2.2, 1.2),
  vec4f(22.8, 113.6, 2.2, 1.2),
  vec4f(22.32, 114.17, 1.0, 1.0),
  vec4f(29.56, 106.55, 1.5, 0.9),
  vec4f(30.66, 104.06, 1.5, 0.95),
  vec4f(30.59, 114.3, 1.4, 0.95),
  vec4f(34.34, 108.94, 1.3, 0.85),
  vec4f(41.8, 123.43, 1.3, 0.85),
  vec4f(32.06, 118.8, 1.3, 0.95),
  vec4f(34.75, 113.62, 1.3, 0.85),
  vec4f(25.03, 121.56, 1.3, 1.0),
  vec4f(37.57, 126.98, 1.8, 1.15),
  vec4f(35.18, 129.08, 1.1, 0.9),
  vec4f(35.68, 139.69, 2.2, 1.25),
  vec4f(34.69, 135.5, 1.7, 1.1),
  vec4f(35.18, 136.9, 1.3, 1.0),
  vec4f(33.59, 130.4, 1.0, 0.85),
  vec4f(43.06, 141.35, 0.9, 0.75),
  vec4f(-6.2, 106.85, 1.8, 1.0),
  vec4f(-7.25, 112.75, 1.2, 0.85),
  vec4f(13.75, 100.5, 1.7, 1.0),
  vec4f(10.82, 106.63, 1.4, 0.9),
  vec4f(21.03, 105.85, 1.2, 0.8),
  vec4f(14.6, 120.98, 1.5, 0.9),
  vec4f(3.14, 101.69, 1.3, 0.9),
  vec4f(1.35, 103.82, 0.9, 1.0),
  vec4f(-33.87, 151.21, 1.4, 0.95),
  vec4f(-37.81, 144.96, 1.4, 0.9),
  vec4f(-27.47, 153.03, 1.0, 0.75),
  vec4f(-31.95, 115.86, 1.0, 0.75),
  vec4f(-36.85, 174.76, 0.8, 0.7),
  vec4f(40.71, -74.0, 2.2, 1.25),
  vec4f(42.36, -71.06, 1.4, 1.0),
  vec4f(39.95, -75.17, 1.3, 0.95),
  vec4f(38.9, -77.04, 1.3, 0.95),
  vec4f(41.88, -87.63, 1.8, 1.1),
  vec4f(42.33, -83.05, 1.3, 0.9),
  vec4f(43.65, -79.38, 1.4, 0.95),
  vec4f(45.5, -73.57, 1.2, 0.85),
  vec4f(33.75, -84.39, 1.5, 0.95),
  vec4f(25.76, -80.19, 1.4, 1.0),
  vec4f(29.76, -95.37, 1.6, 1.0),
  vec4f(32.78, -96.8, 1.6, 1.0),
  vec4f(34.05, -118.24, 2.0, 1.15),
  vec4f(37.77, -122.42, 1.4, 1.0),
  vec4f(47.61, -122.33, 1.2, 0.9),
  vec4f(33.45, -112.07, 1.3, 0.9),
  vec4f(39.74, -104.99, 1.1, 0.85),
  vec4f(44.98, -93.27, 1.1, 0.8),
  vec4f(38.63, -90.2, 1.1, 0.8),
  vec4f(19.43, -99.13, 1.8, 1.05),
  vec4f(20.67, -103.35, 1.2, 0.85),
  vec4f(25.69, -100.32, 1.2, 0.85),
  vec4f(4.71, -74.07, 1.3, 0.8),
  vec4f(-12.05, -77.04, 1.3, 0.8),
  vec4f(-33.45, -70.67, 1.3, 0.85),
  vec4f(-34.6, -58.38, 1.7, 1.0),
  vec4f(-23.55, -46.63, 2.0, 1.1),
  vec4f(-22.9, -43.17, 1.6, 1.0),
  vec4f(-19.92, -43.94, 1.2, 0.8),
  vec4f(-15.8, -47.88, 1.0, 0.75),
  vec4f(10.48, -66.9, 1.1, 0.75),
  vec4f(23.11, -82.37, 0.9, 0.55));
// Densely settled regions: lat, lon, half-width E-W, N-S (deg) + density.
const LIT_REGIONS = array<vec4f, 28>(
  vec4f(49, 8, 13, 7),
  vec4f(45, 10, 4, 2),
  vec4f(53, -1.5, 3, 3),
  vec4f(39, -80, 10, 6),
  vec4f(41, -88, 7, 4),
  vec4f(31, -95, 6, 4),
  vec4f(28, -81.5, 2, 3),
  vec4f(35.5, -119.5, 3, 4),
  vec4f(26, 82, 10, 3.5),
  vec4f(32, 116, 9, 8),
  vec4f(35.5, 137, 4, 2.5),
  vec4f(36.5, 127.5, 1.8, 2),
  vec4f(-7.2, 110, 6, 1.2),
  vec4f(27, 31.2, 0.7, 5),
  vec4f(30.8, 31, 1.6, 1),
  vec4f(31, 73.5, 4, 2),
  vec4f(23.8, 90, 2, 2),
  vec4f(-22.5, -46, 5, 3),
  vec4f(20, -100, 4, 2),
  vec4f(39.5, 30, 5, 2),
  vec4f(7, 5, 4, 2),
  vec4f(24, 121, 1, 1.5),
  vec4f(26, 51, 5, 2),
  vec4f(55.5, 38, 5, 3),
  vec4f(50, 22, 8, 4),
  vec4f(23, 113.5, 2, 1.5),
  vec4f(10, 77, 6, 7),
  vec4f(34, -6, 3, 2));
const LIT_DENSITY = array<f32, 28>(0.55, 0.6, 0.6, 0.5, 0.4, 0.35, 0.5, 0.4, 0.5, 0.55, 0.7, 0.6, 0.6, 0.7, 0.8, 0.45, 0.5, 0.4, 0.4, 0.35, 0.3, 0.6, 0.4, 0.25, 0.3, 0.7, 0.35, 0.3);

// Io's catalogued volcanoes (Galileo, Juno): lat, EAST lon, patera radius
// (deg), thermal power relative to Loki.
const IO_VENTS = array<vec4f, 24>(
  vec4f(13.0, 51.0, 4.0, 1.00), // Loki
  vec4f(-19.0, 105.0, 2.6, 0.70), // Pele
  vec4f(-2.0, -153.0, 1.6, 0.35), // Prometheus
  vec4f(63.0, -122.0, 2.2, 0.45), // Tvashtar
  vec4f(-45.0, -56.0, 1.6, 0.30), // Masubi
  vec4f(24.0, -114.0, 1.5, 0.40), // Amirani
  vec4f(-27.0, 150.0, 1.4, 0.30), // Marduk
  vec4f(-12.0, 117.0, 1.6, 0.35), // Pillan
  vec4f(-20.0, -160.0, 1.6, 0.25), // Culann
  vec4f(18.0, -173.0, 1.3, 0.25), // Zamama
  vec4f(-19.0, -141.0, 2.0, 0.30), // Tupan
  vec4f(-17.0, -37.0, 1.2, 0.30), // Kanehekili
  vec4f(-8.0, 35.0, 1.4, 0.15), // Ra
  vec4f(39.0, -133.0, 1.4, 0.30), // Thor
  vec4f(45.0, 24.0, 1.6, 0.40), // Surt
  vec4f(-4.0, -39.0, 1.6, 0.35), // Janus
  vec4f(16.0, -90.0, 2.0, 0.25), // Gish Bar
  vec4f(54.0, 58.0, 1.8, 0.20), // Dazhbog
  vec4f(30.0, 152.0, 1.2, 0.20), // Isum
  vec4f(17.0, 142.0, 1.1, 0.15), // Mulungu
  vec4f(-40.0, 88.0, 1.3, 0.15), // Babbar
  vec4f(25.0, -177.0, 1.1, 0.20), // Volund
  vec4f(-3.0, -80.0, 1.8, 0.15), // Hiiaka
  vec4f(-6.0, -98.0, 1.0, 0.15) // Sigurd
);
// Plume deposits: lat, east lon, ring radius (deg), 1 red sulphur / 2 white SO2.
const IO_RINGS = array<vec4f, 7>(
  vec4f(-19.0, 105.0, 22.0, 1.0),
  vec4f(-2.0, -153.0, 9.0, 2.0),
  vec4f(63.0, -122.0, 19.0, 1.0),
  vec4f(-45.0, -56.0, 8.0, 2.0),
  vec4f(24.0, -114.0, 6.0, 2.0),
  vec4f(18.0, -173.0, 5.0, 2.0),
  vec4f(39.0, -133.0, 7.0, 2.0));

fn earthA(p: vec3f, vObj: vec3f, sunObj: vec3f, fp: f32, oct: i32) -> Surf {
  var s: Surf;
  s.alb = vec3f(0.1); s.emis = vec3f(0.0); s.bump = vec3f(0.0); s.spec = 0.0; s.cloud = 0.0; s.rough = 0.16; s.ao = 1.0;
  let lat = asin(clamp(p.z, -1.0, 1.0));
  let lon = atan2(p.y, p.x);
  let uv = vec2f(lon / TAU + 0.5, 0.5 - lat / PI);
  let warp = (vec2f(fbm(p * 24.0, 3), fbm(p * 24.0 + 31.0, 3)) - 0.5) * 0.0020;
  let landMip = clamp(log2(max(fp * 326.0, 1.0)), 0.0, 10.0);
  let m = textureSampleLevel(tLand, sLand, uv + warp, landMip);
  // The mask is a 1:110m raster (~20 km/texel), so a magnified coastline is a
  // staircase of texels. Two octaves of shoreline noise, faded in only when the
  // footprint drops to a few texels, break it into a fractal edge on the spot.
  let coastZoom = 1.0 - smoothstep(0.4, 2.6, landMip);
  let coastDetail = (fbmL(p * 42.0 + 2.3, max(oct - 1, 2), fp * 42.0) - 0.5) * (0.055 + 0.20 * coastZoom)
    + (fbmL(p * 150.0 + 7.1, 2, fp * 150.0) - 0.5) * 0.14 * coastZoom;
  let land = smoothstep(0.47, 0.53, m.r + coastDetail);
  let relief = m.g;
  let shelfDist = m.b;
  let coast = m.a;
  let n = fbmL(p * 6.5 + 4.0, oct, fp * 8.0);
  let n2 = fbmL(p * 28.0 + 9.0, max(oct - 1, 2), fp * 28.0);
  let n3 = fbmL(p * 85.0 + 3.7, max(oct - 2, 2), fp * 85.0);
  let ridge = ridged(p * 18.0 + 3.0, max(oct - 1, 2), fp * 18.0);
  let alat = abs(lat);
  // Seasons from the date: snow cover and sea ice peak about six weeks after
  // the winter solstice (early February in the north).
  let winterN = cos(TAU * (U.misc.x - 34.0) / 365.2422);
  let winterHere = winterN * select(-1.0, 1.0, lat >= 0.0);
  let tropical = 1.0 - smoothstep(0.12, 0.36, alat);
  let temperate = smoothstep(0.30, 0.50, alat) * (1.0 - smoothstep(0.86, 1.10, alat));
  // Real deserts, rainforests and highlands (lat, lon, half-width E-W, N-S).
  let gp = normalize(p + (vec3f(fbmL(p * 7.0 + 21.0, 3, fp * 7.0), fbmL(p * 7.0 + 47.0, 3, fp * 7.0), fbmL(p * 7.0 + 73.0, 3, fp * 7.0)) - 0.5) * 0.16);
  let deserts = array<vec4f, 14>(
    vec4f(23.0, 9.0, 31.0, 11.5), vec4f(21.0, -8.0, 12.0, 9.0), vec4f(22.0, 47.0, 13.0, 11.0), vec4f(30.0, 60.0, 11.0, 8.0),
    vec4f(27.0, 71.0, 6.0, 5.0), vec4f(40.0, 61.0, 13.0, 7.0), vec4f(40.0, 84.0, 11.0, 5.5), vec4f(43.0, 104.0, 15.0, 6.0),
    vec4f(-24.0, 133.0, 17.0, 10.0), vec4f(-23.0, 18.0, 8.0, 8.0), vec4f(-24.0, -69.5, 3.0, 10.0), vec4f(-44.0, -69.0, 4.0, 8.0),
    vec4f(34.0, -113.0, 9.0, 8.0), vec4f(7.0, 46.0, 7.0, 6.0));
  let forests = array<vec4f, 8>(
    vec4f(-5.0, -63.0, 17.0, 11.0), vec4f(0.0, 21.0, 13.0, 8.0), vec4f(0.0, 113.0, 17.0, 9.0), vec4f(15.0, -87.0, 9.0, 6.0),
    vec4f(-6.0, 142.0, 11.0, 5.0), vec4f(18.0, 101.0, 9.0, 9.0), vec4f(36.0, -83.0, 10.0, 9.0), vec4f(24.0, 108.0, 11.0, 8.0));
  let highlands = array<vec4f, 9>(
    vec4f(33.0, 88.0, 15.0, 5.5), vec4f(-20.0, -68.0, 3.5, 12.0), vec4f(-38.0, -71.0, 2.5, 14.0), vec4f(-4.0, -77.0, 3.0, 11.0),
    vec4f(41.0, -110.0, 7.0, 11.0), vec4f(33.0, 52.0, 9.0, 5.0), vec4f(9.0, 39.0, 6.0, 6.0), vec4f(37.0, 71.0, 7.0, 4.0),
    vec4f(31.0, -4.0, 8.0, 3.0));
  var desert = 0.0;
  var rainforest = 0.0;
  var plateau = 0.0;
  if (land > 0.001) {
    for (var i = 0; i < 14; i++) { desert = max(desert, smoothstep(1.30, 0.62, geoRegion(gp, deserts[i]))); }
    for (var i = 0; i < 8; i++) { rainforest = max(rainforest, smoothstep(1.35, 0.55, geoRegion(gp, forests[i]))); }
    for (var i = 0; i < 9; i++) { plateau = max(plateau, smoothstep(1.30, 0.55, geoRegion(gp, highlands[i]))); }
  }
  let polar = smoothstep(1.20, 1.34, alat + (n - 0.5) * 0.14);
  // the pack advances ~7 deg equatorward in winter (Hudson Bay, Okhotsk,
  // the Antarctic ring) and retreats in late summer
  // Arctic decline (NSIDC): the September edge has retreated ~5 deg since
  // 1979 (-40 % area) and keeps going toward nearly ice-free summers around
  // mid-century; the winter pack shrinks far less, the Antarctic barely.
  let iceYr = 2000.0 + U.misc.x / 365.25;
  let arcticLoss = clamp((iceYr - 1979.0) / 41.0, 0.0, 1.0) * 0.085 + clamp((iceYr - 2020.0) / 40.0, 0.0, 1.0) * 0.10;
  let iceLat = alat + 0.12 * winterHere + select(0.0, 0.05, lat < 0.0)
    - select(0.0, arcticLoss * (0.25 + 0.75 * clamp01(0.5 - 0.5 * winterHere)), lat >= 0.0);
  let seaIce = smoothstep(1.28, 1.42, iceLat + (n - 0.5) * 0.14 + (n2 - 0.5) * 0.06);
  // Ocean: depth from the mask, a shelf ramp, sediment plumes near the coast and
  // a two-stage sea-ice cover (marginal ice with leads, then solid pack).
  let shelfMod = shelfDist * (0.65 + 0.7 * n);
  let shallow = 1.0 - smoothstep(0.02, 0.34, shelfMod);
  let deepMix = smoothstep(0.30, 0.72, n) * 0.62 + n2 * 0.38;
  let deepCol = mix(vec3f(0.0032, 0.0120, 0.0500), vec3f(0.0068, 0.0230, 0.0760), deepMix);
  var sea = mix(deepCol, vec3f(0.010, 0.056, 0.118), shallow * (1.0 - land) * 0.55);
  // Turbid coastal water: river plumes and resuspended sediment within a few
  // tens of kilometres of the shore.
  let turbid = (1.0 - smoothstep(0.08, 0.52, shelfDist)) * (1.0 - land);
  sea = mix(sea, vec3f(0.032, 0.095, 0.115), turbid * 0.16 * (0.55 + 0.9 * n2));
  let iceEdge = smoothstep(1.16, 1.31, iceLat + (n - 0.5) * 0.12);
  let leads = smoothstep(0.50, 0.80, n3);
  sea = mix(sea, vec3f(0.60, 0.70, 0.81), iceEdge * (1.0 - seaIce) * (0.32 + 0.60 * leads));
  sea = mix(sea, vec3f(0.74, 0.80, 0.87), seaIce * (0.86 + 0.14 * leads));
  // Land biomes: tropical rainforest, savanna and steppe, hot desert, temperate
  // forest, boreal taiga, tundra. Moisture is a noise proxy, the latitude
  // windows are the real Köppen bands; the mask relief decides bare rock and
  // the alpine snow line.
  let moisture = n2 * 0.50 + n3 * 0.30 + n * 0.20;
  var ground = mix(vec3f(0.030, 0.052, 0.018), vec3f(0.105, 0.118, 0.042), smoothstep(0.34, 0.66, moisture));
  let savanna = (1.0 - smoothstep(0.40, 0.62, moisture)) * (1.0 - smoothstep(0.70, 0.95, alat));
  ground = mix(ground, vec3f(0.185, 0.135, 0.055), savanna * 0.70);
  ground = mix(ground, mix(vec3f(0.012, 0.034, 0.010), vec3f(0.030, 0.062, 0.018), n3), rainforest * 0.94);
  // Boreal forest: a northern-hemisphere belt (Canada, Scandinavia, Siberia).
  let taiga = smoothstep(0.84, 0.96, lat + (n - 0.5) * 0.18) * (1.0 - smoothstep(1.14, 1.22, lat));
  ground = mix(ground, mix(vec3f(0.018, 0.033, 0.018), vec3f(0.050, 0.062, 0.032), n2), taiga * 0.92);
  ground = mix(ground, vec3f(0.150, 0.125, 0.085), smoothstep(1.15, 1.24, alat) * 0.90);
  let sand = mix(vec3f(0.50, 0.345, 0.165), vec3f(0.33, 0.180, 0.085), smoothstep(0.40, 0.68, n2 * 0.6 + n3 * 0.4));
  let outback = smoothstep(1.3, 0.6, geoRegion(gp, vec4f(-24.0, 133.0, 17.0, 10.0)));
  ground = mix(ground, mix(sand, vec3f(0.30, 0.105, 0.040), outback * 0.80), desert * 0.96);
  ground = mix(ground, vec3f(0.115, 0.082, 0.052), smoothstep(0.55, 0.78, n3 * 0.5 + ridge * 0.5) * desert * 0.55);
  ground = mix(ground, mix(vec3f(0.20, 0.140, 0.085), vec3f(0.105, 0.085, 0.060), ridge), plateau * 0.82);
  ground = mix(ground, vec3f(0.66, 0.69, 0.74), smoothstep(0.60, 0.82, ridge * 0.6 + n3 * 0.4) * plateau * 0.60);
  // Alpine snow: high ground stays white well below the polar circle.
  let alpine = smoothstep(0.74, 0.95, relief * (0.55 + 0.45 * ridge)) * smoothstep(0.22, 0.55, alat);
  // Seasonal vegetation: temperate forests and fields brown in winter and
  // are deepest green in high summer; the savanna greens in its wet season.
  let midLat = smoothstep(0.50, 0.72, alat) * (1.0 - smoothstep(1.05, 1.20, alat)) * (1.0 - desert) * (1.0 - rainforest);
  let dormant = clamp(winterHere, 0.0, 1.0) * midLat;
  ground = mix(ground, ground * vec3f(1.30, 1.02, 0.78) + vec3f(0.028, 0.014, 0.002), dormant * 0.65);
  ground = mix(ground, ground * vec3f(0.80, 1.12, 0.74), clamp(-winterHere, 0.0, 1.0) * midLat * 0.45);
  ground = mix(ground, ground * vec3f(0.78, 1.10, 0.70), savanna * tropical * clamp(-winterHere * 0.8 + 0.2, 0.0, 1.0) * 0.35);
  ground = mix(ground, vec3f(0.72, 0.76, 0.81), polar * 0.88 + alpine * 0.70);
  // Seasonal snow: in late winter the continents are white down to ~45 deg
  // (less on the mild Atlantic coasts); by August only the high Arctic is.
  let snowLine = mix(1.24, 0.80, clamp(winterHere * 0.5 + 0.5, 0.0, 1.0));
  let maritime = smoothstep(1.3, 0.6, geoRegion(gp, vec4f(50.0, 2.0, 14.0, 9.0))) * 0.10;
  let seasonalSnow = smoothstep(snowLine - 0.02, snowLine + 0.07, alat - maritime + (n2 - 0.5) * 0.10 + relief * 0.22)
    * (1.0 - desert * 0.85);
  // snow under the boreal forest canopy reads grey, on tundra and fields white
  let snowCol = mix(vec3f(0.76, 0.80, 0.85), vec3f(0.30, 0.33, 0.35), taiga * 0.75);
  ground = mix(ground, snowCol, seasonalSnow * 0.88);
  ground = mix(ground, vec3f(0.78, 0.82, 0.86), smoothstep(1.34, 1.46, alat + (n - 0.5) * 0.10));
  // Permanent ice sheets: Greenland and Antarctica.
  let greenland = smoothstep(1.15, 0.85, geoRegion(gp, vec4f(74.0, -41.0, 23.0, 13.0)));
  let antarctica = smoothstep(-1.09, -1.16, lat);
  ground = mix(ground, vec3f(0.80, 0.83, 0.88) * (0.92 + 0.12 * n3), max(greenland, antarctica));
  s.spec = (1.0 - land) * (1.0 - seaIce);
  // Clouds: elevated parallax deck, domain-warped cyclonic fronts, broken ITCZ
  // convection, wispy cirrus, and a matched directional ground shadow.
  let pPar = normalize(p + (vObj - p * dot(vObj, p)) * 0.0045);
  let ca = U.misc.x * 0.052 + U.cam.w * 0.0012;
  let cp = vec3f(cos(ca) * pPar.x - sin(ca) * pPar.y, sin(ca) * pPar.x + cos(ca) * pPar.y, pPar.z);
  let swirl1 = vec3f(fbmL(cp * 2.6 + 1.7, 3, fp * 2.6), fbmL(cp * 2.6 + 8.3, 3, fp * 2.6), fbmL(cp * 2.6 + 14.1, 2, fp * 2.6)) - 0.5;
  let cpw0 = normalize(cp + swirl1 * 0.34);
  let swirl2 = vec3f(fbmL(cpw0 * 6.4 + 4.2, 3, fp * 6.4), fbmL(cpw0 * 6.4 + 11.7, 3, fp * 6.4), 0.0) - 0.5;
  let cpw = normalize(cpw0 + swirl2 * 0.14);
  let cn = fbmL(cpw * 3.2 + vec3f(0.0, 0.0, 2.0), min(oct, 4), fp * 3.2);
  // Baroclinic eddies are 3-5x longer in longitude than in latitude: sampling
  // the same field with a compressed latitude axis stretches every front.
  let cn2 = fbmL(cpw * vec3f(9.0, 9.0, 15.0) + 5.0, min(max(oct - 1, 2), 3), fp * 15.0);
  let cn3 = fbmL(cpw * vec3f(27.0, 27.0, 40.0) + 1.3, 2, fp * 40.0);
  let wisp = ridged(cpw * vec3f(7.5, 7.5, 13.0) + 3.2, 3, fp * 13.0);
  // Broken convective ITCZ just north of the equator, the clear subtropical
  // belts at 25-30 deg, and the mid-latitude storm tracks at 50-60 deg.
  let itcz = exp(-sqr((lat - 0.10) / 0.15)) * 0.24 * smoothstep(0.26, 0.66, cn2);
  let storm = exp(-sqr((alat - 0.94) / 0.30)) * 0.27;
  let dryBelt = exp(-sqr((alat - 0.48) / 0.15)) * 0.23;
  let rawCloud = cn * 0.50 + cn2 * 0.34 + cn3 * 0.14 + wisp * 0.10 + itcz + storm - dryBelt;
  var cov = smoothstep(0.465, 0.715, rawCloud + 0.02);
  // tropical cyclones: log-spiral rain bands around a clear, calm eye
  for (var i = 0; i < 5; i++) {
    let h = hash33(vec3f(f32(i) * 3.71 + 1.0, 2.0, 5.0));
    let clon = (h.x - 0.5) * TAU + U.misc.x * 0.006 * (h.z - 0.5);
    let clat = select(-1.0, 1.0, h.y > 0.5) * (0.24 + 0.26 * h.z);
    // ragged, nearly round systems: a dense central overcast, a small eye and
    // diffuse feeder bands that wind clockwise south of the equator
    let dv = vec2f(dlon(lon, clon) * cos(clat), lat - clat) + swirl2.xy * 0.07;
    let rr = length(dv / vec2f(0.080, 0.068));
    if (rr < 1.7) {
      let hemi = select(-1.0, 1.0, clat > 0.0);
      let ang = atan2(dv.y, dv.x) * hemi;
      let bands = 0.5 + 0.5 * sin(ang * 2.0 + log(max(rr, 0.08)) * 6.0 + (cn2 - 0.5) * 5.0);
      let core = smoothstep(0.75, 0.25, rr);
      let eye = smoothstep(0.05, 0.11, rr);
      let cyc = max(core, bands * smoothstep(1.7, 0.45, rr) * 0.85) * eye * (0.70 + 0.60 * cn3);
      // tropical cyclones live over water and die soon after landfall
      cov = max(cov, clamp01(cyc * (1.0 - land)));
    }
  }
  let cn4 = fbmL(cpw * 70.0 + 2.0, 2, fp * 70.0);
  let cn5 = fbmL(cpw * 190.0 + 7.0, 2, fp * 190.0);
  let cn6 = fbmL(cpw * 540.0 + 11.0, 2, fp * 540.0);
  let cn7 = fbmL(cpw * 1500.0 + 19.0, 2, fp * 1500.0);
  // Erode the cloud edge with the finer octaves: real edges are ragged, the
  // core stays solid. The weight peaks at the 50% contour (cov(1-cov)*4).
  let edgeW = cov * (1.0 - cov) * 4.0;
  cov = clamp01(cov + (cn4 - 0.5) * 0.42 * edgeW + (cn5 - 0.5) * 0.26 * edgeW
    + (cn6 - 0.5) * 0.14 * edgeW + (cn7 - 0.5) * 0.08 * edgeW);
  // High, thin cirrus veils streaming off the jet streams and frontal cirrus
  // shields: much more translucent than the water-cloud deck below them.
  let cirLat = 0.30 + 0.70 * exp(-sqr((alat - 1.02) / 0.36));
  let cirrus = smoothstep(0.52, 0.88, wisp * 0.58 + cn2 * 0.42) * cirLat
    * (1.0 - smoothstep(0.45, 0.92, cov)) * 0.85;
  // Thin cloud is translucent, deep convection is nearly opaque. The finest
  // octaves also drive convective top relief, so an overcast field still reads
  // as cloud tops instead of a flat grey plate.
  let convTex = 0.86 + 0.32 * (cn4 - 0.5) + 0.18 * (cn5 - 0.5);
  s.cloud = clamp01((pow(cov, 1.15) * 0.92 + cirrus * 0.24) * convTex);
  // directional cloud shadow projected along the sun tangent onto the surface
  let sunTang = sunObj - p * dot(sunObj, p);
  let cpSh = normalize(cpw + sunTang * 0.0068);
  let cnSh = fbmL(cpSh * vec3f(3.2, 3.2, 5.2) + vec3f(0.0, 0.0, 2.0), min(oct, 3), fp * 3.2);
  let cn2Sh = fbmL(cpSh * vec3f(9.0, 9.0, 15.0) + 5.0, 2, fp * 15.0);
  let covSh = smoothstep(0.49, 0.71, cnSh * 0.50 + cn2Sh * 0.34 + cn3 * 0.14 + wisp * 0.10 + itcz + storm - dryBelt);
  let cloudShadow = clamp01(covSh * 0.70);
  let oceantex = fbmL(p * vec3f(260.0, 260.0, 190.0) + 17.0, 3, fp * 260.0);
  let seawave = ridged(p * vec3f(620.0, 620.0, 340.0) + 5.0, 2, fp * 620.0);
  // Sea-surface texture: plankton blooms and swell. Faded out once one pixel
  // covers many cells, so the open ocean stays a clean depth gradient.
  let seaTex = 1.0 - smoothstep(0.0006, 0.0045, fp);
  sea *= mix(1.0, 0.90 + 0.14 * oceantex + 0.10 * seawave, seaTex);
  s.cloud = clamp01(s.cloud);
  s.alb = mix(sea, ground, land) * (1.0 - cloudShadow * 0.44) * (1.0 - s.cloud * 0.14);
  if (land > 0.01 && relief > 0.01 && fp < 0.06) {
    let eps = max(fp * 1.4, 0.0015);
    let rX = ridged((p + vec3f(eps, 0.0, 0.0)) * 18.0 + 3.0, max(oct - 1, 2), fp * 18.0);
    let rY = ridged((p + vec3f(0.0, eps, 0.0)) * 18.0 + 3.0, max(oct - 1, 2), fp * 18.0);
    let rZ = ridged((p + vec3f(0.0, 0.0, eps)) * 18.0 + 3.0, max(oct - 1, 2), fp * 18.0);
    let bumpFade = smoothstep(0.06, 0.015, fp);
    s.bump = vec3f(rX - ridge, rY - ridge, rZ - ridge) * (relief * land * 0.056 * bumpFade / eps) * (1.0 - s.cloud * 0.85);
  }
  // Night-side city lights, after NASA's Black Marble: light follows people.
  // ~125 metropolitan areas weighted by population, the densely settled
  // regions between them (Europe, the eastern US, the Ganges plain, eastern
  // China, Japan, Java, the Nile), sparse towns elsewhere, and darkness over
  // deserts, rainforest, taiga and ice. Old sodium lamps glow orange, newer
  // LED districts whiter.
  let popLat = smoothstep(1.25, 0.95, alat);
  let onNight = dot(p, sunObj) < 0.14;
  var cityLights = 0.0;
  var lightTint = vec3f(1.0, 0.66, 0.30);
  if (onNight && land > 0.01 && popLat > 0.01) {
    let popP = warpP(p, 5.0, 0.060);
    let latD = degrees(lat);
    let lonD = degrees(lon);
    let cosLat = max(cos(lat), 0.2);
    var hubSum = 0.0;
    var coreSum = 0.0;
    for (var i = 0; i < 118; i++) {
      let h = CITY_HUBS[i];
      var dx = lonD - h.y;
      dx = dx - 360.0 * round(dx / 360.0);
      dx *= cosLat;
      let dy = latD - h.x;
      let d2 = (dx * dx + dy * dy) / (h.z * h.z);
      if (d2 < 9.0) {
        hubSum += exp(-d2 * 1.4) * h.w;
        coreSum += exp(-d2 * 9.0) * h.w;
      }
    }
    var settled = 0.0;
    for (var i = 0; i < 28; i++) {
      settled = max(settled, smoothstep(1.25, 0.55, geoRegion(popP, LIT_REGIONS[i])) * LIT_DENSITY[i]);
    }
    let hubCore = clamp01(coreSum * 0.85);
    let hubHalo = clamp01(hubSum);
    let urbanWeb = smoothstep(0.58, 0.86, fbmL(p * 190.0 + 13.0, 3, fp * 190.0));
    let urbanRoad = pow(smoothstep(0.76, 0.94, ridged(p * 340.0 + 7.0, 2, fp * 340.0)), 1.6);
    let urbanCluster = smoothstep(0.45, 0.82, fbmL(p * 260.0 + 3.1, 3, fp * 260.0));
    let pinDense = cityGrid(p, 260.0, fp, 0.34, 11.0) * 1.15
      + cityGrid(p + vec3f(0.41, 0.17, 0.63), 520.0, fp, 0.38, 29.0) * 0.95;
    let pinTowns = cityGrid(popP, 220.0, fp, 0.72, 47.0) * 1.35
      + cityGrid(p + vec3f(0.19, 0.53, 0.31), 460.0, fp, 0.78, 73.0) * 1.05;
    let metro = hubHalo * (pinDense * (0.55 + 0.65 * urbanWeb) + urbanRoad * 0.42)
      + hubCore * (pinDense * 0.75 + urbanCluster * 0.40);
    // empty lands stay dark: deserts, rainforest, the boreal and polar north
    let empty = max(max(desert * 0.92, rainforest * 0.85), smoothstep(0.95, 1.12, alat) * 0.85);
    let towns = pinTowns * (settled * 1.45 + 0.020 * smoothstep(0.30, 0.62, moisture));
    let sparks = cityGrid(p, 760.0, fp, 0.76, 91.0) * (clamp01(hubSum * 1.3) + settled) * 0.95;
    // Electric light by era: almost nothing before 1880 (gas and oil lamps
    // are invisible from orbit), cities then grow brighter through the 20th
    // century, and lit area still grows ~2 % a year (Kyba et al. 2017).
    // Small towns light up later than the metropolises.
    let eraY = 2000.0 + U.misc.x / 365.25;
    let metroEra = pow(smoothstep(1885.0, 1990.0, eraY), 2.5) * mix(0.82, 1.0, smoothstep(1990.0, 2025.0, eraY));
    let townEra = sqr(smoothstep(1915.0, 2010.0, eraY));
    cityLights = (metro * 0.88 * metroEra + (towns * 0.52 + sparks * 0.78) * townEra) * land * popLat * (1.0 - empty);
    let led = smoothstep(0.45, 0.75, fbmL(popP * 30.0 + 61.0, 2, fp * 30.0));
    lightTint = mix(vec3f(1.0, 0.60, 0.24), vec3f(0.96, 0.86, 0.70), led * 0.6);
  }
  // Polar aurora: a frayed oval curtain around the geomagnetic pole (IGRF
  // 2025 dipole: 80.8 N, 72.6 W; the southern oval is centred on the
  // antipode). The green 557.7 nm edge sits below the red 630 nm fringe, and
  // along the oval the emission breaks into field-aligned rays. Geomagnetic
  // activity comes in day-long spells: Kp is drawn per 1.5-day spell, storms
  // are commoner near solar maximum, and a strong storm pushes the oval from
  // 67 deg magnetic latitude down to ~50 (May 2024: Kp 9, aurora over Italy).
  let dipole = geoDir(80.8, -72.6);
  let magLat = asin(clamp(dot(p, dipole), -1.0, 1.0));
  let amLat = abs(magLat);
  let cycA = clamp(solarActivity(U.misc.x).x, 0.0, 1.6);
  let spell = floor(U.misc.x / 1.5);
  let hk = hash13(vec3f(spell, 3.7, 1.9));
  let gstorm = select(0.0, 3.5 + 2.0 * hash13(vec3f(spell, 8.1, 0.3)), hash13(vec3f(spell, 5.3, 2.2)) < 0.02 + 0.07 * cycA);
  let kp = clamp(1.0 + 3.2 * hk * hk * (0.6 + 0.8 * cycA) + gstorm, 0.0, 9.0);
  let magLon = atan2(dot(p, normalize(cross(dipole, vec3f(0.0, 0.0, 1.0)))), dot(p, normalize(cross(cross(dipole, vec3f(0.0, 0.0, 1.0)), dipole))));
  let aurLat = radians(67.5 - 1.9 * kp) + 0.035 * sin(magLon + 0.7) + 0.016 * sin(magLon * 3.0 + 2.1) + 0.035 * (wisp - 0.5);
  let aurD = amLat - aurLat;
  var aurEmit = vec3f(0.0);
  if (onNight && abs(aurD) < 0.14 + 0.012 * kp) {
    // the oval widens and brightens with activity; strong storms add the
    // deep-red 630 nm glow on its equatorward side
    let aurEdge = exp(-sqr(aurD / (0.026 + 0.004 * kp)));
    let aurRays = smoothstep(0.40, 0.86, fbm(vec3f(magLon * 26.0, amLat * 150.0, U.cam.w * 0.04), 3));
    let aurCurtain = smoothstep(0.30, 0.74, fbm(vec3f(magLon * 7.0 + U.cam.w * 0.03, amLat * 20.0, 3.1), 3));
    let aurCol = mix(vec3f(0.16, 1.0, 0.46), vec3f(0.90, 0.24, 0.30), smoothstep(-0.010 + 0.004 * kp, 0.045 + 0.006 * kp, aurD) * 0.9);
    let aurView = clamp(dot(normalize(p), vObj) * 0.92 + 0.08, 0.0, 1.0);
    let sar = vec3f(0.85, 0.10, 0.12) * exp(-sqr((aurD + 0.05 + 0.006 * kp) / 0.03)) * smoothstep(5.0, 8.0, kp) * 0.022;
    aurEmit = (aurCol * aurEdge * aurRays * aurCurtain * 0.58 + sar) * (0.55 + 0.11 * kp) * aurView;
  }
  // Lightning: ~45 flashes a second worldwide (LIS/OTD), three quarters of
  // them over land, crowded along the ITCZ, which follows the Sun north and
  // south through the year. Storm cells live a few minutes; inside one a
  // flash lights the cloud tops from below for a fraction of a second.
  var boltEmit = vec3f(0.0);
  if (onNight && s.cloud > 0.15) {
    let itcz = -0.13 * winterN;
    let tropic = exp(-sqr((lat - itcz) / 0.30)) + 0.35 * exp(-sqr((alat - 0.62) / 0.16)) * (1.0 - winterHere) * 0.5;
    let cellUV = vec2f(lon * max(cos(lat), 0.05), lat) / 0.045;
    let cell = floor(cellUV);
    let epoch = floor(U.cam.w / 150.0 + hash13(vec3f(cell, 3.0)));
    let storm = step(hash13(vec3f(cell, epoch)), tropic * mix(0.05, 0.22, land));
    if (storm > 0.0) {
      let h = hash13(vec3f(cell, epoch + 17.0));
      let centre = cell + 0.25 + 0.5 * vec2f(h, fract(h * 7.31));
      let d = length(cellUV - centre);
      let beat = fract(U.cam.w * (0.35 + 0.5 * h) + h * 11.0);
      let flash = exp(-beat * 30.0) + 0.6 * exp(-abs(beat - 0.12) * 45.0);
      // the cloud deck diffuses the flash into a soft glow
      // a lit cloud patch ~40 km across, well inside its 290 km cell, so the
      // glow never reaches the cell edge
      boltEmit = vec3f(0.80, 0.86, 1.0) * flash * exp(-d * d * 45.0) * 2.4
        * smoothstep(0.15, 0.75, s.cloud) / max(1.0 - 0.75 * s.cloud, 0.25);
    }
  }
  // Meteors at ~100 km, above the clouds. The rate follows the IMO shower
  // calendar by solar longitude (sporadic background ZHR ~8) and is highest
  // on the morning side, which faces the apex of Earth's orbital motion.
  var meteorEmit = vec3f(0.0);
  if (onNight) {
    let mUV = vec2f(lon * max(cos(lat), 0.05), lat) / 0.03;
    let mCell = floor(mUV);
    let mOff = hash13(vec3f(mCell, 11.0));
    let mClock = U.cam.w * 1.2 + mOff;
    let mEpoch = floor(mClock);
    let mRoll = hash13(vec3f(mCell, mEpoch + 31.0));
    let prog = fract(mClock) * 2.5;
    // cheap bound first (peak Geminid rate on the morning side): the shower
    // calendar is only evaluated in the few cells that could host a meteor
    if (prog < 1.0 && mRoll < 170.0 * 2.0e-5) {
      let mAnom = radians(357.529 + 0.98560028 * U.misc.x);
      // apparent solar longitude, referred to the J2000 equinox as IMO lists it
      let solLon = fract((280.46 + (0.9856474 - 0.0000382) * U.misc.x + 1.915 * sin(mAnom) + 0.020 * sin(2.0 * mAnom) - 0.0057) / 360.0) * 360.0;
      var zhr = 8.0;
      for (var i = 0; i < 8; i++) {
        let sh = METEOR_SHOWERS[i];
        let dl = (fract((solLon - sh.x) / 360.0 + 0.5) - 0.5) * 360.0;
        zhr += sh.y * exp(-sqr(dl / sh.z));
      }
      let apex = normalize(cross(sunObj, vec3f(0.0, 0.0, 1.0)));
      let morning = 0.30 + 0.70 * smoothstep(-0.6, 0.8, dot(p, apex));
      if (mRoll < zhr * 2.0e-5 * morning) {
        let h = hash33(vec3f(mCell, mEpoch));
        let start = mCell + 0.2 + 0.6 * h.xy;
        let ang = h.z * TAU;
        let dirM = vec2f(cos(ang), sin(ang));
        let len = 0.30 * prog;
        let rel = mUV - start;
        let along = clamp(dot(rel, dirM), 0.0, len);
        let pix = fp / 0.03;
        let w = max(0.012, pix * 0.8);
        let dm = length(rel - dirM * along);
        let head = exp(-sqr(length(rel - dirM * len) / w));
        let trail = exp(-sqr(dm / w)) * smoothstep(0.0, len + 1e-4, along);
        let fade = (1.0 - prog) * smoothstep(0.0, 0.08, prog);
        meteorEmit = vec3f(0.75, 1.0, 0.80) * (head * 1.6 + trail * 0.6) * fade * (0.012 / w) * 2.5
          / max(1.0 - 0.75 * s.cloud, 0.25);
      }
    }
  }
  s.emis = lightTint * cityLights + aurEmit + boltEmit + meteorEmit;
  if ((i32(U.origin.w + 0.5) & 2) != 0) { s.cloud = 0.0; }
  return s;
}
// Saturn's cloud deck. Zones and belts are a function of latitude only, taken
// from the Cassini nomenclature (EB, TZ, TropB, NTB, NPB ... at 10, 20, 30, 38,
// 47, 55, 65 and 75 degrees); the turbulence then displaces that latitude,
// which shears the boundaries into filaments. Colours are true-colour Cassini
// ISS: pale gold zones, warmer tan belts, a cooler grey polar hood.
fn saturnTint(a: f32) -> vec3f {
  // Zone/belt sequence in |latitude| following the Cassini nomenclature: EB,
  // TropB, TZ, STropB, STZ, NTB (STrB), NTZ and the polar hood. Values are
  // true-colour Cassini ISS I/F: pale butter zones, warmer ochre belts and a
  // cooler grey-blue polar hood.
  var c = mix(vec3f(0.845, 0.795, 0.655), vec3f(0.700, 0.620, 0.455), clamp((a - 0.130) / 0.030, 0.0, 1.0));
  c = mix(c, vec3f(0.632, 0.552, 0.404), clamp((a - 0.235) / 0.030, 0.0, 1.0));
  c = mix(c, vec3f(0.802, 0.752, 0.607), clamp((a - 0.332) / 0.036, 0.0, 1.0));
  c = mix(c, vec3f(0.676, 0.596, 0.447), clamp((a - 0.500) / 0.032, 0.0, 1.0));
  c = mix(c, vec3f(0.772, 0.727, 0.602), clamp((a - 0.642) / 0.034, 0.0, 1.0));
  c = mix(c, vec3f(0.624, 0.556, 0.422), clamp((a - 0.800) / 0.030, 0.0, 1.0));
  c = mix(c, vec3f(0.722, 0.692, 0.586), clamp((a - 0.958) / 0.036, 0.0, 1.0));
  c = mix(c, vec3f(0.582, 0.538, 0.452), clamp((a - 1.128) / 0.045, 0.0, 1.0));
  c = mix(c, vec3f(0.468, 0.504, 0.548), clamp((a - 1.298) / 0.080, 0.0, 1.0));
  // Thin darker collars at the strongest belt/zone boundaries (20, 30, 45 and
  // 65 N). Real belts are bounded by a dark rim, which is what makes their
  // edges read at true colour where the brightness step alone is subtle.
  let collars = exp(-sqr((a - 0.235) / 0.016)) + exp(-sqr((a - 0.332) / 0.016))
    + exp(-sqr((a - 0.500) / 0.014)) + exp(-sqr((a - 0.800) / 0.014));
  c *= 1.0 - 0.055 * min(collars, 1.0);
  // True-colour Saturn sits near I/F 0.5; pushing the disc to the top of the
  // tone curve is what used to flatten every band into white.
  return c * 0.80;
}

fn saturnBands(p: vec3f, seed: f32, fp: f32, oct: i32, viewMu: f32) -> vec3f {
  let lat = asin(clamp(p.z, -1.0, 1.0));
  let lon = atan2(p.y, p.x);
  let t = U.misc.x;
  // Twenty alternating jets, eastward at the equator. The displacement is
  // bounded (a sine of the simulated day) so time acceleration can never smear
  // the bands into pixel speckle however far the clock is pushed.
  let wind = 0.034 * sin(lat * 6.0) + 0.018 * sin(lat * 11.0 + 0.6) + 0.008 * sin(lat * 19.0 - 1.4);
  let lonA = lon - wind * sin(t * 0.011) - t * 0.00055;
  let cl = cos(lat);
  let sph = vec3f(cos(lonA) * cl, sin(lonA) * cl, sin(lat));
  let fpe = fp * 1.3 / max(viewMu, 0.12);
  // Three shear-aligned layers: a broad one that wobbles the band boundaries,
  // a filament layer stretched along the flow, and a finer streak layer. fbmL
  // drops any octave the pixel footprint cannot resolve.
  let meso = fbmL(sph * vec3f(5.0, 5.0, 13.0) + seed * 2.3, 4, fpe * 13.0);
  let turb = fbmL(sph * 4.0 + seed, min(oct, 5), fpe * 4.0);
  let fil = fbmC(sph * vec3f(5.0, 5.0, 17.0) + seed, clamp(oct, 4, 6), fpe * 17.0);
  let fil2 = fbmC(sph * vec3f(7.0, 7.0, 31.0) + seed * 1.9, 4, fpe * 31.0);
  // The finest layer only survives at close approach: sub-1000 km streaks that
  // decay to nothing once one pixel covers more than a couple of them.
  let fil3 = fbmC(sph * vec3f(10.0, 10.0, 56.0) + seed * 2.7, 4, fpe * 56.0);
  // Latitudinal displacement shears the band boundaries: the low-frequency
  // field keeps the edges fluid, the fine ones crinkle them into filaments.
  let latW = lat + (meso - 0.5) * 0.075 + (turb - 0.5) * 0.026
    + fil * 0.026 + fil2 * 0.016 + fil3 * 0.009;
  var c = saturnTint(abs(latW));
  // Bright/dark shoulders on either side of each jet boundary.
  c *= 1.0 + (smoothstep(0.34, 0.66, meso) - 0.5) * 0.09;
  // Filamentary streaks and the "straw" texture that fills the belts. Each
  // layer covers a different zoom range, so the deck keeps the same contrast
  // from the wide shot down to a few thousand kilometres. Belts carry more of
  // it than zones: that is what gives Saturn its washed-ochre band look.
  let beltLike = smoothstep(0.42, 0.72, abs(sin(abs(latW) * 9.0)));
  let tex = 1.0 + (0.22 * fil + 0.19 * fil2 + 0.15 * fil3 + 0.11 * (turb - 0.5)) * (0.6 + 0.6 * beltLike);
  c *= clamp(tex, 0.58, 1.42);
  let aa = clamp(1.0 - fpe * 60.0, 0.0, 1.0);
  let straw = smoothstep(0.30, 0.72, fbmL(sph * vec3f(9.0, 9.0, 44.0) + seed * 1.7, 4, fpe * 44.0));
  c = mix(c, c * 0.90, straw * 0.34 * beltLike * aa);
  // Northern ribbon wave: a dark, wavy jet near 46 N.
  let north = select(0.0, 1.0, lat > 0.0);
  let rib = exp(-sqr((abs(latW) - (0.800 + 0.026 * sin(lonA * 3.0 + turb * 6.0))) / 0.018));
  c = mix(c, vec3f(0.545, 0.545, 0.505), rib * 0.26 * north);
  // Dark ovals in the northern temperate belt and a few bright storm ovals.
  for (var i = 0; i < 5; i++) {
    let h = hash33(vec3f(f32(i) * 5.3, 3.0, 9.0));
    let dl = dlon(lonA, (h.x - 0.5) * TAU);
    let dv = length(vec2f(dl / 0.075, (latW - (0.610 + (h.y - 0.5) * 0.10)) / 0.028));
    c = mix(c, vec3f(0.500, 0.500, 0.478), clamp01(exp(-dv * dv)) * 0.32 * aa);
  }
  for (var i = 0; i < 4; i++) {
    let h = hash33(vec3f(f32(i) * 7.1 + 2.0, 5.0, 1.0));
    let dl = dlon(lonA, (h.x - 0.5) * TAU);
    let dv = length(vec2f(dl / 0.080, (latW + 0.390 + (h.y - 0.5) * 0.12) / 0.030));
    c = mix(c, vec3f(0.885, 0.868, 0.830), clamp01(exp(-dv * dv)) * 0.34 * smoothstep(0.45, 0.85, h.z) * aa);
  }
  // Great White Spots, Saturn's roughly 30-year storms (one per northern
  // summer): 1876 and 1933 equatorial, 1903 at 36 N, 1960 at 58 N, 1990 at
  // 12 N, 2010 at 35 N. Each erupts as a bright convective head, its wake is
  // sheared east until it rings the planet (~55 days in 2010), the head dies
  // after about eight months and the bright band it leaves fades over years.
  var gwsAge = -1.0;
  var gwsLat = 0.0;
  var gwsLon = 0.0;
  for (var k = 0; k < 6; k++) {
    let e = GWS_TABLE[k];
    if (t >= e.x) { gwsAge = t - e.x; gwsLat = e.y; gwsLon = e.z; }
  }
  if (gwsAge >= 0.0 && gwsAge < 2200.0) {
    let aaB = clamp(1.0 - fpe * 10.0, 0.0, 1.0);
    let headA = smoothstep(0.0, 8.0, gwsAge) * (1.0 - smoothstep(170.0, 250.0, gwsAge));
    let gwsD = length(vec2f(dlon(lonA, gwsLon) / 0.085, (latW - gwsLat) / 0.038));
    let gwsHead = clamp01(exp(-gwsD * gwsD));
    let reach = min(gwsAge * 0.113, TAU);
    let east = fract((lonA - gwsLon - 0.07) / TAU) * TAU;
    let wakeLon = select(smoothstep(0.0, 0.30, east) * (1.0 - smoothstep(reach * 0.75, reach, east)), 1.0, reach >= TAU);
    let wakeA = smoothstep(2.0, 15.0, gwsAge) * (1.0 - smoothstep(200.0, 320.0, gwsAge));
    let gwsWake = exp(-sqr((latW - gwsLat + 0.015) / 0.048)) * wakeLon * wakeA;
    let bandA = smoothstep(150.0, 260.0, gwsAge) * (1.0 - smoothstep(300.0, 2200.0, gwsAge));
    let gwsBand = exp(-sqr((latW - gwsLat) / 0.070)) * bandA;
    c = mix(c, vec3f(1.000, 0.990, 0.960), gwsHead * headA * 0.90 * aa);
    c = mix(c, vec3f(0.965, 0.955, 0.920), clamp01(gwsWake * (0.25 + 1.10 * smoothstep(0.30, 0.70, turb))) * 0.70 * aaB);
    c = mix(c, vec3f(0.930, 0.920, 0.890), gwsBand * 0.30 * aaB);
  }
  // North polar hexagon (76 N): in true colour it is a faint change of hue and
  // a thin brighter jet, not a decal. The centre holds the polar hurricane.
  if (lat > 1.10) {
    let rHex = length(p.xy);
    let a6 = abs(fract((lon + U.misc.x * 0.02) / TAU * 6.0) - 0.5) * (PI / 3.0);
    let hexR = 0.238 / max(cos(a6), 0.55);
    let jet = exp(-sqr((rHex - hexR) / 0.013));
    let inside = smoothstep(hexR + 0.030, hexR - 0.015, rHex);
    let eye = exp(-sqr(rHex / 0.048));
    let wall = exp(-sqr((rHex - 0.082) / 0.017));
    c = mix(c, vec3f(0.520, 0.560, 0.585), inside * 0.14);
    c = mix(c, vec3f(0.660, 0.665, 0.600), jet * 0.22);
    c = mix(c, vec3f(0.545, 0.585, 0.600), wall * 0.18);
    c = mix(c, vec3f(0.395, 0.430, 0.470), eye * 0.30);
  }
  // South polar vortex: an eyewall ring inside a sheared cyclone, no hexagon.
  if (lat < -1.10) {
    let rc = length(p.xy);
    let eye = exp(-sqr(rc / 0.058));
    let wall = exp(-sqr((rc - 0.100) / 0.024));
    let rings = sin(rc * 46.0 + lon * 2.0) * 0.5 + 0.5;
    c = mix(c, vec3f(0.520, 0.552, 0.575), wall * 0.16 + rings * eye * 0.07);
    c = mix(c, vec3f(0.400, 0.432, 0.468), eye * 0.34);
  }
  return c;
}

// Gaussian weight of a named Jupiter belt or zone: centre c (radians of
// planetographic latitude) and half-width w. Named bands keep NEB, SEB, NTB
// and STB at the latitudes the spacecraft measured instead of the sine grid.
fn bandW(lat: f32, c: f32, w: f32) -> f32 {
  let d = (lat - c) / w;
  return exp(-d * d);
}

fn gasBands(p: vec3f, kind: u32, seed: f32, fp: f32, oct: i32, viewMu: f32, sunZ: f32) -> vec3f {
  let lat = asin(clamp(p.z, -1.0, 1.0));
  let lon = atan2(p.y, p.x);
  let t = U.misc.x;
  // Zonal wind profile: alternating east-west jets with bounded shear so noise
  // never aliases into pixel speckle even decades past J2000 (t = 9500+ days).
  var jetN = 7.0;
  var jetAmp = 0.08;
  var calm = 0.25;
  if (kind == 6u) { jetN = 15.0; jetAmp = 0.24; calm = 1.0; }
  else if (kind == 7u) { jetN = 9.0; jetAmp = 0.14; calm = 1.0; }
  else if (kind == 8u) { calm = 0.42; }
  // Neptune drives the fastest winds in the solar system (up to 2100 km/h).
  // The jets shear the cloud tops into ~20 deg belts and zones; the methane
  // deck is thin, so the albedo contrast stays weak even though the velocity
  // shear across a belt edge is the largest of any planet.
  else if (kind == 9u) { jetN = 16.0; jetAmp = 0.19; calm = 0.58; }
  let windPhase = sin(t * 0.015 + U.cam.w * 0.015) * jetAmp;
  let lonA = lon - sin(lat * jetN) * windPhase - t * 0.00035;
  let cl = cos(lat);
  let sph = vec3f(cos(lonA) * cl, sin(lonA) * cl, sin(lat));
  let fpe = fp * 1.5 / max(viewMu, 0.12);
  let turbLow = fbmL(sph * 2.8 + seed, 3, fpe * 2.8);
  let turb = fbmL(sph * 3.0 + seed, min(oct, 4), fpe * 3.0);
  let turb2 = fbmL(sph * 7.5 + seed * 1.7, 3, fpe * 7.5);
  let meso = fbmL(sph * vec3f(5.0, 5.0, 15.0) + seed * 2.3, 3, fpe * 15.0);
  // Smooth fluid Kelvin-Helmholtz shear waves along belt/zone jet boundaries (low-octave warp avoids speckle)
  let warp = fbmL(sph * 2.4 + seed * 1.9, 3, fpe * 2.4) - 0.5;
  let shear = abs(cos(lat * jetN));
  let kh = select(0.0, (sin(lonA * 10.0 + turbLow * 6.0) * 0.014 + sin(lonA * 21.0 - turbLow * 5.0 + lat * 6.0) * 0.007) * shear, kind == 6u);
  let latW = lat + warp * 0.060 * calm + (turbLow - 0.5) * 0.055 * calm + kh;
  let bands = jetN;
  let ph = latW * bands + 0.44 * sin(latW * bands * 0.52 + 1.7);
  // analytic band antialiasing: fade the stripe toward its mean where one pixel
  // spans an appreciable fraction of a cycle (planet limb / grazing view)
  let aa = clamp(1.0 - fpe * bands * 0.55, 0.0, 1.0);
  let s0 = sin(ph) * 0.5 + 0.5;
  let s1 = sin(ph * 2.17 + 1.1) * 0.5 + 0.5;
  let b0 = mix(0.5, s0, aa);
  let b1 = mix(0.5, s1, aa);
  let zone = smoothstep(0.16, 0.84, b0);
  var c: vec3f;
  if (kind == 6u) {
    // Jupiter is built from named zonal bands pinned by the zonal wind jets:
    // dark ochre belts (NEB, SEB, NTB, STB, NNTB, SSTB) separated by bright
    // cream zones (EZ, NTrZ, STrZ). Each band is a Gaussian in planetographic
    // latitude, so the morphology stays recognisable at any phase.
    // The GRS drifts westward in System III: JUPOS puts it at System II
    // 79 W in Dec 2025, moving +15.5 deg/yr, and System III runs 0.266 deg/day
    // ahead of System II, so ~0.31 deg/day (Simon et al. 2024: 0.32). The band
    // pattern is carried with it; the GRS sits at lonF = -0.68.
    let lonF = lon + fract((0.0053833 * t - 1.82372) / TAU) * TAU;
    let neb = bandW(latW, 0.210, 0.088);   // North Equatorial Belt, 12 N
    // SEB fades and revivals: every few years the South Equatorial Belt turns
    // white over a few months (the GRS then stands alone in a pale band) and
    // revives in a violent outbreak whose dark front spreads east and west
    // from one longitude until it rings the planet in about two months.
    var sebFade = 0.0;
    var revFront = 0.0;
    for (var k = 0; k < 3; k++) {
      let e = SEB_TABLE[k];
      let fade = smoothstep(e.x, e.y, t) * e.w;
      if (fade > 0.0 && t < e.z + 140.0) {
        let reach = max(t - e.z, 0.0) * 0.055;
        let off = abs(dlon(lonF, 0.9 + f32(k) * 2.1));
        let back = select(smoothstep(reach + 0.25, reach - 0.25, off), 1.0, reach > PI + 0.3);
        sebFade = fade * (1.0 - back * smoothstep(e.z, e.z + 10.0, t));
        revFront = exp(-sqr((off - reach) / 0.30)) * step(e.z, t) * (1.0 - smoothstep(e.z + 70.0, e.z + 120.0, t)) * e.w;
      }
    }
    let sebRaw = bandW(latW, -0.230, 0.092);
    let seb = sebRaw * (1.0 - 0.85 * sebFade);  // South Equatorial Belt, 13 S
    let ntb = bandW(latW, 0.405, 0.055);   // North Temperate Belt, 23 N
    let stb = bandW(latW, -0.415, 0.052);  // South Temperate Belt, 24 S
    let nntb = bandW(latW, 0.650, 0.028);  // North North Temperate Belt, 37 N
    let sstb = bandW(latW, -0.655, 0.028); // South South Temperate Belt, 37 S
    let eb = bandW(latW, 0.0, 0.019);      // equatorial band on the equator itself
    let ntrz = bandW(latW, 0.320, 0.060);  // bright North Tropical Zone
    let strz = bandW(latW, -0.330, 0.058); // bright South Tropical Zone (GRS home)
    let ez = bandW(latW, 0.055, 0.080);    // Equatorial Zone cream
    // Contrast fades with the pixel footprint and near the limb, where a pixel
    // spans many bands: the deck then reads as its zonal mean, not as moire.
    let jb = clamp(1.0 - fpe * 11.0, 0.0, 1.0);
    let jaa = clamp(1.0 - fpe * 24.0, 0.0, 1.0);
    let belt = clamp01(neb + seb * 0.94 + ntb * 0.74 + stb * 0.72
      + nntb * 0.50 + sstb * 0.50 + eb * 0.26);
    // Subsidence tears the belt edges into filaments, so the belt opacity is
    // itself turbulent: that is what keeps the boundaries from looking airbrushed.
    let belts = clamp01(belt * (0.80 + 0.46 * turb) + (turbLow - 0.5) * 0.26);
    // Zonal shear pulls the belt edges into thin filaments that run along the
    // jets: the detail field is stretched in longitude so it streaks, never mottles.
    let fil = fbmL(sph * vec3f(4.5, 4.5, 26.0) + seed * 1.4, min(oct, 3), fpe * 26.0);
    let beltsF = clamp01(belts + (fil - 0.5) * 0.42 + (turb2 - 0.5) * 0.20);
    // Strands: the belts are not solid, they are bundles of filaments that
    // separate and rejoin, which is what gives the deck its hand-painted look.
    let strand = smoothstep(0.30, 0.78, fil * 0.62 + turb * 0.38);
    let beltN = mix(0.5, beltsF * (0.80 + 0.40 * strand), jb);
    // Zone cream brightens toward the middle of each zone; belt ochre is warm in
    // the NEB and ruddier, greyer in the SEB (the ammonia-free deck shows through).
    let zonC = mix(vec3f(0.600, 0.562, 0.478), vec3f(0.805, 0.768, 0.690), smoothstep(0.30, 0.74, turb2));
    let beltC = mix(vec3f(0.372, 0.202, 0.098), vec3f(0.572, 0.352, 0.188), turb2);
    let sebW = clamp01(seb - neb) * (1.0 - clamp01(strz * 0.6));
    c = mix(zonC, mix(beltC, vec3f(0.360, 0.190, 0.115), sebW * 0.75), beltN);
    // The NEB is the most opaque belt: rust-red core, and the EZ keeps its own
    // bright cream that flattens the belts right on the equator.
    c = mix(c, vec3f(0.385, 0.190, 0.095), pow(clamp01(neb), 1.5) * (0.62 + 0.50 * turb2));
    c = mix(c, mix(vec3f(0.780, 0.750, 0.675), vec3f(0.870, 0.845, 0.780), turb2), clamp01(ez) * 0.50);
    // The tropical zones either side of the NEB/SEB are the brightest cream on
    // the disc, which is what makes the belts read as belts.
    c = mix(c, vec3f(0.870, 0.845, 0.780), clamp01(ntrz + strz * 0.8) * 0.28);
    // Belt/zone shoulders: each jet boundary has a bright plume on the zone side
    // and a dark filament on the belt side (the classic "curly" edge).
    let fringe = smoothstep(0.34, 0.70, 0.5 - abs(beltN - 0.5) + (turb - 0.5) * 0.55);
    c = mix(c, c * 0.90 + vec3f(0.050, 0.033, 0.019), fringe * 0.34);
    c = mix(c, c * 1.06 + vec3f(0.020, 0.016, 0.010), smoothstep(0.52, 0.80, turb2) * 0.20);
    // Shoemaker-Levy 9 (July 1994): black impact scars at 44 S, each a dark
    // core with a crescent of ejecta to the south-east, smeared by the zonal
    // winds into a dark band that lasted well into 1995.
    if (t > -1995.0 && t < -1300.0) {
      var scar = 0.0;
      for (var k = 0; k < 12; k++) {
        let e = SL9_TABLE[k];
        let age = t - e.x;
        if (age < 0.0) { continue; }
        let r0 = 0.045 * e.z;
        let dl = dlon(lon, e.y - age * 0.0009);
        let dy = (lat + 0.77) / r0;
        let dx = dl * cos(lat) / (r0 * (1.0 + age * 0.06));
        let rr = length(vec2f(dx, dy));
        let core = exp(-rr * rr * 2.0);
        let crescent = exp(-sqr((rr - 1.9) / 0.45)) * smoothstep(0.2, -0.8, dy) * smoothstep(-0.4, 0.6, dx);
        scar = max(scar, (core + crescent * 0.6 * exp(-age / 12.0)) * exp(-age / 160.0) * smoothstep(0.0, 0.05, age));
      }
      let sl9Band = exp(-sqr((lat + 0.77) / 0.040)) * smoothstep(-1975.0, -1900.0, t) * (1.0 - smoothstep(-1700.0, -1350.0, t))
        * (0.55 + 0.45 * smoothstep(0.3, 0.7, turb));
      c = mix(c, vec3f(0.085, 0.060, 0.050), clamp01(scar * 1.2) * jb + sl9Band * 0.60 * jb);
    }
    // revival outbreak: dark turbulent columns with bright convective plumes
    if (revFront > 0.0) {
      let rv = clamp01(sebRaw * 1.4) * revFront * jaa;
      c = mix(c, vec3f(0.300, 0.165, 0.090), rv * smoothstep(0.35, 0.70, turb) * 0.85);
      c = mix(c, vec3f(0.950, 0.930, 0.880), rv * smoothstep(0.70, 0.90, turb2) * 0.70);
    }
    // One high-frequency field carries the small eddies, festoons and the GRS
    // wake, so the extra noise cost stays at a single evaluation.
    let fine = fbmL(sph * vec3f(11.0, 11.0, 34.0) + seed * 3.1, min(oct, 3), fpe * 34.0);
    // Equatorial festoons: blue-grey plumes dipping south out of the EZ into the
    // NEB, and the dark hot spots that sit between them.
    let festPh = sin(lonF * 8.0 + turbLow * 5.0) * 0.5 + 0.5;
    let fest = smoothstep(0.52, 0.90, festPh * (0.40 + 0.85 * fine)) * bandW(latW, 0.075, 0.052);
    c = mix(c, vec3f(0.300, 0.350, 0.415), fest * 0.60 * jaa);
    let hot = smoothstep(0.62, 0.90, fine) * bandW(latW, 0.140, 0.030);
    c = mix(c, vec3f(0.255, 0.235, 0.220), hot * 0.45 * jaa);
    // Brown barges (NEB, 15 N): dark elongated cyclones with a pale rim.
    for (var i = 0; i < 4; i++) {
      let h = hash33(vec3f(f32(i) * 5.3, 1.0, 8.0));
      let bl = vec2f(dlon(lonF, (h.x - 0.5) * TAU), latW - (0.195 + (h.y - 0.5) * 0.055));
      let bd = length(bl / vec2f(0.050, 0.020));
      let shore = exp(-sqr((bd - 1.15) / 0.30));
      c = mix(c, vec3f(0.800, 0.700, 0.560), shore * 0.30 * jaa);
      c = mix(c, vec3f(0.265, 0.150, 0.090), clamp01(exp(-bd * bd)) * 0.62 * jaa);
    }
    // Great Red Spot: an anticyclone at 22 S with a sharp edge, a pale high-cloud
    // collar, a crimson spiral of aerosol inside it and a turbulent wake that
    // trails west. The longitude still carries the measured westward drift.
    // It has been shrinking for 150 years (Simon et al. 2018, JUPOS): ~40 000
    // km long in the 1880s, 23 300 km at Voyager (1979), 16 350 km in 2017 and
    // ~14 000 km in 2024, while its north-south extent changed little, so it
    // is turning from an oval into a circle.
    let gdx = dlon(lonF, -0.68);
    let gdy = latW + 0.385;
    // beyond the last measurement (2025) the size is held, not extrapolated
    let yr = min(2000.0 + t / 365.25, 2025.0);
    let grsW = min(select(16350.0 - 335.0 * (yr - 2017.0), 16350.0 + 183.0 * (2017.0 - yr), yr < 2017.0), 42000.0);
    let grsH = min(select(10600.0 - 60.0 * (yr - 2017.0), 10600.0 + 45.0 * (2017.0 - yr), yr < 2017.0), 17000.0);
    let ge = length(vec2f(gdx / (grsW / 132580.0), gdy / (grsH / 136000.0)));
    let grs = smoothstep(1.02, 0.86, ge);
    let collar = exp(-sqr((ge - 1.16) / 0.20)) * (1.0 - grs);
    let ang = atan2(gdy * 2.1, gdx) + 3.4 * exp(-ge * 1.05);
    let spiral = fbmL(vec3f(cos(ang) * ge * 3.4, sin(ang) * ge * 3.4, ge * 5.0) + 3.0, oct, fpe * 5.0);
    // Fine anticyclonic filaments wrapping the spiral, resolved only when the
    // footprint can carry them: a flyby of the GRS must read as a swirling
    // storm, not a smooth pastel oval.
    let grsFineMask = clamp(1.0 - fpe * 60.0, 0.0, 1.0);
    var grsFil = 0.0;
    if (grsFineMask > 0.0) {
      let a2 = ang * 2.0 + ge * 9.0;
      grsFil = fbmC(vec3f(cos(a2) * ge * 14.0, sin(a2) * ge * 14.0, ge * 20.0) + 7.0, 3, fpe * 20.0) * grsFineMask;
    }
    let spiralV = clamp01(spiral + grsFil * 0.55);
    let hollow = exp(-ge * ge * 4.0) * smoothstep(0.55, 0.90, spiral);
    let wakeT = smoothstep(0.06, 0.30, -gdx) * (1.0 - smoothstep(0.55, 1.55, -gdx));
    let wake = wakeT * exp(-sqr(gdy / 0.095));
    c = mix(c, vec3f(0.930, 0.900, 0.840), clamp01(collar) * 0.62);
    c = mix(c, vec3f(0.440, 0.255, 0.150), clamp01(wake) * (0.30 + 0.45 * fine) * jaa);
    c = mix(c, vec3f(0.905, 0.865, 0.790), clamp01(wake * smoothstep(0.58, 0.92, fine)) * 0.42 * jaa);
    c = mix(c, mix(vec3f(0.600, 0.285, 0.155), vec3f(0.770, 0.480, 0.300), spiralV), clamp01(grs));
    c = mix(c, vec3f(0.540, 0.240, 0.135), hollow * grs * 0.55);
    // Oval BA (the "red spot junior" at 33 S) and its history: the three
    // white ovals FA, BC and DE formed in 1939-40, BC and DE merged in 1998,
    // the result swallowed FA in 2000 to make Oval BA, which turned red in
    // late 2005.
    let ovalYr = 2000.0 + t / 365.25;
    let baRed = smoothstep(2005.75, 2006.15, ovalYr);
    let ovalsOn = smoothstep(1939.3, 1940.3, ovalYr);
    for (var k = 0; k < 3; k++) {
      let alive = select(select(select(1.0, step(ovalYr, 1998.2), k == 2), step(ovalYr, 2000.2), k == 1), 1.0, k == 0) * ovalsOn;
      if (alive <= 0.0) { continue; }
      let baE = length(vec2f(dlon(lonF, -1.90 + f32(k) * 1.05) / 0.085, (latW + 0.575) / 0.048));
      let ba = smoothstep(1.05, 0.80, baE) + exp(-sqr((baE - 1.18) / 0.26)) * 0.45;
      let red = select(0.0, baRed, k == 0);
      c = mix(c, mix(vec3f(0.900, 0.865, 0.790), vec3f(0.795, 0.585, 0.470), red), clamp01(ba) * 0.80 * jaa * alive);
      c = mix(c, mix(vec3f(0.960, 0.940, 0.890), vec3f(0.910, 0.800, 0.660), red), smoothstep(0.85, 0.35, baE) * 0.55 * jaa * alive);
    }
    for (var i = 0; i < 8; i++) {
      let h = hash33(vec3f(f32(i) + 2.0, 7.0, 3.0));
      let sl = vec2f(dlon(lonF, (h.x - 0.5) * TAU), latW + 0.415 + (h.y - 0.5) * 0.16);
      let dd = length(sl / vec2f(0.105, 0.026));
      let core = exp(-dd * dd);
      let rim = exp(-sqr((dd - 1.25) / 0.35));
      c = mix(c, vec3f(0.700, 0.640, 0.560), rim * 0.28 * jaa);
      c = mix(c, vec3f(0.965, 0.945, 0.895), clamp01(core) * (0.55 + 0.40 * h.z) * jaa);
    }
    // White ovals also dot the NTB, and small anticyclones brighten the NTrZ.
    for (var i = 0; i < 5; i++) {
      let h = hash33(vec3f(f32(i) * 3.7 + 11.0, 4.0, 6.0));
      let sl = vec2f(dlon(lonF, (h.x - 0.5) * TAU), latW - 0.395 - (h.y - 0.5) * 0.10);
      let dd = length(sl / vec2f(0.075, 0.024));
      c = mix(c, vec3f(0.955, 0.935, 0.885), clamp01(exp(-dd * dd)) * (0.35 + 0.45 * h.z) * jaa);
    }
    // Polar hoods: the deck is bluer, darker and hazed near both poles, and the
    // circumpolar cyclones imaged by Juno sit around a central polar vortex.
    let cap = smoothstep(0.92, 1.32, abs(latW));
    c = mix(c, mix(vec3f(0.400, 0.430, 0.440), vec3f(0.500, 0.520, 0.500), turb2), cap * 0.72);
    if (abs(lat) > 1.02) {
      let rp = length(p.xy);
      let eye = exp(-sqr(rp / 0.050));
      let wall = exp(-sqr((rp - 0.105) / 0.026));
      let nC = select(5.0, 8.0, lat > 0.0);
      let az = atan2(p.y, p.x) / TAU * nC + 0.25;
      let tang = abs(fract(az) - 0.5) * TAU / nC * max(rp, 0.05);
      let cyc = exp(-sqr(length(vec2f(tang, rp - 0.150)) / 0.055));
      c = mix(c, vec3f(0.330, 0.370, 0.385), wall * 0.45);
      c = mix(c, vec3f(0.245, 0.278, 0.300), clamp01(eye * 0.60 + cyc * 0.55));
    }
    // Fine deck grain: the last octave of cloud texture, faded by the pixel
    // footprint so a distant or limb-on Jupiter stays smooth instead of moire.
    let grain = fbmL(sph * vec3f(7.5, 7.5, 58.0) + seed * 4.4, min(oct, 3), fpe * 58.0);
    c *= 0.955 + (grain - 0.5) * 0.19 * jaa;
    // Display grade: the jovian deck sits well below the saturation knee of the
    // tone curve. Pulling it down and re-saturating keeps the belts rust rather
    // than washing them to cream once the highlights are compressed.
    c *= 0.86;
    c = mix(vec3f(dot(c, vec3f(0.30, 0.55, 0.15))), c, 1.38);
    // The belts are not the same colour as the zones: push the NEB/SEB toward
    // a deeper rust without turning the cream zones pink.
    c *= 1.0 - 0.10 * clamp01(beltN) * (1.0 - turb2 * 0.35);
  } else if (kind == 8u) {
    // True colour (Irwin et al. 2024): a pale greenish cyan with very faint
    // banding and a brighter, whiter polar hood over the sunlit pole. The hood
    // follows the season: Voyager saw it in the south (1986), Hubble watched
    // it fade by the 2007 equinox and grow in the north towards 2028.
    c = vec3f(0.355, 0.600, 0.645);
    c *= 1.0 + 0.030 * (zone - 0.5);
    let latH = lat * select(-1.0, 1.0, sunZ >= 0.0);
    let hoodA = smoothstep(0.08, 0.55, abs(sunZ));
    c = mix(c, vec3f(0.520, 0.695, 0.720), smoothstep(0.62, 1.30, latH) * 0.70 * hoodA);
    c = mix(c, vec3f(0.430, 0.665, 0.700), exp(-sqr((latH - 0.74) / 0.07)) * 0.40 * hoodA);
    c = mix(c, vec3f(0.315, 0.555, 0.620), exp(-sqr(lat / 0.22)) * 0.22);
  } else {
    // Neptune is the opposite of Jupiter: one thin methane deck and no ammonia
    // chemistry, so the scene albedo is low (V-band geometric albedo ~0.29) and
    // the belts differ from the zones by a factor of two, not a factor of four.
    // A deep palette also keeps the disc off the top of the tone curve, where
    // the band contrast would otherwise be compressed into a flat blue.
    let belt = vec3f(0.026, 0.068, 0.170);
    let zon = vec3f(0.080, 0.152, 0.305);
    // The shared band fade is tuned for Jupiter's 15 belts and is inflated by
    // the grazing view factor, so it would erase 20 deg belts well inside the
    // limb. Bands get their own gentler fade, and the large ovals a footprint
    // fade of their own: they are 10x coarser than a band cycle.
    let aaN = clamp(1.0 - fpe * 2.2, 0.0, 1.0);
    let aaS = clamp(1.0 - fp * 9.0, 0.0, 1.0);
    // Wind-torn cells: a large-scale longitudinal noise breaks the perfectly
    // periodic zebra into belts of unequal width, as Voyager saw them.
    let cells = fbmL(sph * vec3f(2.3, 2.3, 6.5) + seed * 1.6, 3, fpe * 6.5);
    let zoneN = clamp01(mix(0.5, s0, aaN) * 0.80 + (cells - 0.5) * 0.55 + 0.06);
    c = mix(belt, zon, zoneN * 0.58 + 0.30);
    c = mix(c, vec3f(0.030, 0.082, 0.196), exp(-sqr(lat / 0.26)) * 0.30);
    c = mix(c, vec3f(0.115, 0.196, 0.348), exp(-sqr((lat + 0.62) / 0.13)) * 0.26);
    let lonF = lon - 0.0004 * t; // dark spots drift westward at ~1 deg/day
    // Neptune's dark spots are short-lived: Voyager's Great Dark Spot (1988-94,
    // 22 S, 13 000 x 6 600 km) had gone when Hubble looked in 1994, NGDS-32
    // followed in the north (1994-96), then SDS-2015 and NDS-2018. Outside the
    // observed years a spot is drawn for some ~4.5-year epochs from a hash.
    var spA = 0.0;
    var sp = vec4f(-0.32, -1.85, 0.235, 0.100);
    var spComp = 1.0;
    for (var k = 0; k < 4; k++) {
      let e0 = NDS_TABLE[k * 2];
      let e1 = NDS_TABLE[k * 2 + 1];
      let f = smoothstep(e0.x, e0.x + 120.0, t) * (1.0 - smoothstep(e0.y - 200.0, e0.y, t));
      if (f > spA) { spA = f; sp = vec4f(e0.z, e0.w + e1.z * t, e1.x, e1.y); spComp = e1.w; }
    }
    if (t < -4600.0 || t > 8400.0) {
      let ep = t / 1650.0;
      let h = hash33(vec3f(floor(ep), 3.1, 7.7));
      if (h.z < 0.55) {
        spA = smoothstep(0.05, 0.15, fract(ep)) * (1.0 - smoothstep(0.80, 0.95, fract(ep)));
        let a = 0.13 + 0.10 * fract(h.y * 13.0);
        sp = vec4f(select(-1.0, 1.0, h.x > 0.5) * (0.30 + 0.30 * h.y), fract(h.x * 7.0) * TAU + 0.0004 * t, a, a * 0.45);
        spComp = 0.5 + 0.5 * fract(h.z * 11.0);
      }
    }
    let pole = select(-1.0, 1.0, sp.x > 0.0);
    // a dark core inside a slightly darker rim, wrapped by bright methane cirrus
    let gdx = dlon(lon, sp.y);
    let gdy = lat - sp.x;
    let ge = length(vec2f(gdx / sp.z, gdy / sp.w));
    let ds = exp(-ge * ge * 1.55) * spA;
    let rimG = exp(-sqr((ge - 1.05) / 0.22)) * spA;
    let rim = smoothstep(0.30, 0.72, turb2) * 0.55 + 0.45;
    // the companion cirrus is a bright, thin east-west band hugging the poleward rim
    let companion = exp(-sqr(length(vec2f(dlon(lon, sp.y + 0.64 * sp.z) / (0.87 * sp.z), (lat - sp.x - pole * 1.15 * sp.w) / (0.21 * sp.w)))))
      * (0.55 + 0.45 * smoothstep(0.30, 0.72, fbmL(p * vec3f(9.0, 9.0, 34.0) + 5.0, 3, fpe * 34.0))) * spA * spComp;
    let cirrE = exp(-sqr(length(vec2f(dlon(lon, sp.y + 1.9 * sp.z) / (0.55 * sp.z), (lat - sp.x - pole * 0.8 * sp.w) / (0.16 * sp.w))))) * spA * spComp;
    // A broad southern dark belt makes the hemisphere readable at moderate
    // distance even when no discrete spot is in view.
    let southBelt = exp(-sqr((lat + 0.34) / 0.105));
    c = mix(c, vec3f(0.006, 0.018, 0.055), southBelt * 0.32 * aaS);
    c = mix(c, vec3f(0.0025, 0.008, 0.038), clamp01(ds * 1.08) * aaS);
    c = mix(c, c * 0.72 + vec3f(0.003, 0.006, 0.010), rimG * rim * 0.48 * aaS);
    c = mix(c, vec3f(0.46, 0.52, 0.60), clamp01((companion + cirrE * 0.7) * 0.92) * aaS);
    // small dark ovals in the temperate belts and bright white ovals between them
    for (var i = 0; i < 4; i++) {
      let h = hash33(vec3f(f32(i) * 5.7 + 1.0, 4.0, 2.0));
      let dv = length(vec2f(dlon(lonF, (h.x - 0.5) * TAU) / 0.075, (lat + 0.66 - (h.y - 0.5) * 0.10) / 0.028));
      c = mix(c, vec3f(0.018, 0.044, 0.118), clamp01(exp(-dv * dv)) * 0.34 * aaS);
    }
    // Neptune's bright clouds track the solar cycle two years late (Chavez et
    // al. 2023): plentiful near maximum, almost gone around 2019-2022.
    let cloudAct = 0.25 + 0.85 * clamp(solarActivity(t - 730.0).x, 0.0, 1.2);
    for (var i = 0; i < 5; i++) {
      let h = hash33(vec3f(f32(i) * 7.3 + 2.0, 6.0, 1.0));
      let dv = length(vec2f(dlon(lonF, (h.x - 0.5) * TAU) / 0.085, (lat + 0.44 + (h.y - 0.5) * 0.11) / 0.026));
      c = mix(c, vec3f(0.380, 0.420, 0.470), clamp01(exp(-dv * dv)) * 0.42 * smoothstep(0.35, 0.70, h.z) * aaS * min(cloudAct, 1.0));
    }
    // wind-sheared methane cirrus streaks: long, thin and confined to mid latitudes
    let cirrus = smoothstep(0.52, 0.86, fbmL(p * vec3f(6.0, 6.0, 40.0) + 2.0, oct, fpe * 40.0))
      * smoothstep(0.10, 0.50, abs(lat)) * (1.0 - smoothstep(0.85, 1.20, abs(lat)));
    c = mix(c, vec3f(0.360, 0.400, 0.455), cirrus * 0.55 * calm * cloudAct);
    // Fine convective cells and small bright cirrus: the methane deck is thin,
    // so the resolvable clouds are small, high and hand-shaped by the shear.
    let fine = fbmL(p * vec3f(9.0, 9.0, 54.0) + 11.0, max(oct - 1, 2), fpe * 54.0);
    let fleck = smoothstep(0.62, 0.90, fine) * smoothstep(0.06, 0.45, abs(lat)) * (1.0 - smoothstep(1.05, 1.35, abs(lat)));
    c = mix(c, vec3f(0.300, 0.352, 0.410), fleck * 0.55 * calm * cloudAct);
    c *= 0.94 + 0.10 * fine;
    // dark polar hoods with a narrow bright collar at their equatorward edge
    c = mix(c, vec3f(0.034, 0.084, 0.205), smoothstep(1.05, 1.45, abs(lat)) * 0.45);
    c = mix(c, vec3f(0.130, 0.212, 0.345), exp(-sqr((abs(lat) - 1.03) / 0.050)) * 0.24);
    // Methane haze: absorption clears the red along a long slant path, so the
    // grazing limb and the highest cloud tops go pale cyan-blue.
    c = mix(c, vec3f(0.165, 0.275, 0.470), pow(max(1.0 - viewMu, 1e-6), 4.0) * 0.42);
  }
  // silky zonal streaks and smooth turbulent shear filaments (no grainy speckle)
  let streak = fbmL(sph * vec3f(6.0, 6.0, 22.0) + seed, 3, fpe * 22.0);
  c *= 0.95 + (0.055 * streak + 0.08 * (meso - 0.5) + 0.05 * (turb2 - 0.5)) * calm;
  // Close-range micro-turbulence. The orbit-scale bands are deliberately
  // smooth, but a flyby must reveal the small eddies, curled filaments and
  // ammonia pop-up wisps that make a gas-giant deck read as fluid.
  let microMask = clamp(1.0 - fpe * 42.0, 0.0, 1.0);
  if (microMask > 0.0) {
    let micro = fbmC(sph * vec3f(13.0, 13.0, 48.0) + seed * 5.3, 4, fpe * 48.0);
    let micro2 = fbmC(sph * vec3f(27.0, 27.0, 86.0) + seed * 7.1, 3, fpe * 86.0);
    let micro3 = fbmC(sph * vec3f(55.0, 55.0, 170.0) + seed * 9.2, 3, fpe * 170.0);
    c *= 1.0 + (micro * 0.24 + micro2 * 0.16 + micro3 * 0.11) * microMask;
    if (kind == 6u || kind == 7u) {
      let jupMask = clamp(1.0 - fpe * 140.0, 0.0, 1.0);
      if (jupMask > 0.0) {
        let jCurl = sph + vec3f(micro, micro2, -micro) * 0.016;
        let m4 = fbmC(jCurl * vec3f(140.0, 140.0, 420.0) + seed * 11.3, 3, fpe * 420.0);
        let m5 = fbmC(jCurl * vec3f(360.0, 360.0, 1050.0) + seed * 15.7, 3, fpe * 1050.0);
        let m6 = fbmC(jCurl * vec3f(900.0, 900.0, 2600.0) + seed * 21.1, 2, fpe * 2600.0);
        c *= 1.0 + (m4 * 0.26 + m5 * 0.20 + m6 * 0.14) * jupMask;
        let wispBright = smoothstep(0.12, 0.38, m4 + m5 * 0.6) * jupMask;
        let wispDark = smoothstep(-0.10, -0.36, m4 - m5 * 0.5) * jupMask;
        c = mix(c, c * 1.24 + vec3f(0.06, 0.05, 0.035), wispBright * 0.45 * calm);
        c = mix(c, c * 0.72, wispDark * 0.42 * calm);
      }
    }
  }
  let fineAA = clamp(1.0 - fpe * 28.0, 0.0, 1.0);
  let eddy = fbmL(sph * vec3f(5.5, 5.5, 24.0) + seed * 1.7, 3, fpe * 24.0);
  c = mix(c, c * 1.07 + vec3f(0.018, 0.013, 0.008), smoothstep(0.54, 0.82, eddy) * 0.22 * calm * fineAA);
  c = mix(c, c * 0.94, smoothstep(0.32, 0.10, eddy) * 0.14 * calm * fineAA);
  // polar hoods (Saturn's is cooler and fainter)
  let cap = smoothstep(1.12, 1.46, abs(lat));
  var capCol = mix(vec3f(0.40, 0.475, 0.555), vec3f(0.49, 0.53, 0.55), cap);
  var capA = select(0.20, 0.13, kind == 7u);
  if (kind == 9u) {
    // Neptune's hoods are methane-blue, not ammonia-grey, and darker than the
    // bright collar that rings them.
    capCol = mix(vec3f(0.034, 0.082, 0.200), vec3f(0.052, 0.112, 0.245), cap);
    capA = 0.48;
  }
  c = mix(c, capCol, cap * capA);
  if (kind == 9u) {
    // Voyager's published deep blue was contrast-stretched; in true colour
    // Neptune is only a little bluer and darker than Uranus.
    c = max(vec3f(0.205, 0.405, 0.605) + (c - vec3f(0.055, 0.115, 0.250)) * vec3f(0.85, 0.95, 1.0), vec3f(0.03));
  } else if (kind == 6u) {
    // keep the cream zones below the shoulder of the tone curve so the belts
    // read with their real contrast
    c = max(mix(vec3f(dot(c, vec3f(0.30, 0.55, 0.15))), c, 0.94), vec3f(0.0));
    c = max((vec3f(0.50, 0.40, 0.30) + (c - vec3f(0.56, 0.46, 0.35)) * 1.14) * 0.86, vec3f(0.03));
    // belts are tan to brown in true colour rather than orange-red
    c = mix(c, vec3f(dot(c, vec3f(0.30, 0.55, 0.15))) * vec3f(1.12, 0.98, 0.80), 0.22);
  }
  return c;
}
/**
 * Hyperion's sponge: pits packed edge to edge. Each Voronoi cell holds a
 * round bowl, t = F1 / mean(F1, F2) running from 0 at its centre to 1 where
 * it meets its neighbours, so the floors are round and the sharp rims form
 * where bowls intersect. Returns the height gradient (xyz, radial units) and
 * the normalised distance t (w).
 */
fn spongePits(p: vec3f, cell: f32, seed: f32, depth: f32) -> vec4f {
  let q = p * cell;
  let base = floor(q);
  var f1 = 9.0; var f2 = 9.0;
  var c1 = vec3f(0.0); var c2 = vec3f(0.0);
  for (var z = -1; z <= 1; z++) {
    for (var y = -1; y <= 1; y++) {
      for (var x = -1; x <= 1; x++) {
        let id = base + vec3f(f32(x), f32(y), f32(z));
        let c = id + 0.1 + 0.8 * hash33(id + seed);
        let d = length(q - c);
        if (d < f1) { f2 = f1; c2 = c1; f1 = d; c1 = c; }
        else if (d < f2) { f2 = d; c2 = c; }
      }
    }
  }
  let m = max(0.5 * (f1 + f2), 1e-4);
  let t = clamp(f1 / m, 0.0, 1.0);
  let g1 = (q - c1) / max(f1, 1e-4);
  let g2 = (q - c2) / max(f2, 1e-4);
  let gt = (g1 * m - f1 * 0.5 * (g1 + g2)) / (m * m);
  // Flat floor, steep walls, sharp rim: h = smoothstep(0.25, 1, t).
  let u = clamp((t - 0.25) / 0.75, 0.0, 1.0);
  let dh = 6.0 * u * (1.0 - u) / 0.75;
  return vec4f(dh * gt * depth, t);
}

fn surf(p: vec3f, vObj: vec3f, sunObj: vec3f, kind: u32, seed: f32, fp: f32, oct: i32) -> Surf {
  var s: Surf;
  s.alb = vec3f(0.5); s.emis = vec3f(0.0); s.bump = vec3f(0.0); s.spec = 0.0; s.cloud = 0.0; s.rough = 0.5; s.ao = 1.0;
  if (kind == 3u) { return earthA(p, vObj, sunObj, fp, oct); }
  if (kind == 7u) {
    s.alb = saturnBands(p, seed, fp, oct, abs(dot(p, vObj)));
    // Seasonal colour (Cassini ISS 2004-2017): the winter hemisphere, in the
    // ring shadow and starved of ultraviolet, loses its photochemical haze and
    // turns azure at mid and high latitudes; the summer side stays gold.
    let latS = asin(clamp(p.z, -1.0, 1.0));
    let winter = clamp(-sunObj.z * sign(latS) / 0.40, 0.0, 1.0);
    let blueBand = smoothstep(0.42, 0.85, abs(latS)) * (1.0 - smoothstep(1.28, 1.45, abs(latS)));
    let lumS = dot(s.alb, vec3f(0.30, 0.55, 0.15));
    s.alb = mix(s.alb, lumS * vec3f(0.66, 0.95, 1.45), winter * blueBand * 0.70);
    // Saturn's aurora is an ultraviolet phenomenon: only a whisper of cold cyan
    // survives in true colour, hugging the 77 deg oval.
    let alat = abs(asin(clamp(p.z, -1.0, 1.0)));
    let lon = atan2(p.y, p.x);
    let oval = exp(-sqr((alat - 1.355) / 0.030));
    let wave = smoothstep(0.42, 0.88, fbm(vec3f(lon * 4.5 + U.cam.w * 0.06, alat * 16.0, seed), 3));
    s.emis = vec3f(0.24, 0.62, 0.85) * oval * wave * 0.045;
    return s;
  }
  if (kind == 6u || kind == 8u || kind == 9u) {
    s.alb = gasBands(p, kind, seed, fp, oct, abs(dot(p, vObj)), sunObj.z);
    if (kind == 6u) {
      let alat = abs(asin(clamp(p.z, -1.0, 1.0)));
      let lon = atan2(p.y, p.x);
      let oval = exp(-sqr((alat - 1.32) / 0.055));
      let wave = smoothstep(0.42, 0.84, fbm(vec3f(lon * 3.5 + U.cam.w * 0.06, alat * 12.0, seed), 3));
      s.emis = vec3f(0.22, 0.56, 1.0) * oval * wave * 0.070;
      // Lightning (Juno MWR/SRU): deep water-cloud storms flash mostly
      // poleward of 40 deg, more often in the north, plus convective plumes
      // in the belts; each cell glows through the overlying haze.
      if (dot(p, sunObj) < 0.05) {
        let lat = asin(clamp(p.z, -1.0, 1.0));
        let zone = smoothstep(0.62, 0.85, alat) * select(0.55, 1.0, lat > 0.0) + 0.35 * exp(-sqr((alat - 0.30) / 0.06));
        let cellUV = vec2f(lon * max(cos(lat), 0.05), lat) / 0.035;
        let cell = floor(cellUV);
        let epoch = floor(U.cam.w / 90.0 + hash13(vec3f(cell, 5.0)));
        if (hash13(vec3f(cell, epoch + 2.0)) < zone * 0.05) {
          let h = hash13(vec3f(cell, epoch + 23.0));
          let d = length(cellUV - (cell + 0.3 + 0.4 * vec2f(h, fract(h * 5.7))));
          let beat = fract(U.cam.w * (0.25 + 0.4 * h) + h * 9.0);
          let flash = exp(-beat * 22.0) + 0.5 * exp(-abs(beat - 0.15) * 40.0);
          // Window smoothly inside the cell so flashes never clip at square cell edges.
          s.emis += vec3f(0.78, 0.86, 1.0) * flash * exp(-d * d * 50.0) * smoothstep(0.30, 0.12, d) * 0.65;
        }
      }
    }
    if (kind == 9u) {
      // Neptune's aurora (HST 2011) sits on the 55-70 deg ovals and is patchy
      // and mostly ultraviolet, so true colour keeps only a cold green-blue
      // shimmer over the night hemisphere.
      let alat = abs(asin(clamp(p.z, -1.0, 1.0)));
      let lon = atan2(p.y, p.x);
      let oval = exp(-sqr((alat - 1.09) / 0.085));
      let wave = smoothstep(0.44, 0.86, fbm(vec3f(lon * 5.0 + U.cam.w * 0.05, alat * 14.0, seed), 3));
      s.emis = vec3f(0.18, 0.55, 1.0) * oval * wave * 0.040;
    }
    return s;
  }
  if (kind == 2u) {
    // Venus seen from above is an unbroken 20 km H2SO4 aerosol deck, not a gas
    // giant: the visible continuum is nearly featureless (geometric albedo
    // 0.65-0.75, cream to pale ochre). Super-rotation, the ultraviolet "Y",
    // the polar hoods and the gravity waves are all particle-size / cloud-top
    // altitude effects, so in true colour they only modulate the deck by a few
    // percent. Anything stronger would read as Jupiter banding.
    let t = U.misc.x;
    // retrograde super-rotation: 4.2 days at the cloud top, with the measured
    // Rigid super-rotation + bounded equator-to-pole shear so large simDays
    // never wind the cloud noise hundreds of turns into horizontal scanlines.
    let zz = clamp(p.z, -1.0, 1.0);
    let ca = -(TAU / 4.2) * t + sin(t * 0.02 + U.cam.w * 0.04) * 0.45 * zz * zz;
    let q = vec3f(cos(ca) * p.x - sin(ca) * p.y, sin(ca) * p.x + cos(ca) * p.y, p.z);
    let lat = asin(zz);
    let lon = atan2(q.y, q.x);
    // Cloud streaks are gently sheared along longitude without extreme Z
    // stretching so the disk never shows horizontal scanline bands.
    let aaS = clamp(1.0 - fp * 5.2, 0.0, 1.0);
    let aaF = clamp(1.0 - fp * 10.5, 0.0, 1.0);
    let mott = fbmL(q * vec3f(2.4, 2.4, 3.4) + seed, 3, fp * 3.4);
    let big = fbmL(q * vec3f(1.3, 1.3, 2.0) + seed * 0.7, 2, fp * 2.0);
    let streak = fbmL(q * vec3f(3.6, 3.6, 5.2) + seed * 1.7, 3, fp * 5.2);
    let fine = fbmL(q * vec3f(7.5, 7.5, 10.5) + seed * 2.3, max(oct - 1, 2), fp * 10.5);
    var c = vec3f(0.778, 0.716, 0.562);
    c *= 0.938 + 0.100 * (big - 0.5) + 0.175 * (mott - 0.5)
      + 0.110 * (streak - 0.5) * (0.35 + 0.65 * aaS) + 0.055 * (fine - 0.5) * aaF;
    // the UV "Y": a dark equatorial hood whose two arms trail poleward along the
    // shear. It is a 10-20% feature in the ultraviolet and a ~3% one in the
    // visible continuum, so it is only a faint grey-warm bruise here.
    let lonS = lon + 2.4 * lat;
    let stem = exp(-sqr(dlon(lonS, 0.0) / 0.85)) * exp(-sqr(lat / 0.34));
    let arm = exp(-sqr((abs(lat) - 0.98) / 0.42)) * smoothstep(0.30, 0.95, cos(dlon(lonS, 0.55)));
    c = mix(c, vec3f(0.735, 0.685, 0.565), clamp01(stem + arm * 0.8) * 0.68);
    // Subtle domain-warped cloud-top ripples instead of periodic scanlines.
    let wave = (fbmL(q * vec3f(5.5, 5.5, 9.0) + seed * 2.9, 2, fp * 9.0) - 0.5)
      * smoothstep(0.95, 0.10, abs(lat));
    c *= 1.0 + 0.012 * wave * aaF;
    // polar hoods: a darker, warmer cap with a bright circumpolar collar around
    // the cold vortex that sits over each pole
    let rho = length(q.xy);
    let polar = smoothstep(0.70, 1.0, abs(zz));
    // the circumpolar collar is the edge of the vortex's cloud clearing: keep it
    // ragged, otherwise it closes into a drawn circle when seen from above
    let ragged = smoothstep(0.22, 0.86, fbmL(q * 6.0 + seed * 3.1, 2, fp * 6.0));
    let rhoJ = rho + (ragged - 0.5) * 0.30;
    let hood = polar * (1.0 - smoothstep(0.0, 0.60, rhoJ));
    let collar = exp(-sqr((rhoJ - 0.32) / 0.12)) * polar * (0.20 + 0.80 * ragged);
    c = mix(c, vec3f(0.694, 0.602, 0.442), hood * 0.62);
    c = mix(c, vec3f(0.858, 0.798, 0.638), collar * 0.34);
    // the last few degrees of grazing view are pure limb haze: forward-scattered
    // light from the 90 bar column above the cloud tops floods the pixels and
    // erases the residual contrast
    let muV = clamp(abs(dot(p, vObj)), 0.0, 1.0);
    c = mix(c, vec3f(0.832, 0.778, 0.642), pow(max(1.0 - muV, 1e-6), 3.0) * 0.45);
    // Venus' visible cloud deck is nearly featureless. A tiny dark procedural
    // knot read as a black speck on the disc at moderate distance; clamp the
    // continuum so the deck never collapses to a hole-like spot.
    c = max(c, vec3f(0.54, 0.49, 0.40));
    s.alb = c; return s;
  }
  if (kind == 11u) {
    // Io: pale sulphur plains, grey-white SO2 frost near the equator, browner
    // poles, dark paterae and the large pyroclastic rings of Pele (red) and
    // Prometheus (white). East longitudes; 0 faces Jupiter.
    let pw = warpP(p, 4.2, 0.14);
    let n = fbmL(pw * 3.8 + seed, oct, fp * 3.8);
    let n2 = fbmL(pw * 11.5 + seed * 2.1, max(oct - 1, 2), fp * 11.5);
    let n3 = fbmL(p * 28.0 + seed * 4.3, max(oct - 2, 2), fp * 28.0);
    let frost = smoothstep(0.50, 0.68, fbmL(pw * 5.2 + 12.4, 4, fp * 5.2)) * (1.0 - smoothstep(0.35, 0.75, abs(p.z)));
    let sulphur = smoothstep(0.48, 0.68, fbmL(pw * 2.9 + 8.0, 4, fp * 2.9));
    let cal = craters(pw, 6.5, seed + 1.3, fp);
    s.bump = cal.g * 0.12;
    var alb = mix(vec3f(0.56, 0.44, 0.16), vec3f(0.76, 0.68, 0.31), smoothstep(0.30, 0.70, n));
    alb = mix(alb, vec3f(0.55, 0.31, 0.10), sulphur * 0.55);
    alb = mix(alb, vec3f(0.72, 0.71, 0.60), frost * 0.65);
    alb = mix(alb, vec3f(0.30, 0.19, 0.11), smoothstep(0.55, 0.92, abs(p.z) + (n - 0.5) * 0.4) * 0.65);
    alb *= 0.82 + 0.20 * n2 + 0.16 * n3;
    // Plume deposits: Pele and Tvashtar lay down great red rings of short-
    // chain sulphur, Prometheus-type plumes white SO2 frost rings.
    for (var i = 0; i < 7; i++) {
      let r = IO_RINGS[i];
      let d = geoDist(pw, r.x, r.y, r.z);
      if (d < 1.6) {
        let ring = exp(-sqr((d - 0.90) / 0.22)) + 0.25 * smoothstep(0.9, 0.2, d);
        let red = r.w < 1.5;
        alb = mix(alb, select(vec3f(0.84, 0.82, 0.74), vec3f(0.52, 0.15, 0.05), red),
          clamp01(ring) * select(0.70, 0.85 * smoothstep(0.30, 0.62, n2), red));
      }
    }
    // Paterae: the catalogued volcanoes (dark caldera floors, flow fields
    // around the effusive ones like Amirani and Masubi) plus the hundreds of
    // smaller unnamed ones as a noise field.
    let patField = fbmL(pw * 17.0 + vec3f(3.7, 9.1, 2.4), max(oct - 1, 2), fp * 17.0);
    let flowN = fbmL(pw * 40.0 + 5.3, max(oct - 2, 2), fp * 40.0);
    var dark = smoothstep(0.625, 0.685, patField);
    var hot = smoothstep(0.74, 0.80, patField) * 0.25;
    for (var i = 0; i < 24; i++) {
      let v = IO_VENTS[i];
      let d = geoDist(pw, v.x, v.y, v.z);
      if (d < 3.5) {
        let caldera = smoothstep(1.15, 0.75, d + (flowN - 0.5) * 0.5);
        let flows = smoothstep(3.2, 1.0, d + (flowN - 0.5) * 2.2) * smoothstep(0.52, 0.66, flowN) * v.w;
        dark = max(dark, max(caldera, flows * 0.8));
        // the glowing part is the active lava: a crusted lake edge or a
        // fresh flow front, a fraction of the caldera
        let lava = smoothstep(0.62, 0.78, flowN) * caldera + flows * smoothstep(0.70, 0.80, flowN);
        hot += lava * v.w * 2.2;
      }
    }
    alb = mix(alb, vec3f(0.075, 0.050, 0.035), clamp01(dark) * 0.90);
    s.alb = alb;
    // Active lava is ~1500 K but tiny: dull red-orange points, seen by night.
    s.emis = vec3f(1.0, 0.25, 0.03) * hot * 0.10 * (0.85 + 0.15 * sin(U.cam.w * 1.4 + patField * 18.0));
    return s;
  }
  if (kind == 12u) {
    // Europa: bright tan water ice crossed by curving reddish-brown lineae,
    // with chaos terrain and a stained trailing hemisphere (east longitude 90).
    let n = fbmL(p * 4.5 + seed, oct, fp * 4.5);
    let n2 = fbmL(p * 14.0 + seed * 2.1, max(oct - 1, 2), fp * 14.0);
    let warp = vec3f(fbmL(p * 2.4 + 1.2, 4, fp * 2.4), fbmL(p * 2.4 + 7.8, 4, fp * 2.4), fbmL(p * 2.4 + 15.4, 4, fp * 2.4)) - 0.5;
    let pw = normalize(p + warp * 0.55);
    let wL = max(0.004, fp * 0.9);
    var lin = 0.0;
    var linGrad = vec3f(0.0);
    for (var k = 0; k < 22; k++) {
      let fk = f32(k);
      let h = hash33(vec3f(fk * 3.17, seed, fk * 7.13));
      let h2 = hash33(vec3f(fk * 9.71, seed + 4.0, fk * 1.93));
      let ax = normalize(h * 2.0 - 1.0);
      let d = dot(pw, ax) + (h.x - 0.5) * 0.85;
      let wk = mix(0.0025, 0.014, h.y * h.y);
      let wEff = max(wk, wL);
      // each fracture is an arc, not a full great circle, and thins out with it
      let arc = smoothstep(-0.25, 0.55, dot(pw, normalize(h2 * 2.0 - 1.0)));
      let ridge = exp(-sqr(d / wEff)) * (0.30 + 0.70 * h.z) * arc * min(1.0, 1.6 * wk / wEff + 0.25);
      lin = max(lin, ridge);
      linGrad += ax * (-2.0 * d / (wEff * wEff)) * ridge;
    }
    let chaos = smoothstep(0.50, 0.70, fbmL(pw * 4.8 + 12.0, max(oct - 1, 2), fp * 4.8));
    let trailing = smoothstep(-0.5, 0.8, p.y + (n - 0.5) * 0.6);
    let c = craters(p, 11.0, seed + 5.0, fp);
    s.bump = linGrad * 0.004 + c.g * 0.20;
    var alb = mix(vec3f(0.55, 0.52, 0.45), vec3f(0.74, 0.73, 0.68), smoothstep(0.30, 0.70, n * 0.6 + n2 * 0.4));
    alb = mix(alb, vec3f(0.48, 0.34, 0.22), trailing * 0.45);
    alb = mix(alb, vec3f(0.38, 0.25, 0.16), chaos * (0.30 + 0.35 * trailing));
    alb = mix(alb, vec3f(0.33, 0.19, 0.11), clamp01(lin * (0.75 + n2)) * 0.94);
    alb = mix(alb, vec3f(0.82, 0.82, 0.80), rayCrater(p, geoDir(-25.2, 88.6), radians(0.9), 0.7, 5.0, fp) * 0.8);
    s.alb = alb;
    s.spec = 0.14;
    s.rough = 0.40;
    return s;
  }
  if (kind == 13u) {
    // Ganymede: old dark terrain (Galileo, Marius, Nicholson, Perrine and
    // Barnard Regio) cut by swaths of younger grooved ice, plus polar frost.
    let wp = normalize(p + (vec3f(fbmL(p * 5.0, 4, fp * 5.0), fbmL(p * 5.0 + 9.0, 4, fp * 5.0), fbmL(p * 5.0 + 17.0, 4, fp * 5.0)) - 0.5) * 0.42);
    let n = fbmL(p * 6.0 + seed, oct, fp * 6.0);
    let n2 = fbmL(p * 23.0 + seed * 2.0, max(oct - 1, 2), fp * 23.0);
    var darkT = smoothstep(1.12, 0.82, geoDist(wp, 35.0, -140.0, 34.0));
    darkT = max(darkT, smoothstep(1.15, 0.80, geoDist(wp, 8.0, 165.0, 27.0)));
    darkT = max(darkT, smoothstep(1.15, 0.80, geoDist(wp, -22.0, -2.0, 26.0)));
    darkT = max(darkT, smoothstep(1.15, 0.80, geoDist(wp, 30.0, 25.0, 19.0)));
    darkT = max(darkT, smoothstep(1.15, 0.80, geoDist(wp, -36.0, 130.0, 21.0)));
    darkT = max(darkT, smoothstep(0.56, 0.64, fbmL(wp * 3.1 + 21.0, 4, fp * 3.1)));
    let groove = ridged(wp * vec3f(24.0, 24.0, 52.0) + 3.0, 3, fp * 40.0);
    let c = craters3(warpP(p, 6.0, 0.035), seed, fp, 1.0, 0.50, 0.24);
    s.bump = c.g * 0.75;
    var alb = mix(vec3f(0.27, 0.25, 0.225), vec3f(0.40, 0.38, 0.35), smoothstep(0.30, 0.70, n));
    alb *= 0.92 + 0.18 * smoothstep(0.35, 0.85, groove);
    alb = mix(alb, mix(vec3f(0.100, 0.080, 0.064), vec3f(0.180, 0.150, 0.125), n2), darkT * 0.92);
    alb = mix(alb, vec3f(0.56, 0.57, 0.58), smoothstep(0.66, 0.90, abs(p.z) + (n - 0.5) * 0.25) * 0.55);
    alb *= 0.86 + 0.24 * c.h + 0.10 * n2;
    let rays = rayCrater(p, geoDir(-38.1, -166.4), radians(1.7), 0.75, 7.0, fp)
      + rayCrater(p, geoDir(11.0, -27.0), radians(1.4), 0.45, 13.0, fp);
    alb += vec3f(0.30, 0.31, 0.32) * rays + vec3f(0.14) * max(c.a, 0.0);
    s.alb = alb;
    s.spec = 0.08;
    s.rough = 0.50;
    return s;
  }
  if (kind == 16u) {
    let n = fbmL(p * 6.5 + seed, oct, fp * 6.5);
    let n2 = fbmL(p * 22.0 + seed * 2.3, max(oct - 1, 2), fp * 22.0);
    let frac = ridged(p * 14.0 + seed * 1.7, max(oct - 1, 2), fp * 14.0);
    let northMask = smoothstep(-0.45, 0.30, p.z);
    let c = craters(p, 11.0, seed + 2.0, fp);
    // South polar tiger stripes: 4 parallel tectonic sulci in warm cyan-blue ice.
    let warpT = fbmL(p * 5.0 + 1.9, 3, fp * 5.0) * 2.4;
    let phase = (p.x * 20.0 + p.y * 11.0) + warpT;
    let tiger = pow(clamp01(0.5 + 0.5 * cos(phase)), 8.0) * smoothstep(-0.48, -0.82, p.z);
    let groove = ridged(p * vec3f(10.0, 10.0, 28.0) + 2.0, 3, fp * 14.0) * smoothstep(-0.45, -0.85, p.z);
    let sulci = clamp01(tiger * 0.95 + smoothstep(0.84, 0.99, groove) * 0.70);
    // Enceladus is the most reflective body in the solar system (geometric
    // albedo ~0.99). Keep the disc bright icy-white with crisp value contrast
    // and bump relief; the exposure normalisation keeps it from clipping while
    // the sulci stay dark enough to read as fractures, not paint.
    s.alb = mix(vec3f(0.58, 0.63, 0.70), vec3f(0.84, 0.87, 0.92), smoothstep(0.22, 0.78, n * 0.7 + n2 * 0.3));
    s.alb *= 0.92 + 0.16 * smoothstep(0.45, 0.92, frac);
    s.alb = mix(s.alb, vec3f(0.30, 0.44, 0.60), sulci * 0.90);
    s.bump = c.g * 0.55 * northMask + vec3f(1.0, 0.55, 0.0) * sin(phase) * tiger * 0.16;
    s.ao = mix(0.68, 1.0, clamp(c.h * northMask + 0.55, 0.0, 1.0));
    return s;
  }
  if (kind == 17u) {
    // Triton as Voyager 2 saw it in 1989: a vast pinkish southern cap of
    // nitrogen and methane ice with a ragged edge near 15-30 S, streaked by
    // dark plume deposits blown north-east; the bluish-grey equatorial band;
    // and the dimpled "cantaloupe" terrain of Bubembe Regio (~20 N, 330 E).
    // Triton orbits retrograde, so its body axis (the orbit normal) points to
    // IAU south; half a turn about the planet-facing axis gives IAU lat/lon.
    let pI = vec3f(p.x, -p.y, -p.z);
    let lat = asin(clamp(pI.z, -1.0, 1.0));
    let lon = atan2(pI.y, pI.x);
    let n = fbmL(pI * 7.0 + seed, oct, fp * 7.0);
    let n2 = fbmL(pI * 3.0 + seed * 1.7, 4, fp * 3.0);
    var alb = mix(vec3f(0.58, 0.63, 0.68), vec3f(0.76, 0.80, 0.84), n);
    // cantaloupe terrain: interlocking dimples 30-40 km across
    let cantW = smoothstep(1.25, 0.70, geoDist(pI, 20.0, -30.0, 40.0) + (n2 - 0.5) * 0.5);
    let wC = lod(fp, 40.0) * cantW;
    if (wC > 0.0) {
      let pit = spongePits(warpP(pI, 9.0, 0.02), 40.0, seed + 3.0, 0.10);
      s.bump = vec3f(pit.x, -pit.y, -pit.z) * wC;
      alb *= 1.0 + (smoothstep(0.55, 0.95, pit.w) - 0.5) * 0.18 * wC;
    }
    alb = mix(alb, vec3f(0.58, 0.60, 0.62), cantW * 0.35);
    // southern cap, its edge lobed by the noise
    let capEdge = radians(-22.0) + (n2 - 0.5) * 0.30 + (n - 0.5) * 0.08;
    let cap = smoothstep(capEdge + 0.03, capEdge - 0.05, lat);
    alb = mix(alb, vec3f(0.93, 0.80, 0.74) * (0.90 + 0.16 * n), cap);
    // the darker rim at the cap edge (Voyager's "collar")
    alb *= 1.0 - 0.10 * exp(-sqr((lat - capEdge) / 0.04));
    // dark wind streaks: ~50 deposits, 50-150 km long, trailing north-east
    var streak = 0.0;
    if (lat < 0.0 && lat > -1.2) {
      let q = vec2f(lon * cos(lat), lat) / 0.10;
      let base = floor(q);
      for (var y = -1; y <= 1; y++) {
        for (var x = -1; x <= 1; x++) {
          let id = base + vec2f(f32(x), f32(y));
          let h = hash33(vec3f(id, seed + 7.0));
          if (h.z > 0.32) { continue; }
          let o = id + h.xy;
          let ang = radians(40.0 + (fract(h.x * 7.3) - 0.5) * 40.0);
          let dir = vec2f(cos(ang), sin(ang));
          let d = q - o;
          let along = dot(d, dir);
          let len = 0.7 + 1.8 * h.y;
          let across = abs(d.x * dir.y - d.y * dir.x);
          let t = clamp(along / len, 0.0, 1.0);
          let wide = len * (0.06 + 0.22 * t);
          let fade = smoothstep(-0.04, 0.06, along) * (1.0 - t * t);
          streak = max(streak, fade * exp(-sqr(across / wide)) * (0.45 + 0.55 * h.z / 0.32));
        }
      }
    }
    alb = mix(alb, vec3f(0.30, 0.26, 0.25), clamp01(streak * 1.3) * cap * (0.60 + 0.30 * n2));
    s.alb = alb;
    return s;
  }
  if (kind == 15u) {
    let lat = asin(clamp(p.z, -1.0, 1.0));
    let n = fbmL(p * vec3f(3.0, 3.0, 7.0) + seed, oct, fp * 4.0);
    let band = sin(lat * 6.5 + (n - 0.5) * 1.6) * 0.5 + 0.5;
    let hood = smoothstep(0.95, 1.42, abs(lat));
    let shangri = smoothstep(0.52, 0.72, fbmL(p * 3.5 + 4.2, 3, fp * 3.5)) * exp(-sqr(lat / 0.35));
    var alb = mix(vec3f(0.68, 0.41, 0.15), vec3f(0.84, 0.57, 0.24), band * 0.6 + n * 0.4);
    alb = mix(alb, vec3f(0.52, 0.32, 0.13), shangri * 0.35);
    alb = mix(alb, vec3f(0.46, 0.31, 0.17), hood * 0.55);
    s.alb = alb; return s;
  }
  if (kind == 10u) {
    let lat = asin(clamp(p.z, -1.0, 1.0));
    let dl = dlon(atan2(p.y, p.x), radians(178.0));
    let dlat = lat - 0.31;
    let n = fbmL(p * 5.0 + seed, oct, fp * 5.0);
    let edgeW = (n - 0.5) * 0.24;
    let sputnik = exp(-sqr(length(vec2f((dl + 0.14) / 0.62, (dlat + 0.03 - dl * 0.15) / 0.74)) + edgeW) * 1.8);
    let lobeE = exp(-sqr(length(vec2f((dl - 0.36) / 0.55, (dlat - 0.08 + dl * 0.15) / 0.56)) + edgeW) * 2.0);
    let heart = clamp01(max(sputnik, lobeE * 0.86));
    let cthulhu = smoothstep(0.28, 0.58, fbmL(p * 3.5 + 7.0, 4, fp * 3.5)) * exp(-sqr((lat + 0.10) / 0.32)) * smoothstep(1.9, 0.9, abs(dlon(atan2(p.y, p.x), radians(88.0)))) * (1.0 - smoothstep(0.18, 0.55, heart));
    let pw = warpP(p, 6.0, 0.035);
    let c = craters3(pw, seed, fp, 1.0, 0.50, 0.22);
    let ridgeP = ridged(p * 16.0 + seed, max(oct - 1, 2), fp * 16.0);
    let maskC = 1.0 - smoothstep(0.3, 0.65, heart);
    var microB = vec3f(0.0);
    if (fp < 0.03) {
      let eps = max(fp * 1.4, 0.0018);
      let rX = ridged((p + vec3f(eps, 0.0, 0.0)) * 16.0 + seed, 2, fp * 16.0);
      let rY = ridged((p + vec3f(0.0, eps, 0.0)) * 16.0 + seed, 2, fp * 16.0);
      let rZ = ridged((p + vec3f(0.0, 0.0, eps)) * 16.0 + seed, 2, fp * 16.0);
      microB = vec3f(rX - ridgeP, rY - ridgeP, rZ - ridgeP) * (0.045 / eps) * maskC;
    }
    s.bump = c.g * 0.95 * maskC + microB;
    s.alb = mix(vec3f(0.42, 0.31, 0.24), vec3f(0.76, 0.65, 0.54), n);
    s.alb = mix(s.alb, vec3f(0.22, 0.09, 0.06), cthulhu * 0.92);
    s.alb = mix(s.alb, vec3f(0.58, 0.44, 0.34), smoothstep(0.55, 0.85, ridgeP) * 0.32 * maskC);
    // nitrogen ice, faintly broken into convection cells
    s.alb = mix(s.alb, vec3f(0.86, 0.82, 0.74) * (0.90 + 0.20 * fbmL(p * 26.0 + 2.0, 3, fp * 26.0)), smoothstep(0.45, 0.78, heart) * 0.92);
    s.alb *= 0.86 + 0.24 * c.h * maskC;
    return s;
  }
  if (kind == 5u) {
    let lat = asin(clamp(p.z, -1.0, 1.0));
    let n = fbmL(p * 3.2 + seed, oct, fp * 3.2);
    let n2 = fbmL(p * 11.0 + 5.0, max(oct - 1, 2), fp * 11.0);
    let n3 = fbmL(p * 38.0 + 9.0, max(oct - 2, 2), fp * 38.0);
    // ragged feature outlines
    let wp = normalize(p + (vec3f(fbmL(p * 5.0 + 3.0, 4, fp * 5.0), fbmL(p * 5.0 + 19.0, 4, fp * 5.0), fbmL(p * 5.0 + 37.0, 4, fp * 5.0)) - 0.5) * 0.30);
    // Classical dark albedo features (lat, lon E, half-width, half-height).
    let darkF = array<vec4f, 15>(
      vec4f(9.0, 70.0, 11.0, 17.0),     // Syrtis Major
      vec4f(46.0, -30.0, 24.0, 15.0),   // Mare Acidalium
      vec4f(-26.0, -38.0, 28.0, 12.0),  // Mare Erythraeum
      vec4f(-30.0, -152.0, 28.0, 9.0),  // Mare Sirenum
      vec4f(-24.0, 146.0, 30.0, 10.0),  // Mare Cimmerium
      vec4f(-20.0, 104.0, 24.0, 10.0),  // Mare Tyrrhenum
      vec4f(-8.0, 24.0, 28.0, 6.0),     // Sinus Sabaeus
      vec4f(-4.0, -2.0, 11.0, 7.0),     // Sinus Meridiani
      vec4f(-9.0, -26.0, 9.0, 12.0),    // Margaritifer Sinus
      vec4f(-26.0, -86.0, 11.0, 8.0),   // Solis Lacus
      vec4f(47.0, 110.0, 25.0, 11.0),   // Utopia
      vec4f(-55.0, 20.0, 45.0, 8.0),    // southern dark collar
      vec4f(-52.0, 150.0, 55.0, 9.0),
      vec4f(68.0, -120.0, 90.0, 8.0),   // Vastitas Borealis
      vec4f(12.0, -51.0, 9.0, 8.0));    // Chryse outflow
    let brightF = array<vec4f, 6>(
      vec4f(21.0, 22.0, 34.0, 22.0),    // Arabia Terra
      vec4f(24.0, -160.0, 30.0, 18.0),  // Amazonis
      vec4f(8.0, -103.0, 30.0, 26.0),   // Tharsis
      vec4f(24.0, 147.0, 20.0, 13.0),   // Elysium
      vec4f(16.0, 88.0, 12.0, 10.0),    // Isidis
      vec4f(40.0, -85.0, 30.0, 16.0));  // Tempe / Alba
    var dark = 0.0;
    let rag = fbmC(p * 15.0 + 8.0, 4, fp * 15.0);
    for (var i = 0; i < 15; i++) {
      var k = 0.92;
      if (i == 0) { k = 1.15; } else if (i == 13) { k = 0.45; } else if (i == 11 || i == 12) { k = 0.6; }
      dark = max(dark, smoothstep(1.45, 0.50, geoRegion(wp, darkF[i]) + rag * 0.75) * k);
    }
    var bright = 0.0;
    for (var i = 0; i < 6; i++) { bright = max(bright, smoothstep(1.35, 0.45, geoRegion(wp, brightF[i]))); }
    let hellas = smoothstep(1.12, 0.72, geoRegion(wp, vec4f(-42.0, 70.0, 24.0, 17.0)));
    let argyre = smoothstep(1.15, 0.65, geoRegion(wp, vec4f(-50.0, -43.0, 12.0, 9.0)));

    var alb = mix(vec3f(0.400, 0.150, 0.060), vec3f(0.500, 0.215, 0.085), smoothstep(0.32, 0.70, n * 0.7 + n2 * 0.3));
    alb = mix(alb, vec3f(0.600, 0.285, 0.115), bright * 0.80);
    let darkTone = mix(vec3f(0.115, 0.062, 0.044), vec3f(0.190, 0.090, 0.052), n3);
    alb = mix(alb, darkTone, clamp01(dark * (0.78 + 0.55 * (n2 - 0.5) + 0.2)) * 0.88);
    alb = mix(alb, vec3f(0.640, 0.390, 0.215), hellas * 0.85);
    alb = mix(alb, vec3f(0.585, 0.350, 0.200), argyre * 0.70);

    // Valles Marineris: 4000 km of canyon from Noctis Labyrinthus to Chryse.
    var vm = 10.0;
    var va = geoDir(-7.0, -101.0);
    let vmPts = array<vec2f, 6>(vec2f(-6.0, -90.0), vec2f(-8.0, -79.0), vec2f(-13.5, -69.0), vec2f(-13.0, -58.0), vec2f(-12.0, -45.0), vec2f(-4.0, -36.0));
    let vmWarp = (vec3f(fbmL(p * 24.0 + 2.0, 3, fp * 24.0), fbmL(p * 24.0 + 12.0, 3, fp * 24.0), fbmL(p * 24.0 + 22.0, 3, fp * 24.0)) - 0.5) * 0.05;
    let vp = normalize(p + vmWarp);
    for (var i = 0; i < 6; i++) {
      let vb = geoDir(vmPts[i].x, vmPts[i].y);
      vm = min(vm, geoSegment(vp, va, vb));
      va = vb;
    }
    let vmW = max(0.021, fp * 0.8);
    let canyon = exp(-sqr(vm / vmW));
    alb = mix(alb, vec3f(0.220, 0.092, 0.048), canyon * clamp01(0.30 + 0.70 * n3) * 0.80);

    // The four great Tharsis shields and Elysium Mons.
    let volc = array<vec3f, 5>(
      vec3f(18.65, -133.8, 5.0),  // Olympus Mons
      vec3f(11.9, -104.5, 3.3),   // Ascraeus
      vec3f(1.5, -113.0, 2.9),    // Pavonis
      vec3f(-8.4, -121.0, 3.2),   // Arsia
      vec3f(24.8, 146.9, 2.6));   // Elysium Mons
    var shield = vec3f(0.0);
    for (var i = 0; i < 5; i++) {
      let c0 = geoDir(volc[i].x, volc[i].y);
      let r = radians(volc[i].z);
      let d = length(p - c0) / r;
      if (d < 1.8) {
        alb = mix(alb, vec3f(0.330, 0.140, 0.065), smoothstep(1.25, 0.35, d) * 0.38);
        alb = mix(alb, vec3f(0.620, 0.330, 0.160), exp(-sqr((d - 1.2) / 0.28)) * 0.20);
        alb = mix(alb, vec3f(0.120, 0.055, 0.036), smoothstep(0.22, 0.10, d) * 0.55);
        shield += normalize(p - c0 * dot(p, c0) + vec3f(1e-6)) * smoothstep(1.3, 0.8, d) * smoothstep(0.15, 0.7, d) * 0.55;
      }
    }

    let c = craters3(warpP(p, 6.0, 0.035), seed, fp, 1.0, 0.52, 0.25);
    var microC = zeroCrater();
    if (oct > 4 && fp < 0.022) {
      microC = craters(p, 100.0, seed + 37.0, fp);
      microC.h *= smoothstep(0.022, 0.010, fp);
      microC.g *= smoothstep(0.022, 0.010, fp);
    }
    // The southern highlands are heavily cratered, the northern plains smooth.
    let highland = smoothstep(-0.05, 0.30, -lat + (n - 0.5) * 0.5 + 0.08);
    let craterW = mix(0.30, 1.0, highland) * (1.0 - bright * 0.4);
    let ridgeM = ridged(p * 24.0 + seed, max(oct - 1, 2), fp * 24.0);
    var rockB = vec3f(0.0);
    if (fp < 0.022) {
      let eps = max(fp * 1.4, 0.0018);
      let rX = ridged((p + vec3f(eps, 0.0, 0.0)) * 24.0 + seed, 3, fp * 24.0);
      let rY = ridged((p + vec3f(0.0, eps, 0.0)) * 24.0 + seed, 3, fp * 24.0);
      let rZ = ridged((p + vec3f(0.0, 0.0, eps)) * 24.0 + seed, 3, fp * 24.0);
      rockB = vec3f(rX - ridgeM, rY - ridgeM, rZ - ridgeM) * (0.008 * smoothstep(0.022, 0.005, fp) / eps);
    }
    let northDir = normalize(vec3f(-p.x * p.z, -p.y * p.z, 1.0 - p.z * p.z) + vec3f(1e-6));
    let vmBump = northDir * (canyon * sign(dot(vp - geoDir(-10.0, -70.0), northDir)) * 0.9);
    s.bump = c.g * 0.85 * craterW + microC.g * 0.45 * craterW + rockB + vmBump + shield;

    let regolith = fbmL(p * 360.0 + seed * 2.0, 3, fp * 340.0);
    let streaksM = fbmL(p * vec3f(17.0, 17.0, 40.0) + seed * 4.0, 3, fp * 40.0);
    alb *= 1.0 + 0.20 * (c.h) * craterW + 0.10 * microC.h;
    alb *= 0.90 + 0.20 * regolith;
    alb *= 0.88 + 0.24 * streaksM;
    alb *= 0.86 + 0.28 * n3;
    alb *= clamp(1.0 + fbmC(p * 7.0 + 14.0, 5, fp * 7.0) * 0.34 + fbmC(p * 31.0 + 3.0, 4, fp * 31.0) * 0.28, 0.65, 1.45);

    // Seasonal polar caps: each grows in its own winter. The residual north cap
    // is much larger than the southern one, which sits off the pole.
    let season = clamp(sunObj.z / 0.42, -1.0, 1.0);
    let capEdgeN = radians(78.0 - 12.0 * max(-season, 0.0) + 4.0 * max(season, 0.0));
    let capN = smoothstep(capEdgeN - 0.02, capEdgeN + 0.05, lat + (n2 - 0.5) * 0.14 + (n3 - 0.5) * 0.07);
    let southD = geoDist(p, -87.0, -40.0, 1.0);
    let capRadS = 6.0 + 18.0 * max(season, 0.0);
    let capS = smoothstep(capRadS + 2.0, capRadS - 1.5, southD + (n2 - 0.5) * 9.0 + (n3 - 0.5) * 4.0);
    alb = mix(alb, vec3f(0.780, 0.745, 0.720) * (0.88 + 0.24 * n3), clamp01(capN + capS));
    // Aphelion cloud belt (northern summer, Ls ~40-140): a thin water-ice haze
    // from 10 S to 30 N, and afternoon orographic clouds over Olympus Mons and
    // the Tharsis Montes (Viking, MGS MOC, MRO MARCI).
    let aph = smoothstep(0.18, 0.34, sunObj.z);
    if (aph > 0.0) {
      let beltA = smoothstep(-0.26, -0.12, lat) * (1.0 - smoothstep(0.42, 0.58, lat));
      let wispA = smoothstep(0.45, 0.80, fbmL(p * vec3f(5.0, 5.0, 12.0) + vec3f(U.misc.x * 0.05, 0.0, 0.0), 3, fp * 12.0));
      let east = normalize(cross(vec3f(0.0, 0.0, 1.0), p) + vec3f(1e-5, 0.0, 0.0));
      let afternoon = smoothstep(0.05, 0.40, -dot(east, sunObj)) * smoothstep(-0.05, 0.20, dot(p, sunObj));
      let oro = exp(-sqr(geoDist(p, 18.65, -133.8, 9.0))) + exp(-sqr(geoDist(p, 11.92, -104.08, 6.0)))
        + exp(-sqr(geoDist(p, 1.48, -112.96, 6.0))) + exp(-sqr(geoDist(p, -8.26, -121.15, 6.5)));
      let tuft = 0.6 + 0.4 * fbmL(p * 22.0 + 5.0, 3, fp * 22.0);
      alb = mix(alb, vec3f(0.90, 0.92, 0.95), clamp01(beltA * wispA * 0.32 + oro * afternoon * tuft * 0.75) * aph);
    }
    s.alb = alb; return s;
  }
  if (kind == 4u) {
    let n = fbmL(p * 3.2 + seed, oct, fp * 3.2);
    let n2 = fbmL(p * 13.0 + 4.0, max(oct - 1, 2), fp * 13.0);
    let wp = normalize(p + (vec3f(fbmL(p * 8.0 + 3.0, 4, fp * 8.0), fbmL(p * 8.0 + 19.0, 4, fp * 8.0), fbmL(p * 8.0 + 37.0, 4, fp * 8.0)) - 0.5) * 0.17);
    // The maria, at their selenographic positions (lat, lon E, radius, darkness).
    let maria = array<vec4f, 24>(
      vec4f(33.0, -17.0, 18.0, 1.00),  // Imbrium
      vec4f(28.0, 18.0, 11.5, 0.95),   // Serenitatis
      vec4f(9.0, 30.0, 13.0, 1.00),    // Tranquillitatis
      vec4f(17.0, 59.0, 8.5, 1.00),    // Crisium
      vec4f(-7.0, 52.0, 11.0, 0.90),   // Fecunditatis
      vec4f(-15.0, 34.5, 6.0, 0.85),   // Nectaris
      vec4f(-21.0, -16.0, 11.0, 0.80), // Nubium
      vec4f(-24.0, -39.0, 6.8, 0.90),  // Humorum
      vec4f(-10.0, -23.0, 7.0, 0.80),  // Cognitum
      vec4f(8.0, -31.0, 10.0, 0.75),   // Insularum
      vec4f(13.0, 4.0, 5.0, 0.80),     // Vaporum
      vec4f(20.0, -56.0, 17.0, 0.90),  // Oceanus Procellarum
      vec4f(39.0, -57.0, 11.0, 0.85),
      vec4f(3.0, -48.0, 13.0, 0.80),
      vec4f(-6.0, -40.0, 7.0, 0.70),
      vec4f(56.0, -22.0, 8.0, 0.70),   // Frigoris
      vec4f(57.0, 2.0, 8.0, 0.70),
      vec4f(55.0, 27.0, 7.0, 0.65),
      vec4f(1.0, 87.0, 7.0, 0.70),     // Smythii
      vec4f(13.0, 86.0, 6.5, 0.65),    // Marginis
      vec4f(-19.0, -93.0, 5.5, 0.75),  // Orientale
      vec4f(27.0, 147.0, 5.0, 0.80),   // Moscoviense
      vec4f(-34.0, 164.0, 6.0, 0.60),  // Ingenii
      vec4f(-20.0, 129.0, 4.0, 0.85)); // Tsiolkovskiy
    var mare = 0.0;
    let shore = fbmC(p * 19.0 + 5.0, 4, fp * 19.0);
    for (var i = 0; i < 24; i++) {
      let m = maria[i];
      mare = max(mare, smoothstep(1.28, 0.74, geoDist(wp, m.x, m.y, m.z) + shore * 0.55) * m.w);
    }
    let spa = smoothstep(1.25, 0.55, geoDist(wp, -53.0, -169.0, 36.0));
    var alb = mix(vec3f(0.150, 0.144, 0.134), vec3f(0.222, 0.214, 0.200), smoothstep(0.30, 0.70, n * 0.6 + n2 * 0.4));
    alb *= 1.0 - 0.22 * spa;
    // titanium-rich basalts are bluer (Tranquillitatis), others warmer
    let basalt = mix(vec3f(0.078, 0.075, 0.072), vec3f(0.068, 0.069, 0.074), smoothstep(1.4, 0.6, geoDist(wp, 7.0, 31.0, 14.0)));
    alb = mix(alb, basalt * (0.82 + 0.46 * n2), mare * 0.96);

    let c = craters3(warpP(p, 6.0, 0.035), seed, fp, 1.0, 0.53, 0.26);
    var basin = zeroCrater();
    if (fp < 0.54) { basin = craters(warpP(p, 3.1, 0.025), 3.6, seed + 21.0, fp); }
    var microC = zeroCrater();
    if (oct > 4 && fp < 0.022) {
      microC = craters(p, 90.0, seed + 31.0, fp);
      microC.h *= smoothstep(0.022, 0.010, fp);
      microC.a *= smoothstep(0.022, 0.010, fp);
      microC.g *= smoothstep(0.022, 0.010, fp);
    }
    let regolith = fbmL(p * 340.0 + seed, 3, fp * 330.0);
    let ridgeL = ridged(p * 28.0 + seed, max(oct - 1, 2), fp * 28.0);
    var rockL = vec3f(0.0);
    if (fp < 0.025) {
      let eps = max(fp * 1.4, 0.0018);
      let rX = ridged((p + vec3f(eps, 0.0, 0.0)) * 28.0 + seed, 2, fp * 28.0);
      let rY = ridged((p + vec3f(0.0, eps, 0.0)) * 28.0 + seed, 2, fp * 28.0);
      let rZ = ridged((p + vec3f(0.0, 0.0, eps)) * 28.0 + seed, 2, fp * 28.0);
      rockL = vec3f(rX - ridgeL, rY - ridgeL, rZ - ridgeL) * (0.040 * smoothstep(0.025, 0.010, fp) / eps);
    }
    // Lava flooded the old craters: the maria are visibly smoother.
    let rough = 1.0 - 0.70 * mare;
    s.bump = (c.g * 1.45 + basin.g * 1.10) * rough + microC.g * 0.55 + rockL;
    alb *= 1.0 + (0.34 * c.h + 0.16 * basin.h) * rough + 0.14 * microC.h;
    alb *= 0.90 + 0.20 * regolith;
    alb += (vec3f(0.050) * c.a + vec3f(0.026) * basin.a) * rough;

    // Named craters: Tycho, Copernicus, Kepler, Aristarchus, Proclus,
    // Langrenus, Giordano Bruno (lat, lon, radius deg, ray reach rad).
    let young = array<vec4f, 7>(
      vec4f(-43.3, -11.4, 1.42, 0.95), vec4f(9.6, -20.1, 1.55, 0.36), vec4f(8.1, -38.0, 0.55, 0.22),
      vec4f(23.7, -47.4, 0.70, 0.16), vec4f(16.1, 46.8, 0.50, 0.20), vec4f(-8.9, 61.1, 2.1, 0.20),
      vec4f(35.9, 102.8, 0.40, 0.45));
    for (var i = 0; i < 7; i++) {
      let y = young[i];
      let r = rayCrater(p, geoDir(y.x, y.y), radians(y.z), y.w, f32(i) * 7.3, fp);
      var k = 0.15;
      if (i == 3) { k = 0.26; }
      alb = max(alb + vec3f(k) * r, vec3f(0.035));
    }
    // multi-scale albedo mottling: old ejecta blankets and fresh small craters
    let mot1 = fbmC(p * 8.0 + 2.0, 5, fp * 8.0);
    let mot2 = fbmC(p * 34.0 + 11.0, 4, fp * 34.0);
    alb *= clamp(1.0 + mot1 * 0.62 + mot2 * 0.46, 0.55, 1.6);
    alb += vec3f(0.12) * smoothstep(0.20, 0.42, fbmC(p * 55.0 + 29.0, 3, fp * 55.0)) * (1.0 - mare * 0.8);
    // dark flooded floors of Plato and Grimaldi
    let dfloor = max(smoothstep(1.1, 0.85, geoDist(p, 51.6, -9.4, 1.7)), smoothstep(1.1, 0.8, geoDist(p, -5.4, -68.4, 2.9)));
    alb = mix(alb, vec3f(0.060, 0.059, 0.058), dfloor * 0.90);
    s.alb = alb; return s;
  }
  if (kind == 14u) {
    // Callisto: very dark, saturated with craters whose icy rims sparkle, and
    // the concentric rings of the Valhalla and Asgard impact basins.
    let n = fbmL(p * 4.0 + seed, oct, fp * 4.0);
    let c = craters3(warpP(p, 6.0, 0.035), seed, fp, 1.0, 0.62, 0.31);
    s.bump = c.g * 0.80;
    var alb = mix(vec3f(0.075, 0.063, 0.051), vec3f(0.140, 0.120, 0.100), smoothstep(0.28, 0.72, n));
    alb *= 0.85 + 0.30 * c.h;
    let wp = normalize(p + (vec3f(fbmL(p * 9.0, 3, fp * 9.0), fbmL(p * 9.0 + 9.0, 3, fp * 9.0), fbmL(p * 9.0 + 17.0, 3, fp * 9.0)) - 0.5) * 0.24);
    let vd = geoDist(wp, 15.0, -56.0, 45.0);
    let rings = pow(0.5 + 0.5 * cos(vd * 44.0), 5.0) * smoothstep(1.0, 0.35, vd) * smoothstep(0.16, 0.26, vd) * clamp(1.0 - fp * 14.0, 0.0, 1.0);
    alb = mix(alb, vec3f(0.30, 0.27, 0.23), smoothstep(0.34, 0.08, vd) * (0.30 + 0.60 * n) + rings * 0.26 * smoothstep(0.40, 0.65, fbmL(p * 13.0 + 3.0, 3, fp * 13.0)));
    let ad = geoDist(wp, 32.0, -140.0, 20.0);
    alb = mix(alb, vec3f(0.27, 0.245, 0.21), smoothstep(0.40, 0.14, ad) * 0.85);
    let frost = smoothstep(0.66, 0.78, fbmC(p * 34.0 + 5.0, 3, fp * 34.0) + 0.5);
    alb += vec3f(0.30, 0.30, 0.29) * max(c.a, 0.0) * 0.8 + vec3f(0.17, 0.17, 0.165) * frost;
    s.alb = alb;
    return s;
  }
  if (kind == 22u) {
    let n = fbmL(p * 5.0 + seed, oct, fp);
    let lead = smoothstep(-0.35, 0.35, p.y + (n - 0.5) * 0.3);
    let c = craters(p, 12.0, seed, fp);
    s.alb = mix(vec3f(0.09, 0.08, 0.07), vec3f(0.82, 0.80, 0.76), lead) * (0.82 + 0.3 * n);
    s.alb *= 0.9 + 0.2 * c.h;
    return s;
  }
  if (kind == 18u) {
    let n = fbmL(p * 5.0 + seed, oct, fp);
    let c = craters(p, 11.0, seed, fp);
    s.bump = c.g;
    s.alb = mix(vec3f(0.40, 0.39, 0.38), vec3f(0.62, 0.60, 0.58), n);
    s.alb = mix(s.alb, vec3f(0.18, 0.15, 0.14), smoothstep(0.72, 0.95, p.z) * 0.8);
    s.alb *= 0.88 + 0.2 * c.h;
    return s;
  }
  if (kind == 31u) {
    // main-belt asteroid: dark carbonaceous crust, olivine patches, heavy cratering
    let n = fbmL(p * 5.6 + seed, oct, fp * 5.6);
    let n2 = fbmL(p * 17.0 + seed * 2.1, max(oct - 1, 2), fp * 17.0);
    let c = craters3(warpP(p, 5.2, 0.06), seed, fp, 1.0, 0.60, 0.31);
    var basin = zeroCrater();
    if (fp < 0.62) { basin = craters(warpP(p, 2.7, 0.03), 3.1, seed + 19.0, fp); }
    var microC = zeroCrater();
    if (oct > 4 && fp < 0.022) { microC = craters(p, 84.0, seed + 43.0, fp); }
    let regolith = fbmL(p * 300.0 + seed, 3, fp * 290.0);
    let ridgeA = ridged(p * 24.0 + seed, 3, fp * 24.0);
    var rockA = vec3f(0.0);
    if (fp < 0.022) {
      let eps = max(fp * 1.4, 0.0018);
      let rX = ridged((p + vec3f(eps, 0.0, 0.0)) * 24.0 + seed, 3, fp * 24.0);
      let rY = ridged((p + vec3f(0.0, eps, 0.0)) * 24.0 + seed, 3, fp * 24.0);
      let rZ = ridged((p + vec3f(0.0, 0.0, eps)) * 24.0 + seed, 3, fp * 24.0);
      let fadeA = smoothstep(0.022, 0.005, fp);
      rockA = vec3f(rX - ridgeA, rY - ridgeA, rZ - ridgeA) * (0.008 * fadeA / eps);
    }
    s.bump = c.g * 1.50 + basin.g * 1.05 + microC.g * 0.45 + rockA;
    var vestaFloor = 0.0;
    var troughs = 0.0;
    if (abs(seed - 2.3) < 0.05) {
      // Vesta (Dawn): the Rheasilvia basin, 505 km wide on a 525 km body,
      // centred near the south pole (75 S, 301 E) with its 22 km central
      // mound, overlapping the older Veneneia (52 S, 170 E); the impacts
      // cracked the equator into the Divalia Fossa troughs, concentric with
      // Rheasilvia.
      let rh = namedBasin(p, -75.0, 301.0, 55.0, 0.35, 2.2);
      let vn = namedBasin(p, -52.0, 170.0, 43.0, 0.25, 0.0);
      s.bump += rh.xyz + vn.xyz * 0.8;
      vestaFloor = rh.w;
      let rAx = geoDir(-75.0, 301.0);
      let tl = asin(clamp(dot(p, rAx), -1.0, 1.0));
      let band = exp(-sqr((tl - 0.05) / 0.22)) * (1.0 - smoothstep(0.02, 0.06, fp));
      let tw = sin(tl * 46.0);
      troughs = smoothstep(0.80, 0.97, abs(tw)) * band;
      s.bump += (rAx - p * dot(rAx, p)) * (46.0 * cos(tl * 46.0) * sign(tw)) * 0.0025 * troughs;
    }
    var alb = mix(vec3f(0.150, 0.135, 0.118), vec3f(0.430, 0.385, 0.320), n * 0.7 + n2 * 0.3);
    if (abs(seed - 2.3) < 0.05) {
      // Vesta is bright (geometric albedo 0.42) and basaltic grey, with
      // dark carbonaceous splashes and the paler, fresher Rheasilvia floor
      alb = mix(vec3f(0.36, 0.34, 0.31), vec3f(0.62, 0.59, 0.54), n * 0.7 + n2 * 0.3);
      alb = mix(alb, vec3f(0.14, 0.13, 0.12), smoothstep(0.66, 0.84, fbm(p * 4.0 + 13.0, 3)) * 0.6);
      alb = mix(alb, alb * 1.12, vestaFloor);
      alb *= 1.0 - 0.12 * troughs;
    }
    alb = mix(alb, vec3f(0.34, 0.23, 0.14), smoothstep(0.56, 0.80, fbm(p * 2.4 + seed * 3.0, 3)) * 0.42);
    alb *= 0.78 + 0.34 * c.h + 0.18 * basin.h + 0.12 * microC.h;
    alb *= 0.88 + 0.22 * regolith;
    alb += vec3f(0.055) * c.a;
    s.alb = alb; return s;
  }
  if (kind == 27u) {
    let n = fbmL(p * 5.0 + seed, oct, fp * 5.0);
    if (abs(seed - 3.1) < 0.05) {
      // Ceres (Dawn): a dark (geometric albedo 0.09), cratered, faintly
      // bluish-grey world. Its named landmarks sit at their IAU coordinates:
      // Occator with the sodium-carbonate Cerealia and Vinalia Faculae, the
      // lone cryovolcano Ahuna Mons, the old Kerwan, Urvara and Yalode basins,
      // and the young blue-rayed crater Haulani.
      let c = craters3(warpP(p, 6.0, 0.035), seed, fp, 1.0, 0.55, 0.28);
      var bump = c.g * 0.85;
      var alb = mix(vec3f(0.150, 0.150, 0.155), vec3f(0.235, 0.232, 0.238), n) * (0.86 + 0.24 * c.h);
      let basins = array<vec4f, 5>(
        vec4f(19.82, 239.33, 5.6, 0.55), vec4f(-10.8, 124.0, 17.3, 0.25), vec4f(-46.0, 249.0, 10.4, 0.35),
        vec4f(-42.6, 293.5, 15.9, 0.30), vec4f(5.8, 10.8, 2.1, 0.5));
      for (var i = 0; i < 5; i++) {
        let bd = basins[i];
        bump += namedBasin(p, bd.x, bd.y, bd.z, bd.w, 0.0).xyz;
      }
      // Haulani: bright, bluish ejecta (fresh material)
      alb += vec3f(0.12, 0.14, 0.17) * clamp01(rayCrater(p, geoDir(5.8, 10.8), radians(2.1), 0.30, 3.0, fp));
      // Occator: Cerealia Facula in the central pit, Vinalia to the east
      let cer = exp(-sqr(geoDist(p, 19.9, 239.3, 0.85)));
      let vin = exp(-sqr(geoRegion(p, vec4f(20.4, 242.6, 1.6, 0.9)))) * (0.55 + 0.45 * fbmL(p * 160.0, 3, fp * 160.0));
      alb = mix(alb, vec3f(0.82, 0.82, 0.80), clamp01(cer * 1.3 + vin * 0.55));
      // Ahuna Mons: a 4 km dome with bright salt streaks down its flanks
      let ahD = geoDist(p, -10.48, 316.2, 0.55);
      let ah = exp(-ahD * ahD);
      bump += normalize(p - geoDir(-10.48, 316.2) + vec3f(1e-6)) * (2.0 * ahD * ah) * 0.25;
      alb = mix(alb, vec3f(0.55, 0.55, 0.54), ah * smoothstep(0.45, 0.75, fbmL(p * 120.0 + 5.0, 3, fp * 120.0)) * 0.8);
      // scattered small faculae (bright crater walls)
      let salt = smoothstep(0.80, 0.95, fbm(p * 14.0 + seed * 3.0, 3)) * smoothstep(-0.08, -0.18, c.h);
      alb = mix(alb, vec3f(0.52, 0.52, 0.52), salt * 0.5);
      s.bump = bump;
      s.alb = alb;
      return s;
    }
    if (abs(seed - 4.7) < 0.05) {
      // Eris: the most reflective world known (geometric albedo 0.96), a
      // uniform frost of methane and nitrogen ice.
      s.alb = vec3f(0.93, 0.92, 0.90) * (0.94 + 0.08 * n);
      s.bump = vec3f(0.0);
      return s;
    }
    if (abs(seed - 8.2) < 0.05) {
      // Makemake: bright (0.82) with a reddish-tan tholin cast and methane
      // ice; the darker patches follow the 2016-17 dark-spot detections.
      let n2 = fbmL(p * 3.0 + 9.0, 4, fp * 3.0);
      s.alb = mix(vec3f(0.88, 0.74, 0.60), vec3f(0.62, 0.46, 0.34), smoothstep(0.55, 0.80, n2) * 0.7) * (0.92 + 0.12 * n);
      s.bump = vec3f(0.0);
      return s;
    }
    // Haumea: crystalline water ice (0.7) with the dark-red spot of
    // Lellis-Lacerda 2008 on one face of the elongated body.
    let c = craters3(warpP(p, 6.0, 0.035), seed, fp, 1.0, 0.55, 0.28);
    s.bump = c.g * 0.45;
    let spot = exp(-sqr(geoRegion(p, vec4f(0.0, 90.0, 22.0, 18.0))));
    s.alb = mix(vec3f(0.86, 0.87, 0.89) * (0.92 + 0.1 * n), vec3f(0.52, 0.30, 0.24), spot * 0.75);
    return s;
  }
  if (kind == 33u) {
    // Hyperion (Cassini 2005): a porous rubble pile of water ice whose deep,
    // sharp-rimmed craters are packed edge to edge, with a dark reddish-brown
    // lag pooled in the bottom of each bowl. Two pit scales plus small craters.
    let pw = warpP(p, 3.5, 0.10);
    let w1 = clamp(1.3 - fp * 7.0 * 3.0, 0.0, 1.0);
    let w2 = clamp(1.3 - fp * 16.0 * 3.0, 0.0, 1.0);
    let pitA = spongePits(pw, 6.5, seed, 0.16);
    var pitB = vec4f(0.0, 0.0, 0.0, 1.0);
    if (w2 > 0.0) { pitB = spongePits(pw + vec3f(0.31, 0.17, 0.07), 16.0, seed + 5.0, 0.12); }
    var c = zeroCrater();
    if (fp < 0.05) { c = craters(p, 40.0, seed + 11.0, fp); }
    // Small pits are carved into the walls of the big ones, not their floors.
    let wallB = smoothstep(0.30, 0.75, pitA.w);
    let h = (smoothstep(0.25, 1.0, pitA.w) - 1.0) * w1 + (smoothstep(0.25, 1.0, pitB.w) - 1.0) * w2 * 0.55 * wallB;
    s.bump = pitA.xyz * w1 * 1.7 + pitB.xyz * w2 * 1.2 * wallB + c.g * 0.7;
    let n = fbmL(p * 5.0 + seed, oct, fp * 5.0);
    var alb = mix(vec3f(0.34, 0.32, 0.29), vec3f(0.52, 0.50, 0.46), n);
    let lagA = smoothstep(0.62, 0.30, pitA.w + (n - 0.5) * 0.30) * w1;
    let lagB = smoothstep(0.55, 0.25, pitB.w) * w2 * 0.6 * wallB;
    alb = mix(alb, vec3f(0.105, 0.078, 0.058), clamp(lagA + lagB, 0.0, 1.0) * 0.88);
    // fresh ice exposed on the sharp crests
    alb *= 1.0 + 0.18 * smoothstep(0.86, 0.99, pitA.w) * w1;
    alb *= 0.90 + 0.16 * c.h;
    s.alb = alb;
    s.ao = mix(0.42, 1.0, clamp(1.0 + h * 0.6, 0.0, 1.0));
    s.spec = 0.10;
    s.rough = 0.55;
    return s;
  }
  if (kind == 29u) {
    let n = fbmL(p * 6.0 + seed, oct, fp * 6.0);
    let c = craters(warpP(p, 5.0, 0.12), 7.5, seed, fp);
    s.bump = c.g * 1.2;
    s.alb = mix(vec3f(0.05, 0.05, 0.055), vec3f(0.14, 0.135, 0.13), n) * (0.8 + 0.3 * c.h);
    return s;
  }
  let n = fbmL(p * 4.5 + seed, oct, fp * 4.5);
  var alb = mix(vec3f(0.36, 0.35, 0.33), vec3f(0.72, 0.70, 0.66), n);
  if (kind == 1u) {
    let plains = smoothstep(0.42, 0.64, fbmL(p * 1.8 + 4.0, 3, fp * 1.8));
    alb = mix(vec3f(0.24, 0.22, 0.20), vec3f(0.56, 0.53, 0.49), n * 0.9);
    alb = mix(alb, vec3f(0.34, 0.31, 0.28), plains * 0.45);
    // MESSENGER geography: the Caloris plains and the bright ray systems of
    // Kuiper, Hokusai and Debussy. Mercury is darker and browner than it looks.
    let wp = normalize(p + (vec3f(fbmL(p * 7.0, 3, fp * 7.0), fbmL(p * 7.0 + 9.0, 3, fp * 7.0), fbmL(p * 7.0 + 17.0, 3, fp * 7.0)) - 0.5) * 0.14);
    let caloris = geoDist(wp, 31.5, 162.7, 18.5);
    alb = mix(alb, vec3f(0.46, 0.38, 0.29) * (0.80 + 0.40 * fbmL(wp * 12.0, 4, fp * 12.0)), smoothstep(1.18, 0.74, caloris) * 0.55);
    alb = mix(alb, vec3f(0.20, 0.18, 0.17), exp(-sqr((caloris - 1.14) / 0.18)) * 0.40);
    alb *= 0.78 + 0.44 * smoothstep(0.34, 0.66, fbmL(wp * 4.3 + 31.0, 4, fp * 4.3));
    alb *= vec3f(0.72, 0.69, 0.65);
    let rays = rayCrater(p, geoDir(57.8, 16.8), radians(1.2), 1.3, 3.0, fp) * 0.9
      + rayCrater(p, geoDir(-11.3, -31.2), radians(0.8), 0.40, 11.0, fp)
      + rayCrater(p, geoDir(-33.9, 12.5), radians(1.0), 0.80, 23.0, fp);
    alb = max(alb + vec3f(0.20, 0.195, 0.185) * rays, vec3f(0.05));
  }
  // Uranian moons: per-body albedo, not one shared branch. Voyager 2 measured
  // Titania at 0.35, Oberon at 0.23 (with characteristically dark crater
  // floors), Ariel at 0.53 and Umbriel at 0.21 — the darkest of the family.
  if (kind == 23u) { alb = mix(vec3f(0.28, 0.27, 0.26), vec3f(0.56, 0.54, 0.52), n); }
  if (kind == 24u) { alb = mix(vec3f(0.19, 0.18, 0.175), vec3f(0.40, 0.39, 0.38), n); }
  if (kind == 25u) { alb = mix(vec3f(0.45, 0.44, 0.43), vec3f(0.78, 0.77, 0.75), n); }
  if (kind == 26u) { alb = mix(vec3f(0.16, 0.155, 0.150), vec3f(0.34, 0.33, 0.32), n); }
  let c = craters3(warpP(p, 6.0, select(0.035, 0.12, kind == 28u)), seed, fp, 1.0, 0.52, 0.26);
  var basin = zeroCrater();
  if (fp < 0.57) { basin = craters(warpP(p, 3.0, 0.02), 3.4, seed + 17.0, fp); }
  var microC = zeroCrater();
  if (oct > 4 && fp < 0.022) { microC = craters(p, 96.0, seed + 41.0, fp); }
  let regolith = fbmL(p * 330.0 + seed, 3, fp * 320.0);
  s.bump = c.g * select(1.20, 1.55, kind == 28u) + basin.g * 0.85 + microC.g * 0.45;
  let mottle = fbmL(p * 5.0 + seed * 3.0, 3, fp * 5.0);
  alb *= 0.78 + 0.38 * c.h + 0.18 * basin.h + 0.12 * microC.h;
  alb *= 0.88 + 0.22 * regolith;
  alb *= 0.82 + 0.34 * mottle;
  alb += vec3f(0.05) * c.a;
  if (kind == 28u && abs(seed - 5.1) < 0.05) {
    // Phobos: Stickney, 9 km across on an 11 km moon (1 S, 49 W), with its
    // fresher, bluer floor, and the families of parallel grooves that wrap
    // the body (drawn as small circles about the leading apex, 0 N 90 W).
    let st = namedBasin(p, -1.0, -49.0, 23.0, 0.9, 0.0);
    s.bump += st.xyz;
    let ax = geoDir(0.0, -90.0);
    let gl = asin(clamp(dot(p, ax), -1.0, 1.0)) + 0.06 * (fbmL(p * 3.0 + 7.0, 2, fp * 3.0) - 0.5);
    let gFade = 1.0 - smoothstep(0.012, 0.035, fp);
    let gWave = sin(gl * 38.0);
    // each groove is a broken chain of pits, not a continuous ring
    let e1 = normalize(cross(ax, vec3f(0.0, 0.0, 1.0)));
    let az = atan2(dot(p, cross(ax, e1)), dot(p, e1));
    let seg = smoothstep(0.50, 0.72, fbmL(vec3f(az * 9.0, gl * 38.0, 2.0), 2, fp * 9.0));
    let gr = smoothstep(0.90, 0.99, abs(gWave)) * gFade * seg * (1.0 - st.w);
    s.bump += (ax - p * dot(ax, p)) * (38.0 * cos(gl * 38.0) * sign(gWave)) * 0.0012 * gr;
    alb *= 1.0 - 0.10 * gr;
    alb = mix(alb, alb * vec3f(0.97, 1.02, 1.14) * 1.12, st.w);
  }
  if (kind == 28u && abs(seed - 2.8) < 0.05) {
    // Mimas: Herschel, 139 km wide on a 198 km moon (1.7 N, 112 W), with
    // its 6 km central peak: the Death Star look
    let hs = namedBasin(p, 1.66, -111.8, 20.1, 0.85, 1.0);
    s.bump += hs.xyz;
    alb *= 1.0 - 0.08 * hs.w;
  }
  // Oberon's signature: dark crater floors, as if each bowl is floored with
  // the dark ejecta that blankets its ancient terrain.
  if (kind == 24u) {
    alb = mix(alb, vec3f(0.09, 0.085, 0.080), smoothstep(-0.04, -0.26, c.h) * 0.55);
  }
  // Umbriel: Wunda, the one bright feature on an otherwise sooty disc — a
  // ~200 km bright annulus near the equator (Voyager 2 imaged it at the
  // terminator, which is where it reads best).
  if (kind == 26u) {
    let wl = dlon(atan2(p.y, p.x), 4.4);
    let wd = length(vec2f(wl / 0.16, (asin(clamp(p.z, -1.0, 1.0)) + 0.10) / 0.16));
    let wunda = exp(-sqr((wd - 1.0) / 0.30));
    alb = mix(alb, vec3f(0.60, 0.60, 0.60), wunda * 0.5);
  }
  // Dark carbonaceous/icy outer moons (Phoebe, Nereid, Proteus) are several
  // times darker than the bright icy inner moons that share this crater path.
  if (kind == 32u) { alb *= vec3f(0.30, 0.28, 0.26); }
  s.alb = alb;
  // C5 material response: ice-rich surfaces (Europa, Enceladus, Triton,
  // Charon, the Uranian moons) carry a broad Fresnel sheen; dust-covered rock
  // and asteroid regolith only a faint, very rough glint.
  if (kind == 12u || kind == 13u || kind == 16u || kind == 17u || kind == 18u
    || kind == 21u || kind == 22u || kind == 23u || kind == 24u || kind == 25u || kind == 26u) {
    s.spec = 0.20;
    s.rough = 0.38;
  } else if (kind == 10u || kind == 27u || kind == 28u || kind == 29u || kind == 31u) {
    s.spec = 0.05;
    s.rough = 0.66;
  }
  // Regolith roughens the microfacet distribution; the variation is tied to
  // the same noise that drives the albedo so the sheen never floats free of
  // the visible terrain.
  s.rough = clamp(s.rough * (0.84 + 0.30 * regolith), 0.08, 0.9);
  // HBAO-like crater ambient occlusion: the preserved height fields are
  // higher on rims and lower in floors. This only darkens ambient fill (not
  // direct sunlight), so crater interiors gain depth without fake hard shadows.
  s.ao = mix(0.55, 1.0, clamp(c.h + 0.55 * basin.h, 0.0, 1.0));
  return s;
}

/**
 * Irregular small-body shape (Phobos, Hyperion, Halley, Vesta, ...): the
 * radius along unit direction d, in the frame where the body's triaxial
 * ellipsoid is the unit sphere. Low-order lobes plus a few large impact
 * basins, always <= 1, so the ellipsoid stays a strict bound and the ray
 * march below can start at its entry point. amp is the deepest relief as a
 * fraction of the radius (per body, from data.js).
 */
fn bodyShape(d: vec3f, seed: f32, amp: f32) -> f32 {
  let o = vec3f(seed * 1.71, seed * 2.33, seed * 0.93);
  let lobes = vnoise(d * 1.55 + o) * 0.55 + vnoise(d * 3.2 + o.yzx + 5.0) * 0.30 + vnoise(d * 6.6 + o.zxy + 11.0) * 0.15;
  var basin = 0.0;
  var rim = 0.0;
  for (var i = 0; i < 4; i++) {
    let h = hash33(vec3f(seed * 7.13, f32(i) * 3.71 + 0.5, 1.37));
    let c = normalize(h * 2.0 - 1.0 + vec3f(0.001, 0.002, 0.003));
    let radius = 0.42 + 0.48 * h.x;
    let x = length(d - c) / radius;
    let bowl = max(1.0 - x * x, 0.0);
    basin = max(basin, bowl * bowl * (0.55 + 0.45 * h.y));
    rim = max(rim, exp(-sqr((x - 1.0) / 0.16)) * (0.55 + 0.45 * h.y));
  }
  return min(1.0 - amp * (0.12 + 0.62 * lobes + 0.70 * basin - 0.10 * rim), 0.9995);
}

@fragment fn fs(in: VS) -> FO {
  var o: FO;
  let b = B[in.id];
  let kind = u32(b.e.w + 0.5);
  let rd = rayDir(in.p.xy);
  let rel = U.cam.xyz - b.c.xyz;
  let ro = w2b(b, rel) / b.e.xyz;
  let rdo = w2b(b, rd) / b.e.xyz;
  let A = dot(rdo, rdo);
  let Bq = 2.0 * dot(ro, rdo);
  let C = dot(ro, ro) - 1.0;
  let disc = Bq * Bq - 4.0 * A * C;
  // Pixel coverage of the limb, from the distance between the ray and the
  // centre: without it a world a few pixels wide is a staircase, or a square.
  let tc = -Bq / (2.0 * A);
  let impact = length(ro + rdo * tc);
  let pixel = max(abs(tc) * 2.0 * U.fwd.w / U.scr.y / b.e.x, 1e-7);
  var cover = clamp((1.0 - impact) / pixel + 0.5, 0.0, 1.0);
  cover = min(cover, 3.14159 / (pixel * pixel));
  if (disc < 0.0 && (tc <= 0.0 || cover <= 0.004)) { discard; }
  let sq = sqrt(max(disc, 0.0));
  var t = (-Bq - sq) / (2.0 * A);
  if (t < 0.0) { t = (-Bq + sq) / (2.0 * A); }
  if (t <= 0.0) { discard; }
  let fp0 = max(t * 2.0 * U.fwd.w / U.scr.y / b.e.x, 1e-7);
  // Irregular bodies carry their relief amplitude in s.w (ringed worlds use
  // that slot for the ring seed, so it is only read when there is no ring).
  let amp = select(b.s.w, 0.0, b.g.z > 0.0);
  let irregular = amp > 0.0 && pixel < 0.25;
  var q = ro + rdo * t;
  if (disc < 0.0) { q = normalize(q); }
  var shapeDir = normalize(q);
  if (irregular) {
    // March the radial height field inside the bounding ellipsoid: the
    // silhouette, the shading normal and the terminator all come from the
    // same shape, instead of a smooth ellipsoid with bump-only relief.
    if (disc < 0.0) { discard; }
    let tExit = (-Bq + sq) / (2.0 * A);
    let rl = length(rdo);
    var tt = max(t, 0.0);
    var tPrev = tt;
    var hPrev = 1.0;
    var hit = false;
    for (var i = 0; i < 64; i++) {
      let qq = ro + rdo * tt;
      let l = max(length(qq), 1e-5);
      let h = l - bodyShape(qq / l, b.m0.w, amp);
      if (h < 0.0004) {
        hit = true;
        if (i > 0 && hPrev > h) { tt = mix(tPrev, tt, hPrev / (hPrev - h)); }
        break;
      }
      tPrev = tt;
      hPrev = h;
      tt += max(h * 0.62, 0.0025) / rl;
      if (tt > tExit) { break; }
    }
    if (!hit) { discard; }
    t = tt;
    q = ro + rdo * t;
    shapeDir = normalize(q);
    cover = 1.0;
  }
  let pobj = q * b.e.xyz;
  var nObj = normalize(q / b.e.xyz);
  var nShape = shapeDir;
  if (irregular) {
    // Normal of the radial surface from two tangent samples.
    let helper = select(vec3f(0.0, 0.0, 1.0), vec3f(1.0, 0.0, 0.0), abs(shapeDir.z) > 0.9);
    let e1 = normalize(cross(shapeDir, helper));
    let e2 = cross(shapeDir, e1);
    let d1 = normalize(shapeDir + e1 * 0.006);
    let d2 = normalize(shapeDir + e2 * 0.006);
    let p0 = shapeDir * bodyShape(shapeDir, b.m0.w, amp);
    let p1 = d1 * bodyShape(d1, b.m0.w, amp);
    let p2 = d2 * bodyShape(d2, b.m0.w, amp);
    nShape = normalize(cross(p1 - p0, p2 - p0));
    if (dot(nShape, shapeDir) < 0.0) { nShape = -nShape; }
    nObj = normalize(nShape / b.e.xyz);
  }
  // Texture coordinates: the shading normal for smooth worlds, the radial
  // direction for irregular ones (their normal swings across every lobe).
  let texP = select(nObj, shapeDir, irregular);
  var n = b2w(b, nObj);
  let hitW = b.c.xyz + b2w(b, pobj);
  // a lower detail budget reads as a wider pixel footprint: octaves fade out
  // smoothly instead of being dropped from the count
  let fp = max(t * 2.0 * U.fwd.w / U.scr.y / b.e.x, 1e-7) * exp2(2.5 * (1.0 - clamp(U.tone.z, 0.3, 1.0)));
  // Close-up detail budget: when one pixel covers only a tiny fraction of the
  // body, spend the extra octaves that are invisible from orbit. This is what
  // prevents a 25,000 km Jupiter view from collapsing into a smooth gradient.
  let closeDetail = smoothstep(0.040, 0.0025, fp);
  let oct = i32(clamp(f32(max(i32(U.misc.y), 2)) + 3.0 * closeDetail, 2.0, 8.0));
  let L = normalize(U.sun.xyz - hitW);
  let sunObj = w2b(b, L);
  let sunA = max(U.sun.w, 0.0006);
  // A mostly empty limb pixel must not occlude: glare, atmosphere and the
  // marker of a sub-pixel world are drawn afterwards over it.
  // Worlds only a few pixels wide write a depth just behind themselves, so the
  // marker centred on them is not punched through by their own disc.
  let behind = select(0.0, 3.0 * b.e.x, pixel > 0.14);
  o.d = select(1e-9, depthOf(t + behind, rd), cover > 0.6);
  if (kind == 0u) {
    let muD = clamp(dot(n, -rd), 0.0, 1.0);
    let tm = U.cam.w * 0.05;
    let sp = normalize(nObj + vec3f(tm, -tm * 0.7, tm * 0.4) * 0.0004);
    // Granulation: convection cells with dark lanes. Contrast is only a few
    // percent and each scale fades before it can alias into sparkle.
    let w1 = clamp(1.0 - fp * 110.0, 0.0, 1.0);
    let w2 = clamp(1.0 - fp * 300.0, 0.0, 1.0);
    var gran = 1.0;
    if (w1 > 0.0) { gran += (0.5 - granule(sp, 70.0)) * 0.20 * w1; }
    if (w2 > 0.0) { gran += (0.5 - granule(sp + 3.3, 190.0)) * 0.14 * w2; }
    gran += (fbmL(sp * 14.0 + vec3f(1.4, 5.2, 2.8), 4, fp * 14.0) - 0.5) * 0.22;
    // supergranulation and the bright magnetic network along its borders
    let wS = clamp(1.0 - fp * 40.0, 0.0, 1.0);
    if (wS > 0.0) {
      let warp = vec3f(fbmL(sp * 31.0, 2, fp * 31.0), fbmL(sp * 31.0 + 5.0, 2, fp * 31.0), fbmL(sp * 31.0 + 9.0, 2, fp * 31.0)) - 0.5;
      gran += (granule(sp + warp * 0.03, 24.0) - 0.5) * 0.13 * wS;
    }
    // The real cycle record: sunspot number, and the butterfly diagram (new
    // spots appear near 30 deg at minimum and drift toward 8 deg).
    let sAct = solarActivity(U.misc.x);
    let cyc = clamp(sAct.x, 0.0, 1.6);
    let activeLat = 0.50 - 0.36 * clamp01(sAct.y * 1.15);
    var umbra = 0.0;
    var penumbra = 0.0;
    var facula = 0.0;
    // ragged outlines: real spots are never circles
    let sw = normalize(nObj + (vec3f(fbmL(nObj * 60.0, 3, fp * 60.0), fbmL(nObj * 60.0 + 7.0, 3, fp * 60.0), fbmL(nObj * 60.0 + 13.0, 3, fp * 60.0)) - 0.5) * 0.022);
    let groups = i32(1.0 + 14.0 * cyc);
    for (var i = 0; i < groups; i++) {
      // each group lives for a few weeks, then another one appears elsewhere
      let life = floor(U.misc.x / 24.0 + f32(i) * 0.37);
      let h = hash33(vec3f(f32(i) * 17.1 + 3.0, life * 0.731, 5.0));
      let h2 = hash33(vec3f(life * 1.37, f32(i) * 9.7, 2.0));
      let lat = select(-1.0, 1.0, h.y > 0.5) * (activeLat + (h.z - 0.5) * 0.16);
      let lon = h.x * TAU;
      let c0 = vec3f(cos(lat) * cos(lon), cos(lat) * sin(lon), sin(lat));
      let far = length(nObj - c0);
      if (far > 0.17) { continue; }
      facula = max(facula, smoothstep(0.15, 0.02, far) * smoothstep(0.50, 0.72, fbmL(nObj * 90.0 + f32(i), 3, fp * 90.0)));
      let radius = (0.010 + 0.028 * h2.x) * (0.75 + 0.35 * cyc);
      // leader and follower of a bipolar pair, plus small pores around them
      let east = normalize(vec3f(-c0.y, c0.x, 0.0));
      for (var k = 0; k < 4; k++) {
        let hk = hash33(vec3f(f32(k) * 5.9, f32(i) * 3.1 + life, 1.0));
        var off = vec3f(0.0);
        var r = radius;
        if (k == 1) { off = -east * radius * 3.4; r = radius * 0.65; }
        if (k > 1) { off = east * (hk.x - 0.6) * radius * 6.0 + cross(c0, east) * (hk.y - 0.5) * radius * 3.0; r = radius * 0.22; }
        let d = length(sw - normalize(c0 + off)) / r;
        let aa = max(fp / r, 0.06);
        umbra = max(umbra, smoothstep(0.48 + aa, 0.48 - aa, d));
        if (k < 2) { penumbra = max(penumbra, smoothstep(1.0 + aa, 1.0 - aa, d)); }
      }
    }
    // radial penumbral filaments
    let fil = 0.78 + 0.44 * fbmL(sw * 520.0, 2, fp * 520.0);
    // Wavelength-dependent limb darkening (Neckel & Labs): the limb is both
    // dimmer and deeper amber than the incandescent white-gold centre.
    let m = max(muD, 0.02);
    let ld = vec3f(pow(m, 0.42), pow(m, 0.58), pow(m, 0.82)) * 0.88 + vec3f(0.12, 0.07, 0.03);
    // Smoothly bridge from an incandescent white solar disc at afar to resolved
    // photospheric granulation, sunspots, and warm limb darkening up close
    // without snapping to dark orange-red.
    let discAng = asin(clamp(b.e.x / max(length(b.c.xyz - U.cam.xyz), 1e-3), 0.0, 1.0));
    let filt = smoothstep(0.012, 0.16, discAng);
    let discTone = mix(vec3f(1.0, 0.62, 0.28), vec3f(1.0, 0.94, 0.82), pow(smoothstep(0.0, 0.88, muD), 0.60));
    let tone = mix(vec3f(1.0, 0.96, 0.88), discTone, filt);
    var plasma = tone * ld * mix(1.0, gran, 0.85 + 0.95 * filt);
    plasma = mix(plasma, plasma * vec3f(0.62, 0.50, 0.36) * fil, clamp01(penumbra - umbra));
    plasma = mix(plasma, plasma * vec3f(0.18, 0.11, 0.07), umbra);
    // faculae are only visible near the limb
    plasma += vec3f(0.55, 0.48, 0.36) * facula * pow(1.0 - muD, 1.6) * (1.0 - penumbra);
    let radiance = min(8.0, mix(5.2, 1.45, filt) / max(U.misc2.z, 1e-3));
    o.col = vec4f(plasma * radiance * cover, cover);
    return o;
  }
  // Static worlds read their surface from the cubemap baked once for the
  // focused body while a pixel spans more than a texel; closer, the procedural
  // surface takes over across one octave.
  let bakeLod = log2(max(fp / max(U.bake.y, 1e-9), 1e-6));
  let baked = U.bake.x > 0.5 && i32(U.bake.x + 0.5) - 1 == i32(in.id);
  let bakeW = select(0.0, smoothstep(0.0, 1.0, bakeLod), baked);
  var s: Surf;
  if (bakeW < 1.0) {
    s = surf(texP, normalize(w2b(b, -rd)), sunObj, kind, b.m0.w, fp, max(oct - select(0, 2, fp > 0.02), 2));
  }
  if (bakeW > 0.0) {
    // dbg=bakeview: tint the baked texels so the hand-over can be inspected
    let lod = clamp(bakeLod, 0.0, U.bake.z);
    let ta = textureSampleLevel(tBakeA, sBake, texP, lod);
    let tb = textureSampleLevel(tBakeB, sBake, texP, lod);
    var k: Surf;
    k.alb = ta.rgb * ta.rgb * select(vec3f(1.0), vec3f(1.6, 0.6, 0.6), U.bake.w > 0.5);
    k.ao = ta.a;
    k.bump = tb.xyz;
    let specCode = floor(tb.w);
    k.spec = specCode * 0.01;
    k.rough = (tb.w - specCode) / 0.98;
    if (bakeW >= 1.0) {
      s = k;
    } else {
      s.alb = mix(s.alb, k.alb, bakeW);
      s.ao = mix(s.ao, k.ao, bakeW);
      s.bump = mix(s.bump, k.bump, bakeW);
      s.spec = mix(s.spec, k.spec, bakeW);
      s.rough = mix(s.rough, k.rough, bakeW);
    }
  }
  if (kind == 5u) {
    // Martian dust season: airborne dust (b.s.y above its clear-sky 0.22)
    // veils the albedo features in butterscotch and flattens their contrast
    // a planet-encircling storm hides nearly everything
    let veil = clamp((b.s.y - 0.22) * 0.9, 0.0, 0.92);
    s.alb = mix(s.alb, mix(vec3f(0.56, 0.36, 0.20), vec3f(0.40, 0.235, 0.115), smoothstep(0.40, 0.92, veil)), veil);
    s.bump *= 1.0 - veil;
  }
  // Universal close-range albedo detail. Each class already has its own
  // meteorological/geological layers, but this screen-space octave is what
  // keeps a 2,000 km flyby from turning into a flat gouache patch.
  let detailMask = smoothstep(0.035, 0.0010, fp);
  let solidDetail = kind != 0u && kind != 2u && kind != 6u && kind != 7u && kind != 8u && kind != 9u;
  if (detailMask > 0.0 && solidDetail) {
    let detail = fbmC(texP * 260.0 + b.m0.w * 3.7, 4, fp * 260.0);
    let detailFine = fbmC(texP * 720.0 + b.m0.w * 7.1, 3, fp * 720.0);
    s.alb *= 1.0 + (detail * 0.30 + detailFine * 0.18) * detailMask;
    // The albedo layers are cheap enough to keep at every close-up; the
    // three-gradient normal field was the dominant fill-rate cost and is left
    // to the class-specific crater/cloud bump fields below.
  }
  if (length(s.bump) > 1e-6) {
    let bt = s.bump - nObj * dot(s.bump, nObj);
    let bl = length(bt);
    let bClamped = select(bt, bt * (0.65 / bl), bl > 0.65);
    // Near the terminator the bump would decide light or shadow for every
    // facet over a band as wide as its tilt (~17 deg), a field of black and
    // white worms; real slopes keep that chaos to a few degrees of longitude.
    let ndlGeom = dot(nObj, normalize(sunObj));
    let termRelief = mix(0.35, 1.0, smoothstep(0.03, 0.32, abs(ndlGeom)));
    let bumpStrength = select(0.38, 0.46, kind == 1u || kind == 4u || kind == 5u || kind == 10u
      || (kind >= 12u && kind <= 33u)) * termRelief;
    nObj = normalize(nObj - bClamped * bumpStrength);
    n = b2w(b, nObj);
  }
  let ndl = dot(n, L);
  let mu0 = clamp(ndl, 0.0, 1.0);
  let mu = clamp(dot(n, -rd), 0.0, 1.0);
  let debugFlags = i32(U.origin.w + 0.5);
  let giant = kind == 6u || kind == 7u || kind == 8u || kind == 9u;
  let termWidth = select(sunA, max(sunA, 0.065), giant || kind == 2u);
  // Beyond the terminator band every use of the shadow terms below is
  // multiplied by zero (shade0, and the ring-shadow fill above ndl -0.02):
  // skip the caster loop and the ring-shadow lookup there. select() would
  // evaluate both, so this is a real branch (no derivatives inside).
  let lightable = ndl > -max(termWidth, 0.02);
  var castShadow = vec3f(1.0);
  if (lightable && (debugFlags & 1) == 0) { castShadow = shadowCast(hitW + n * 0.0002, L, kind); }
  if (lightable && irregular && dot(nShape, normalize(sunObj / b.e.xyz)) > -0.2) {
    // Self-shadowing: lobes and basin walls shade the rest of the body, so
    // the terminator of an irregular moon is ragged, as Cassini saw it.
    let sq3 = normalize(sunObj / b.e.xyz);
    var ts = 0.012;
    var lit = 1.0;
    let start = q * bodyShape(shapeDir, b.m0.w, amp) / max(length(q), 1e-5) + nShape * 0.003;
    for (var i = 0; i < 24; i++) {
      let pp = start + sq3 * ts;
      let l = length(pp);
      if (l >= 1.0) { break; }
      let h = l - bodyShape(pp / l, b.m0.w, amp);
      lit = min(lit, clamp(h * 28.0 / ts + 0.5, 0.0, 1.0));
      if (lit <= 0.0) { break; }
      ts += max(h * 0.7, 0.012);
    }
    castShadow *= lit;
  }
  let shade0 = smoothstep(-termWidth, termWidth, ndl) * castShadow;
  // A ring shadow is dark, not a black hole: light scattered inside the ring
  // slab and ringshine keep a warm residual floor on the planet. The residual
  // is warmer than the sunlight because it has crossed the icy ring material.
  var ringT = 1.0;
  if (lightable && b.g.w > 0.0) { ringT = ringShadow(b, pobj, sunObj, fp); }
  let ringResidual = mix(vec3f(0.075, 0.062, 0.045), vec3f(1.0), ringT);
  let shade = shade0 * ringResidual;
  // Scattering law by body class. Airless regolith is strongly backscattering:
  // Lommel-Seeliger keeps the full Moon flat and turns a crescent into a thin
  // bright arc, with a Hapke opposition surge at zero phase. Mars uses
  // Oren-Nayar dusty regolith; gas & ice giants use chromatic limb darkening.
  let cosPhase = clamp(dot(L, -rd), -1.0, 1.0);
  let airless = kind == 1u || kind == 4u || kind == 10u || kind == 12u || kind == 13u
    || kind == 14u || kind == 16u || kind == 17u || kind == 18u || kind == 21u || kind == 22u
    || kind == 23u || kind == 24u || kind == 25u || kind == 26u || kind == 28u || kind == 29u || kind == 31u || kind == 32u || kind == 33u;
  var brdf = mu0;
  var limbMul = vec3f(1.0);
  if (airless) {
    let ls = 2.0 * mu0 / max(mu0 + mu, 1e-3);
    let sinP = sqrt(max(1.0 - cosPhase * cosPhase, 0.0));
    let tanHalf = sinP / max(1.0 + cosPhase, 1e-3);
    let opp = 1.0 + 0.62 / (1.0 + tanHalf / 0.060);
    // Crater floors fill with shadow at low Sun, but the ambient-occlusion
    // field is a noise field too: at full strength it painted the whole band
    // within 27 deg of the terminator with black blobs.
    let craterShadow = mix(mix(1.0, s.ao, 0.15), 1.0, smoothstep(0.02, 0.45, ndl));
    brdf = mix(mu0, ls, 0.72) * mix(1.0, opp, smoothstep(-0.15, 0.92, cosPhase)) * craterShadow;
  } else if (kind == 5u) {
    // Oren-Nayar dusty regolith + chromatic Martian dust limb darkening.
    let s2 = 0.3844;
    let onA = 1.0 - 0.5 * s2 / (s2 + 0.33);
    let onB = 0.45 * s2 / (s2 + 0.09);
    let sinI = sqrt(max(1.0 - mu0 * mu0, 0.0));
    let sinR = sqrt(max(1.0 - mu * mu, 0.0));
    let lTan = L - n * ndl;
    let vTan = (-rd) - n * dot(n, -rd);
    let tanLen = sqrt(max(dot(lTan, lTan) * dot(vTan, vTan), 1e-8));
    let cosAz = max(dot(lTan, vTan) / tanLen, 0.0);
    brdf = mu0 * (onA + onB * cosAz * max(sinI, sinR) * min(sinI, sinR) / max(max(mu0, mu), 1e-3));
    limbMul = vec3f(1.0) - vec3f(0.22, 0.34, 0.50) * (1.0 - mu);
  } else if (giant) {
    // Lambert with chromatic class-appropriate limb darkening.
    var limbC = vec3f(0.30);
    if (kind == 6u) { limbC = vec3f(0.54, 0.66, 0.82); }
    else if (kind == 7u) { limbC = vec3f(0.52, 0.56, 0.62); }
    else if (kind == 8u) { limbC = vec3f(0.56, 0.40, 0.28); }
    else if (kind == 9u) { limbC = vec3f(0.58, 0.44, 0.30); }
    brdf = mu0;
    limbMul = vec3f(1.0) - limbC * (1.0 - mu);
  } else if (kind == 2u) {
    // Venus' cloud deck is a deep, conservatively scattering aerosol layer with
    // a very short mean free path: it limb-darkens only gently, because the haze
    // column above it puts back most of what the slant path removes.
    brdf = mu0 * (1.0 - 0.28 * (1.0 - mu));
  }
  var col = s.alb * b.s.x * brdf * shade * limbMul;
  if (kind == 3u) {
    // Earth Rayleigh sunset reddening across low-sun land and ocean before the terminator.
    let twiE = smoothstep(-0.04, 0.08, ndl) * (1.0 - smoothstep(0.08, 0.34, ndl)) * shade;
    col *= mix(vec3f(1.0), vec3f(1.16, 0.80, 0.54), twiE * 0.42);
  } else if (kind == 5u) {
    let twiM = smoothstep(-0.14, 0.02, ndl) * (1.0 - smoothstep(0.02, 0.20, ndl)) * shade;
    col += vec3f(0.86, 0.44, 0.24) * b.s.x * twiM * 0.055;
  } else if (kind == 2u) {
    // Venus' terminator is famously soft: sunlight crosses hundreds of km of
    // haze at grazing incidence, so the loss of direct light is smeared over
    // ~10 degrees of phase instead of ending on the geometric terminator.
    let twi = smoothstep(-0.34, 0.03, ndl) * (1.0 - smoothstep(0.03, 0.62, ndl)) * shade;
    col += vec3f(0.95, 0.82, 0.58) * b.s.x * twi * 0.15;
  } else if (giant) {
    // Atmospheric twilight: sunlight grazing the limb crosses a much longer
    // slant path, so a thin warm haze lingers for a few degrees past the
    // geometric terminator instead of clipping to black.
    let twi = smoothstep(-0.20, 0.01, ndl) * (1.0 - smoothstep(0.02, 0.32, ndl)) * shade;
    col += mix(s.alb, vec3f(1.0, 0.74, 0.48), 0.35) * b.s.x * twi * 0.10;
    if (kind == 6u) {
      // The sunlit limb also carries a warm haze rim: at grazing emergence the
      // path is long enough that the deck reads as a pale ochre fringe.
      let rim = smoothstep(0.34, 0.02, mu0) * smoothstep(-0.05, 0.10, ndl);
      col += mix(s.alb, vec3f(1.0, 0.80, 0.58), 0.45) * b.s.x * rim * 0.12 * shade;
    }
  }
  if (s.spec > 0.0) {
    let V = -rd;
    let H = normalize(L + V);
    let nh = clamp(dot(n, H), 0.0, 1.0);
    let nv = clamp(dot(n, V), 0.0, 1.0);
    let fres = 0.02 + 0.98 * pow(max(1.0 - nv, 1e-6), 5.0);
    var spec = 0.0;
    if (kind == 3u) {
      // Ocean sun glint: the sea is never a mirror, so the highlight is a wide,
      // soft glare path with a sharper glitter core riding on it.
      spec = (pow(max(nh, 1e-6), 18.0) * 0.040 + pow(max(nh, 1e-6), 80.0) * 0.14 + pow(max(nh, 1e-6), 320.0) * 0.22)
        * (0.30 + 0.70 * fres);
    } else {
      // C5: rough dielectric microfacet BRDF (GGX NDF + Smith-Schlick masking).
      // This replaces the hand-tuned Blinn lobe for ice and regolith with a
      // physically-shaped response whose width follows the class roughness.
      let a = max(s.rough * s.rough, 1e-3);
      let a2 = a * a;
      let d = a2 / (PI * sqr(nh * nh * (a2 - 1.0) + 1.0) + 1e-6);
      let nl = max(ndl, 1e-3);
      let k = a * 0.5;
      let gv = nv / (nv * (1.0 - k) + k);
      let gl = nl / (nl * (1.0 - k) + k);
      let f0 = 0.02 + 0.10 * smoothstep(0.2, 1.0, s.spec);
      spec = d * gv * gl * (f0 + (1.0 - f0) * pow(max(1.0 - nv, 1e-6), 5.0)) / max(4.0 * nv * nl, 1e-3);
    }
    let tint = select(vec3f(0.95, 0.97, 1.0), vec3f(1.0, 0.95, 0.86), kind == 3u);
    col += tint * spec * s.spec * b.s.x * shade
      * smoothstep(-0.02, 0.10, ndl) * (1.0 - s.cloud * 0.92);
  }
  if (s.cloud > 0.0) {
    let cloudTerm = smoothstep(-0.10, 0.22, ndl);
    let fwd = 0.86 + 0.52 * pow(clamp(cosPhase, 0.0, 1.0), 3.0);
    // Optical thickness: thin cloud lets the dark surface through, thick
    // convective tops are bright. Multiple scattering lifts the cores.
    let thick = smoothstep(0.15, 0.92, s.cloud);
    let cVar = mix(0.60, 1.00, thick);
    // Low sun: the light crosses a long slant path, so the deck reddens.
    let twilight = smoothstep(0.0, 0.24, ndl) * (1.0 - smoothstep(0.24, 0.60, ndl));
    var cloudLit = mix(vec3f(0.80, 0.85, 0.93), vec3f(1.0, 0.99, 0.97), thick * thick) * cVar;
    // Curvature: the deck darkens toward the limb of the globe's sphere.
    cloudLit *= 0.84 + 0.16 * clamp(mu, 0.0, 1.0);
    cloudLit *= mix(vec3f(1.0), vec3f(1.14, 0.84, 0.64), twilight * 0.80);
    cloudLit *= b.s.x * max(ndl * 0.96 + 0.04 * cloudTerm, 0.0) * shade * fwd;
    col = mix(col * (1.0 - s.cloud * 0.30), cloudLit, min(s.cloud, 0.96));
  }
  let night = smoothstep(0.18, -0.30, ndl);
  // true directional planetshine from parent world (Earthshine, Jupitershine, Saturnshine)
  let parIdx = i32(b.m1.w);
  if (parIdx >= 0) {
    let par = B[u32(parIdx)];
    let toPar = normalize(par.c.xyz - hitW);
    let parLit = smoothstep(-0.25, 0.75, dot(normalize(U.sun.xyz - par.c.xyz), -toPar));
    let pnd = max(dot(n, toPar), 0.0);
    col += s.alb * par.k.xyz * b.s.x * pnd * parLit * 0.048 * s.ao;
  }
  // subtle galactic starlight fill so dark hemispheres keep a whisper of depth
  col += s.alb * vec3f(0.00055, 0.00065, 0.00085) * U.misc2.y * b.s.x * night * s.ao;
  // Ringshine: the ring system is a vast, bright reflector and it dominates the
  // night hemisphere of a ringed giant. It also fills in the band that the
  // rings themselves shadow on the day side, which would otherwise be pure
  // black. The ring lights the hemisphere that faces it, and its brightness
  // follows the solar elevation above the ring plane.
  if (b.g.z > b.g.y * 1.2) {
    let ringAlbedo = clamp(b.g.w * b.g.w, 0.0, 1.0);
    let ringUp = select(-1.0, 1.0, sunObj.z >= 0.0);
    // The lit face of the rings lights the hemisphere that faces them; the
    // unlit face still transmits a fraction of the light.
    let face = smoothstep(-0.10, 0.55, nObj.z * ringUp)
      + (1.0 - smoothstep(-0.35, 0.35, nObj.z * ringUp)) * 0.20;
    let ringLit = 0.03 + 0.97 * abs(sunObj.z) / (abs(sunObj.z) + 0.16);
    // Inside the ring shadow band the surface is lit only by the light the
    // rings scatter, which grows as their transmittance falls.
    // only the sunlit hemisphere is filled: the rings cannot light the night side
    // from inside the shadow cone, and the day side is what the shadow band cuts.
    let shadowFill = (1.0 - ringT) * smoothstep(-0.02, 0.06, ndl);
    let satLatVis = select(1.0, 0.25 + 0.75 * smoothstep(0.02, 0.38, abs(nObj.z)) * (1.0 - smoothstep(0.72, 0.96, abs(nObj.z))), kind == 7u);
    let shineTint = select(vec3f(0.90, 0.92, 0.96), vec3f(0.98, 0.93, 0.83), kind == 7u);
    col += s.alb * shineTint * b.s.x * ringAlbedo * (face * ringLit * satLatVis * 0.26 + shadowFill * 0.085);
  }
  if (kind == 3u || kind == 6u || kind == 7u || kind == 9u || kind == 11u) {
    col += s.emis * (1.0 - smoothstep(-0.12, 0.0, ndl)) * (1.0 - s.cloud * 0.75) * b.s.x;
  }
  if (kind == 2u) {
    // Venus' night side is not black. The O2(a1Dg) airglow at 1.27 um and the
    // faint visible nightside emission form a thin arc over the dark limb, plus
    // a whisper of ashen light across the disk.
    let dark = 1.0 - smoothstep(-0.30, 0.04, ndl);
    let arc = pow(max(1.0 - mu, 1e-6), 9.0);
    col += vec3f(0.22, 0.56, 0.30) * (arc * 0.0075 + 0.0016) * dark * max(b.s.x, 0.05);
  }
  if (b.g.x > 0.0) {
    // the surface keeps only a whisper of rim light: W_GLOW does the scattering
    let rim = pow(max(1.0 - mu, 1e-6), 3.8) * smoothstep(-0.18, 0.32, ndl);
    let rimGain = select(0.14, 0.18, kind == 3u);
    col += b.k.xyz * rim * b.s.x * rimGain * shade;
    let term = exp(-sqr(ndl / 0.035)) * smoothstep(-0.10, 0.04, ndl);
    // Rayleigh forward-scatter at the terminator: warm for dusty/terrestrial
    // skies, cold blue for the methane giants (Uranus, Neptune).
    let termCol = select(vec3f(1.0, 0.34, 0.10), vec3f(0.42, 0.60, 1.0), kind == 8u || kind == 9u);
    col += termCol * term * 0.010 * b.s.x * shade;
  }
  col = select(vec3f(0.0), max(col, vec3f(0.0)), all(col == col));
  o.col = vec4f(col * cover, cover);
  return o;
}
`;

// ---------------------------------------------------------------------------
// atmospheres and the solar corona: additive, integrated along the view ray
// ---------------------------------------------------------------------------
const W_GLOW = W_LIB + W_RINGS + W_BIND + /*wgsl*/`
// Io's great umbrella plumes: lat, east lon, canopy height and radius (Io radii).
const IO_PLUMES = array<vec4f, 4>(
  vec4f(-19.0, 105.0, 0.165, 0.33), vec4f(63.0, -122.0, 0.18, 0.30),
  vec4f(-2.0, -153.0, 0.05, 0.085), vec4f(-45.0, -56.0, 0.05, 0.075)
);
fn ioPlumeDir(latD: f32, lonD: f32) -> vec3f {
  let a = radians(latD); let o = radians(lonD);
  return vec3f(cos(a) * cos(o), cos(a) * sin(o), sin(a));
}
struct VS { @builtin(position) p: vec4f, @location(0) @interpolate(flat) id: u32 };
struct FO { @location(0) col: vec4f, @builtin(frag_depth) d: f32 };
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VS {
  var o: VS;
  let b = B[ii];
  let corner = vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - 1.0;
  let kind = u32(b.e.w + 0.5);
  var r = b.c.w * (1.0 + max(b.g.x, 0.0));
  if (kind == 0u) {
    // the quad must hold both the corona (4.5 R) and the far-field glare
    let distS = max(length(b.c.xyz - U.cam.xyz), 1e-3);
    r = max(b.c.w * 4.5, 0.17 * distS);
  }
  else if (kind == 16u) { r = b.c.w * 1.32; }
  else if (kind == 29u) { r = max(b.c.w * 180.0, b.s.z * 1.15); }
  o.p = projectQuad(b.c.xyz, r, 1.25, 0.004, corner);
  o.id = ii;
  return o;
}
@fragment fn fs(in: VS) -> FO {
  var o: FO;
  let b = B[in.id];
  let rd = rayDir(in.p.xy);
  let kind = u32(b.e.w + 0.5);
  let rel = U.cam.xyz - b.c.xyz;
  let R = b.e.x;
  if (kind == 0u) {
    let oc = b.c.xyz - U.cam.xyz;
    let tc = dot(oc, rd);
    if (tc <= 0.0) { discard; }
    let off = oc - rd * tc;
    let perp = length(off);
    let x = perp / R;
    let dist = max(length(oc), 1e-3);
    let discAng = asin(clamp(R / dist, 0.0, 1.0));
    let ang = atan2(perp, tc);
    // Smoothly blend from far optical glare to resolved corona and warm chromosphere
    let far = smoothstep(0.16, 0.012, discAng);
    let haloR = 0.16;
    let xMax = max(4.5, haloR * dist / R);
    if (x < 0.985 || x > mix(4.5, xMax, far)) { discard; }
    o.d = depthOf(max(tc, U.upv.w * 2.0), rd);
    var col = vec3f(0.0);
    if (far < 0.999 && x < 4.5) {
      let dir = normalize(w2b(b, off));
      let tm = U.cam.w * 0.01;
      let streamer = fbm(dir * 3.2 + vec3f(3.0, tm, -tm), 4);
      // fine rays: structure that depends on direction only, bent slightly outward
      let rays = fbm(dir * (17.0 + x * 0.9) + vec3f(tm * 2.0, 5.0, 1.0), 3);
      let loops = fbm(dir * 9.0 + vec3f(1.0, -tm, tm), 3);
      let win = smoothstep(4.5, 1.6, x);
      let edge = smoothstep(0.985, 1.004, x);
      // K-corona: steep radial fall-off, shaped by the 11-year cycle (the
      // same phase as the sunspots). At minimum the streamers lie along the
      // equator in long wings and fine plumes fan out of the polar coronal
      // holes (eclipses of 2008, 2019); at maximum streamers stand at every
      // latitude and the corona is round and brighter (1980, 2024).
      let cycC = clamp(solarActivity(U.misc.x).x, 0.0, 1.0);
      let eqA = mix(1.15, 0.12, cycC);
      let eq = 1.0 - 0.45 * eqA + eqA * exp(-sqr(dir.z / mix(0.30, 0.60, cycC)))
        * (1.0 + (1.0 - cycC) * 0.9 * smoothstep(1.4, 3.5, x));
      let plumes = (1.0 - cycC) * smoothstep(0.72, 0.94, abs(dir.z)) * smoothstep(0.50, 0.80, rays) * 1.4;
      let k = (0.11 * exp(-(x - 1.0) * 9.0) + 0.034 / pow(max(x, 1.0), 3.4))
        * ((0.30 + 1.20 * smoothstep(0.30, 0.75, streamer)) * (0.25 + 1.50 * smoothstep(0.28, 0.76, rays)) * eq + plumes)
        * (0.75 + 0.50 * cycC);
      col = mix(vec3f(1.0, 0.84, 0.62), vec3f(0.98, 0.93, 0.86), smoothstep(1.0, 1.8, x)) * k * win * edge;
      // chromosphere and prominences: thin, H-alpha glow along the magnetic arches
      let chromo = exp(-(x - 1.0) * 130.0) * edge;
      let arch = smoothstep(0.66, 0.84, fbm(dir * 5.0 + vec3f(8.0, tm * 2.0, 0.0), 3));
      // arcs of plasma: thin filaments where a warped noise crosses its mean
      let q = dir * 11.0 + vec3f(x * 14.0, tm, -x * 9.0);
      let thread = sqr(clamp01(1.0 - abs(fbm(q, 4) - 0.5) * 9.0));
      let height = exp(-max(x - 1.0, 0.0) / (0.025 + 0.085 * smoothstep(0.45, 0.80, loops))) * edge;
      let prom = thread * height * arch;
      col += vec3f(1.0, 0.42, 0.14) * (chromo * 0.30 + prom * 1.15);
      col *= 4.6 * (1.0 - far);
    }
    if (far > 0.001 && ang < haloR) {
      let q = max(ang - discAng, 0.0);
      let window = sqr(clamp01(1.0 - ang / haloR));
      let core = exp(-sqr(q / 0.0022)) * 1.4;
      let wing = 0.20 / (1.0 + sqr(q / 0.0075)) + 0.050 / (1.0 + sqr(q / 0.030));
      // Keep the glare the same on screen whatever the exposure is set to:
      // it is produced inside the camera, by a source that always saturates.
      let comp = 1.2 / pow(max(U.misc2.z, 0.3), 0.92);
      col += vec3f(1.0, 0.93, 0.82) * (core + wing) * window * far * comp;
    }
    o.col = vec4f(col, 1.0);
    return o;
  }
  // Comets: a green C2/CN coma, a straight blue ion tail streaming exactly
  // anti-sunward with kinks and streamers, and a broad yellow-white dust tail
  // that curves back along the orbit because its grains are pushed out more
  // gently. Activity rises as r^-4 inside ~3 AU; far out only the nucleus.
  if (kind == 29u) {
    let act = b.s.y;
    if (act < 0.002) { discard; }
    let actB = act / (1.0 + act * 0.6);
    let tailLen = max(b.s.z, R * 6.0);
    let antiSun = normalize(b.c.xyz - U.sun.xyz);
    let az = b.g.y - 10.0;
    let el = -b.g.z - 2.0;
    let vel = vec3f(cos(el) * cos(az), cos(el) * sin(az), sin(el));
    let lagRaw = vel - antiSun * dot(vel, antiSun);
    let lag = -lagRaw / max(length(lagRaw), 1e-4);
    let oc = U.cam.xyz - b.c.xyz;
    // ion tail: closest point between the view ray and the straight tail
    let bDot = dot(rd, antiSun);
    let denom = max(1.0 - bDot * bDot, 1e-4);
    let sIon = clamp((dot(oc, antiSun) - dot(oc, rd) * bDot) / denom, 0.0, tailLen);
    let tIon = dot(b.c.xyz + antiSun * sIon - U.cam.xyz, rd);
    let pIon = U.cam.xyz + rd * max(tIon, 0.0) - b.c.xyz;
    let uIon = dot(pIon, antiSun) / tailLen;
    let radIon = length(pIon - antiSun * max(dot(pIon, antiSun), 0.0));
    // dust tail: a curve bent back along the orbit, as four segments
    var bestD = 1e30;
    var bestU = 0.0;
    var bestT = 0.0;
    var prev = vec3f(0.0);
    for (var k = 1; k <= 4; k++) {
      let u = f32(k) / 4.0;
      let next = antiSun * (u * tailLen * 0.80) + lag * (u * u * tailLen * 0.30);
      let seg = next - prev;
      let segL = max(length(seg), 1e-6);
      let sd = seg / segL;
      let w0 = prev - oc;
      let bb = dot(rd, sd);
      let den = max(1.0 - bb * bb, 1e-5);
      let sc = clamp((dot(w0, rd) * bb - dot(w0, sd)) / den, 0.0, segL);
      let q = prev + sd * sc;
      let tq = dot(q - oc, rd);
      let dq = length(oc + rd * max(tq, 0.0) - q);
      if (dq < bestD) { bestD = dq; bestU = (f32(k - 1) + sc / segL) / 4.0; bestT = tq; }
      prev = next;
    }
    let comaR = tailLen * 0.012 + R * 3.0;
    let tComa = max(dot(-oc, rd), 0.0);
    let dComa = length(oc + rd * tComa);
    // column density of a freely expanding coma falls as 1/rho
    // (from inside, only the column ahead of the camera is in view)
    let coma = 0.022 * comaR / (dComa + comaR * 0.06) * exp(-dComa / (comaR * 2.5))
      // from inside, only the column ahead of the camera is in view
      * (0.25 + 0.75 * smoothstep(0.0, comaR * 0.6, length(oc)));
    // ion streamers and disconnection kinks drift down the tail
    let ionWidth = comaR * 0.5 + tailLen * 0.012 * max(uIon, 0.0);
    let streamers = 0.55 + 0.75 * fbm(vec3f(radIon / ionWidth * 2.5, uIon * 9.0 - U.cam.w * 0.05, 1.7), 3);
    let ionFade = smoothstep(-0.02, 0.05, uIon) * pow(clamp01(1.0 - uIon), 1.4);
    let ion = exp(-sqr(radIon / ionWidth)) * ionFade * streamers * 0.20;
    let dustWidth = comaR * 0.8 + tailLen * 0.10 * bestU;
    let dustFade = smoothstep(0.0, 0.06, bestU) * pow(clamp01(1.0 - bestU), 1.7);
    let dust = exp(-sqr(bestD / dustWidth)) * dustFade * 0.16;
    // Deep inside the coma the exposure is set for the dark nucleus, and the
    // glow all around would wash the frame out: Giotto saw a dark sky with
    // the lit nucleus and its jets. Fade the diffuse light near the nucleus.
    let inside = mix(0.06, 1.0, smoothstep(comaR * 0.05, comaR * 0.9, length(oc)));
    let col = (vec3f(0.34, 0.66, 1.0) * ion + vec3f(1.0, 0.90, 0.72) * dust
      + mix(vec3f(0.52, 1.0, 0.66), vec3f(1.0, 0.96, 0.88), 0.45) * coma) * b.s.x * actB * inside;
    if (max(col.r, max(col.g, col.b)) < 1e-5) { discard; }
    o.col = vec4f(col, 1.0);
    let tNear = select(tIon, bestT, dust > ion);
    o.d = depthOf(max(select(tNear, tComa, coma > max(ion, dust)), 1e-4), rd);
    return o;
  }
  if (b.g.x <= 0.0) { discard; }
  // raymarch in body-local ellipsoid-normalized space so oblate planets have a tight, gap-free atmosphere
  let ro = w2b(b, rel) / b.e.xyz;
  let rdo = w2b(b, rd) / b.e.xyz;
  let rdl = length(rdo);
  let rdn = rdo / rdl;
  let shell = select(select(select(select(select(1.0 + b.g.x * 1.35, 1.0 + b.g.x * 0.90, kind == 2u), 1.30, kind == 16u), 1.22, kind == 11u), 1.23, kind == 15u), 1.16, kind == 10u);
  let hitA = raySphere(ro, rdn, shell);
  if (hitA.y <= 0.0) { discard; }
  let s0 = max(hitA.x, 0.0);
  var s1 = hitA.y;
  let hitP = raySphere(ro, rdn, 1.0);
  if (hitP.y > 0.0) { s1 = min(s1, max(hitP.x, 0.0)); }
  if (s1 <= s0) { discard; }
  let steps = i32(clamp(U.misc.w * 2.5, 8.0, 22.0));
  let ds = (s1 - s0) / f32(steps);
  var acc = vec3f(0.0);
  var tr = vec3f(1.0);
  let sunDirW = normalize(U.sun.xyz - b.c.xyz);
  let sunDirB = normalize(w2b(b, sunDirW));
  let cosT = dot(rd, sunDirW);
  // Rayleigh phase (normalised, 3/16pi (1+cos^2)) and a forward-peaked Mie lobe
  let phR = 0.0597 * (1.0 + cosT * cosT);
  // Venus' deck is aerosol-dominated: its H2SO4 droplets forward-scatter hard
  // (g~0.82), which is why the crescent horns blaze and the full disk is only
  // moderately bright.
  let phM = phaseHG(cosT, select(0.76, 0.82, kind == 2u)) * select(2.6, 2.6, kind == 2u);
  // A Martian global storm shows on the disc through the surface veil; its
  // limb haze only thickens a little, or the planet would turn pale cream.
  let dens = select(max(b.s.y, 0.02), min(b.s.y, 0.80), kind == 5u);
  var H = max(b.g.x * select(0.26, 0.20, kind == 2u), 0.003);
  if (kind == 16u) { H = b.g.x * 0.45; } // Enceladus: a tall, tenuous plume shell
  // Optical depth per unit path: Rayleigh scattering scales as 1/lambda^4, so
  // squaring the tint reproduces the blue-dominant extinction of a real sky and
  // makes sunsets red without a hand-tuned colour ramp. A grey Mie term carries
  // the aerosol forward-scattering aureole. Earth lands on the real values
  // (vertical tau ~0.03/0.10/0.30 in R/G/B).
  let tintSq = b.k.xyz * b.k.xyz;
  let betaR = tintSq * (select(0.22, 0.16, kind == 2u) * dens / H);
  // Earth carries less grey aerosol than the hazy giants; Venus' aerosol
  // extinction rises toward the blue, so its limb and terminator turn cream.
  let betaM = vec3f(select(select(0.105, 0.070, kind == 3u), 0.16, kind == 2u) * dens / H)
    * select(vec3f(1.0), vec3f(1.0, 0.93, 0.78), kind == 2u);
  // Earth's ozone layer: a thin UV-absorbing Chapmann layer that also gives
  // the twilight its characteristic deep-blue zenith and warm horizon.
  let betaO = select(vec3f(0.0), vec3f(0.0012, 0.0048, 0.0008) * dens / H, kind == 3u);
  for (var i = 0; i < steps; i++) {
    let s = s0 + ds * (f32(i) + 0.5);
    let local = ro + rdn * s;
    let r = length(local);
    let h = r - 1.0;
    if (h < 0.0) { continue; }
    // Enceladus south-polar cryovolcanic ice geyser plumes, strongest at apoapsis.
    // Low-frequency, slowly animated noise with a wide soft cutoff: the plume is
    // a diffuse fan, not a speckle field, and it must never read as dither noise.
    if (kind == 16u && h > b.g.x) {
      let sp = smoothstep(-0.70, -0.95, local.z / r);
      let jet = smoothstep(0.38, 0.78, fbm(vec3f(local.xy * 6.0, h * 9.0 - U.cam.w * 0.03), 3));
      let pf = sp * jet * exp(-h * 5.5) * smoothstep(0.34, 0.06, h) * b.s.z;
      acc += vec3f(0.72, 0.88, 1.0) * pf * (0.35 + 0.65 * phM) * ds * 0.9;
      continue;
    }
    // Io's volcanic umbrellas: sulphur and SO2 thrown up ballistically fall
    // back on a dome-shaped canopy, with a faint central column. Fine
    // particles forward-scatter, so they glow bluish on the limb.
    if (kind == 11u && h > b.g.x) {
      let up = local / r;
      var pf = 0.0;
      for (var i = 0; i < 4; i++) {
        let v = IO_PLUMES[i];
        let ang = acos(clamp(dot(up, ioPlumeDir(v.x, v.y)), -1.0, 1.0));
        if (ang < v.w * 1.3) {
          let x = ang / v.w;
          let top = v.z * (1.0 - 0.6 * x * x);
          let canopy = exp(-sqr((h - top) / (v.z * 0.22))) * smoothstep(1.25, 0.75, x);
          let column = exp(-x * x * 18.0) * (1.0 - smoothstep(0.0, v.z, h)) * 0.35;
          let fil = 0.55 + 0.45 * fbm(vec3f(up * 26.0 + vec3f(h * 30.0)), 2);
          pf += (canopy + column) * fil / v.z * 0.05;
        }
      }
      let lit = smoothstep(-0.30, 0.08, dot(up, sunDirB));
      acc += vec3f(0.60, 0.76, 1.0) * pf * lit * (0.20 + 0.80 * phM) * ds * 0.75;
      continue;
    }
    // Titan's detached haze (Cassini ISS): a thin, blue-scattering shell of
    // fine aerosols ~500 km up, separated from the orange main haze by a gap.
    if (kind == 10u && h > b.g.x * 1.35) { continue; }
    if (kind == 15u && h > b.g.x * 1.35) {
      let up = local / r;
      let lit = smoothstep(-0.25, 0.10, dot(up, sunDirB));
      let layer = exp(-sqr((h - 0.192) / 0.011));
      acc += vec3f(0.50, 0.70, 1.0) * layer * lit * (0.25 + 0.75 * phM) * ds * 0.06;
      continue;
    }
    if (h > shell - 1.0) { continue; }
    // pure exponential scale height with a short cutoff at the top of the shell:
    // no extended faint haze, so the disk stays crisp and the limb concentrates
    // its light where the chord is long.
    let densH = exp(-h / H) * (1.0 - smoothstep((shell - 1.0) * 0.70, shell - 1.0, h));
    let up = local / r;
    let muS = dot(up, sunDirB);
    let sigR = betaR * densH;
    let sigM = betaM * densH;
    let sunSide = smoothstep(select(-0.16, -0.22, kind == 2u), select(0.10, 0.12, kind == 2u), muS);
    // Samples in the planet's shadow add nothing: skip their shadow rays
    // (caster loop + ring lookup), the costliest part of the march.
    if (sunSide > 0.0) {
      let wPos = b.c.xyz + b2w(b, local * b.e.xyz);
      var sh = shadowCast(wPos, sunDirW, kind);
      if (b.g.w > 0.0) { sh *= ringShadow(b, local * b.e.xyz, sunDirB, 0.0); }
      // sun transmittance along the light ray: a Chapman-like airmass is enough to
      // produce the whole blue-to-red terminator gradient
      let am = min(1.0 / max(muS, 0.022), 45.0);
      let odSun = (betaR + betaM + betaO) * H * am * densH;
      let sunT = exp(-odSun);
      acc += (sigR * phR + sigM * phM) * sunT * sunSide * sh * tr * ds;
    }
    tr *= exp(-(sigR + sigM * 1.12 + betaO * densH) * ds);
  }
  // Noctilucent clouds (polar mesospheric clouds): ice on meteoric dust at
  // 83 km, at 55-75 deg in the summer hemisphere from late May to August (and
  // late November to February in the south). They shine electric blue only in
  // deep twilight, sunlit while the ground below is dark. The layer is a few
  // km thick, far below the raymarch step, so its two crossings are found
  // analytically and the column through the shell is added directly.
  if (kind == 3u) {
    let rN = 1.0 + 83.0 / 6371.0;
    let hitN = raySphere(ro, rdn, rN);
    for (var k = 0; k < 2; k++) {
      let sN = select(hitN.x, hitN.y, k == 1);
      if (hitN.y <= 0.0 || sN <= 0.0 || (hitP.y > 0.0 && sN > max(hitP.x, 0.0))) { continue; }
      let upN = (ro + rdn * sN) / rN;
      let path = 0.0012 / max(abs(dot(upN, rdn)), 0.035);
      let muSN = dot(upN, sunDirB);
      let twilight = smoothstep(-0.18, -0.12, muSN) * (1.0 - smoothstep(-0.07, 0.0, muSN));
      let summer = smoothstep(0.22, 0.36, sunDirB.z * sign(upN.z));
      let polar = smoothstep(0.80, 0.86, abs(upN.z)) * (1.0 - smoothstep(0.95, 0.975, abs(upN.z)));
      let billow = smoothstep(0.30, 0.75, fbm(upN * vec3f(45.0, 45.0, 70.0) + vec3f(U.cam.w * 0.002, 0.0, 0.0), 3));
      acc += vec3f(0.42, 0.68, 1.0) * path * twilight * summer * polar * billow * 7.0;
    }
  }
  // Pluto's haze (New Horizons): some twenty thin layers up to ~200 km of
  // tiny tholin particles that scatter blue and glow hardest backlit. Six
  // representative layers, each found analytically like the NLC shell.
  if (kind == 10u) {
    for (var k = 0; k < 6; k++) {
      let hk = 0.012 + f32(k) * 0.022;
      let hitK = raySphere(ro, rdn, 1.0 + hk);
      for (var j = 0; j < 2; j++) {
        let sK = select(hitK.x, hitK.y, j == 1);
        if (hitK.y <= 0.0 || sK <= 0.0 || (hitP.y > 0.0 && sK > max(hitP.x, 0.0))) { continue; }
        let upK = (ro + rdn * sK) / (1.0 + hk);
        let pathK = 0.0025 / max(abs(dot(upK, rdn)), 0.04);
        let litK = smoothstep(-0.15, 0.10, dot(upK, sunDirB));
        acc += vec3f(0.45, 0.65, 1.0) * pathK * litK * exp(-hk / 0.06) * (0.3 + 0.7 * phM) * 1.5;
      }
    }
  }
  // faint night-side airglow so the limb never goes perfectly black
  let upV = normalize(ro);
  let nightSky = smoothstep(0.10, -0.25, dot(upV, sunDirB)) * exp(-max(length(ro) - 1.0, 0.0) / max(H * 2.6, 0.004));
  // Airglow is a per-world colour, not a generic green rim: Pluto's tenuous
  // methane atmosphere is blue, Titan's organic haze is amber, Triton's thin
  // N2 atmosphere is cyan, and the giants carry their own methane/ammonia hue.
  var glowColor = vec3f(0.18, 0.42, 0.82);
  var glowAmp = 0.0035;
  var gain = 7.0;
  if (kind == 3u) {
    // Earth's limb reads slightly brighter than the generic shell so the blue
    // crescent holds up against the sunlit disc.
    glowColor = vec3f(0.18, 0.62, 0.34);
    glowAmp = 0.012;
    gain = 6.6;
  } else if (kind == 2u) {
    glowColor = vec3f(0.20, 0.60, 0.32);
    glowAmp = 0.006;
    gain = 4.0;
  } else if (kind == 10u) {
    glowColor = vec3f(0.20, 0.42, 0.90);
    glowAmp = 0.0050;
    gain = 5.2;
  } else if (kind == 15u) {
    glowColor = vec3f(0.92, 0.52, 0.20);
    glowAmp = 0.0055;
    gain = 4.8;
  } else if (kind == 17u) {
    glowColor = vec3f(0.18, 0.62, 0.82);
    glowAmp = 0.0045;
    gain = 5.0;
  } else if (kind == 6u) {
    glowColor = vec3f(0.24, 0.55, 0.92);
    glowAmp = 0.0016;
    gain = 5.5;
  } else if (kind == 7u) {
    glowColor = vec3f(0.62, 0.62, 0.56);
    glowAmp = 0.0013;
    gain = 4.5;
  } else if (kind == 8u) {
    glowColor = vec3f(0.22, 0.72, 0.86);
    glowAmp = 0.0016;
    gain = 4.8;
  } else if (kind == 9u) {
    glowColor = vec3f(0.18, 0.52, 0.94);
    glowAmp = 0.0019;
    gain = 4.8;
  }
  acc += glowColor * nightSky * glowAmp;
  o.col = vec4f(acc * b.s.x * gain, 1.0);
  o.d = depthOf(s0 / rdl, rd);
  return o;
}
`;

// ---------------------------------------------------------------------------
// rings: ray-plane intersection, Cassini two-sided radiative transfer,
// planet shadow with atmospheric refraction, density/bending waves, wakes
// ---------------------------------------------------------------------------
const W_RING = W_LIB + W_RINGS + W_BIND + /*wgsl*/`
struct FO { @location(0) col: vec4f, @builtin(frag_depth) d: f32 };
struct RO { @builtin(position) p: vec4f, @location(0) @interpolate(flat) id: u32 };
// Light reflected by the planet onto the rings ("Saturnshine"). The planet is
// a large, close source: its solid angle grows toward the inner rings, and its
// illuminated fraction follows the Sun-planet-ring phase.
fn ringPlanetShine(b: Body, pe: vec3f, sunDir: vec3f) -> vec3f {
  let r = max(length(pe), 1.0005);
  let omega = TAU * (1.0 - sqrt(max(1.0 - 1.0 / (r * r), 0.0)));
  let cosPhase = clamp(dot(pe / r, sunDir), -1.0, 1.0);
  let illum = 0.5 * (1.0 + cosPhase);
  var tint = vec3f(1.0, 0.91, 0.76);
  var planetAlbedo = 0.50;
  if (b.k.w >= 0.5 && b.k.w < 1.5) { tint = vec3f(0.72, 0.88, 1.0); planetAlbedo = 0.45; }
  else if (b.k.w >= 1.5 && b.k.w < 2.5) { tint = vec3f(0.55, 0.72, 1.0); planetAlbedo = 0.40; }
  else if (b.k.w >= 3.5) { tint = vec3f(0.86, 0.86, 0.86); planetAlbedo = 0.70; }
  else if (b.k.w >= 2.5) { tint = vec3f(0.95, 0.85, 0.72); planetAlbedo = 0.45; }
  return tint * (planetAlbedo * (omega / PI) * illum * 0.14);
}
// Outward-propagating chirped Lin-Shu spiral density wave, faded out cleanly
// before local frequency aliases.
fn spiralWave(r: f32, rRes: f32, span: f32, k: f32, m: f32, ang: f32, fp: f32) -> f32 {
  let dr = r - rRes;
  if (dr <= 0.0 || dr > span * 1.4) { return 0.0; }
  let env = smoothstep(0.0, span * 0.08, dr) * exp(-dr / max(span * 0.42, 1e-5));
  let phase = k * dr * dr + m * ang;
  let fLoc = (2.0 * k * dr) / TAU;
  return sin(phase) * env * lod(fp, fLoc);
}
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> RO {
  var o: RO;
  let b = B[ii];
  let corner = vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - 1.0;
  o.p = projectQuad(b.c.xyz, b.c.w * b.g.z, 1.35, 0.004, corner);
  o.id = ii;
  return o;
}
@fragment fn fs(in: RO) -> FO {
  var o: FO;
  let b = B[in.id];
  let rd = rayDir(in.p.xy);
  let ro = w2b(b, U.cam.xyz - b.c.xyz);
  let rdo = w2b(b, rd);
  // Compute r and its derivative before any discard: WGSL derivatives must be
  // evaluated in uniform control flow, and a branchy ray miss is not uniform.
  let dz = rdo.z;
  let denom = select(1e-6, dz, abs(dz) >= 1e-6);
  let t = -ro.z / denom;
  let p = ro + rdo * t;
  let r = length(p.xy) / b.e.x;
  let fp = max(fwidth(r), 1e-6);
  // Planet-shadow coordinates and their screen derivatives, taken here while
  // control flow is still uniform.
  let pe0 = p / b.e.xyz;
  let sde0 = normalize(w2b(b, normalize(U.sun.xyz - (b.c.xyz + b2w(b, p)))) / b.e.xyz);
  let along0 = dot(pe0, sde0);
  let perp0 = sqrt(max(dot(pe0, pe0) - along0 * along0, 0.0));
  let fperp = fwidth(perp0);
  let falong = fwidth(along0);
  // Soft inner/outer edges: a hard discard at the ring boundary aliases into a
  // detached triangular shard when the ring plane crosses the limb at a very
  // shallow angle. Fading over one footprint keeps the edge continuous.
  let edge = smoothstep(b.g.y - fp, b.g.y + fp, r) * (1.0 - smoothstep(b.g.z - fp, b.g.z + fp, r));
  // A ray that hits the planet before the ring must not paint the far ring
  // through the globe. Test in the ellipsoid-normalised frame so planetHit is
  // in the same units as t.
  let rdoE = rdo / b.e.xyz;
  let rdoELen = max(length(rdoE), 1e-6);
  let planetHit = raySphere(ro / b.e.xyz, rdoE / rdoELen, 1.0);
  let limbHit = raySphere(ro / b.e.xyz, rdoE / rdoELen, 1.0025);
  let hiddenByPlanet = planetHit.x > 0.0 && (planetHit.x / rdoELen) < t;
  if (abs(dz) < 1e-7 || t <= 0.0) { discard; }
  if (hiddenByPlanet || edge < 0.002) { discard; }
  if (r < b.g.y || r > b.g.z) { discard; }
  let ang = atan2(p.y, p.x);

  var depth = 0.0;
  var alb = 0.60;
  var hue = vec3f(0.55, 0.51, 0.46);
  var dust = 0.15;
  var bendShade = 1.0;
  var waveAl = 0.0;

  let pe = p / b.e.xyz;
  let sd = normalize(w2b(b, normalize(U.sun.xyz - (b.c.xyz + b2w(b, p)))));
  let sde = normalize(sd / b.e.xyz);

  if (b.k.w < 0.5) {
    // Scalloped Pan moonlet edge ripples flanking the Encke gap.
    var rLookup = r;
    if (abs(r - 2.2145) < 0.012 && fp < 0.0025) {
      let panEnv = smoothstep(0.012, 0.003, abs(r - 2.2145)) * smoothstep(0.0025, 0.0004, fp);
      rLookup += 0.00028 * sin(ang * 19.0 + 0.5) * panEnv;
    }
    let lut = ringLutSample(b, rLookup, fp);
    depth = lut.r;
    alb = lut.g;
    var warmth = lut.b;
    dust = lut.a;

    // Braided multi-strand F ring (core + dusty forward-scatter envelope + helical strands).
    if (r > 2.312) {
      let fCtr = 2.3235 + 0.00095 * sin(ang * 2.0 + 0.4) + 0.00042 * sin(ang * 7.0 - 1.2);
      let clumpN = 0.60 + 0.75 * vnoise(vec3f(cos(ang) * 4.5, sin(ang) * 4.5, 3.1));
      let fCore = rring(r, fCtr, 0.00090, 0.24 * clumpN, fp);
      let fHalo = rring(r, fCtr, 0.0020, 0.045, fp);
      let fInner = rring(r, fCtr - 0.0028 + 0.0011 * sin(ang * 3.0 + 0.9), 0.00048, 0.070 * (0.7 + 0.6 * sin(ang * 5.0)), fp);
      let fOuter = rring(r, fCtr + 0.0028 - 0.0010 * sin(ang * 3.0 - 0.7), 0.00048, 0.065 * (0.7 + 0.6 * cos(ang * 4.0)), fp);
      let fTot = fCore + fHalo + fInner + fOuter;
      depth = max(depth * 0.15, fTot);
      let fMask = clamp(fTot * 6.0, 0.0, 1.0);
      alb = mix(alb, 0.74, fMask);
      warmth = mix(warmth, -0.18, fMask);
      dust = max(dust, 0.95 * fMask);
    }

    // Real chirped Lin-Shu spiral density waves (Janus & Mimas resonances)
    // plus the inward-propagating Mimas 5:3 vertical bending wave.
    if (fp < 0.0045) {
      var dw = 0.0;
      dw += spiralWave(r, 1.596, 0.014, 280000.0, 2.0, ang, fp) * 0.22; // Janus 2:1 in B1
      dw += spiralWave(r, 2.078, 0.016, 260000.0, 4.0, ang, fp) * 0.14; // Janus 4:3 in inner A
      dw += spiralWave(r, 2.164, 0.014, 300000.0, 5.0, ang, fp) * 0.14; // Janus 5:4 in mid A
      dw += spiralWave(r, 2.195, 0.018, 250000.0, 5.0, ang, fp) * 0.20; // Mimas 5:3 density wave
      dw += spiralWave(r, 2.228, 0.014, 340000.0, 6.0, ang, fp) * 0.16; // Janus 6:5 outer A
      dw += spiralWave(r, 2.248, 0.012, 380000.0, 12.0, ang, fp) * 0.12; // Prometheus outer A
      depth = max(depth * (1.0 + dw), 0.0);
      waveAl = dw * 0.25;

      // Mimas 5:3 bending wave: inward-propagating vertical corrugation.
      let db = 2.186 - r;
      if (db > 0.0 && db < 0.015) {
        let envB = smoothstep(0.0, 0.0012, db) * exp(-db / 0.0055);
        let fBend = (2.0 * 320000.0 * db) / TAU;
        let slopeB = cos(320000.0 * db * db - 5.0 * ang) * envB * lod(fp, fBend);
        let sunSideB = dot(vec2f(cos(ang), sin(ang)), normalize(sd.xy + vec2f(1e-5, 0.0)));
        bendShade = clamp(1.0 + slopeB * sunSideB * 0.12 / max(abs(sd.z), 0.08), 0.68, 1.32);
      }
    }

    // Ultra-close-up 22-deg-canted self-gravity wakes ("Cassini straw") —
    // integer azimuthal wavenumbers guarantee zero seam at +/-PI.
    if (fp < 0.0018 && depth > 0.25) {
      let wakeFade = smoothstep(0.0018, 0.00018, fp) * smoothstep(0.25, 0.65, depth);
      let pRing = p.xy / b.e.x;
      let nWake = vnoise(vec3f(pRing * 120.0, b.s.w)) * 2.0;
      let w1 = sin(r * 14000.0 + ang * 9200.0 + nWake);
      let w2 = sin(r * 32000.0 + ang * 21000.0 - nWake * 1.4);
      let wakeTex = w1 * 0.16 * lod(fp, 2200.0) + w2 * 0.10 * lod(fp, 5100.0);
      depth = max(depth * (1.0 + wakeTex * wakeFade), 0.0);
      waveAl += wakeTex * 0.25 * wakeFade;
    }

    hue = saturnRingTint(warmth, r);
  } else {
    depth = ringDensity(r, b.s.w, b.k.w, ang, fp);
  }

  if (depth < 0.0015) { discard; }

  // Planet shadow on the ring plane with physical solar penumbra + subtle
  // warm stratospheric refraction fringe along the umbra edge.
  var shadow = 1.0;
  var shadowCol = vec3f(1.0);
  let dAlong = dot(pe, sde);
  if (dAlong < 0.0) {
    let perp = sqrt(max(dot(pe, pe) - dAlong * dAlong, 0.0));
    let pen = clamp((-dAlong) * U.misc.z * 1.15, 0.0005, 0.015) + fperp * 1.15;
    shadow = smoothstep(1.0 - pen, 1.0 + pen * 0.45, perp);
    shadow = mix(1.0, shadow, smoothstep(0.0, falong * 1.5 + 1e-5, -dAlong));
    let refract = smoothstep(0.02, 0.28, shadow) * (1.0 - smoothstep(0.28, 0.85, shadow));
    shadowCol = mix(vec3f(0.008, 0.007, 0.006), vec3f(1.0), shadow) + vec3f(0.085, 0.038, 0.012) * refract;
  }

  let viewDir = normalize(w2b(b, rd));
  let cosT = dot(viewDir, sd);
  let mu0 = max(abs(sd.z), 0.006);
  let muV = max(abs(rdo.z), 0.006);
  let tau = max(depth * b.g.w, 0.0);
  let minTau = select(0.0030, 0.0003, b.k.w >= 0.5);
  if (tau < minTau) { discard; }
  let edgeFade = edge * select(1.0, smoothstep(0.0003, 0.003, tau), b.k.w >= 0.5);

  if (b.k.w >= 0.5 && b.k.w < 1.5) {
    let epsBand = smoothstep(1.94, 2.02, r);
    hue = mix(vec3f(0.60, 0.68, 0.78), vec3f(0.78, 0.85, 0.92), epsBand);
    alb = mix(0.32, 0.48, epsBand);
  } else if (b.k.w >= 1.5 && b.k.w < 2.5) {
    hue = vec3f(0.48, 0.56, 0.72); alb = 0.13;
  } else if (b.k.w >= 2.5) {
    hue = vec3f(0.76, 0.62, 0.48); alb = 0.10;
  }

  let wSingle = clamp(alb, 0.02, 0.98);
  var ringRadiance = vec3f(0.0);
  var slabOpacity = 1.0 - exp(-tau / muV);

  if (b.k.w < 0.5) {
    // Two-sided physical Cassini radiative transfer for Saturn's rings.
    let cosAlpha = clamp(-cosT, -1.0, 1.0);
    let sinAlpha = sqrt(max(1.0 - cosAlpha * cosAlpha, 0.0));
    let tanHalfA = sinAlpha / max(1.0 + cosAlpha, 1e-3);
    let opp = 1.0 + 0.42 / (1.0 + tanHalfA / 0.075) + 0.28 / (1.0 + tanHalfA / 0.012);
    let pMacro = phaseHG(cosAlpha, 0.30) * (4.0 * PI) * opp;
    let pDust = phaseHG(cosT, 0.68) * (4.0 * PI) * 0.55 + phaseHG(cosT, 0.88) * (4.0 * PI) * 0.14 + 0.25;
    let pSingle = mix(pMacro, pDust, dust * 0.72) + dust * pDust * 0.55 * smoothstep(0.20, 0.95, cosT);

    // Effective solar cosine for finite-roughness particle facets (Salo & Karjalainen).
    let mu0Geom = mix(mu0, pow(max(mu0, 1e-4), 0.65), 0.45) * smoothstep(0.0002, 0.0045, mu0);
    let tauEff = tau / max(0.36 * (mu0 + muV), 0.12);
    let tauMs = clamp(tauEff, 0.0, 4.5);
    let km = ringDoubling(tauMs, wSingle);

    // Lit-face single + chromatic multiple scattering.
    let gRefl = (mu0Geom / max(mu0Geom + muV, 1e-4)) * (1.0 - exp(-tau * (1.0 / mu0 + 1.0 / muV)));
    let ssRefl = wSingle * pSingle * 0.25 * gRefl;
    let msRefl = max(km.x - 0.25 * wSingle * (1.0 - exp(-2.0 * tauMs)), 0.0)
      * (2.0 * mu0Geom / max(mu0Geom + muV, 1e-4)) * (0.45 + 0.55 * wSingle);
    var litCol = hue * (ssRefl * 2.30) + (hue * hue) * (msRefl * 1.25);

    // Unlit-face exact singularity-free Chandrasekhar diffuse transmission + MS seepage.
    let aT = tau / muV;
    let bT = tau / mu0;
    let dT = abs(aT - bT);
    let ratioT = select((1.0 - exp(-dT)) / max(dT, 1e-6), 1.0 - 0.5 * dT + dT * dT / 6.0, dT < 1e-3);
    let gTrans = aT * exp(-min(aT, bT)) * ratioT;
    let ssTrans = wSingle * pSingle * 0.25 * gTrans;
    let deepAtten = exp(-max(tauEff - 4.5, 0.0) * 0.35);
    let diffT = max(km.y - exp(-tauMs), 0.0) * deepAtten;
    let msTrans = diffT * (2.0 * mu0Geom / max(mu0Geom + muV, 1e-4)) * (0.35 + 0.65 * wSingle);
    var unlitCol = hue * (ssTrans * 2.35) + (hue * hue) * (msTrans * 1.15);

    // Smooth cross-plane transition across exact grazing elevation.
    let planeCross = smoothstep(0.0, 0.006, min(abs(rdo.z), abs(sd.z)));
    let litW = mix(0.5, select(0.0, 1.0, rdo.z * sd.z < 0.0), planeCross);
    var scattered = mix(unlitCol, litCol, litW);

    // A-ring azimuthal quadrupole brightness asymmetry from trailing wakes.
    let viewAz = atan2(-rdo.y, -rdo.x);
    let quad = sin(2.0 * (ang - viewAz) - 0.76);
    let aMask = smoothstep(2.02, 2.06, r) * (1.0 - smoothstep(2.26, 2.275, r));
    scattered *= 1.0 + 0.10 * aMask * quad * smoothstep(0.05, 0.42, muV);

    // Subtle B-ring seasonal spokes near equinox.
    let season = 1.0 - smoothstep(0.08, 0.28, abs(sd.z));
    if (season > 0.0) {
      let shear = (pow(1.86 / max(r, 1.1), 1.5) - 1.0) * 0.6;
      let a = ang - shear;
      let life = U.misc.x * 5.0;
      let streak = fbm(vec3f(cos(a) * 46.0, sin(a) * 46.0, r * 3.2 + life * 0.08), 3);
      let band = smoothstep(1.68, 1.75, r) * (1.0 - smoothstep(1.93, 1.98, r));
      let sunAz = atan2(sd.y, sd.x);
      let dawn = 0.30 + 0.70 * smoothstep(-0.2, 0.9, cos(ang - (sunAz + PI + 0.5 * PI)));
      let spk = smoothstep(0.50, 0.68, streak) * band * season * dawn * lod(fp, 46.0);
      let fwd = smoothstep(-0.15, 0.55, cosT);
      scattered *= mix(1.0 - 0.42 * spk, 1.0 + 1.5 * spk, fwd);
    }

    scattered *= clamp(1.0 + waveAl, 0.72, 1.32) * bendShade;
    let selfShadow = select(1.0, ringSelfShadow(b, p, sd), (i32(U.origin.w + 0.5) & 4) == 0);
    let shine = hue * alb * ringPlanetShine(b, pe, sd) * (1.0 - exp(-tau / max(muV, 0.08))) * mix(0.68, 1.0, litW);
    ringRadiance = scattered * shadowCol * selfShadow + shine;
  } else {
    // Non-Saturn tenuous/narrow rings (Uranus, Neptune, Jupiter, Haumea).
    let ph = 0.48 + 0.40 * cosT + 1.55 * pow(max(clamp01(cosT), 1e-6), 8.0);
    let opp = 1.0 + 0.60 * sqr(max(clamp01(-cosT), 1e-6)) + 1.40 * pow(max(clamp01(-cosT), 1e-6), 22.0);
    let km = ringDoubling(tau, wSingle);
    let geom = clamp(2.0 * mu0 / (mu0 + muV), 0.0, 2.0);
    let refl = km.x * geom * (0.52 + 0.62 * ph) * opp * 1.75;
    let detail = clamp(1.0 - fp * 1400.0, 0.0, 1.0);
    let detail2 = clamp(1.0 - fp * 5200.0, 0.0, 1.0);
    var lane = 0.80;
    if (detail > 0.0) { lane += 0.36 * (fbm(vec3f(r * 1300.0 + b.s.w, r * 340.0, 4.1), 3) - 0.5) * detail; }
    if (detail2 > 0.0) { lane += 0.18 * (fbm(vec3f(r * 5200.0, 3.7, b.s.w), 2) - 0.5) * detail2; }
    var trans = 0.0;
    if (rdo.z * sd.z > 0.0) {
      let diffT = max(km.y - exp(-tau), 0.0) + (1.0 - exp(-tau)) * wSingle * 0.30;
      trans = diffT * geom * (0.20 + 1.10 * pow(max(clamp01(cosT), 1e-6), 5.0)) * 0.45;
    }
    let shine = alb * ringPlanetShine(b, pe, sd) * clamp(tau, 0.0, 1.0);
    ringRadiance = hue * ((refl * lane + trans) * shadowCol + shine);
  }

  let opacity = select(slabOpacity, min(slabOpacity, tau), b.k.w >= 0.5);

  // Close to the camera the continuous sheet gives way to the individual
  // 3D fragments of W_RINGNEAR, broken along 22-deg wake clumps.
  var nearC = 1.0;
  var nearA = 1.0;
  if (b.k.w < 0.5) {
    let q = vec3f(p.xy / b.e.x, 0.0);
    let clump = vnoise(q * 45.0) * 0.65 + vnoise(q * 160.0 + 17.0) * 0.35;
    let x = (log2(max(t / b.e.x, 1e-6)) - log2(0.014)) / (log2(0.28) - log2(0.014));
    var near = smoothstep(-0.15, 1.15, x + (clump - 0.5) * 0.48);
    near *= near;
    near = max(near, smoothstep(0.012, 0.045, abs(ro.z) / b.e.x));
    nearC = mix(0.36, 1.0, near);
    nearA = mix(0.32 * clamp(tau, 0.0, 1.0), 1.0, near);
  }
  if (nearA < 0.004) { discard; }
  o.col = vec4f(ringRadiance * b.s.x * edgeFade * nearC, opacity * edgeFade * nearA);
  // The fragments sit on both sides of the plane, so a thinned sheet must not
  // hide the ones below it; it still has to pass the depth test of the planet
  // behind it (including the 1-px atmospheric limb zone).
  let behind = select(1e-9, depthOf(planetHit.x / rdoELen * 0.9995, rd), planetHit.x > 0.0)
    + select(0.0, depthOf(limbHit.x / rdoELen * 0.9995, rd), planetHit.x <= 0.0 && limbHit.x > 0.0);
  o.d = select(depthOf(t, rd), behind, nearA < 0.999);
  return o;
}
`;

// ---------------------------------------------------------------------------
// ring particles: individual icy/rocky bodies on Keplerian orbits inside the
// ring plane. They add parallax, sparkle and close-range granularity to the
// analytic ring texture, and are correctly occulted by the planet.
// ---------------------------------------------------------------------------
const W_RINGPART = W_LIB + /*wgsl*/`
struct Body {
  c: vec4f,
  e: vec4f,
  m0: vec4f,
  m1: vec4f,
  m2: vec4f,
  g: vec4f,
  k: vec4f,
  s: vec4f,
};
struct RP { v: vec4f, w: vec4f }; // body slot, wrapped time, count, period at 1 R; spin rad/day, spin sign, time wrapped at 64 d
@group(0) @binding(0) var<uniform> U: Uni;
@group(0) @binding(1) var<storage, read> B: array<Body>;
@group(0) @binding(2) var<storage, read> P: array<vec4f>;
@group(0) @binding(3) var<uniform> RPU: RP;
@group(0) @binding(4) var tRingLut: texture_2d<f32>;
@group(0) @binding(5) var sRingLut: sampler;
@group(0) @binding(6) var<storage, read> VIS: array<u32>;
@group(0) @binding(7) var<storage, read> UPD: array<vec4f>;
// Normal optical depth and spectral sample from the shared Saturn LUT.
fn particleLut(b: Body, r: f32) -> vec4f {
  let norm = clamp((r - b.g.y) / max(b.g.z - b.g.y, 1e-4), 0.0, 1.0);
  let raw = textureSampleLevel(tRingLut, sRingLut, vec2f(norm, 0.5), 0.0);
  return vec4f(raw.r * 4.5, raw.g, raw.b, raw.a);
}
fn b2w(b: Body, v: vec3f) -> vec3f { return vec3f(dot(b.m0.xyz, v), dot(b.m1.xyz, v), dot(b.m2.xyz, v)); }
fn w2b(b: Body, v: vec3f) -> vec3f { return vec3f(b.m0.x * v.x + b.m1.x * v.y + b.m2.x * v.z, b.m0.y * v.x + b.m1.y * v.y + b.m2.y * v.z, b.m0.z * v.x + b.m1.z * v.y + b.m2.z * v.z); }
struct O {
  @builtin(position) p: vec4f,
  @location(0) uv: vec2f,
  @location(1) col: vec3f,
  @location(2) seed: f32,
  @location(3) tiny: f32,
  @location(4) light: vec3f
};
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> O {
  var o: O;
  let b = B[u32(RPU.v.x)];
  let src = VIS[ii];
  let q = P[src * 2u];
  let q1 = P[src * 2u + 1u];
  let r = q.x;
  // The compute cull pass has already written the updated Keplerian world
  // position for every boulder; the vertex stage only projects it.
  let wp = UPD[src].xyz;
  let d = wp - U.cam.xyz;
  let zf = dot(d, U.fwd.xyz);
  let corner = vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - 1.0;
  if (zf <= 0.01) { o.p = vec4f(9.0); o.uv = vec2f(0.0); o.col = vec3f(0.0); o.seed = 0.0; o.tiny = 1.0; o.light = vec3f(0.0); return o; }
  let ndc = vec2f(dot(d, U.rgt.xyz) / U.rgt.w, dot(d, U.upv.xyz) / U.fwd.w) / zf;
  // True on-screen diameter. The old shader clamped it to 0.72 px, so when the
  // camera pulled back the sprites kept their size (and spread the same energy
  // over a shrinking ring) and the rings grew brighter with distance. Keep the
  // sprite visible but conserve flux with cover^2.
  let pxTrue = q.w * (U.scr.y * 0.5) / (zf * U.fwd.w);
  let px = max(pxTrue, 0.72);
  let cover = clamp(pxTrue / px, 0.0, 1.0);
  let size = vec2f(px * 2.0 * U.scr.z, px * 2.0 * U.scr.w) * 1.30;
  o.p = vec4f((ndc + corner * size) * zf, U.upv.w, zf);
  o.uv = corner;
  o.seed = q1.y;
  o.tiny = 1.0 - smoothstep(0.65, 1.7, px);
  let style = b.k.w;
  var hue = vec3f(0.88, 0.84, 0.74);
  var tauLocal = 0.0;
  if (style < 0.5) {
    let lut = particleLut(b, r);
    tauLocal = lut.r;
    hue = saturnRingTint(lut.b, r);
  }
  else if (style < 1.5) { hue = vec3f(0.62, 0.72, 0.83); }
  else if (style < 2.5) { hue = vec3f(0.52, 0.62, 0.78); }
  else { hue = vec3f(0.70, 0.58, 0.44); }
  hue = mix(hue, vec3f(0.98, 0.95, 0.89), q1.y * 0.25);
  let L = normalize(U.sun.xyz - wp);
  let toCam = normalize(U.cam.xyz - wp);
  // Backlit ring boulders must go dark; the old 0.55 floor kept every particle
  // half-lit on the unlit face of the rings.
  let phase = 0.045 + 0.955 * pow(clamp(dot(L, toCam), 0.0, 1.0), 1.4);
  let bigFrac = smoothstep(0.8, 6.0, q.w / KM_W);
  let energy = mix(0.006, 0.62, bigFrac) * clamp(px / 1.5, 0.0, 1.0) * cover * cover;
  o.light = vec3f(dot(L, U.rgt.xyz), dot(L, U.upv.xyz), -dot(L, U.fwd.xyz));
  let pe = w2b(b, wp - b.c.xyz) / b.e.xyz;
  let sd = normalize(w2b(b, L));
  var shadow = 1.0;
  if (dot(pe, sd) < 0.0) {
    let perp = sqrt(max(dot(pe, pe) - sqr(dot(pe, sd)), 0.0));
    shadow = smoothstep(0.985, 1.02, perp);
  }
  // Ring self-shadowing: a boulder sits inside the slab, so roughly half the
  // local optical depth lies between it and the Sun. The tenuous C ring and the
  // gaps leave particles fully lit; the B ring buries them in its own material.
  let selfShadow = exp(-0.5 * tauLocal / max(abs(sd.z), 0.05));
  let ringCamD = length(U.cam.xyz - wp) / max(b.e.x, 1e-4);
  let nearFade = select(1.0, smoothstep(0.06, 0.22, ringCamD), b.k.w < 0.5);
  let bright = b.s.x * q1.x * clamp(b.g.w, 0.0, 1.0) * (0.24 + 0.90 * phase) * energy * shadow * selfShadow * nearFade * 0.72;
  o.col = hue * bright;
  return o;
}
@fragment fn fs(in: O) -> @location(0) vec4f {
  let r2 = dot(in.uv, in.uv);
  if (r2 > 1.0) { discard; }
  let a = atan2(in.uv.y, in.uv.x);
  let edge = 0.78 + 0.14 * sin(a * 3.0 + in.seed * 17.0) + 0.08 * sin(a * 5.0 - in.seed * 9.0);
  let d = sqrt(r2);
  let rock = smoothstep(edge, edge * 0.35, d) * (0.70 + 0.30 * sqrt(max(1.0 - r2, 0.0)));
  let point = exp(-r2 * 5.2);
  let mask = mix(rock, point, in.tiny);
  let glint = exp(-r2 * 30.0) * (0.25 + 0.35 * in.seed);
  // physical sphere shading for the resolved boulders
  let nz = sqrt(max(1.0 - r2, 0.0));
  let nl = clamp(in.light.x * in.uv.x + in.light.y * in.uv.y + in.light.z * nz, 0.0, 1.0);
  let lit = mix(1.0, smoothstep(0.0, 0.16, nl) * (0.22 + 0.95 * nl), (1.0 - in.tiny) * 0.85);
  return vec4f(in.col * (mask * lit + glint), mask * lit);
}
`;

// ---------------------------------------------------------------------------
// near-field ring fragments. Saturn's rings are not a surface: they are a
// swarm of water-ice pieces on individual orbits. Five nested grids follow the
// camera; every cell belongs to a radial lane that turns at its own Keplerian
// rate, so the pattern shears like the real thing. Sizes are enlarged (real
// pieces are centimetres to metres) so that they can be seen at all.
// ---------------------------------------------------------------------------
const W_RINGNEAR = W_LIB + /*wgsl*/`
struct Body { c: vec4f, e: vec4f, m0: vec4f, m1: vec4f, m2: vec4f, g: vec4f, k: vec4f, s: vec4f };
struct RP { v: vec4f, w: vec4f }; // body slot, wrapped time in days, count, period at 1 R; spin rad/day, spin sign, time wrapped at 64 d
@group(0) @binding(0) var<uniform> U: Uni;
@group(0) @binding(1) var<storage, read> B: array<Body>;
@group(0) @binding(3) var<uniform> RPU: RP;
@group(0) @binding(4) var tRingLut: texture_2d<f32>;
@group(0) @binding(5) var sRingLut: sampler;
fn b2w(b: Body, v: vec3f) -> vec3f { return vec3f(dot(b.m0.xyz, v), dot(b.m1.xyz, v), dot(b.m2.xyz, v)); }
fn w2b(b: Body, v: vec3f) -> vec3f { return vec3f(b.m0.x * v.x + b.m1.x * v.y + b.m2.x * v.z, b.m0.y * v.x + b.m1.y * v.y + b.m2.y * v.z, b.m0.z * v.x + b.m1.z * v.y + b.m2.z * v.z); }
fn pcg3(v0: vec3u) -> vec3f {
  var v = v0 * 1664525u + vec3u(1013904223u);
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> vec3u(16u);
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return vec3f(v >> vec3u(8u)) / 16777216.0;
}
// rotate v by the unit quaternion q (and by its inverse with conj = -1)
fn qrot(q: vec4f, v: vec3f, conj: f32) -> vec3f {
  let u = q.xyz * conj;
  return v + 2.0 * cross(u, cross(u, v) + q.w * v);
}
fn rayDir(p: vec2f) -> vec3f {
  let uv = vec2f(p.x * U.scr.z * 2.0 - 1.0, 1.0 - p.y * U.scr.w * 2.0) + U.taa.xy;
  return normalize(U.fwd.xyz + U.rgt.xyz * (uv.x * U.rgt.w) + U.upv.xyz * (uv.y * U.fwd.w));
}
fn depthOf(t: f32, rd: vec3f) -> f32 { return clamp(U.upv.w / max(t * dot(rd, U.fwd.xyz), 1e-6), 0.0, 0.99999); }
fn raySphere(ro: vec3f, rd: vec3f, r: f32) -> vec2f {
  let b = dot(ro, rd);
  let h = b * b - (dot(ro, ro) - r * r);
  if (h < 0.0) { return vec2f(-1.0, -1.0); }
  return vec2f(-b - sqrt(h), -b + sqrt(h));
}
const GRID: u32 = 56u;
struct O {
  @builtin(position) p: vec4f,
  @location(0) @interpolate(flat) centre: vec4f, // camera to fragment centre, size
  @location(1) @interpolate(flat) rot: vec4f,
  @location(2) @interpolate(flat) axes: vec4f,   // ellipsoid axes, seed
  @location(3) @interpolate(flat) col: vec3f,
  @location(4) @interpolate(flat) sun: vec3f,    // direction to the Sun, world
  @location(5) @interpolate(flat) fill: vec4f,   // lit face of the ring plane, strength
  @location(6) @interpolate(flat) fade: f32,     // opacity fade across grid cascades & near clip
  @location(7) @interpolate(flat) satShine: vec4f, // direction toward Saturn xyz, strength w
};
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> O {
  var o: O;
  o.p = vec4f(9.0, 9.0, 0.0, 1.0);
  let b = B[u32(RPU.v.x)];
  let Rp = b.e.x;
  let level = ii / (GRID * GRID);
  let k = ii % (GRID * GRID);
  let cell = 2.0e-5 * pow(4.0, f32(level)); // planet radii
  let cam = w2b(b, U.cam.xyz - b.c.xyz) / Rp;
  let reach = cell * f32(GRID) * 0.43;
  if (abs(cam.z) > reach) { return o; }
  let fwd = w2b(b, U.fwd.xyz).xy;
  let centre = cam.xy + fwd / max(length(fwd), 1e-4) * reach * 0.55;
  let half = i32(GRID / 2u);
  let lane = i32(floor(length(centre) / cell)) + i32(k / GRID) - half;
  let laneR = (f32(lane) + 0.5) * cell;
  let turn = (RPU.w.y * TAU / (max(RPU.v.w, 0.01) * pow(laneR, 1.5)) - RPU.w.x) * RPU.v.y;
  let slot = i32(floor((atan2(centre.y, centre.x) - turn) * laneR / cell)) + i32(k % GRID) - half;
  let h = pcg3(vec3u(bitcast<u32>(lane), bitcast<u32>(slot), level));
  let h2 = pcg3(vec3u(bitcast<u32>(slot), level + 7u, bitcast<u32>(lane)));
  let h3 = pcg3(vec3u(level + 3u, bitcast<u32>(lane), bitcast<u32>(slot)));
  let r = (f32(lane) + 0.1 + 0.8 * h.x) * cell;
  if (r < b.g.y || r > b.g.z) { return o; }
  let norm = clamp((r - b.g.y) / max(b.g.z - b.g.y, 1e-4), 0.0, 1.0);
  let lut = textureSampleLevel(tRingLut, sRingLut, vec2f(norm, 0.5), 0.0);
  let tau = lut.r * 4.5;
  let warmth = lut.b;
  let th = (f32(slot) + 0.1 + 0.8 * h.y) * cell / laneR + turn;
  // 22-deg-canted self-gravity wake clustering: boulders gather into wakes.
  let wakePhase = r * 14000.0 + th * 9200.0;
  let wakeBoost = 0.70 + 0.60 * (0.5 + 0.5 * sin(wakePhase));
  if (h2.x > min(tau * 1.45 * wakeBoost, 0.88)) { return o; }
  let halfH = min(cell * 0.30, 0.00045);
  let local = vec3f(r * cos(th), r * sin(th), (h.z + h2.z - 1.0) * halfH) * Rp;
  let wp = b.c.xyz + b2w(b, local);
  let d = wp - U.cam.xyz;
  let zf = dot(d, U.fwd.xyz);
  let size = cell * Rp * (0.045 + 0.16 * pow(h2.y, 2.2) + 0.34 * pow(h2.y, 7.5));
  let dist = length(d);
  let rDist = dist / Rp;
  let leave = select(0.0, fract(h3.x * 7.13 + h3.z * 3.7) - 0.5, level == 4u);
  var fade = 1.0 - smoothstep(reach * (0.68 + 0.26 * leave), reach * 0.98, rDist);
  if (level > 0u) { fade *= smoothstep(reach * 0.12, reach * 0.24, rDist); }
  fade *= smoothstep(size * 1.8, size * 3.0, dist) * smoothstep(size * 1.4, size * 2.2, zf);
  if (fade <= 0.01 || size <= 0.0 || dist < size * 1.8 || zf <= size * 1.4) { return o; }
  let pix = size * (U.scr.y * 0.5) / (zf * U.fwd.w);
  if (pix < 0.35) { return o; }
  let corner = vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - 1.0;
  let ndc = vec2f(dot(d, U.rgt.xyz) / U.rgt.w, dot(d, U.upv.xyz) / U.fwd.w) / zf;
  let ext = vec2f(1.0 / U.rgt.w, 1.0 / U.fwd.w) * (size * 1.45 / zf) * (dist / zf) + 2.0 * U.scr.zw;
  o.p = vec4f((ndc + corner * ext) * zf, U.upv.w, zf);
  o.centre = vec4f(d, size);
  // Random orientation plus slow tumble (freezes when paused).
  let u1 = h3.x; let u2 = h3.y * TAU; let u3 = h3.z * TAU + U.cam.w * (0.06 + 0.12 * (h.z - 0.5));
  o.rot = vec4f(sqrt(1.0 - u1) * sin(u2), sqrt(1.0 - u1) * cos(u2), sqrt(u1) * sin(u3), sqrt(u1) * cos(u3));
  // Fractured, angular water-ice shards: elongated slabs & facets.
  o.axes = vec4f(1.0, 0.52 + 0.42 * h2.z, 0.32 + 0.36 * h.y, h3.x * 97.0 + h3.y * 13.0);
  let L = normalize(U.sun.xyz - wp);
  o.sun = L;
  // Planet shadow with physical solar angular penumbra.
  let pe = w2b(b, wp - b.c.xyz) / b.e.xyz;
  let sd = normalize(w2b(b, L) / b.e.xyz);
  var shadow = 1.0;
  let along = dot(pe, sd);
  if (along < 0.0) {
    let pen = max(0.0006, length(pe) * U.misc.z * 1.2);
    shadow = mix(0.0, 1.0, smoothstep(1.0 - pen, 1.0 + pen, sqrt(max(dot(pe, pe) - along * along, 0.0))));
  }
  let sz = w2b(b, L).z;
  let pole = b2w(b, vec3f(0.0, 0.0, select(-1.0, 1.0, sz >= 0.0)));
  let selfSh = exp(-0.32 * tau / max(abs(sz), 0.14));
  o.fill = vec4f(pole, clamp(tau, 0.0, 1.5) * clamp(abs(sz) * 3.0, 0.0, 1.0) * shadow);
  // Directional golden Saturnshine from the parent planet's lit face.
  let toSat = normalize(b.c.xyz - wp);
  let satR = max(length(wp - b.c.xyz) / Rp, 1.05);
  let satOmega = TAU * (1.0 - sqrt(max(1.0 - 1.0 / (satR * satR), 0.0)));
  let satLit = 0.5 * (1.0 + clamp(dot(-toSat, L), -1.0, 1.0));
  o.satShine = vec4f(toSat, (satOmega / PI) * satLit * 0.22 * b.s.x);
  // Match the exact Cassini regional colour of the continuous ring sheet.
  let ice = saturnRingTint(warmth, r) * mix(vec3f(0.95, 0.93, 0.90), vec3f(1.04, 1.02, 0.99), h.z);
  o.col = ice * (0.78 + 0.22 * h2.z) * b.s.x * shadow * mix(0.76, 1.0, selfSh);
  o.fade = fade;
  return o;
}
fn rockSdf(p: vec3f, axes: vec3f, seed: f32) -> vec2f {
  // Angular fractured crystalline water-ice chunk: polyhedral cleavage planes
  // blended with an irregular ellipsoid and broad ridge folds (no spongy pits).
  let q = p / axes;
  let minAx = min(axes.x, min(axes.y, axes.z));
  let e = (length(q) - 1.0) * minAx;
  let slab = (max(abs(q.x * 0.88 + q.y * 0.34), max(abs(q.y * 0.92 - q.z * 0.38), abs(q.z * 0.86 + q.x * 0.26))) - 0.96) * minAx;
  let base = mix(e, slab, 0.34);
  let s = p * 1.15 + seed;
  let f0 = abs(vnoise(s) - 0.5) * 0.32;
  let f1 = abs(vnoise(s * 1.9 + 5.7) - 0.5) * 0.14;
  return vec2f(base - f0 - f1 + 0.09, clamp01((f0 + f1) * 3.0));
}
struct FO { @location(0) col: vec4f, @builtin(frag_depth) d: f32 };
@fragment fn fs(in: O) -> FO {
  var o: FO;
  let rd = rayDir(in.p.xy);
  let size = in.centre.w;
  let ro = qrot(in.rot, -in.centre.xyz, -1.0) / size;
  let rl = qrot(in.rot, rd, -1.0);
  let bs = raySphere(ro, rl, 1.40);
  if (bs.y <= 0.0) { discard; }
  let pixAng = 2.0 * U.fwd.w / U.scr.y;
  var t = max(bs.x, 0.0);
  var minD = 1e9;
  var minT = t;
  var hit = false;
  for (var i = 0; i < 48; i++) {
    let dd = rockSdf(ro + rl * t, in.axes.xyz, in.axes.w).x;
    let cone = dd / max(t * pixAng, 1e-6);
    if (cone < minD) { minD = cone; minT = t; }
    if (dd < max(0.0015, t * pixAng * 0.25)) { hit = true; break; }
    t += dd * 0.75;
    if (t > bs.y) { break; }
  }
  if (!hit && minD < 0.0) { hit = true; t = minT; }
  let cover = select(clamp(0.5 - minD, 0.0, 1.0), 1.0, hit);
  if (cover < 0.01) { discard; }
  let tc = select(minT, t, hit);
  let pl = ro + rl * tc;
  let ee = vec2f(0.012, -0.012);
  let s0 = rockSdf(pl + ee.xyy, in.axes.xyz, in.axes.w);
  let s1 = rockSdf(pl + ee.yyx, in.axes.xyz, in.axes.w);
  let s2 = rockSdf(pl + ee.yxy, in.axes.xyz, in.axes.w);
  let s3 = rockSdf(pl + ee.xxx, in.axes.xyz, in.axes.w);
  var n = normalize(ee.xyy * s0.x + ee.yyx * s1.x + ee.yxy * s2.x + ee.xxx * s3.x);
  let facet = 0.25 * (s0.y + s1.y + s2.y + s3.y);
  let pixPx = 1.0 / max(tc * pixAng, 1e-6);
  if (pixPx > 8.0) {
    let microFade = smoothstep(8.0, 28.0, pixPx);
    let epsM = 0.04;
    let m0 = vnoise(pl * 8.0 + in.axes.w);
    let mg = vec3f(
      vnoise((pl + vec3f(epsM, 0.0, 0.0)) * 8.0 + in.axes.w) - m0,
      vnoise((pl + vec3f(0.0, epsM, 0.0)) * 8.0 + in.axes.w) - m0,
      vnoise((pl + vec3f(0.0, 0.0, epsM)) * 8.0 + in.axes.w) - m0,
    ) / epsM;
    n = normalize(n - (mg - n * dot(mg, n)) * 0.045 * microFade);
  }
  let Ll = qrot(in.rot, in.sun, -1.0);
  let Fl = qrot(in.rot, in.fill.xyz, -1.0);
  let Sl = qrot(in.rot, in.satShine.xyz, -1.0);
  let V = -rl;
  // Icy regolith diffuse: Lommel-Seeliger + Lambert blend with clean sunlit ice.
  let mu0 = max(dot(n, Ll), 0.0);
  let mu = max(dot(n, V), 0.05);
  let direct = mix(mu0, 2.0 * mu0 / (mu0 + mu), 0.45);
  // GGX crystalline water-ice specular glints on cleavage facets.
  let H = normalize(Ll + V);
  let nh = clamp(dot(n, H), 0.0, 1.0);
  let rough = mix(0.60, 0.20, clamp01(facet * 1.1 + vnoise(pl * 5.0 + in.axes.w) * 0.30));
  let a = rough * rough;
  let a2 = a * a;
  let dG = a2 / (PI * sqr(nh * nh * (a2 - 1.0) + 1.0) + 1e-6);
  let fres = 0.03 + 0.97 * pow(max(1.0 - max(dot(n, V), 0.0), 1e-6), 5.0);
  let spec = dG * fres * 0.26 * smoothstep(0.0, 0.18, mu0);
  // Subsurface icy rim translucency when grazing sunlight from behind.
  let sss = pow(max(1.0 - mu, 1e-6), 3.0) * pow(max(dot(V, -Ll), 0.0), 2.5) * 0.36;
  // Ring-plane bounce, directional golden Saturnshine, and frost mottling.
  let ringFill = in.fill.w * 0.18 * (0.5 + 0.5 * dot(n, Fl));
  let satFill = vec3f(1.0, 0.89, 0.72) * in.satShine.w * (0.15 + 0.85 * max(dot(n, Sl), 0.0));
  let ao = mix(0.80, 1.0, facet);
  let frost = mix(vec3f(0.96, 0.91, 0.83), vec3f(1.03, 1.02, 1.00), facet);
  let grain = 0.92 + 0.16 * vnoise(pl * 6.0 + in.axes.w);
  let litTerm = direct * 1.12 + ringFill + sss + 0.010;
  let col = in.col * frost * grain * ao * litTerm
    + vec3f(0.98, 0.98, 1.0) * spec * (in.col * 1.6)
    + satFill * ao;
  let alpha = cover * in.fade;
  o.col = vec4f(col * alpha, alpha);
  o.d = select(1e-9, depthOf(tc * size, rd), alpha > 0.5);
  return o;
}
`;

// ---------------------------------------------------------------------------
// GPU culling for ring boulders. The compacted visible indices feed an indirect
// draw; the main ring-particle shader uses VIS[ii] instead of the raw slot.
// ---------------------------------------------------------------------------
const W_RINGPART_CULL = W_LIB + /*wgsl*/`
struct Body { c: vec4f, e: vec4f, m0: vec4f, m1: vec4f, m2: vec4f, g: vec4f, k: vec4f, s: vec4f };
struct RP { v: vec4f, w: vec4f };
@group(0) @binding(0) var<uniform> U: Uni;
@group(0) @binding(1) var<storage, read> B: array<Body>;
@group(0) @binding(2) var<storage, read> P: array<vec4f>;
@group(0) @binding(3) var<uniform> RPU: RP;
@group(0) @binding(4) var<storage, read_write> VIS: array<u32>;
@group(0) @binding(5) var<storage, read_write> IND: array<atomic<u32>>;
@group(0) @binding(6) var<storage, read_write> UPD: array<vec4f>;
@group(1) @binding(0) var tHiZ: texture_2d<f32>;
fn b2w(b: Body, v: vec3f) -> vec3f { return vec3f(dot(b.m0.xyz, v), dot(b.m1.xyz, v), dot(b.m2.xyz, v)); }
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let ii = id.x;
  let count = u32(RPU.v.z);
  if (ii >= count || f32(ii) >= f32(count) * U.tone.z) { return; }
  let b = B[u32(RPU.v.x)];
  let q = P[ii * 2u];
  let r = q.x;
  // body-frame angular rate: Keplerian motion in the planet's sense of
  // rotation, minus the frame's own spin
  let nn = RPU.w.y * TAU / (max(RPU.v.w, 0.01) * pow(r, 1.5)) - RPU.w.x;
  let M = q.y + nn * RPU.w.z;
  let local = vec3f(r * cos(M), r * sin(M), q.z) * b.e.x;
  let wp = b.c.xyz + b2w(b, local);
  UPD[ii] = vec4f(wp, 0.0);
  // Body records are camera-relative in the scene pass, so wp is already the
  // camera-to-particle vector. Cull boulders hidden by the planet's globe:
  // nothing behind the body and inside its projected silhouette can be seen.
  let toBody = b.c.xyz;
  let bodyLen = length(toBody);
  if (bodyLen > 1e-4) {
    let along = dot(wp, toBody / bodyLen);
    let perp = sqrt(max(dot(wp, wp) - along * along, 0.0));
    let rBody = min(b.e.x, min(b.e.y, b.e.z)) * 0.98;
    if (along > bodyLen && perp * bodyLen < rBody * length(wp)) { return; }
  }
  let d = wp - U.cam.xyz;
  let zf = dot(d, U.fwd.xyz);
  if (zf <= 0.01) { return; }
  let ndc = vec2f(dot(d, U.rgt.xyz) / zf / U.rgt.w, dot(d, U.upv.xyz) / zf / U.fwd.w);
  if (abs(ndc.x) > 1.35 || abs(ndc.y) > 1.35) { return; }
  if (U.tone.y > 0.5 && U.prevUp.w > 0.5) {
    // Ring records are camera-relative to the current frame; rebuild the
    // absolute position before reprojecting into the previous depth pyramid.
    let pd = wp + U.origin.xyz - U.prevCam.xyz;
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
  if (slot < count) { VIS[slot] = ii; }
}
`;

// ---------------------------------------------------------------------------
// surface bake: the same surf() evaluated once per cubemap texel
// ---------------------------------------------------------------------------
const W_BAKE = W_BODY + /*wgsl*/`
struct BakeP { a: vec4f, b: vec4f }; // size, texel footprint, face, kind; seed, first row, end row
@group(1) @binding(0) var<uniform> BK: BakeP;
@group(1) @binding(1) var oAlb: texture_storage_2d_array<rgba8unorm, write>;
@group(1) @binding(2) var oMat: texture_storage_2d_array<rgba16float, write>;

fn bakeFaceDir(uv: vec2f, face: u32) -> vec3f {
  if (face == 0u) { return normalize(vec3f(1.0, -uv.y, -uv.x)); }
  if (face == 1u) { return normalize(vec3f(-1.0, -uv.y, uv.x)); }
  if (face == 2u) { return normalize(vec3f(uv.x, 1.0, uv.y)); }
  if (face == 3u) { return normalize(vec3f(uv.x, -1.0, -uv.y)); }
  if (face == 4u) { return normalize(vec3f(uv.x, -uv.y, 1.0)); }
  return normalize(vec3f(-uv.x, -uv.y, -1.0));
}

@compute @workgroup_size(8, 8, 1)
fn bake(@builtin(global_invocation_id) id: vec3u) {
  let size = u32(BK.a.x + 0.5);
  let texel = vec2u(id.x, id.y + u32(BK.b.y + 0.5));
  if (texel.x >= size || texel.y >= min(size, u32(BK.b.z + 0.5))) { return; }
  let face = u32(BK.a.z + 0.5);
  let uv = (vec2f(texel) + 0.5) / f32(size) * 2.0 - 1.0;
  let d = bakeFaceDir(uv, face);
  let fp = BK.a.y;
  // the same octave budget the body pass would spend at this footprint
  let closeDetail = smoothstep(0.040, 0.0025, fp);
  let oct0 = i32(clamp(f32(max(i32(U.misc.y), 2)) + 3.0 * closeDetail, 2.0, 8.0));
  let s = surf(d, d, vec3f(0.0, 0.0, 1.0), u32(BK.a.w + 0.5), BK.b.x, fp, max(oct0 - select(0, 2, fp > 0.02), 2));
  let alb = sqrt(clamp(s.alb, vec3f(0.0), vec3f(1.0)));
  textureStore(oAlb, texel, face, vec4f(alb, clamp(s.ao, 0.0, 1.0)));
  let packed = floor(s.spec * 100.0 + 0.5) + clamp(s.rough, 0.0, 1.0) * 0.98;
  textureStore(oMat, texel, face, vec4f(s.bump, packed));
}
`;
