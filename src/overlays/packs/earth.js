// Earth layers: plate boundaries, volcanoes, time zones, country boundaries, disputed areas, World Heritage Sites.
import { LICENSES, WIKIDATA_ATTRIBUTION, snapshotLayer } from './_snapshot.js';

const NE_ATTRIBUTION = 'Made with Natural Earth (public domain).';
const naturalEarth = (file) => ({ name: `Natural Earth ${file}`, url: 'https://www.naturalearthdata.com/downloads/', ...LICENSES.naturalEarth, attribution: NE_ATTRIBUTION });
const WIKIDATA = { name: 'Wikidata', url: 'https://www.wikidata.org/', ...LICENSES.cc0, attribution: WIKIDATA_ATTRIBUTION };
const BOUNDARY_NOTE = 'Natural Earth draws de facto lines. Not a legal or diplomatic authority; disputed areas carry no endorsement.';

export const EARTH_PACK = [
  snapshotLayer({
    id: 'plate-boundaries', file: 'plate-boundaries.json', group: 'Earth', name: 'Tectonic plate boundaries', kind: 'line', color: '#ff6b6b', icon: 'line',
    minZoom: 0, coverage: 'Global. Bird (2003) PB2002 model, a research reference and not a hazard map.', asOf: '2003',
    source: { name: 'PB2002 plate boundaries (Bird 2003; Hugo Ahlenius, Nordpil)', url: 'https://github.com/fraxen/tectonicplates', ...LICENSES.odcBy, attribution: 'Peter Bird (2003); GeoJSON by Hugo Ahlenius, Nordpil. ODC-By 1.0.' },
  }),
  snapshotLayer({
    id: 'volcanoes', file: 'volcanoes.json', group: 'Earth', name: 'Volcanoes (reference)', kind: 'point', color: '#ff8c42', icon: 'volcano',
    minZoom: 0, coverage: 'Global Wikidata items with a coordinate, including extinct and dormant volcanoes. Not an activity layer.', asOf: '2026-12-16', source: WIKIDATA,
  }),
  snapshotLayer({
    id: 'world-heritage', file: 'world-heritage.json', group: 'Earth', name: 'World Heritage Sites (Wikidata)', kind: 'point', color: '#ffd166', icon: 'star',
    minZoom: 0, coverage: 'Wikidata items only (about 150 of roughly 1,200 sites have a point). Not UNESCO data files.', asOf: '2026-12-16', source: WIKIDATA,
  }),
  snapshotLayer({
    id: 'time-zones', file: 'time-zones.json', group: 'Earth', name: 'Time zones (nominal)', kind: 'area', color: '#7aa2f7', icon: 'area',
    minZoom: 0, coverage: 'Global nominal offsets from 2012. No daylight saving rules or later political changes.', asOf: '2012', source: naturalEarth('ne_10m_time_zones'),
  }),
  snapshotLayer({
    id: 'countries', file: 'countries.json', group: 'Earth', name: 'Country boundaries', kind: 'area', color: '#9aa5b1', icon: 'area',
    minZoom: 0, coverage: `Global, simplified to about 2 km. ${BOUNDARY_NOTE}`, asOf: '2023', source: naturalEarth('ne_50m_admin_0_countries'),
    description: BOUNDARY_NOTE,
  }),
  snapshotLayer({
    id: 'disputed-areas', file: 'disputed-areas.json', group: 'Earth', name: 'Disputed and claimed areas', kind: 'area', color: '#e76f51', icon: 'area',
    minZoom: 0, coverage: `Global. ${BOUNDARY_NOTE}`, asOf: '2023', source: naturalEarth('ne_10m_admin_0_disputed_areas'), description: BOUNDARY_NOTE,
  }),
  snapshotLayer({
    id: 'disputed-lines', file: 'disputed-lines.json', group: 'Earth', name: 'Disputed boundary lines', kind: 'line', color: '#f4a261', icon: 'line',
    minZoom: 0, coverage: `Global. ${BOUNDARY_NOTE}`, asOf: '2023', source: naturalEarth('ne_10m_admin_0_boundary_lines_disputed_areas'), description: BOUNDARY_NOTE,
  }),
];

export default EARTH_PACK;
