// Observed-track math for the cockpit, history graphs and dwell detection.
// Pure functions, no DOM. Positions between two real reports are interpolated
// along the great circle and labelled as such; nothing is ever extrapolated
// past the last report, and a value a report did not carry stays unknown.
//
// The shortest-arc angle step follows God's Eye View `src/director/timeline.js`
// and `src/cockpitMath.js` (MIT, rev e4f7698012d547885ca7a2f344e150b1a652bcae,
// see vendor/gods-eye-view/LICENSE); the rest is written for Live Map.

export const EARTH_RADIUS_M = 6371008.8;
// Same gap rule as src/moving-objects/contact-history.js: reports further apart
// than this are two separate legs and are never joined by interpolation.
export const GAP_MS = 600000;
const RAD = Math.PI / 180;

export const finiteOrNull = (value) => (value == null || value === '' || typeof value === 'boolean' || !Number.isFinite(Number(value)) ? null : Number(value));
export const wrapLongitude = (lon) => ((((lon + 180) % 360) + 360) % 360) - 180;
export const normalizeHeading = (deg) => ((deg % 360) + 360) % 360;

/** Signed shortest turn from a to b in degrees, in [-180, 180). */
export function shortestTurn(a, b) {
  return ((((b - a + 540) % 360) + 360) % 360) - 180;
}

export function haversineM(a, b) {
  const dLat = (b.latitude - a.latitude) * RAD;
  const dLon = (b.longitude - a.longitude) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * RAD) * Math.cos(b.latitude * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial great-circle bearing, or null for coincident points. */
export function bearingDeg(a, b) {
  const p1 = a.latitude * RAD, p2 = b.latitude * RAD, dl = (b.longitude - a.longitude) * RAD;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  if (Math.abs(x) < 1e-12 && Math.abs(y) < 1e-12) return null;
  return normalizeHeading(Math.atan2(y, x) / RAD);
}

function toVector({latitude, longitude}) {
  const p = latitude * RAD, l = longitude * RAD;
  return [Math.cos(p) * Math.cos(l), Math.cos(p) * Math.sin(l), Math.sin(p)];
}

/**
 * Great-circle point at fraction f between a and b. Works across the
 * antimeridian and over the poles because it interpolates unit vectors.
 */
export function slerpPosition(a, b, f) {
  const va = toVector(a), vb = toVector(b);
  const dot = Math.max(-1, Math.min(1, va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2]));
  const omega = Math.acos(dot);
  let v;
  if (omega < 1e-12) v = va;
  else {
    const s = Math.sin(omega);
    const wa = Math.sin((1 - f) * omega) / s, wb = Math.sin(f * omega) / s;
    v = [wa * va[0] + wb * vb[0], wa * va[1] + wb * vb[1], wa * va[2] + wb * vb[2]];
  }
  const latitude = Math.atan2(v[2], Math.hypot(v[0], v[1])) / RAD;
  // At a pole the longitude is undefined; keep the nearer endpoint's.
  const longitude = Math.hypot(v[0], v[1]) < 1e-12 ? (f < 0.5 ? a.longitude : b.longitude) : wrapLongitude(Math.atan2(v[1], v[0]) / RAD);
  return {latitude, longitude};
}

/** Keeps only reports with a real position and time, sorted, one per time. */
export function cleanSamples(samples = []) {
  const byTime = new Map();
  for (const s of Array.isArray(samples) ? samples : []) {
    const latitude = finiteOrNull(s?.latitude), longitude = finiteOrNull(s?.longitude), observedAt = finiteOrNull(s?.observedAt);
    if (latitude == null || longitude == null || observedAt == null || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) continue;
    byTime.set(observedAt, {
      latitude, longitude, observedAt,
      altitude: finiteOrNull(s.altitude),
      speed: finiteOrNull(s.speed),
      heading: finiteOrNull(s.heading),
    });
  }
  return [...byTime.values()].sort((x, y) => x.observedAt - y.observedAt);
}

/**
 * Position at time t from observed reports only.
 * state: 'none' (no reports, or t before the first), 'sample' (t is a report),
 * 'interpolated' (between two reports of one leg), 'gap' (between two reports
 * further apart than gapMs: held at the earlier one), 'hold' (after the last
 * report: held there, never extrapolated).
 */
export function positionAt(samples, t, {gapMs = GAP_MS} = {}) {
  const list = cleanSamples(samples);
  if (!list.length || !Number.isFinite(t) || t < list[0].observedAt) return {state: 'none', latitude: null, longitude: null, altitude: null, heading: null, speed: null};
  const last = list.at(-1);
  if (t >= last.observedAt) {
    return {...last, state: t === last.observedAt ? 'sample' : 'hold', sinceReportMs: t - last.observedAt, from: last, to: null, fraction: 0};
  }
  let i = 0;
  while (list[i + 1].observedAt <= t) i++;
  const a = list[i], b = list[i + 1];
  if (t === a.observedAt) return {...a, state: 'sample', sinceReportMs: 0, from: a, to: b, fraction: 0};
  if (b.observedAt - a.observedAt > gapMs) {
    return {...a, state: 'gap', sinceReportMs: t - a.observedAt, gapMs: b.observedAt - a.observedAt, from: a, to: b, fraction: 0};
  }
  const f = (t - a.observedAt) / (b.observedAt - a.observedAt);
  const position = slerpPosition(a, b, f);
  const both = (key) => (a[key] != null && b[key] != null);
  return {
    ...position,
    observedAt: t,
    state: 'interpolated',
    sinceReportMs: t - a.observedAt,
    altitude: both('altitude') ? a.altitude + (b.altitude - a.altitude) * f : null,
    speed: both('speed') ? a.speed + (b.speed - a.speed) * f : null,
    heading: both('heading') ? normalizeHeading(a.heading + shortestTurn(a.heading, b.heading) * f) : null,
    from: a, to: b, fraction: f,
  };
}

/** Plain-language label for a positionAt() state. */
export function positionLabel(fix) {
  const secs = (ms) => (ms < 120000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60000)} min`);
  switch (fix?.state) {
    case 'sample': return 'At a reported position';
    case 'interpolated': return 'Between two reports: interpolated along the great circle';
    case 'gap': return `No reports for ${secs(fix.gapMs)}: holding at the last report, not interpolated`;
    case 'hold': return `Holding at the last report, ${secs(fix.sinceReportMs)} ago. Not extrapolated`;
    default: return 'No reported position';
  }
}

/**
 * Splits saved history into reported-stationary spans and no-data spans.
 * A stationary span needs consecutive reports inside `radiusM` of the span's
 * first report, no gap between them, lasting at least `minMs`. A gap between
 * reports is always 'no-data', even when both ends are at the same place:
 * nothing says what happened in between, and no reason is inferred.
 */
export function dwellSegments(samples, {radiusM = 150, minMs = 600000, gapMs = GAP_MS} = {}) {
  const list = cleanSamples(samples);
  const out = [];
  let run = null;
  const closeRun = () => {
    if (run && run.end - run.start >= minMs && run.count >= 2) {
      out.push({kind: 'stationary', start: run.start, end: run.end, latitude: run.anchor.latitude, longitude: run.anchor.longitude, reports: run.count});
    }
    run = null;
  };
  for (let i = 0; i < list.length; i++) {
    const s = list[i], prev = list[i - 1];
    if (prev && s.observedAt - prev.observedAt > gapMs) {
      closeRun();
      out.push({kind: 'no-data', start: prev.observedAt, end: s.observedAt});
    }
    if (run && haversineM(run.anchor, s) <= radiusM) {
      run.end = s.observedAt;
      run.count++;
    } else {
      closeRun();
      run = {anchor: s, start: s.observedAt, end: s.observedAt, count: 1};
    }
  }
  closeRun();
  return out.sort((a, b) => a.start - b.start);
}

/**
 * Series for an altitude or speed graph. Gaps become null breaks so a line is
 * never drawn across a period without reports; unknown values stay null.
 */
export function graphSeries(samples, key, {gapMs = GAP_MS, convert = (v) => v} = {}) {
  const list = cleanSamples(samples);
  const points = [];
  for (let i = 0; i < list.length; i++) {
    if (i && list[i].observedAt - list[i - 1].observedAt > gapMs) points.push({t: (list[i - 1].observedAt + list[i].observedAt) / 2, v: null, gap: true});
    const raw = list[i][key];
    const v = raw == null ? null : convert(raw);
    points.push({t: list[i].observedAt, v: Number.isFinite(v) ? v : null});
  }
  const values = points.map((p) => p.v).filter((v) => v != null);
  return {points, min: values.length ? Math.min(...values) : null, max: values.length ? Math.max(...values) : null, known: values.length};
}

/** Three-digit heading or dashes when unknown. */
export function headingText(deg) {
  if (deg == null || !Number.isFinite(deg)) return 'Unknown';
  const r = Math.round(normalizeHeading(deg)) % 360;
  return `${String(r).padStart(3, '0')}°`;
}
