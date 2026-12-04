// ============================================================================
// vsop87.js — heliocentric VSOP87D positions for the eight major planets.
// The coefficients live in vsop87-data.js (truncated top terms), so the
// ephemeris is deterministic and single-file, with no external data file.
// ============================================================================

const VSOP87_MILLENNIA_DAYS = 365250;

/** Evaluate one VSOP series (L, B or R) in its native units. */
function vsop87Series(series, tau) {
  let sum = 0;
  let power = 1;
  for (let n = 0; n < 6; n++) {
    const terms = series[String(n)];
    if (!terms) continue;
    let termSum = 0;
    for (let i = 0; i < terms.length; i++) {
      const [a, b, c] = terms[i];
      termSum += a * cos(b + c * tau);
    }
    sum += termSum * power;
    power *= tau;
  }
  return sum;
}

/**
 * Heliocentric ecliptic rectangular coordinates in AU from VSOP87D.
 * `days` is days since J2000. Returns null for bodies without a VSOP table
 * (dwarfs, asteroids, Halley), which keep their JPL osculating elements.
 */
function vsop87Position(planetId, days, out) {
  const data = VSOP87_DATA[planetId];
  if (!data) return null;
  const tau = days / VSOP87_MILLENNIA_DAYS;
  const longitude = vsop87Series(data.L, tau);
  const latitude = vsop87Series(data.B, tau);
  const radius = vsop87Series(data.R, tau);
  const cosB = cos(latitude);
  const x = radius * cosB * cos(longitude);
  const y = radius * cosB * sin(longitude);
  const z = radius * sin(latitude);
  if (out) {
    out[0] = x;
    out[1] = y;
    out[2] = z;
  }
  return { x, y, z, radius, longitude, latitude };
}
