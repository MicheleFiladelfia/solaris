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

const currentSimulationDay = () => clampSimulationDays((Date.now() - EPOCH) / MS_PER_DAY);

/** Convert any JS timestamp (ms) to a clamped simulation day. */
const timestampToSimulationDay = (timestamp) => clampSimulationDays((timestamp - EPOCH) / MS_PER_DAY);

/** Parse a date or ISO timestamp string from URL/input into a clamped simulation day, or null. */
function parseDateQuery(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? `${trimmed}T12:00:00Z` : trimmed;
  const timestamp = Date.parse(iso);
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
