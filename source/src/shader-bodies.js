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
const W_BODY = W_LIB + W_RINGS + W_BIND + /*wgsl*/`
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
  let tropical = 1.0 - smoothstep(0.12, 0.36, alat);
  let temperate = smoothstep(0.30, 0.50, alat) * (1.0 - smoothstep(0.86, 1.10, alat));
  let desertBelt = smoothstep(0.16, 0.34, alat) * (1.0 - smoothstep(0.46, 0.64, alat));
  let desert = desertBelt * smoothstep(0.28, 0.58, n + 0.14 * sin(lon * 1.3 - 0.5));
  let polar = smoothstep(1.12, 1.30, alat + (n - 0.5) * 0.14);
  let seaIce = smoothstep(1.28, 1.42, alat + (n - 0.5) * 0.14 + (n2 - 0.5) * 0.06);
  // Ocean: depth from the mask, a shelf ramp, sediment plumes near the coast and
  // a two-stage sea-ice cover (marginal ice with leads, then solid pack).
  let shelfMod = shelfDist * (0.65 + 0.7 * n);
  let shallow = 1.0 - smoothstep(0.02, 0.34, shelfMod);
  let deepMix = smoothstep(0.30, 0.72, n) * 0.62 + n2 * 0.38;
  let deepCol = mix(vec3f(0.0032, 0.0120, 0.0500), vec3f(0.0068, 0.0230, 0.0760), deepMix);
  var sea = mix(deepCol, vec3f(0.013, 0.074, 0.145), shallow * (1.0 - land) * 0.92);
  // Turbid coastal water: river plumes and resuspended sediment within a few
  // tens of kilometres of the shore.
  let turbid = (1.0 - smoothstep(0.08, 0.52, shelfDist)) * (1.0 - land);
  sea = mix(sea, vec3f(0.040, 0.130, 0.150), turbid * 0.34 * (0.55 + 0.9 * n2));
  let iceEdge = smoothstep(1.16, 1.31, alat + (n - 0.5) * 0.12);
  let leads = smoothstep(0.50, 0.80, n3);
  sea = mix(sea, vec3f(0.60, 0.70, 0.81), iceEdge * (1.0 - seaIce) * (0.32 + 0.60 * leads));
  sea = mix(sea, vec3f(0.74, 0.80, 0.87), seaIce * (0.86 + 0.14 * leads));
  // Land biomes: tropical rainforest, savanna and steppe, hot desert, temperate
  // forest, boreal taiga, tundra. Moisture is a noise proxy, the latitude
  // windows are the real Köppen bands; the mask relief decides bare rock and
  // the alpine snow line.
  let moisture = n2 * 0.50 + n3 * 0.30 + n * 0.20;
  var ground = mix(vec3f(0.016, 0.038, 0.017), vec3f(0.052, 0.088, 0.033), smoothstep(0.28, 0.72, moisture));
  ground = mix(ground, vec3f(0.022, 0.055, 0.021), tropical * 0.55);
  let savanna = (1.0 - smoothstep(0.46, 0.78, moisture)) * (1.0 - smoothstep(0.86, 1.02, alat));
  ground = mix(ground, vec3f(0.150, 0.122, 0.052), savanna * 0.65);
  ground = mix(ground, mix(vec3f(0.37, 0.28, 0.155), vec3f(0.28, 0.20, 0.115), n3), desert * 0.92);
  let taiga = smoothstep(0.92, 1.10, alat);
  ground = mix(ground, vec3f(0.030, 0.049, 0.030), taiga * 0.85);
  ground = mix(ground, vec3f(0.108, 0.098, 0.076), smoothstep(1.14, 1.30, alat) * 0.85);
  ground = mix(ground, vec3f(0.21, 0.185, 0.150), smoothstep(0.66, 0.92, ridge * relief) * 0.50);
  ground = mix(ground, vec3f(0.52, 0.55, 0.60), smoothstep(0.82, 0.97, ridge * relief) * (0.65 + 0.35 * taiga) * 0.80);
  // Alpine snow: high ground stays white well below the polar circle.
  let alpine = smoothstep(0.74, 0.95, relief * (0.55 + 0.45 * ridge)) * smoothstep(0.22, 0.55, alat);
  ground = mix(ground, vec3f(0.72, 0.76, 0.81), polar * 0.88 + alpine * 0.70);
  ground = mix(ground, vec3f(0.78, 0.82, 0.86), smoothstep(1.34, 1.46, alat + (n - 0.5) * 0.10));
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
  let itcz = exp(-pow((lat - 0.10) / 0.15, 2.0)) * 0.24 * smoothstep(0.26, 0.66, cn2);
  let storm = exp(-pow((alat - 0.94) / 0.30, 2.0)) * 0.27;
  let dryBelt = exp(-pow((alat - 0.48) / 0.15, 2.0)) * 0.23;
  let rawCloud = cn * 0.50 + cn2 * 0.34 + cn3 * 0.14 + wisp * 0.10 + itcz + storm - dryBelt;
  var cov = smoothstep(0.41, 0.63, rawCloud + 0.02);
  // tropical cyclones: log-spiral rain bands around a clear, calm eye
  for (var i = 0; i < 5; i++) {
    let h = hash33(vec3f(f32(i) * 3.71 + 1.0, 2.0, 5.0));
    let clon = (h.x - 0.5) * TAU + U.misc.x * 0.006 * (h.z - 0.5);
    let clat = select(-1.0, 1.0, h.y > 0.5) * (0.24 + 0.26 * h.z);
    let dv = vec2f(dlon(lon, clon) * cos(clat), lat - clat);
    let rr = length(dv / vec2f(0.090, 0.048));
    let ang = atan2(dv.y * 2.2, dv.x);
    let spiral = smoothstep(0.35, 0.85, 0.5 + 0.5 * sin(ang - log(max(rr, 0.05)) * 5.2 + h.y * 3.1));
    let eye = smoothstep(0.05, 0.14, rr);
    let disc = smoothstep(1.55, 0.30, rr);
    let cyc = spiral * eye * disc * (0.72 + 0.28 * h.z);
    cov = max(cov, cyc);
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
  let cirLat = 0.30 + 0.70 * exp(-pow((alat - 1.02) / 0.36, 2.0));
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
  let covSh = smoothstep(0.41, 0.63, cnSh * 0.50 + cn2Sh * 0.34 + cn3 * 0.14 + wisp * 0.10 + itcz + storm - dryBelt);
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
  // Night-side city lights: clustered settlements on coasts and rivers, warm
  // sodium/vapour colour, absent from the deep deserts and the high Arctic.
  // The city field is domain-warped and thresholded high so it reads as sparse
  // metropolitan clusters, not as a rectangular stipple or a glowing coastline.
  let popP = warpP(p, 5.0, 0.060);
  let popField = fbmL(popP * 31.0 + 21.0, 4, fp * 31.0)
    * smoothstep(0.34, 0.64, fbmL(popP * 9.0 + 5.0, 3, fp * 9.0));
  let popLat = smoothstep(1.16, 0.66, alat) * smoothstep(0.02, 0.16, alat + 0.10);
  let city = smoothstep(0.33, 0.60, popField + coast * 0.060) * land * popLat
    * (1.0 - desert * 0.72) * smoothstep(0.22, 0.58, moisture + 0.26);
  let cityCore = smoothstep(0.48, 0.78, fbmL(popP * 92.0 + 13.0, 3, fp * 92.0)) * city;
  let towns = smoothstep(0.58, 0.82, fbmL(popP * 310.0 + 41.0, 3, fp * 310.0)) * city;
  // Polar aurora: a frayed oval curtain a few degrees equatorward of the
  // geomagnetic pole. The green 557.7 nm edge sits below the red 630 nm fringe,
  // and along the oval the emission breaks into field-aligned rays.
  let aurLat = 1.14 + 0.045 * sin(lon + 0.7) + 0.020 * sin(lon * 3.0 + 2.1) + 0.035 * (wisp - 0.5);
  let aurD = alat - aurLat;
  let aurEdge = exp(-pow(aurD / 0.026, 2.0));
  let aurRays = smoothstep(0.40, 0.86, fbm(vec3f(lon * 26.0, alat * 150.0, U.cam.w * 0.04), 3));
  let aurCurtain = smoothstep(0.30, 0.74, fbm(vec3f(lon * 7.0 + U.cam.w * 0.03, alat * 20.0, 3.1), 3));
  let aurCol = mix(vec3f(0.16, 1.0, 0.46), vec3f(0.90, 0.24, 0.30), smoothstep(-0.010, 0.045, aurD));
  let aurView = clamp(dot(normalize(p), vObj) * 0.92 + 0.08, 0.0, 1.0);
  s.emis = vec3f(1.0, 0.72, 0.34) * (city * 1.15 + cityCore * 1.35 + towns * 0.95)
    + aurCol * aurEdge * aurRays * aurCurtain * 0.58 * aurView;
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
  let collars = exp(-pow((a - 0.235) / 0.016, 2.0)) + exp(-pow((a - 0.332) / 0.016, 2.0))
    + exp(-pow((a - 0.500) / 0.014, 2.0)) + exp(-pow((a - 0.800) / 0.014, 2.0));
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
  let rib = exp(-pow((abs(latW) - (0.800 + 0.026 * sin(lonA * 3.0 + turb * 6.0))) / 0.018, 2.0));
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
  // The 2010 Great White Spot: a huge convective plume in the northern
  // temperate belt (35 N) with a bright head and a westward turbulent wake.
  let gwsD = length(vec2f(dlon(lonA, 1.55) / 0.085, (latW - 0.615) / 0.038));
  let gwsHead = clamp01(exp(-gwsD * gwsD));
  let gwsWake = exp(-pow((latW - 0.600) / 0.048, 2.0))
    * smoothstep(0.10, 0.42, dlon(lonA, 1.62)) * (1.0 - smoothstep(0.45, 1.20, dlon(lonA, 1.62)));
  c = mix(c, vec3f(0.930, 0.915, 0.870), gwsHead * 0.52 * aa);
  c = mix(c, vec3f(0.870, 0.855, 0.810), clamp01(gwsWake * (0.35 + 0.65 * turb)) * 0.30 * aa);
  // North polar hexagon (76 N): in true colour it is a faint change of hue and
  // a thin brighter jet, not a decal. The centre holds the polar hurricane.
  if (lat > 1.10) {
    let rHex = length(p.xy);
    let a6 = abs(fract((lon + U.misc.x * 0.02) / TAU * 6.0) - 0.5) * (PI / 3.0);
    let hexR = 0.238 / max(cos(a6), 0.55);
    let jet = exp(-pow((rHex - hexR) / 0.013, 2.0));
    let inside = smoothstep(hexR + 0.030, hexR - 0.015, rHex);
    let eye = exp(-pow(rHex / 0.048, 2.0));
    let wall = exp(-pow((rHex - 0.082) / 0.017, 2.0));
    c = mix(c, vec3f(0.520, 0.560, 0.585), inside * 0.14);
    c = mix(c, vec3f(0.660, 0.665, 0.600), jet * 0.22);
    c = mix(c, vec3f(0.545, 0.585, 0.600), wall * 0.18);
    c = mix(c, vec3f(0.395, 0.430, 0.470), eye * 0.30);
  }
  // South polar vortex: an eyewall ring inside a sheared cyclone, no hexagon.
  if (lat < -1.10) {
    let rc = length(p.xy);
    let eye = exp(-pow(rc / 0.058, 2.0));
    let wall = exp(-pow((rc - 0.100) / 0.024, 2.0));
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

fn gasBands(p: vec3f, kind: u32, seed: f32, fp: f32, oct: i32, viewMu: f32) -> vec3f {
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
    let lonF = lon - 0.00086 * t; // the GRS drifts westward relative to System III
    let neb = bandW(latW, 0.210, 0.088);   // North Equatorial Belt, 12 N
    let seb = bandW(latW, -0.230, 0.092);  // South Equatorial Belt, 13 S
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
      let shore = exp(-pow((bd - 1.15) / 0.30, 2.0));
      c = mix(c, vec3f(0.800, 0.700, 0.560), shore * 0.30 * jaa);
      c = mix(c, vec3f(0.265, 0.150, 0.090), clamp01(exp(-bd * bd)) * 0.62 * jaa);
    }
    // Great Red Spot: an anticyclone at 22 S with a sharp edge, a pale high-cloud
    // collar, a crimson spiral of aerosol inside it and a turbulent wake that
    // trails west. The longitude still carries the measured westward drift.
    let gdx = dlon(lonF, -0.68);
    let gdy = latW + 0.385;
    let ge = length(vec2f(gdx / 0.162, gdy / 0.092));
    let grs = smoothstep(1.02, 0.86, ge);
    let collar = exp(-pow((ge - 1.16) / 0.20, 2.0)) * (1.0 - grs);
    let ang = atan2(gdy * 2.1, gdx) + 3.4 * exp(-ge * 1.05);
    let spiral = fbmL(vec3f(cos(ang) * ge * 3.4, sin(ang) * ge * 3.4, ge * 5.0) + 3.0, oct, fpe * 5.0);
    let hollow = exp(-ge * ge * 4.0) * smoothstep(0.55, 0.90, spiral);
    let wakeT = smoothstep(0.06, 0.30, -gdx) * (1.0 - smoothstep(0.55, 1.55, -gdx));
    let wake = wakeT * exp(-pow(gdy / 0.095, 2.0));
    c = mix(c, vec3f(0.930, 0.900, 0.840), clamp01(collar) * 0.62);
    c = mix(c, vec3f(0.440, 0.255, 0.150), clamp01(wake) * (0.30 + 0.45 * fine) * jaa);
    c = mix(c, vec3f(0.905, 0.865, 0.790), clamp01(wake * smoothstep(0.58, 0.92, fine)) * 0.42 * jaa);
    c = mix(c, mix(vec3f(0.660, 0.190, 0.075), vec3f(0.870, 0.420, 0.210), spiral), clamp01(grs));
    c = mix(c, vec3f(0.560, 0.190, 0.110), hollow * grs * 0.55);
    // Oval BA (the "red spot junior" at 33 S) and the white ovals of the STB.
    let baE = length(vec2f(dlon(lonF, -1.90) / 0.085, (latW + 0.575) / 0.048));
    let ba = smoothstep(1.05, 0.80, baE) + exp(-pow((baE - 1.18) / 0.26, 2.0)) * 0.45;
    c = mix(c, vec3f(0.795, 0.585, 0.470), clamp01(ba) * 0.80 * jaa);
    c = mix(c, vec3f(0.910, 0.800, 0.660), smoothstep(0.85, 0.35, baE) * 0.55 * jaa);
    for (var i = 0; i < 8; i++) {
      let h = hash33(vec3f(f32(i) + 2.0, 7.0, 3.0));
      let sl = vec2f(dlon(lonF, (h.x - 0.5) * TAU), latW + 0.415 + (h.y - 0.5) * 0.16);
      let dd = length(sl / vec2f(0.105, 0.026));
      let core = exp(-dd * dd);
      let rim = exp(-pow((dd - 1.25) / 0.35, 2.0));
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
      let eye = exp(-pow(rp / 0.050, 2.0));
      let wall = exp(-pow((rp - 0.105) / 0.026, 2.0));
      let nC = select(5.0, 8.0, lat > 0.0);
      let az = atan2(p.y, p.x) / TAU * nC + 0.25;
      let tang = abs(fract(az) - 0.5) * TAU / nC * max(rp, 0.05);
      let cyc = exp(-pow(length(vec2f(tang, rp - 0.150)) / 0.055, 2.0));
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
    let belt = vec3f(0.330, 0.570, 0.635);
    let zon = vec3f(0.620, 0.840, 0.875);
    c = mix(belt, zon, zone * 0.38 + 0.38);
    // Uranus is nearly featureless in broadband light but does show faint
    // zonal bands and a brighter polar hood; a perfectly flat disc reads fake.
    c *= 0.96 + 0.045 * sin(lat * 8.0 + 0.3);
    c = mix(c, vec3f(0.735, 0.880, 0.895), smoothstep(0.70, 1.38, abs(lat)) * 0.40);
    c = mix(c, vec3f(0.500, 0.700, 0.760), exp(-pow((abs(lat) - 1.12) / 0.10, 2.0)) * 0.24);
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
    c = mix(c, vec3f(0.030, 0.082, 0.196), exp(-pow(lat / 0.26, 2.0)) * 0.30);
    c = mix(c, vec3f(0.115, 0.196, 0.348), exp(-pow((lat + 0.62) / 0.13, 2.0)) * 0.26);
    let lonF = lon - 0.0004 * t; // the GDS drifts westward at ~1 deg/day
    // Great Dark Spot (22 S, Voyager 1989): a 13 000 x 6 600 km anticyclone, a
    // dark core inside a slightly darker rim, wrapped by bright methane cirrus.
    let gdx = dlon(lonF, -1.85);
    let gdy = lat + 0.32;
    let ge = length(vec2f(gdx / 0.235, gdy / 0.100));
    let ds = exp(-ge * ge * 1.55);
    // A second, weaker dark oval on the opposite hemisphere keeps the Voyager
    // "dark spots" visible from the standard three-quarter presentation.
    let gdx2 = dlon(lonF, 1.20);
    let ge2 = length(vec2f(gdx2 / 0.150, (lat + 0.30) / 0.075));
    let ds2 = exp(-ge2 * ge2 * 1.8) * 0.55;
    let rimG = exp(-pow((ge - 1.05) / 0.22, 2.0));
    let rim = smoothstep(0.30, 0.72, turb2) * 0.55 + 0.45;
    // the companion cirrus is a bright, thin east-west band hugging the south rim
    let companion = exp(-pow(length(vec2f(dlon(lonF, -1.70) / 0.205, (lat + 0.435) / 0.021)), 2.0))
      * (0.55 + 0.45 * smoothstep(0.30, 0.72, fbmL(p * vec3f(9.0, 9.0, 34.0) + 5.0, 3, fpe * 34.0)));
    let cirrE = exp(-pow(length(vec2f(dlon(lonF, -1.40) / 0.13, (lat + 0.400) / 0.016)), 2.0));
    // a second dark spot in the northern hemisphere and the bright "scooters"
    let spot2 = exp(-pow(length(vec2f(dlon(lonF, 1.55) / 0.150, (lat - 0.42) / 0.068)), 2.0));
    // Voyager's Great Dark Spot needs a genuinely dark core and a bright
    // methane-cirrus collar; the old 0.94 mix disappeared under exposure.
    // A broad southern dark belt makes the Voyager hemisphere readable at
    // moderate distance even when the discrete GDS is on the far side.
    let southBelt = exp(-pow((lat + 0.34) / 0.105, 2.0));
    c = mix(c, vec3f(0.006, 0.018, 0.055), southBelt * 0.32 * aaS);
    c = mix(c, vec3f(0.0025, 0.008, 0.038), clamp01(ds * 1.08 + ds2 + spot2 * 0.70) * aaS);
    c = mix(c, c * 0.72 + vec3f(0.003, 0.006, 0.010), rimG * rim * 0.48 * aaS);
    c = mix(c, vec3f(0.46, 0.52, 0.60), clamp01((companion + cirrE * 0.7) * 0.92) * aaS);
    // small dark ovals in the temperate belts and bright white ovals between them
    for (var i = 0; i < 4; i++) {
      let h = hash33(vec3f(f32(i) * 5.7 + 1.0, 4.0, 2.0));
      let dv = length(vec2f(dlon(lonF, (h.x - 0.5) * TAU) / 0.075, (lat + 0.66 - (h.y - 0.5) * 0.10) / 0.028));
      c = mix(c, vec3f(0.018, 0.044, 0.118), clamp01(exp(-dv * dv)) * 0.34 * aaS);
    }
    for (var i = 0; i < 5; i++) {
      let h = hash33(vec3f(f32(i) * 7.3 + 2.0, 6.0, 1.0));
      let dv = length(vec2f(dlon(lonF, (h.x - 0.5) * TAU) / 0.085, (lat + 0.44 + (h.y - 0.5) * 0.11) / 0.026));
      c = mix(c, vec3f(0.380, 0.420, 0.470), clamp01(exp(-dv * dv)) * 0.42 * smoothstep(0.35, 0.70, h.z) * aaS);
    }
    // wind-sheared methane cirrus streaks: long, thin and confined to mid latitudes
    let cirrus = smoothstep(0.52, 0.86, fbmL(p * vec3f(6.0, 6.0, 40.0) + 2.0, oct, fpe * 40.0))
      * smoothstep(0.10, 0.50, abs(lat)) * (1.0 - smoothstep(0.85, 1.20, abs(lat)));
    c = mix(c, vec3f(0.360, 0.400, 0.455), cirrus * 0.55 * calm);
    // Fine convective cells and small bright cirrus: the methane deck is thin,
    // so the resolvable clouds are small, high and hand-shaped by the shear.
    let fine = fbmL(p * vec3f(9.0, 9.0, 54.0) + 11.0, max(oct - 1, 2), fpe * 54.0);
    let fleck = smoothstep(0.62, 0.90, fine) * smoothstep(0.06, 0.45, abs(lat)) * (1.0 - smoothstep(1.05, 1.35, abs(lat)));
    c = mix(c, vec3f(0.300, 0.352, 0.410), fleck * 0.55 * calm);
    c *= 0.94 + 0.10 * fine;
    // dark polar hoods with a narrow bright collar at their equatorward edge
    c = mix(c, vec3f(0.034, 0.084, 0.205), smoothstep(1.05, 1.45, abs(lat)) * 0.45);
    c = mix(c, vec3f(0.130, 0.212, 0.345), exp(-pow((abs(lat) - 1.03) / 0.050, 2.0)) * 0.24);
    // Methane haze: absorption clears the red along a long slant path, so the
    // grazing limb and the highest cloud tops go pale cyan-blue.
    c = mix(c, vec3f(0.165, 0.275, 0.470), pow(clamp01(1.0 - viewMu), 4.0) * 0.42);
  }
  // silky zonal streaks and smooth turbulent shear filaments (no grainy speckle)
  let streak = fbmL(sph * vec3f(6.0, 6.0, 22.0) + seed, 3, fpe * 22.0);
  c *= 0.95 + (0.055 * streak + 0.08 * (meso - 0.5) + 0.05 * (turb2 - 0.5)) * calm;
  // Close-range micro-turbulence. The orbit-scale bands are deliberately
  // smooth, but a flyby must reveal the small eddies and filament knots that
  // make a gas-giant deck read as fluid rather than painted airbrush.
  let microMask = clamp(1.0 - fpe * 42.0, 0.0, 1.0);
  if (microMask > 0.0) {
    let micro = fbmC(sph * vec3f(13.0, 13.0, 48.0) + seed * 5.3, 4, fpe * 48.0);
    let micro2 = fbmC(sph * vec3f(27.0, 27.0, 86.0) + seed * 7.1, 3, fpe * 86.0);
    let micro3 = fbmC(sph * vec3f(55.0, 55.0, 170.0) + seed * 9.2, 3, fpe * 170.0);
    c *= 1.0 + (micro * 0.18 + micro2 * 0.11 + micro3 * 0.075) * microMask;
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
  return c;
}
fn surf(p: vec3f, vObj: vec3f, sunObj: vec3f, kind: u32, seed: f32, fp: f32, oct: i32) -> Surf {
  var s: Surf;
  s.alb = vec3f(0.5); s.emis = vec3f(0.0); s.bump = vec3f(0.0); s.spec = 0.0; s.cloud = 0.0; s.rough = 0.5; s.ao = 1.0;
  if (kind == 3u) { return earthA(p, vObj, sunObj, fp, oct); }
  if (kind == 7u) {
    s.alb = saturnBands(p, seed, fp, oct, abs(dot(p, vObj)));
    // Saturn's aurora is an ultraviolet phenomenon: only a whisper of cold cyan
    // survives in true colour, hugging the 77 deg oval.
    let alat = abs(asin(clamp(p.z, -1.0, 1.0)));
    let lon = atan2(p.y, p.x);
    let oval = exp(-pow((alat - 1.355) / 0.030, 2.0));
    let wave = smoothstep(0.42, 0.88, fbm(vec3f(lon * 4.5 + U.cam.w * 0.06, alat * 16.0, seed), 3));
    s.emis = vec3f(0.24, 0.62, 0.85) * oval * wave * 0.045;
    return s;
  }
  if (kind == 6u || kind == 8u || kind == 9u) {
    s.alb = gasBands(p, kind, seed, fp, oct, abs(dot(p, vObj)));
    if (kind == 6u) {
      let alat = abs(asin(clamp(p.z, -1.0, 1.0)));
      let lon = atan2(p.y, p.x);
      let oval = exp(-pow((alat - 1.32) / 0.055, 2.0));
      let wave = smoothstep(0.42, 0.84, fbm(vec3f(lon * 3.5 + U.cam.w * 0.06, alat * 12.0, seed), 3));
      s.emis = vec3f(0.22, 0.56, 1.0) * oval * wave * 0.070;
    }
    if (kind == 9u) {
      // Neptune's aurora (HST 2011) sits on the 55-70 deg ovals and is patchy
      // and mostly ultraviolet, so true colour keeps only a cold green-blue
      // shimmer over the night hemisphere.
      let alat = abs(asin(clamp(p.z, -1.0, 1.0)));
      let lon = atan2(p.y, p.x);
      let oval = exp(-pow((alat - 1.09) / 0.085, 2.0));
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
    // equator-to-pole shear (the equatorial jets run ~30% faster than the
    // high-latitude deck at 60 m/s)
    let zz = clamp(p.z, -1.0, 1.0);
    let ca = -(TAU / 4.2) * t * (1.0 - 0.16 * zz * zz);
    let q = vec3f(cos(ca) * p.x - sin(ca) * p.y, sin(ca) * p.x + cos(ca) * p.y, p.z);
    let lat = asin(zz);
    let lon = atan2(q.y, q.x);
    // zonal streaks are stretched hard along longitude, so the deck reads as
    // wind-combed filaments rather than blobs; the highest octaves fade out
    // analytically once one pixel spans a filament (no speckle at low quality)
    let aaS = clamp(1.0 - fp * 30.0, 0.0, 1.0);
    let aaF = clamp(1.0 - fp * 46.0, 0.0, 1.0);
    let mott = fbmL(q * vec3f(2.4, 2.4, 9.0) + seed, 3, fp * 9.0);
    let big = fbmL(q * vec3f(1.3, 1.3, 4.2) + seed * 0.7, 2, fp * 4.2);
    let streak = fbmL(q * vec3f(3.2, 3.2, 30.0) + seed * 1.7, 3, fp * 30.0);
    let fine = fbmL(q * vec3f(7.0, 7.0, 46.0) + seed * 2.3, max(oct - 1, 2), fp * 46.0);
    var c = vec3f(0.778, 0.716, 0.562);
    c *= 0.938 + 0.100 * (big - 0.5) + 0.175 * (mott - 0.5)
      + 0.130 * (streak - 0.5) * (0.35 + 0.65 * aaS) + 0.070 * (fine - 0.5) * aaF;
    // the UV "Y": a dark equatorial hood whose two arms trail poleward along the
    // shear. It is a 10-20% feature in the ultraviolet and a ~3% one in the
    // visible continuum, so it is only a faint grey-warm bruise here.
    let lonS = lon + 2.4 * lat;
    let stem = exp(-pow(dlon(lonS, 0.0) / 0.85, 2.0)) * exp(-pow(lat / 0.34, 2.0));
    let arm = exp(-pow((abs(lat) - 0.98) / 0.42, 2.0)) * smoothstep(0.30, 0.95, cos(dlon(lonS, 0.55)));
    c = mix(c, vec3f(0.740, 0.694, 0.580), clamp01(stem + arm * 0.8) * 0.55);
    // Gravity waves are phase-locked to the advected deck; keep them as a
    // faint irregular modulation rather than a fixed horizontal scanline.
    let wave = sin(lat * 23.0 + mott * 11.0 + lon * 3.0 + fbmL(q * 14.0 + seed, 2, fp * 14.0) * 5.0)
      * smoothstep(0.95, 0.10, abs(lat));
    c *= 1.0 + 0.007 * wave * aaF;
    // polar hoods: a darker, warmer cap with a bright circumpolar collar around
    // the cold vortex that sits over each pole
    let rho = length(q.xy);
    let polar = smoothstep(0.70, 1.0, abs(zz));
    // the circumpolar collar is the edge of the vortex's cloud clearing: keep it
    // ragged, otherwise it closes into a drawn circle when seen from above
    let ragged = smoothstep(0.22, 0.86, fbmL(q * 6.0 + seed * 3.1, 2, fp * 6.0));
    let rhoJ = rho + (ragged - 0.5) * 0.30;
    let hood = polar * (1.0 - smoothstep(0.0, 0.60, rhoJ));
    let collar = exp(-pow((rhoJ - 0.32) / 0.12, 2.0)) * polar * (0.20 + 0.80 * ragged);
    c = mix(c, vec3f(0.694, 0.602, 0.442), hood * 0.62);
    c = mix(c, vec3f(0.858, 0.798, 0.638), collar * 0.34);
    // the last few degrees of grazing view are pure limb haze: forward-scattered
    // light from the 90 bar column above the cloud tops floods the pixels and
    // erases the residual contrast
    let muV = clamp(abs(dot(p, vObj)), 0.0, 1.0);
    c = mix(c, vec3f(0.832, 0.778, 0.642), pow(1.0 - muV, 3.0) * 0.45);
    // Venus' visible cloud deck is nearly featureless. A tiny dark procedural
    // knot read as a black speck on the disc at moderate distance; clamp the
    // continuum so the deck never collapses to a hole-like spot.
    c = max(c, vec3f(0.54, 0.49, 0.40));
    s.alb = c; return s;
  }
  if (kind == 11u) {
    // Io: mottled sulfurous plains, SO2 frost, diffuse red pyroclastic rings,
    // irregular volcanic paterae and dark radiating silicate lava flows.
    let pw = warpP(p, 4.2, 0.14);
    let n = fbmL(pw * 3.8 + seed, oct, fp * 3.8);
    let n2 = fbmL(pw * 11.5 + seed * 2.1, max(oct - 1, 2), fp * 11.5);
    let n3 = fbmL(p * 28.0 + seed * 4.3, max(oct - 2, 2), fp * 28.0);
    let patField = fbmL(pw * 9.5 + vec3f(3.7, 9.1, 2.4), max(oct - 1, 2), fp * 9.5);
    let patera = smoothstep(0.53, 0.63, patField) * smoothstep(0.32, 0.58, n2);
    let flow = ridged(pw * 16.0 + seed * 1.7, max(oct - 1, 2), fp * 16.0);
    let lavaFlow = smoothstep(0.58, 0.78, flow) * smoothstep(0.46, 0.60, patField);
    let frost = smoothstep(0.54, 0.76, fbmL(pw * 5.2 + 12.4, 4, fp * 5.2));
    let redPlume = smoothstep(0.46, 0.70, fbmL(pw * 2.9 + 8.0, 4, fp * 2.9));
    let olive = smoothstep(0.45, 0.70, fbmL(pw * 4.6 + 19.3, 3, fp * 4.6));
    let cal = craters(pw, 6.5, seed + 1.3, fp);
    s.bump = cal.g * 0.16;
    var alb = mix(vec3f(0.78, 0.62, 0.14), vec3f(0.95, 0.88, 0.40), smoothstep(0.28, 0.72, n));
    alb = mix(alb, vec3f(0.62, 0.58, 0.18), olive * 0.42);
    alb = mix(alb, vec3f(0.76, 0.30, 0.09), redPlume * 0.72);
    alb = mix(alb, vec3f(0.95, 0.94, 0.86), frost * 0.55);
    alb *= 0.86 + 0.28 * n3;
    alb = mix(alb, vec3f(0.11, 0.06, 0.04), clamp01(patera * 0.94 + lavaFlow * 0.72));
    s.alb = alb;
    // glowing molten lava calderas and fissures visible on Io's night side
    let lava = smoothstep(0.34, 0.86, patera + lavaFlow * 0.35) * (0.65 + 0.35 * sin(U.cam.w * 1.4 + patField * 18.0));
    s.emis = vec3f(1.0, 0.32, 0.03) * lava * 1.25;
    return s;
  }
  if (kind == 12u) {
    let n = fbmL(p * 4.5 + seed, oct, fp * 4.5);
    let n2 = fbmL(p * 14.0 + seed * 2.1, max(oct - 1, 2), fp * 14.0);
    let warp = vec3f(fbmL(p * 2.4 + 1.2, 3, fp * 2.4), fbmL(p * 2.4 + 7.8, 3, fp * 2.4), fbmL(p * 2.4 + 15.4, 3, fp * 2.4)) - 0.5;
    let pw = normalize(p + warp * 0.08);
    // global tectonic great-circle lineae (crossing icy fractures) instead of isotropic noise loops
    let wL = max(0.007, fp * 1.2);
    var lin = 0.0;
    var linGrad = vec3f(0.0);
    for (var k = 0; k < 16; k++) {
      let fk = f32(k);
      let h = hash33(vec3f(fk * 3.17, seed, fk * 7.13));
      let ax = normalize(h * 2.0 - 1.0);
      let off = (h.x - 0.5) * 0.85;
      let d = dot(pw, ax) + off;
      let wk = mix(0.004, 0.018, h.y * h.y);
      let wEff = max(wk, wL);
      let ridge = exp(-pow(d / wEff, 2.0)) * (0.28 + 0.72 * h.z);
      lin = max(lin, ridge);
      linGrad += ax * (-2.0 * d / (wEff * wEff)) * ridge;
    }
    let chaos = smoothstep(0.50, 0.72, fbmL(p * 4.8 + 12.0, max(oct - 1, 2), fp * 4.8));
    let c = craters(p, 11.0, seed + 5.0, fp);
    let iceMask = 1.0 - smoothstep(0.25, 0.75, lin);
    s.bump = linGrad * 0.012 + c.g * 0.35 * iceMask;
    s.alb = mix(vec3f(0.76, 0.80, 0.86), vec3f(0.95, 0.96, 0.98), smoothstep(0.28, 0.72, n * 0.75 + n2 * 0.25));
    s.alb = mix(s.alb, vec3f(0.56, 0.36, 0.25), chaos * 0.50);
    s.alb = mix(s.alb, vec3f(0.45, 0.24, 0.15), clamp01(lin) * 0.86);
    s.alb += vec3f(0.06, 0.07, 0.08) * max(c.a, 0.0);
    return s;
  }
  if (kind == 13u) {
    let n = fbmL(p * 6.0 + seed, oct, fp);
    let groove = ridged(p * vec3f(28.0, 28.0, 12.0) + 3.0, 4, fp * 20.0);
    let c = craters(p, 14.0, seed, fp);
    s.bump = c.g;
    s.alb = mix(vec3f(0.30, 0.29, 0.27), vec3f(0.60, 0.58, 0.55), smoothstep(0.32, 0.62, n));
    s.alb = mix(s.alb, vec3f(0.70, 0.69, 0.66), smoothstep(0.6, 0.97, groove) * 0.5);
    s.alb *= 0.84 + 0.25 * c.h;
    return s;
  }
  if (kind == 16u) {
    let n = fbmL(p * 8.0 + seed, oct, fp);
    // Enceladus is the most reflective body in the solar system, but a 0.99
    // albedo fed straight into ACES clips to pure white. Keep the icy blue
    // tint and let the plumes carry the highlight.
    s.alb = mix(vec3f(0.20, 0.27, 0.36), vec3f(0.40, 0.50, 0.61), n);
    let stripe = smoothstep(0.88, 0.998, ridged(p * vec3f(8.0, 8.0, 26.0) + 2.0, 3, fp * 10.0)) * smoothstep(-0.35, -0.85, p.z);
    s.alb = mix(s.alb, vec3f(0.10, 0.20, 0.32), stripe * 0.92);
    return s;
  }
  if (kind == 17u) {
    let n = fbmL(p * 7.0 + seed, oct, fp);
    s.alb = mix(vec3f(0.68, 0.60, 0.57), vec3f(0.93, 0.88, 0.84), n);
    let cant = fbmL(p * 22.0 + 4.0, 4, fp * 12.0);
    s.alb *= 0.9 + 0.2 * smoothstep(0.4, 0.8, cant);
    s.alb = mix(s.alb, vec3f(0.33, 0.26, 0.25), smoothstep(0.72, 0.96, fbm(p * 3.0 + 12.0, 3)) * 0.5);
    s.alb = mix(s.alb, vec3f(0.52, 0.65, 0.76), smoothstep(0.86, 1.0, abs(p.z)) * 0.5);
    return s;
  }
  if (kind == 15u) {
    let lat = asin(clamp(p.z, -1.0, 1.0));
    let n = fbmL(p * vec3f(3.0, 3.0, 7.0) + seed, oct, fp * 4.0);
    let band = sin(lat * 6.5 + (n - 0.5) * 1.6) * 0.5 + 0.5;
    let hood = smoothstep(0.95, 1.42, abs(lat));
    let shangri = smoothstep(0.52, 0.72, fbmL(p * 3.5 + 4.2, 3, fp * 3.5)) * exp(-pow(lat / 0.35, 2.0));
    var alb = mix(vec3f(0.68, 0.41, 0.15), vec3f(0.84, 0.57, 0.24), band * 0.6 + n * 0.4);
    alb = mix(alb, vec3f(0.52, 0.32, 0.13), shangri * 0.35);
    alb = mix(alb, vec3f(0.46, 0.31, 0.17), hood * 0.55);
    s.alb = alb; return s;
  }
  if (kind == 10u) {
    let lat = asin(clamp(p.z, -1.0, 1.0));
    let dl = dlon(atan2(p.y, p.x), -1.85);
    let dlat = lat + 0.18;
    let n = fbmL(p * 5.0 + seed, oct, fp * 5.0);
    let edgeW = (n - 0.5) * 0.24;
    let sputnik = exp(-pow(length(vec2f((dl + 0.08) / 0.28, (dlat + 0.02 - dl * 0.15) / 0.32)) + edgeW, 2.0) * 1.8);
    let lobeE = exp(-pow(length(vec2f((dl - 0.16) / 0.25, (dlat - 0.04 + dl * 0.15) / 0.26)) + edgeW, 2.0) * 2.0);
    let heart = clamp01(max(sputnik, lobeE * 0.86));
    let cthulhu = smoothstep(0.38, 0.68, fbmL(p * 3.5 + 7.0, 4, fp * 3.5)) * exp(-pow((lat + 0.16) / 0.34, 2.0)) * (1.0 - smoothstep(0.18, 0.55, heart));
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
    s.alb = mix(s.alb, vec3f(0.92, 0.88, 0.80), smoothstep(0.45, 0.78, heart) * 0.92);
    s.alb *= 0.86 + 0.24 * c.h * maskC;
    return s;
  }
  if (kind == 5u) {
    let lat = asin(clamp(p.z, -1.0, 1.0));
    let lon = atan2(p.y, p.x);
    let n = fbmL(p * 3.2 + seed, oct, fp * 3.2);
    let n2 = fbmL(p * 11.0 + 5.0, max(oct - 1, 2), fp * 11.0);
    let syrtis = exp(-pow(length(vec2f(dlon(lon, 2.68) / 0.34, (lat - 0.14) / 0.42)), 2.0));
    let dark = clamp01(smoothstep(0.36, 0.58, fbmL(p * 1.8 + 11.0, 4, fp * 1.8)) * 0.95 + syrtis * 1.0);
    let vmDx = dlon(lon, 2.15);
    let vmWarp = (fbmL(p * 9.0 + 2.0, 3, fp * 9.0) - 0.5) * 0.08;
    let vmDist = abs(lat + 0.22 + vmDx * 0.14 + vmWarp) / 0.032;
    let canyon = exp(-vmDist * vmDist) * (1.0 - smoothstep(0.28, 0.48, abs(vmDx)));
    // Tharsis bulge + Olympus Mons shield and summit caldera
    let tharsis = exp(-pow(length(vec2f(dlon(lon, 1.02) / 0.58, (lat + 0.16) / 0.46)), 2.0));
    let olympus = exp(-pow(length(vec2f(dlon(lon, 0.34) / 0.12, (lat + 0.31) / 0.12)), 2.0));
    let caldera = exp(-pow(length(vec2f(dlon(lon, 0.34) / 0.030, (lat + 0.31) / 0.030)), 2.0));
    let c = craters3(warpP(p, 6.0, 0.035), seed, fp, 1.0, 0.52, 0.25);
    var microC = zeroCrater();
    if (oct > 4 && fp < 0.022) { microC = craters(p, 100.0, seed + 37.0, fp); }
    let regolith = fbmL(p * 360.0 + seed * 2.0, 3, fp * 340.0);
    let ridgeM = ridged(p * 24.0 + seed, max(oct - 1, 2), fp * 24.0);
    var rockB = vec3f(0.0);
    if (fp < 0.022) {
      let eps = max(fp * 1.4, 0.0018);
      let rX = ridged((p + vec3f(eps, 0.0, 0.0)) * 24.0 + seed, 3, fp * 24.0);
      let rY = ridged((p + vec3f(0.0, eps, 0.0)) * 24.0 + seed, 3, fp * 24.0);
      let rZ = ridged((p + vec3f(0.0, 0.0, eps)) * 24.0 + seed, 3, fp * 24.0);
      let fadeR = smoothstep(0.022, 0.005, fp);
      rockB = vec3f(rX - ridgeM, rY - ridgeM, rZ - ridgeM) * (0.008 * fadeR / eps);
    }
    // Valles Marineris & Olympus Mons topographic shading
    let eastDir = normalize(vec3f(-p.y, p.x, 0.0) + vec3f(1e-5, 0.0, 0.0));
    let northDir = normalize(cross(p, eastDir));
    let vmSlope = (lat + 0.22 + vmDx * 0.14 + vmWarp) / 0.032;
    let vmBump = northDir * (canyon * vmSlope * 1.4);
    s.bump = c.g * 0.88 + microC.g * 0.55 + rockB + vmBump;
    var alb = mix(vec3f(0.30, 0.105, 0.050), vec3f(0.70, 0.33, 0.15), pow(n, 1.25) * 0.75 + n2 * 0.25);
    alb = mix(alb, vec3f(0.085, 0.045, 0.032), dark * 0.90);
    alb = mix(alb, vec3f(0.16, 0.065, 0.038), canyon * 0.76);
    alb = mix(alb, vec3f(0.50, 0.29, 0.17), tharsis * 0.32);
    alb = mix(alb, vec3f(0.62, 0.39, 0.23), olympus * 0.64);
    alb = mix(alb, vec3f(0.09, 0.05, 0.04), caldera * 0.84);
    let basalt = smoothstep(0.50, 0.68, fbmL(p * 2.4 + 31.0, 4, fp * 2.4));
    alb = mix(alb, vec3f(0.14, 0.07, 0.045), basalt * 0.55);
    let cap = smoothstep(1.20, 1.32, abs(lat) + (n - 0.5) * 0.12);
    alb = mix(alb, vec3f(0.86, 0.84, 0.82), cap);
    let mottle = fbmL(p * 4.4 + seed * 2.0, 3, fp * 4.4);
    let streaksM = fbmL(p * vec3f(17.0, 17.0, 8.0) + seed * 4.0, 3, fp * 17.0);
    let maria2 = smoothstep(0.46, 0.66, fbmL(p * 1.35 + 23.0, 3, fp * 1.35));
    alb *= 0.88 + 0.22 * c.h;
    alb *= 0.88 + 0.24 * regolith;
    alb *= 0.64 + 0.56 * mottle;
    alb *= 0.90 + 0.18 * streaksM;
    alb = mix(alb, vec3f(0.20, 0.095, 0.055), maria2 * 0.55);
    alb = mix(alb, vec3f(0.70, 0.42, 0.26), smoothstep(0.52, 0.78, mottle) * 0.28);
    s.alb = alb; return s;
  }
  if (kind == 4u) {
    let n = fbmL(p * 3.2 + seed, oct, fp * 3.2);
    let mareP = warpP(p, 2.6, 0.16);
    let mare = smoothstep(0.39, 0.55, fbmL(mareP * 1.75 + 7.0, 5, fp * 2.0));
    var alb = mix(vec3f(0.150, 0.145, 0.138), vec3f(0.245, 0.237, 0.224), n);
    alb = mix(alb, vec3f(0.056, 0.056, 0.060), mare * 0.94);
    let c = craters3(warpP(p, 6.0, 0.035), seed, fp, 1.0, 0.53, 0.26);
    var basin = zeroCrater();
    if (fp < 0.54) { basin = craters(warpP(p, 3.1, 0.025), 3.6, seed + 21.0, fp); }
    var microC = zeroCrater();
    if (oct > 4 && fp < 0.022) { microC = craters(p, 90.0, seed + 31.0, fp); }
    let regolith = fbmL(p * 340.0 + seed, 3, fp * 330.0);
    let ridgeL = ridged(p * 28.0 + seed, max(oct - 1, 2), fp * 28.0);
    var rockL = vec3f(0.0);
    if (fp < 0.025) {
      let eps = max(fp * 1.4, 0.0018);
      let rX = ridged((p + vec3f(eps, 0.0, 0.0)) * 28.0 + seed, 2, fp * 28.0);
      let rY = ridged((p + vec3f(0.0, eps, 0.0)) * 28.0 + seed, 2, fp * 28.0);
      let rZ = ridged((p + vec3f(0.0, 0.0, eps)) * 28.0 + seed, 2, fp * 28.0);
      rockL = vec3f(rX - ridgeL, rY - ridgeL, rZ - ridgeL) * (0.040 / eps);
    }
    s.bump = c.g * 1.45 + basin.g * 1.10 + microC.g * 0.55 + rockL;
    let mottle = fbmL(p * 5.5 + seed * 3.0, 3, fp * 5.5);
    alb *= 0.80 + 0.42 * c.h + 0.22 * basin.h + 0.14 * microC.h;
    alb *= 0.88 + 0.22 * regolith;
    alb *= 0.80 + 0.38 * mottle;
    alb += vec3f(0.058) * c.a + vec3f(0.030) * basin.a;
    // Tycho and Copernicus-like bright rayed impact systems
    let rPos1 = normalize(vec3f(cos(-0.35) * cos(0.72), cos(-0.35) * sin(0.72), sin(-0.35)));
    let d1 = acos(clamp(dot(p, rPos1), -1.0, 1.0));
    let rayN1 = pow(clamp01(fbmL(normalize(p - rPos1 * dot(p, rPos1)) * 18.0 + 3.1, 3, fp * 12.0)), 2.2);
    let rays1 = exp(-d1 * 4.2) * rayN1 * smoothstep(0.02, 0.06, d1) + exp(-d1 * 28.0) * 0.5;
    let rPos2 = normalize(vec3f(cos(0.24) * cos(-0.65), cos(0.24) * sin(-0.65), sin(0.24)));
    let d2 = acos(clamp(dot(p, rPos2), -1.0, 1.0));
    let rayN2 = pow(clamp01(fbmL(normalize(p - rPos2 * dot(p, rPos2)) * 16.0 + 9.4, 3, fp * 12.0)), 2.4);
    let rays2 = exp(-d2 * 5.2) * rayN2 * smoothstep(0.018, 0.05, d2) + exp(-d2 * 32.0) * 0.4;
    alb += vec3f(0.085) * smoothstep(0.65, 0.95, fbm(p * 26.0 + 2.0, 4)) * (1.0 - mare) + vec3f(0.15) * (rays1 + rays2 * 0.85);
    s.alb = alb; return s;
  }
  if (kind == 14u) {
    let n = fbmL(p * 4.0 + seed, oct, fp * 4.0);
    let c = craters3(warpP(p, 6.0, 0.035), seed, fp, 1.0, 0.62, 0.31);
    s.bump = c.g * 0.85;
    s.alb = mix(vec3f(0.18, 0.17, 0.16), vec3f(0.32, 0.29, 0.26), n);
    s.alb *= 0.85 + 0.3 * c.h;
    s.alb += vec3f(0.45, 0.46, 0.48) * max(c.a, 0.0) * 0.8;
    return s;
  }
  if (kind == 22u) {
    let n = fbmL(p * 5.0 + seed, oct, fp);
    let lead = smoothstep(-0.15, 0.35, p.x);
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
    var alb = mix(vec3f(0.150, 0.135, 0.118), vec3f(0.430, 0.385, 0.320), n * 0.7 + n2 * 0.3);
    alb = mix(alb, vec3f(0.34, 0.23, 0.14), smoothstep(0.56, 0.80, fbm(p * 2.4 + seed * 3.0, 3)) * 0.42);
    alb *= 0.78 + 0.34 * c.h + 0.18 * basin.h + 0.12 * microC.h;
    alb *= 0.88 + 0.22 * regolith;
    alb += vec3f(0.055) * c.a;
    s.alb = alb; return s;
  }
  if (kind == 27u) {
    let n = fbmL(p * 5.0 + seed, oct, fp * 5.0);
    let c = craters3(warpP(p, 6.0, 0.035), seed, fp, 1.0, 0.55, 0.28);
    let salt = smoothstep(0.76, 0.94, fbm(p * 14.0 + seed * 3.0, 3)) * smoothstep(-0.08, -0.18, c.h);
    s.bump = c.g * 0.85;
    s.alb = mix(vec3f(0.26, 0.25, 0.24), vec3f(0.56, 0.54, 0.52), n) * (0.84 + 0.26 * c.h);
    s.alb = mix(s.alb, vec3f(0.92, 0.94, 0.96), salt * 0.75);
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
  }
  if (kind == 23u || kind == 24u) { alb = mix(vec3f(0.28, 0.27, 0.26), vec3f(0.56, 0.54, 0.52), n); }
  if (kind == 25u) { alb = mix(vec3f(0.45, 0.44, 0.43), vec3f(0.78, 0.77, 0.75), n); }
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
 * Negative radial displacement for small-body silhouettes. Craters and
 * valleys pull the surface inward from the base ellipsoid; ridges stay on the
 * ellipsoid. Always negative means the analytic intersection cannot miss a
 * raised feature, so no expanded-sphere bound or hole repair is needed.
 */
fn asteroidDisplacement(dir: vec3f, seed: f32) -> f32 {
  let a = fbm(dir * 2.7 + seed * 1.31, 3) - 0.5;
  let b = fbm(dir * 7.3 + seed * 2.17, 3) - 0.5;
  let c = fbm(dir * 16.0 + seed * 0.73, 2) - 0.5;
  let h = clamp(0.5 + a + 0.55 * b + 0.25 * c, 0.0, 1.0);
  return -(0.022 + 0.062 * h);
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
  if (disc < 0.0) { discard; }
  let sq = sqrt(disc);
  var t = (-Bq - sq) / (2.0 * A);
  if (t < 0.0) { t = (-Bq + sq) / (2.0 * A); }
  if (t <= 0.0) { discard; }
  let fp0 = max(t * 2.0 * U.fwd.w / U.scr.y / b.e.x, 1e-7);
  let displaceable = kind == 27u || kind == 28u || kind == 29u || kind == 31u || kind == 32u;
  var q = ro + rdo * t;
  if (displaceable && fp0 < 0.020) {
    // The base ellipsoid gives the ray parameter; the visible surface is the
    // displaced radial shell. Rays whose impact parameter exceeds the local
    // shell are carved away, producing a real irregular silhouette instead of
    // a smooth rim with bump-only relief.
    let dirq = normalize(q);
    let localR = 1.0 + asteroidDisplacement(dirq, b.m0.w);
    let lineDist = length(cross(ro, rdo)) / max(length(rdo), 1e-6);
    if (lineDist > localR + 0.004) { discard; }
    q = dirq * localR;
  }
  let pobj = q * b.e.xyz;
  var nObj = normalize(q / b.e.xyz);
  var n = b2w(b, nObj);
  let hitW = b.c.xyz + b2w(b, pobj);
  let fp = max(t * 2.0 * U.fwd.w / U.scr.y / b.e.x, 1e-7);
  // Close-up detail budget: when one pixel covers only a tiny fraction of the
  // body, spend the extra octaves that are invisible from orbit. This is what
  // prevents a 25,000 km Jupiter view from collapsing into a smooth gradient.
  let closeDetail = smoothstep(0.040, 0.0025, fp);
  let oct = i32(clamp(f32(max(i32(U.misc.y), 2)) + 3.0 * closeDetail, 2.0, 8.0));
  let L = normalize(U.sun.xyz - hitW);
  let sunObj = w2b(b, L);
  let sunA = max(U.sun.w, 0.0006);
  o.d = depthOf(t, rd);
  if (kind == 0u) {
    let muD = clamp(dot(n, -rd), 0.0, 1.0);
    let latS = asin(clamp(nObj.z, -1.0, 1.0));
    let tm = U.cam.w * 0.05;
    let drift = vec3f(tm * 0.02, -tm * 0.013, tm * 0.009);
    // multi-scale solar convection: crisp incandescent granules with fiery intergranular lanes
    let sp = normalize(nObj + drift * 0.02);
    let gA = smoothstep(0.12, 0.82, 1.0 - granule(sp, 22.0));
    let gB = smoothstep(0.10, 0.84, 1.0 - granule(sp + 3.3, 56.0));
    let superG = fbmL(sp * 7.5 + vec3f(1.4, 5.2, 2.8), 3, fp * 7.5);
    let gran = 0.72 + 0.24 * gA + 0.14 * gB + 0.14 * (superG - 0.5);
    // 11-year solar cycle: active latitudes migrate equatorward (butterfly) and
    // the spot coverage collapses at minimum, exactly as on the real Sun.
    let cyc = 0.5 + 0.5 * cos(TAU * (U.misc.x - 5300.0) / 4017.6);
    let activeLat = 0.13 + 0.30 * (1.0 - cyc);
    let spotField = fbm(nObj * 8.2 + vec3f(4.3, 1.7, 8.2), 4);
    let bandMask = exp(-pow((abs(latS) - activeLat) / 0.24, 2.0));
    // spots live in a handful of active regions, not scattered over the disc
    let actRegion = smoothstep(0.34, 0.78, fbm(nObj * 2.2 + vec3f(9.0, 2.0, 4.0), 3));
    let spotCore = smoothstep(0.58 - 0.06 * cyc, 0.72 - 0.05 * cyc, spotField);
    let cover = spotCore * bandMask * actRegion * (0.22 + 0.78 * cyc);
    let fineS = fbm(nObj * 48.0 + vec3f(1.2, 6.4, 3.1), 3);
    let umbra = clamp(cover * 2.6, 0.0, 1.0);
    let penumbra = clamp(cover * 3.8, 0.0, 1.0) * (1.0 - umbra) * (0.45 + 0.55 * fineS);
    let facula = clamp(cover * 1.5, 0.0, 1.0) * (1.0 - umbra - penumbra) * (0.45 + 0.55 * (1.0 - muD));
    // two-term solar limb darkening: incandescent white-gold core to fiery amber-orange rim
    let om = 1.0 - muD;
    let ld = max(1.0 - 0.64 * om - 0.18 * om * om, 0.12);
    let colRim = vec3f(1.0, 0.34, 0.06);
    let colMid = vec3f(1.0, 0.76, 0.34);
    let colCore = vec3f(1.0, 0.97, 0.88);
    let colHot = mix(mix(colRim, colMid, smoothstep(0.14, 0.56, ld)), colCore, smoothstep(0.50, 0.94, ld));
    var plasma = colHot * gran * ld;
    plasma = mix(plasma, vec3f(0.45, 0.08, 0.015) * 0.14, umbra * 0.96);
    plasma = mix(plasma, plasma * vec3f(0.68, 0.44, 0.24), penumbra * 0.65);
    let chromo = pow(om, 10.0) * 0.85;
    let c = plasma * 11.2 + vec3f(1.0, 0.92, 0.72) * facula * 4.5 * ld + vec3f(1.0, 0.30, 0.06) * chromo * 6.5;
    o.col = vec4f(c, 1.0);
    return o;
  }
  var s = surf(nObj, normalize(w2b(b, -rd)), sunObj, kind, b.m0.w, fp, max(oct - select(0, 2, fp > 0.02), 2));
  // Universal close-range albedo detail. Each class already has its own
  // meteorological/geological layers, but this screen-space octave is what
  // keeps a 2,000 km flyby from turning into a flat gouache patch.
  let detailMask = smoothstep(0.035, 0.0010, fp);
  let solidDetail = kind != 0u && kind != 2u && kind != 6u && kind != 7u && kind != 8u && kind != 9u;
  if (detailMask > 0.0 && solidDetail) {
    let detail = fbmC(nObj * 260.0 + b.m0.w * 3.7, 4, fp * 260.0);
    let detailFine = fbmC(nObj * 720.0 + b.m0.w * 7.1, 3, fp * 720.0);
    s.alb *= 1.0 + (detail * 0.30 + detailFine * 0.18) * detailMask;
    // The albedo layers are cheap enough to keep at every close-up; the
    // three-gradient normal field was the dominant fill-rate cost and is left
    // to the class-specific crater/cloud bump fields below.
  }
  if (length(s.bump) > 1e-6) {
    let bt = s.bump - nObj * dot(s.bump, nObj);
    let bl = length(bt);
    let bClamped = select(bt, bt * (0.65 / bl), bl > 0.65);
    nObj = normalize(nObj - bClamped * 0.38);
    n = b2w(b, nObj);
  }
  let ndl = dot(n, L);
  let mu0 = max(ndl, 0.0);
  let mu = max(dot(n, -rd), 0.0);
  let debugFlags = i32(U.origin.w + 0.5);
  let castShadow = select(shadowCast(hitW + n * 0.0002, L, kind), vec3f(1.0), (debugFlags & 1) != 0);
  let shade0 = smoothstep(-sunA, sunA, ndl) * castShadow;
  // A ring shadow is dark, not a black hole: light scattered inside the ring
  // slab and ringshine keep a warm residual floor on the planet. The residual
  // is warmer than the sunlight because it has crossed the icy ring material.
  var ringT = select(1.0, ringShadow(b, pobj, sunObj), b.g.w > 0.0);
  let ringResidual = mix(vec3f(0.075, 0.062, 0.045), vec3f(1.0), ringT);
  let shade = shade0 * ringResidual;
  // Scattering law by body class. Airless regolith is strongly backscattering:
  // Lommel-Seeliger keeps the full Moon flat and turns a crescent into a thin
  // bright arc, with a Hapke opposition surge at zero phase. Gas giants get a
  // Minnaert law so the limb falls off instead of clipping as a hard ellipse.
  let cosPhase = dot(L, -rd);
  let airless = kind == 1u || kind == 4u || kind == 10u || kind == 12u || kind == 13u
    || kind == 14u || kind == 16u || kind == 17u || kind == 18u || kind == 21u || kind == 22u
    || kind == 23u || kind == 24u || kind == 25u || kind == 26u || kind == 28u || kind == 29u || kind == 31u || kind == 32u;
  let giant = kind == 6u || kind == 7u || kind == 8u || kind == 9u;
  var brdf = mu0;
  var limbMul = vec3f(1.0);
  if (airless) {
    let ls = 2.0 * mu0 / max(mu0 + mu, 1e-3);
    let sinP = sqrt(max(1.0 - cosPhase * cosPhase, 0.0));
    let tanHalf = sinP / max(1.0 + cosPhase, 1e-3);
    let opp = 1.0 + 0.62 / (1.0 + tanHalf / 0.060);
    brdf = mix(mu0, ls, 0.72) * mix(1.0, opp, smoothstep(-0.15, 0.92, cosPhase));
  } else if (giant) {
    // Lambert with a class-appropriate limb darkening. Gas-giant cloud decks are
    // strongly limb-darkened (the Minnaert k~1 used to leave the disc flat);
    // Saturn's haze deck is the most strongly darkened of the four.
    var limbC = vec3f(0.30);
    if (kind == 6u) {
      // Jupiter's limb darkening is chromatic: methane and ammonia absorption
      // on the long slant path kill the blue first, so the limb reddens while it
      // darkens (u ~ 0.55 R, 0.65 G, 0.80 B for a clear jovian deck).
      limbC = vec3f(0.54, 0.66, 0.82);
    }
    else if (kind == 7u) { limbC = vec3f(0.52); }
    else if (kind == 9u) { limbC = vec3f(0.40); }
    brdf = mu0;
    limbMul = vec3f(1.0) - limbC * (1.0 - mu);
  } else if (kind == 2u) {
    // Venus' cloud deck is a deep, conservatively scattering aerosol layer with
    // a very short mean free path: it limb-darkens only gently, because the haze
    // column above it puts back most of what the slant path removes.
    brdf = mu0 * (1.0 - 0.28 * (1.0 - mu));
  }
  var col = s.alb * b.s.x * brdf * shade * limbMul;
  if (kind == 2u) {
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
    let nh = max(dot(n, H), 0.0);
    let nv = max(dot(n, V), 0.0);
    let fres = 0.02 + 0.98 * pow(1.0 - nv, 5.0);
    var spec = 0.0;
    if (kind == 3u) {
      // Ocean sun glint: the sea is never a mirror, so the highlight is a wide,
      // soft glare path with a sharper glitter core riding on it.
      spec = (pow(nh, 20.0) * 0.050 + pow(nh, 150.0) * 0.30 + pow(nh, 1200.0) * 2.10)
        * (0.30 + 0.70 * fres);
    } else {
      // C5: rough dielectric microfacet BRDF (GGX NDF + Smith-Schlick masking).
      // This replaces the hand-tuned Blinn lobe for ice and regolith with a
      // physically-shaped response whose width follows the class roughness.
      let a = max(s.rough * s.rough, 1e-3);
      let a2 = a * a;
      let d = a2 / (PI * pow(nh * nh * (a2 - 1.0) + 1.0, 2.0) + 1e-6);
      let nl = max(ndl, 1e-3);
      let k = a * 0.5;
      let gv = nv / (nv * (1.0 - k) + k);
      let gl = nl / (nl * (1.0 - k) + k);
      let f0 = 0.02 + 0.10 * smoothstep(0.2, 1.0, s.spec);
      spec = d * gv * gl * (f0 + (1.0 - f0) * pow(1.0 - nv, 5.0)) / max(4.0 * nv * nl, 1e-3);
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
  if (b.g.w > 0.08) {
    col += s.alb * vec3f(0.95, 0.84, 0.64) * b.s.x * b.g.w * 0.022 * (1.0 - abs(nObj.z) * 0.55) * night;
  }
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
  col += s.alb * vec3f(0.00055, 0.00065, 0.00085) * U.misc2.y * max(b.s.x, 0.08) * night * s.ao;
  // Ringshine: the ring system is a vast, bright reflector and it dominates the
  // night hemisphere of a ringed giant. It also fills in the band that the
  // rings themselves shadow on the day side, which would otherwise be pure
  // black. The ring lights the hemisphere that faces it, and its brightness
  // follows the solar elevation above the ring plane.
  if (b.g.z > b.g.y * 1.2) {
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
    col += s.alb * vec3f(0.90, 0.92, 0.96) * b.s.x * (face * ringLit * 0.26 + shadowFill * 0.085);
  }
  if (kind == 3u || kind == 6u || kind == 7u || kind == 9u || kind == 11u) {
    col += s.emis * (1.0 - smoothstep(-0.08, 0.12, ndl)) * (1.0 - s.cloud * 0.75) * max(b.s.x, 0.06);
  }
  if (kind == 2u) {
    // Venus' night side is not black. The O2(a1Dg) airglow at 1.27 um and the
    // faint visible nightside emission form a thin arc over the dark limb, plus
    // a whisper of ashen light across the disk.
    let dark = 1.0 - smoothstep(-0.30, 0.04, ndl);
    let arc = pow(1.0 - mu, 9.0);
    col += vec3f(0.22, 0.56, 0.30) * (arc * 0.0075 + 0.0016) * dark * max(b.s.x, 0.05);
  }
  if (b.g.x > 0.0) {
    // the surface keeps only a whisper of rim light: W_GLOW does the scattering
    let rim = pow(1.0 - mu, 3.8) * smoothstep(-0.18, 0.32, ndl);
    col += b.k.xyz * rim * b.s.x * 0.14 * shade;
    let term = exp(-pow(ndl / 0.035, 2.0)) * smoothstep(-0.10, 0.04, ndl);
    col += vec3f(1.0, 0.34, 0.10) * term * 0.010 * b.s.x * shade;
  }
  o.col = vec4f(col, 1.0);
  return o;
}
`;

// ---------------------------------------------------------------------------
// atmospheres and the solar corona: additive, integrated along the view ray
// ---------------------------------------------------------------------------
const W_GLOW = W_LIB + W_RINGS + W_BIND + /*wgsl*/`
struct VS { @builtin(position) p: vec4f, @location(0) @interpolate(flat) id: u32 };
struct FO { @location(0) col: vec4f, @builtin(frag_depth) d: f32 };
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VS {
  var o: VS;
  let b = B[ii];
  let corner = vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - 1.0;
  let kind = u32(b.e.w + 0.5);
  var r = b.c.w * (1.0 + max(b.g.x, 0.0));
  if (kind == 0u) { r = b.c.w * 3.6; }
  else if (kind == 16u) { r = b.c.w * 1.32; }
  else if (kind == 29u) { r = b.c.w * 180.0; }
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
    let tCA = max(tc, 0.0);
    let hit = raySphere(rel, rd, R * 1.015);
    if (hit.x > 0.0) {
      o.d = depthOf(hit.x, rd);
    } else {
      o.d = depthOf(max(tc, U.upv.w * 2.0), rd);
    }
    let off = oc - rd * tCA;
    let perp = length(off);
    let x = perp / R;
    if (x < 0.98 || x > 3.55) { discard; }
    let dir = normalize(w2b(b, off));
    let tm = U.cam.w * 0.03;
    let stream = fbm(dir * vec3f(7.0, 7.0, 3.0) + vec3f(3.0, tm, -tm * 0.5), 4);
    let stream2 = fbm(dir * 26.0 + vec3f(9.0, -tm, tm), 3);
    let rayFine = fbm(dir * 64.0 + vec3f(1.7, tm * 0.8, -tm), 2);
    // smooth radial window guarantees zero hard quad cutoff at any distance
    let win = smoothstep(2.30, 1.10, x) * smoothstep(0.985, 1.015, x);
    let fall = 1.0 / pow(max(x, 1.0), 3.8);
    let eq = exp(-pow(dir.z / 0.42, 2.0));
    let inner = exp(-(x - 1.0) * 9.0);
    let chromo = exp(-(x - 1.0) * 190.0) * smoothstep(0.9970, 1.002, x);
    // helmet streamers: radial rays fanning out of the active regions
    let pAng = atan2(dir.y, dir.x);
    let str = smoothstep(0.34, 0.82, fbm(vec3f(pAng * 8.5, dir.z * 11.0, tm * 1.4), 4));
    let rays = smoothstep(0.40, 0.92, fbm(vec3f(pAng * 26.0, dir.z * 34.0 + tm * 0.6, 1.7), 3));
    let pLoop = smoothstep(0.60, 0.86, fbm(vec3f(pAng * 4.5, dir.z * 9.0, tm * 1.8), 3));
    let prom = exp(-pow((x - 1.045) / 0.045, 2.0)) * pLoop * smoothstep(0.99, 1.02, x);
    let innerGlow = exp(-(x - 1.0) * 6.5) * smoothstep(0.985, 1.01, x);
    let c = mix(vec3f(1.0, 0.86, 0.62), vec3f(0.88, 0.94, 1.0), smoothstep(0.08, 0.72, 1.0 - inner)) * fall * win
      * (0.44 + 0.44 * str + 0.22 * rays + 0.16 * stream) * (0.64 + 0.78 * eq)
      + vec3f(1.0, 0.74, 0.38) * innerGlow * 0.55
      + vec3f(1.0, 0.34, 0.10) * chromo * 1.35
      + vec3f(1.0, 0.28, 0.06) * prom * 2.4;
    o.col = vec4f(c * 5.2, 1.0);
    return o;
  }
  // Comet Halley: anti-sunward warm dust tail + electric-blue ion tail + coma.
  // Activity falls off sharply beyond ~3 AU; at aphelion only the inert nucleus remains.
  if (kind == 29u) {
    let act = smoothstep(0.18, 1.05, b.s.x);
    if (act < 0.002) { discard; }
    let tailDir = normalize(b.c.xyz - U.sun.xyz);
    let tailLen = R * clamp(80.0 * sqrt(act * max(b.s.x, 0.05)), 6.0, 150.0);
    let oc = U.cam.xyz - b.c.xyz;
    let bDot = dot(rd, tailDir);
    let denom = max(1.0 - bDot * bDot, 1e-4);
    let sTail = clamp((dot(oc, tailDir) - dot(oc, rd) * bDot) / denom, 0.0, tailLen);
    let tRay = dot(b.c.xyz + tailDir * sTail - U.cam.xyz, rd);
    if (tRay <= 0.0) { discard; }
    let pt = U.cam.xyz + rd * tRay - b.c.xyz;
    let along = dot(pt, tailDir);
    let u = along / tailLen;
    let rad = length(pt - tailDir * max(along, 0.0));
    let coma = exp(-pow(length(pt) / (R * 3.2), 1.4)) * 0.24;
    let wIon = R * (0.9 + max(u, 0.0) * 5.5);
    let wDust = R * (1.6 + max(u, 0.0) * 14.0);
    let fade = smoothstep(-0.04, 0.08, u) * pow(clamp01(1.0 - max(u, 0.0)), 1.9);
    let ion = exp(-pow(rad / wIon, 2.0)) * fade * 0.22;
    let dust = exp(-pow(rad / wDust, 2.0)) * fade * 0.14;
    let col = (vec3f(0.38, 0.72, 1.0) * ion + vec3f(1.0, 0.92, 0.78) * (dust + coma)) * b.s.x * act;
    if (max(col.r, max(col.g, col.b)) < 1e-5) { discard; }
    o.col = vec4f(col, 1.0);
    o.d = depthOf(tRay, rd);
    return o;
  }
  if (b.g.x <= 0.0) { discard; }
  // raymarch in body-local ellipsoid-normalized space so oblate planets have a tight, gap-free atmosphere
  let ro = w2b(b, rel) / b.e.xyz;
  let rdo = w2b(b, rd) / b.e.xyz;
  let rdl = length(rdo);
  let rdn = rdo / rdl;
  let shell = select(select(1.0 + b.g.x * 1.35, 1.0 + b.g.x * 0.90, kind == 2u), 1.30, kind == 16u);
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
  let dens = max(b.s.y, 0.02);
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
    // Enceladus south-polar cryovolcanic ice geyser plumes, strongest at apoapsis
    if (kind == 16u && h > b.g.x) {
      let sp = smoothstep(-0.76, -0.96, local.z / r);
      let jet = smoothstep(0.45, 0.85, fbm(vec3f(local.xy * 12.0, h * 18.0 - U.cam.w * 0.12), 3));
      let pf = sp * jet * exp(-h * 7.5) * smoothstep(0.30, 0.04, h) * b.s.z;
      acc += vec3f(0.68, 0.88, 1.0) * pf * (0.35 + 0.65 * phM) * ds * 0.9;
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
    let wPos = b.c.xyz + b2w(b, local * b.e.xyz);
    let sh = shadowCast(wPos, sunDirW, kind) * select(1.0, ringShadow(b, local * b.e.xyz, sunDirB), b.g.w > 0.0);
    // sun transmittance along the light ray: a Chapman-like airmass is enough to
    // produce the whole blue-to-red terminator gradient
    let am = min(1.0 / max(muS, 0.022), 45.0);
    let odSun = (betaR + betaM + betaO) * H * am * densH;
    let sunT = exp(-odSun);
    let sunSide = smoothstep(select(-0.16, -0.22, kind == 2u), select(0.10, 0.12, kind == 2u), muS);
    acc += (sigR * phR + sigM * phM) * sunT * sunSide * sh * tr * ds;
    tr *= exp(-(sigR + sigM * 1.12 + betaO * densH) * ds);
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
    glowAmp = 0.0030;
    gain = 5.5;
  } else if (kind == 7u) {
    glowColor = vec3f(0.62, 0.62, 0.56);
    glowAmp = 0.0025;
    gain = 4.5;
  } else if (kind == 8u) {
    glowColor = vec3f(0.22, 0.72, 0.86);
    glowAmp = 0.0032;
    gain = 4.8;
  } else if (kind == 9u) {
    glowColor = vec3f(0.18, 0.52, 0.94);
    glowAmp = 0.0038;
    gain = 4.8;
  }
  acc += glowColor * nightSky * glowAmp;
  o.col = vec4f(acc * b.s.x * gain, 1.0);
  o.d = depthOf(s0 / rdl, rd);
  return o;
}
`;

// ---------------------------------------------------------------------------
// rings: ray-plane intersection, planet shadow, opposition surge
// ---------------------------------------------------------------------------
const W_RING = W_LIB + W_RINGS + W_BIND + /*wgsl*/`
struct FO { @location(0) col: vec4f, @builtin(frag_depth) d: f32 };
struct RO { @builtin(position) p: vec4f, @location(0) @interpolate(flat) id: u32 };
// Light reflected by the planet onto the rings ("Saturnshine"). The planet is
// a large, close Lambertian source: its solid angle grows toward the inner
// rings, and its illuminated fraction is set by the Sun-planet-ring angle. The
// geometric factor 0.35 accounts for the near-horizontal incidence on the thin
// slab; without it the inner C ring would be overexposed.
fn ringPlanetShine(b: Body, pObj: vec3f, sunDir: vec3f) -> vec3f {
  let r = max(length(pObj), 1.0005);
  let omega = TAU * (1.0 - sqrt(max(1.0 - 1.0 / (r * r), 0.0)));
  let cosPhase = clamp(dot(pObj / r, sunDir), -1.0, 1.0);
  let illum = 0.5 * (1.0 + cosPhase);
  var tint = vec3f(1.0, 0.93, 0.82);
  var planetAlbedo = 0.50;
  if (b.k.w >= 0.5 && b.k.w < 1.5) { tint = vec3f(0.72, 0.88, 1.0); planetAlbedo = 0.45; }
  else if (b.k.w >= 1.5 && b.k.w < 2.5) { tint = vec3f(0.55, 0.72, 1.0); planetAlbedo = 0.40; }
  else if (b.k.w >= 2.5) { tint = vec3f(0.95, 0.85, 0.72); planetAlbedo = 0.45; }
  return tint * (planetAlbedo * (omega / PI) * illum * 0.35);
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
  // Soft inner/outer edges: a hard discard at the ring boundary aliases into a
  // detached triangular shard when the ring plane crosses the limb at a very
  // shallow angle. Fading over one footprint keeps the edge continuous.
  let edge = smoothstep(b.g.y - fp, b.g.y + fp, r) * (1.0 - smoothstep(b.g.z - fp, b.g.z + fp, r));
  // A ray that hits the planet before the ring must not paint the far ring
  // through the globe. At the limb the depth clamp can otherwise let a
  // saturated far-side fragment punch a bright triangular shard through it.
  let planetHit = raySphere(ro, rdo, 1.0);
  let hiddenByPlanet = planetHit.x > 0.0 && planetHit.x < t;
  if (abs(dz) < 1e-7 || t <= 0.0) { discard; }
  if (hiddenByPlanet || edge < 0.002) { discard; }
  if (r < b.g.y || r > b.g.z) { discard; }
  let ang = atan2(p.y, p.x);
  // Saturn returns a true optical depth; the other rings return a normalised
  // density that their own opacity multiplier scales, so both paths end up as
  // an optical depth in tau below.
  // Saturn's optical depth is already baked into the runtime 4096-sample LUT;
  // the full procedural tau (many fbm octaves) would repeat that work for
  // every ring pixel. The non-Saturn rings keep the cheap procedural path.
  var depth: f32;
  if (b.k.w < 0.5) { depth = ringLutTau(b, r); }
  else { depth = ringDensity(r, b.s.w, b.k.w, ang, fp); }
  if (depth < 0.0015) { discard; }
  let pe = p / b.e.xyz;
  let sd = normalize(w2b(b, normalize(U.sun.xyz - (b.c.xyz + b2w(b, p)))));
  let sde = normalize(sd / b.e.xyz);
  // Planet shadow on the ring plane. The caster is an ellipsoid, so the test is
  // done in the ellipsoid-normalised frame. The solar disc only subtends 0.06°
  // at Saturn, so the penumbra is a few hundred kilometres wide and the edge
  // stays as crisp as it is in the Cassini images.
  var shadow = 1.0;
  let dAlong = dot(pe, sde);
  if (dAlong < 0.0) {
    let perp = sqrt(max(dot(pe, pe) - dAlong * dAlong, 0.0));
    let pen = clamp(0.0012 + (-dAlong) * 0.0016, 0.0012, 0.020) + fp * 1.2;
    shadow = smoothstep(1.0 - pen, 1.0 + pen * 0.4, perp);
    // Ring particles scatter a little light even inside the planet's shadow.
    shadow = mix(0.045, 1.0, shadow);
  }
  let viewDir = normalize(w2b(b, rd));
  let cosT = dot(viewDir, sd);
  // Classical slab reflectance: I/F = w * mu0/(mu0+mu) * [1-exp(-tau(1/mu0+1/mu))]
  // with a forward lobe and an opposition surge. This keeps the C ring properly
  // translucent, saturates the B ring, and brightens the ansae at grazing view.
  let mu0 = max(abs(sd.z), 0.012);
  let muV = max(abs(rdo.z), 0.012);
  let tau = max(depth * b.g.w, 0.0);
  // Optically negligible ring material must not write depth: otherwise an
  // almost invisible ring plane cuts a hard line through the atmosphere pass
  // that is drawn afterwards.
  if (tau < 0.0030) { discard; }
  var alb = 0.60;
  var hue = vec3f(0.55, 0.51, 0.46);
  if (b.k.w < 0.5) {
    // Saturn, true colour (Cassini ISS): the D and inner C rings are dark
    // brown-grey regolith, the C ring warms and brightens outward, the B ring
    // is the brightest cream-white ice in the system, the Cassini division is
    // neutral grey dust, the A ring a slightly cooler white, and the F ring
    // fresh blue-white ice.
    if (r < 1.240) {
      hue = vec3f(0.46, 0.41, 0.36); alb = 0.26;
    } else if (r < 1.310) {
      let t1 = smoothstep(1.240, 1.310, r);
      hue = mix(vec3f(0.42, 0.37, 0.33), vec3f(0.52, 0.47, 0.41), t1);
      alb = mix(0.24, 0.34, t1);
    } else if (r < 1.527) {
      let t1 = smoothstep(1.310, 1.500, r);
      hue = mix(vec3f(0.50, 0.44, 0.37), vec3f(0.78, 0.70, 0.56), t1);
      alb = mix(0.32, 0.56, t1);
    } else if (r < 1.640) {
      let t1 = smoothstep(1.527, 1.640, r);
      hue = mix(vec3f(0.92, 0.85, 0.69), vec3f(1.00, 0.945, 0.815), t1);
      alb = mix(0.66, 0.82, t1);
    } else if (r < 1.951) {
      let t1 = smoothstep(1.660, 1.930, r);
      hue = mix(vec3f(1.00, 0.945, 0.815), vec3f(1.00, 0.975, 0.915), t1);
      alb = mix(0.86, 0.97, t1);
    } else if (r < 2.027) {
      hue = vec3f(0.57, 0.555, 0.53); alb = 0.34;
    } else if (r < 2.270) {
      let t1 = smoothstep(2.035, 2.230, r);
      hue = mix(vec3f(0.89, 0.88, 0.84), vec3f(0.96, 0.965, 0.97), t1);
      alb = mix(0.70, 0.84, t1);
    } else {
      hue = vec3f(0.84, 0.91, 1.0); alb = 0.62;
    }
  } else if (b.k.w < 1.5) {
    // Uranus, Neptune, Jupiter are dark low-albedo systems, not scaled Saturns.
    hue = vec3f(0.58, 0.66, 0.74); alb = 0.30;
  } else if (b.k.w < 2.5) {
    hue = vec3f(0.48, 0.56, 0.72); alb = 0.13;
  } else {
    hue = vec3f(0.76, 0.62, 0.48); alb = 0.10;
  }
  // Phase function: a broad forward lobe plus the narrow opposition surge
  // that is the signature of the Saturnian regolith (the rings brighten by
  // ~1.4x within a few degrees of zero phase, which is when the ansae read
  // brightest in the telescope).
  let ph = 0.48 + 0.40 * cosT + 1.55 * pow(clamp01(cosT), 8.0);
  let opp = 1.0 + 0.60 * pow(clamp01(-cosT), 2.0) + 1.40 * pow(clamp01(-cosT), 22.0);
  // Total slab reflectance/transmittance from the runtime doubling/adding LUT.
  // The LUT already contains all scattering orders; the phase and opposition
  // terms only restore the angular dependence that the two-stream model does
  // not carry. This replaces the old single-scattering + Hapke patchwork.
  let wSingle = clamp(alb, 0.02, 0.98);
  let km = ringDoubling(tau, wSingle);
  let geom = clamp(2.0 * mu0 / (mu0 + muV), 0.0, 2.0);
  let refl = km.x * geom * (0.52 + 0.62 * ph) * opp * 1.4;
  // Albedo structure: radial ringlets at several scales, faded before they can
  // alias. The optically thick B ring shows its internal structure here rather
  // than in the optical depth.
  let detail = clamp(1.0 - fp * 1400.0, 0.0, 1.0);
  let detail2 = clamp(1.0 - fp * 5200.0, 0.0, 1.0);
  var lane = 0.80 + 0.36 * (fbm(vec3f(r * 1300.0 + b.s.w, r * 340.0, 4.1), 3) - 0.5) * detail
    + 0.18 * (fbm(vec3f(r * 5200.0, 3.7, b.s.w), 2) - 0.5) * detail2;
  if (b.k.w < 0.5) {
    // Saturn's B ring is optically thick, so its internal structure shows up as
    // albedo ("straw") rather than as optical depth. The ~2600 km octave paints
    // the classical banded look at every zoom; each finer octave is antialiased
    // by its own footprint weight.
    let coarse = ringNoise(r, 22.0, fp, b.s.w);
    lane = 0.92 + 0.50 * coarse
      + 0.44 * ringNoise(r, 66.0, fp, b.s.w + 3.0)
      + 0.34 * ringNoise(r, 200.0, fp, b.s.w + 7.0)
      + 0.26 * ringNoise(r, 620.0, fp, b.s.w + 11.0)
      + 0.20 * ringNoise(r, 1900.0, fp, b.s.w + 17.0);
    // radial colour drift: the C ring is browner, the outer A ring bluer
    hue *= 1.0 + coarse * vec3f(-0.12, -0.03, 0.14);
    // Transient radial spokes, strongest near a ring-plane crossing. The
    // three-octave warp is skipped entirely when the Sun is well above the
    // ring plane, where its geometric weight is zero anyway.
    if (abs(sd.z) < 0.24) {
      let orbitAng = ang - (TAU / (0.166 * pow(r, 1.5))) * U.misc.x * 0.18;
      let spokeN = fbm(vec3f(cos(orbitAng) * r * 26.0, sin(orbitAng) * r * 26.0, r * 26.0), 3);
      let spokes = smoothstep(0.62, 0.88, spokeN) * smoothstep(1.56, 1.64, r) * (1.0 - smoothstep(1.84, 1.90, r));
      lane += 0.22 * spokes * max(1.0 - abs(sd.z) * 4.5, 0.0) * lod(fp, 40.0);
    }
  }
  let slabOpacity = 1.0 - exp(-tau / muV);
  // The slab model has no vertical thickness, so a sheet seen nearly edge-on
  // (muV -> 0) degenerates into an opaque wall: Neptune's tau~1e-2 dust would
  // paint a hard dark band across the disc while adding almost no light.
  // Those systems are geometrically and optically thin, so their coverage is
  // the normal optical depth; Saturn's thick rings keep the full slab value.
  let opacity = select(slabOpacity, min(slabOpacity, tau), b.k.w >= 0.5);
  // Backlit rings transmit light: looking at the unlit face, the tenuous C ring
  // and Cassini division glow while the thick B ring stays dark.
  var trans = 0.0;
  if (rdo.z * sd.z > 0.0) {
    // Backlit: the thin C ring and the Cassini division transmit and glow, the
    // thick B ring stays dark. The forward lobe is sharp, so the ring lights up
    // as the phase angle approaches 180 degrees.
    trans = km.y * geom * (0.20 + 1.10 * pow(clamp01(cosT), 5.0)) * 0.35;
  }
  // icy particles are translucent: the shadowed part still blocks starlight.
  // The radiance is the slab's own emergent intensity, so it is NOT
  // premultiplied: the blend lets it replace the background in proportion to
  // the coverage (alpha), which is exactly the transfer equation. Scaling the
  // radiance by alpha again would double-count the absorption and darken the
  // tenuous rings.
  // Saturnshine: the planet is a large, close source even when the rings are
  // seen on their unlit face. It scales with the local optical depth, so the
  // tenuous C ring and Cassini division gain little while the B ring lifts.
  let shine = alb * ringPlanetShine(b, p, sd) * clamp(tau, 0.0, 1.0);
  let selfShadow = select(1.0, ringSelfShadow(b, p, sd), (i32(U.origin.w + 0.5) & 4) == 0);
  o.col = vec4f(hue * b.s.x * ((refl * lane + trans) * shadow * selfShadow + shine) * edge, opacity * edge);
  o.d = depthOf(t, rd);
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
struct RP { v: vec4f }; // body slot, first particle, count, period at 1 R
@group(0) @binding(0) var<uniform> U: Uni;
@group(0) @binding(1) var<storage, read> B: array<Body>;
@group(0) @binding(2) var<storage, read> P: array<vec4f>;
@group(0) @binding(3) var<uniform> RPU: RP;
@group(0) @binding(4) var tRingLut: texture_2d<f32>;
@group(0) @binding(5) var sRingLut: sampler;
@group(0) @binding(6) var<storage, read> VIS: array<u32>;
@group(0) @binding(7) var<storage, read> UPD: array<vec4f>;
// Normal optical depth from the same runtime LUT as the analytic ring surface.
fn particleTau(b: Body, r: f32) -> f32 {
  let norm = clamp((r - b.g.y) / max(b.g.z - b.g.y, 1e-4), 0.0, 1.0);
  return textureSampleLevel(tRingLut, sRingLut, vec2f(norm, 0.5), 0.0).r * 4.5;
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
  let nn = TAU / (max(RPU.v.w, 0.01) * pow(r, 1.5));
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
  if (style < 0.5) {
    // Same regional palette as the analytic ring surface, so the boulders do
    // not read as uniform confetti sprinkled over a coloured sheet.
    if (r < 1.240) { hue = vec3f(0.46, 0.41, 0.36); }
    else if (r < 1.310) { hue = vec3f(0.42, 0.37, 0.33); }
    else if (r < 1.527) { hue = mix(vec3f(0.50, 0.45, 0.39), vec3f(0.74, 0.68, 0.57), smoothstep(1.310, 1.500, r)); }
    else if (r < 1.640) { hue = mix(vec3f(0.88, 0.82, 0.68), vec3f(0.96, 0.91, 0.79), smoothstep(1.527, 1.640, r)); }
    else if (r < 1.951) { hue = mix(vec3f(0.97, 0.92, 0.80), vec3f(1.00, 0.98, 0.92), smoothstep(1.660, 1.930, r)); }
    else if (r < 2.027) { hue = vec3f(0.57, 0.555, 0.53); }
    else if (r < 2.270) { hue = mix(vec3f(0.89, 0.88, 0.84), vec3f(0.96, 0.965, 0.97), smoothstep(2.035, 2.230, r)); }
    else { hue = vec3f(0.84, 0.91, 1.0); }
  }
  else if (style < 1.5) { hue = vec3f(0.62, 0.72, 0.83); }
  else if (style < 2.5) { hue = vec3f(0.52, 0.62, 0.78); }
  else { hue = vec3f(0.70, 0.58, 0.44); }
  hue = mix(hue, vec3f(1.0, 0.95, 0.86), q1.y * 0.35);
  let L = normalize(U.sun.xyz - wp);
  let toCam = normalize(U.cam.xyz - wp);
  // Backlit ring boulders must go dark; the old 0.55 floor kept every particle
  // half-lit on the unlit face of the rings.
  let phase = 0.045 + 0.955 * pow(clamp(dot(L, toCam), 0.0, 1.0), 1.4);
  let bigFrac = smoothstep(0.8, 6.0, q.w / KM_W);
  let energy = mix(0.006, 0.62, bigFrac) * clamp(px / 1.5, 0.0, 1.0) * cover * cover;
  o.light = vec3f(dot(L, U.rgt.xyz), dot(L, U.upv.xyz), -dot(L, U.fwd.xyz));
  let pe = w2b(b, wp) / b.e.xyz;
  let sd = normalize(w2b(b, L));
  var shadow = 1.0;
  if (dot(pe, sd) < 0.0) {
    let perp = sqrt(max(dot(pe, pe) - pow(dot(pe, sd), 2.0), 0.0));
    shadow = smoothstep(0.985, 1.02, perp);
  }
  // Ring self-shadowing: a boulder sits inside the slab, so roughly half the
  // local optical depth lies between it and the Sun. The tenuous C ring and the
  // gaps leave particles fully lit; the B ring buries them in its own material.
  let tauLocal = select(0.0, particleTau(b, r), b.k.w < 0.5);
  let selfShadow = exp(-0.5 * tauLocal / max(abs(sd.z), 0.05));
  let bright = b.s.x * q1.x * (0.24 + 0.90 * phase) * energy * shadow * selfShadow * 0.70;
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
// GPU culling for ring boulders. The compacted visible indices feed an indirect
// draw; the main ring-particle shader uses VIS[ii] instead of the raw slot.
// ---------------------------------------------------------------------------
const W_RINGPART_CULL = W_LIB + /*wgsl*/`
struct Body { c: vec4f, e: vec4f, m0: vec4f, m1: vec4f, m2: vec4f, g: vec4f, k: vec4f, s: vec4f };
struct RP { v: vec4f };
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
  let nn = TAU / (max(RPU.v.w, 0.01) * pow(r, 1.5));
  let M = q.y + nn * U.misc.x;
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
    let rBody = max(b.e.x, max(b.e.y, b.e.z)) * 1.01;
    if (along > bodyLen && perp < rBody) { return; }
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
