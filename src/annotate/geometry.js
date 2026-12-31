// Geodesy for drawing, measuring and geofences. Spherical Earth (mean radius),
// which is within about 0.5% of the ellipsoid: fine for reading a map, not
// for survey or navigation. Longitudes are unwrapped so shapes that cross the
// antimeridian measure and test correctly.

export const EARTH_RADIUS_M = 6371008.8;
const RAD = Math.PI / 180;

export function distanceM([lon1, lat1], [lon2, lat2]) {
  const dLat = (lat2 - lat1) * RAD, dLon = (lon2 - lon1) * RAD;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** The same distance in kilometres, for {lat, lon} points. */
export const haversineKm = (a, b) => distanceM([a.lon, a.lat], [b.lon, b.lat]) / 1000;

export function lengthM(coords = []) {
  let total = 0;
  for (let i = 1; i < coords.length; i++) total += distanceM(coords[i - 1], coords[i]);
  return total;
}

/** Makes consecutive longitudes differ by at most 180° (may leave [-180, 180]). */
export function unwrapRing(coords) {
  const out = [];
  for (const [lon, lat] of coords) {
    if (!out.length) { out.push([lon, lat]); continue; }
    let next = lon;
    const prev = out.at(-1)[0];
    while (next - prev > 180) next -= 360;
    while (next - prev < -180) next += 360;
    out.push([next, lat]);
  }
  return out;
}

function closed(ring) {
  if (ring.length < 3) return ring;
  const [a, b] = [ring[0], ring.at(-1)];
  return a[0] === b[0] && a[1] === b[1] ? ring : [...ring, a];
}

/** Area of one ring in m² (spherical excess, sign dropped). */
export function ringAreaM2(ring) {
  const r = unwrapRing(closed(ring));
  if (r.length < 4) return 0;
  let sum = 0;
  for (let i = 0; i < r.length - 1; i++) {
    const [lon1, lat1] = r[i], [lon2, lat2] = r[i + 1];
    sum += (lon2 - lon1) * RAD * (2 + Math.sin(lat1 * RAD) + Math.sin(lat2 * RAD));
  }
  return Math.abs((sum * EARTH_RADIUS_M * EARTH_RADIUS_M) / 2);
}

/** Polygon area: outer ring minus holes. */
export function polygonAreaM2(rings = []) {
  if (!rings.length) return 0;
  return Math.max(0, ringAreaM2(rings[0]) - rings.slice(1).reduce((sum, ring) => sum + ringAreaM2(ring), 0));
}

export function circleAreaM2(radiusM) {
  // Spherical cap area for a geodesic circle.
  const angle = radiusM / EARTH_RADIUS_M;
  return 2 * Math.PI * EARTH_RADIUS_M * EARTH_RADIUS_M * (1 - Math.cos(angle));
}

/** Destination point from a start, bearing (deg) and distance (m). */
export function destination([lon, lat], bearing, dist) {
  const d = dist / EARTH_RADIUS_M, b = bearing * RAD, p1 = lat * RAD, l1 = lon * RAD;
  if (Math.cos(p1) < 1e-9) {
    // From a pole every direction is south (north); spread by bearing instead.
    const north = lat > 0;
    const lon2 = north ? lon + 180 - bearing : lon + bearing;
    return [((((lon2 + 180) % 360) + 360) % 360) - 180, north ? 90 - d / RAD : -90 + d / RAD];
  }
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return [((((l2 / RAD) + 180) % 360) + 360) % 360 - 180, p2 / RAD];
}

/** Closed ring approximating a geodesic circle, for display and export. */
export function circleRing(center, radiusM, steps = 64) {
  const ring = [];
  for (let i = 0; i < steps; i++) ring.push(destination(center, (i * 360) / steps, radiusM));
  ring.push(ring[0]);
  return ring;
}

function pointInRingUnwrapped(lon, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Point-in-ring with antimeridian support: the ring is unwrapped, then the
 * point is tried at lon, lon ± 360. A ring that encloses a pole is not
 * supported (it cannot be unwrapped into a simple planar ring).
 */
export function pointInRing([lon, lat], ring) {
  const r = unwrapRing(closed(ring));
  return [lon, lon - 360, lon + 360].some((x) => pointInRingUnwrapped(x, lat, r));
}

export function pointInPolygon(point, rings = []) {
  if (!rings.length || !pointInRing(point, rings[0])) return false;
  return !rings.slice(1).some((hole) => pointInRing(point, hole));
}

export function pointInCircle(point, center, radiusM) {
  return distanceM(point, center) <= radiusM;
}

/** True when a closed ring winds around a pole (longitude span of 360°). */
export function ringEnclosesPole(ring) {
  const r = unwrapRing(closed(ring));
  return Math.abs(r.at(-1)[0] - r[0][0]) > 180;
}

export function formatDistance(m) {
  if (!Number.isFinite(m)) return 'Unknown';
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10000 ? 2 : 1)} km (${(m / 1852).toFixed(1)} nmi)`;
}

export function formatArea(m2) {
  if (!Number.isFinite(m2)) return 'Unknown';
  return m2 < 1e6 ? `${Math.round(m2).toLocaleString('en')} m²` : `${(m2 / 1e6).toLocaleString('en', {maximumFractionDigits: 2})} km²`;
}
