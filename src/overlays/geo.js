// Bounding boxes and coordinates for the overlay engine. Degrees throughout.
// A bbox is { west, south, east, north } with longitudes in [-180, 180]; west > east means the box
// crosses the antimeridian. splitBbox() turns that into one or two boxes that do not cross it.

export const WORLD = Object.freeze({ west: -180, south: -90, east: 180, north: 90 });

export function wrapLon(lon) {
  if (!Number.isFinite(lon)) return NaN;
  if (lon >= -180 && lon <= 180) return lon;
  const wrapped = ((((lon + 180) % 360) + 360) % 360) - 180;
  return wrapped === -180 && lon > 0 ? 180 : wrapped;
}

const clampLat = (lat) => Math.max(-90, Math.min(90, lat));

// Accepts a raw box whose longitudes may run past ±180 (a Leaflet view over world copies, or a
// Cesium rectangle). Returns a normalised box, or null when the input is unusable.
export function normalizeBbox(raw) {
  if (!raw) return null;
  const { west, south, east, north } = raw;
  if (![west, south, east, north].every(Number.isFinite)) return null;
  const s = clampLat(Math.min(south, north));
  const n = clampLat(Math.max(south, north));
  // A Cesium rectangle may cross the antimeridian with west > east already.
  const span = east >= west ? east - west : east + 360 - west;
  if (span >= 360) return { west: -180, south: s, east: 180, north: n };
  const w = wrapLon(west);
  const e = wrapLon(east);
  if (w === e && span > 0) return { west: -180, south: s, east: 180, north: n };
  return { west: w, south: s, east: e, north: n };
}

export function crossesAntimeridian(bbox) {
  return Boolean(bbox) && bbox.west > bbox.east;
}

export function splitBbox(bbox) {
  if (!bbox) return [];
  if (!crossesAntimeridian(bbox)) return [{ ...bbox }];
  return [
    { west: bbox.west, south: bbox.south, east: 180, north: bbox.north },
    { west: -180, south: bbox.south, east: bbox.east, north: bbox.north },
  ];
}

export function bboxWidth(bbox) {
  return crossesAntimeridian(bbox) ? bbox.east + 360 - bbox.west : bbox.east - bbox.west;
}

export function isWorld(bbox) {
  return Boolean(bbox) && bboxWidth(bbox) >= 360 && bbox.south <= -85 && bbox.north >= 85;
}

export function pointInBbox(lon, lat, bbox) {
  if (!bbox || lat < bbox.south || lat > bbox.north) return false;
  if (crossesAntimeridian(bbox)) return lon >= bbox.west || lon <= bbox.east;
  return lon >= bbox.west && lon <= bbox.east;
}

// Grow a box by a fraction of its size on every side (load a margin so small pans reuse data).
export function padBbox(bbox, fraction = 0.25) {
  if (!bbox) return null;
  const width = bboxWidth(bbox);
  const height = bbox.north - bbox.south;
  const dx = width * fraction;
  const dy = height * fraction;
  if (width + dx * 2 >= 360) return { west: -180, south: clampLat(bbox.south - dy), east: 180, north: clampLat(bbox.north + dy) };
  return normalizeBbox({ west: bbox.west - dx, south: bbox.south - dy, east: bbox.west + width + dx, north: bbox.north + dy });
}

// True when inner lies entirely inside outer, antimeridian included.
export function bboxContains(outer, inner) {
  if (!outer || !inner) return false;
  if (inner.south < outer.south || inner.north > outer.north) return false;
  const outerWidth = bboxWidth(outer);
  if (outerWidth >= 360) return true;
  const innerWidth = bboxWidth(inner);
  if (innerWidth > outerWidth) return false;
  // Measure the inner box's west edge eastwards from outer's west edge.
  const offset = (((inner.west - outer.west) % 360) + 360) % 360;
  return offset + innerWidth <= outerWidth + 1e-9;
}

// Leaflet LatLngBounds → bbox. Its longitudes are unwrapped when the view spans world copies.
export function leafletBoundsToBbox(bounds) {
  if (!bounds?.getWest) return null;
  return normalizeBbox({ west: bounds.getWest(), south: bounds.getSouth(), east: bounds.getEast(), north: bounds.getNorth() });
}

// Web Mercator in [0, 1] on both axes (x east, y south), as Leaflet's EPSG:3857 at zoom 0 / 256.
const MAX_MERCATOR_LAT = 85.0511287798;
export function mercatorX(lon) {
  return (lon + 180) / 360;
}
export function mercatorY(lat) {
  const clamped = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
  const sin = Math.sin((clamped * Math.PI) / 180);
  return 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI);
}

export function isLonLat(position) {
  return Array.isArray(position) && position.length >= 2 && Number.isFinite(position[0]) && Number.isFinite(position[1])
    && position[1] >= -90 && position[1] <= 90 && position[0] >= -540 && position[0] <= 540;
}
