// Digital layers: submarine cables and data centers. All OpenStreetMap data stays in data/overlays/odbl/.
import { LICENSES, OSM_ATTRIBUTION, WIKIDATA_ATTRIBUTION, snapshotLayer } from './_snapshot.js';

const OSM = { name: 'OpenStreetMap via Overpass API', url: 'https://www.openstreetmap.org/copyright', ...LICENSES.odbl, attribution: OSM_ATTRIBUTION };

export const DIGITAL_PACK = [
  snapshotLayer({
    id: 'submarine-cables-osm', file: 'odbl/submarine-cables-osm.json', group: 'Digital', name: 'Submarine cables (partial)', kind: 'line', color: '#00d1b2', icon: 'line',
    minZoom: 0, coverage: 'A small, incomplete volunteer set (about 200 ways). Not a cable inventory. TeleGeography data is excluded for its NonCommercial licence.', asOf: '2026-12-16', source: OSM,
  }),
  snapshotLayer({
    id: 'data-centers-osm', file: 'odbl/data-centers-osm.json', group: 'Digital', name: 'Data centers (OpenStreetMap)', kind: 'point', color: '#9b8cff', icon: 'data-center',
    minZoom: 0, coverage: 'Global, volunteer-mapped; better in Europe and North America. Not complete.', asOf: '2026-12-16', source: OSM,
  }),
  snapshotLayer({
    id: 'data-centers-wikidata', file: 'data-centers-wikidata.json', group: 'Digital', name: 'Data centers (Wikidata)', kind: 'point', color: '#c9b8ff', icon: 'box',
    minZoom: 0, coverage: 'Notable facilities only (about 60). Overlaps the OpenStreetMap layer.', asOf: '2026-12-16',
    source: { name: 'Wikidata', url: 'https://www.wikidata.org/', ...LICENSES.cc0, attribution: WIKIDATA_ATTRIBUTION },
  }),
];

export default DIGITAL_PACK;
