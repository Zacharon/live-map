// Energy layers: power plants by fuel (WRI GPPD), nuclear, refineries, LNG terminals and dams.
import { LICENSES, WIKIDATA_ATTRIBUTION, snapshotLayer, withCapacity } from './_snapshot.js';

const WRI = {
  name: 'WRI Global Power Plant Database v1.3.0',
  url: 'https://datasets.wri.org/dataset/globalpowerplantdatabase',
  ...LICENSES.ccBy4,
  attribution: 'World Resources Institute, Global Power Plant Database v1.3.0 (CC BY 4.0).',
};
const WIKIDATA = { name: 'Wikidata', url: 'https://www.wikidata.org/', ...LICENSES.cc0, attribution: WIKIDATA_ATTRIBUTION };
const WRI_COVERAGE = 'Global. Final WRI release (2021 data); plants built or closed since are missing or stale.';

const power = (suffix, name, color, icon, description) => snapshotLayer({
  id: `power-${suffix}`, file: `power-${suffix}.json`, group: 'Energy', name, kind: 'point', color, icon,
  minZoom: 0, coverage: WRI_COVERAGE, asOf: '2021', source: WRI, describe: withCapacity, description,
});

export const ENERGY_PACK = [
  power('nuclear', 'Nuclear power plants', '#ff7f50', 'nuclear', 'Operating and historic plants in the WRI database. Not live status.'),
  power('coal', 'Coal power plants', '#8c8c8c', 'plant', 'Plants whose primary fuel is coal.'),
  power('gas', 'Gas power plants', '#56b4e9', 'plant', 'Plants whose primary fuel is gas.'),
  power('oil', 'Oil power plants', '#a0522d', 'plant', 'Plants whose primary fuel is oil or petcoke.'),
  power('hydro', 'Hydroelectric power plants', '#0072b2', 'plant', 'Plants whose primary fuel is hydro.'),
  power('solar', 'Solar power plants', '#f0e442', 'plant', 'Plants whose primary fuel is solar.'),
  power('wind', 'Wind power plants', '#009e73', 'plant', 'Plants whose primary fuel is wind.'),
  power('other', 'Other power plants', '#cc79a7', 'plant', 'Biomass, waste, geothermal, storage, cogeneration, tidal and other primary fuels.'),
  snapshotLayer({
    id: 'refineries', file: 'refineries.json', group: 'Energy', name: 'Oil refineries', kind: 'point', color: '#d55e00', icon: 'plant',
    minZoom: 0, coverage: 'Global but incomplete: only refineries that have a Wikidata item with a coordinate.', asOf: '2026-12-16', source: WIKIDATA,
  }),
  snapshotLayer({
    id: 'lng-terminals', file: 'lng-terminals.json', group: 'Energy', name: 'LNG terminals', kind: 'point', color: '#a6d8ff', icon: 'diamond',
    minZoom: 0, coverage: 'A handful of terminals only (Wikidata). Not a full LNG inventory.', asOf: '2026-12-16', source: WIKIDATA,
  }),
  snapshotLayer({
    id: 'dams', file: 'dams.json', group: 'Energy', name: 'Dams (notable)', kind: 'point', color: '#4f9fd8', icon: 'box',
    minZoom: 0, coverage: 'Global but selective: dams with Wikipedia articles in at least three languages.', asOf: '2026-12-16', source: WIKIDATA,
  }),
];

export default ENERGY_PACK;
