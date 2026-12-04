// ============================================================================
// kepler.js — two-body orbital mechanics.
// Pure functions only: the solver, the JPL element evaluator, vis-viva speed.
// ============================================================================

/**
 * Solve Kepler's equation E - e·sin(E) = M.
 * Returns [eccentric anomaly, true anomaly].
 *
 * Newton alone diverges for high eccentricities (Halley, e≈0.967) when the
 * normalized mean anomaly is near ±π. For e ≥ 0.8 we therefore bracket the
 * monotone residual and bisect first, then polish with Newton.
 */
function solveKepler(meanAnomaly, eccentricity) {
  const M = ((meanAnomaly + PI) % TAU + TAU) % TAU - PI;
  let E;

  if (eccentricity < 0.8) {
    E = M;
    for (let i = 0; i < 8; i++) {
      const delta = (E - eccentricity * sin(E) - M) / (1 - eccentricity * cos(E));
      E -= delta;
      if (abs(delta) < 1e-12) break;
    }
  } else {
    // E - e·sin(E) is strictly increasing, so its root lies in [M-e, M+e].
    let low = M - eccentricity;
    let high = M + eccentricity;
    for (let i = 0; i < 40; i++) {
      const mid = (low + high) * 0.5;
      if (mid - eccentricity * sin(mid) < M) low = mid; else high = mid;
    }
    E = (low + high) * 0.5;
    for (let i = 0; i < 3; i++) {
      const delta = (E - eccentricity * sin(E) - M) / (1 - eccentricity * cos(E));
      E -= delta;
      if (abs(delta) < 1e-12) break;
    }
  }

  const trueAnomaly = 2 * atan2(
    sqrt(1 + eccentricity) * sin(E / 2),
    sqrt(1 - eccentricity) * cos(E / 2),
  );
  return [E, trueAnomaly];
}

/**
 * Ecliptic heliocentric position (AU) from JPL approximate elements.
 * `T` is centuries past J2000; `out` receives [x, y, z].
 * Returns the heliocentric distance in AU.
 */
function heliocentricPosition(elements, T, out) {
  const a = elements[0] + elements[6] * T;
  const e = elements[1] + elements[7] * T;
  const I = (elements[2] + elements[8] * T) * DEG;
  const L = (elements[3] + elements[9] * T) * DEG;
  const longitudeOfPerihelion = (elements[4] + elements[10] * T) * DEG;
  const ascendingNode = (elements[5] + elements[11] * T) * DEG;

  const argumentOfPerihelion = longitudeOfPerihelion - ascendingNode;
  const [, trueAnomaly] = solveKepler(L - longitudeOfPerihelion, e);

  const r = a * (1 - e * e) / (1 + e * cos(trueAnomaly));
  const argumentOfLatitude = trueAnomaly + argumentOfPerihelion;

  const cu = cos(argumentOfLatitude), su = sin(argumentOfLatitude);
  const cO = cos(ascendingNode), sO = sin(ascendingNode);
  const cI = cos(I), sI = sin(I);

  out[0] = r * (cO * cu - sO * su * cI);
  out[1] = r * (sO * cu + cO * su * cI);
  out[2] = r * (su * sI);
  return r;
}

/**
 * Parent-relative position of a moon on a Keplerian orbit, in Earth radii.
 * `out[0..2]` is the offset, `out[3]` the true anomaly and `out[4]` the
 * argument of latitude. `plane` and `out` are caller-owned scratch arrays so
 * the per-frame path does not allocate.
 */
function moonOrbitOffset(orbit, parentPole, days, plane, out) {
  const meanAnomaly = orbit.phase + TAU * days / orbit.P;
  const [, trueAnomaly] = orbit.e > 1e-4
    ? solveKepler(meanAnomaly, orbit.e)
    : [meanAnomaly, meanAnomaly];
  const radius = orbit.a * (1 - orbit.e * orbit.e) / (1 + orbit.e * cos(trueAnomaly));
  const node = orbit.node + (orbit.nodeRate || 0) * days;
  const argumentOfPerihelion = (orbit.w || 0) + (orbit.wRate || 0) * days;
  const matrix = orbitRotationMatrix(orbit.ref || parentPole, orbit.inc, node, plane);
  const argumentOfLatitude = trueAnomaly + argumentOfPerihelion;
  const x = radius * cos(argumentOfLatitude);
  const y = radius * sin(argumentOfLatitude);
  out[0] = matrix[0] * x + matrix[1] * y;
  out[1] = matrix[3] * x + matrix[4] * y;
  out[2] = matrix[6] * x + matrix[7] * y;
  out[3] = trueAnomaly;
  out[4] = argumentOfLatitude;
  return out;
}

/** Earth's mean orbital speed, used by the vis-viva formula. */
const EARTH_ORBITAL_SPEED_KMS = 29.7846918;
/** Heliocentric orbital speed in km/s: v = v_earth · sqrt(2/r − 1/a). */
function orbitalSpeedKmS(rAU, aAU) {
  if (!Number.isFinite(rAU) || !Number.isFinite(aAU) || rAU <= 0 || aAU <= 0) return 0;
  return EARTH_ORBITAL_SPEED_KMS * sqrt(max(2 / rAU - 1 / aAU, 0));
}
