// Small geometry helpers for the live desk. No dependencies, no side effects.
const EARTH_RADIUS_KM = 6371.0088;

export function haversineKm(a, b) {
  const rad = (value) => (value * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function finiteNumber(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

// Rounds to three decimals, about 110 m of latitude: block level at best. Anything finer is never kept.
export function roundCoordinate(value) {
  const number = finiteNumber(value);
  return number === null ? null : Math.round(number * 1000) / 1000;
}

export function validPoint(lat, lon) {
  const a = finiteNumber(lat);
  const b = finiteNumber(lon);
  if (a === null || b === null) return null;
  if (Math.abs(a) > 90 || Math.abs(b) > 180) return null;
  // 0,0 is how several portals say "no location". It is never a real incident place in these cities.
  if (a === 0 && b === 0) return null;
  return { lat: a, lon: b };
}

// bounds is { south, west, north, east }. Longitudes may cross the antimeridian.
export function inBounds(point, bounds) {
  if (!point || !bounds) return false;
  if (point.lat < bounds.south || point.lat > bounds.north) return false;
  return bounds.west <= bounds.east
    ? point.lon >= bounds.west && point.lon <= bounds.east
    : point.lon >= bounds.west || point.lon <= bounds.east;
}

export function boundsIntersect(a, b) {
  if (!a || !b) return false;
  if (a.north < b.south || a.south > b.north) return false;
  return a.west <= a.east && b.west <= b.east ? !(a.east < b.west || a.west > b.east) : true;
}

export function boundsFromArray(box) {
  return { west: box[0], south: box[1], east: box[2], north: box[3] };
}

export function sortByDistance(items, center) {
  return items
    .map((item) => ({ item, km: haversineKm(center, item) }))
    .sort((x, y) => x.km - y.km);
}
