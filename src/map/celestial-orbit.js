/**
 * Display math for estimated orbits. Pure, no Cesium or DOM, so it runs in Node.
 * Every number here is derived from an SGP4 track that orbit.js computed from
 * published mean elements. Nothing is observed, and nothing is extrapolated
 * past the computed window: playback stops at the last sample.
 */

export const EARTH_RADIUS_KM = 6371.0088;
export const EARTH_ROTATION_RAD_S = 7.2921159e-5;
/** Playback multipliers of real time. 60× steps one track sample per second. */
export const PLAYBACK_SPEEDS = Object.freeze([1, 10, 60, 300]);
export const DEFAULT_PLAYBACK_SPEED = 60;
/** Follow keeps the spacecraft centred from this far above it. */
export const FOLLOW_OFFSET_M = 6_500_000;
/** Bubbles from the globe container when follow starts or stops. detail: {following, reason}. */
export const ORBIT_FOLLOW_EVENT = "live-map:orbit-follow";

const toRad = Math.PI / 180;
const finite = (...values) => values.every(Number.isFinite);

function validFix(fix) {
  return Boolean(fix) && finite(fix.latitude, fix.longitude, fix.altitude, fix.observedAt);
}

export function clampCursor(track, cursor) {
  const last = (track?.length || 0) - 1;
  if (last < 0) return 0;
  const value = Number(cursor);
  return Math.min(last, Math.max(0, Number.isFinite(value) ? value : 0));
}

/** Position between two samples. Longitude takes the short way across the antimeridian. */
export function interpolateFix(track, cursor) {
  if (!track?.length) return null;
  const at = clampCursor(track, cursor);
  const i = Math.floor(at);
  const a = track[i];
  const b = track[Math.min(track.length - 1, i + 1)];
  if (!validFix(a)) return null;
  if (!validFix(b) || b === a) return { ...a };
  const t = at - i;
  let dLon = b.longitude - a.longitude;
  if (dLon > 180) dLon -= 360;
  if (dLon < -180) dLon += 360;
  let longitude = a.longitude + dLon * t;
  if (longitude > 180) longitude -= 360;
  if (longitude < -180) longitude += 360;
  return {
    latitude: a.latitude + (b.latitude - a.latitude) * t,
    longitude,
    altitude: a.altitude + (b.altitude - a.altitude) * t,
    observedAt: Math.round(a.observedAt + (b.observedAt - a.observedAt) * t),
  };
}

/** Samples already passed (ending at the spacecraft) and still ahead (starting at it). */
export function splitTrack(track, cursor) {
  const fix = interpolateFix(track, cursor);
  if (!fix) return { past: [], future: [], fix: null };
  const at = clampCursor(track, cursor);
  const past = track.slice(0, Math.floor(at) + 1).filter(validFix);
  const future = track.slice(Math.ceil(at)).filter(validFix);
  if (at % 1) { past.push(fix); future.unshift(fix); }
  return { past, future, fix };
}

function ecef(fix, extraLonRad = 0) {
  const r = EARTH_RADIUS_KM + fix.altitude / 1000;
  const lat = fix.latitude * toRad;
  const lon = fix.longitude * toRad + extraLonRad;
  return [r * Math.cos(lat) * Math.cos(lon), r * Math.cos(lat) * Math.sin(lon), r * Math.sin(lat)];
}

/**
 * Speed in an Earth-centred inertial frame, km/s, from the two samples around
 * the cursor. The later sample is turned back by the Earth's rotation over the
 * step, so the figure compares with published orbital speeds (ISS ≈ 7.66 km/s).
 * Spherical Earth; an estimate, not a measurement.
 */
export function inertialSpeedKmS(track, cursor) {
  if (!track || track.length < 2) return null;
  const i = Math.min(track.length - 2, Math.floor(clampCursor(track, cursor)));
  const a = track[i];
  const b = track[i + 1];
  if (!validFix(a) || !validFix(b)) return null;
  const dt = (b.observedAt - a.observedAt) / 1000;
  if (!(dt > 0)) return null;
  const p = ecef(a);
  const q = ecef(b, EARTH_ROTATION_RAD_S * dt);
  const km = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
  const speed = km / dt;
  return Number.isFinite(speed) ? speed : null;
}

/** Compass bearing from one fix to the next, degrees clockwise from north. */
export function bearingDeg(from, to) {
  if (!validFix(from) || !validFix(to)) return 0;
  const φ1 = from.latitude * toRad;
  const φ2 = to.latitude * toRad;
  const Δλ = (to.longitude - from.longitude) * toRad;
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return ((Math.atan2(y, x) / toRad) + 360) % 360;
}

const cleanName = (name) => String(name || "Satellite").replace(/[^\p{L}\p{N} .#()/-]/gu, "").trim().slice(0, 40) || "Satellite";

/** Facts shown next to the spacecraft and in the desk. Missing values stay null. */
export function orbitFacts(track, cursor, meta = {}) {
  const fix = interpolateFix(track, cursor);
  if (!fix) return null;
  const speed = inertialSpeedKmS(track, cursor);
  return {
    name: cleanName(meta.name),
    norad: Number.isInteger(meta.norad) ? meta.norad : null,
    altitudeKm: Math.round(fix.altitude / 1000),
    speedKmS: speed == null ? null : Math.round(speed * 100) / 100,
    latitude: fix.latitude,
    longitude: fix.longitude,
    observedAt: fix.observedAt,
    ageState: meta.ageState || "unknown",
  };
}

/** Short tag drawn beside the spacecraft. Always says it is an estimate. */
export function spacecraftLabel(facts) {
  if (!facts) return "";
  return `${facts.name} · ${facts.altitudeKm.toLocaleString("en-US")} km · estimate`;
}

/** Matches the 2D desk: fresh elements draw solid, older ones dashed and dimmer. */
export function ageStyle(ageState) {
  if (ageState === "fresh") return { dashed: false, alpha: 1, glow: 0.22 };
  if (ageState === "dated") return { dashed: true, alpha: 0.72, glow: 0 };
  if (ageState === "stale") return { dashed: true, alpha: 0.5, glow: 0 };
  return { dashed: true, alpha: 0.6, glow: 0 };
}

/**
 * Moves the playback cursor. One sample is `stepMs` of orbital time, so at
 * speed 60 one real second advances one one-minute sample. Stops at the end.
 */
export function advanceCursor(cursor, elapsedMs, speed, length, stepMs = 60_000) {
  const last = Math.max(0, length - 1);
  const start = Math.min(last, Math.max(0, Number(cursor) || 0));
  if (!(elapsedMs > 0) || !(speed > 0) || !(stepMs > 0)) return { cursor: start, ended: start >= last };
  const next = start + (elapsedMs * speed) / stepMs;
  return next >= last ? { cursor: last, ended: true } : { cursor: next, ended: false };
}

/** Camera centre and height that keep the whole computed arc on screen. */
export function frameOrbitView(track) {
  const fixes = (track || []).filter(validFix);
  if (!fixes.length) return null;
  let x = 0, y = 0, z = 0, top = 0;
  for (const fix of fixes) {
    const φ = fix.latitude * toRad;
    const λ = fix.longitude * toRad;
    x += Math.cos(φ) * Math.cos(λ);
    y += Math.cos(φ) * Math.sin(λ);
    z += Math.sin(φ);
    top = Math.max(top, fix.altitude);
  }
  const norm = Math.hypot(x, y, z);
  const lat = norm > 1e-6 ? Math.asin(z / norm) / toRad : 0;
  const lon = norm > 1e-6 ? Math.atan2(y, x) / toRad : fixes[0].longitude;
  const orbitRadius = EARTH_RADIUS_KM * 1000 + top;
  return { lat, lon, height: Math.max(17_000_000, orbitRadius * 2.4) };
}

/** Bounds for the 2D fallback: [[south, west], [north, east]]. */
export function trackBounds(track) {
  const fixes = (track || []).filter(validFix);
  if (!fixes.length) return null;
  const lats = fixes.map((f) => f.latitude);
  const lons = fixes.map((f) => f.longitude);
  return [[Math.min(...lats), Math.min(...lons)], [Math.max(...lats), Math.max(...lons)]];
}
