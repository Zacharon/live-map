// Public camera lists, normalised to { id, sourceId, name, lat, lon, imageUrl, area }.
// Only cameras an agency publishes itself are listed. An image URL must be https on that source's own
// image host. Nothing here reads a picture, so there is no face, plate or person recognition of any kind.
import { cameraSourceById, USGS_HVO_CAMERAS } from './feeds.js';
import { validPoint, roundCoordinate } from './geo.js';
import { cleanLabel } from './privacy.js';

function safeImage(source, url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    return source.imageHosts.includes(parsed.hostname) ? parsed.href : null;
  } catch { return null; }
}

function make(source, raw) {
  const point = validPoint(raw.lat, raw.lon);
  const imageUrl = safeImage(source, raw.imageUrl);
  const id = String(raw.id || '').replace(/[^A-Za-z0-9_.-]/g, '');
  if (!point || !imageUrl || !id) return null;
  return {
    id: `${source.id}:${id}`, sourceId: source.id, name: cleanLabel(raw.name, { maxLength: 90 }) || 'Camera',
    lat: roundCoordinate(point.lat), lon: roundCoordinate(point.lon), imageUrl, area: cleanLabel(raw.area, { maxLength: 40 }), placeNote: raw.placeNote || '',
  };
}

const ADAPTERS = {
  'nyc-dot': (source, rows) => (Array.isArray(rows) ? rows : [])
    .filter((row) => String(row?.isOnline).toLowerCase() === 'true')
    .map((row) => make(source, { id: row.id, name: row.name, lat: row.latitude, lon: row.longitude, imageUrl: row.imageUrl, area: row.area })),

  'seattle-sdot': (source, data) => {
    const out = [];
    for (const feature of data?.Features || []) {
      const [lat, lon] = feature.PointCoordinate || [];
      for (const camera of feature.Cameras || []) {
        if (!/^[A-Za-z0-9_.-]+\.jpg$/i.test(camera.ImageUrl || '')) continue;
        out.push(make(source, { id: camera.Id, name: camera.Description, lat, lon, imageUrl: `https://www.seattle.gov/trafficcams/images/${camera.ImageUrl}`, area: 'Seattle' }));
      }
    }
    return out;
  },

  'austin-atd': (source, rows) => (Array.isArray(rows) ? rows : [])
    .filter((row) => String(row?.camera_status).toUpperCase() === 'TURNED_ON')
    .map((row) => make(source, {
      id: row.camera_id, name: row.location_name, lat: row.location?.coordinates?.[1], lon: row.location?.coordinates?.[0],
      imageUrl: row.screenshot_address, area: 'Austin',
    })),

  'usgs-hvo': (source) => USGS_HVO_CAMERAS.map((camera) => make(source, { ...camera, id: camera.id.replace(/^usgs-hvo-/, ''), area: 'Hawai\u02bbi' })),
};

export function normaliseCameras(sourceId, raw) {
  const source = cameraSourceById(sourceId);
  const adapter = ADAPTERS[sourceId];
  if (!source || !adapter) throw new Error(`Unknown camera source: ${sourceId}`);
  const seen = new Set();
  const items = adapter(source, raw).filter((item) => item && !seen.has(item.id) && seen.add(item.id));
  return { sourceId, count: items.length, items };
}
