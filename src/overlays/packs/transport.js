// Transport layers: airports, seaports, railways, major highways and spaceports.
import { LICENSES, WIKIDATA_ATTRIBUTION, snapshotLayer } from './_snapshot.js';

const NE_ATTRIBUTION = 'Made with Natural Earth (public domain).';
const naturalEarth = (file) => ({ name: `Natural Earth ${file}`, url: 'https://www.naturalearthdata.com/downloads/', ...LICENSES.naturalEarth, attribution: NE_ATTRIBUTION });

export const TRANSPORT_PACK = [
  snapshotLayer({
    id: 'airports-ourairports', file: 'airports.json', group: 'Transport', name: 'Airports (large, medium, scheduled)', kind: 'point', color: '#a6d8ff', icon: 'airport',
    minZoom: 0, coverage: 'Global. Large and medium airports plus small airports with scheduled service. No heliports or private strips.', asOf: '2026-12-16',
    source: { name: 'OurAirports', url: 'https://ourairports.com/data/', ...LICENSES.ourAirports, attribution: 'OurAirports, public domain. Not for navigation.' },
    description: 'Overlaps the six built-in airports toggle in src/data/airports.js; this layer is the full set.',
    describe: (p) => ({ id: p.id, name: p.iata ? `${p.name} (${p.iata})` : p.name, type: `${p.type} airport`, country: p.country }),
  }),
  snapshotLayer({
    id: 'ports-natural-earth', file: 'ports-natural-earth.json', group: 'Transport', name: 'Seaports (major)', kind: 'point', color: '#5aa9e6', icon: 'port',
    minZoom: 0, coverage: 'About 1,000 major ports worldwide. Names only.', asOf: '2023', source: naturalEarth('ne_10m_ports'),
    description: 'Overlaps the five built-in ports toggle in src/data/ports.js. Not the NGA World Port Index (unavailable when built).',
  }),
  snapshotLayer({
    id: 'railways', file: 'railways.json', group: 'Transport', name: 'Railways (major lines)', kind: 'line', color: '#d6a15c', icon: 'line',
    minZoom: 0, coverage: 'Global, major lines only, simplified to about 3 km. Uneven between regions.', asOf: '2023', source: naturalEarth('ne_10m_railroads'),
  }),
  snapshotLayer({
    id: 'roads', file: 'roads.json', group: 'Transport', name: 'Major highways', kind: 'line', color: '#e0e0e0', icon: 'line',
    minZoom: 0, coverage: 'Global, major highways only, simplified to about 3 km. Not a routing network.', asOf: '2023', source: naturalEarth('ne_10m_roads'),
  }),
  snapshotLayer({
    id: 'spaceports', file: 'spaceports.json', group: 'Transport', name: 'Spaceports and launch sites', kind: 'point', color: '#f4a6ff', icon: 'rocket',
    minZoom: 0, coverage: 'Global, from Wikidata. Includes historic sites. No launch schedule.', asOf: '2026-12-16',
    source: { name: 'Wikidata', url: 'https://www.wikidata.org/', ...LICENSES.cc0, attribution: WIKIDATA_ATTRIBUTION },
  }),
];

export default TRANSPORT_PACK;
