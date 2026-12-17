// Security layers, all off by default: military bases and airfields, nuclear sites and mapped cameras.
// Cameras are location only. Operator, owner and name tags are never read. Cameras outside the Europe
// snapshot load on demand from Overpass for the visible area only.
import { LICENSES, OSM_ATTRIBUTION, WIKIDATA_ATTRIBUTION, snapshotLayer } from './_snapshot.js';

const OSM = { name: 'OpenStreetMap via Overpass API', url: 'https://www.openstreetmap.org/copyright', ...LICENSES.odbl, attribution: OSM_ATTRIBUTION };
const WIKIDATA = { name: 'Wikidata', url: 'https://www.wikidata.org/', ...LICENSES.cc0, attribution: WIKIDATA_ATTRIBUTION };
export const OVERPASS_ENDPOINTS = Object.freeze(['https://overpass-api.de/api/interpreter', 'https://overpass.openstreetmap.fr/api/interpreter']);
export const MAX_CAMERA_SPAN_DEGREES = 0.4;
export const MAX_CAMERAS = 4000;
const CAMERA_MIN_ZOOM = 13;

export function cameraQuery(kind, bbox) {
  const area = `(${bbox.south},${bbox.west},${bbox.north},${bbox.east})`;
  const filter = kind === 'alpr'
    ? '["surveillance:type"="ALPR"]'
    : '["surveillance:type"!="ALPR"]["surveillance"!="indoor"]';
  return `[out:json][timeout:25];node["man_made"="surveillance"]${filter}${area};out skel qt ${MAX_CAMERAS + 1};`;
}

function cameraLayer({ id, kind, name, color, coverage }) {
  return {
    id, group: 'Security', name, kind: 'point', color, icon: 'camera', minZoom: CAMERA_MIN_ZOOM, coverage, asOf: 'live OpenStreetMap',
    sensitivity: 'sensitive',
    sensitiveNote: 'Off by default. Shows camera positions volunteers mapped in OpenStreetMap. No operator or owner details, no feeds. Absence of a point does not mean there is no camera.',
    description: 'Loads on demand for the visible area when zoomed in.',
    source: OSM,
    async load({ bboxes, bbox, signal } = {}) {
      const boxes = (bboxes && bboxes.length ? bboxes : [bbox]).filter(Boolean);
      const features = [];
      for (const box of boxes) {
        const span = Math.max(box.north - box.south, box.east >= box.west ? box.east - box.west : box.east + 360 - box.west);
        if (!(span <= MAX_CAMERA_SPAN_DEGREES)) throw new Error('Zoom in to load mapped cameras (about 40 km across at most).');
        let body = null;
        let lastError = null;
        for (const endpoint of OVERPASS_ENDPOINTS) {
          try {
            const response = await fetch(endpoint, { method: 'POST', signal, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `data=${encodeURIComponent(cameraQuery(kind, box))}` });
            if (!response.ok) throw new Error(`Overpass returned HTTP ${response.status}`);
            const json = await response.json();
            if (json.remark && /error|timed out|out of memory/i.test(json.remark)) throw new Error('Overpass could not finish the query');
            body = json;
            break;
          } catch (error) {
            if (signal?.aborted) throw error;
            lastError = error;
          }
        }
        if (!body) throw new Error(`Mapped cameras are unavailable: ${lastError?.message ?? 'Overpass unreachable'}`);
        if (body.elements.length > MAX_CAMERAS) throw new Error('Too many cameras in view to draw them all. Zoom in further.');
        for (const e of body.elements) {
          if (e.type !== 'node' || !Number.isFinite(e.lon) || !Number.isFinite(e.lat)) continue;
          features.push({ type: 'Feature', properties: { id: `osm-n${e.id}`, name: kind === 'alpr' ? 'ALPR camera' : 'Surveillance camera', type: kind === 'alpr' ? 'ALPR camera' : 'surveillance camera' }, geometry: { type: 'Point', coordinates: [e.lon, e.lat] } });
        }
      }
      return { type: 'FeatureCollection', asOf: new Date().toISOString().slice(0, 10), features };
    },
  };
}

export const SECURITY_PACK = [
  snapshotLayer({
    id: 'military-bases-osm', file: 'odbl/military-bases-osm.json', group: 'Security', name: 'Military bases and naval bases (OpenStreetMap)', kind: 'point', color: '#c0392b', icon: 'military',
    minZoom: 0, coverage: 'Global as mapped in OSM (military=base, naval_base). Incomplete and uneven. No units or movements.', asOf: '2026-12-16', source: OSM, sensitivity: 'sensitive',
  }),
  snapshotLayer({
    id: 'military-airfields-osm', file: 'odbl/military-airfields-osm.json', group: 'Security', name: 'Military airfields (OpenStreetMap)', kind: 'point', color: '#e17055', icon: 'airfield',
    minZoom: 0, coverage: 'Global as mapped in OSM (military=airfield). Incomplete and uneven.', asOf: '2026-12-16', source: OSM, sensitivity: 'sensitive',
  }),
  snapshotLayer({
    id: 'military-wikidata', file: 'military-wikidata.json', group: 'Security', name: 'Military bases (Wikidata)', kind: 'point', color: '#ff8787', icon: 'base',
    minZoom: 0, coverage: 'Global Wikidata items for bases, air bases, naval bases and installations. Overlaps the OpenStreetMap layers.', asOf: '2026-12-16', source: WIKIDATA, sensitivity: 'sensitive',
  }),
  snapshotLayer({
    id: 'nuclear-facilities', file: 'nuclear-facilities.json', group: 'Security', name: 'Nuclear plants, research reactors and test sites', kind: 'point', color: '#f1c40f', icon: 'reactor',
    minZoom: 0, coverage: 'Wikidata items only. Power plants also appear in the WRI nuclear layer. Test sites are historic. No security or inventory data.', asOf: '2026-12-16', source: WIKIDATA, sensitivity: 'sensitive',
  }),
  snapshotLayer({
    id: 'alpr-osm-europe', file: 'odbl/alpr-osm-europe.json', group: 'Security', name: 'ALPR cameras, Europe (OpenStreetMap)', kind: 'point', color: '#b79cff', icon: 'camera',
    minZoom: 0, coverage: 'Europe only (35 to 60 N, 10 W to 30 E), location only, mapped by volunteers.', asOf: '2026-12-16', source: OSM, sensitivity: 'sensitive',
    description: 'For the rest of the world use the on-demand ALPR layer.',
  }),
  cameraLayer({ id: 'alpr-osm-live', kind: 'alpr', name: 'ALPR cameras, worldwide (on demand)', color: '#9775fa', coverage: 'Worldwide as mapped in OSM, for the visible area at zoom 13 or closer. About 170,000 points are mapped, mostly in North America.' }),
  cameraLayer({ id: 'cctv-osm-live', kind: 'cctv', name: 'Surveillance cameras, worldwide (on demand)', color: '#4dd4ff', coverage: 'Worldwide as mapped in OSM, for the visible area at zoom 13 or closer. Indoor cameras are left out. Mapping is very uneven.' }),
];

export default SECURITY_PACK;
