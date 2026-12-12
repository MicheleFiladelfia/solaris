// ============================================================================
// events.js — curated astronomical events used by the Events popover.
// Each entry: [id, title, ISO instant, target body id, optional arrival view
// { look: body id to face, fov: degrees }].
// ============================================================================

const EVENTS = [
  ['eclipse26', '2026 Total Solar Eclipse', '2026-08-12T17:47:00Z', 'moon', { look: 'earth', fov: 4 }],
  ['lunar26', '2026 Blood Moon Eclipse', '2026-03-03T11:33:00Z', 'earth', { look: 'moon', fov: 3 }],
  ['eclipse27', '2027 Century Solar Eclipse', '2027-08-02T10:07:00Z', 'moon', { look: 'earth', fov: 4 }],
  ['rings25', 'Saturn Ring-Plane Crossing', '2025-03-23T16:00:00Z', 'earth', { look: 'saturn', fov: 1 }],
  ['conj20', '2020 Great Conjunction', '2020-12-21T18:20:00Z', 'earth', { look: 'jupiter', fov: 4 }],
  ['mars25', '2025 Mars Opposition', '2025-01-16T02:00:00Z', 'earth', { look: 'mars', fov: 1 }],
  // transits: from Earth, facing the Sun through a narrow field
  ['venus04', '2004 Transit of Venus', '2004-06-08T08:20:00Z', 'earth', { look: 'sun', fov: 9 }],
  ['venus12', '2012 Transit of Venus', '2012-06-06T01:29:00Z', 'earth', { look: 'sun', fov: 9 }],
  ['merc19', '2019 Transit of Mercury', '2019-11-11T15:20:00Z', 'earth', { look: 'sun', fov: 4 }],
  ['merc32', '2032 Transit of Mercury', '2032-11-13T08:54:00Z', 'earth', { look: 'sun', fov: 4 }],
  ['align40', '2040 Planetary Alignment', '2040-09-08T12:00:00Z', 'earth', { look: 'jupiter', fov: 35 }],
  ['halley10', '1910 Halley Perihelion', '1910-04-20T05:02:00Z', 'halley'],
  ['halley86', '1986 Halley Perihelion', '1986-02-09T11:02:00Z', 'halley'],
  ['halley61', '2061 Halley Perihelion', '2061-07-28T12:00:00Z', 'halley'],
  ['halebopp97', 'Comet Hale-Bopp at Perihelion', '1997-04-01T03:21:00Z', 'halebopp'],
  ['neowise20', 'Comet NEOWISE at Perihelion', '2020-07-03T16:19:00Z', 'neowise'],
  ['halebopp97e', 'Hale-Bopp Seen from Earth', '1997-03-23T00:00:00Z', 'earth', { look: 'halebopp', fov: 30 }],
  ['neowise20e', 'NEOWISE Seen from Earth', '2020-07-17T00:00:00Z', 'earth', { look: 'neowise', fov: 30 }],
  ['oumuamua17', 'ʻOumuamua Perihelion', '2017-09-09T11:42:00Z', 'oumuamua'],
  ['atlas25', '3I/ATLAS Perihelion', '2025-10-29T11:30:00Z', 'atlas3i'],
  ['atlas26', '3I/ATLAS Passes Jupiter', '2026-03-16T12:00:00Z', 'atlas3i'],
  // weather and impacts the simulation draws on their real dates
  ['earthrise68', 'Earthrise (Apollo 8)', '1968-12-24T16:40:00Z', 'moon', { look: 'earth', fov: 25, limb: 0.06, rise: -1.5 }],
  ['voyager79', 'Voyager 1 at Jupiter', '1979-03-05T12:05:00Z', 'voyager1', { look: 'jupiter', fov: 55 }],
  ['voyager80', 'Voyager 1 at Saturn', '1980-11-12T23:46:00Z', 'voyager1', { look: 'saturn', fov: 55 }],
  ['voyager86', 'Voyager 2 at Uranus', '1986-01-24T17:59:00Z', 'voyager2', { look: 'uranus', fov: 55 }],
  ['voyager89', 'Voyager 2 at Neptune', '1989-08-24T18:00:00Z', 'voyager2', { look: 'neptune', fov: 12 }],
  // Voyager 1 turned round from 40 AU and photographed Earth 3.3 deg from the Sun
  ['palebluedot', 'Pale Blue Dot (Voyager 1)', '1990-02-14T04:48:00Z', 'voyager1', { look: 'earth', fov: 6 }],
  ['sl9', 'Shoemaker-Levy 9 Hits Jupiter', '1994-07-18T10:00:00Z', 'jupiter'],
  ['gws11', "Saturn's Great White Storm", '2011-01-15T12:00:00Z', 'saturn'],
  ['dust18', '2018 Mars Global Dust Storm', '2018-07-01T12:00:00Z', 'mars'],
  // meteor shower maxima: the instant the Sun reaches the IMO solar longitude
  ['gem26', '2026 Geminid Meteor Shower Peak', '2026-12-14T13:45:00Z', 'earth'],
  ['per27', '2027 Perseid Meteor Shower Peak', '2027-08-13T08:12:00Z', 'earth'],
];

// ---------------------------------------------------------------------------
// Dated weather on the giants (days from J2000; latitudes and longitudes in
// radians, east positive). The shaders read these tables as WGSL constants.
// Saturn's Great White Spots: name, eruption day, latitude, head longitude.
const SATURN_STORMS = [
  ['1876', -44949.5, 0.03, 0.40], ['1903', -35264.5, 0.63, 2.10], ['1933', -24257.5, 0.04, 4.00],
  ['1960', -14520.5, 1.01, 5.20], ['1990', -3386.5, 0.21, 0.90], ['2010', 3990.5, 0.615, 1.55],
];
// Neptune's observed dark spots: name, first and last day, latitude,
// longitude at J2000, half-length, half-height, westward drift (rad/day),
// strength of the companion cirrus.
const NEPTUNE_SPOTS = [
  ['Great Dark Spot', -4383.5, -1979.5, -0.32, -1.85, 0.235, 0.100, 0.0004, 1.0],
  ['NGDS-32', -1887.5, -1126.5, 0.56, 0.60, 0.170, 0.075, 0.0004, 1.0],
  ['SDS-2015', 5598.5, 6633.5, -0.79, 2.40, 0.090, 0.045, 0.0003, 0.6],
  ['NDS-2018', 6817.5, 8186.5, 0.40, -0.80, 0.170, 0.080, 0.0004, 1.0],
];
// Jupiter's South Equatorial Belt fades: fade starts, fully faded, revival
// outbreak, depth of the fade.
const SEB_FADES = [
  [-3958.5, -3836.5, -3451.5, 1.0], [-2678.5, -2556.5, -2459.5, 0.6], [3407.5, 3772.5, 3964.5, 1.0],
];
// Shoemaker-Levy 9 fragments: name, impact day, System III east longitude,
// relative scar size.
const SL9_IMPACTS = [
  ['A', -1994.659, 3.0543, 0.6], ['C', -1994.200, 2.3562, 0.7], ['D', -1994.004, -0.5760, 0.5],
  ['E', -1993.867, -2.6704, 0.8], ['G', -1993.185, -0.4363, 1.0], ['H', -1992.687, -1.7104, 0.8],
  ['K', -1992.069, 1.3963, 0.9], ['L', -1991.572, 0.2618, 1.0], ['Q1', -1990.658, -0.8203, 0.7],
  ['R', -1990.269, -0.6807, 0.6], ['S', -1989.865, -0.5585, 0.7], ['W', -1989.162, 1.3439, 0.6],
];

/** The dated weather visible on a giant at `days`: [{ key, name }]. */
function datedWeather(bodyId, days) {
  const out = [];
  if (bodyId === 'jupiter') {
    const first = SL9_IMPACTS[0][1];
    if (days >= first && days < first + 400) out.push({ key: 'sl9Scars', name: '' });
    for (const [start, full, revival, depth] of SEB_FADES) {
      if (days >= start && days < revival && depth > 0) out.push({ key: days < full ? 'sebFading' : 'sebFaded', name: '' });
      else if (days >= revival && days < revival + 120) out.push({ key: 'sebRevival', name: '' });
    }
  } else if (bodyId === 'saturn') {
    for (const [year, day] of SATURN_STORMS) {
      if (days >= day && days < day + 250) out.push({ key: 'greatWhiteSpot', name: year });
    }
  } else if (bodyId === 'neptune') {
    for (const [name, first, last] of NEPTUNE_SPOTS) {
      if (days >= first && days < last) out.push({ key: 'darkSpot', name });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Planet-encircling dust storms on Mars (Mariner 9 arrived inside the 1971
// one; the 2018 storm ended Opportunity): onset, fully global, cleared, in
// days from J2000. The airborne dust peaks at ~6x the clear-season load.
const MARS_DUST_STORMS = [
  [-10328.5, -10300.5, -10213.5],
  [-8355.5, -8332.5, -8188.5],
  [541.5, 560.5, 667.5],
  [2727.5, 2751.5, 2828.5],
  [6723.5, 6744.5, 6846.5],
];

/** Dust multiplier from a global storm at `days` (1 when there is none). */
function globalDustStorm(days) {
  for (const [onset, peak, clear] of MARS_DUST_STORMS) {
    if (days < onset || days > clear) continue;
    const rise = smoothstep(onset, peak, days);
    const decay = 1 - smoothstep(peak + 0.25 * (clear - peak), clear, days);
    return 1 + 5 * rise * decay;
  }
  return 1;
}

// ---------------------------------------------------------------------------
// Meteor showers (IMO working list): name, solar longitude of maximum (deg,
// J2000 equinox), zenithal hourly rate at maximum, half-width (deg of solar
// longitude). The Earth shader draws its meteors from the same table.
const METEOR_SHOWERS = [
  ['Quadrantids', 283.15, 110, 0.45],
  ['Lyrids', 32.32, 18, 0.8],
  ['Eta Aquariids', 45.5, 50, 3.0],
  ['Perseids', 140.0, 100, 2.0],
  ['Orionids', 208.0, 20, 3.0],
  ['Leonids', 235.27, 15, 1.0],
  ['Geminids', 262.2, 150, 1.2],
  ['Ursids', 270.7, 10, 0.5],
];
const SPORADIC_ZHR = 8;

/** Apparent solar longitude (deg, J2000 equinox), low-precision Meeus. */
function solarLongitudeJ2000(days) {
  const meanAnomaly = (357.529 + 0.98560028 * days) * DEG;
  const longitude = 280.46 + (0.9856474 - 0.0000382) * days
    + 1.915 * Math.sin(meanAnomaly) + 0.020 * Math.sin(2 * meanAnomaly) - 0.0057;
  return ((longitude % 360) + 360) % 360;
}

/** The strongest active shower and the total rate: { name, zhr, total }. */
function meteorShowerActivity(days) {
  const solarLongitude = solarLongitudeJ2000(days);
  let best = null;
  let total = SPORADIC_ZHR;
  for (const [name, peak, rate, width] of METEOR_SHOWERS) {
    const offset = ((solarLongitude - peak + 540) % 360) - 180;
    const zhr = rate * Math.exp(-((offset / width) ** 2));
    total += zhr;
    if (!best || zhr > best.zhr) best = { name, zhr };
  }
  return { name: best.name, zhr: best.zhr, total };
}
