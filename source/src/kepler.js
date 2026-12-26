// ============================================================================
// kepler.js — two-body orbital mechanics.
// Pure functions only: the solver, the JPL element evaluator, vis-viva speed.
// ============================================================================

/**
 * Solve Kepler's equation E - e·sin(E) = M for the eccentric anomaly.
 *
 * Newton alone diverges for high eccentricities (Halley, e≈0.967) when the
 * normalized mean anomaly is near ±π. For e ≥ 0.8 we therefore bracket the
 * monotone residual and bisect first, then polish with Newton.
 */
function eccentricAnomaly(meanAnomaly, eccentricity) {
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
  return E;
}

/** True anomaly of an eccentric anomaly. */
function trueAnomalyOf(E, eccentricity) {
  return 2 * atan2(
    sqrt(1 + eccentricity) * sin(E / 2),
    sqrt(1 - eccentricity) * cos(E / 2),
  );
}

/**
 * Kepler's equation, returning [eccentric anomaly, true anomaly]. The frame
 * loop calls eccentricAnomaly() and trueAnomalyOf() instead, which allocate
 * nothing.
 */
function solveKepler(meanAnomaly, eccentricity) {
  const E = eccentricAnomaly(meanAnomaly, eccentricity);
  return [E, trueAnomalyOf(E, eccentricity)];
}

/**
 * Ecliptic heliocentric position (AU) from JPL approximate elements.
 * `T` is centuries past J2000; `out` receives [x, y, z].
 * Returns the heliocentric distance in AU.
 */
function heliocentricPosition(elements, T, out) {
  if (elements[1] >= 1) return hyperbolicPosition(elements, T * JULIAN_CENTURY_DAYS, out);
  const a = elements[0] + elements[6] * T;
  const e = elements[1] + elements[7] * T;
  const I = (elements[2] + elements[8] * T) * DEG;
  const L = (elements[3] + elements[9] * T) * DEG;
  const longitudeOfPerihelion = (elements[4] + elements[10] * T) * DEG;
  const ascendingNode = (elements[5] + elements[11] * T) * DEG;

  const argumentOfPerihelion = longitudeOfPerihelion - ascendingNode;
  const trueAnomaly = trueAnomalyOf(eccentricAnomaly(L - longitudeOfPerihelion, e), e);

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

/** Gaussian gravitational constant (rad/day, AU^1.5). */
const GAUSS_K = 0.01720209895;

/**
 * Unbound (interstellar) orbits. Elements use the same slots with a
 * different meaning: [q AU, e > 1, i, perihelion time (days from J2000),
 * longitude of perihelion, node]. Solves e·sinh H − H = M by Newton from
 * asinh(M/e), which converges for every e > 1.
 */
function hyperbolicPosition(elements, days, out) {
  const q = elements[0], e = elements[1];
  const I = elements[2] * DEG;
  const ascendingNode = elements[5] * DEG;
  const argumentOfPerihelion = elements[4] * DEG - ascendingNode;
  const a = q / (e - 1);
  const M = GAUSS_K / (a * sqrt(a)) * (days - elements[3]);
  let H = Math.asinh(M / e);
  for (let i = 0; i < 30; i++) {
    const delta = (e * Math.sinh(H) - H - M) / (e * Math.cosh(H) - 1);
    H -= delta;
    if (abs(delta) < 1e-12) break;
  }
  const trueAnomaly = 2 * atan(sqrt((e + 1) / (e - 1)) * Math.tanh(H / 2));
  const r = q * (1 + e) / (1 + e * cos(trueAnomaly));
  const u = trueAnomaly + argumentOfPerihelion;
  const cu = cos(u), su = sin(u);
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
  const trueAnomaly = orbit.e > 1e-4
    ? trueAnomalyOf(eccentricAnomaly(meanAnomaly, orbit.e), orbit.e)
    : meanAnomaly;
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
  // a < 0 on an unbound (hyperbolic) orbit: v² = GM (2/r + 1/|a|)
  if (!Number.isFinite(rAU) || !Number.isFinite(aAU) || rAU <= 0 || aAU === 0) return 0;
  return EARTH_ORBITAL_SPEED_KMS * sqrt(max(2 / rAU - 1 / aAU, 0));
}

// ---------------------------------------------------------------------------
// Spacecraft state vectors. JPL Horizons gives an osculating position/velocity
// at a reference epoch; these helpers turn it into Keplerian elements in the
// ecliptic frame and propagate the result with the relevant central gravity.
// ---------------------------------------------------------------------------

function vecDot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function vecCross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

/** Convert an ecliptic state vector (km, km/s) into osculating elements. */
function stateToElements(r, v, mu) {
  const rn = hypot(r[0], r[1], r[2]);
  const a = 1 / max(2 / rn - vecDot3(v, v) / mu, 1e-12);
  const h = vecCross3(r, v);
  const hn = hypot(h[0], h[1], h[2]);
  const n = [-h[1], h[0], 0];
  const nn = hypot(n[0], n[1], n[2]);
  const vxh = vecCross3(v, h);
  const evec = [
    vxh[0] / mu - r[0] / rn,
    vxh[1] / mu - r[1] / rn,
    vxh[2] / mu - r[2] / rn,
  ];
  const e = hypot(evec[0], evec[1], evec[2]);
  const inc = acos(clamp(h[2] / hn, -1, 1));
  const node = atan2(n[1], n[0]);
  let w = 0;
  let nu = 0;
  if (e > 1e-8) {
    w = acos(clamp(vecDot3(n, evec) / max(nn * e, 1e-12), -1, 1));
    if (evec[2] < 0) w = TAU - w;
    nu = acos(clamp(vecDot3(evec, r) / max(e * rn, 1e-12), -1, 1));
    if (vecDot3(r, v) < 0) nu = TAU - nu;
  } else {
    // Circular orbit: the argument of periapsis is undefined, so put the
    // reference direction on the node and use the argument of latitude.
    const p = [cos(node), sin(node), 0];
    const q = vecCross3(h, p);
    const qn = hypot(q[0], q[1], q[2]) || 1;
    nu = atan2(vecDot3(r, q) / qn, vecDot3(r, p));
  }
  const E = 2 * atan2(sqrt(1 - e) * sin(nu / 2), sqrt(1 + e) * cos(nu / 2));
  const M = E - e * sin(E);
  const periodDays = TAU * sqrt(max(a, 1e-9) ** 3 / mu) / 86400;
  return { a, e, inc, node, w, M, P: periodDays };
}

/** Position (km, ecliptic J2000) of a Keplerian element set after dt days. */
function elementsPosition(elements, dtDays) {
  const M = elements.M + TAU * dtDays / max(elements.P, 1e-9);
  const E = eccentricAnomaly(M, elements.e);
  const nu = 2 * atan2(
    sqrt(1 + elements.e) * sin(E / 2),
    sqrt(1 - elements.e) * cos(E / 2),
  );
  const radius = elements.a * (1 - elements.e * elements.e)
    / max(1 + elements.e * cos(nu), 1e-9);
  const u = nu + elements.w;
  const ci = cos(elements.inc);
  const si = sin(elements.inc);
  const cn = cos(elements.node);
  const sn = sin(elements.node);
  return [
    radius * (cn * cos(u) - sn * sin(u) * ci),
    radius * (sn * cos(u) + cn * sin(u) * ci),
    radius * sin(u) * si,
  ];
}

/**
 * Reconstruct a Sun-Earth L2 probe from the Earth vector plus the local
 * halo offset (sunward, transverse, north) measured at the reference epoch.
 */
function l2ProbePosition(earth, offset, l2Distance) {
  const d = hypot(earth[0], earth[1], earth[2]) || 1;
  const outward = [earth[0] / d, earth[1] / d, earth[2] / d];
  const zx = outward[2];
  const zh = [-outward[0] * zx, -outward[1] * zx, 1 - outward[2] * zx];
  const zn = hypot(zh[0], zh[1], zh[2]) || 1;
  zh[0] /= zn; zh[1] /= zn; zh[2] /= zn;
  const y = vecCross3(zh, outward);
  const r = l2Distance + offset[0];
  return [
    earth[0] + outward[0] * r + y[0] * offset[1] + zh[0] * offset[2],
    earth[1] + outward[1] * r + y[1] * offset[1] + zh[1] * offset[2],
    earth[2] + outward[2] * r + y[2] * offset[1] + zh[2] * offset[2],
  ];
}

/**
 * Mean longitude (deg) of a comet whose mean anomaly is anchored to a list of
 * perihelion dates (days since J2000): uniform within each return.
 */
function anchoredMeanLongitude(perihelia, elements, days) {
  let k = 0;
  while (k < perihelia.length - 2 && days > perihelia[k + 1]) k++;
  const t0 = perihelia[k], t1 = perihelia[k + 1];
  return elements[4] + 360 * (days - t0) / (t1 - t0);
}
