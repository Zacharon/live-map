// Conflict events from the UCDP Candidate Events Dataset (CC BY 4.0). A provisional, dated
// historical record, never live. Two layers keep precision visible: events UCDP placed at or near a
// known point, and events it could only place at a district, province, region or country centre.
// Importing this file loads nothing. See docs/CONFLICT_DATA.md; rebuild with
// scripts/overlays/fetch-ucdp.mjs.
import { LICENSES } from './_snapshot.js';

const FILE_BASE = new URL('../../../data/overlays/', import.meta.url);
const SCHEMA = 'live-map-overlay-snapshot/1';
export const CONFLICT_FILES = Object.freeze({
  located: 'conflict/ucdp-candidate-located.json',
  approximate: 'conflict/ucdp-candidate-approximate.json',
});
export const CONFLICT_AS_OF = '2026-11-06';
export const CONFLICT_WINDOW = Object.freeze({ from: '2026-01-01', to: '2026-11-06' });
export const CONFLICT_RELEASES = Object.freeze(['26.01.26.09 (January to September 2026)', '26.0.10 (October 2026)']);
export const CONFLICT_SOURCE = Object.freeze({
  name: 'Uppsala Conflict Data Program (UCDP), Candidate Events',
  url: 'https://ucdp.uu.se/downloads/',
  ...LICENSES.ccBy4,
  attribution: 'UCDP Candidate Events Dataset, CC BY 4.0 (Hegre, Croicu, Eck and Högbladh 2020). Provisional; reduced by Live Map.',
});
export const CONFLICT_NOTE = 'Off by default. A provisional historical dataset (UCDP Candidate releases), not live. Places are only as precise as UCDP could code them. Not for targeting, tracking or locating people.';

// UCDP codebook v1.5 wording, shortened.
export const TYPE_LABELS = Object.freeze({ 'state-based': 'State-based armed conflict', 'non-state': 'Non-state conflict', 'one-sided': 'One-sided violence against civilians' });
export const WHERE_PRECISION = Object.freeze({
  1: 'exact place',
  2: 'within about 25 km of a known point',
  3: 'district only (marked at its centre)',
  4: 'province only (marked at its centre)',
  5: 'a region, line or larger area (UCDP chose a point)',
  6: 'country only (marked at its centre)',
  7: 'international waters or airspace',
});
export const DATE_PRECISION = Object.freeze({
  1: 'exact day',
  2: 'within a 2 to 6 day range',
  3: 'week only',
  4: 'within 8 to 30 days, or month only',
  5: 'within a range of more than a month',
});
/** True when the mark is not the place of the event (district, province, region, country or sea). */
export const isApproximate = (wherePrec) => !(wherePrec === 1 || wherePrec === 2);

const cache = new Map();
/** Waits for a shared promise, or stops waiting when this caller's signal aborts. The promise itself carries on. */
export function abortable(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

// The fetch takes no signal: the promise is cached and shared, so no one caller may cancel it.
function loadFile(file) {
  if (!cache.has(file)) {
    const promise = fetch(new URL(file, FILE_BASE), { headers: { Accept: 'application/json' } })
      .then((response) => {
        if (!response.ok) throw new Error(`Conflict data returned HTTP ${response.status}`);
        return response.json();
      })
      .then((body) => {
        if (body?.schema !== SCHEMA || !Array.isArray(body.rows) || !Array.isArray(body.fields)) throw new Error('Conflict data has an unknown format');
        return body;
      });
    promise.catch(() => cache.delete(file));
    cache.set(file, promise);
  }
  return cache.get(file);
}

const list = (value) => (Array.isArray(value) ? value : []);
const str = (value) => (typeof value === 'string' ? value : '');
const int = (value) => (Number.isInteger(value) && value >= 0 ? value : null);

// UCDP marks a party it has not named yet with a code such as XXX750. A code is not a name, so say so.
export const UNNAMED_PARTY = 'party not named by UCDP';
const partyName = (name) => str(name).replace(/\bXXX\d+\b/g, UNNAMED_PARTY).replace(`${UNNAMED_PARTY} - ${UNNAMED_PARTY}`, 'parties not named by UCDP');

/** Expands one snapshot body into plain records. Values the file leaves out stay out. */
export function expandConflict(body) {
  const at = Object.fromEntries(list(body.fields).map((field, index) => [field, index + 2]));
  const dyads = list(body.dyads);
  const publishers = list(body.publishers);
  const records = [];
  for (const row of list(body.rows)) {
    if (!Array.isArray(row) || !Number.isFinite(row[0]) || !Number.isFinite(row[1])) continue;
    const dyad = list(dyads[row[at.dyad]]);
    const wherePrec = int(row[at.wherePrec]);
    const datePrec = int(row[at.datePrec]);
    const record = {
      id: str(row[at.id]),
      lon: row[0],
      lat: row[1],
      place: str(row[at.name]),
      type: str(row[at.type]),
      date: str(row[at.date]),
      dateEnd: str(row[at.dateEnd]) || str(row[at.date]),
      datePrec,
      wherePrec,
      low: int(row[at.low]),
      best: int(row[at.best]),
      high: int(row[at.high]),
      dyad: partyName(dyad[0]),
      sideA: partyName(dyad[1]),
      sideB: partyName(dyad[2]),
      publishers: list(row[at.publishers]).map((index) => str(publishers[index])).filter(Boolean),
      status: str(list(body.statuses)[row[at.status]]),
      country: str(list(body.countries)[row[at.country]]),
      admin1: row[at.admin1] == null ? '' : str(list(body.admin1)[row[at.admin1]]),
      sourceCount: int(row[at.sourceCount]),
    };
    if (record.id && record.type && record.date) records.push(record);
  }
  return records;
}

/** Every conflict record in the snapshot window, both precision files. For the investigation tool. */
export async function loadConflictRecords({ signal } = {}) {
  const bodies = await abortable(Promise.all([CONFLICT_FILES.located, CONFLICT_FILES.approximate].map((file) => loadFile(file))), signal);
  return bodies.flatMap(expandConflict);
}

export function deathsText(record) {
  if (record.best == null) return 'deaths not given';
  const range = record.low != null && record.high != null && (record.low !== record.best || record.high !== record.best)
    ? ` (low ${record.low}, high ${record.high})` : '';
  return `best estimate ${record.best} deaths${range}`;
}

export function featureOf(record) {
  const parties = record.dyad || [record.sideA, record.sideB].filter(Boolean).join(' – ');
  const provisional = record.status && record.status !== 'Clear' ? `; UCDP flag: ${record.status}` : '';
  return {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [record.lon, record.lat] },
    properties: {
      id: record.id,
      name: [record.place, parties].filter(Boolean).join(' · '),
      type: `${TYPE_LABELS[record.type] || record.type}, ${deathsText(record)}`,
      country: record.country || undefined,
      status: `Place: ${WHERE_PRECISION[record.wherePrec] || 'precision not given'}. Date: ${DATE_PRECISION[record.datePrec] || 'precision not given'}. Provisional${provisional}.`,
      observedAt: record.date,
      sourceUrl: CONFLICT_SOURCE.url,
    },
  };
}

function conflictLayer({ id, file, name, color, icon, coverage, description }) {
  return {
    id, group: 'Security', name, kind: 'point', color, icon, minZoom: 0, coverage, description, asOf: CONFLICT_AS_OF,
    static: true, snapshot: file, sensitivity: 'sensitive', sensitiveNote: CONFLICT_NOTE, source: CONFLICT_SOURCE,
    async load({ signal } = {}) {
      const body = await abortable(loadFile(file), signal);
      return { type: 'FeatureCollection', asOf: body.asOf, features: expandConflict(body).map(featureOf) };
    },
  };
}

export const CONFLICT_PACK = [
  conflictLayer({
    id: 'conflict-ucdp-located', file: CONFLICT_FILES.located, color: '#e8590c', icon: 'triangle',
    name: 'Conflict events, located (UCDP, provisional)',
    coverage: `Events dated ${CONFLICT_WINDOW.from} to ${CONFLICT_WINDOW.to} with at least one reported death, placed at a known point or within about 25 km of it. Historical record, not live.`,
    description: 'UCDP Candidate monthly and quarterly releases. Events can change or be dropped before the annual UCDP GED. Fatalities are UCDP\'s low, best and high estimates.',
  }),
  conflictLayer({
    id: 'conflict-ucdp-approximate', file: CONFLICT_FILES.approximate, color: '#adb5bd', icon: 'hexagon',
    name: 'Conflict events, approximate place only (UCDP, provisional)',
    coverage: `Same window. UCDP knew only the district, province, region or country, so the mark sits at its centre and is not where the event happened.`,
    description: 'Keep this apart from the located layer: a mark here says only which area. Read the place precision in each record.',
  }),
];

export default CONFLICT_PACK;
