// Civil orbital-element catalog: validation, provenance, element age and search.
// Pure data logic with no DOM or network use, shared by the Space desk, the
// self-host refresh tool and the tests. Positions derived from these elements are
// SGP4 estimates, never live telemetry.

export const CATALOG_SCHEMA = 'live-map-orbit-catalog/1';
export const CATALOG_PATH = 'data/orbits/civil-catalog.json';
export const MAX_CATALOG_OBJECTS = 400;
export const MAX_CATALOG_BYTES = 768000;
export const MAX_IMPORT_OBJECTS = 100;
export const MAX_IMPORT_BYTES = 512000;

const DAY = 86400000;
// Element age against the chosen orbital time. SGP4 error grows with time from
// epoch (roughly kilometres per day for low orbits), so old elements are labelled
// and, past the limit, refused instead of drawn.
export const ELEMENT_AGE = Object.freeze({freshDays: 3, datedDays: 14, maxDays: 30});

// The only CelesTrak queries the refresh tool may make. Fixed, so no caller can
// widen the request set. CelesTrak asks for one download per 2-hour update.
export const CELESTRAK = Object.freeze({
  origin: 'https://celestrak.org',
  minIntervalMs: 2 * 3600000,
  policyUrl: 'https://celestrak.org/usage-policy.php',
  formatsUrl: 'https://celestrak.org/NORAD/documentation/gp-data-formats.php',
  groups: Object.freeze({
    weather: Object.freeze({query: 'GROUP=weather', label: 'Weather'}),
    science: Object.freeze({query: 'GROUP=science', label: 'Science'}),
    iss: Object.freeze({query: 'CATNR=25544', label: 'Space station'}),
  }),
});

// CSV is what CelesTrak asks automated clients to use; JSON is accepted for
// files an operator downloaded by hand.
export function celestrakUrl(group, format = 'csv') {
  const entry = Object.hasOwn(CELESTRAK.groups, group) ? CELESTRAK.groups[group] : null;
  if (!entry || !['csv', 'json'].includes(format)) throw new Error('Unknown orbit group');
  return `${CELESTRAK.origin}/NORAD/elements/gp.php?${entry.query}&FORMAT=${format}`;
}

export const SOURCE = Object.freeze({
  name: 'CelesTrak GP data',
  url: 'https://celestrak.org/NORAD/elements/',
  attribution: 'Orbital elements: CelesTrak (celestrak.org), redistributing public US Space Force general perturbations (GP) data',
  policyUrl: CELESTRAK.policyUrl,
});

// Objects a public civil portal should not track: operated or sponsored by a
// military service, or widely reported as having a military mission. The pattern
// catches US military designations in names; the list records each known case.
export const MILITARY_EXCLUSIONS = Object.freeze([
  {norad: 28054, reason: 'DMSP: US military weather satellite'},
  {norad: 29522, reason: 'DMSP: US military weather satellite'},
  {norad: 35951, reason: 'DMSP: US military weather satellite'},
  {norad: 35491, reason: 'EWS-G: operated by the US Space Force'},
  {norad: 36411, reason: 'EWS-G: operated by the US Space Force'},
  {norad: 59481, reason: 'WSF-M: US Space Force weather satellite'},
  {norad: 27640, reason: 'Coriolis: US Navy and Air Force sponsored'},
  {norad: 29505, reason: 'Shijian-6 02: reported military mission'},
  {norad: 29506, reason: 'Shijian-6 02: reported military mission'},
]);
const MILITARY_NAME = /\b(USA[ -]?\d+|DMSP|EWS-G\d*|WSF-M|NROL|MILSTAR|SBIRS|CORIOLIS|SHIJIAN-6)\b/i;

const NUMERIC = ['MEAN_MOTION', 'ECCENTRICITY', 'INCLINATION', 'RA_OF_ASC_NODE', 'ARG_OF_PERICENTER',
  'MEAN_ANOMALY', 'BSTAR', 'MEAN_MOTION_DOT', 'MEAN_MOTION_DDOT'];
const EPOCH_RE = /^(\d{4})-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z?$/;
const COSPAR_RE = /^\d{4}-\d{3}[A-Z]{1,3}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

function cleanText(value, max) {
  return String(value ?? '').replace(/[^\p{L}\p{N} .,:()/#+_-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, max);
}

export function epochMs(epoch) {
  return Date.parse(String(epoch).replace(/Z$/, '') + 'Z');
}

// Validates one OMM mean-element row and returns a normalized copy holding only
// the fields SGP4 and the desk use. Throws on anything out of range.
export function validateOmm(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('Invalid OMM row');
  const id = String(row.NORAD_CAT_ID ?? '');
  if (!/^\d{1,9}$/.test(id) || Number(id) < 1) throw new Error('Invalid NORAD_CAT_ID');
  const match = typeof row.EPOCH === 'string' ? EPOCH_RE.exec(row.EPOCH) : null;
  if (!match || Number(match[1]) < 1957 || Number(match[1]) > 2100 || !Number.isFinite(epochMs(row.EPOCH))) {
    throw new Error('Invalid EPOCH');
  }
  if (!NUMERIC.every((key) => typeof row[key] === 'number' && Number.isFinite(row[key]))) throw new Error('Invalid OMM numbers');
  const {MEAN_MOTION: n, ECCENTRICITY: e, INCLINATION: i, BSTAR: b} = row;
  if (n <= 0 || n > 18 || e < 0 || e >= 1 || i < 0 || i > 180 || Math.abs(b) >= 1 ||
    !['RA_OF_ASC_NODE', 'ARG_OF_PERICENTER', 'MEAN_ANOMALY'].every((key) => row[key] >= 0 && row[key] <= 360)) {
    throw new Error('OMM values out of range');
  }
  const out = {NORAD_CAT_ID: Number(id), OBJECT_NAME: cleanText(row.OBJECT_NAME, 64), EPOCH: row.EPOCH.replace(/Z$/, '')};
  if (typeof row.OBJECT_ID === 'string' && COSPAR_RE.test(row.OBJECT_ID)) out.OBJECT_ID = row.OBJECT_ID;
  for (const key of NUMERIC) out[key] = row[key];
  return out;
}

// Parses CelesTrak-style OMM CSV (header row of OMM keys, RFC 4180 quoting).
export function parseOmmCsv(text) {
  const records = [];
  let field = '', record = [], quoted = false;
  const source = String(text).replace(/^﻿/, '');
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"' && source[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === ',') { record.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && source[i + 1] === '\n') i++;
      record.push(field); field = '';
      if (record.some((value) => value !== '')) records.push(record);
      record = [];
    } else field += ch;
  }
  if (quoted) throw new Error('Unclosed quote in CSV');
  record.push(field);
  if (record.some((value) => value !== '')) records.push(record);
  const [header, ...rows] = records;
  if (!header?.includes('NORAD_CAT_ID') || !header.includes('EPOCH')) throw new Error('CSV needs an OMM header row');
  return rows.map((values) => {
    if (values.length !== header.length) throw new Error('CSV row has the wrong number of fields');
    const row = {};
    header.forEach((key, index) => {
      const value = values[index].trim();
      row[key] = NUMERIC.includes(key) ? (value === '' ? NaN : Number(value)) : value;
    });
    return row;
  });
}

// Reads local OMM JSON (one object or an array) or OMM CSV for the file picker.
export function readElementText(text) {
  const body = String(text).trim();
  const list = /^[[{]/.test(body) ? [JSON.parse(body)].flat() : parseOmmCsv(body);
  if (!list.length || list.length > MAX_IMPORT_OBJECTS) throw new Error(`Choose 1–${MAX_IMPORT_OBJECTS} objects`);
  return list.map(validateOmm);
}

export function militaryReason(row) {
  const listed = MILITARY_EXCLUSIONS.find((entry) => entry.norad === Number(row.NORAD_CAT_ID));
  if (listed) return listed.reason;
  return MILITARY_NAME.test(String(row.OBJECT_NAME || '')) ? 'Name carries a military designation' : null;
}

// Element age relative to the orbital time being shown.
export function elementAge(epoch, atMs) {
  const ms = atMs - epochMs(epoch);
  const days = Math.abs(ms) / DAY;
  const state = !Number.isFinite(days) ? 'refused'
    : days <= ELEMENT_AGE.freshDays ? 'fresh'
      : days <= ELEMENT_AGE.datedDays ? 'dated'
        : days <= ELEMENT_AGE.maxDays ? 'stale' : 'refused';
  const span = days < 1 ? `${Math.max(0, Math.round(days * 24))} h` : `${days.toFixed(days < 10 ? 1 : 0)} days`;
  const side = ms >= 0 ? 'after' : 'before';
  const label = {
    fresh: `Fresh elements · orbital time ${span} ${side} epoch`,
    dated: `Dated elements · orbital time ${span} ${side} epoch · expect growing error`,
    stale: `Stale elements · orbital time ${span} ${side} epoch · position may be far off`,
    refused: `Elements ${Number.isFinite(days) ? span : 'of unknown age'} from orbital time · beyond the ${ELEMENT_AGE.maxDays}-day limit`,
  }[state];
  return {state, days, ms, label};
}

export function isoMinute(ms) {
  return new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
}

// Validates a catalog file as published under data/orbits. Throws on bad shape.
export function validateCatalog(raw) {
  if (!raw || raw.schema !== CATALOG_SCHEMA) throw new Error('Unknown catalog schema');
  if (typeof raw.retrievedAt !== 'string' || !ISO_RE.test(raw.retrievedAt)) throw new Error('Catalog needs retrievedAt');
  if (!Array.isArray(raw.requests) || !raw.requests.length) throw new Error('Catalog needs request provenance');
  const requests = raw.requests.map((request) => {
    if (!Object.hasOwn(CELESTRAK.groups, request?.group) ||
      ![celestrakUrl(request.group, 'csv'), celestrakUrl(request.group, 'json')].includes(request.url) ||
      !ISO_RE.test(String(request.retrievedAt)) || !Number.isInteger(request.count) || request.count < 0) {
      throw new Error('Invalid request provenance');
    }
    return {group: request.group, url: request.url, retrievedAt: request.retrievedAt, count: request.count};
  });
  if (!Array.isArray(raw.objects) || !raw.objects.length || raw.objects.length > MAX_CATALOG_OBJECTS) {
    throw new Error('Catalog object count out of range');
  }
  const seen = new Set();
  const objects = raw.objects.map((row) => {
    const object = validateOmm(row);
    if (!Object.hasOwn(CELESTRAK.groups, row.GROUP)) throw new Error('Object group missing');
    if (militaryReason(object)) throw new Error('Catalog contains an excluded object');
    if (seen.has(object.NORAD_CAT_ID)) throw new Error('Duplicate catalog object');
    seen.add(object.NORAD_CAT_ID);
    return {...object, GROUP: row.GROUP};
  });
  const groups = new Set(requests.map((request)=>request.group));
  if (groups.size !== requests.length || objects.some((row)=>!groups.has(row.GROUP)) ||
      requests.some((request)=>objects.filter((row)=>row.GROUP===request.group).length !== request.count)) {
    throw new Error('Catalog groups and counts must match their source requests');
  }
  const excluded = (Array.isArray(raw.excluded) ? raw.excluded : []).map((entry) => ({
    NORAD_CAT_ID: Number(entry?.NORAD_CAT_ID), OBJECT_NAME: cleanText(entry?.OBJECT_NAME, 64), reason: cleanText(entry?.reason, 120),
  })).filter((entry) => Number.isInteger(entry.NORAD_CAT_ID));
  return {
    schema: CATALOG_SCHEMA,
    source: {...SOURCE},
    retrievedAt: raw.retrievedAt,
    requests,
    excluded,
    rejected: Number.isInteger(raw.rejected) ? raw.rejected : 0,
    objects,
  };
}

// Builds a catalog from per-group downloads. `downloads` is
// [{group, retrievedAt, rows, format?}] where rows are raw OMM objects.
export function buildCatalog(downloads) {
  const objects = [], excluded = [], seen = new Set();
  let rejected = 0;
  const requests = downloads.map(({group, retrievedAt, rows, format = 'csv'}) => {
    const url = celestrakUrl(group, format);
    if (!ISO_RE.test(String(retrievedAt))) throw new Error('retrievedAt must be an ISO UTC time');
    let count = 0;
    for (const raw of rows) {
      let row;
      try { row = validateOmm(raw); } catch { rejected++; continue; }
      const reason = militaryReason(row);
      if (reason) {
        if (!excluded.some((entry) => entry.NORAD_CAT_ID === row.NORAD_CAT_ID)) {
          excluded.push({NORAD_CAT_ID: row.NORAD_CAT_ID, OBJECT_NAME: row.OBJECT_NAME, reason});
        }
        continue;
      }
      if (seen.has(row.NORAD_CAT_ID)) continue;
      count++;
      seen.add(row.NORAD_CAT_ID);
      objects.push({...row, GROUP: group});
    }
    return {group, url, retrievedAt, count};
  });
  if (!objects.length) throw new Error('No usable civil objects');
  if (objects.length > MAX_CATALOG_OBJECTS) throw new Error('Too many objects for one catalog');
  objects.sort((a, b) => a.GROUP.localeCompare(b.GROUP) || a.OBJECT_NAME.localeCompare(b.OBJECT_NAME));
  const retrievedAt = requests.map((request) => request.retrievedAt).sort()[0];
  return validateCatalog({schema: CATALOG_SCHEMA, source: SOURCE, retrievedAt, requests, excluded, rejected, objects});
}

// Ranks catalog objects for a free-text query over name, NORAD ID, COSPAR ID and group.
export function searchCatalog(objects, query, limit = 60) {
  const terms = String(query || '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
  if (!terms.length) return objects.slice(0, limit);
  const scored = [];
  for (const object of objects) {
    const name = object.OBJECT_NAME.toLowerCase();
    const id = String(object.NORAD_CAT_ID);
    const haystack = `${name} ${id} ${(object.OBJECT_ID || '').toLowerCase()} ${object.GROUP || ''}`;
    if (!terms.every((term) => haystack.includes(term))) continue;
    const first = terms[0];
    const score = (id === first ? 0 : name.startsWith(first) ? 1 : name.includes(` ${first}`) ? 2 : 3);
    scored.push([score, object]);
  }
  return scored.sort((a, b) => a[0] - b[0] || a[1].OBJECT_NAME.localeCompare(b[1].OBJECT_NAME)).slice(0, limit).map(([, object]) => object);
}

// One-line coverage statement for the desk.
export function coverageSummary(catalog, nowMs) {
  const groups = catalog.requests.map((request) => `${CELESTRAK.groups[request.group].label.toLowerCase()} ${request.count}`).join(', ');
  const age = (nowMs - Date.parse(catalog.retrievedAt)) / DAY;
  const ageText = age < 1 ? 'today' : `${Math.floor(age)} day${Math.floor(age) === 1 ? '' : 's'} ago`;
  const excluded = catalog.excluded.length ? ` · ${catalog.excluded.length} military-operated objects left out` : '';
  return `${catalog.objects.length} civil objects (${groups}) · retrieved ${isoMinute(Date.parse(catalog.retrievedAt))}, ${ageText}${excluded} · not a complete catalog`;
}
