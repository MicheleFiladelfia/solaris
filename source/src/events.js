// ============================================================================
// events.js — curated astronomical events used by the Events popover.
// Each entry: [id, title, ISO instant, target body id].
// ============================================================================

const EVENTS = [
  ['eclipse26', '2026 Total Solar Eclipse', '2026-08-12T17:47:00Z', 'earth'],
  ['lunar26', '2026 Blood Moon Eclipse', '2026-03-03T11:33:00Z', 'moon'],
  ['eclipse27', '2027 Century Solar Eclipse', '2027-08-02T10:07:00Z', 'earth'],
  ['rings25', 'Saturn Ring-Plane Crossing', '2025-03-23T16:00:00Z', 'saturn'],
  ['conj20', '2020 Great Conjunction', '2020-12-21T18:20:00Z', 'jupiter'],
  ['mars25', '2025 Mars Opposition', '2025-01-16T02:00:00Z', 'mars'],
  ['merc32', '2032 Transit of Mercury', '2032-11-13T08:54:00Z', 'mercury'],
  ['align40', '2040 Planetary Alignment', '2040-09-08T12:00:00Z', 'sun'],
  ['halley10', '1910 Halley Perihelion', '1910-04-20T05:02:00Z', 'halley'],
  ['halley86', '1986 Halley Perihelion', '1986-02-09T11:02:00Z', 'halley'],
  ['halley61', '2061 Halley Perihelion', '2061-07-28T12:00:00Z', 'halley'],
  ['oumuamua17', 'ʻOumuamua Perihelion', '2017-09-09T11:42:00Z', 'oumuamua'],
  ['atlas25', '3I/ATLAS Perihelion', '2025-10-29T11:30:00Z', 'atlas3i'],
  ['atlas26', '3I/ATLAS Passes Jupiter', '2026-03-16T12:00:00Z', 'atlas3i'],
  // weather and impacts the simulation draws on their real dates
  ['voyager89', 'Voyager 2 at Neptune: the Great Dark Spot', '1989-08-25T03:56:00Z', 'neptune'],
  ['sl9', 'Comet Shoemaker-Levy 9 Hits Jupiter', '1994-07-18T10:00:00Z', 'jupiter'],
  ['gws11', "Saturn's Great White Storm", '2011-01-15T12:00:00Z', 'saturn'],
  ['dust18', '2018 Mars Global Dust Storm', '2018-07-01T12:00:00Z', 'mars'],
  // meteor shower maxima: the instant the Sun reaches the IMO solar longitude
  ['gem26', '2026 Geminid Meteor Shower Peak', '2026-12-14T13:45:00Z', 'earth'],
  ['per27', '2027 Perseid Meteor Shower Peak', '2027-08-13T08:12:00Z', 'earth'],
];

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
