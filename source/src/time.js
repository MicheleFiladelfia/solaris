// ============================================================================
// time.js — simulation clock, safe date conversion, and user-facing formatting.
// The UI clock is intentionally clamped to 1800–2100: the truncated VSOP87D
// series and the JPL approximate elements are only valid near that range, and
// the clamp keeps every Date arithmetic operation finite even under extreme
// time acceleration.
// ============================================================================

const EPOCH = Date.UTC(2000, 0, 1, 12); // J2000.0, in milliseconds
const MS_PER_DAY = 864e5;
const SECONDS_PER_DAY = 86400;
const JULIAN_CENTURY_DAYS = 36525;
const LIGHT_SECONDS_PER_AU = 499.004784;

/** First supported simulation day (1800-01-01 12:00 UTC). */
const SIM_MIN = (Date.UTC(1800, 0, 1, 12) - EPOCH) / MS_PER_DAY;
/** Last supported simulation day (2100-01-01 12:00 UTC). */
const SIM_MAX = (Date.UTC(2100, 0, 1, 12) - EPOCH) / MS_PER_DAY;

const clampSimulationDays = (days) => (Number.isFinite(days) ? clamp(days, SIM_MIN, SIM_MAX) : 0);

/** Convert simulation days to a Date, or null for non-finite/out-of-Date-range input. */
function simulationDaysToDate(days) {
  if (!Number.isFinite(days)) return null;
  const timestamp = EPOCH + days * MS_PER_DAY;
  return Math.abs(timestamp) > 8.64e15 ? null : new Date(timestamp);
}

const formatDate = (days) => {
  const date = simulationDaysToDate(days);
  return date ? date.toISOString().slice(0, 10) : '—';
};

const formatTime = (days) => {
  const date = simulationDaysToDate(days);
  return date ? date.toISOString().slice(11, 19) + ' UTC' : '—';
};

/** Longest frame, in seconds, that a fast clock advances over: a hitch or a hidden tab must not jump years. */
const MAX_CLOCK_STEP_SECONDS = 0.1;

/**
 * Days the simulation clock moves over a frame of `seconds` at `rate` days per
 * second. At real time or slower it keeps step with the wall clock, so a slow
 * GPU or a tab left in the background does not leave "real time" behind the
 * real clock; faster rates move at most MAX_CLOCK_STEP_SECONDS of their own.
 */
function simulationStepDays(seconds, rate) {
  if (!(seconds > 0) || !rate) return 0;
  return (abs(rate) <= 1 / SECONDS_PER_DAY ? seconds : min(seconds, MAX_CLOCK_STEP_SECONDS)) * rate;
}

const currentSimulationDay = () => clampSimulationDays((Date.now() - EPOCH) / MS_PER_DAY);

/** Convert any JS timestamp (ms) to a clamped simulation day. */
const timestampToSimulationDay = (timestamp) => clampSimulationDays((timestamp - EPOCH) / MS_PER_DAY);

/**
 * An ISO 8601 date (a year, a month or a day), the day optionally with a time
 * and a zone. A '+' typed in a link reaches the page as a space, so a space
 * before the zone offset counts as '+'.
 */
const DATE_QUERY = /^(\d{4})(?:-(\d{2})(?:-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?(Z|[+\- ]\d{2}:?\d{2})?)?)?)?$/i;
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * Parse a date or ISO timestamp string from URL/input into a clamped simulation
 * day, or null. A date alone means noon UTC (on the first day of a bare year
 * or month), and a time without a zone is UTC, like every time the app shows:
 * a link opens on the same instant in every time zone. Other formats are
 * refused rather than left to the browser's own guesses (local time, `12` read
 * as December 2001), and so are dates that do not exist, which some engines
 * roll over into the next month.
 */
function parseDateQuery(value) {
  if (typeof value !== 'string') return null;
  const match = DATE_QUERY.exec(value.trim());
  if (!match) return null;
  const [, year, month = '01', day = '01', hour = '12', minute = '00', second = '00', fraction = '', zone = 'Z'] = match;
  const y = Number(year);
  const m = Number(month);
  const leap = m === 2 && y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
  if (m < 1 || m > 12 || Number(day) < 1 || Number(day) > MONTH_DAYS[m - 1] + (leap ? 1 : 0)) return null;
  const offset = zone.toUpperCase() === 'Z' ? 'Z'
    : `${zone[0] === '-' ? '-' : '+'}${zone.slice(1, 3)}:${zone.slice(-2)}`;
  const timestamp = Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}${fraction}${offset}`);
  return Number.isFinite(timestamp) ? timestampToSimulationDay(timestamp) : null;
}

/** Light travel time from the Sun, formatted for the info card (1 AU ≈ 499.004784 s). */
function formatLightTime(rAU) {
  if (!Number.isFinite(rAU) || rAU <= 0) return '0s';
  const totalSeconds = round(rAU * LIGHT_SECONDS_PER_AU);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
  const hours = floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return `${hours}h ${String(remainingMinutes).padStart(2, '0')}m`;
}
