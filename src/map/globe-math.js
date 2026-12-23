// Geometry for the first screen's globe. Pure functions: no DOM, no network.
// An orthographic view is { lat, lon } for the middle of the disc, in degrees.
const RAD = Math.PI / 180;
const DAY = 86400000;

export const wrapLon = (lon) => ((((lon + 180) % 360) + 360) % 360) - 180;
export const clampLat = (lat, limit = 85) => Math.max(-limit, Math.min(limit, lat));

/** Where the sun is overhead. Good to about 0.1 degree, far finer than a screen pixel here. */
export function sunPosition(ms) {
  const days = ms / DAY - 10957.5; // since 2000-01-01 12:00 UTC
  const mean = (357.529 + 0.98560028 * days) * RAD;
  const ecliptic = (280.459 + 0.98564736 * days + 1.915 * Math.sin(mean) + 0.02 * Math.sin(2 * mean)) * RAD;
  const tilt = (23.439 - 0.00000036 * days) * RAD;
  const ascension = Math.atan2(Math.cos(tilt) * Math.sin(ecliptic), Math.cos(ecliptic)) / RAD;
  const sidereal = (18.697374558 + 24.06570982441908 * days) * 15;
  return { lat: Math.asin(Math.sin(tilt) * Math.sin(ecliptic)) / RAD, lon: wrapLon(ascension - sidereal) };
}

/** A point on the unit disc, y up. `z` is above 0 on the side facing the viewer. */
export function project(view, lat, lon) {
  const phi = lat * RAD, middle = view.lat * RAD, turn = (lon - view.lon) * RAD;
  return {
    x: Math.cos(phi) * Math.sin(turn),
    y: Math.cos(middle) * Math.sin(phi) - Math.sin(middle) * Math.cos(phi) * Math.cos(turn),
    z: Math.sin(middle) * Math.sin(phi) + Math.cos(middle) * Math.cos(phi) * Math.cos(turn),
  };
}

/** The place under a point on the unit disc, or null outside it. */
export function unproject(view, x, y) {
  const square = x * x + y * y;
  if (square > 1) return null;
  const z = Math.sqrt(1 - square), middle = view.lat * RAD;
  return {
    lat: Math.asin(Math.max(-1, Math.min(1, y * Math.cos(middle) + z * Math.sin(middle)))) / RAD,
    lon: wrapLon(view.lon + Math.atan2(x, z * Math.cos(middle) - y * Math.sin(middle)) / RAD),
  };
}

/** Part way from one view to another, the short way round, never over a pole. */
export function between(from, to, part) {
  return { lat: from.lat + (to.lat - from.lat) * part, lon: wrapLon(from.lon + wrapLon(to.lon - from.lon) * part) };
}
