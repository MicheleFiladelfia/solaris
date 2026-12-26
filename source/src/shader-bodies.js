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
const wgslU32Table = (name, vals) => 'const ' + name + ' = array<u32, ' + vals.length + '>('
  + vals.map((v) => (v >>> 0) + 'u').join(', ') + ');\n';
const W_DATED_TABLES = wgslTable('GWS_TABLE', 'vec3f', SATURN_STORMS.map((e) => e.slice(1)))
  + wgslTable('NDS_TABLE', 'vec4f', NEPTUNE_SPOTS.flatMap((e) => [e.slice(1, 5), e.slice(5, 9)]))
  + wgslTable('SEB_TABLE', 'vec4f', SEB_FADES)
  + wgslTable('SL9_TABLE', 'vec3f', SL9_IMPACTS.map((e) => e.slice(1)))
  + wgslTable('JUP_JETS', 'vec2f', JUPITER_JETS.map(([, lat, speed]) => [+(lat * DEG).toFixed(5), speed]))
  + 'const JUP_JET_N = ' + JUPITER_JETS.length + ';\n'
  + 'const JET_NEBS = ' + (JUPITER_JETS.find(([name]) => name === 'NEBS')[1] * DEG).toFixed(5) + ';\n'
  + wgslTable('JUP_TINT', 'vec4f', JUPITER_TINT.map(([lat, ...rgb]) => [+(lat * DEG).toFixed(5), ...rgb]))
  + 'const JUP_TINT_N = ' + JUPITER_TINT.length + ';\n';

// Precomputed geographic tables and spatial lookup grids (compiled into WGSL).
const CITY_HUBS_DATA = [
  [51.5, -0.1, 1.9, 1.1], [48.86, 2.35, 1.8, 1.1], [51.4, 7.0, 1.8, 1.0], [52.1, 4.6, 1.4, 0.9],
  [50.85, 4.35, 1.1, 0.8], [52.5, 13.4, 1.4, 0.9], [53.55, 10.0, 1.1, 0.8], [48.14, 11.58, 1.1, 0.8],
  [50.1, 8.7, 1.1, 0.8], [45.46, 9.19, 1.6, 1.0], [41.9, 12.5, 1.2, 0.85], [40.85, 14.27, 1.0, 0.8],
  [40.42, -3.7, 1.4, 0.95], [41.39, 2.17, 1.2, 0.85], [38.72, -9.14, 1.0, 0.75], [48.2, 16.37, 1.1, 0.8],
  [47.5, 19.04, 1.0, 0.75], [52.23, 21.0, 1.1, 0.75], [50.08, 14.43, 0.9, 0.7], [37.98, 23.73, 1.1, 0.8],
  [41.0, 28.97, 1.7, 1.0], [39.93, 32.86, 1.1, 0.75], [55.75, 37.62, 2.0, 1.05], [59.93, 30.3, 1.3, 0.8],
  [50.45, 30.52, 1.1, 0.7], [59.33, 18.07, 0.9, 0.65], [53.48, -2.24, 1.3, 0.85], [30.04, 31.24, 2.0, 1.1],
  [35.7, 51.4, 1.8, 1.0], [24.7, 46.7, 1.6, 0.95], [25.2, 55.3, 1.5, 1.0], [33.3, 44.4, 1.3, 0.8],
  [32.08, 34.78, 1.2, 0.9], [6.5, 3.4, 1.6, 0.8], [-4.3, 15.3, 1.3, 0.45], [-26.2, 28.05, 1.6, 0.9],
  [-1.29, 36.82, 1.0, 0.5], [33.57, -7.59, 1.1, 0.75], [36.75, 3.06, 1.0, 0.7], [9.03, 38.74, 0.9, 0.45],
  [15.5, 32.56, 1.0, 0.5], [24.86, 67.0, 1.5, 0.85], [31.55, 74.34, 1.4, 0.85], [28.6, 77.2, 2.1, 1.1],
  [19.08, 72.88, 1.6, 1.0], [22.57, 88.36, 1.6, 0.95], [23.81, 90.41, 1.5, 0.85], [12.97, 77.59, 1.4, 0.9],
  [13.08, 80.27, 1.2, 0.85], [17.39, 78.49, 1.3, 0.85], [23.02, 72.57, 1.2, 0.8], [18.52, 73.86, 1.1, 0.8],
  [26.85, 80.95, 1.1, 0.7], [39.9, 116.4, 2.1, 1.15], [39.13, 117.2, 1.5, 1.0], [31.23, 121.47, 2.2, 1.2],
  [22.8, 113.6, 2.2, 1.2], [22.32, 114.17, 1.0, 1.0], [29.56, 106.55, 1.5, 0.9], [30.66, 104.06, 1.5, 0.95],
  [30.59, 114.3, 1.4, 0.95], [34.34, 108.94, 1.3, 0.85], [41.8, 123.43, 1.3, 0.85], [32.06, 118.8, 1.3, 0.95],
  [34.75, 113.62, 1.3, 0.85], [25.03, 121.56, 1.3, 1.0], [37.57, 126.98, 1.8, 1.15], [35.18, 129.08, 1.1, 0.9],
  [35.68, 139.69, 2.2, 1.25], [34.69, 135.5, 1.7, 1.1], [35.18, 136.9, 1.3, 1.0], [33.59, 130.4, 1.0, 0.85],
  [43.06, 141.35, 0.9, 0.75], [-6.2, 106.85, 1.8, 1.0], [-7.25, 112.75, 1.2, 0.85], [13.75, 100.5, 1.7, 1.0],
  [10.82, 106.63, 1.4, 0.9], [21.03, 105.85, 1.2, 0.8], [14.6, 120.98, 1.5, 0.9], [3.14, 101.69, 1.3, 0.9],
  [1.35, 103.82, 0.9, 1.0], [-33.87, 151.21, 1.4, 0.95], [-37.81, 144.96, 1.4, 0.9], [-27.47, 153.03, 1.0, 0.75],
  [-31.95, 115.86, 1.0, 0.75], [-36.85, 174.76, 0.8, 0.7], [40.71, -74.0, 2.2, 1.25], [42.36, -71.06, 1.4, 1.0],
  [39.95, -75.17, 1.3, 0.95], [38.9, -77.04, 1.3, 0.95], [41.88, -87.63, 1.8, 1.1], [42.33, -83.05, 1.3, 0.9],
  [43.65, -79.38, 1.4, 0.95], [45.5, -73.57, 1.2, 0.85], [33.75, -84.39, 1.5, 0.95], [25.76, -80.19, 1.4, 1.0],
  [29.76, -95.37, 1.6, 1.0], [32.78, -96.8, 1.6, 1.0], [34.05, -118.24, 2.0, 1.15], [37.77, -122.42, 1.4, 1.0],
  [47.61, -122.33, 1.2, 0.9], [33.45, -112.07, 1.3, 0.9], [39.74, -104.99, 1.1, 0.85], [44.98, -93.27, 1.1, 0.8],
  [38.63, -90.2, 1.1, 0.8], [19.43, -99.13, 1.8, 1.05], [20.67, -103.35, 1.2, 0.85], [25.69, -100.32, 1.2, 0.85],
  [4.71, -74.07, 1.3, 0.8], [-12.05, -77.04, 1.3, 0.8], [-33.45, -70.67, 1.3, 0.85], [-34.6, -58.38, 1.7, 1.0],
  [-23.55, -46.63, 2.0, 1.1], [-22.9, -43.17, 1.6, 1.0], [-19.92, -43.94, 1.2, 0.8], [-15.8, -47.88, 1.0, 0.75],
  [10.48, -66.9, 1.1, 0.75], [23.11, -82.37, 0.9, 0.55],
];
const LIT_REGIONS_DATA = [
  [49, 8, 13, 7], [45, 10, 4, 2], [53, -1.5, 3, 3], [39, -80, 10, 6],
  [41, -88, 7, 4], [31, -95, 6, 4], [28, -81.5, 2, 3], [35.5, -119.5, 3, 4],
  [26, 82, 10, 3.5], [32, 116, 9, 8], [35.5, 137, 4, 2.5], [36.5, 127.5, 1.8, 2],
  [-7.2, 110, 6, 1.2], [27, 31.2, 0.7, 5], [30.8, 31, 1.6, 1], [31, 73.5, 4, 2],
  [23.8, 90, 2, 2], [-22.5, -46, 5, 3], [20, -100, 4, 2], [39.5, 30, 5, 2],
  [7, 5, 4, 2], [24, 121, 1, 1.5], [26, 51, 5, 2], [55.5, 38, 5, 3],
  [50, 22, 8, 4], [23, 113.5, 2, 1.5], [10, 77, 6, 7], [34, -6, 3, 2],
];
const EARTH_DESERTS_DATA = [
  [23.0, 9.0, 31.0, 11.5], [21.0, -8.0, 12.0, 9.0], [22.0, 47.0, 13.0, 11.0], [30.0, 60.0, 11.0, 8.0],
  [27.0, 71.0, 6.0, 5.0], [40.0, 61.0, 13.0, 7.0], [40.0, 84.0, 11.0, 5.5], [43.0, 104.0, 15.0, 6.0],
  [-24.0, 133.0, 17.0, 10.0], [-23.0, 18.0, 8.0, 8.0], [-24.0, -69.5, 3.0, 10.0], [-44.0, -69.0, 4.0, 8.0],
  [34.0, -113.0, 9.0, 8.0], [7.0, 46.0, 7.0, 6.0],
];
const EARTH_FORESTS_DATA = [
  [-5.0, -63.0, 17.0, 11.0], [0.0, 21.0, 13.0, 8.0], [0.0, 113.0, 17.0, 9.0], [15.0, -87.0, 9.0, 6.0],
  [-6.0, 142.0, 11.0, 5.0], [18.0, 101.0, 9.0, 9.0], [36.0, -83.0, 10.0, 9.0], [24.0, 108.0, 11.0, 8.0],
];
const EARTH_HIGHLANDS_DATA = [
  [33.0, 88.0, 15.0, 5.5], [-20.0, -68.0, 3.5, 12.0], [-38.0, -71.0, 2.5, 14.0], [-4.0, -77.0, 3.0, 11.0],
  [41.0, -110.0, 7.0, 11.0], [33.0, 52.0, 9.0, 5.0], [9.0, 39.0, 6.0, 6.0], [37.0, 71.0, 7.0, 4.0],
  [31.0, -4.0, 8.0, 3.0],
  // Alps, Caucasus and Anatolia, Scandes, Altai, eastern Siberia, Drakensberg,
  // Alaska and the Coast Mountains
  [46.3, 10.0, 5.0, 1.8], [40.5, 41.0, 8.0, 3.0], [64.0, 13.0, 4.0, 6.0], [49.0, 92.0, 11.0, 4.0],
  [65.0, 138.0, 16.0, 6.0], [-29.5, 29.0, 2.5, 3.0], [59.0, -138.0, 12.0, 5.0],
];
// Cloud climatology: [lat, lon, half-width E-W, half-height N-S] in degrees.
// First the dry subsiding air over the deserts, then the rain-forest
// convection, then the stratocumulus decks over cold eastern-boundary currents.
const EARTH_ARID_COUNT = 7;
const EARTH_WET_COUNT = 3;
const EARTH_CLIMATE_DATA = [
  [23.0, 8.0, 27.0, 9.0], [26.0, 48.0, 17.0, 9.0], [-25.0, 132.0, 16.0, 8.0], [-23.0, 19.0, 8.0, 8.0],
  [32.0, -112.0, 10.0, 7.0], [41.0, 95.0, 18.0, 6.0], [-24.0, -69.5, 3.5, 8.0],
  [-4.0, -62.0, 14.0, 9.0], [0.0, 22.0, 11.0, 8.0], [-1.0, 118.0, 24.0, 9.0],
  [24.0, -127.0, 13.0, 8.0], [-18.0, -83.0, 12.0, 11.0], [-14.0, 3.0, 12.0, 10.0],
  [27.0, -23.0, 9.0, 8.0], [-29.0, 104.0, 10.0, 8.0],
];
const MARS_DARK_DATA = [
  [9.0, 70.0, 11.0, 17.0], [46.0, -30.0, 24.0, 15.0], [-26.0, -38.0, 28.0, 12.0],
  [-30.0, -152.0, 28.0, 9.0], [-24.0, 146.0, 30.0, 10.0], [-20.0, 104.0, 24.0, 10.0],
  [-8.0, 24.0, 28.0, 6.0], [-4.0, -2.0, 11.0, 7.0], [-9.0, -26.0, 9.0, 12.0],
  [-26.0, -86.0, 11.0, 8.0], [47.0, 110.0, 25.0, 11.0], [-55.0, 20.0, 45.0, 8.0],
  [-52.0, 150.0, 55.0, 9.0], [68.0, -120.0, 90.0, 8.0], [12.0, -51.0, 9.0, 8.0],
];
const MARS_BRIGHT_DATA = [
  [21.0, 22.0, 34.0, 22.0], [24.0, -160.0, 30.0, 18.0], [8.0, -103.0, 30.0, 26.0],
  [24.0, 147.0, 20.0, 13.0], [16.0, 88.0, 12.0, 10.0], [40.0, -85.0, 30.0, 16.0],
];
// Lunar maria: latitude, longitude, half-widths east-west and north-south in
// true degrees, darkness. Neighbours merge into one shoreline in surf().
const MOON_MARIA_DATA = [
  [33.0, -16.0, 18.0, 17.5, 1.00], [28.0, 18.0, 11.5, 11.0, 0.95], [8.5, 30.5, 14.0, 10.0, 1.00], [17.0, 59.0, 9.2, 7.2, 1.00],
  [-7.0, 51.0, 8.0, 12.5, 0.90], [-15.0, 35.0, 5.8, 5.8, 0.85], [-21.0, -16.5, 11.0, 9.5, 0.80], [-24.0, -39.0, 6.6, 6.4, 0.95],
  [-10.0, -23.0, 7.0, 5.5, 0.80], [7.0, -30.0, 9.0, 7.0, 0.70], [13.0, 4.0, 5.0, 4.0, 0.80], [20.0, -57.0, 14.0, 16.0, 0.90],
  [40.0, -58.0, 11.0, 10.0, 0.85], [2.0, -47.0, 13.0, 11.0, 0.85], [-8.0, -42.0, 9.0, 6.5, 0.75], [53.0, -48.0, 11.0, 4.5, 0.70],
  [57.0, -20.0, 13.0, 3.4, 0.70], [58.0, 6.0, 13.0, 3.6, 0.72], [55.0, 30.0, 9.0, 4.0, 0.65], [1.0, 87.0, 6.0, 5.5, 0.70],
  [13.0, 86.0, 7.0, 4.5, 0.60], [-19.0, -93.0, 5.0, 5.0, 0.75], [27.0, 147.0, 4.6, 4.2, 0.80], [-34.0, 164.0, 5.0, 3.6, 0.60],
  [-20.0, 129.0, 3.0, 2.6, 0.90], [2.0, 1.0, 5.0, 3.0, 0.65], [11.0, -9.0, 4.6, 3.8, 0.70], [38.0, 31.0, 7.0, 4.5, 0.45],
  [-45.0, 92.0, 11.0, 9.0, 0.35], [57.0, 81.0, 4.5, 4.0, 0.60],
];

const geoDirJS = (latD, lonD) => {
  const a = latD * DEG, o = lonD * DEG;
  return [cos(a) * cos(o), cos(a) * sin(o), sin(a)];
};
const packRegion = ([latD, lonD, radLonD, radLatD]) => {
  const a = latD * DEG, o = lonD * DEG;
  return [a, o, cos(a) / (radLonD * DEG), 1 / (radLatD * DEG)];
};
function buildRegionMaskGrid(rows, maxDist) {
  const masks = new Array(162);
  for (let iy = 0; iy < 9; iy++) {
    const lat0 = (iy * 20 - 90) * DEG, lat1 = (iy * 20 - 70) * DEG;
    for (let ix = 0; ix < 18; ix++) {
      const cLon = (ix * 20 - 170) * DEG, halfLon = 10 * DEG;
      let mask = 0;
      for (let i = 0; i < rows.length; i++) {
        const [latD, lonD, radLonD, radLatD] = rows[i];
        const latR = latD * DEG, lonR = lonD * DEG;
        const dLat = latR < lat0 ? lat0 - latR : latR > lat1 ? latR - lat1 : 0;
        const dl = abs(atan2(sin(lonR - cLon), cos(lonR - cLon)));
        const dLon = max(0, dl - halfLon);
        const minD = hypot(dLon * cos(latR) / (radLonD * DEG), dLat / (radLatD * DEG));
        if (minD <= maxDist + 0.05) mask |= 1 << i;
      }
      masks[iy * 18 + ix] = mask >>> 0;
    }
  }
  return masks;
}
function buildCityGrid() {
  const cells = new Array(648), idx = [];
  for (let iy = 0; iy < 18; iy++) {
    const lat0 = iy * 10 - 90, lat1 = lat0 + 10;
    const minCos = max(min(cos(lat0 * DEG), cos(lat1 * DEG)), 0.2);
    for (let ix = 0; ix < 36; ix++) {
      const cLon = ix * 10 - 175, off = idx.length;
      for (let i = 0; i < CITY_HUBS_DATA.length; i++) {
        const [hLat, hLon, hRad] = CITY_HUBS_DATA[i];
        const dLat = hLat < lat0 ? lat0 - hLat : hLat > lat1 ? hLat - lat1 : 0;
        const dl = abs((((hLon - cLon) % 360) + 540) % 360 - 180);
        const dx = max(0, dl - 5) * minCos;
        if ((dx * dx + dLat * dLat) / (hRad * hRad) <= 9.25) idx.push(i);
      }
      cells[iy * 36 + ix] = ((off << 8) | (idx.length - off)) >>> 0;
    }
  }
  return { cells, idx };
}
const CITY_GRID = buildCityGrid();

const W_EARTH_TABLES = wgslTable('CITY_HUBS_OPT', 'vec4f', CITY_HUBS_DATA.map(([a, b, r, w]) => [a, b, 1 / (r * r), w]))
  + wgslU32Table('CITY_CELLS', CITY_GRID.cells)
  + wgslU32Table('CITY_IDX', CITY_GRID.idx)
  + wgslTable('LIT_REGIONS_OPT', 'vec4f', LIT_REGIONS_DATA.map(packRegion))
  + wgslU32Table('LIT_GRID', buildRegionMaskGrid(LIT_REGIONS_DATA, 1.25))
  + 'const LIT_DENSITY = array<f32, 28>(0.55, 0.6, 0.6, 0.5, 0.4, 0.35, 0.5, 0.4, 0.5, 0.55, 0.7, 0.6, 0.6, 0.7, 0.8, 0.45, 0.5, 0.4, 0.4, 0.35, 0.3, 0.6, 0.4, 0.25, 0.3, 0.7, 0.35, 0.3);\n'
  + wgslTable('EARTH_DESERTS', 'vec4f', EARTH_DESERTS_DATA.map(packRegion))
  + wgslU32Table('EARTH_DESERT_GRID', buildRegionMaskGrid(EARTH_DESERTS_DATA, 1.30))
  + wgslTable('EARTH_FORESTS', 'vec4f', EARTH_FORESTS_DATA.map(packRegion))
  + wgslU32Table('EARTH_FOREST_GRID', buildRegionMaskGrid(EARTH_FORESTS_DATA, 1.35))
  + wgslTable('EARTH_HIGHLANDS', 'vec4f', EARTH_HIGHLANDS_DATA.map(packRegion))
  + wgslU32Table('EARTH_HIGHLAND_GRID', buildRegionMaskGrid(EARTH_HIGHLANDS_DATA, 1.30))
  + wgslTable('EARTH_CLIMATE', 'vec4f', EARTH_CLIMATE_DATA.map(packRegion))
  + 'const EARTH_ARID_N = ' + EARTH_ARID_COUNT + ';\nconst EARTH_WET_N = ' + (EARTH_ARID_COUNT + EARTH_WET_COUNT) + ';\n'
  + 'const EARTH_MARITIME = vec4f(' + packRegion([50.0, 2.0, 14.0, 9.0]).map(wgslNum).join(', ') + ');\n'
  + 'const EARTH_GREENLAND = vec4f(' + packRegion([73.0, -41.0, 8.0, 13.5]).map(wgslNum).join(', ') + ');\n';

const W_ROCKY_TABLES = wgslTable('MARS_DARK', 'vec4f', MARS_DARK_DATA.map(packRegion))
  + wgslU32Table('MARS_DARK_GRID', buildRegionMaskGrid(MARS_DARK_DATA, 1.88))
  + wgslTable('MARS_BRIGHT', 'vec4f', MARS_BRIGHT_DATA.map(packRegion))
  + wgslU32Table('MARS_BRIGHT_GRID', buildRegionMaskGrid(MARS_BRIGHT_DATA, 1.35))
  + 'const MARS_HELLAS = vec4f(' + packRegion([-42.0, 70.0, 24.0, 17.0]).map(wgslNum).join(', ') + ');\n'
  + 'const MARS_ARGYRE = vec4f(' + packRegion([-50.0, -43.0, 12.0, 9.0]).map(wgslNum).join(', ') + ');\n'
  + 'const MARS_VM_CENTER = vec3f(' + geoDirJS(-9.0, -68.0).map(wgslNum).join(', ') + ');\n'
  + wgslTable('MARS_VM_PTS', 'vec3f', [[-7, -101], [-6, -90], [-8, -79], [-13.5, -69], [-13, -58], [-12, -45], [-4, -36]].map(([a, b]) => geoDirJS(a, b)))
  + wgslTable('MARS_VOLC', 'vec4f', [[18.65, -133.8, 5.0], [11.9, -104.5, 3.3], [1.5, -113.0, 2.9], [-8.4, -121.0, 3.2], [24.8, 146.9, 2.6]].map(([a, b, r]) => [...geoDirJS(a, b), 1 / (r * DEG)]))
  + wgslTable('MOON_MARIA', 'vec4f', MOON_MARIA_DATA.map(packRegion))
  + 'const MOON_MARIA_W = array<f32, ' + MOON_MARIA_DATA.length + '>(' + MOON_MARIA_DATA.map((m) => wgslNum(m[4])).join(', ') + ');\n'
  + wgslU32Table('MOON_MARIA_GRID', buildRegionMaskGrid(MOON_MARIA_DATA, 1.75))
  + wgslTable('MOON_YOUNG', 'vec4f', [[-43.3, -11.4, 1.42, 0.95], [9.6, -20.1, 1.55, 0.36], [8.1, -38.0, 0.55, 0.22], [23.7, -47.4, 0.70, 0.16], [16.1, 46.8, 0.50, 0.20], [-8.9, 61.1, 2.1, 0.20], [35.9, 102.8, 0.40, 0.45]].map(([a, b, r, re]) => [...geoDirJS(a, b), r * DEG]))
  + 'const MOON_YOUNG_RK = array<vec2f, 7>(vec2f(0.95, 0.15), vec2f(0.36, 0.15), vec2f(0.22, 0.15), vec2f(0.16, 0.26), vec2f(0.20, 0.15), vec2f(0.20, 0.15), vec2f(0.45, 0.15));\n'
  + wgslTable('IO_VENTS_OPT', 'vec4f', [[13.0, 51.0, 4.0], [-19.0, 105.0, 2.6], [-2.0, -153.0, 1.6], [63.0, -122.0, 2.2], [-45.0, -56.0, 1.6], [24.0, -114.0, 1.5], [-27.0, 150.0, 1.4], [-12.0, 117.0, 1.6], [-20.0, -160.0, 1.6], [18.0, -173.0, 1.3], [-19.0, -141.0, 2.0], [-17.0, -37.0, 1.2], [-8.0, 35.0, 1.4], [39.0, -133.0, 1.4], [45.0, 24.0, 1.6], [-4.0, -39.0, 1.6], [16.0, -90.0, 2.0], [54.0, 58.0, 1.8], [30.0, 152.0, 1.2], [17.0, 142.0, 1.1], [-40.0, 88.0, 1.3], [25.0, -177.0, 1.1], [-3.0, -80.0, 1.8], [-6.0, -98.0, 1.0]].map(([a, b, r]) => [...geoDirJS(a, b), 1 / (r * DEG)]))
  + 'const IO_VENTS_W = array<f32, 24>(1.0, 0.7, 0.35, 0.45, 0.3, 0.4, 0.3, 0.35, 0.25, 0.25, 0.3, 0.3, 0.15, 0.3, 0.4, 0.35, 0.25, 0.2, 0.2, 0.15, 0.15, 0.2, 0.15, 0.15);\n'
  + wgslTable('IO_RINGS_OPT', 'vec4f', [[-19.0, 105.0, 22.0], [-2.0, -153.0, 9.0], [63.0, -122.0, 19.0], [-45.0, -56.0, 8.0], [24.0, -114.0, 6.0], [18.0, -173.0, 5.0], [39.0, -133.0, 7.0]].map(([a, b, r]) => [...geoDirJS(a, b), 1 / (r * DEG)]))
  + 'const IO_RINGS_RED = array<f32, 7>(1.0, 2.0, 1.0, 2.0, 2.0, 2.0, 2.0);\n'
  + wgslTable('CERES_BASINS', 'vec4f', [[19.82, 239.33, 5.6, 0.55], [-10.8, 124.0, 17.3, 0.25], [-46.0, 249.0, 10.4, 0.35], [-42.6, 293.5, 15.9, 0.30], [5.8, 10.8, 2.1, 0.5]]);

const W_BODY_COMMON = W_LIB + W_RINGS + W_BIND + /*wgsl*/`
struct VS { @builtin(position) p: vec4f, @location(0) @interpolate(flat) id: u32 };
struct FO { @location(0) col: vec4f, @builtin(frag_depth) d: f32 };

@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VS {
  var o: VS;
  let corner = vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - 1.0;
  o.p = projectQuad(B[ii].c.xyz, B[ii].c.w, 1.45, 0.002, corner);
  o.id = ii;
  return o;
}

// Baked noise fields at the ground point (layers are listed in fieldTexel()).
var<private> F0: vec4f;
var<private> F1: vec4f;
var<private> F2: vec4f;
var<private> F3: vec4f;
fn fieldAt(d: vec3f, layer: i32) -> vec4f { return textureSampleLevel(tField, sBake, d, layer, 0.0); }
fn fieldReady(id: u32, fp: f32) -> bool {
  return U.sunx.w > 0.5 && u32(U.sunx.w + 0.5) == id + 1u && fp < FIELD_MAX_FP;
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
fn geoRegionFast(lat: f32, lon: f32, r: vec4f) -> f32 {
  let d = vec2f(dlon(lon, r.y) * r.z, (lat - r.x) * r.w);
  return length(d);
}
fn regionCellIdx(lat: f32, lon: f32) -> i32 {
  let ix = clamp(i32(floor((lon + PI) * (18.0 / TAU))), 0, 17);
  let iy = clamp(i32(floor((lat + PI * 0.5) * (9.0 / PI))), 0, 8);
  return iy * 18 + ix;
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
  // the wall eases into the crest: cut at R, its slope left a bare line around the basin
  let bowl = 2.0 * d / (R * R) * depth * R * 0.6 * smoothstep(R, R * 0.80, d);
  let rim = -2.0 * (d - R) / (w * w) * exp(-sqr((d - R) / w)) * depth * R * 0.06;
  let pw = R * 0.12;
  let cpk = -2.0 * d / (pw * pw) * exp(-sqr(d / pw)) * peak * R * 0.05;
  return vec4f(dir * (bowl + rim + cpk), smoothstep(R, R * 0.8, d));
}
// Direction of a point (-1..1) on a cubemap face, for the bakes.
fn cubeFaceDir(uv: vec2f, face: u32) -> vec3f {
  if (face == 0u) { return normalize(vec3f(1.0, -uv.y, -uv.x)); }
  if (face == 1u) { return normalize(vec3f(-1.0, -uv.y, uv.x)); }
  if (face == 2u) { return normalize(vec3f(uv.x, 1.0, uv.y)); }
  if (face == 3u) { return normalize(vec3f(uv.x, -1.0, -uv.y)); }
  if (face == 4u) { return normalize(vec3f(uv.x, -uv.y, 1.0)); }
  return normalize(vec3f(-uv.x, -uv.y, -1.0));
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
  let halo = exp(-sqr(d / (radius * 2.6))) * 0.75;
  // the bright rim is a thin line: unresolved, it must not widen into a ring
  let wallW = max(radius * 0.22, fp);
  let wall = exp(-sqr((d - radius) / wallW)) * 0.45 * min(radius * 0.22 / wallW, 1.0);
  let floorD = smoothstep(radius * 0.9, radius * 0.5, d) * 0.25 * smoothstep(radius * 0.8, radius * 0.3, fp);
  return body + halo + wall - floorD;
}
`;

const W_BODY_EARTH = W_BODY_COMMON + W_METEOR_TABLE + W_EARTH_TABLES + /*wgsl*/`
// Geography is looked up at a warped position, for ragged region edges.
// Coast distance (R of the land texture) with a cubic B-spline over 4x4 texels,
// from four bilinear taps (Sigg and Hadwiger, GPU Gems 2, ch. 20). The bilinear
// zero line of a distance field made from a raster runs along the texel
// staircase, which a close view magnifies into rows of saw teeth.
fn landCoastCubic(uv: vec2f, lod: f32) -> f32 {
  let lvl = i32(lod);
  let size = vec2f(textureDimensions(tLand, lvl));
  let st = uv * size - 0.5;
  let i = floor(st);
  let f = st - i;
  let f2 = f * f;
  let f3 = f2 * f;
  let w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0;
  let w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  let w2 = (1.0 + 3.0 * f + 3.0 * f2 - 3.0 * f3) / 6.0;
  let w3 = f3 / 6.0;
  let g0 = w0 + w1;
  let g1 = w2 + w3;
  let p0 = (i - 0.5 + w1 / g0) / size;
  let p1 = (i + 1.5 + w3 / g1) / size;
  let l = f32(lvl);
  let a = textureSampleLevel(tLand, sLand, p0, l).r;
  let b = textureSampleLevel(tLand, sLand, vec2f(p1.x, p0.y), l).r;
  let c = textureSampleLevel(tLand, sLand, vec2f(p0.x, p1.y), l).r;
  let d = textureSampleLevel(tLand, sLand, p1, l).r;
  return g0.y * (g0.x * a + g1.x * b) + g1.y * (g0.x * c + g1.x * d);
}
// Smith's Lambda for Beckmann slopes of mean square s2, rational fit of
// Walter et al. (2007): the share of facets hidden from a direction of cosine mu.
fn smithBeckmann(mu: f32, s2: f32) -> f32 {
  let a = mu / sqrt(max(s2 * (1.0 - mu * mu), 1e-8));
  return select(0.0, (1.0 - 1.259 * a + 0.396 * a * a) / (3.535 * a + 2.181 * a * a), a < 1.6);
}
fn earthRegionPoint(p: vec3f, fp: f32) -> vec2f {
  let gp = normalize(p + (vec3f(fbmL(p * 7.0 + 21.0, 3, fp * 7.0), fbmL(p * 7.0 + 47.0, 3, fp * 7.0), fbmL(p * 7.0 + 73.0, 3, fp * 7.0)) - 0.5) * 0.16);
  return vec2f(asin(clamp(gp.z, -1.0, 1.0)), atan2(gp.y, gp.x));
}
// Desert, Australian outback, rainforest, highlands.
fn earthRegions(g: vec2f) -> vec4f {
  let cell = regionCellIdx(g.x, g.y);
  var r = vec4f(0.0);
  var mDes = EARTH_DESERT_GRID[cell];
  while (mDes != 0u) {
    let i = countTrailingZeros(mDes);
    mDes &= mDes - 1u;
    let d = geoRegionFast(g.x, g.y, EARTH_DESERTS[i]);
    r.x = max(r.x, smoothstep(1.30, 0.62, d));
    if (i == 8u) { r.y = smoothstep(1.3, 0.6, d); }
  }
  var mFor = EARTH_FOREST_GRID[cell];
  while (mFor != 0u) {
    let i = countTrailingZeros(mFor);
    mFor &= mFor - 1u;
    r.z = max(r.z, smoothstep(1.35, 0.55, geoRegionFast(g.x, g.y, EARTH_FORESTS[i])));
  }
  var mHigh = EARTH_HIGHLAND_GRID[cell];
  while (mHigh != 0u) {
    let i = countTrailingZeros(mHigh);
    mHigh &= mHigh - 1u;
    r.w = max(r.w, smoothstep(1.30, 0.55, geoRegionFast(g.x, g.y, EARTH_HIGHLANDS[i])));
  }
  return r;
}
// Maritime Europe, Greenland.
fn earthColdRegions(g: vec2f) -> vec2f {
  return vec2f(smoothstep(1.3, 0.6, geoRegionFast(g.x, g.y, EARTH_MARITIME)),
    smoothstep(1.15, 0.85, geoRegionFast(g.x, g.y, EARTH_GREENLAND)));
}
// Baked layers: 0-2 at the ground point, 3 at the drifting cloud point, 4 at
// the cloud point wound around the lows.
fn fieldTexel(kind: u32, layer: u32, p: vec3f, seed: f32) -> vec4f {
  if (layer == 0u) {
    return vec4f(vec2f(fbm(p * 24.0, 3), fbm(p * 24.0 + 31.0, 3)) - 0.5, lowOctaves(p * 6.5 + 4.0, 4), lowOctaves(p * 28.0 + 9.0, 2));
  }
  if (layer == 1u) { return earthRegions(earthRegionPoint(p, 0.0)); }
  if (layer == 2u) { return vec4f(earthColdRegions(earthRegionPoint(p, 0.0)), lowOctaves(p * 85.0 + 3.7, 1), 0.0); }
  if (layer == 3u) {
    return vec4f(lowOctaves(p * 3.6 + 1.7, 2), lowOctaves(p * 3.6 + 8.3, 2), lowOctaves(p * 3.6 + 14.1, 2), 0.0);
  }
  return vec4f(lowOctaves(p * vec3f(3.4, 3.4, 5.4) + vec3f(0.0, 0.0, 2.0), 4), lowOctaves(p * vec3f(12.0, 12.0, 19.0) + 5.0, 3),
    lowOctaves(p * vec3f(40.0, 40.0, 54.0) + 1.3, 1), lowRidges(p * vec3f(6.0, 6.0, 17.0) + 3.2, 3));
}
struct Weather { p: vec3f, front: f32, dry: f32 };
// Mid-latitude cyclones, seven per hemisphere, each living about a week while it
// drifts east and poleward. Around every low the cloud field is wound into a
// logarithmic spiral (inward and counter-clockwise in the north), a comma-shaped
// front trails from the centre towards the equator, sharp on its cold side, and
// a tongue of dry air follows it. q is in the drifting cloud frame.
fn earthWeather(q: vec3f) -> Weather {
  var w: Weather;
  w.p = q; w.front = 0.0; w.dry = 0.0;
  let lat = asin(clamp(q.z, -1.0, 1.0));
  let alat = abs(lat);
  let polar = smoothstep(1.46, 1.26, alat);
  if (alat < 0.16 || polar <= 0.0) { return w; }
  let lon = atan2(q.y, q.x);
  let hemi = select(-1.0, 1.0, lat >= 0.0);
  let slotW = TAU / 7.0;
  let slot0 = round(lon / slotW);
  var disp = vec2f(0.0);
  for (var i = -1; i <= 1; i++) {
    let raw = slot0 + f32(i);
    let slot = raw - 7.0 * floor(raw / 7.0);
    let clock = U.misc.x / 7.0 + hash13(vec3f(slot, hemi * 3.0 + 5.0, 7.0));
    let ph = fract(clock);
    let h = hash33(vec3f(slot + 1.0, hemi * 5.0 + 9.0, floor(clock) % 4096.0));
    let amp = smoothstep(0.0, 0.22, ph) * smoothstep(1.0, 0.76, ph) * (0.55 + 0.45 * h.z);
    let R = 0.24 + 0.13 * h.y;
    let clat = 0.72 + 0.24 * h.x + 0.10 * ph;
    let clon = raw * slotW + (h.y - 0.5) * 0.36 + (ph - 0.5) * 0.45;
    let dv = vec2f((lon - clon) * cos(0.5 * (alat + clat)), alat - clat);
    let r = length(dv) / R;
    if (r > 1.6) { continue; }
    let lr = log(max(r, 0.07));
    // wind the noise coordinates around the low
    let fall = smoothstep(1.6, 0.45, r) * amp;
    let a = 1.25 * lr * fall;
    let ca = cos(a); let sa = sin(a);
    disp += vec2f(ca * dv.x - sa * dv.y, sa * dv.x + ca * dv.y) - dv;
    // the front: angle from the spiral arm, as a distance in units of R
    let psi0 = atan2(dv.y, dv.x) + 1.25 * lr + 2.0;
    let psi = psi0 - TAU * round(psi0 / TAU);
    let off = psi * r * 0.62 + 0.05 * sin(r * 9.0 + h.x * 20.0);
    let arm = exp(-sqr(off / select(0.075, 0.20, off > 0.0))) * smoothstep(1.55, 0.95, r);
    let head = exp(-sqr(r / 0.24)) * 0.9;
    w.front += max(arm, head) * amp;
    w.dry += exp(-sqr((off + 0.25) / 0.14)) * smoothstep(1.5, 0.8, r) * smoothstep(0.10, 0.28, r) * amp;
  }
  w.front = min(w.front, 1.2) * polar;
  disp *= polar * vec2f(1.0, hemi);
  let c = max(cos(lat), 0.02);
  let east = vec3f(-q.y, q.x, 0.0) / c;
  let north = cross(q, east);
  w.p = normalize(q + east * disp.x + north * disp.y);
  return w;
}
// Sunward slope of the cloud tops, for their self-shading in fs().
var<private> cloudSlope: f32 = 0.0;
// Fraction of the sunlight that the clouds take from the ground, for the glint.
var<private> groundShadow: f32 = 0.0;
struct Clouds { cloud: f32, wisp: f32, cn3: f32, cn4: f32, cn5: f32, shadow: f32 };
fn earthClouds(p: vec3f, vObj: vec3f, sunObj: vec3f, lat: f32, lon: f32, land: f32, winterN: f32, fp: f32, oct: i32) -> Clouds {
  var sky: Clouds;
  let alat = abs(lat);
  // Clouds: a parallax deck drifting east. Four scales of noise, wound around the
  // lows by earthWeather(), are compared with a threshold that follows the real
  // climatology: rising air at the ITCZ and in the storm tracks, subsidence in
  // the subtropics and over the deserts.
  let pPar = normalize(p + (vObj - p * dot(vObj, p)) * 0.0045);
  let ca = U.misc.x * 0.052 + U.cam.w * 0.0012;
  let cp = vec3f(cos(ca) * pPar.x + sin(ca) * pPar.y, cos(ca) * pPar.y - sin(ca) * pPar.x, pPar.z);
  // Clouds are soft and high-contrast: let them keep one octave more than the
  // ground before the footprint filter removes it.
  let fpc = fp * 0.55;
  let sys = earthWeather(cp);
  var swirl: vec3f;
  if (fieldOn) { swirl = fieldLayer(fieldAt(sys.p, 3).xyz, 2, fpc * 3.6); }
  else { swirl = vec3f(fbmL(sys.p * 3.6 + 1.7, 2, fpc * 3.6), fbmL(sys.p * 3.6 + 8.3, 2, fpc * 3.6), fbmL(sys.p * 3.6 + 14.1, 2, fpc * 3.6)) - 0.5; }
  let cpw = normalize(sys.p + swirl * 0.26);
  var cBase = vec4f(0.0);
  if (fieldOn) { cBase = fieldAt(cpw, 4); }
  let cn = fbmLF(cBase.x, 4, cpw * vec3f(3.4, 3.4, 5.4) + vec3f(0.0, 0.0, 2.0), min(oct, 4), fpc * 4.4);
  let cn2 = fbmLF(cBase.y, 3, cpw * vec3f(12.0, 12.0, 19.0) + 5.0, 3, fpc * 16.0);
  let cn3 = fbmLF(cBase.z, 1, cpw * vec3f(40.0, 40.0, 54.0) + 1.3, 3, fpc * 48.0);
  var wisp: f32;
  if (fieldOn) { wisp = 0.62 + fieldLayer(cBase.www, 3, fpc * 14.0).x; }
  else { wisp = ridged(cpw * vec3f(6.0, 6.0, 17.0) + 3.2, 3, fpc * 14.0); }
  var arid = 0.0;
  var wet = 0.0;
  var deck = 0.0;
  let cLat = lat + swirl.x * 0.22;
  let cLon = lon + swirl.y * 0.30;
  for (var i = 0; i < 15; i++) {
    let d = geoRegionFast(cLat, cLon, EARTH_CLIMATE[i]);
    if (d > 2.2) { continue; }
    let k = exp(-d * d * 0.9);
    if (i < EARTH_ARID_N) { arid = max(arid, k); } else if (i < EARTH_WET_N) { wet = max(wet, k); } else { deck = max(deck, k); }
  }
  let itcz = exp(-sqr((lat - 0.09 + 0.08 * winterN + swirl.z * 0.25) / 0.10));
  let storm = exp(-sqr((alat - 0.98) / 0.25));
  let dryBelt = exp(-sqr((alat - 0.40) / 0.17));
  let conv = exp(-sqr(lat / 0.42));
  let climate = itcz * 0.060 + storm * 0.045 + wet * 0.035 - dryBelt * 0.055 - arid * 0.110
    + min(sys.front, 1.2) * 0.170 - sys.dry * 0.120;
  // broad sheets outside the tropics, clusters of small convective cells inside
  let broad = 0.5 + (cn - 0.5) * mix(0.62, 0.42, conv) + climate;
  let wMid = mix(0.42, 0.56, conv);
  let wFine = mix(0.30, 0.46, conv);
  let field = broad + (cn2 - 0.5) * wMid + (cn3 - 0.5) * wFine;
  // Finer octaves only where they can move an edge or texture a cloud top.
  var cn4 = 0.5;
  var cn5 = 0.5;
  var detail = 0.0;
  if (field > 0.38 || deck > 0.05) {
    cn4 = fbmL(cpw * 110.0 + 2.0, 2, fpc * 110.0);
    cn5 = fbmL(cpw * 300.0 + 7.0, 2, fpc * 300.0);
    detail = (cn4 - 0.5) * 0.34 + (cn5 - 0.5) * 0.26;
    if (field < 0.80) {
      detail += (fbmL(cpw * 800.0 + 11.0, 2, fpc * 800.0) - 0.5) * 0.19
        + (fbmL(cpw * 2100.0 + 19.0, 2, fpc * 2100.0) - 0.5) * 0.14;
    }
  }
  var cov = smoothstep(0.515, 0.650, field + detail);
  if (deck > 0.05) {
    // stratocumulus: a thin sheet broken into cells, with open lanes and a
    // ragged edge that dissolves into scattered cumulus
    let cells = smoothstep(0.94, 0.58, ridged(cpw * 62.0 + 9.0, 2, fpc * 62.0));
    let sheet = smoothstep(0.42, 0.98, deck * 0.95 + (cn - 0.5) * 1.5 + (cn2 - 0.5) * 1.5 + (cn3 - 0.5) * 0.7 + detail * 3.0);
    cov = max(cov, sheet * (0.24 + 0.46 * cells) * (1.0 - land));
  }
  if (land < 1.0) {
    // tropical cyclones, in the warm half of the year of their hemisphere
    for (var i = 0; i < 5; i++) {
      let h = hash33(vec3f(f32(i) * 3.71 + 1.0, 2.0, 5.0));
      let north = h.y > 0.5;
      let season = smoothstep(-0.25, 0.35, select(winterN, -winterN, north));
      if (season <= 0.0) { continue; }
      let clon = (h.x - 0.5) * TAU + U.misc.x * 0.006 * (h.z - 0.5);
      let clat = select(-1.0, 1.0, north) * (0.24 + 0.26 * h.z);
      let dv = vec2f(dlon(lon, clon) * cos(clat), lat - clat) + swirl.xy * 0.03;
      let rr = length(dv / vec2f(0.080, 0.068));
      if (rr < 1.7) {
        let ang = atan2(dv.y, dv.x) * select(-1.0, 1.0, north);
        let bands = 0.5 + 0.5 * sin(ang * 2.0 + log(max(rr, 0.08)) * 6.0 + (cn2 - 0.5) * 5.0);
        let core = smoothstep(0.75, 0.25, rr);
        let eye = smoothstep(0.05, 0.11, rr);
        let cyc = max(core, bands * smoothstep(1.7, 0.45, rr) * 0.85) * eye * (0.70 + 0.60 * cn3 + detail) * season;
        cov = max(cov, clamp01(cyc * (1.0 - land)));
      }
    }
  }
  let cirLat = 0.30 + 0.70 * exp(-sqr((alat - 1.02) / 0.36));
  let cirrusBase = smoothstep(0.52, 0.88, wisp * 0.58 + cn2 * 0.42) * cirLat;
  let cirrus = cirrusBase * (1.0 - smoothstep(0.45, 0.92, cov)) * 0.85;
  let convTex = 0.92 + 0.80 * (cn4 - 0.5) + 0.65 * (cn5 - 0.5);
  sky.cloud = clamp01((pow(cov, 1.15) * 0.92 + cirrus * 0.24) * convTex);
  sky.wisp = wisp; sky.cn3 = cn3; sky.cn4 = cn4; sky.cn5 = cn5;
  if (nightOnly) { return sky; }
  // The same field a little towards the Sun: it casts the shadow on the ground,
  // and its difference is the slope that lights one side of every cloud mass.
  let sunTang = sunObj - p * dot(sunObj, p);
  let sunCp = vec3f(cos(ca) * sunTang.x + sin(ca) * sunTang.y, cos(ca) * sunTang.y - sin(ca) * sunTang.x, sunTang.z);
  let cpSh = normalize(cpw + sunCp * 0.0068);
  var sBase = vec4f(0.0);
  if (fieldOn) { sBase = fieldAt(cpSh, 4); }
  let cn2Sh = fbmLF(sBase.y, 3, cpSh * vec3f(12.0, 12.0, 19.0) + 5.0, 3, fpc * 16.0);
  let cn3Sh = fbmLF(sBase.z, 1, cpSh * vec3f(40.0, 40.0, 54.0) + 1.3, 3, fpc * 48.0);
  let fieldSh = broad + (cn2Sh - 0.5) * wMid + (cn3Sh - 0.5) * wFine;
  let covSh = smoothstep(0.515, 0.650, fieldSh);
  cloudSlope = (field - fieldSh) * smoothstep(0.0, 0.3, length(sunTang));
  sky.shadow = clamp01(covSh * 0.70);
  return sky;
}
fn earthA(p: vec3f, vObj: vec3f, sunObj: vec3f, fp: f32, oct: i32) -> Surf {
  var s: Surf;
  s.alb = vec3f(0.1); s.emis = vec3f(0.0); s.bump = vec3f(0.0); s.spec = 0.0; s.cloud = 0.0; s.rough = 0.16; s.ao = 1.0;
  let lat = asin(clamp(p.z, -1.0, 1.0));
  let lon = atan2(p.y, p.x);
  let uv = vec2f(lon / TAU + 0.5, 0.5 - lat / PI);
  if (fieldOn) { F0 = fieldAt(p, 0); }
  var warp: vec2f;
  if (fieldOn) { warp = F0.xy * 0.0020; }
  else { warp = (vec2f(fbm(p * 24.0, 3), fbm(p * 24.0 + 31.0, 3)) - 0.5) * 0.0020; }
  let landMip = clamp(log2(max(fp * 326.0, 1.0)), 0.0, 10.0);
  let m = textureSampleLevel(tLand, sLand, uv + warp, landMip);
  // The mask is a 1:110m raster (~20 km/texel), so a magnified coastline is a
  // staircase of texels. Two octaves of shoreline noise, faded in only when the
  // footprint drops to a few texels, break it into a fractal edge on the spot.
  let coastZoom = 1.0 - smoothstep(0.4, 2.6, landMip);
  let maxCD = 0.0275 + 0.30 * coastZoom;
  var land = select(0.0, 1.0, m.r >= 0.5);
  if (m.r > 0.47 - maxCD && m.r < 0.53 + maxCD) {
    // Real coasts are fractal down to the metre (Mandelbrot 1967): close up the
    // fine octaves move the line by about a texel (0.165 in R), in bays and
    // headlands of 40 km and less, instead of tracing the raster.
    var coastR = m.r;
    if (coastZoom > 0.0) { coastR = mix(m.r, landCoastCubic(uv + warp, landMip), coastZoom); }
    let coastDetail = (fbmL(p * 42.0 + 2.3, max(oct - 1, 2), fp * 42.0) - 0.5) * (0.055 + 0.20 * coastZoom)
      + (fbmL(p * 150.0 + 7.1, 4, fp * 150.0) - 0.5) * 0.40 * coastZoom;
    land = smoothstep(0.47, 0.53, coastR + coastDetail);
  }
  let relief = m.g;
  let shelfDist = m.b;
  let n = fbmLF(F0.z, 4, p * 6.5 + 4.0, oct, fp * 8.0);
  let n2 = fbmLF(F0.w, 2, p * 28.0 + 9.0, max(oct - 1, 2), fp * 28.0);
  let alat = abs(lat);
  // Seasons from the date: snow cover and sea ice peak about six weeks after
  // the winter solstice (early February in the north).
  let winterN = cos(TAU * (U.misc.x - 34.0) / 365.2422);
  let winterHere = winterN * select(-1.0, 1.0, lat >= 0.0);
  let iceYr = 2000.0 + U.misc.x / 365.25;
  let arcticLoss = clamp((iceYr - 1979.0) / 41.0, 0.0, 1.0) * 0.085 + clamp((iceYr - 2020.0) / 40.0, 0.0, 1.0) * 0.10;
  let iceLat = alat + 0.12 * winterHere + select(0.0, 0.05, lat < 0.0)
    - select(0.0, arcticLoss * (0.25 + 0.75 * clamp01(0.5 - 0.5 * winterHere)), lat >= 0.0);
  let seaIce = smoothstep(1.28, 1.42, iceLat + (n - 0.5) * 0.14 + (n2 - 0.5) * 0.06);
  let iceEdge = smoothstep(1.16, 1.31, iceLat + (n - 0.5) * 0.12);
  var n3 = 0.5;
  if (land > 0.0 || iceEdge > 0.0 || seaIce > 0.0) {
    if (fieldOn) { F2 = fieldAt(p, 2); }
    n3 = fbmLF(F2.z, 1, p * 85.0 + 3.7, max(oct - 2, 2), fp * 85.0);
  }
  var sea = vec3f(0.0);
  // Surface wind over the sea (m/s), which sets the width of the Sun's glint:
  // about 7 on average, calm in the doldrums and under the subtropical highs,
  // 10-12 in the westerlies (scatterometer climatology, e.g. Risien and
  // Chelton 2008). Weather makes it patchy over a few hundred km, and the calm
  // patches mirror the Sun.
  let itczLat = 0.09 - 0.08 * winterN;
  var wind = 7.0 - 3.5 * exp(-sqr((lat - itczLat) / 0.10)) - 1.5 * exp(-sqr((alat - 0.52) / 0.12))
    + 4.0 * exp(-sqr((alat - 0.95) / 0.22));
  var gust = (n2 * 0.6 + n * 0.4 - 0.5) * 2.4;
  if (land < 1.0 && !nightOnly) {
    let shelfMod = shelfDist * (0.65 + 0.7 * n);
    let shallow = 1.0 - smoothstep(0.02, 0.34, shelfMod);
    let deepMix = smoothstep(0.30, 0.72, n) * 0.62 + n2 * 0.38;
    let deepCol = mix(vec3f(0.0032, 0.0120, 0.0500), vec3f(0.0068, 0.0230, 0.0760), deepMix);
    sea = mix(deepCol, vec3f(0.010, 0.056, 0.118), shallow * (1.0 - land) * 0.55);
    let turbid = (1.0 - smoothstep(0.08, 0.52, shelfDist)) * (1.0 - land);
    sea = mix(sea, vec3f(0.032, 0.095, 0.115), turbid * 0.16 * (0.55 + 0.9 * n2));
    let leads = smoothstep(0.50, 0.80, n3);
    sea = mix(sea, vec3f(0.60, 0.70, 0.81), iceEdge * (1.0 - seaIce) * (0.32 + 0.60 * leads));
    sea = mix(sea, vec3f(0.74, 0.80, 0.87), seaIce * (0.86 + 0.14 * leads));
    let seaTex = 1.0 - smoothstep(0.0006, 0.0045, fp);
    if (seaTex > 0.0) {
      let oceantex = fbmL(p * vec3f(260.0, 260.0, 190.0) + 17.0, 3, fp * 260.0);
      let seawave = ridged(p * vec3f(620.0, 620.0, 340.0) + 5.0, 2, fp * 620.0);
      sea *= mix(1.0, 0.90 + 0.14 * oceantex + 0.10 * seawave, seaTex);
      // close up, slicks and gusts streak the glint over a few tens of km
      gust += (oceantex - 0.5) * 1.6 * seaTex;
    }
  }
  var ground = vec3f(0.0);
  var desert = 0.0;
  var rainforest = 0.0;
  var plateau = 0.0;
  var moisture = 0.0;
  var ridge = 0.0;
  var ridgeSlope = vec3f(0.0); // forward differences over reliefEps
  var reliefEps = 0.0;
  let tropical = 1.0 - smoothstep(0.12, 0.36, alat);
  if (land > 0.0) {
    if (land > 0.01 && relief > 0.01 && fp < 0.06 && dot(p, sunObj) >= -0.56) {
      reliefEps = max(fp * 1.4, 0.0015);
      let r4 = ridgedStep(p * 18.0 + 3.0, reliefEps * 18.0, max(oct - 1, 2), max(oct - 1, 2), fp * 18.0);
      ridge = r4.x;
      ridgeSlope = r4.yzw - r4.x;
    } else if (!nightOnly) {
      ridge = ridged(p * 18.0 + 3.0, max(oct - 1, 2), fp * 18.0);
    }
    var regions: vec4f;
    var cold: vec2f;
    if (fieldOn) {
      regions = fieldAt(p, 1);
      cold = F2.xy;
    } else {
      let g = earthRegionPoint(p, fp);
      regions = earthRegions(g);
      cold = earthColdRegions(g);
    }
    desert = regions.x;
    let outback = regions.y;
    rainforest = regions.z;
    plateau = regions.w;
    let polar = smoothstep(1.20, 1.34, alat + (n - 0.5) * 0.14);
    moisture = n2 * 0.50 + n3 * 0.30 + n * 0.20;
    ground = mix(vec3f(0.030, 0.052, 0.018), vec3f(0.105, 0.118, 0.042), smoothstep(0.34, 0.66, moisture));
    let savanna = (1.0 - smoothstep(0.40, 0.62, moisture)) * (1.0 - smoothstep(0.70, 0.95, alat));
    ground = mix(ground, vec3f(0.185, 0.135, 0.055), savanna * 0.70);
    ground = mix(ground, mix(vec3f(0.012, 0.034, 0.010), vec3f(0.030, 0.062, 0.018), n3), rainforest * 0.94);
    let taiga = smoothstep(0.84, 0.96, lat + (n - 0.5) * 0.18) * (1.0 - smoothstep(1.14, 1.22, lat));
    ground = mix(ground, mix(vec3f(0.018, 0.033, 0.018), vec3f(0.050, 0.062, 0.032), n2), taiga * 0.92);
    ground = mix(ground, vec3f(0.150, 0.125, 0.085), smoothstep(1.15, 1.24, alat) * 0.90);
    let sand = mix(vec3f(0.50, 0.345, 0.165), vec3f(0.33, 0.180, 0.085), smoothstep(0.40, 0.68, n2 * 0.6 + n3 * 0.4));
    ground = mix(ground, mix(sand, vec3f(0.30, 0.105, 0.040), outback * 0.80), desert * 0.96);
    ground = mix(ground, vec3f(0.115, 0.082, 0.052), smoothstep(0.55, 0.78, n3 * 0.5 + ridge * 0.5) * desert * 0.55);
    ground = mix(ground, mix(vec3f(0.20, 0.140, 0.085), vec3f(0.105, 0.085, 0.060), ridge), plateau * 0.82);
    ground = mix(ground, vec3f(0.66, 0.69, 0.74), smoothstep(0.60, 0.82, ridge * 0.6 + n3 * 0.4) * plateau * 0.60);
    // permanent snow only on the crests, spreading down the slopes in winter
    let snowCover = clamp01(winterHere * 0.5 + 0.5);
    let alpine = plateau * smoothstep(mix(0.74, 0.56, snowCover), mix(0.92, 0.80, snowCover), ridge * 0.7 + n3 * 0.3)
      * smoothstep(0.50, 0.80, alat);
    let midLat = smoothstep(0.50, 0.72, alat) * (1.0 - smoothstep(1.05, 1.20, alat)) * (1.0 - desert) * (1.0 - rainforest);
    let dormant = clamp(winterHere, 0.0, 1.0) * midLat;
    ground = mix(ground, ground * vec3f(1.30, 1.02, 0.78) + vec3f(0.028, 0.014, 0.002), dormant * 0.65);
    ground = mix(ground, ground * vec3f(0.80, 1.12, 0.74), clamp(-winterHere, 0.0, 1.0) * midLat * 0.45);
    ground = mix(ground, ground * vec3f(0.78, 1.10, 0.70), savanna * tropical * clamp(-winterHere * 0.8 + 0.2, 0.0, 1.0) * 0.35);
    ground = mix(ground, vec3f(0.72, 0.76, 0.81), polar * mix(0.28, 0.88, clamp01(winterHere * 0.7 + 0.6)) + alpine * 0.70);
    let snowLine = mix(1.34, 0.80, snowCover);
    let maritime = cold.x * 0.10;
    let seasonalSnow = smoothstep(snowLine - 0.02, snowLine + 0.07, alat - maritime + (n2 - 0.5) * 0.10 + relief * 0.05 + plateau * 0.16)
      * (1.0 - desert * 0.85);
    let snowCol = mix(vec3f(0.76, 0.80, 0.85), vec3f(0.30, 0.33, 0.35), taiga * 0.75);
    ground = mix(ground, snowCol, seasonalSnow * 0.88);
    ground = mix(ground, vec3f(0.78, 0.82, 0.86), smoothstep(1.34, 1.46, alat + (n - 0.5) * 0.10));
    let greenland = cold.y;
    let antarctica = smoothstep(-1.09, -1.16, lat);
    ground = mix(ground, vec3f(0.80, 0.83, 0.88) * (0.92 + 0.12 * n3), max(greenland, antarctica));
  }
  s.spec = (1.0 - land) * (1.0 - seaIce);
  // mean square slope of the sea (Cox and Munk 1954): 0.003 + 5.12e-3 W
  wind *= clamp(1.0 + gust, 0.25, 1.9);
  s.rough = 0.003 + 0.00512 * wind;
  // Lights that show on the night side: where there are none, or where the
  // clouds cannot veil them, the night side needs no clouds at all.
  let popLat = smoothstep(1.25, 0.95, alat);
  let onNight = dot(p, sunObj) < 0.14;
  let eraY = 2000.0 + U.misc.x / 365.25;
  var cityLights = 0.0;
  var lightTint = vec3f(1.0, 0.66, 0.30);
  if (onNight && land > 0.01 && popLat > 0.01 && eraY > 1885.0) {
    let popP = warpP(p, 5.0, 0.060);
    let popLatR = asin(clamp(popP.z, -1.0, 1.0));
    let popLonR = atan2(popP.y, popP.x);
    let latD = degrees(lat);
    let lonD = degrees(lon);
    let cosLat = max(cos(lat), 0.2);
    var hubSum = 0.0;
    var coreSum = 0.0;
    let hx = clamp(i32(floor((lonD + 180.0) * 0.1)), 0, 35);
    let hy = clamp(i32(floor((latD + 90.0) * 0.1)), 0, 17);
    let hCell = CITY_CELLS[hy * 36 + hx];
    let hOff = hCell >> 8u;
    let hCnt = hCell & 255u;
    for (var k = 0u; k < hCnt; k++) {
      let h = CITY_HUBS_OPT[CITY_IDX[hOff + k]];
      var dx = lonD - h.y;
      dx = dx - 360.0 * round(dx * (1.0 / 360.0));
      dx *= cosLat;
      let dy = latD - h.x;
      let d2 = (dx * dx + dy * dy) * h.z;
      if (d2 < 9.0) {
        hubSum += exp(-d2 * 1.4) * h.w;
        coreSum += exp(-d2 * 9.0) * h.w;
      }
    }
    var settled = 0.0;
    var litMask = LIT_GRID[regionCellIdx(popLatR, popLonR)];
    while (litMask != 0u) {
      let i = countTrailingZeros(litMask);
      litMask &= litMask - 1u;
      settled = max(settled, smoothstep(1.25, 0.55, geoRegionFast(popLatR, popLonR, LIT_REGIONS_OPT[i])) * LIT_DENSITY[i]);
    }
    var metro = 0.0;
    if (hubSum > 0.0) {
      let hubCore = clamp01(coreSum * 0.85);
      let hubHalo = clamp01(hubSum);
      let pinDense = cityGrid(p, 260.0, fp, 0.34, 11.0) * 1.15
        + cityGrid(p + vec3f(0.41, 0.17, 0.63), 520.0, fp, 0.38, 29.0) * 0.95;
      var urbanWeb = 0.0;
      if (pinDense > 0.0) { urbanWeb = smoothstep(0.58, 0.86, fbmL(p * 190.0 + 13.0, 3, fp * 190.0)); }
      let urbanRoad = pow(smoothstep(0.76, 0.94, ridged(p * 340.0 + 7.0, 2, fp * 340.0)), 1.6);
      var urbanCluster = 0.0;
      if (hubCore > 0.0) { urbanCluster = smoothstep(0.45, 0.82, fbmL(p * 260.0 + 3.1, 3, fp * 260.0)); }
      metro = hubHalo * (pinDense * (0.55 + 0.65 * urbanWeb) + urbanRoad * 0.42)
        + hubCore * (pinDense * 0.75 + urbanCluster * 0.40);
    }
    let empty = max(max(desert * 0.92, rainforest * 0.85), smoothstep(0.95, 1.12, alat) * 0.85);
    let townsW = settled * 1.45 + 0.020 * smoothstep(0.30, 0.62, moisture);
    var towns = 0.0;
    if (townsW > 0.0) {
      let pinTowns = cityGrid(popP, 220.0, fp, 0.72, 47.0) * 1.35
        + cityGrid(p + vec3f(0.19, 0.53, 0.31), 460.0, fp, 0.78, 73.0) * 1.05;
      towns = pinTowns * townsW;
    }
    var sparks = 0.0;
    let sparkW = clamp01(hubSum * 1.3) + settled;
    if (sparkW > 0.0) { sparks = cityGrid(p, 760.0, fp, 0.76, 91.0) * sparkW * 0.95; }
    let metroEra = pow(smoothstep(1885.0, 1990.0, eraY), 2.5) * mix(0.82, 1.0, smoothstep(1990.0, 2025.0, eraY));
    let townEra = sqr(smoothstep(1915.0, 2010.0, eraY));
    cityLights = (metro * 0.88 * metroEra + (towns * 0.52 + sparks * 0.78) * townEra) * land * popLat * (1.0 - empty);
    if (cityLights > 0.0) {
      let led = smoothstep(0.45, 0.75, fbmL(popP * 30.0 + 61.0, 2, fp * 30.0));
      lightTint = mix(vec3f(1.0, 0.60, 0.24), vec3f(0.96, 0.86, 0.70), led * 0.6);
    }
  }
  var aurora = false;
  var kp = 0.0;
  var amLat = 0.0;
  var baseAurLat = 0.0;
  var aurRange = 0.0;
  let dipole = geoDir(80.8, -72.6);
  var boltUV = vec2f(0.0);
  var boltEpoch = 0.0;
  var thunder = false;
  if (onNight) {
    amLat = abs(asin(clamp(dot(p, dipole), -1.0, 1.0)));
    let cycA = clamp(U.solar.x, 0.0, 1.6);
    let spell = floor(U.misc.x / 1.5);
    let hk = hash13(vec3f(spell, 3.7, 1.9));
    let gstorm = select(0.0, 3.5 + 2.0 * hash13(vec3f(spell, 8.1, 0.3)), hash13(vec3f(spell, 5.3, 2.2)) < 0.02 + 0.07 * cycA);
    kp = clamp(1.0 + 3.2 * hk * hk * (0.6 + 0.8 * cycA) + gstorm, 0.0, 9.0);
    baseAurLat = radians(67.5 - 1.9 * kp);
    aurRange = 0.14 + 0.012 * kp;
    aurora = abs(amLat - baseAurLat) < aurRange + 0.072;
    let itcz = -0.13 * winterN;
    let tropic = exp(-sqr((lat - itcz) / 0.30)) + 0.35 * exp(-sqr((alat - 0.62) / 0.16)) * (1.0 - winterHere) * 0.5;
    boltUV = vec2f(lon * max(cos(lat), 0.05), lat) / 0.045;
    let cell = floor(boltUV);
    boltEpoch = floor(U.cam.w / 150.0 + hash13(vec3f(cell, 3.0)));
    thunder = step(hash13(vec3f(cell, boltEpoch)), tropic * mix(0.05, 0.22, land)) > 0.0;
  }
  var sky: Clouds;
  sky.wisp = 0.5; sky.cn3 = 0.5; sky.cn4 = 0.5; sky.cn5 = 0.5;
  if (!nightOnly || aurora || thunder || cityLights * U.misc2.z > 0.0002) {
    sky = earthClouds(p, vObj, sunObj, lat, lon, land, winterN, fp, oct);
  }
  s.cloud = sky.cloud;
  let wisp = sky.wisp;
  let cn3 = sky.cn3;
  let cn4 = sky.cn4;
  let cn5 = sky.cn5;
  let cloudShadow = sky.shadow;
  groundShadow = cloudShadow;
  s.alb = mix(sea, ground, land) * (1.0 - cloudShadow * 0.44) * (1.0 - s.cloud * 0.14);
  // The G channel is only distance from the coast; real mountains are in the
  // highland table, so plains and deserts stay nearly flat.
  let rugged = max(plateau, 0.10);
  if (reliefEps > 0.0) {
    let bumpFade = smoothstep(0.06, 0.015, fp);
    s.bump = ridgeSlope * (max(relief, plateau * 0.8) * rugged * land * 0.036 * bumpFade / reliefEps) * (1.0 - s.cloud * 0.85);
  }
  var aurEmit = vec3f(0.0);
  if (onNight) {
    if (aurora) {
      let magLon = atan2(dot(p, normalize(cross(dipole, vec3f(0.0, 0.0, 1.0)))), dot(p, normalize(cross(cross(dipole, vec3f(0.0, 0.0, 1.0)), dipole))));
      let aurLat = baseAurLat + 0.035 * sin(magLon + 0.7) + 0.016 * sin(magLon * 3.0 + 2.1) + 0.035 * (wisp - 0.5);
      let aurD = amLat - aurLat;
      if (abs(aurD) < aurRange) {
        let aurEdge = exp(-sqr(aurD / (0.026 + 0.004 * kp)));
        let aurRays = smoothstep(0.40, 0.86, fbm(vec3f(magLon * 26.0, amLat * 150.0, U.cam.w * 0.04), 3));
        let aurCurtain = smoothstep(0.30, 0.74, fbm(vec3f(magLon * 7.0 + U.cam.w * 0.03, amLat * 20.0, 3.1), 3));
        let aurCol = mix(vec3f(0.16, 1.0, 0.46), vec3f(0.90, 0.24, 0.30), smoothstep(-0.010 + 0.004 * kp, 0.045 + 0.006 * kp, aurD) * 0.9);
        let aurView = clamp(dot(normalize(p), vObj) * 0.92 + 0.08, 0.0, 1.0);
        let sar = vec3f(0.85, 0.10, 0.12) * exp(-sqr((aurD + 0.05 + 0.006 * kp) / 0.03)) * smoothstep(5.0, 8.0, kp) * 0.022;
        aurEmit = (aurCol * aurEdge * aurRays * aurCurtain * 0.58 + sar) * (0.55 + 0.11 * kp) * aurView;
      }
    }
  }
  var boltEmit = vec3f(0.0);
  if (onNight && s.cloud > 0.15) {
    let cellUV = boltUV;
    let cell = floor(cellUV);
    let epoch = boltEpoch;
    if (thunder) {
      let h = hash13(vec3f(cell, epoch + 17.0));
      let centre = cell + 0.25 + 0.5 * vec2f(h, fract(h * 7.31));
      let d = length(cellUV - centre);
      let beat = fract(U.cam.w * (0.35 + 0.5 * h) + h * 11.0);
      // every stroke has its own strength; most are faint
      let stroke = hash13(vec3f(cell, floor(U.cam.w * (0.35 + 0.5 * h) + h * 11.0) + 5.0));
      let flash = (exp(-beat * 30.0) + 0.6 * exp(-abs(beat - 0.12) * 45.0)) * (0.10 + 0.90 * stroke * stroke * stroke);
      // the light leaks out through the thin parts of the cloud around it
      let leak = clamp01(0.5 + (cn4 - 0.5) * 3.2 + (cn5 - 0.5) * 2.0);
      let rag = d * (1.0 + (cn3 - 0.5) * 2.4);
      let glow = exp(-rag * rag * 60.0) * leak * leak + exp(-rag * rag * 700.0) * 0.8;
      boltEmit = vec3f(0.66, 0.74, 1.0) * flash * glow * 1.1
        * smoothstep(0.15, 0.75, s.cloud) / max(1.0 - 0.75 * s.cloud, 0.25);
    }
  }
  var meteorEmit = vec3f(0.0);
  if (onNight) {
    let mUV = vec2f(lon * max(cos(lat), 0.05), lat) / 0.03;
    let mCell = floor(mUV);
    let mOff = hash13(vec3f(mCell, 11.0));
    let mClock = U.cam.w * 1.2 + mOff;
    let mEpoch = floor(mClock);
    let mRoll = hash13(vec3f(mCell, mEpoch + 31.0));
    let prog = fract(mClock) * 2.5;
    if (prog < 1.0 && mRoll < 170.0 * 2.0e-5) {
      let mAnom = radians(357.529 + 0.98560028 * U.misc.x);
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
@fragment fn fs(in: VS) -> FO {
  var o: FO;
  let b = B[in.id];
  let rd = rayDir(in.p.xy);
  let rel = U.cam.xyz - b.c.xyz;
  let ro = w2b(b, rel) / b.e.xyz;
  let rdo = w2b(b, rd) / b.e.xyz;
  let A = dot(rdo, rdo);
  let Bq = 2.0 * dot(ro, rdo);
  let C = dot(ro, ro) - 1.0;
  let disc = Bq * Bq - 4.0 * A * C;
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
  var q = ro + rdo * t;
  if (disc < 0.0) { q = normalize(q); }
  let pobj = q * b.e.xyz;
  var nObj = normalize(q / b.e.xyz);
  let texP = nObj;
  var n = b2w(b, nObj);
  let hitW = b.c.xyz + b2w(b, pobj);
  let fp = max(t * 2.0 * U.fwd.w / U.scr.y / b.e.x, 1e-7) * exp2(2.5 * (1.0 - clamp(U.tone.z, 0.3, 1.0)));
  let closeDetail = smoothstep(0.040, 0.0025, fp);
  let oct = i32(clamp(f32(max(i32(U.misc.y), 2)) + 3.0 * closeDetail, 2.0, 8.0));
  let L = normalize(U.sun.xyz - hitW);
  let sunObj = w2b(b, L);
  let sunA = max(U.sun.w, 0.0006);
  let behind = select(0.0, 3.0 * b.e.x, pixel > 0.14);
  o.d = select(1e-9, depthOf(t + behind, rd), cover > 0.6);
  fieldOn = fieldReady(in.id, fp);
  nightOnly = nightIsBlack(b, dot(n, L));
  var s = earthA(texP, normalize(w2b(b, -rd)), sunObj, fp, max(oct - select(0, 2, fp > 0.02), 2));
  let detailMask = smoothstep(0.035, 0.0010, fp);
  if (detailMask > 0.0 && !nightOnly) {
    let detail = fbmC(texP * 260.0 + b.m0.w * 3.7, 4, fp * 260.0);
    let detailFine = fbmC(texP * 720.0 + b.m0.w * 7.1, 3, fp * 720.0);
    s.alb *= 1.0 + (detail * 0.30 + detailFine * 0.18) * detailMask;
  }
  if (length(s.bump) > 1e-6) {
    let bt = s.bump - nObj * dot(s.bump, nObj);
    let bl = length(bt);
    let bClamped = select(bt, bt * (0.65 / bl), bl > 0.65);
    let ndlGeom = dot(nObj, normalize(sunObj));
    let termRelief = mix(0.35, 1.0, smoothstep(0.03, 0.32, abs(ndlGeom)));
    nObj = normalize(nObj - bClamped * (0.38 * termRelief));
    n = b2w(b, nObj);
  }
  let ndl = dot(n, L);
  let mu0 = clamp(ndl, 0.0, 1.0);
  let mu = clamp(dot(n, -rd), 0.0, 1.0);
  let debugFlags = i32(U.origin.w + 0.5);
  let lightable = ndl > -max(sunA, 0.02);
  let cosPhase = clamp(dot(L, -rd), -1.0, 1.0);
  var col = vec3f(0.0);
  var shade = vec3f(0.0);
  if (lightable) {
    var castShadow = vec3f(1.0);
    if ((debugFlags & 1) == 0) { castShadow = shadowCast(hitW + n * 0.0002, L, 3u); }
    shade = smoothstep(-sunA, sunA, ndl) * castShadow;
    col = s.alb * b.s.x * mu0 * shade;
    let twiE = smoothstep(-0.04, 0.08, ndl) * (1.0 - smoothstep(0.08, 0.34, ndl)) * shade;
    col *= mix(vec3f(1.0), vec3f(1.16, 0.80, 0.54), twiE * 0.42);
    if (s.spec > 0.0) {
      // Sun glint of a wind-roughened sea: the Gaussian slope distribution of
      // Cox and Munk (1954), water's Fresnel factor (n = 1.34) at each facet,
      // and Smith masking of the slopes. The radiance factor pi f mu0, with
      // f = F P / (4 mu0 mu cos^4 b) and P = exp(-tan^2 b / s2) / (pi s2),
      // brightens toward grazing angles, where the glint stretches and blazes.
      let V = -rd;
      let Hm = normalize(L + V);
      let nh = clamp(dot(n, Hm), 0.02, 1.0);
      let nv = clamp(dot(n, V), 1e-3, 1.0);
      let nl = clamp(ndl, 1e-3, 1.0);
      let s2 = max(s.rough, 0.004);
      let c2 = nh * nh;
      let slopes = exp(-(1.0 - c2) / (c2 * s2)) / (c2 * c2);
      let fres = 0.0211 + 0.9789 * pow(1.0 - clamp(dot(L, Hm), 0.0, 1.0), 5.0);
      let masking = 1.0 / (1.0 + smithBeckmann(nv, s2) + smithBeckmann(nl, s2));
      let glint = fres * slopes * masking / (4.0 * s2 * nv);
      // Both slant paths cross the air: Rayleigh (Bucholtz 1995) plus a little
      // maritime aerosol, with the airmass of a spherical shell (its grazing
      // limit is sqrt(pi R / 2 H), H = 8.5 km). The glint near the horizon
      // turns gold, as at sunset.
      let airmass = 1.0 / sqrt(nv * nv + 0.00085) + 1.0 / sqrt(nl * nl + 0.00085);
      let trans = exp(-vec3f(0.06, 0.11, 0.24) * airmass);
      col += trans * glint * s.spec * b.s.x * shade * smoothstep(-0.02, 0.10, ndl)
        * (1.0 - s.cloud * 0.92) * (1.0 - groundShadow * 0.80);
    }
    if (s.cloud > 0.0) {
      let cloudTerm = smoothstep(-0.10, 0.22, ndl);
      let fwd = 0.86 + 0.52 * pow(clamp(cosPhase, 0.0, 1.0), 3.0);
      let thick = smoothstep(0.15, 0.92, s.cloud);
      let cVar = mix(0.60, 1.00, thick);
      let twilight = smoothstep(0.0, 0.24, ndl) * (1.0 - smoothstep(0.24, 0.60, ndl));
      var cloudLit = mix(vec3f(0.80, 0.85, 0.93), vec3f(1.0, 0.99, 0.97), thick * thick) * cVar;
      cloudLit *= clamp(1.0 + cloudSlope * 3.2, 0.62, 1.22);
      cloudLit *= 0.84 + 0.16 * clamp(mu, 0.0, 1.0);
      cloudLit *= mix(vec3f(1.0), vec3f(1.14, 0.84, 0.64), twilight * 0.80);
      cloudLit *= b.s.x * max(ndl * 0.96 + 0.04 * cloudTerm, 0.0) * shade * fwd;
      col = mix(col * (1.0 - s.cloud * 0.30), cloudLit, min(s.cloud, 0.96));
    }
    if (b.g.x > 0.0) {
      let rim = pow(max(1.0 - mu, 1e-6), 3.8) * smoothstep(-0.18, 0.32, ndl);
      col += b.k.xyz * rim * b.s.x * 0.18 * shade;
      let term = exp(-sqr(ndl / 0.035)) * smoothstep(-0.10, 0.04, ndl);
      col += vec3f(1.0, 0.34, 0.10) * term * 0.010 * b.s.x * shade;
    }
  }
  let night = smoothstep(0.18, -0.30, ndl);
  col += s.alb * vec3f(0.00055, 0.00065, 0.00085) * U.misc2.y * b.s.x * night * s.ao;
  col += s.emis * (1.0 - smoothstep(-0.12, 0.0, ndl)) * (1.0 - s.cloud * 0.75) * b.s.x;
  col = select(vec3f(0.0), max(col, vec3f(0.0)), all(col == col));
  o.col = vec4f(col * cover, cover);
  return o;
}
`;

const W_BODY_GIANT = W_BODY_COMMON + W_DATED_TABLES + /*wgsl*/`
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
  fieldOn = fieldOn && fpe < FIELD_MAX_FP;
  if (fieldOn) { F0 = fieldAt(sph, 0); F1 = fieldAt(sph, 1); }
  let meso = fbmLF(F0.x, 3, sph * vec3f(5.0, 5.0, 13.0) + seed * 2.3, 4, fpe * 13.0);
  let turb = fbmLF(F0.y, 4, sph * 4.0 + seed, min(oct, 5), fpe * 4.0);
  let fil = fbmCF(F0.z, 3, sph * vec3f(5.0, 5.0, 17.0) + seed, clamp(oct, 4, 6), fpe * 17.0);
  let fil2 = fbmCF(F0.w, 2, sph * vec3f(7.0, 7.0, 31.0) + seed * 1.9, 4, fpe * 31.0);
  // The finest layer only survives at close approach: sub-1000 km streaks that
  // decay to nothing once one pixel covers more than a couple of them.
  let fil3 = fbmCF(F1.x, 1, sph * vec3f(10.0, 10.0, 56.0) + seed * 2.7, 4, fpe * 56.0);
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
  if (aa > 0.0) {
    if (beltLike > 0.0) {
      let straw = smoothstep(0.30, 0.72, fbmLF(F1.y, 1, sph * vec3f(9.0, 9.0, 44.0) + seed * 1.7, 4, fpe * 44.0));
      c = mix(c, c * 0.90, straw * 0.34 * beltLike * aa);
    }
  }
  // Northern ribbon wave: a dark, wavy jet near 46 N.
  let north = select(0.0, 1.0, lat > 0.0);
  let rib = exp(-sqr((abs(latW) - (0.800 + 0.026 * sin(lonA * 3.0 + turb * 6.0))) / 0.018));
  c = mix(c, vec3f(0.545, 0.545, 0.505), rib * 0.26 * north);
  if (aa > 0.0) {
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

// ---------------------------------------------------------------------------
// Jupiter. Three things move the clouds, and none of them lets the latitude run
// backwards: adding noise to it folded every belt into a zigzag ribbon.
//  - a vortex turns the clouds around its centre by an angle that depends on the
//    distance alone (unwind);
//  - the jets of JUPITER_JETS (data.js) shear them;
//  - an eddy step slides them along the level lines of a noise (eddyStep).
// The colour is then read from the zonal mean, at the latitude they came from.
// ---------------------------------------------------------------------------
// Zonal wind (m/s), smooth between the peaks of the jets, and its slope per radian.
fn jupiterWind(lat: f32) -> vec2f {
  var lo = 0;
  var hi = JUP_JET_N - 1;
  while (hi - lo > 1) {
    let m = (lo + hi) / 2;
    if (lat < JUP_JETS[m].x) { hi = m; } else { lo = m; }
  }
  let a = JUP_JETS[lo];
  let b = JUP_JETS[hi];
  let f = clamp01((lat - a.x) / (b.x - a.x));
  return vec2f(mix(a.y, b.y, f * f * (3.0 - 2.0 * f)), (b.y - a.y) * 6.0 * f * (1.0 - f) / (b.x - a.x));
}
// Zonal mean colour (JUPITER_TINT) averaged over the footprint w.
fn jupiterTint(lat: f32, w: f32) -> vec3f {
  var sum = vec3f(0.0);
  for (var k = 0; k < 2; k++) {
    let x = lat + (f32(k) - 0.5) * w;
    var lo = 0;
    var hi = JUP_TINT_N - 1;
    while (hi - lo > 1) {
      let m = (lo + hi) / 2;
      if (x < JUP_TINT[m].x) { hi = m; } else { lo = m; }
    }
    let a = JUP_TINT[lo];
    let b = JUP_TINT[hi];
    sum += mix(a.yzw, b.yzw, clamp01((x - a.x) / (b.x - a.x)));
  }
  return sum * 0.5;
}
// v: offset from the centre of a vortex over its semi-axes. Where the clouds at
// v were before it turned by up to "turn" radians (positive: clockwise). The cube
// starts the turn gently: with a square the lines break where they enter it.
fn unwind(v: vec2f, turn: f32) -> vec2f {
  let e = max(1.0 - dot(v, v), 0.0);
  let a = turn * e * e * e;
  return vec2f(cos(a) * v.x - sin(a) * v.y, sin(a) * v.x + cos(a) * v.y);
}
// Clouds inside a vortex: streaks along its ellipses, which wind up because the
// inside turns faster than the edge. k: noise cells per semi-axis, along the
// ellipse and across it.
fn whorl(v: vec2f, spin: f32, k: vec2f, oct: i32, fp: f32) -> f32 {
  let d = length(v);
  let a = atan2(v.y, v.x) - spin - 2.4 * d;
  return fbmC(vec3f(vec2f(cos(a), sin(a)) * (d * k.x), d * k.y) + 3.0, oct, fp);
}
// An oval: offset from its centre over its semi-axes, and the shorter of these.
fn ovalAt(dx: f32, dy: f32, a: f32, b: f32) -> vec3f { return vec3f(dx / a, dy / b, b); }
fn nearest(p: vec3f, q: vec3f) -> vec3f { return select(p, q, dot(q.xy, q.xy) < dot(p.xy, p.xy)); }
// The jets part around an oval at latitude y: latitude of the streamline that
// passes at distance d, in units of the semi-axes, from its centre.
fn partAround(lat: f32, y: f32, d: f32) -> f32 {
  return y + (lat - y) * (1.0 - 1.0 / max(d * d * d, 1.0));
}
// One step around the eddies of a noise with k cells per radius; turn is about
// the angle by which the core of an eddy rotates. Steps above 0.3 would fold.
fn eddyStep(s: vec3f, k: vec3f, at: f32, turn: f32) -> vec3f {
  // the lattice is skewed, or its planes would line the eddies up along parallels
  let q = vec3f(0.8 * s.x - 0.6 * s.y, 0.6 * s.x + 0.8 * s.y, s.z + 0.16 * s.x - 0.11 * s.y) * k + at;
  let g = vnoiseGrad(q) * k;
  let grad = vec3f(0.8 * g.x + 0.6 * g.y + 0.16 * g.z, 0.8 * g.y - 0.6 * g.x - 0.11 * g.z, g.z);
  return normalize(s + cross(s, grad) * (turn / (k.x * k.z)));
}
// How freely the clouds turn over: eddies live between the jets and cannot cross
// them, and the North Temperate Belt is a thin straight line.
fn jupiterStir(lat: f32, wind: f32) -> f32 {
  return max(1.0 - 0.75 * smoothstep(10.0, 70.0, abs(wind - 10.0)) - 0.65 * exp(-sqr((lat - 0.468) / 0.040)), 0.0);
}
// Displacement of the clouds by the two larger generations of eddies.
fn jupiterDrift(sph: vec3f, seed: f32, fp: f32) -> vec3f {
  let small = smoothstep(0.030, 0.012, fp);
  var s = sph;
  for (var i = 0; i < 6; i++) {
    let lat = asin(clamp(s.z, -1.0, 1.0));
    let turn = 0.25 * jupiterStir(lat, jupiterWind(lat).x);
    if (i < 3) { s = eddyStep(s, vec3f(7.0, 7.0, 17.0), seed * 2.3, turn); continue; }
    if (small <= 0.0) { break; }
    s = eddyStep(s, vec3f(16.0, 16.0, 38.0), seed * 4.1, turn * small);
  }
  return s - sph;
}
// Baked layers of Jupiter and Saturn, at the point carried by the jets (sph);
// the second layer of Jupiter is read where the eddies brought the clouds (air).
fn fieldTexel(kind: u32, layer: u32, p: vec3f, seed: f32) -> vec4f {
  if (kind == 7u) {
    if (layer == 0u) {
      return vec4f(lowOctaves(p * vec3f(5.0, 5.0, 13.0) + seed * 2.3, 3), lowOctaves(p * 4.0 + seed, 4),
        lowOctaves(p * vec3f(5.0, 5.0, 17.0) + seed, 3), lowOctaves(p * vec3f(7.0, 7.0, 31.0) + seed * 1.9, 2));
    }
    return vec4f(lowOctaves(p * vec3f(10.0, 10.0, 56.0) + seed * 2.7, 1), lowOctaves(p * vec3f(9.0, 9.0, 44.0) + seed * 1.7, 1), 0.0, 0.0);
  }
  if (layer == 0u) { return vec4f(jupiterDrift(p, seed, 0.0), lowOctaves(p * 2.8 + seed, 3)); }
  return vec4f(lowOctaves(p * vec3f(5.0, 5.0, 32.0) + seed * 1.4, 2), lowOctaves(p * vec3f(9.0, 9.0, 17.0) + seed * 1.7, 3),
    lowOctaves(p * vec3f(12.0, 12.0, 60.0) + seed * 3.1, 1), lowOctaves(p * vec3f(24.0, 24.0, 52.0) + seed * 5.3, 1));
}
// fieldAt() with a cubic filter, in four taps: where a texel spans many pixels,
// the facets of the bilinear one break the lines of the clouds.
fn fieldSmooth(d: vec3f, layer: i32) -> vec4f {
  let a = abs(d);
  let q = d / max(a.x, max(a.y, a.z));
  let n = 0.5 * f32(textureDimensions(tField).x);
  let s = q * n + n - 0.5;
  let i = floor(s);
  let f = s - i;
  let w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
  let w1 = (4.0 - f * f * (6.0 - 3.0 * f)) / 6.0;
  let w3 = f * f * f / 6.0;
  let g = w0 + w1;
  let l = (i - 0.5 + w1 / g) / n - 1.0;
  let r = (i + 1.5 + w3 / (1.0 - g)) / n - 1.0;
  if (a.x >= a.y && a.x >= a.z) {
    return mix(mix(fieldAt(vec3f(q.x, r.y, r.z), layer), fieldAt(vec3f(q.x, l.y, r.z), layer), g.y),
      mix(fieldAt(vec3f(q.x, r.y, l.z), layer), fieldAt(vec3f(q.x, l.y, l.z), layer), g.y), g.z);
  }
  if (a.y >= a.z) {
    return mix(mix(fieldAt(vec3f(r.x, q.y, r.z), layer), fieldAt(vec3f(l.x, q.y, r.z), layer), g.x),
      mix(fieldAt(vec3f(r.x, q.y, l.z), layer), fieldAt(vec3f(l.x, q.y, l.z), layer), g.x), g.z);
  }
  return mix(mix(fieldAt(vec3f(r.x, r.y, q.z), layer), fieldAt(vec3f(l.x, r.y, q.z), layer), g.x),
    mix(fieldAt(vec3f(r.x, l.y, q.z), layer), fieldAt(vec3f(l.x, l.y, q.z), layer), g.x), g.y);
}
fn jupiterBands(p: vec3f, seed: f32, fp: f32, oct: i32, viewMu: f32) -> vec3f {
  let lat = asin(clamp(p.z, -1.0, 1.0));
  let lon = atan2(p.y, p.x);
  let t = U.misc.x;
  let fpe = fp * 1.5 / max(viewMu, 0.12);
  // Great Red Spot. It drifts westward in System III: JUPOS puts it at System II
  // 79 W in Dec 2025, moving +15.5 deg/yr, and System III runs 0.266 deg/day
  // ahead of System II, so ~0.31 deg/day (Simon et al. 2024: 0.32). It sits at
  // lonF = -0.68; the other ovals are placed in the same frame.
  let lonF = lon + fract((0.0053833 * t - 1.82372) / TAU) * TAU;
  let year = 2000.0 + t / 365.25;
  let yr = min(year, 2025.0);
  let grsW = min(select(16350.0 - 335.0 * (yr - 2017.0), 16350.0 + 183.0 * (2017.0 - yr), yr < 2017.0), 42000.0);
  let grsH = min(select(10600.0 - 60.0 * (yr - 2017.0), 10600.0 + 45.0 * (2017.0 - yr), yr < 2017.0), 17000.0);
  let gdx = dlon(lonF, -0.68);
  let gx = vec2f(gdx / (grsW / 132580.0), (lat + 0.385) / (grsH / 136000.0));
  let ge = length(gx);
  // String of pearls: eight white ovals at 40 S (NASA, Juno PIA21970).
  let pCell = floor(lonF * (8.0 / TAU));
  let pH = hash33(vec3f(pCell - 8.0 * floor(pCell / 8.0), 7.0, 3.0));
  let px = (lonF * (8.0 / TAU) - pCell - 0.5 - (pH.x - 0.5) * 0.5) * (TAU / 8.0);
  let pearlV = ovalAt(px, lat + 0.707, 0.040 + 0.014 * pH.y, 0.022 + 0.007 * pH.y);
  // The three white ovals born in 1939-40 at 33 S merged in 1998 and 2000 into
  // Oval BA, which turned red in the winter of 2005-06.
  var baV = vec3f(99.0);
  if (abs(lat + 0.576) < 0.20) {
    for (var k = 0; k < 3; k++) {
      if (year < 1939.8 || year > select(select(9e9, 2000.2, k == 1), 1998.2, k == 2)) { continue; }
      baV = nearest(baV, ovalAt(dlon(lonF, -1.90 + f32(k) * 1.05), lat + 0.576, 0.074, 0.041));
    }
  }
  // Brown barges at 15 N and white ovals at 19 N, on the two sides of a jet.
  var bargeV = vec3f(99.0);
  var whiteV = vec3f(99.0);
  if (abs(lat - 0.295) < 0.12) {
    let x = lonF * (7.0 / TAU);
    let h = hash33(vec3f(floor(x) - 7.0 * floor(x / 7.0), 1.0, 8.0));
    let X = (fract(x) - 0.5) * (TAU / 7.0);
    if (h.z > 0.35) { bargeV = ovalAt(X - (h.x - 0.5) * 0.4, lat - 0.262, 0.040 + 0.040 * h.y, 0.0145); }
    if (h.x < 0.60) { whiteV = ovalAt(X - (h.z - 0.5) * 0.4, lat - 0.336, 0.034, 0.0180); }
  }
  let ba = length(baV.xy);
  let pearl = length(pearlV.xy);
  let barge = length(bargeV.xy);
  let white = length(whiteV.xy);
  let ovalV = nearest(nearest(baV, pearlV), nearest(bargeV, whiteV));
  let oval = min(ge, length(ovalV.xy));

  // Vortices: from here on (lonV, latV) is where the clouds were before them.
  var lonV = lon;
  var latV = lat;
  // West of the Spot a train of eddies rolls up the South Equatorial Belt. They
  // are unwound one after the other, always in the same order: they may overlap.
  let wake = smoothstep(0.12, 0.30, -gdx) * (1.0 - smoothstep(0.80, 1.45, -gdx));
  if (abs(gdx + 0.86) < 0.76 && abs(lat + 0.262) < 0.09) {
    var q = vec2f(gdx, lat);
    for (var k = 0; k < 9; k++) {
      let h = hash33(vec3f(f32(k), 2.0, 5.0));
      let o = vec2f(-0.25 - 0.145 * f32(k) - 0.06 * h.x, -0.262 + 0.036 * (h.y - 0.5));
      let s = vec2f(0.100, 0.052) * (0.85 + 0.45 * h.z);
      q = o + unwind((q - o) / s, 4.4 * (1.0 - smoothstep(0.70, 1.55, -o.x))) * s;
    }
    lonV += q.x - gdx;
    latV = q.y;
  }
  // Small ovals, brown spots and knots of filaments of the temperate latitudes.
  var spot = vec3f(0.0); // white, brown, knot
  let rowY = (abs(lat) - select(0.70, 0.79, lat < 0.0)) / 0.105;
  if (rowY > 0.0 && rowY < 4.0) {
    let n = floor(34.0 - 5.0 * floor(rowY));
    let x = (lon - t * 0.00035) * (n / TAU);
    let cell = floor(x);
    let h = hash33(vec3f(cell - n * floor(cell / n), floor(rowY) + select(0.0, 9.0, lat < 0.0), 4.0));
    let s = vec2f(TAU / n, 0.105 * sign(lat)) * (0.17 + 0.13 * fract(h.x * 9.0));
    let v = vec2f(fract(x) - 0.5 - (h.x - 0.5) * 0.4, fract(rowY) - 0.5 - (h.y - 0.5) * 0.4) * vec2f(TAU / n, 0.105 * sign(lat)) / s;
    let r2 = dot(v, v);
    if (r2 < 1.0 && h.z < 0.70) {
      let d = (unwind(v, (3.5 + 4.5 * fract(h.y * 7.0)) * sign(lat)) - v) * s;
      lonV += d.x;
      latV += d.y;
      let core = smoothstep(0.42, 0.22, r2);
      spot = vec3f(select(0.0, core, h.z < 0.22), select(0.0, core, h.z >= 0.22 && h.z < 0.42), select(0.0, 1.0 - r2, h.z >= 0.42));
    }
  }
  // Clusters of cyclones around the poles: eight in the north and five in the
  // south, around a central one (Adriani et al. 2018, Juno).
  let rp = length(p.xy);
  if (rp < 0.24) {
    let n = select(5.0, 8.0, lat > 0.0);
    let az = (floor(lon * (n / TAU)) + 0.5) * (TAU / n);
    var q = p.xy;
    for (var k = 0; k < 2; k++) {
      let r0 = select(select(0.062, 0.046, lat > 0.0), 0.058, k == 1);
      let o = select(vec2f(cos(az), sin(az)) * 0.120, vec2f(0.0), k == 1);
      q = o + unwind((q - o) / r0, -4.8 * sign(lat)) * r0;
    }
    lonV += dlon(atan2(q.y, q.x), lon);
    latV = sign(lat) * acos(min(length(q), 1.0));
  }
  // The jets part around the great ovals.
  latV = partAround(latV, -0.385, ge);
  latV = partAround(latV, -0.576, ba);
  latV = partAround(latV, -0.707, pearl);
  latV = partAround(latV, 0.262, barge);
  latV = partAround(latV, 0.336, white);

  // The jets drag the clouds: faster ones lie further east. Only a small part of
  // the shear follows the time, so no date can wind them up into speckle.
  let wind = jupiterWind(latV);
  let carry = 0.0020 + 0.0005 * sin(t * 0.015 + U.cam.w * 0.015);
  let lonJ = lonV - wind.x * carry - t * 0.00035;
  let cl = cos(latV);
  let sph = vec3f(cos(lonJ) * cl, sin(lonJ) * cl, sin(latV));
  let baked = fieldOn;
  // The eddies squeeze the clouds a little, and the shear of the jets much more:
  // a pixel then covers more noise than its size.
  let fpa = fpe * 1.25 * sqrt(1.0 + sqr(0.5 * wind.y * carry));
  fieldOn = fieldOn && fpa < FIELD_MAX_FP;
  let magnified = fpe < 0.0012;
  var drift: vec3f;
  if (!baked) { drift = jupiterDrift(sph, seed, fpe); }
  else {
    if (magnified) { F0 = fieldSmooth(sph, 0); } else { F0 = fieldAt(sph, 0); }
    drift = F0.xyz;
  }
  let low = fbmLF(F0.w, 3, sph * 2.8 + seed, 3, fpe * 2.8) - 0.5;
  // No eddies inside the ovals. The two finest generations are drawn up close.
  let free = smoothstep(0.90, 1.70, oval);
  var air = normalize(sph + drift * free);
  let turn = 0.25 * free * jupiterStir(latV, wind.x);
  let tiny = turn * smoothstep(0.0125, 0.005, fpe);
  if (tiny > 0.0) { for (var i = 0; i < 2; i++) { air = eddyStep(air, vec3f(48.0, 48.0, 72.0), seed * 5.7, tiny); } }
  let tiny2 = turn * smoothstep(0.0050, 0.002, fpe);
  if (tiny2 > 0.0) { for (var i = 0; i < 2; i++) { air = eddyStep(air, vec3f(125.0, 125.0, 175.0), seed * 7.9, tiny2); } }
  if (fieldOn) { if (magnified) { F1 = fieldSmooth(air, 1); } else { F1 = fieldAt(air, 1); } }
  let latA = asin(clamp(air.z, -1.0, 1.0));
  let dLon = dot(air - sph, vec3f(-sin(lonJ), cos(lonJ), 0.0)) / max(cl, 0.2);

  // Filaments, -1..1: fine threads along the wind and larger tangled ones.
  let fil = fbmCF(F1.x, 2, air * vec3f(5.0, 5.0, 32.0) + seed * 1.4, clamp(oct, 3, 5), fpa * 32.0);
  let mot = fbmCF(F1.y, 3, air * vec3f(9.0, 9.0, 17.0) + seed * 1.7, clamp(oct, 3, 5), fpa * 17.0);
  let fine = fbmCF(F1.z, 1, air * vec3f(12.0, 12.0, 60.0) + seed * 3.1, 5, fpa * 60.0);
  let curls = fbmCF(F1.w, 1, air * vec3f(24.0, 24.0, 52.0) + seed * 5.3, 4, fpa * 52.0);
  // Threads of the filaments, up close.
  var threads = 0.0;
  if (fpa < 0.0018) { threads = fbmC(air * vec3f(80.0, 80.0, 150.0) + seed * 11.3, 3, fpa * 150.0); }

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

  var c = jupiterTint(latA, fpe * 1.2);
  let cloud = vec3f(0.625, 0.588, 0.500) * (1.0 + 0.45 * curls + 0.40 * fine + 0.55 * threads); // fresh ammonia ice
  let seb = smoothstep(-0.395, -0.350, latA) * smoothstep(-0.135, -0.165, latA);
  c = mix(c, vec3f(0.508, 0.475, 0.408), seb * 0.80 * sebFade);
  // pale rifts along the middle of the North Equatorial Belt, and the pale core
  // that the wake of the Spot rolls up
  c = mix(c, cloud, smoothstep(0.05, 0.15, low) * exp(-sqr((latA - 0.222) / 0.018)) * 0.70);
  c = mix(c, cloud, wake * exp(-sqr((latA + 0.262) / 0.020)) * 0.80);
  // Measured on the same mosaic: in the belts the light filaments are cream and
  // the dark ones rust; in the zones they are white and slate.
  let red = smoothstep(0.86, 0.56, c.b / c.r);
  // around the poles the belts end, and the clouds are knots in every direction
  let polar = smoothstep(0.97, 1.13, abs(latA));
  var knots = 0.0;
  if (polar > 0.0) { knots = fbmC(air * 30.0 + seed * 6.7, 4, fpa * 30.0) * polar; }
  let tangle = 1.0 + 0.45 * wake * seb + 1.2 * spot.z;
  let f = ((fil * 1.7 + mot * 1.5 + fine * 1.2 + curls * 1.1 + threads * 1.2) * (1.0 - 0.6 * polar) + knots * 3.4) * mix(0.62, 1.0, red) * tangle;
  c = mix(c, cloud, clamp01(f * 0.95 - 0.09) * 0.80);
  c = mix(c, mix(vec3f(0.290, 0.280, 0.258), vec3f(0.168, 0.076, 0.032), red), 0.85 * (1.0 - exp(-1.5 * max(-f - 0.03, 0.0))));

  // Hot spots: a dozen holes in the clouds along the northern edge of the
  // Equatorial Zone, blue-grey to the eye (12 in Fletcher et al. 2020). They
  // ride the jet, 0.132 rad a day; a festoon trails from each one to the west and
  // towards the slower equator, and a white plume stands on its eastern side.
  // The southern edge has smaller ones.
  if (abs(abs(latA) - 0.080) < 0.13) {
    let north = latA > 0.0;
    let n = select(20.0, 12.0, north);
    let x = (lon - fract(t * (select(0.170, 0.132, north) / TAU)) * TAU + dLon) * (n / TAU);
    let Y = abs(latA) - JET_NEBS;
    let size = select(0.55, 1.0, north);
    for (var k = 0; k < 2; k++) {
      let j = floor(x) + f32(k);
      let h = hash33(vec3f(j - n * floor(j / n), select(5.0, 3.0, north), 8.0));
      let X = (x - j - 0.5 - (h.x - 0.5) * 0.4) * (TAU / n);
      let wide = (0.060 + 0.055 * h.y) * size;
      let hot = smoothstep(1.35, 0.25, length(vec2f(X / wide, (Y + 0.006) / (0.021 * size))) + 1.6 * curls);
      let west = max(-X - 0.45 * wide, 0.0);
      let trail = exp(-sqr((Y + 0.016 * size + 0.066 * size * (1.0 - exp(-west / (0.12 * size)))) / (0.0080 + 0.022 * west + fpe)))
        * smoothstep(0.0, 0.03, west) * exp(-west / (0.32 * size));
      let plume = exp(-sqr((X - 0.02) / (0.085 * size))) * exp(-sqr((Y + 0.050) / 0.022));
      c = mix(c, cloud, clamp01(plume * (0.7 + 1.5 * mot)) * 0.70);
      c = mix(c, vec3f(0.158, 0.158, 0.162), clamp01(max(hot, trail * 1.15) * (1.0 + 1.5 * fine)) * (0.58 + 0.30 * h.z) * select(0.62, 1.0, north));
    }
  }
  var arms = 0.0;
  if (oval < 1.3 && ge > 1.4) { arms = whorl(ovalV.xy, 0.0, vec2f(1.5, 3.2), 4, fpe * 3.2 / ovalV.z); }
  c = mix(c, vec3f(0.155, 0.066, 0.030) * (1.0 + 1.6 * arms), smoothstep(1.10, 0.65, barge + arms * 0.4) * 0.85);
  c = mix(c, vec3f(0.235, 0.170, 0.110), exp(-sqr((white - 1.18) / 0.20)) * 0.50);
  c = mix(c, cloud * (1.0 + 1.1 * arms), smoothstep(1.08, 0.80, white) * 0.92);
  c = mix(c, vec3f(0.215, 0.140, 0.080), spot.y * 0.65);
  c = mix(c, vec3f(0.512, 0.485, 0.412) * (1.0 + 0.6 * mot + 0.5 * curls), spot.x * 0.85);
  // Revival outbreak: dark turbulent columns with bright convective plumes.
  if (revFront > 0.0) {
    c = mix(c, vec3f(0.180, 0.090, 0.045), seb * revFront * smoothstep(-0.10, 0.10, mot) * 0.85);
    c = mix(c, cloud * 1.08, seb * revFront * smoothstep(0.10, 0.24, mot + fine * 0.4) * 0.80);
  }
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
      * (0.55 + 0.45 * smoothstep(-0.2, 0.2, mot));
    let jb = clamp(1.0 - fpe * 11.0, 0.0, 1.0);
    c = mix(c, vec3f(0.060, 0.042, 0.035), clamp01(scar * 1.2) * jb + sl9Band * 0.60 * jb);
  }

  // White ovals and Oval BA: a bright core inside a thin darker collar.
  let small = min(ba, pearl);
  if (small < 1.8 && ge > 1.4) {
    let rose = select(0.0, smoothstep(2005.75, 2006.15, year), ba < pearl);
    c = mix(c, vec3f(0.250, 0.205, 0.145), exp(-sqr((small - 1.17) / 0.16)) * 0.45);
    let core = mix(cloud * 0.98, mix(cloud * 0.96, vec3f(0.480, 0.275, 0.180), exp(-sqr((small - 0.62) / 0.24))), rose);
    c = mix(c, core * (1.0 + 1.1 * arms - 0.12 * small * small), smoothstep(1.08, 0.86, small + arms * 0.25));
  }
  // The Spot turns anticlockwise in about 4.5 days (Rogers 2008).
  if (ge < 1.75) {
    let spin = fract(t / 4.5) * TAU;
    arms = whorl(gx, spin, vec2f(1.9, 5.5), 5, fpe * 70.0);
    let hairs = whorl(gx, spin, vec2f(6.0, 20.0), 4, fpe * 260.0);
    c = mix(c, cloud * 0.97, exp(-sqr((ge - 1.32) / 0.20)) * 0.55);
    c = mix(c, vec3f(0.225, 0.130, 0.080), exp(-sqr((ge - 1.045) / 0.065)) * clamp01(0.45 + 2.0 * arms));
    let core = mix(vec3f(0.440, 0.255, 0.152), vec3f(0.352, 0.142, 0.072), smoothstep(0.95, 0.30, ge + arms * 0.9));
    c = mix(c, core * (1.0 + arms * 0.8 + hairs * 0.8), smoothstep(1.06, 0.92, ge + arms * 0.12));
  }
  // Closer still, small clouds pop up from the deck.
  if (fpa < 0.0003) {
    let puffs = fbmC(air * vec3f(420.0, 420.0, 900.0) + seed * 15.7, 3, fpa * 900.0) * smoothstep(0.7, 1.1, ge);
    c *= 1.0 + puffs * 0.55;
    c = mix(c, cloud * 1.06, smoothstep(0.08, 0.30, puffs + threads * 0.5) * 0.35);
  }
  return max(c, vec3f(0.0));
}
// Uranus and Neptune.
fn iceBands(p: vec3f, kind: u32, seed: f32, fp: f32, oct: i32, viewMu: f32, sunZ: f32) -> vec3f {
  let lat = asin(clamp(p.z, -1.0, 1.0));
  let lon = atan2(p.y, p.x);
  let t = U.misc.x;
  // Zonal wind profile: alternating east-west jets with bounded shear so noise
  // never aliases into pixel speckle even decades past J2000 (t = 9500+ days).
  var jetN = 7.0;
  var jetAmp = 0.08;
  var calm = 0.42;
  // Neptune drives the fastest winds in the solar system (up to 2100 km/h).
  // The jets shear the cloud tops into ~20 deg belts and zones; the methane
  // deck is thin, so the albedo contrast stays weak even though the velocity
  // shear across a belt edge is the largest of any planet.
  if (kind == 9u) { jetN = 16.0; jetAmp = 0.19; calm = 0.58; }
  let windPhase = sin(t * 0.015 + U.cam.w * 0.015) * jetAmp;
  let lonA = lon - sin(lat * jetN) * windPhase - t * 0.00035;
  let cl = cos(lat);
  let sph = vec3f(cos(lonA) * cl, sin(lonA) * cl, sin(lat));
  let fpe = fp * 1.5 / max(viewMu, 0.12);
  let turbLow = fbmL(sph * 2.8 + seed, 3, fpe * 2.8);
  let turb2 = fbmL(sph * 7.5 + seed * 1.7, 3, fpe * 7.5);
  let meso = fbmL(sph * vec3f(5.0, 5.0, 15.0) + seed * 2.3, 3, fpe * 15.0);
  let warp = fbmL(sph * 2.4 + seed * 1.9, 3, fpe * 2.4) - 0.5;
  let latW = lat + warp * 0.060 * calm + (turbLow - 0.5) * 0.055 * calm;
  let bands = jetN;
  let ph = latW * bands + 0.44 * sin(latW * bands * 0.52 + 1.7);
  // analytic band antialiasing: fade the stripe toward its mean where one pixel
  // spans an appreciable fraction of a cycle (planet limb / grazing view)
  let aa = clamp(1.0 - fpe * bands * 0.55, 0.0, 1.0);
  let s0 = sin(ph) * 0.5 + 0.5;
  let zone = smoothstep(0.16, 0.84, mix(0.5, s0, aa));
  var c: vec3f;
  if (kind == 8u) {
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
    // The band fade above is inflated by the grazing view factor, so it would
    // erase 20 deg belts well inside the limb. Bands get their own gentler
    // fade, and the large ovals a footprint fade of their own: they are 10x
    // coarser than a band cycle.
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
    var companion = 0.0;
    if (spA * spComp > 0.0) {
      let compG = exp(-sqr(length(vec2f(dlon(lon, sp.y + 0.64 * sp.z) / (0.87 * sp.z), (lat - sp.x - pole * 1.15 * sp.w) / (0.21 * sp.w)))));
      if (compG > 1e-4) {
        companion = compG * (0.55 + 0.45 * smoothstep(0.30, 0.72, fbmL(p * vec3f(9.0, 9.0, 34.0) + 5.0, 3, fpe * 34.0))) * spA * spComp;
      }
    }
    let cirrE = exp(-sqr(length(vec2f(dlon(lon, sp.y + 1.9 * sp.z) / (0.55 * sp.z), (lat - sp.x - pole * 0.8 * sp.w) / (0.16 * sp.w))))) * spA * spComp;
    // A broad southern dark belt makes the hemisphere readable at moderate
    // distance even when no discrete spot is in view.
    let southBelt = exp(-sqr((lat + 0.34) / 0.105));
    c = mix(c, vec3f(0.006, 0.018, 0.055), southBelt * 0.32 * aaS);
    c = mix(c, vec3f(0.0025, 0.008, 0.038), clamp01(ds * 1.08) * aaS);
    c = mix(c, c * 0.72 + vec3f(0.003, 0.006, 0.010), rimG * rim * 0.48 * aaS);
    c = mix(c, vec3f(0.46, 0.52, 0.60), clamp01((companion + cirrE * 0.7) * 0.92) * aaS);
    // small dark ovals in the temperate belts and bright white ovals between them
    if (aaS > 0.0) {
      for (var i = 0; i < 4; i++) {
        let h = hash33(vec3f(f32(i) * 5.7 + 1.0, 4.0, 2.0));
        let dv = length(vec2f(dlon(lonF, (h.x - 0.5) * TAU) / 0.075, (lat + 0.66 - (h.y - 0.5) * 0.10) / 0.028));
        c = mix(c, vec3f(0.018, 0.044, 0.118), clamp01(exp(-dv * dv)) * 0.34 * aaS);
      }
    }
    // Neptune's bright clouds track the solar cycle two years late (Chavez et
    // al. 2023): plentiful near maximum, almost gone around 2019-2022.
    let cloudAct = 0.25 + 0.85 * clamp(U.solar.z, 0.0, 1.2);
    if (aaS > 0.0) {
      for (var i = 0; i < 5; i++) {
        let h = hash33(vec3f(f32(i) * 7.3 + 2.0, 6.0, 1.0));
        let dv = length(vec2f(dlon(lonF, (h.x - 0.5) * TAU) / 0.085, (lat + 0.44 + (h.y - 0.5) * 0.11) / 0.026));
        c = mix(c, vec3f(0.380, 0.420, 0.470), clamp01(exp(-dv * dv)) * 0.42 * smoothstep(0.35, 0.70, h.z) * aaS * min(cloudAct, 1.0));
      }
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
  // smooth, but a flyby must reveal small eddies and filaments.
  let microMask = clamp(1.0 - fpe * 42.0, 0.0, 1.0);
  if (microMask > 0.0) {
    let micro = fbmC(sph * vec3f(13.0, 13.0, 48.0) + seed * 5.3, 4, fpe * 48.0);
    let micro2 = fbmC(sph * vec3f(27.0, 27.0, 86.0) + seed * 7.1, 3, fpe * 86.0);
    let micro3 = fbmC(sph * vec3f(55.0, 55.0, 170.0) + seed * 9.2, 3, fpe * 170.0);
    // The ice giants hide under a deep methane haze: at full strength this
    // layer covered a smooth Uranus with ripples as the camera closed in.
    let deck = select(0.05, 0.30, kind == 9u);
    c *= 1.0 + (micro * 0.24 + micro2 * 0.16 + micro3 * 0.11) * microMask * deck;
  }
  let fineAA = clamp(1.0 - fpe * 28.0, 0.0, 1.0);
  if (fineAA > 0.0) {
    let eddy = fbmL(sph * vec3f(5.5, 5.5, 24.0) + seed * 1.7, 3, fpe * 24.0);
    let eddyA = calm * fineAA * select(1.0, 0.25, kind == 8u);
    c = mix(c, c * 1.07 + vec3f(0.018, 0.013, 0.008), smoothstep(0.54, 0.82, eddy) * 0.22 * eddyA);
    c = mix(c, c * 0.94, smoothstep(0.32, 0.10, eddy) * 0.14 * eddyA);
  }
  // polar hoods
  let cap = smoothstep(1.12, 1.46, abs(lat));
  var capCol = mix(vec3f(0.40, 0.475, 0.555), vec3f(0.49, 0.53, 0.55), cap);
  var capA = 0.20;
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
  }
  return c;
}
@fragment fn fs(in: VS) -> FO {
  var o: FO;
  let b = B[in.id];
  let kind = kindOf(b);
  let rd = rayDir(in.p.xy);
  let rel = U.cam.xyz - b.c.xyz;
  let ro = w2b(b, rel) / b.e.xyz;
  let rdo = w2b(b, rd) / b.e.xyz;
  let A = dot(rdo, rdo);
  let Bq = 2.0 * dot(ro, rdo);
  let C = dot(ro, ro) - 1.0;
  let disc = Bq * Bq - 4.0 * A * C;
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
  var q = ro + rdo * t;
  if (disc < 0.0) { q = normalize(q); }
  let pobj = q * b.e.xyz;
  var nObj = normalize(q / b.e.xyz);
  let texP = nObj;
  let n = b2w(b, nObj);
  let hitW = b.c.xyz + b2w(b, pobj);
  let fp = max(t * 2.0 * U.fwd.w / U.scr.y / b.e.x, 1e-7) * exp2(2.5 * (1.0 - clamp(U.tone.z, 0.3, 1.0)));
  let closeDetail = smoothstep(0.040, 0.0025, fp);
  let oct = i32(clamp(f32(max(i32(U.misc.y), 2)) + 3.0 * closeDetail, 2.0, 8.0));
  let L = normalize(U.sun.xyz - hitW);
  let sunObj = w2b(b, L);
  // radial span of this pixel's shadow ray on the ring plane (uniform flow)
  let ringFp = select(0.0, min(fwidth(ringShadowRadius(b, pobj, sunObj)), 0.25), !RINGLESS && b.g.w > 0.0);
  let sunA = max(U.sun.w, 0.0006);
  let behind = select(0.0, 3.0 * b.e.x, pixel > 0.14);
  o.d = select(1e-9, depthOf(t + behind, rd), cover > 0.6);
  let ndl = dot(n, L);
  let mu0 = clamp(ndl, 0.0, 1.0);
  let mu = clamp(dot(n, -rd), 0.0, 1.0);
  let effOct = max(oct - select(0, 2, fp > 0.02), 2);
  let vObj = normalize(w2b(b, -rd));
  var alb = vec3f(0.5);
  var emis = vec3f(0.0);
  // Jupiter's eddies are wide: their field serves at three times the distance
  fieldOn = fieldReady(in.id, select(fp, fp * 0.3, kind == 6u));
  if (kind == 7u) {
    alb = saturnBands(texP, b.m0.w, fp, effOct, abs(dot(texP, vObj)));
    let latS = asin(clamp(texP.z, -1.0, 1.0));
    let winter = clamp(-sunObj.z * sign(latS) / 0.40, 0.0, 1.0);
    let blueBand = smoothstep(0.42, 0.85, abs(latS)) * (1.0 - smoothstep(1.28, 1.45, abs(latS)));
    let lumS = dot(alb, vec3f(0.30, 0.55, 0.15));
    alb = mix(alb, lumS * vec3f(0.66, 0.95, 1.45), winter * blueBand * 0.70);
    if (ndl < 0.0 && abs(abs(latS) - 1.355) < 0.16) {
      let alat = abs(latS);
      let lon = atan2(texP.y, texP.x);
      let oval = exp(-sqr((alat - 1.355) / 0.030));
      let wave = smoothstep(0.42, 0.88, fbm(vec3f(lon * 4.5 + U.cam.w * 0.06, alat * 16.0, b.m0.w), 3));
      emis = vec3f(0.24, 0.62, 0.85) * oval * wave * 0.045;
    }
  } else {
    // Saturn's rings light its night; those of the other giants hardly do
    nightOnly = nightIsBlack(b, ndl)
      && (b.g.z <= b.g.y * 1.2 || b.g.w * b.g.w * 0.31 * b.s.x * U.misc2.z < 0.0012);
    if (nightOnly) { alb = b.k.xyz * 0.45; } else {
      if (kind == 6u) { alb = jupiterBands(texP, b.m0.w, fp, effOct, abs(dot(texP, vObj))); }
      else { alb = iceBands(texP, kind, b.m0.w, fp, effOct, abs(dot(texP, vObj)), sunObj.z); }
    }
    if (kind == 6u && ndl < 0.0) {
      let lat = asin(clamp(texP.z, -1.0, 1.0));
      let alat = abs(lat);
      let lon = atan2(texP.y, texP.x);
      if (abs(alat - 1.32) < 0.28) {
        let oval = exp(-sqr((alat - 1.32) / 0.055));
        let wave = smoothstep(0.42, 0.84, fbm(vec3f(lon * 3.5 + U.cam.w * 0.06, alat * 12.0, b.m0.w), 3));
        emis = vec3f(0.22, 0.56, 1.0) * oval * wave * 0.070;
      }
      if (dot(texP, sunObj) < 0.05) {
        let zone = smoothstep(0.62, 0.85, alat) * select(0.55, 1.0, lat > 0.0) + 0.35 * exp(-sqr((alat - 0.30) / 0.06));
        let cellUV = vec2f(lon * max(cos(lat), 0.05), lat) / 0.035;
        let cell = floor(cellUV);
        let epoch = floor(U.cam.w / 90.0 + hash13(vec3f(cell, 5.0)));
        if (hash13(vec3f(cell, epoch + 2.0)) < zone * 0.05) {
          let h = hash13(vec3f(cell, epoch + 23.0));
          let d = length(cellUV - (cell + 0.3 + 0.4 * vec2f(h, fract(h * 5.7))));
          let beat = fract(U.cam.w * (0.25 + 0.4 * h) + h * 9.0);
          let flash = exp(-beat * 22.0) + 0.5 * exp(-abs(beat - 0.15) * 40.0);
          emis += vec3f(0.78, 0.86, 1.0) * flash * exp(-d * d * 50.0) * smoothstep(0.30, 0.12, d) * 0.65;
        }
      }
    } else if (kind == 9u && ndl < 0.0) {
      let alat = abs(asin(clamp(texP.z, -1.0, 1.0)));
      if (abs(alat - 1.09) < 0.36) {
        let lon = atan2(texP.y, texP.x);
        let oval = exp(-sqr((alat - 1.09) / 0.085));
        let wave = smoothstep(0.44, 0.86, fbm(vec3f(lon * 5.0 + U.cam.w * 0.05, alat * 14.0, b.m0.w), 3));
        emis = vec3f(0.18, 0.55, 1.0) * oval * wave * 0.040;
      }
    }
  }
  let debugFlags = i32(U.origin.w + 0.5);
  let termWidth = max(sunA, 0.065);
  let lightable = ndl > -termWidth;
  var ringT = 1.0;
  var col = vec3f(0.0);
  if (lightable) {
    var castShadow = vec3f(1.0);
    if ((debugFlags & 1) == 0) { castShadow = shadowCast(hitW + n * 0.0002, L, kind); }
    let shade0 = smoothstep(-termWidth, termWidth, ndl) * castShadow;
    if (!RINGLESS && b.g.w > 0.0) { ringT = ringShadow(b, pobj, sunObj, ringFp); }
    let ringResidual = mix(vec3f(0.075, 0.062, 0.045), vec3f(1.0), ringT);
    let shade = shade0 * ringResidual;
    var limbC = vec3f(0.58, 0.44, 0.30);
    // Jupiter's limb keeps its colour (Cassini, PIA04866): R, G and B fade together
    if (kind == 6u) { limbC = vec3f(0.50); }
    else if (kind == 7u) { limbC = vec3f(0.52, 0.56, 0.62); }
    else if (kind == 8u) { limbC = vec3f(0.56, 0.40, 0.28); }
    let limbMul = vec3f(1.0) - limbC * (1.0 - mu);
    col = alb * b.s.x * mu0 * shade * limbMul;
    let twi = smoothstep(-0.20, 0.01, ndl) * (1.0 - smoothstep(0.02, 0.32, ndl)) * shade;
    col += mix(alb, select(vec3f(1.0, 0.74, 0.48), vec3f(0.80, 0.76, 0.74), kind == 6u), 0.35) * b.s.x * twi * 0.10;
    if (b.g.x > 0.0 && kind != 6u) {
      let rim = pow(max(1.0 - mu, 1e-6), 3.8) * smoothstep(-0.18, 0.32, ndl);
      col += b.k.xyz * rim * b.s.x * 0.14 * shade;
      let term = exp(-sqr(ndl / 0.035)) * smoothstep(-0.10, 0.04, ndl);
      let termCol = select(vec3f(1.0, 0.34, 0.10), vec3f(0.42, 0.60, 1.0), kind == 8u || kind == 9u);
      col += termCol * term * 0.010 * b.s.x * shade;
    }
  }
  let night = smoothstep(0.18, -0.30, ndl);
  col += alb * vec3f(0.00055, 0.00065, 0.00085) * U.misc2.y * b.s.x * night;
  if (!RINGLESS && b.g.z > b.g.y * 1.2) {
    let ringAlbedo = clamp(b.g.w * b.g.w, 0.0, 1.0);
    let ringUp = select(-1.0, 1.0, sunObj.z >= 0.0);
    let face = smoothstep(-0.10, 0.55, nObj.z * ringUp)
      + (1.0 - smoothstep(-0.35, 0.35, nObj.z * ringUp)) * 0.20;
    let ringLit = 0.03 + 0.97 * abs(sunObj.z) / (abs(sunObj.z) + 0.16);
    let shadowFill = (1.0 - ringT) * smoothstep(-0.02, 0.06, ndl);
    let satLatVis = select(1.0, 0.25 + 0.75 * smoothstep(0.02, 0.38, abs(nObj.z)) * (1.0 - smoothstep(0.72, 0.96, abs(nObj.z))), kind == 7u);
    let shineTint = select(vec3f(0.90, 0.92, 0.96), vec3f(0.98, 0.93, 0.83), kind == 7u);
    col += alb * shineTint * b.s.x * ringAlbedo * (face * ringLit * satLatVis * 0.26 + shadowFill * 0.085);
  }
  if (ndl < 0.0) {
    col += emis * (1.0 - smoothstep(-0.12, 0.0, ndl)) * b.s.x;
  }
  col = select(vec3f(0.0), max(col, vec3f(0.0)), all(col == col));
  o.col = vec4f(col * cover, cover);
  return o;
}
`;

const W_BODY = W_BODY_COMMON + W_ROCKY_TABLES + W_SUN + W_SUN_SURFACE + /*wgsl*/`
// Polygonal cells: 1 on the borders between jittered-grid cells, 0 inside.
fn cellBorder(q: vec3f, width: f32) -> f32 {
  let base = floor(q);
  let f = q - base;
  var d1 = 9.0;
  var d2 = 9.0;
  for (var z = -1; z <= 1; z++) {
    for (var y = -1; y <= 1; y++) {
      for (var x = -1; x <= 1; x++) {
        let g = vec3f(f32(x), f32(y), f32(z));
        let v = g + 0.15 + 0.7 * hash33(base + g) - f;
        let d = dot(v, v);
        if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
      }
    }
  }
  return smoothstep(width, 0.0, sqrt(d2) - sqrt(d1));
}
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

// Mars' classical albedo features: dark terrain, bright dust, Hellas, Argyre.
fn marsRegions(p: vec3f, fp: f32) -> vec4f {
  // ragged feature outlines
  let wp = normalize(p + (vec3f(fbmL(p * 5.0 + 3.0, 4, fp * 5.0), fbmL(p * 5.0 + 19.0, 4, fp * 5.0), fbmL(p * 5.0 + 37.0, 4, fp * 5.0)) - 0.5) * 0.30);
  let wpLat = asin(clamp(wp.z, -1.0, 1.0));
  let wpLon = atan2(wp.y, wp.x);
  let wpCell = regionCellIdx(wpLat, wpLon);
  var dark = 0.0;
  var dMask = MARS_DARK_GRID[wpCell];
  if (dMask != 0u) {
    let rag = fbmC(p * 15.0 + 8.0, 4, fp * 15.0);
    loop {
      if (dMask == 0u) { break; }
      let i = countTrailingZeros(dMask);
      dMask &= dMask - 1u;
      var k = 0.92;
      if (i == 0u) { k = 1.15; } else if (i == 13u) { k = 0.45; } else if (i == 11u || i == 12u) { k = 0.6; }
      dark = max(dark, smoothstep(1.45, 0.50, geoRegionFast(wpLat, wpLon, MARS_DARK[i]) + rag * 0.75) * k);
    }
  }
  var bright = 0.0;
  var bMask = MARS_BRIGHT_GRID[wpCell];
  loop {
    if (bMask == 0u) { break; }
    let i = countTrailingZeros(bMask);
    bMask &= bMask - 1u;
    bright = max(bright, smoothstep(1.35, 0.45, geoRegionFast(wpLat, wpLon, MARS_BRIGHT[i])));
  }
  let hellas = smoothstep(1.12, 0.72, geoRegionFast(wpLat, wpLon, MARS_HELLAS));
  let argyre = smoothstep(1.15, 0.65, geoRegionFast(wpLat, wpLon, MARS_ARGYRE));
  return vec4f(dark, bright, hellas, argyre);
}
// Lunar maria: smooth-union distance to the lava regions and their darkness.
fn moonSea(lat: f32, lon: f32) -> vec2f {
  var sumE = 0.0;
  var sumW = 0.0;
  var m = MOON_MARIA_GRID[regionCellIdx(lat, lon)];
  while (m != 0u) {
    let i = countTrailingZeros(m);
    m &= m - 1u;
    let e = exp(-6.0 * geoRegionFast(lat, lon, MOON_MARIA[i]));
    sumE += e;
    sumW += e * MOON_MARIA_W[i];
  }
  if (sumE <= 1e-5) { return vec2f(2.5, 0.0); }
  return vec2f(-log(sumE) / 6.0, sumW / sumE);
}
fn moonWarp(p: vec3f, fp: f32) -> vec3f {
  return vec3f(fbmL(p * 8.0 + 3.0, 4, fp * 8.0), fbmL(p * 8.0 + 19.0, 4, fp * 8.0), fbmL(p * 8.0 + 37.0, 4, fp * 8.0)) - 0.5;
}
// Baked layers of the Moon and Mars, all at the ground point.
fn fieldTexel(kind: u32, layer: u32, p: vec3f, seed: f32) -> vec4f {
  if (kind == 4u) {
    if (layer == 0u) {
      let wp = normalize(p + moonWarp(p, 0.0) * 0.15);
      return vec4f(moonSea(asin(clamp(wp.z, -1.0, 1.0)), atan2(wp.y, wp.x)), lowOctaves(p * 9.0 + 5.0, 3), lowOctaves(p * 30.0 + 8.0, 2));
    }
    if (layer == 1u) {
      return vec4f(lowOctaves(p * 3.2 + seed, 5), lowOctaves(p * 13.0 + 4.0, 3), lowOctaves(p * 6.0 + 23.0, 4), lowOctaves(p * 8.0 + 2.0, 4));
    }
    return vec4f(moonWarp(p, 0.0), lowOctaves(p * 34.0 + 11.0, 2));
  }
  if (layer == 0u) { return marsRegions(p, 0.0); }
  if (layer == 1u) {
    return vec4f(lowOctaves(p * 3.2 + seed, 5), lowOctaves(p * 11.0 + 5.0, 3), lowOctaves(p * 38.0 + 9.0, 2), lowOctaves(p * 31.0 + 3.0, 2));
  }
  if (layer == 2u) {
    return vec4f(vec3f(fbm(p * 6.0, 2), fbm(p * 6.0 + 9.0, 2), fbm(p * 6.0 + 19.0, 2)) - 0.5, lowOctaves(p * 7.0 + 14.0, 4));
  }
  return vec4f(marsCanyonWarp(p, 0.0), lowOctaves(p * vec3f(17.0, 17.0, 40.0) + seed * 4.0, 2));
}
fn marsCanyonWarp(p: vec3f, fp: f32) -> vec3f {
  return vec3f(fbmL(p * 24.0 + 2.0, 3, fp * 24.0), fbmL(p * 24.0 + 12.0, 3, fp * 24.0), fbmL(p * 24.0 + 22.0, 3, fp * 24.0)) - 0.5;
}
fn surf(p: vec3f, vObj: vec3f, sunObj: vec3f, kind: u32, seed: f32, fp: f32, oct: i32) -> Surf {
  var s: Surf;
  s.alb = vec3f(0.5); s.emis = vec3f(0.0); s.bump = vec3f(0.0); s.spec = 0.0; s.cloud = 0.0; s.rough = 0.5; s.ao = 1.0;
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
      let r = IO_RINGS_OPT[i];
      let d = length(pw - r.xyz) * r.w;
      if (d < 1.6) {
        let ring = exp(-sqr((d - 0.90) / 0.22)) + 0.25 * smoothstep(0.9, 0.2, d);
        let red = IO_RINGS_RED[i] < 1.5;
        alb = mix(alb, select(vec3f(0.84, 0.82, 0.74), vec3f(0.52, 0.15, 0.05), red),
          clamp01(ring) * select(0.70, 0.85 * smoothstep(0.30, 0.62, n2), red));
      }
    }
    // Paterae: the catalogued volcanoes (dark caldera floors, flow fields
    // around the effusive ones like Amirani and Masubi) plus the hundreds of
    // smaller unnamed ones as a noise field.
    let patField = fbmL(pw * 17.0 + vec3f(3.7, 9.1, 2.4), max(oct - 1, 2), fp * 17.0);
    var flowReady = false;
    var flowN = 0.0;
    var dark = smoothstep(0.625, 0.685, patField);
    var hot = smoothstep(0.74, 0.80, patField) * 0.25;
    for (var i = 0; i < 24; i++) {
      let v = IO_VENTS_OPT[i];
      let d = length(pw - v.xyz) * v.w;
      if (d < 3.5) {
        if (!flowReady) {
          flowN = fbmL(pw * 40.0 + 5.3, max(oct - 2, 2), fp * 40.0);
          flowReady = true;
        }
        let w = IO_VENTS_W[i];
        let caldera = smoothstep(1.15, 0.75, d + (flowN - 0.5) * 0.5);
        let flows = smoothstep(3.2, 1.0, d + (flowN - 0.5) * 2.2) * smoothstep(0.52, 0.66, flowN) * w;
        dark = max(dark, max(caldera, flows * 0.8));
        // the glowing part is the active lava: a crusted lake edge or a
        // fresh flow front, a fraction of the caldera
        let lava = smoothstep(0.62, 0.78, flowN) * caldera + flows * smoothstep(0.70, 0.80, flowN);
        hot += lava * w * 2.2;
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
      let ax = normalize(h * 2.0 - 1.0);
      let d = dot(pw, ax) + (h.x - 0.5) * 0.85;
      let wk = mix(0.0025, 0.014, h.y * h.y);
      let wEff = max(wk, wL);
      if (abs(d) > wEff * 5.0) { continue; }
      let h2 = hash33(vec3f(fk * 9.71, seed + 4.0, fk * 1.93));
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
    // Geography from the New Horizons map (IAU lat/lon, east positive).
    let lat = asin(clamp(p.z, -1.0, 1.0));
    let lon = atan2(p.y, p.x);
    let cl = cos(lat);
    let n = fbmL(p * 5.0 + seed, oct, fp * 5.0);
    let n2 = fbmL(p * 15.0 + 21.0, max(oct - 1, 3), fp * 15.0);
    let rag = (fbmL(p * 7.0 + 3.0, 3, fp * 7.0) - 0.5) * 0.22 + (fbmL(p * 24.0 + 11.0, 3, fp * 24.0) - 0.5) * 0.10;
    // Sputnik Planitia, the western lobe of the heart: a teardrop of nitrogen
    // ice from 12 S to 49 N around 176 E. dW > 0 inside, in radians.
    let u = dlon(lon, radians(176.0)) * cl;
    let v = lat - 0.349;
    let t = clamp01((v + 0.56) / 1.06);
    let uw = u + (t - 0.6) * 0.10;
    let halfW = 0.648 * pow(max(t, 1e-4), 0.7) * pow(max(1.0 - t, 1e-4), 0.45);
    let dW = halfW - abs(uw) - max(-v - 0.56, 0.0) - max(v - 0.50, 0.0) + rag * 0.95;
    let sputnik = smoothstep(-0.012, 0.020, dW);
    // eastern lobe: bright frost over rough uplands, with a diffuse border
    let ue = dlon(lon, radians(200.0)) * cl;
    let dE = length(vec2f(ue / 0.33, (lat - 0.12 - ue * 0.35) / 0.40)) + rag * 2.2;
    let lobeE = smoothstep(1.15, 0.50, dE) * (1.0 - sputnik);
    // Belton Regio ("the whale"): tholin-dark belt from 20 E to the shore of
    // Sputnik, then the smaller equatorial maculae on the far side.
    let xb = dlon(lon, radians(90.0));
    let whale = smoothstep(0.05, -0.05, abs(lat + 0.07 - 0.07 * sin(xb * 2.1)) - 0.20 - 0.06 * cos(xb * 1.6) + rag * 0.9)
      * smoothstep(1.26, 1.12, abs(xb) + rag);
    let far = smoothstep(1.25, 1.05, abs(dlon(lon, radians(280.0))));
    let maculae = far * smoothstep(0.50, 0.60, fbmL(p * 3.6 + 7.0, 3, fp * 3.6)) * smoothstep(0.24, 0.10, abs(lat + 0.08) + rag * 0.5);
    let krun = smoothstep(1.1, 0.7, length(vec2f(dlon(lon, radians(196.0)) * cl / 0.16, (lat + 0.33) / 0.10)) + rag * 2.0);
    let dark = max(whale, max(maculae, krun)) * (0.62 + 0.76 * n2) * (0.86 + 0.30 * n) * (1.0 - sputnik) * (1.0 - lobeE * 0.8);
    let rock = 1.0 - sputnik;
    var c = zeroCrater();
    if (rock > 0.0) { c = craters3(p, seed, fp, 0.55, 0.80, 0.80); }
    let ridgeP = ridged(p * 16.0 + seed, max(oct - 1, 2), fp * 16.0);
    // water-ice mountains (al-Idrisi, Hillary, Tenzing) jammed on the western shore
    let mount = smoothstep(0.085, 0.02, abs(dW + 0.045)) * smoothstep(0.0, -0.10, uw) * rock;
    var relief = vec3f(0.0);
    if (rock > 0.0 && fp < 0.03) {
      let f = mix(16.0, 34.0, step(0.05, mount));
      let eps = max(fp * 1.4, 0.0018);
      let r0 = ridged(p * f + seed, 2, fp * f);
      let rX = ridged((p + vec3f(eps, 0.0, 0.0)) * f + seed, 2, fp * f);
      let rY = ridged((p + vec3f(0.0, eps, 0.0)) * f + seed, 2, fp * f);
      let rZ = ridged((p + vec3f(0.0, 0.0, eps)) * f + seed, 2, fp * f);
      relief = vec3f(rX - r0, rY - r0, rZ - r0) * ((0.010 + 0.016 * mount) / eps);
    }
    // Burney, the 296 km basin north of the whale
    let burney = namedBasin(p, 45.7, 133.8, 7.1, 0.22, 0.0);
    s.bump = (c.g * 0.62 + relief * 1.5 + burney.xyz) * rock;
    // tan mid-latitudes, a yellowish methane cap in the north, dull south
    s.alb = mix(vec3f(0.34, 0.260, 0.195), vec3f(0.55, 0.455, 0.36), smoothstep(0.34, 0.66, n * 0.55 + n2 * 0.45));
    s.alb = mix(s.alb, vec3f(0.60, 0.51, 0.36), smoothstep(0.80, 1.20, lat + rag * 0.8) * 0.75);
    s.alb = mix(s.alb, vec3f(0.40, 0.31, 0.24), smoothstep(-0.45, -0.90, lat) * 0.6);
    s.alb = mix(s.alb, vec3f(0.33, 0.24, 0.18), smoothstep(0.62, 0.86, ridgeP) * 0.30);
    // a rusty fringe, then the nearly black tholin floor
    s.alb = mix(s.alb, vec3f(0.34, 0.170, 0.095), smoothstep(0.0, 0.5, dark) * 0.85);
    s.alb = mix(s.alb, vec3f(0.095, 0.042, 0.028), smoothstep(0.35, 1.0, dark) * 0.90);
    s.alb = mix(s.alb, vec3f(0.82, 0.76, 0.66), lobeE * clamp01(0.74 + 1.5 * (n2 - 0.5)));
    s.alb = mix(s.alb, vec3f(0.70, 0.66, 0.60), mount * 0.55);
    // frost on crater rims, fresh ice on the crests of the uplands
    s.alb *= 1.0 + (0.45 * c.h + 0.34 * (n2 - 0.5)) * rock;
    if (sputnik > 0.0) {
      // convection cells 20-40 km wide, outlined by darker troughs, and a
      // slightly duller, thinner margin
      let cellFp = fp * 38.0;
      var trough = 0.0;
      if (cellFp < 0.26) { trough = cellBorder(p * 38.0 + (rag * 1.5), max(0.10, cellFp * 1.5)) * smoothstep(0.26, 0.09, cellFp); }
      let flow = fbmL(p * vec3f(9.0, 9.0, 5.0) + 31.0, 3, fp * 9.0);
      let ice = vec3f(0.84, 0.785, 0.685) * (0.84 + 0.16 * smoothstep(0.0, 0.16, dW))
        * (1.0 + 0.36 * (flow - 0.5) - 0.17 * trough);
      s.alb = mix(s.alb, ice, sputnik * 0.97);
    }
    return s;
  }
  if (kind == 5u) {
    let lat = asin(clamp(p.z, -1.0, 1.0));
    let n = fbmLF(F1.x, 5, p * 3.2 + seed, oct, fp * 3.2);
    let n2 = fbmLF(F1.y, 3, p * 11.0 + 5.0, max(oct - 1, 2), fp * 11.0);
    let n3 = fbmLF(F1.z, 2, p * 38.0 + 9.0, max(oct - 2, 2), fp * 38.0);
    var regions: vec4f;
    if (fieldOn) { regions = F0; } else { regions = marsRegions(p, fp); }
    let dark = regions.x;
    let bright = regions.y;
    let hellas = regions.z;
    let argyre = regions.w;

    var alb = mix(vec3f(0.400, 0.150, 0.060), vec3f(0.500, 0.215, 0.085), smoothstep(0.32, 0.70, n * 0.7 + n2 * 0.3));
    alb = mix(alb, vec3f(0.600, 0.285, 0.115), bright * 0.80);
    let darkTone = mix(vec3f(0.115, 0.062, 0.044), vec3f(0.190, 0.090, 0.052), n3);
    alb = mix(alb, darkTone, clamp01(dark * (0.78 + 0.55 * (n2 - 0.5) + 0.2)) * 0.88);
    alb = mix(alb, vec3f(0.640, 0.390, 0.215), hellas * 0.85);
    alb = mix(alb, vec3f(0.585, 0.350, 0.200), argyre * 0.70);

    // Valles Marineris: 4000 km of canyon from Noctis Labyrinthus to Chryse.
    var vmBump = vec3f(0.0);
    if (dot(p, MARS_VM_CENTER) > 0.58) {
      var vm = 10.0;
      var va = MARS_VM_PTS[0];
      var vmWarp: vec3f;
      if (fieldOn) { vmWarp = F3.xyz; } else { vmWarp = marsCanyonWarp(p, fp); }
      let vp = normalize(p + vmWarp * 0.05);
      for (var i = 1; i < 7; i++) {
        let vb = MARS_VM_PTS[i];
        vm = min(vm, geoSegment(vp, va, vb));
        va = vb;
      }
      let vmW = max(0.021, fp * 0.8);
      // a flat floor between steep, ragged walls; from afar it is a soft dark line
      let vmX = (vm + (n3 - 0.5) * 0.010 * smoothstep(0.012, 0.003, fp)) / vmW;
      let vmNear = smoothstep(0.010, 0.003, fp);
      let trough = 1.0 - smoothstep(0.62, 1.05, vmX);
      let canyon = mix(exp(-sqr(vmX)), trough, vmNear);
      let wall = mix(canyon, 4.0 * trough * (1.0 - trough), vmNear);
      alb = mix(alb, vec3f(0.220, 0.092, 0.048), canyon * clamp01(0.30 + 0.70 * n3) * 0.80);
      alb *= 1.0 - 0.46 * vmNear * exp(-sqr((vmX - 0.80) / 0.13));
      alb *= 1.0 + 0.16 * vmNear * exp(-sqr((vmX - 1.10) / 0.10));
      let northDir = normalize(vec3f(-p.x * p.z, -p.y * p.z, 1.0 - p.z * p.z) + vec3f(1e-6));
      vmBump = northDir * (wall * sign(dot(vp - geoDir(-10.0, -70.0), northDir)) * 0.9);
    }

    // The four great Tharsis shields and Elysium Mons.
    var shield = vec3f(0.0);
    for (var i = 0; i < 5; i++) {
      let c0 = MARS_VOLC[i].xyz;
      let d = length(p - c0) * MARS_VOLC[i].w;
      if (d < 1.8) {
        alb = mix(alb, vec3f(0.330, 0.140, 0.065), smoothstep(1.25, 0.35, d) * 0.38);
        alb = mix(alb, vec3f(0.620, 0.330, 0.160), exp(-sqr((d - 1.2) / 0.28)) * 0.20);
        alb = mix(alb, vec3f(0.120, 0.055, 0.036), smoothstep(0.22, 0.10, d) * 0.55);
        shield += normalize(p - c0 * dot(p, c0) + vec3f(1e-6)) * smoothstep(1.3, 0.8, d) * smoothstep(0.15, 0.7, d) * 0.55;
      }
    }

    var cp: vec3f;
    if (fieldOn) { cp = normalize(p + F2.xyz * 0.035); } else { cp = warpP(p, 6.0, 0.035); }
    let c = craters3(cp, seed, fp, 1.0, 0.52, 0.25);
    var microC = zeroCrater();
    if (oct > 4 && fp < 0.022) {
      microC = craters(p, 100.0, seed + 37.0, fp);
      microC.h *= smoothstep(0.022, 0.010, fp);
      microC.g *= smoothstep(0.022, 0.010, fp);
    }
    // Craters keep coming at every size: below a few km their cumulative count
    // grows about as D^-2 (Hartmann 2005), so from low orbit even the young
    // plains are pocked by bowls of 1-10 km. One octave of cells three times
    // smaller, from a footprint of a couple of km. Their walls keep slopes of
    // 10-20 degrees (depth/diameter ~0.1 for degraded simple craters, Garvin
    // et al. 2003), and dark basaltic sand collects on their floors.
    var tinyC = zeroCrater();
    if (oct > 4 && fp < 0.0072) {
      tinyC = craters(p, 300.0, seed + 53.0, fp);
      let tf = smoothstep(0.0072, 0.0030, fp);
      tinyC.h *= tf;
      tinyC.g *= tf;
    }
    // The southern highlands are heavily cratered, the northern plains smooth.
    let highland = smoothstep(-0.05, 0.30, -lat + (n - 0.5) * 0.5 + 0.08);
    let craterW = mix(0.30, 1.0, highland) * (1.0 - bright * 0.4);
    let tinyW = mix(0.55, 1.0, highland) * (1.0 - bright * 0.3);
    var rockB = vec3f(0.0);
    if (fp < 0.022 && dot(p, sunObj) >= -0.64) {
      let eps = max(fp * 1.4, 0.0018);
      let r4 = ridgedStep(p * 24.0 + seed, eps * 24.0, max(oct - 1, 2), 3, fp * 24.0);
      rockB = (r4.yzw - r4.x) * (0.008 * smoothstep(0.022, 0.005, fp) / eps);
    }
    s.bump = c.g * 0.85 * craterW + microC.g * 0.80 * craterW + tinyC.g * 1.4 * tinyW + rockB + vmBump + shield;

    let regolith = fbmL(p * 360.0 + seed * 2.0, 3, fp * 340.0);
    let streaksM = fbmLF(F3.w, 2, p * vec3f(17.0, 17.0, 40.0) + seed * 4.0, 3, fp * 40.0);
    alb *= 1.0 + 0.20 * (c.h) * craterW + 0.25 * microC.h * craterW + 0.45 * tinyC.h * tinyW;
    alb *= 0.90 + 0.20 * regolith;
    alb *= 0.88 + 0.24 * streaksM;
    alb *= 0.86 + 0.28 * n3;
    alb *= clamp(1.0 + fbmCF(F2.w, 4, p * 7.0 + 14.0, 5, fp * 7.0) * 0.34 + fbmCF(F1.w, 2, p * 31.0 + 3.0, 4, fp * 31.0) * 0.28, 0.65, 1.45);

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
    let n = fbmLF(F1.x, 5, p * 3.2 + seed, oct, fp * 3.2);
    let n2 = fbmLF(F1.y, 3, p * 13.0 + 4.0, max(oct - 1, 2), fp * 13.0);
    var wv: vec3f;
    if (fieldOn) { wv = F2.xyz; } else { wv = moonWarp(p, fp); }
    let wp = normalize(p + wv * 0.15);
    let wpLat = asin(clamp(wp.z, -1.0, 1.0));
    let wpLon = atan2(wp.y, wp.x);
    // Lava filled the low ground between overlapping basins: the regions join
    // by a smooth union, and one ragged shoreline runs around the whole sea.
    var sea: vec2f;
    if (fieldOn) { sea = F0.xy; } else { sea = moonSea(wpLat, wpLon); }
    var mare = 0.0;
    if (sea.x < 1.9) {
      let shore = fbmCF(F0.z, 3, p * 9.0 + 5.0, 3, fp * 9.0) * 0.55 + fbmCF(F0.w, 2, p * 30.0 + 8.0, 4, fp * 30.0) * 0.40;
      mare = smoothstep(1.17, 0.85, sea.x + shore) * sea.y;
    }
    let spa = smoothstep(1.25, 0.55, geoDist(wp, -53.0, -169.0, 36.0));
    var alb = mix(vec3f(0.150, 0.144, 0.134), vec3f(0.222, 0.214, 0.200), smoothstep(0.30, 0.70, n * 0.6 + n2 * 0.4));
    alb *= 1.0 - 0.22 * spa;
    // Flows of different age and titanium content: a patchwork of slightly
    // darker and lighter basalts, barely bluer in Tranquillitatis.
    let flows = smoothstep(0.42, 0.58, fbmLF(F1.z, 4, p * 6.0 + 23.0, 4, fp * 6.0));
    let basalt = mix(vec3f(0.077, 0.074, 0.070), vec3f(0.0690, 0.0680, 0.0672), smoothstep(1.4, 0.6, geoDist(wp, 7.0, 31.0, 14.0)));
    alb = mix(alb, basalt * (0.80 + 0.26 * flows + 0.24 * n2), mare * 0.96);

    let c = craters3(p, seed, fp, 0.95, 0.80, 0.70);
    var basin = zeroCrater();
    if (fp < 0.54) { basin = craters(p, 3.6, seed + 21.0, fp); }
    var microC = zeroCrater();
    if (fp < 0.026) {
      microC = craters(p, 72.0, seed + 31.0, fp);
      let mf = smoothstep(0.026, 0.012, fp);
      microC.h *= mf;
      microC.a *= mf;
      microC.g *= mf;
    }
    let regolith = fbmL(p * 340.0 + seed, 3, fp * 330.0);
    var rockL = vec3f(0.0);
    if (fp < 0.025) {
      let eps = max(fp * 1.4, 0.0018);
      let r4 = ridgedStep(p * 28.0 + seed, eps * 28.0, max(oct - 1, 2), 2, fp * 28.0);
      rockL = (r4.yzw - r4.x) * (0.009 * smoothstep(0.025, 0.010, fp) / eps);
    }
    // Lava flooded the old craters: the maria are visibly smoother.
    let rough = 1.0 - 0.70 * mare;
    s.bump = (c.g * 1.25 + basin.g * 0.95) * rough + microC.g * 0.75 * (1.0 - 0.35 * mare) + rockL * rough;
    alb *= 1.0 + (0.34 * c.h + 0.16 * basin.h) * rough + 0.14 * microC.h;
    alb *= 0.90 + 0.20 * regolith;
    alb += (vec3f(0.050) * c.a + vec3f(0.026) * basin.a) * rough;

    // Named craters: Tycho, Copernicus, Kepler, Aristarchus, Proclus,
    // Langrenus, Giordano Bruno.
    for (var i = 0; i < 7; i++) {
      let y = MOON_YOUNG[i];
      let rk = MOON_YOUNG_RK[i];
      let r = rayCrater(p, y.xyz, y.w, rk.x, f32(i) * 7.3, fp) * select(1.0, 1.7, i == 0);
      alb = max(alb + vec3f(rk.y) * r, vec3f(0.035));
    }
    // multi-scale albedo mottling: old ejecta blankets and fresh small craters
    let mot1 = fbmCF(F1.w, 4, p * 8.0 + 2.0, 5, fp * 8.0);
    let mot2 = fbmCF(F2.w, 2, p * 34.0 + 11.0, 4, fp * 34.0);
    alb *= clamp(1.0 + mot1 * 0.62 + mot2 * 0.46, 0.55, 1.6);
    // fresh small craters: round bright splashes, not thresholded noise
    alb += vec3f(0.10) * max(microC.a, 0.0) * (1.0 - mare * 0.6);
    // dark flooded floors of Plato and Grimaldi
    let dfloor = max(smoothstep(1.1, 0.85, geoDist(p, 51.6, -9.4, 1.7)), smoothstep(1.1, 0.8, geoDist(p, -5.4, -68.4, 2.9)));
    alb = mix(alb, vec3f(0.060, 0.059, 0.058), dfloor * 0.90);
    s.alb = alb; return s;
  }
  if (kind == 14u) {
    // Callisto: very dark, saturated with craters whose icy rims sparkle, and
    // the concentric rings of the Valhalla and Asgard impact basins.
    let n = fbmL(p * 4.0 + seed, oct, fp * 4.0);
    let cp = warpP(p, 6.0, 0.035);
    let c = craters3(cp, seed, fp, 1.0, 0.62, 0.31);
    s.bump = c.g * 0.80;
    var alb = mix(vec3f(0.075, 0.063, 0.051), vec3f(0.140, 0.120, 0.100), smoothstep(0.28, 0.72, n));
    alb *= 0.85 + 0.30 * c.h;
    let wp = normalize(p + (vec3f(fbmL(p * 9.0, 3, fp * 9.0), fbmL(p * 9.0 + 9.0, 3, fp * 9.0), fbmL(p * 9.0 + 17.0, 3, fp * 9.0)) - 0.5) * 0.24);
    let vd = geoDist(wp, 15.0, -56.0, 45.0);
    let rings = pow(0.5 + 0.5 * cos(vd * 44.0), 5.0) * smoothstep(1.0, 0.35, vd) * smoothstep(0.16, 0.26, vd) * clamp(1.0 - fp * 14.0, 0.0, 1.0);
    var ringTerm = smoothstep(0.34, 0.08, vd) * (0.30 + 0.60 * n);
    if (rings > 0.0) { ringTerm += rings * 0.26 * smoothstep(0.40, 0.65, fbmL(p * 13.0 + 3.0, 3, fp * 13.0)); }
    alb = mix(alb, vec3f(0.30, 0.27, 0.23), ringTerm);
    let ad = geoDist(wp, 32.0, -140.0, 20.0);
    alb = mix(alb, vec3f(0.27, 0.245, 0.21), smoothstep(0.40, 0.14, ad) * 0.85);
    // bright frost on the crater rims, broken by a noise that fades to its mean:
    // a narrow threshold on it alone drew the noise grid as square patches
    let frostN = fbmL(cp * 26.0 + 5.0, 4, fp * 26.0);
    let frost = 0.75 * smoothstep(-0.01, 0.13, c.h) * smoothstep(0.40, 0.68, frostN) + 0.30 * smoothstep(0.56, 0.86, frostN);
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
    var rockA = vec3f(0.0);
    if (fp < 0.022) {
      let ridgeA = ridged(p * 24.0 + seed, 3, fp * 24.0);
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
      for (var i = 0; i < 5; i++) {
        let bd = CERES_BASINS[i];
        bump += namedBasin(p, bd.x, bd.y, bd.z, bd.w, 0.0).xyz;
      }
      // Haulani: bright, bluish ejecta (fresh material)
      alb += vec3f(0.12, 0.14, 0.17) * clamp01(rayCrater(p, geoDir(5.8, 10.8), radians(2.1), 0.30, 3.0, fp));
      // Occator: Cerealia Facula in the central pit, Vinalia to the east
      let cer = exp(-sqr(geoDist(p, 19.9, 239.3, 0.85)));
      let vinE = exp(-sqr(geoRegion(p, vec4f(20.4, 242.6, 1.6, 0.9))));
      var vin = 0.0;
      if (vinE > 1e-4) { vin = vinE * (0.55 + 0.45 * fbmL(p * 160.0, 3, fp * 160.0)); }
      alb = mix(alb, vec3f(0.82, 0.82, 0.80), clamp01(cer * 1.3 + vin * 0.55));
      // Ahuna Mons: a 4 km dome with bright salt streaks down its flanks
      let ahD = geoDist(p, -10.48, 316.2, 0.55);
      let ah = exp(-ahD * ahD);
      bump += normalize(p - geoDir(-10.48, 316.2) + vec3f(1e-6)) * (2.0 * ahD * ah) * 0.25;
      if (ah > 1e-4) {
        alb = mix(alb, vec3f(0.55, 0.55, 0.54), ah * smoothstep(0.45, 0.75, fbmL(p * 120.0 + 5.0, 3, fp * 120.0)) * 0.8);
      }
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
    let calW = smoothstep(1.18, 0.74, caloris) * 0.55;
    if (calW > 0.0) {
      alb = mix(alb, vec3f(0.46, 0.38, 0.29) * (0.80 + 0.40 * fbmL(wp * 12.0, 4, fp * 12.0)), calW);
    }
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

/** The great impacts of an irregular body: the same for every step of a march. */
struct ShapeBasins { at: array<vec4f, 4>, depth: vec4f }; // centre and radius; depth
fn shapeBasins(seed: f32) -> ShapeBasins {
  var s: ShapeBasins;
  for (var i = 0; i < 4; i++) {
    let h = hash33(vec3f(seed * 7.13, f32(i) * 3.71 + 0.5, 1.37));
    s.at[i] = vec4f(normalize(h * 2.0 - 1.0 + vec3f(0.001, 0.002, 0.003)), 0.42 + 0.48 * h.x);
    s.depth[i] = 0.55 + 0.45 * h.y;
  }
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
fn bodyShape(d: vec3f, basins: ShapeBasins, seed: f32, amp: f32) -> f32 {
  let o = vec3f(seed * 1.71, seed * 2.33, seed * 0.93);
  let lobes = vnoise(d * 1.55 + o) * 0.55 + vnoise(d * 3.2 + o.yzx + 5.0) * 0.30 + vnoise(d * 6.6 + o.zxy + 11.0) * 0.15;
  var basin = 0.0;
  var rim = 0.0;
  for (var i = 0; i < 4; i++) {
    let x = length(d - basins.at[i].xyz) / basins.at[i].w;
    let bowl = max(1.0 - x * x, 0.0);
    // a union without a crease: max() drew a straight edge where two basins meet
    basin += bowl * bowl * basins.depth[i] * (1.0 - basin);
    rim += exp(-sqr((x - 1.0) / 0.16)) * basins.depth[i] * (1.0 - rim);
  }
  return min(1.0 - amp * (0.12 + 0.62 * lobes + 0.70 * basin - 0.10 * rim), 0.9995);
}

@fragment fn fs(in: VS) -> FO {
  var o: FO;
  let b = B[in.id];
  let kind = kindOf(b);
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
  if (t <= 0.0 || t > occluderDistance(rd)) { discard; }
  let fp0 = max(t * 2.0 * U.fwd.w / U.scr.y / b.e.x, 1e-7);
  // Irregular bodies carry their relief amplitude in s.w (ringed worlds use
  // that slot for the ring seed, so it is only read when there is no ring).
  let amp = select(b.s.w, 0.0, REGULAR || b.g.z > 0.0);
  let irregular = amp > 0.0 && pixel < 0.25;
  var q = ro + rdo * t;
  if (disc < 0.0) { q = normalize(q); }
  var shapeDir = normalize(q);
  var basins: ShapeBasins;
  if (irregular) {
    basins = shapeBasins(b.m0.w);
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
      let h = l - bodyShape(qq / l, basins, b.m0.w, amp);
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
    let p0 = shapeDir * bodyShape(shapeDir, basins, b.m0.w, amp);
    let p1 = d1 * bodyShape(d1, basins, b.m0.w, amp);
    let p2 = d2 * bodyShape(d2, basins, b.m0.w, amp);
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
  // radial span of this pixel's shadow ray on the ring plane (uniform flow)
  let ringFp = select(0.0, min(fwidth(ringShadowRadius(b, pobj, sunObj)), 0.25), !RINGLESS && b.g.w > 0.0);
  let sunA = max(U.sun.w, 0.0006);
  // A mostly empty limb pixel must not occlude: glare, atmosphere and the
  // marker of a sub-pixel world are drawn afterwards over it.
  // Worlds only a few pixels wide write a depth just behind themselves, so the
  // marker centred on them is not punched through by their own disc.
  let behind = select(0.0, 3.0 * b.e.x, pixel > 0.14);
  o.d = select(1e-9, depthOf(t + behind, rd), cover > 0.6);
  if (kind == 0u) {
    let muD = clamp(dot(n, -rd), 0.0, 1.0);
    // From afar the disc is a point of saturated light; as it resolves, the
    // exposure drops like a dark filter and the photosphere appears.
    let discAng = asin(clamp(b.e.x / max(length(b.c.xyz - U.cam.xyz), 1e-3), 0.0, 1.0));
    let filt = smoothstep(0.012, 0.16, discAng);
    var plasma = sunPhotosphere(nObj, normalize(w2b(b, -rd)), muD, fp);
    // the display curve flattens highlights: give the limb darkening and the
    // granules back the contrast a photograph shows, without deepening the hue
    let tone = max(dot(plasma, vec3f(0.2126, 0.7152, 0.0722)), 1e-4);
    plasma *= mix(1.0, pow(tone, 0.95), filt);
    let radiance = min(8.0, mix(5.2, 1.50, filt) / max(U.misc2.z, 1e-3));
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
  // parent worlds light their moons at night, and Io glows on its own
  nightOnly = !irregular && kind != 2u && kind != 11u && b.m1.w < 0.0 && nightIsBlack(b, dot(n, L));
  if (nightOnly) {
    s.alb = b.k.xyz * 0.25;
    s.ao = 1.0;
  } else if (bakeW < 1.0) {
    fieldOn = (kind == 4u || kind == 5u) && fieldReady(in.id, fp);
    if (fieldOn) {
      F0 = fieldAt(texP, 0); F1 = fieldAt(texP, 1); F2 = fieldAt(texP, 2);
      if (kind == 5u) { F3 = fieldAt(texP, 3); }
    }
    s = surf(texP, normalize(w2b(b, -rd)), sunObj, kind, b.m0.w, fp, max(oct - select(0, 2, fp > 0.02), 2));
  }
  if (bakeW > 0.0 && !nightOnly) {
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
  if (detailMask > 0.0 && solidDetail && !nightOnly) {
    let detail = fbmC(texP * 260.0 + b.m0.w * 3.7, 4, fp * 260.0);
    let detailFine = fbmC(texP * 720.0 + b.m0.w * 7.1, 3, fp * 720.0);
    s.alb *= 1.0 + (detail * 0.30 + detailFine * 0.18) * detailMask;
    // The albedo layers are cheap enough to keep at every close-up; the
    // three-gradient normal field was the dominant fill-rate cost and is left
    // to the class-specific crater/cloud bump fields below.
  }
  // the Sun's height over the ground without its relief, for the light of the air
  let ndlSmooth = dot(n, L);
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
  let lightable = max(ndl, ndlSmooth) > -max(termWidth, 0.02);
  let cosPhase = clamp(dot(L, -rd), -1.0, 1.0);
  var ringT = 1.0;
  var airShadow = vec3f(1.0);
  var col = vec3f(0.0);
  if (lightable) {
    var castShadow = vec3f(1.0);
    if ((debugFlags & 1) == 0) { castShadow = shadowCast(hitW + n * 0.0002, L, kind); }
    if (irregular && dot(nShape, normalize(sunObj / b.e.xyz)) > -0.2) {
      // Self-shadowing: lobes and basin walls shade the rest of the body, so
      // the terminator of an irregular moon is ragged, as Cassini saw it.
      let sq3 = normalize(sunObj / b.e.xyz);
      var ts = 0.012;
      var lit = 1.0;
      let start = q * bodyShape(shapeDir, basins, b.m0.w, amp) / max(length(q), 1e-5) + nShape * 0.003;
      for (var i = 0; i < 24; i++) {
        let pp = start + sq3 * ts;
        let l = length(pp);
        if (l >= 1.0) { break; }
        let h = l - bodyShape(pp / l, basins, b.m0.w, amp);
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
    if (!RINGLESS && b.g.w > 0.0) { ringT = ringShadow(b, pobj, sunObj, ringFp); }
    let ringResidual = mix(vec3f(0.075, 0.062, 0.045), vec3f(1.0), ringT);
    let shade = shade0 * ringResidual;
    airShadow = castShadow * ringResidual;
    // Scattering law by body class. Airless regolith is strongly backscattering:
    // Lommel-Seeliger keeps the full Moon flat and turns a crescent into a thin
    // bright arc, with a Hapke opposition surge at zero phase. Mars uses
    // Oren-Nayar dusty regolith; gas & ice giants use chromatic limb darkening.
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
    col = s.alb * b.s.x * brdf * shade * limbMul;
    if (kind == 3u) {
      let twiE = smoothstep(-0.04, 0.08, ndl) * (1.0 - smoothstep(0.08, 0.34, ndl)) * shade;
      col *= mix(vec3f(1.0), vec3f(1.16, 0.80, 0.54), twiE * 0.42);
    } else if (kind == 2u) {
      let twi = smoothstep(-0.34, 0.03, ndl) * (1.0 - smoothstep(0.03, 0.62, ndl)) * shade;
      col += vec3f(0.95, 0.82, 0.58) * b.s.x * twi * 0.15;
    } else if (giant) {
      let twi = smoothstep(-0.20, 0.01, ndl) * (1.0 - smoothstep(0.02, 0.32, ndl)) * shade;
      col += mix(s.alb, vec3f(1.0, 0.74, 0.48), 0.35) * b.s.x * twi * 0.10;
      if (kind == 6u) {
        let rim = smoothstep(0.34, 0.02, mu0) * smoothstep(-0.05, 0.10, ndl);
        col += mix(s.alb, vec3f(1.0, 0.80, 0.58), 0.45) * b.s.x * rim * 0.12 * shade;
      }
    }
    if (s.spec > 0.0) {
      let V = -rd;
      let H = normalize(L + V);
      let nh = clamp(dot(n, H), 0.0, 1.0);
      let nv = clamp(dot(n, V), 0.0, 1.0);
      var spec = 0.0;
      if (kind == 3u) {
        let fres = 0.02 + 0.98 * pow(max(1.0 - nv, 1e-6), 5.0);
        spec = (pow(max(nh, 1e-6), 18.0) * 0.040 + pow(max(nh, 1e-6), 80.0) * 0.14 + pow(max(nh, 1e-6), 320.0) * 0.22)
          * (0.30 + 0.70 * fres);
      } else {
        // C5: rough dielectric microfacet BRDF (GGX NDF + Smith-Schlick masking).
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
      let thick = smoothstep(0.15, 0.92, s.cloud);
      let cVar = mix(0.60, 1.00, thick);
      let twilight = smoothstep(0.0, 0.24, ndl) * (1.0 - smoothstep(0.24, 0.60, ndl));
      var cloudLit = mix(vec3f(0.80, 0.85, 0.93), vec3f(1.0, 0.99, 0.97), thick * thick) * cVar;
      cloudLit *= 0.84 + 0.16 * clamp(mu, 0.0, 1.0);
      cloudLit *= mix(vec3f(1.0), vec3f(1.14, 0.84, 0.64), twilight * 0.80);
      cloudLit *= b.s.x * max(ndl * 0.96 + 0.04 * cloudTerm, 0.0) * shade * fwd;
      col = mix(col * (1.0 - s.cloud * 0.30), cloudLit, min(s.cloud, 0.96));
    }
  }
  // Light scattered by the air fades across the terminator of the smooth globe:
  // it does not follow the slopes of the ground, which cut it into black
  // patches with hard edges on Mars. Io, Enceladus, Triton and the comets have
  // too little air for a twilight: their bright limb ends with the daylight.
  if (b.g.x > 0.0 && ndlSmooth > -0.18) {
    let thickAir = kind == 2u || kind == 5u || kind == 10u || kind == 15u;
    let rim = pow(max(1.0 - mu, 1e-6), 3.8) * smoothstep(select(0.0, -0.18, thickAir), 0.32, ndlSmooth);
    col += b.k.xyz * rim * b.s.x * 0.14 * airShadow;
    if (thickAir) {
      let term = exp(-sqr(ndlSmooth / 0.035)) * smoothstep(-0.10, 0.04, ndlSmooth);
      col += vec3f(1.0, 0.34, 0.10) * term * 0.010 * b.s.x * airShadow;
    }
    if (kind == 5u) {
      // the dusty sky lights the ground for a while after sunset
      let dusk = smoothstep(-0.14, 0.02, ndlSmooth) * (1.0 - smoothstep(0.02, 0.20, ndlSmooth));
      col += s.alb * vec3f(1.0, 0.70, 0.46) * b.s.x * dusk * 0.085 * airShadow;
    }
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
  if (!RINGLESS && b.g.z > b.g.y * 1.2) {
    let ringAlbedo = clamp(b.g.w * b.g.w, 0.0, 1.0);
    let ringUp = select(-1.0, 1.0, sunObj.z >= 0.0);
    let face = smoothstep(-0.10, 0.55, nObj.z * ringUp)
      + (1.0 - smoothstep(-0.35, 0.35, nObj.z * ringUp)) * 0.20;
    let ringLit = 0.03 + 0.97 * abs(sunObj.z) / (abs(sunObj.z) + 0.16);
    let shadowFill = (1.0 - ringT) * smoothstep(-0.02, 0.06, ndl);
    let satLatVis = select(1.0, 0.25 + 0.75 * smoothstep(0.02, 0.38, abs(nObj.z)) * (1.0 - smoothstep(0.72, 0.96, abs(nObj.z))), kind == 7u);
    let shineTint = select(vec3f(0.90, 0.92, 0.96), vec3f(0.98, 0.93, 0.83), kind == 7u);
    col += s.alb * shineTint * b.s.x * ringAlbedo * (face * ringLit * satLatVis * 0.26 + shadowFill * 0.085);
  }
  if (kind == 11u) {
    col += s.emis * (1.0 - smoothstep(-0.12, 0.0, ndl)) * (1.0 - s.cloud * 0.75) * b.s.x;
  }
  if (kind == 2u) {
    let dark = 1.0 - smoothstep(-0.30, 0.04, ndl);
    let arc = pow(max(1.0 - mu, 1e-6), 9.0);
    col += vec3f(0.22, 0.56, 0.30) * (arc * 0.0075 + 0.0016) * dark * max(b.s.x, 0.05);
  }
  col = select(vec3f(0.0), max(col, vec3f(0.0)), all(col == col));
  o.col = vec4f(col * cover, cover);
  return o;
}
`;

// ---------------------------------------------------------------------------
// atmospheres and the solar corona: additive, integrated along the view ray
// ---------------------------------------------------------------------------
const W_GLOW = W_LIB + W_RINGS + W_BIND + W_SUN + W_SUN_CORONA + /*wgsl*/`
// Io's great umbrella plumes: lat, east lon, canopy height and radius (Io radii).
const IO_PLUMES = array<vec4f, 4>(
  vec4f(-19.0, 105.0, 0.165, 0.33), vec4f(63.0, -122.0, 0.18, 0.30),
  vec4f(-2.0, -153.0, 0.05, 0.085), vec4f(-45.0, -56.0, 0.05, 0.075)
);
fn ioPlumeDir(latD: f32, lonD: f32) -> vec3f {
  let a = radians(latD); let o = radians(lonD);
  return vec3f(cos(a) * cos(o), cos(a) * sin(o), sin(a));
}
const ION_STEPS = 6;
const DUST_PUFFS = 16;
struct VS { @builtin(position) p: vec4f, @location(0) @interpolate(flat) id: u32 };
struct FO { @location(0) col: vec4f, @builtin(frag_depth) d: f32 };
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VS {
  var o: VS;
  let b = B[ii];
  let corner = vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - 1.0;
  let kind = kindOf(b);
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
  let kind = kindOf(b);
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
    // Far away the glare also covers the disc itself: when a ring hides part of
    // the Sun, the light of the visible part still floods the whole patch.
    if ((x < 0.985 && far <= 0.98) || x > mix(4.5, xMax, far)) { discard; }
    // Far away the halo is glare made inside the camera, not light in space: a
    // ring sheet or a planet limb in front must not cut it with its depth.
    // Occlusion by bodies and the ring's optical depth along the line of sight
    // scale it instead (U.sunx and U.sunv.w, see below).
    // In totality (a body hides the whole photosphere) the glare is gone and
    // the corona, a million times fainter, shows even at a distance. It is
    // light in space, so it takes its real depth and the Moon's limb cuts it.
    let totality = far * smoothstep(0.02, 0.0, U.sunx.y) * U.sunx.z;
    o.d = select(depthOf(max(tc, U.upv.w * 2.0), rd), 1.0, far > 0.98 && totality < 0.01);
    var col = vec3f(0.0);
    // the glare is made inside the camera: same on screen at any exposure
    let comp = 1.2 / pow(max(U.misc2.z, 0.3), 0.92);
    if ((far < 0.999 || totality > 0.0) && x < 4.5) {
      // closest point of the ray to the Sun's centre, in the body frame
      let pb = w2b(b, -off) / R;
      let rb = normalize(w2b(b, rd));
      let behind = tc / R;
      let px = dist * 2.0 * U.fwd.w / U.scr.y / R;
      let cycC = clamp(U.solar.x, 0.0, 1.0);
      let win = smoothstep(4.5, 1.8, x);
      let edge = smoothstep(0.985, 1.004, x);
      // K-corona: photospheric light scattered by free electrons, so white
      col = vec3f(1.0, 0.975, 0.945) * sunCorona(pb, rb, x, behind, cycC, px) * 0.080 * win * edge;
      if (x < 1.24) {
        col += vec3f(1.0, 0.93, 0.82) * sunLoops(pb, rb, behind, px) * 0.05 * edge;
        let red = sunChromosphere(pb, rb, x, behind, px) * 0.55 + sunProminences(pb, rb, behind, px, cycC) * 0.60;
        col += vec3f(1.0, 0.17, 0.20) * red * edge;
      }
      col *= 4.6 * (1.0 - far) + 16.0 * comp * totality;
    }
    if (far > 0.001 && ang < haloR) {
      let q = max(ang - discAng, 0.0);
      let window = sqr(clamp01(1.0 - ang / haloR));
      let core = exp(-sqr(q / 0.0022)) * 1.4;
      let wing = 0.20 / (1.0 + sqr(q / 0.0075)) + 0.050 / (1.0 + sqr(q / 0.030));
      // Visible part of the disc: the GPU depth test (boulders, irregular
      // moons, any solid surface) or the CPU sphere test, whichever hides
      // more, times the perceived ring transmission.
      let solidVis = min(U.sunx.y, U.sunv.w);
      // The wide wings scale with the visible part of the disc. The tight core
      // (which on the disc itself floods what a ring leaves of it) falls off
      // with its cube: over a boulder or a moon hiding most of the Sun it
      // would paint the Sun back on top of them, or draw a symmetric ring
      // around the occluder, an eclipse that is not there.
      let coreVis = solidVis * solidVis * solidVis * U.sunx.z;
      let wingVis = solidVis * U.sunx.z;
      let farGlare = core * select(1.0, coreVis, far > 0.98) + wing * select(1.0, wingVis, far > 0.98);
      col += vec3f(1.0, 0.93, 0.82) * farGlare * window * far * comp;
      // the faint outer corona melts into the darkened sky
      col += vec3f(0.92, 0.95, 1.0) * wing * window * totality * comp * 0.30;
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
    let comaR = tailLen * 0.012 + R * 3.0;
    let tComa = max(dot(-oc, rd), 0.0);
    let dComa = length(oc + rd * tComa);
    // column density of a freely expanding coma falls as 1/rho
    // (from inside, only the column ahead of the camera is in view)
    let coma = 0.022 * comaR / (dComa + comaR * 0.06) * exp(-dComa / (comaR * 2.5))
      // from inside, only the column ahead of the camera is in view
      * (0.25 + 0.75 * smoothstep(0.0, comaR * 0.6, length(oc)));
    // Both tails are summed along their length, never read at the point nearest
    // to the ray: that point jumps from one end of the tail to the other, and
    // the ends are faint, so it cut dark holes in the bright part in between.
    // Ion tail: straight, sampled along the ray where it crosses the tail.
    let axial = dot(oc, antiSun);
    let along = dot(rd, antiSun);
    let alongS = select(along, 1e-4, abs(along) < 1e-4);
    let sinSq = max(1.0 - along * along, 1e-6);
    let ocPerp = oc - antiSun * axial;
    let rdPerp = rd - antiSun * along;
    let tAxis = -dot(ocPerp, rdPerp) / sinSq;
    let ionW0 = comaR * 0.5;
    let ionReach = 2.2 * (ionW0 + tailLen * 0.012 * clamp01((axial + along * tAxis) / tailLen)) / sqrt(sinSq);
    let tHead = (-0.02 * tailLen - axial) / alongS;
    let tEnd = (tailLen - axial) / alongS;
    let ion0 = max(max(tAxis - ionReach, min(tHead, tEnd)), 0.0);
    let ion1 = min(tAxis + ionReach, max(tHead, tEnd));
    var ion = 0.0;
    var tIon = 0.0;
    if (ion1 > ion0) {
      let dt = (ion1 - ion0) / f32(ION_STEPS);
      for (var k = 0; k < ION_STEPS; k++) {
        let t = ion0 + dt * (f32(k) + 0.5);
        let u = (axial + along * t) / tailLen;
        let w = ionW0 + tailLen * 0.012 * max(u, 0.0);
        let off = ocPerp + rdPerp * t;
        let rest = clamp01(1.0 - u);
        let f = exp(-dot(off, off) / (w * w)) * smoothstep(-0.02, 0.05, u) * rest * sqrt(rest) / w;
        ion += f;
        tIon += f * t;
      }
      tIon /= max(ion, 1e-20);
      // streamers and disconnection kinks drift down the tail
      let uIon = (axial + along * tIon) / tailLen;
      let ionWidth = ionW0 + tailLen * 0.012 * max(uIon, 0.0);
      let radIon = length(ocPerp + rdPerp * tIon);
      let streamers = 0.55 + 0.75 * fbm(vec3f(radIon / ionWidth * 2.5, uIon * 9.0 - U.cam.w * 0.05, 1.7), 3);
      // the sine keeps the brightness of the side view at every angle
      ion *= dt * 0.5642 * sqrt(sinSq + 0.0015) * streamers * 0.20;
    }
    // Dust tail: a curve bent back along the orbit, as a chain of round puffs.
    // They grow with the tail and so does their spacing: about 1.3 radii from
    // the side, where the sum shows no beads (see the test).
    let dustW0 = comaR * 0.8;
    let dustC = dustW0 / (tailLen * 0.10);
    let growth = pow(1.0 + 1.0 / dustC, 1.0 / f32(DUST_PUFFS));
    var grown = sqrt(growth);
    let spacing = 8.0 * (grown - 1.0 / grown);
    let across = dot(rd, lag);
    let ahead = dot(rd, oc);
    let ocOff = oc - rd * ahead;
    let tailOff = antiSun - rd * along;
    let lagOff = lag - rd * across;
    var dust = 0.0;
    var tDust = 0.0;
    for (var k = 0; k < DUST_PUFFS; k++) {
      let u = dustC * (grown - 1.0);
      let w = dustW0 * grown;
      let s = u * tailLen * 0.80;
      let l = u * u * tailLen * 0.30;
      let t = along * s + across * l - ahead;
      let off = tailOff * s + lagOff * l - ocOff;
      // squared sine between the ray and the tail here
      let dirRd = along + across * 0.75 * u;
      let bend = 1.0 + 0.5625 * u * u - dirRd * dirRd;
      let rest = sqrt(clamp01(1.0 - u));
      let f = exp(-dot(off, off) / (w * w)) * smoothstep(0.0, 0.06, u) * rest * rest * rest * sqrt(rest)
        * sqrt(max(bend, 0.0) + 0.012) * smoothstep(-1.0, 1.0, t / w);
      dust += f;
      tDust += f * t;
      grown *= growth;
    }
    tDust /= max(dust, 1e-20);
    dust *= spacing * 0.5642 * 0.16;
    // Deep inside the coma the exposure is set for the dark nucleus, and the
    // glow all around would wash the frame out: Giotto saw a dark sky with
    // the lit nucleus and its jets. Fade the diffuse light near the nucleus.
    let inside = mix(0.006, 1.0, smoothstep(comaR * 0.05, comaR * 0.9, length(oc)));
    let col = (vec3f(0.34, 0.66, 1.0) * ion + vec3f(1.0, 0.90, 0.72) * dust
      + mix(vec3f(0.52, 1.0, 0.66), vec3f(1.0, 0.96, 0.88), 0.45) * coma) * b.s.x * actB * inside;
    if (max(col.r, max(col.g, col.b)) < 1e-5) { discard; }
    o.col = vec4f(col, 1.0);
    let tNear = select(tIon, tDust, dust > ion);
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
  if (s1 <= s0 || s0 / rdl > occluderDistance(rd)) { discard; }
  let steps = i32(clamp(U.misc.w * 2.5, 8.0, 22.0));
  let ds = (s1 - s0) / f32(steps);
  var acc = vec3f(0.0);
  let sunDirW = normalize(U.sun.xyz - b.c.xyz);
  let sunDirB = normalize(w2b(b, sunDirW));
  let cosT = dot(rd, sunDirW);
  // Rayleigh phase (normalised, 3/16pi (1+cos^2)) and a forward-peaked Mie lobe
  let phR = 0.0597 * (1.0 + cosT * cosT);
  // Venus' deck is aerosol-dominated: its H2SO4 droplets forward-scatter hard
  // (g~0.82), which is why the crescent horns blaze and the full disk is only
  // moderately bright.
  // Saturn's backlit limb: its stratospheric haze forward-scatters (Cassini
  // high-phase images show a thin bright rim), but with a lobe this strong
  // the rim blazed as a thick blue-white arc, through the rings too.
  // Mars' dust (~1.5 um) forward-scatters less sharply (g~0.68, Tomasko 1999).
  let marsDust = kind == 5u;
  let phM = phaseHG(cosT, select(select(0.76, 0.82, kind == 2u), 0.68, marsDust)) * select(2.6, 1.3, kind == 7u);
  // A Martian global storm shows on the disc through the surface veil; its
  // limb haze only thickens a little, or the planet would turn pale cream.
  let dens = select(max(b.s.y, 0.02), min(b.s.y, 0.80), kind == 5u);
  var H = max(b.g.x * select(0.26, 0.20, kind == 2u), 0.003);
  // Saturn's haze scale height is ~60-100 km (0.001-0.0017 R), not ~330 km, and
  // Jupiter's is lower still: a thicker one put a white halo around the disc
  if (kind == 7u) { H = 0.0016; } else if (kind == 6u) { H = 0.0010; }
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
  let sunMin = select(-0.16, -0.22, kind == 2u);
  let pA = ro + rdn * s0;
  let pB = ro + rdn * s1;
  let limbHaze = kind == 10u || kind == 15u;
  let skipAtmo = limbHaze || (kind != 16u && kind != 11u
    && max(dot(pA, sunDirB), dot(pB, sunDirB)) <= sunMin * shell);
  if (!skipAtmo) {
    // Martian dust: extinction is nearly grey, but the grains absorb blue
    // (single-scattering albedo ~0.97 red, ~0.65 blue; Wolff 2009), so the
    // light they scatter is butterscotch. With the tinted Rayleigh-like
    // extinction (red strongest) and a white lobe, a high-phase crescent
    // turned pale cream, then blue-white, and hid the red surface.
    let betaRExt = select(betaR, vec3f(dot(betaR, vec3f(1.0 / 3.0))), marsDust);
    let mieAlb = select(vec3f(1.0), vec3f(0.97, 0.80, 0.60), marsDust);
    let extSun = betaRExt + betaM + betaO;
    let extView = betaRExt + betaM * 1.12 + betaO;
    let scatBase = betaR * phR + betaM * phM * mieAlb;
    let ringPossible = !RINGLESS && b.g.w > 0.0 && abs(sunDirB.z) >= 1e-4 && min(pA.z * sunDirB.z, pB.z * sunDirB.z) < 0.0;
    // one march step spans 1/tan(solar elevation) more on the ring plane
    let ringStretch = 1.0 + length(sunDirB.xy) / max(abs(sunDirB.z), 1e-4);
    var casterMask = 0u;
    let segMid = b.c.xyz + b2w(b, ((pA + pB) * 0.5) * b.e.xyz);
    let segHalf = length(b2w(b, ((pB - pA) * 0.5) * b.e.xyz));
    let sunA = clamp(U.misc.z, 0.00005, 0.08);
    let nCast = min(i32(U.misc2.x), 32);
    for (var ci = 0; ci < nCast; ci++) {
      let sp = S[ci];
      let oc0 = sp.xyz - segMid;
      let tc0 = dot(oc0, sunDirW);
      let tcMax = tc0 + segHalf;
      if (tcMax <= 0.0) { continue; }
      let d0 = length(oc0 - sunDirW * tc0);
      if (d0 >= sp.w + sunA * tcMax + segHalf + 1e-3) { continue; }
      casterMask |= 1u << u32(ci);
    }
    var odView = 0.0;
    for (var i = 0; i < steps; i++) {
      let s = s0 + ds * (f32(i) + 0.5);
      let local = ro + rdn * s;
      let r = length(local);
      let h = r - 1.0;
      if (h < 0.0) { continue; }
      // Enceladus south-polar cryovolcanic ice geyser plumes, strongest at apoapsis.
      if (kind == 16u && h > b.g.x) {
        let sp = smoothstep(-0.70, -0.95, local.z / r);
        let jet = smoothstep(0.38, 0.78, fbm(vec3f(local.xy * 6.0, h * 9.0 - U.cam.w * 0.03), 3));
        let pf = sp * jet * exp(-h * 5.5) * smoothstep(0.34, 0.06, h) * b.s.z;
        acc += vec3f(0.72, 0.88, 1.0) * pf * (0.35 + 0.65 * phM) * ds * 0.9;
        continue;
      }
      // Io's volcanic umbrellas
      if (kind == 11u && h > b.g.x) {
        let up = local / r;
        var pf = 0.0;
        for (var j = 0; j < 4; j++) {
          let v = IO_PLUMES[j];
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
      if (h > shell - 1.0) { continue; }
      let densH = exp(-h / H) * (1.0 - smoothstep((shell - 1.0) * 0.70, shell - 1.0, h));
      // ten scale heights up there is no air left to light (Saturn's haze shell
      // is mostly this): skip its ring-shadow taps
      if (densH < 2e-6) { continue; }
      let up = local / r;
      let muS = dot(up, sunDirB);
      let sunSide = smoothstep(sunMin, select(0.10, 0.12, kind == 2u), muS);
      // Samples in the planet's shadow add nothing: skip their shadow rays
      // (caster loop + ring lookup) and optical-depth exp.
      if (sunSide > 0.0) {
        let pWorld = local * b.e.xyz;
        var sh = vec3f(1.0);
        if (casterMask != 0u) { sh = shadowCastMasked(b.c.xyz + b2w(b, pWorld), sunDirW, kind, casterMask); }
        // filter over the march step: a zero footprint aliased the ring shadow
        // in the limb haze into a saw-tooth comb
        if (ringPossible) { sh *= ringShadow(b, pWorld, sunDirB, ds * 0.5 * ringStretch); }
        let am = min(1.0 / max(muS, 0.022), 45.0);
        let sunFac = H * am * densH;
        acc += scatBase * densH * exp(-(extSun * sunFac + extView * odView)) * (sunSide * sh * ds);
      }
      odView += densH * ds;
    }
  }
  // Noctilucent clouds (polar mesospheric clouds): only evaluate fbm when twilight * summer * polar > 0.
  if (kind == 3u) {
    let rN = 1.0 + 83.0 / 6371.0;
    let hitN = raySphere(ro, rdn, rN);
    if (hitN.y > 0.0) {
      for (var k = 0; k < 2; k++) {
        let sN = select(hitN.x, hitN.y, k == 1);
        if (sN <= 0.0 || (hitP.y > 0.0 && sN > max(hitP.x, 0.0))) { continue; }
        let upN = (ro + rdn * sN) / rN;
        let muSN = dot(upN, sunDirB);
        let twilight = smoothstep(-0.18, -0.12, muSN) * (1.0 - smoothstep(-0.07, 0.0, muSN));
        let summer = smoothstep(0.22, 0.36, sunDirB.z * sign(upN.z));
        let polar = smoothstep(0.80, 0.86, abs(upN.z)) * (1.0 - smoothstep(0.95, 0.975, abs(upN.z)));
        let nlcW = twilight * summer * polar;
        if (nlcW > 0.0) {
          let path = 0.0012 / max(abs(dot(upN, rdn)), 0.035);
          let billow = smoothstep(0.30, 0.75, fbm(upN * vec3f(45.0, 45.0, 70.0) + vec3f(U.cam.w * 0.002, 0.0, 0.0), 3));
          acc += vec3f(0.42, 0.68, 1.0) * path * nlcW * billow * 7.0;
        }
      }
    }
  }
  // Pluto and Titan: the haze is a smooth function of the height at which the
  // line of sight passes the limb, so it is evaluated there, not marched. (Six
  // discrete shells drew concentric rings around Pluto.)
  if (limbHaze) {
    let onDisc = hitP.x > 0.0;
    let tb = -dot(ro, rdn);
    // the globe fades over one pixel at its edge: give the haze the rest of it
    let rim = clamp((1.0 - length(ro + rdn * tb)) / max(tb * 2.0 * U.fwd.w / U.scr.y, 1e-7) + 0.5, 0.0, 1.0);
    let disc = select(0.0, rim, onDisc || rim < 1.0) * step(0.0, tb);
    let sQ = select(max(tb, 0.0), hitP.x, onDisc);
    let q = ro + rdn * sQ;
    let rq = length(q);
    let up = q / rq;
    let h = max(rq - 1.0, 0.0);
    let muS = dot(up, sunDirB);
    let mv = abs(dot(up, rdn));
    let Hq = select(0.022, 0.042, kind == 10u);
    // column along the ray over the vertical one (Chapman), both ways in space
    let column = (1.0 + select(smoothstep(0.0, 2.0 * sqrt(Hq), tb), 0.0, onDisc)) / sqrt(mv * mv + 0.6366 * Hq);
    if (kind == 10u) {
      // New Horizons: ~20 layers ~10 km apart up to 200 km, scale height 50 km,
      // tiny particles, blue, hardly visible except against the Sun. The layers
      // are a ripple of a few percent: any stronger they read as drawn rings.
      let px = sQ * 2.0 * U.fwd.w / U.scr.y;
      let wave = vnoise(up * 5.0) * 3.0;
      let layers = 1.0 + 0.05 * sin(h * TAU / 0.0092 + wave) * (1.0 - smoothstep(0.15, 0.40, px / 0.0092))
        + 0.04 * sin(h * TAU / 0.0170 + 1.7 + wave * 0.6) * (1.0 - smoothstep(0.15, 0.40, px / 0.0170));
      let ph = 0.75 * phaseHG(cosT, 0.62) + 0.035;
      acc += vec3f(0.42, 0.66, 1.0) * 0.045 * exp(-h / Hq) * column * layers * ph
        * smoothstep(-0.38, 0.12, muS) * smoothstep(0.158, 0.120, h);
    } else {
      // Titan: what we see as its edge is the main haze, opaque along the limb
      // up to ~220 km; thin and blue above, orange where it is deep. The
      // detached layer floats at ~500 km.
      let soft = 0.5 * (muS + sqrt(muS * muS + 0.012));
      let fwd = phaseHG(cosT, 0.70);
      let litF = smoothstep(-0.40, 0.06, muS);
      // on the disc: twilight, the haze carries daylight past the terminator
      acc += vec3f(0.78, 0.50, 0.19) * (soft - max(muS, 0.0)) * 0.55 / PI * disc;
      if (disc < 1.0) {
        let e = exp((0.085 - h) / Hq);
        let tau = e * vec3f(0.55, 0.82, 1.35);
        let thick = vec3f(1.0) - exp(-tau);
        acc += ((vec3f(0.78, 0.50, 0.19) * thick + vec3f(0.01, 0.03, 0.09) * min(e, 1.0) * exp(-e * 0.7)) * soft / PI
          // the same limb brightening the globe has at its edge
          + b.k.xyz * (0.14 / PI) * smoothstep(-0.18, 0.32, muS) * min(e, 1.0) * smoothstep(0.10, 0.0, h)
          + vec3f(1.0, 0.86, 0.66) * thick * exp(-tau * 1.1) * fwd * litF * 0.55) * (1.0 - disc);
      }
      let shellH = h - 0.192;
      let detached = exp(-sqr(shellH / 0.0085)) + 0.22 * select(0.0, exp(shellH / 0.030), shellH < 0.0);
      acc += vec3f(0.42, 0.56, 1.0) * detached * (1.0 - disc) * (0.010 * max(soft, 0.0) + 0.045 * fwd * litF);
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
    // Over the disc the veil must match the surface it covers: with phases
    // normalised over the sphere and albedo-weighted ground light the physical
    // gain is pi. Twice that turned the oceans pale and Australia pink.
    if (hitP.x > 0.0) {
      let grazing = 1.0 - abs(dot(normalize(ro + rdn * hitP.x), rdn));
      gain = mix(3.1416, 6.6, grazing * grazing * grazing);
    }
  } else if (kind == 2u) {
    glowColor = vec3f(0.20, 0.60, 0.32);
    glowAmp = 0.006;
    gain = 4.0;
  } else if (kind == 10u) {
    glowColor = vec3f(0.20, 0.42, 0.90);
    glowAmp = 0.0050;
    gain = 3.1416;
  } else if (kind == 15u) {
    glowColor = vec3f(0.92, 0.52, 0.20);
    glowAmp = 0.0055;
    gain = 3.1416;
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
const W_RING = W_LIB + W_RINGS + W_BIND + `
const RING_TAPS = ${RING_TAPS}.0;
const RING_SHEET_FLOOR = ${RING_SHEET_FLOOR.toFixed(3)};
` + /*wgsl*/`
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
  // the whole train goes before its first crests get thinner than a pixel
  return sin(phase) * env * lod(fp, fLoc) * smoothstep(span * 0.16, span * 0.04, fp);
}
// Fine structure the profile texture (9 km per texel) cannot hold: radial
// lanes a few km wide, then the ragged clumps of the self-gravity wakes,
// canted ~22 degrees. Coordinates are (radius, azimuth in whole cells per turn)
// so the pattern closes on itself; rows wrap with an integer radial shift.
fn ringHash2(ix: i32, iy: i32, n: i32, shift: i32) -> f32 {
  let turn = i32(floor(f32(iy) / f32(n)));
  var v = vec2u(bitcast<u32>(ix - turn * shift), bitcast<u32>(iy - turn * n));
  v = v * 1664525u + 1013904223u;
  v.x += v.y * 1664525u; v.y += v.x * 1664525u;
  v ^= v >> vec2u(16u);
  v.x += v.y * 1664525u; v.y += v.x * 1664525u;
  v ^= v >> vec2u(16u);
  return f32((v.x ^ v.y) >> 8u) / 16777216.0;
}
// cells: radial cells per planet radius; stretch: cell length / width
fn ringClump(r: f32, ang: f32, cells: f32, stretch: f32) -> f32 {
  let n = i32(TAU * 1.9 * cells / stretch);
  let shift = i32(TAU * 1.9 * cells * 0.40);
  let turn = ang / TAU;
  let q = vec2f(r * cells + turn * f32(shift), turn * f32(n));
  let i = vec2i(floor(q));
  var f = q - floor(q);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(ringHash2(i.x, i.y, n, shift), ringHash2(i.x + 1, i.y, n, shift), f.x),
    mix(ringHash2(i.x, i.y + 1, n, shift), ringHash2(i.x + 1, i.y + 1, n, shift), f.x), f.y) - 0.5;
}
fn ringLane(r: f32, cells: f32) -> f32 {
  let x = r * cells;
  let i = floor(x);
  return mix(hash13(vec3f(i, 7.3, 1.1)), hash13(vec3f(i + 1.0, 7.3, 1.1)), smoothstep(0.25, 0.75, x - i)) - 0.5;
}

// Everything the slab transfer needs that does not change with radius inside
// one pixel.
struct SlabGeom { mu0: f32, muV: f32, mu0Geom: f32, pMacro: f32, pDust: f32, dustBoost: f32, litW: f32 };
struct Slab { col: vec3f, shine: vec3f, a: f32 };
// Two-sided radiative transfer of Saturn's rings: Chandrasekhar single
// scattering plus multiple scattering from the doubling table.
fn saturnSlab(g: SlabGeom, tau: f32, w: f32, hue: vec3f, dust: f32) -> Slab {
  var o: Slab;
  let pSingle = mix(g.pMacro, g.pDust, dust * 0.72) + dust * g.dustBoost;
  let tauEff = tau / max(0.36 * (g.mu0 + g.muV), 0.12);
  let tauMs = clamp(tauEff, 0.0, 4.5);
  let km = ringDoubling(tauMs, w);
  let share = 2.0 * g.mu0Geom / max(g.mu0Geom + g.muV, 1e-4);

  // sunlit face
  let gRefl = 0.5 * share * (1.0 - exp(-tau * (1.0 / g.mu0 + 1.0 / g.muV)));
  let ssRefl = w * pSingle * 0.25 * gRefl;
  // repeated scattering forgets directions: half the grazing brightening
  let msRefl = max(km.x - 0.25 * w * (1.0 - exp(-2.0 * tauMs)), 0.0) * (0.5 + 0.5 * share) * (0.45 + 0.55 * w);
  let litCol = hue * (ssRefl * 1.75) + (hue * hue) * (msRefl * 0.96);

  // unlit face: singularity-free diffuse transmission + multiple-scattering seepage
  let aT = tau / g.muV;
  let bT = tau / g.mu0;
  let dT = abs(aT - bT);
  let ratioT = select((1.0 - exp(-dT)) / max(dT, 1e-6), 1.0 - 0.5 * dT + dT * dT / 6.0, dT < 1e-3);
  let gTrans = aT * exp(-min(aT, bT)) * ratioT;
  let ssTrans = w * pSingle * 0.25 * gTrans;
  let deepAtten = exp(-max(tauEff - 4.5, 0.0) * 0.35);
  let diffT = max(km.y - exp(-tauMs), 0.0) * deepAtten;
  let msTrans = diffT * share * (0.35 + 0.65 * w);
  let unlitCol = hue * (ssTrans * 1.45) + (hue * hue) * (msTrans * 0.48);

  o.col = mix(unlitCol, litCol, g.litW);
  o.shine = hue * w * (1.0 - exp(-tau / max(g.muV, 0.08)));
  o.a = 1.0 - exp(-aT);
  return o;
}

// Spokes: radial wedges of levitated micron dust over the dense B ring, near
// the synchronous orbit (1.86 R). They form on the morning side, turn with the
// magnetic field (so they stand still in this frame) and are then sheared by
// Keplerian motion. One spoke at most per angular cell and epoch.
fn ringSpokes(r: f32, ang: f32, dawn: f32, fp: f32) -> f32 {
  if (r < 1.66 || r > 1.95) { return 0.0; }
  var sum = 0.0;
  for (var layer = 0; layer < 2; layer++) {
    let n = select(43.0, 71.0, layer == 1);
    let life = U.misc.x * 3.1 + f32(layer) * 0.5;
    for (var k = 0; k < 2; k++) {
      let epoch = floor(life) + f32(k);
      let age = life - epoch + 1.0; // 0..2 over the spoke's life
      let grow = smoothstep(0.0, 0.7, age) * (1.0 - smoothstep(1.2, 2.0, age));
      let lean = (pow(1.86 / r, 1.5) - 1.0) * (0.08 + 0.26 * age);
      let u = fract((ang - lean) / TAU + 1.0) * n;
      let cell = floor(u);
      let h = hash13(vec3f(cell, epoch * 1.7 + 3.0, f32(layer) * 9.1 + 2.0));
      if (h > 0.42) { continue; }
      let h1 = hash13(vec3f(cell + 31.0, epoch * 2.3, f32(layer) * 5.3));
      let h2 = hash13(vec3f(cell + 57.0, epoch * 0.9 + 7.0, f32(layer) * 3.7));
      let r0 = 1.70 + 0.10 * h1;
      let r1 = r0 + 0.10 + 0.12 * h2;
      let along = (r - r0) / (r1 - r0);
      if (along <= 0.0 || along >= 1.0) { continue; }
      // widest toward the planet, frayed along both sides
      let fray = 0.75 + 0.5 * vnoise(vec3f(r * 95.0, u * 5.0, h * 40.0));
      let half = (0.05 + 0.13 * h1) * mix(1.30, 0.40, along) * fray;
      let d = abs(u - cell - 0.5 - (h2 - 0.5) * 0.4);
      let soft = max(half * 0.6, fp * n * 0.3);
      sum += grow * (1.0 - smoothstep(half - soft * 0.5, half + soft, d))
        * smoothstep(0.0, 0.25, along) * (1.0 - smoothstep(0.55, 1.0, along)) * (0.5 + 0.5 * h2);
    }
  }
  return clamp(sum, 0.0, 1.0) * dawn * smoothstep(1.66, 1.72, r) * (1.0 - smoothstep(1.92, 1.95, r));
}

// Moon shadows. The moons orbit near the ring plane, so their shadows only
// reach the rings within a few months of an equinox.
fn ringMoonShadow(b: Body, pos: vec3f, sunDir: vec3f) -> f32 {
  var lit = 1.0;
  let sunA = clamp(U.misc.z, 0.00005, 0.08);
  for (var i = 0; i < i32(U.misc2.x); i++) {
    let s = S[i];
    if (distance(s.xyz, b.c.xyz) < b.c.w) { continue; } // the planet has its own exact shadow
    let oc = s.xyz - pos;
    let tc = dot(oc, sunDir);
    if (tc <= 0.0) { continue; }
    let d = length(oc - sunDir * tc);
    if (d >= s.w + sunA * tc) { continue; }
    lit *= sunVisibility(s.w / tc, sunA, d / tc);
  }
  return lit;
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
  let pe = p / b.e.xyz;
  let sd = normalize(w2b(b, normalize(U.sun.xyz - (b.c.xyz + b2w(b, p)))));
  let sde = normalize(sd / b.e.xyz);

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
  var tau = 0.0;
  var opacity = 0.0;
  var edgeFade = edge;
  var ringRadiance = vec3f(0.0);

  if (b.k.w < 0.5) {
    let ang = atan2(p.y, p.x);
    // Exact pixel footprint on the ring plane, along the radius (fr) and in
    // its longest direction (fa): ring structure is radial, so at a grazing
    // angle the two differ by orders of magnitude.
    let vRay = U.fwd.xyz + U.rgt.xyz * dot(rd, U.rgt.xyz) / dot(rd, U.fwd.xyz) + U.upv.xyz * dot(rd, U.upv.xyz) / dot(rd, U.fwd.xyz);
    let v = w2b(b, vRay);
    let s = t / length(vRay);
    let pixel = 2.0 * U.fwd.w * U.scr.w;
    let ex = w2b(b, U.rgt.xyz) * pixel;
    let ey = w2b(b, U.upv.xyz) * pixel;
    let vz = select(1e-6, v.z, abs(v.z) >= 1e-6);
    let px = (ex.xy - v.xy * (ex.z / vz)) * s / b.e.x;
    let py = (ey.xy - v.xy * (ey.z / vz)) * s / b.e.x;
    let rhat = p.xy / max(length(p.xy), 1e-6);
    let fr = clamp(length(vec2f(dot(px, rhat), dot(py, rhat))), 1e-7, 0.2);
    let fa = max(max(length(px), length(py)), 1e-7);

    let cosAlpha = clamp(-cosT, -1.0, 1.0);
    let tanHalfA = sqrt(max(1.0 - cosAlpha * cosAlpha, 0.0)) / max(1.0 + cosAlpha, 1e-3);
    let opp = 1.0 + 0.30 / (1.0 + tanHalfA / 0.075) + 0.20 / (1.0 + tanHalfA / 0.012);
    var g: SlabGeom;
    g.mu0 = mu0;
    g.muV = muV;
    // effective solar cosine for finite-roughness particle facets (Salo & Karjalainen)
    g.mu0Geom = mix(mu0, pow(max(mu0, 1e-4), 0.65), 0.45) * smoothstep(0.0002, 0.0045, mu0);
    g.pMacro = phaseHG(cosAlpha, 0.30) * (4.0 * PI) * opp;
    g.pDust = phaseHG(cosT, 0.68) * (4.0 * PI) * 0.55 + phaseHG(cosT, 0.88) * (4.0 * PI) * 0.14 + 0.25;
    g.dustBoost = g.pDust * 0.55 * smoothstep(0.20, 0.95, cosT);
    let planeCross = smoothstep(0.0, 0.006, min(abs(rdo.z), abs(sd.z)));
    g.litW = mix(0.5, select(0.0, 1.0, rdo.z * sd.z < 0.0), planeCross);

    // Density waves, bending wave, wakes and fine lanes: they modulate the
    // optical depth (thick) and the surface brightness (relief).
    var thick = 1.0;
    var relief = 1.0;
    if (fr < 0.0045) {
      let dw = spiralWave(r, 1.5970, 0.014, 280000.0, 2.0, ang, fr) * 0.24 // Janus 2:1, inner B ring
        + spiralWave(r, 2.0785, 0.016, 260000.0, 4.0, ang, fr) * 0.16      // Janus 4:3
        + spiralWave(r, 2.1686, 0.014, 300000.0, 5.0, ang, fr) * 0.18      // Janus 5:4
        + spiralWave(r, 2.1952, 0.016, 250000.0, 5.0, ang, fr) * 0.26      // Mimas 5:3
        + spiralWave(r, 2.2278, 0.014, 340000.0, 6.0, ang, fr) * 0.18      // Janus 6:5
        + spiralWave(r, 2.2480, 0.012, 380000.0, 12.0, ang, fr) * 0.12;    // Prometheus
      thick += dw;
      relief += dw * 0.30;
      // Mimas 5:3 bending wave: a vertical corrugation travelling inward
      let db = 2.1886 - r;
      if (db > 0.0 && db < 0.015) {
        let envB = smoothstep(0.0, 0.0012, db) * exp(-db / 0.0055);
        let slopeB = cos(320000.0 * db * db - 5.0 * ang) * envB * lod(fr, 640000.0 * db / TAU);
        let sunSideB = dot(rhat, normalize(sd.xy + vec2f(1e-5, 0.0)));
        relief *= clamp(1.0 + slopeB * sunSideB * 0.12 / max(abs(sd.z), 0.08), 0.68, 1.32);
      }
    }
    if (fr < 0.00012) {
      let lanes = 0.34 * ringLane(r, 9000.0) * lod(fr, 9000.0) + 0.26 * ringLane(r, 26000.0) * lod(fr, 26000.0);
      thick += lanes;
      relief += lanes * 0.45;
    }
    if (fa < 0.0004) {
      // each octave tears the one above it into smaller clumps
      var wakes = 0.7 * ringClump(r, ang, 5200.0, 6.0) * lod(fa, 2600.0);
      if (fa < 9.5e-5) { wakes += 0.9 * ringClump(r, ang, 14000.0, 5.0) * lod(fa, 7000.0); }
      if (fa < 3.5e-5) { wakes += 0.9 * ringClump(r, ang, 38000.0, 3.5) * lod(fa, 19000.0); }
      if (fa < 1.3e-5) { wakes += 1.0 * ringClump(r, ang, 105000.0, 2.2) * lod(fa, 52000.0); }
      if (fa < 4.7e-6) { wakes += 1.1 * ringClump(r, ang, 280000.0, 1.5) * lod(fa, 140000.0); }
      if (fa < 1.7e-6) { wakes += 1.2 * ringClump(r, ang, 720000.0, 1.2) * lod(fa, 360000.0); }
      thick *= exp(wakes * 1.3);
      relief *= exp(wakes * 0.42);
    }
    thick = max(thick, 0.12);
    relief = max(relief, 0.25);

    // The edges of the Encke gap ripple as Pan passes: wavelength 3 pi times
    // the distance to its orbit, damped away from the moon (it leads the inner
    // edge and trails the outer one).
    var rippled = r;
    let panOffset = r - 2.21643;
    if (abs(panOffset) < 0.0065 && fr < 0.0012) {
      let behind = fract((ang * sign(panOffset) + U.misc.x * 0.7) / TAU);
      rippled += 0.00022 * sin(ang * 750.0) * exp(-behind * 5.0) * lod(fa, 120.0)
        * smoothstep(0.0012, 0.0002, fr) * smoothstep(0.0012, 0.0022, abs(panOffset));
    }

    // The transfer is strongly non-linear in optical depth, so averaging the
    // profile over a pixel first made unresolved gaps and ringlets flicker into
    // dotted lines. Shade several radii across the pixel and average the light.
    let taps = i32(clamp(ceil(fr * 9000.0), 1.0, RING_TAPS));
    let slice = fr * 1.15 / f32(taps);
    var sum = vec3f(0.0);
    var shine = vec3f(0.0);
    var alpha = 0.0;
    var tauSum = 0.0;
    for (var i = 0; i < taps; i++) {
      let rt = rippled + (f32(i) + 0.5 - 0.5 * f32(taps)) * slice;
      if (rt < b.g.y || rt > b.g.z) { continue; }
      let lut = ringLutSample(b, rt, slice);
      var tauT = lut.r * thick;
      var w = lut.g;
      var warmth = lut.b;
      var dust = lut.a;
      if (rt > 2.315) {
        // F ring: a bright wandering core inside a dust envelope, with thinner
        // strands winding around it and clumps along the orbit
        let fCtr = 2.32667 + 0.00085 * sin(ang * 2.0 + 0.4) + 0.00030 * sin(ang * 7.0 - 1.2);
        let clumpN = 0.45 + 1.10 * vnoise(vec3f(cos(ang) * 7.0, sin(ang) * 7.0, 3.1));
        tauT = 0.20 * clumpN * gauss(rt, fCtr, max(0.00055, slice * 0.6)) * 0.00055 / max(0.00055, slice * 0.6)
          + 0.030 * gauss(rt, fCtr, 0.0022)
          + (0.045 + 0.030 * sin(ang * 5.0)) * gauss(rt, fCtr - 0.0028 + 0.0012 * sin(ang * 3.0 + 0.9), 0.00050)
          + (0.040 + 0.028 * cos(ang * 4.0)) * gauss(rt, fCtr + 0.0030 - 0.0011 * sin(ang * 3.0 - 0.7), 0.00050);
        w = 0.72; warmth = -0.12; dust = 0.92;
      }
      if (tauT < 1e-5) { continue; }
      let slab = saturnSlab(g, tauT, clamp(w, 0.02, 0.98), saturnRingTint(warmth, rt), dust);
      sum += slab.col;
      shine += slab.shine;
      alpha += slab.a;
      tauSum += tauT;
    }
    let inv = 1.0 / f32(taps);
    tau = tauSum * inv;
    if (alpha * inv < 0.0008) { discard; }
    opacity = alpha * inv;

    // A-ring azimuthal quadrupole brightness asymmetry from trailing wakes.
    let quad = sin(2.0 * (ang - atan2(-rdo.y, -rdo.x)) - 0.76);
    let aMask = smoothstep(2.02, 2.06, r) * (1.0 - smoothstep(2.26, 2.275, r));
    var gain = relief * (1.0 + 0.10 * aMask * quad * smoothstep(0.05, 0.42, muV));

    // Dark against the lit ring from behind the Sun, bright in forward scatter;
    // only around the equinoxes.
    let season = 1.0 - smoothstep(0.10, 0.28, abs(sd.z));
    if (season > 0.0) {
      let dawn = 0.25 + 0.75 * smoothstep(-0.2, 0.9, cos(ang - (atan2(sd.y, sd.x) + 1.5 * PI)));
      let spk = ringSpokes(r, ang, dawn, fa) * season;
      gain *= mix(1.0 - 0.38 * spk, 1.0 + 1.3 * spk, smoothstep(-0.15, 0.55, cosT));
    }

    if (abs(sd.z) < 0.14) {
      let sunW = normalize(U.sun.xyz - (b.c.xyz + b2w(b, p)));
      shadowCol *= ringMoonShadow(b, b.c.xyz + b2w(b, p), sunW);
      // Near the equinox the B ring's outer edge, piled up to 2.5 km high by
      // Mimas, throws ragged shadows across the Huygens gap and the ring.
      let slope = abs(sd.z) / max(length(sd.xy), 1e-4);
      let toEdge = (1.95074 - r) / max(abs(dot(rhat, sd.xy)), 0.05) * sign(dot(rhat, sd.xy));
      if (toEdge > 0.0 && toEdge < 0.03 && slope < 0.02 && fr < 0.003) {
        let at = p.xy / b.e.x + sd.xy * toEdge;
        let ae = atan2(at.y, at.x);
        let peak = pow(vnoise(vec3f(cos(ae) * 260.0, sin(ae) * 260.0, 5.0)), 3.0) * (0.4 + 0.6 * vnoise(vec3f(cos(ae) * 40.0, sin(ae) * 40.0, 9.0)));
        let height = 1.1e-4 * peak;
        let ray = toEdge * slope;
        shadowCol *= mix(1.0, smoothstep(height * 0.75, height * 1.05 + fr * slope * 2.0, ray),
          smoothstep(0.003, 0.001, fr) * smoothstep(0.03, 0.02, toEdge) * smoothstep(0.0002, 0.001, slope));
      }
    }
    ringRadiance = (sum * shadowCol * gain + shine * ringPlanetShine(b, pe, sd) * mix(0.68, 1.0, g.litW)) * inv;
  } else {
    tau = ringDensity(r, b.s.w, b.k.w, atan2(p.y, p.x), fp) * b.g.w;
    if (tau < 0.0003) { discard; }
    edgeFade *= smoothstep(0.0003, 0.003, tau);
    var alb = 0.60;
    var hue = vec3f(0.55, 0.51, 0.46);
    if (b.k.w < 1.5) {
      let epsBand = smoothstep(1.94, 2.02, r);
      hue = mix(vec3f(0.60, 0.68, 0.78), vec3f(0.78, 0.85, 0.92), epsBand);
      alb = mix(0.32, 0.48, epsBand);
    } else if (b.k.w < 2.5) {
      hue = vec3f(0.48, 0.56, 0.72); alb = 0.13;
    } else {
      hue = vec3f(0.76, 0.62, 0.48); alb = 0.10;
    }
    let wSingle = clamp(alb, 0.02, 0.98);
    // Non-Saturn tenuous/narrow rings (Uranus, Neptune, Jupiter, Haumea).
    let ph = 0.48 + 0.40 * cosT + 1.55 * pow(max(clamp01(cosT), 1e-6), 8.0);
    let opp = 1.0 + 0.60 * sqr(max(clamp01(-cosT), 1e-6)) + 1.40 * pow(max(clamp01(-cosT), 1e-6), 22.0);
    opacity = min(1.0 - exp(-tau / muV), tau);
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

  // Within ~1,400 km the fragments of W_RINGNEAR carry the light: the sheet
  // between them darkens to the shaded inside of the swarm, and thins out where
  // the ring is translucent (ringSheetPresence in rings.js).
  var nearA = 1.0;
  var nearC = 1.0;
  if (b.k.w < 0.5) {
    let x = (log2(max(t / b.e.x, 1e-7)) - log2(0.0022)) / (log2(0.024) - log2(0.0022));
    let near = max(smoothstep(0.0, 1.0, x), smoothstep(0.006, 0.020, abs(ro.z) / b.e.x));
    // a dense ring stays closed: its fines alone hide what is behind
    nearA = mix(mix(RING_SHEET_FLOOR, 0.96, smoothstep(0.5, 1.6, tau / sqrt(muV))), 1.0, near);
    nearC = mix(0.17, 1.0, near);
  }
  o.col = vec4f(ringRadiance * b.s.x * nearC, opacity) * (edgeFade * nearA);
  // The Sun behind the sheet: the target already holds its disc, clamped for
  // display, times the direct transmission. The real photosphere is ~1e5-1e6
  // times brighter than the lit ice, so it stays saturated through everything
  // but the dense B-ring core (same mapping as sunThroughRing in math.js).
  let sunDirC = normalize(U.sun.xyz);
  let sunSep = acos(clamp(dot(rd, sunDirC), -1.0, 1.0));
  let pixAngS = 2.0 * U.fwd.w / U.scr.y;
  let discCover = 1.0 - smoothstep(U.sun.w - pixAngS, U.sun.w + pixAngS, sunSep);
  if (discCover > 0.0 && planetHit.x <= 0.0 && t < length(U.sun.xyz)) {
    let tView = 1.0 - o.col.a;
    // direct beam: the dense B-ring core is opaque (directBeamTau in rings.js)
    let tauSun = tau * (1.0 + 2.0 * smoothstep(2.0, 3.7, tau));
    let tSun = 1.0 - (1.0 - exp(-tauSun / muV)) * edgeFade * nearA;
    let seen = clamp(tSun * 2e5, 0.0, 1.0);
    let radiance = min(8.0, 5.2 / max(U.misc2.z, 1e-3));
    o.col = vec4f(o.col.rgb + vec3f(1.0, 0.96, 0.88) * radiance * discCover * max(seen - tView, 0.0), o.col.a);
  }
  // The fragments sit on both sides of the plane: near the camera the sheet
  // writes the depth of a plane just below them, so it neither cuts them in
  // half nor lets the planet's haze shine through. Where the Sun is behind it,
  // it only has to pass the depth test of the planet (W_SUNVIS reads the rest).
  let behind = select(1e-9, depthOf(planetHit.x / rdoELen * 0.9995, rd), planetHit.x > 0.0)
    + select(0.0, depthOf(limbHit.x / rdoELen * 0.9995, rd), planetHit.x <= 0.0 && limbHit.x > 0.0);
  let below = max(depthOf(t * (1.0 + 1.8e-4 * b.e.x / max(abs(ro.z), 1e-7)), rd), behind);
  o.d = select(depthOf(t, rd), select(below, behind, discCover > 0.0 || nearA < 0.5), nearC < 0.999);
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
  let nearFade = select(1.0, smoothstep(0.28, 0.68, ringCamD), b.k.w < 0.5);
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
// swarm of water-ice pieces on individual orbits. Eight persistent nested
// cascades follow the camera with NO inner cascade deletion and NO 1e-9 depth
// pop: distant boulders render via an analytic ellipsoid impostor (vsFar/fsFar)
// and seamlessly promote into full 3D raymarched crystalline shards up close.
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
const LEVELS: u32 = ${RING_NEAR_LEVELS}u;
const GRID: u32 = ${RING_NEAR_GRID}u;
struct O {
  @builtin(position) p: vec4f,
  @location(0) @interpolate(flat) centre: vec4f,   // camera to fragment centre, size
  @location(1) @interpolate(flat) rot: vec4f,
  @location(2) @interpolate(flat) axes: vec4f,     // ellipsoid axes, seed
  @location(3) @interpolate(flat) col: vec3f,
  @location(4) @interpolate(flat) sun: vec3f,      // direction to the Sun, world
  @location(5) @interpolate(flat) fill: vec4f,     // lit face of the ring plane, strength
  @location(6) @interpolate(flat) fadePix: vec2f,  // x: outer/altitude fade, y: screen radius (px)
  @location(7) @interpolate(flat) satShine: vec4f, // direction toward Saturn xyz, strength w
};
fn evalRingRock(vi: u32, ii: u32, isFar: bool) -> O {
  var o: O;
  o.p = vec4f(9.0, 9.0, 0.0, 1.0);
  let b = B[u32(RPU.v.x)];
  let Rp = b.e.x;
  let level = ii / (GRID * GRID);
  if (level >= LEVELS) { return o; }
  let k = ii % (GRID * GRID);
  let cell = 2.2e-5 * pow(1.85, f32(level)); // planet radii (1.3 km .. 100 km)
  let cam = w2b(b, U.cam.xyz - b.c.xyz) / Rp;
  let halfR = (f32(GRID) * 0.5 - 1.0) * cell;
  let fwdXY = w2b(b, U.fwd.xyz).xy;
  let fwdLen = length(fwdXY);
  let reach = halfR * (0.96 + 0.32 * fwdLen);
  if (abs(cam.z) > reach * 1.02) { return o; }
  let centre = cam.xy + fwdXY * (halfR * 0.38);
  let half = i32(GRID / 2u);
  let lane = i32(floor(length(centre) / cell)) + i32(k / GRID) - half;
  let laneR = (f32(lane) + 0.5) * cell;
  if (laneR < b.g.y - cell || laneR > b.g.z + cell) { return o; }
  let slotsPerRev = max(i32(round(TAU * laneR / cell)), 16);
  let slotAngle = TAU / f32(slotsPerRev);
  let turn = (RPU.w.y * TAU / (max(RPU.v.w, 0.01) * pow(laneR, 1.5)) - RPU.w.x) * RPU.v.y;
  let rawSlot = i32(floor((atan2(centre.y, centre.x) - turn) / slotAngle)) + i32(k % GRID) - half;
  let slot = ((rawSlot % slotsPerRev) + slotsPerRev) % slotsPerRev;
  let h = pcg3(vec3u(bitcast<u32>(lane), u32(slot), level));
  let h2 = pcg3(vec3u(u32(slot), level + 7u, bitcast<u32>(lane)));
  let h3 = pcg3(vec3u(level + 3u, bitcast<u32>(lane), u32(slot)));
  let r = (f32(lane) + 0.1 + 0.8 * h.x) * cell;
  if (r < b.g.y || r > b.g.z) { return o; }
  let norm = clamp((r - b.g.y) / max(b.g.z - b.g.y, 1e-4), 0.0, 1.0);
  let lut = textureSampleLevel(tRingLut, sRingLut, vec2f(norm, 0.5), 0.0);
  let tau = lut.r * 4.5;
  let warmth = lut.b;
  let th = (f32(slot) + 0.1 + 0.8 * h.y) * slotAngle + turn;
  // Organic 22-deg-canted self-gravity wake clustering: boulders gather into choppy wakes.
  let wakePhase = r * 9000.0 + th * 5900.0 + sin(r * 1300.0 - th * 850.0) * 2.4;
  let wakeBoost = 0.72 + 0.56 * (0.5 + 0.5 * sin(wakePhase));
  let rockMask = 1.0 - smoothstep(0.45, 0.85, lut.a);
  if (h2.x > min(tau * 1.85 * wakeBoost * rockMask, 0.93)) { return o; }
  // Steep size distribution, the same in every cascade; the real boulders are
  // metres wide, these stop at ~4 km so they never read from far away.
  let rawSize = cell * (0.060 + 0.060 * sqr(h2.y) + 0.110 * pow(max(h2.y, 1e-6), 7.0));
  let sizeR = rawSize / (1.0 + rawSize / 1.0e-4);
  let size = sizeR * Rp;
  let halfH = max(cell * 0.10, sizeR * 0.8);
  let local = vec3f(r * cos(th), r * sin(th), (h.z + h2.z - 1.0) * halfH) * Rp;
  let wp = b.c.xyz + b2w(b, local);
  let d = wp - U.cam.xyz;
  let zf = dot(d, U.fwd.xyz);
  let dist = length(d);
  let rDist = dist / Rp;
  let jitter = (fract(h3.x * 7.13 + h3.z * 3.7) - 0.5) * 0.24;
  // Persistent cascades: NO inner fade so coarser boulders stay until near-clip.
  var fade = 1.0 - smoothstep(reach * (0.70 + jitter), reach * (0.98 + jitter * 0.15), rDist);
  fade *= smoothstep(size * 1.7, size * 2.9, dist) * smoothstep(size * 1.35, size * 2.1, zf);
  if (fade <= 0.01 || size <= 0.0 || dist < size * 1.7 || zf <= size * 1.35) { return o; }
  // Radius in SCREEN pixels: a photo renders U.solar.w pixels per screen
  // pixel, and must pick the same impostor/raymarch level as the screen.
  let pix = size * (U.scr.y * 0.5) / (zf * U.fwd.w) / max(U.solar.w, 1.0);
  if (pix < 0.32) { return o; }
  if (isFar && pix >= 4.2) { return o; }
  if (!isFar && pix < 2.8) { return o; }
  let ndc = vec2f(dot(d, U.rgt.xyz) / U.rgt.w, dot(d, U.upv.xyz) / U.fwd.w) / zf;
  let padScale = select(1.42, 1.18, isFar);
  let padPx = select(2.0, 1.5, isFar);
  let ext = vec2f(1.0 / U.rgt.w, 1.0 / U.fwd.w) * (size * padScale / zf) * (dist / zf) + padPx * U.scr.zw;
  if (abs(ndc.x) > 1.05 + ext.x || abs(ndc.y) > 1.05 + ext.y) { return o; }
  // Early Saturn globe occlusion cull before quaternion/lighting work.
  let toBody = b.c.xyz - U.cam.xyz;
  let bodyLen = length(toBody);
  if (bodyLen > 1e-4) {
    let alongB = dot(d, toBody / bodyLen);
    let perpB = sqrt(max(dot(d, d) - alongB * alongB, 0.0));
    let rGlobe = min(b.e.x, min(b.e.y, b.e.z)) * 0.96;
    if (alongB > bodyLen && perpB * bodyLen < rGlobe * dist) { return o; }
  }
  let corner = vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - 1.0;
  if (isFar) {
    let sinEl = abs(cam.z) / max(rDist, 1e-4);
    let zBias = min(size / max(sinEl, 0.06), zf * 0.015);
    let zTest = max(zf - zBias, U.upv.w * 1.001);
    o.p = vec4f((ndc + corner * ext) * zTest, U.upv.w, zTest);
  } else {
    o.p = vec4f((ndc + corner * ext) * zf, U.upv.w, zf);
  }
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
  // Match the exact Cassini regional colour and local albedo of the ring sheet.
  let ice = saturnRingTint(warmth, r) * mix(vec3f(0.95, 0.93, 0.90), vec3f(1.04, 1.02, 0.99), h.z);
  let albMatch = mix(0.55, 1.18, clamp((lut.g - 0.25) / 0.68, 0.0, 1.0));
  o.col = ice * albMatch * (0.82 + 0.18 * h2.z) * b.s.x * shadow * mix(0.80, 1.0, selfSh);
  o.fadePix = vec2f(fade, pix);
  return o;
}
@vertex fn vsFar(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> O {
  return evalRingRock(vi, ii, true);
}
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> O {
  return evalRingRock(vi, ii, false);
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
  let Fl = qrot(in.rot, in.fill.xyz, -1.0);
  let Sl = qrot(in.rot, in.satShine.xyz, -1.0);
  let V = -rl;
  let mu0 = max(dot(n, Ll), 0.0);
  let mu = max(dot(n, V), 0.05);
  let direct = mix(mu0, 2.0 * mu0 / (mu0 + mu), 0.45);
  let H = normalize(Ll + V);
  let nh = clamp(dot(n, H), 0.0, 1.0);
  let a = 0.42 * 0.42;
  let a2 = a * a;
  let dG = a2 / (PI * sqr(nh * nh * (a2 - 1.0) + 1.0) + 1e-6);
  let fres = 0.03 + 0.97 * pow(max(1.0 - max(dot(n, V), 0.0), 1e-6), 5.0);
  let spec = dG * fres * 0.22 * smoothstep(0.0, 0.18, mu0);
  let sss = pow(max(1.0 - mu, 1e-6), 3.0) * pow(max(dot(V, -Ll), 0.0), 2.5) * 0.36;
  let ringFill = in.fill.w * (0.34 + 0.24 * (0.5 + 0.5 * dot(n, Fl)));
  let satFill = vec3f(1.0, 0.89, 0.72) * in.satShine.w * (0.15 + 0.85 * max(dot(n, Sl), 0.0));
  let litTerm = direct * 1.12 + ringFill + sss + 0.010;
  let col = in.col * litTerm
    + vec3f(0.98, 0.98, 1.0) * spec * (in.col * 1.6)
    + satFill;
  let pixFade = smoothstep(0.32, 1.35, in.fadePix.y);
  let lodKeep = 1.0 - smoothstep(3.6, 4.2, in.fadePix.y);
  let alpha = cover * in.fadePix.x * pixFade * lodKeep;
  if (alpha < 0.005) { discard; }
  return vec4f(col * alpha, alpha);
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
  let maxSteps = i32(clamp(16.0 + in.fadePix.y * max(U.solar.w, 1.0) * 1.3 * U.tone.z, 18.0, 44.0));
  var t = max(bs.x, 0.0);
  var minD = 1e9;
  var minT = t;
  var hit = false;
  for (var i = 0; i < 44; i++) {
    if (i >= maxSteps) { break; }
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
  if (pixPx > 9.0) {
    let microFade = smoothstep(9.0, 28.0, pixPx);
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
  let ringFill = in.fill.w * 0.20 * (0.5 + 0.5 * dot(n, Fl));
  let satFill = vec3f(1.0, 0.89, 0.72) * in.satShine.w * (0.15 + 0.85 * max(dot(n, Sl), 0.0));
  let ao = mix(0.66, 1.0, facet);
  let frost = mix(vec3f(0.96, 0.91, 0.83), vec3f(1.03, 1.02, 1.00), facet);
  let grain = 0.92 + 0.16 * vnoise(pl * 6.0 + in.axes.w);
  let litTerm = direct * 1.02 + ringFill + sss + 0.010;
  let col = in.col * frost * grain * ao * litTerm
    + vec3f(0.98, 0.98, 1.0) * spec * (in.col * 1.6)
    + satFill * ao;
  let lodW = smoothstep(2.8, 3.7, in.fadePix.y);
  let alpha = cover * in.fadePix.x * lodW;
  if (alpha < 0.01) { discard; }
  o.col = vec4f(col * alpha, alpha);
  o.d = depthOf(tc * size, rd);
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

@compute @workgroup_size(8, 8, 1)
fn bake(@builtin(global_invocation_id) id: vec3u) {
  let size = u32(BK.a.x + 0.5);
  let texel = vec2u(id.x, id.y + u32(BK.b.y + 0.5));
  if (texel.x >= size || texel.y >= min(size, u32(BK.b.z + 0.5))) { return; }
  let face = u32(BK.a.z + 0.5);
  let uv = (vec2f(texel) + 0.5) / f32(size) * 2.0 - 1.0;
  let d = cubeFaceDir(uv, face);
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

// Compute pass of field-bake.js, appended to each body shader in turn: it only
// reaches that shader's fieldTexel(), so it can reuse group 0.
const W_FIELD_BAKE = /*wgsl*/`
struct FieldP { a: vec4f, b: vec4f }; // size, layer, face, kind; seed, first row
@group(0) @binding(0) var<uniform> FK: FieldP;
@group(0) @binding(1) var oField: texture_storage_2d_array<rgba16float, write>;
@compute @workgroup_size(8, 8, 1)
fn fieldBake(@builtin(global_invocation_id) id: vec3u) {
  let size = u32(FK.a.x + 0.5);
  let texel = vec2u(id.x, id.y + u32(FK.b.y + 0.5));
  if (texel.x >= size || texel.y >= size) { return; }
  let layer = u32(FK.a.y + 0.5);
  let face = u32(FK.a.z + 0.5);
  let d = cubeFaceDir((vec2f(texel) + 0.5) / f32(size) * 2.0 - 1.0, face);
  textureStore(oField, texel, layer * 6u + face, fieldTexel(u32(FK.a.w + 0.5), layer, d, FK.b.x));
}
`;
