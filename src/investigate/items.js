// One item shape for everything the investigation tool can select: reports and contacts from the
// page state, features from map layers that are on, and UCDP conflict records. Pure functions only,
// so every rule runs in Node. Values a source left out stay out; nothing is guessed.
import { safeSourceUrl } from '../sources/source-url.js';
import { DATE_PRECISION, TYPE_LABELS, UNNAMED_PARTY, WHERE_PRECISION, isApproximate } from '../overlays/packs/conflict.js';

export const ITEM_KINDS = Object.freeze(['report', 'contact', 'feature', 'conflict']);
export const KIND_LABELS = Object.freeze({ report: 'Report', contact: 'Contact', feature: 'Map feature', conflict: 'Conflict event' });
export const HAZARD_DOMAINS = Object.freeze(['natural-disaster', 'weather']);
const SEVERITIES = new Set(['critical', 'high', 'medium', 'low']);
// UCDP names the civilian side of one-sided violence "Civilians": a category, not an actor.
const GENERIC_NAMES = new Set(['civilians', 'unknown', 'not given', UNNAMED_PARTY.toLowerCase()]);
export const isGenericName = (name) => GENERIC_NAMES.has(String(name || '').trim().toLowerCase());
const TEXT_LIMIT = 300;

/** Plain, single-line text. Control characters never pass. Not HTML-safe on its own: render with textContent or escape. */
export function plain(value, limit = TEXT_LIMIT) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return '';
  let out = '';
  for (const char of value) {
    const code = char.charCodeAt(0);
    out += code < 32 || code === 127 ? ' ' : char;
  }
  out = out.replace(/\s+/g, ' ').trim();
  return out.length > limit ? `${out.slice(0, limit - 1)}…` : out;
}

export function timeMs(value) {
  if (Number.isFinite(value)) return value;
  if (typeof value !== 'string' || !value) return null;
  const ms = Date.parse(value.length === 10 ? `${value}T00:00:00Z` : value);
  return Number.isFinite(ms) ? ms : null;
}

const finiteNumber = (value) => {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  if (typeof value === 'string' && !value.trim()) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
const validLat = (v) => Number.isFinite(v) && v >= -90 && v <= 90;
const validLon = (v) => Number.isFinite(v) && v >= -180 && v <= 180;
const knownCountry = (value) => {
  const text = plain(value, 80);
  return text && !/^(multiple\/unknown|unknown|global|worldwide)$/i.test(text) ? text : '';
};

export function reportItem(event) {
  if (!event || typeof event !== 'object' || !event.id) return null;
  const lat = finiteNumber(event.lat ?? event.latitude);
  const lon = finiteNumber(event.lon ?? event.longitude);
  const geographic = event.geographic !== false && event.mapDisplayStatus !== 'not-mapped' && validLat(lat) && validLon(lon);
  const sourceUrl = safeSourceUrl(event.sourceUrl);
  const providerKey = event.provider && event.providerId ? `${plain(event.provider, 60)}:${plain(String(event.providerId), 120)}` : '';
  return {
    uid: `report:${plain(String(event.id), 160)}`,
    kind: 'report',
    id: plain(String(event.id), 160),
    title: plain(event.title) || 'Untitled report',
    type: plain(event.typeLabel || event.categoryLabel || event.category, 80) || '',
    domain: plain(event.domain, 40),
    source: plain(event.source || event.sourceName || event.publisher || event.provider, 120),
    sourceUrl: sourceUrl || '',
    sourceKey: sourceUrl || providerKey,
    severity: SEVERITIES.has(event.severity) ? event.severity : 'unknown',
    country: knownCountry(event.countryName || event.country),
    place: plain(event.locationName || event.place, 120),
    lat: geographic ? lat : null,
    lon: geographic ? lon : null,
    time: timeMs(event.occurredAt ?? event.startedAt),
    timeEnd: null,
    precision: geographic ? { label: plain(event.coordinateMethod, 120) || 'as given by the source', approximate: false } : { label: 'not mapped', approximate: true },
    entities: [],
  };
}

// Contacts carry what the position feed gives. Owner, operator and registrant fields are never read.
export function contactItem(object) {
  if (!object || typeof object !== 'object' || !object.id) return null;
  const lat = finiteNumber(object.latitude ?? object.lat);
  const lon = finiteNumber(object.longitude ?? object.lon);
  if (!validLat(lat) || !validLon(lon)) return null;
  const ids = object.identifiers || {};
  return {
    uid: `contact:${plain(String(object.id), 160)}`,
    kind: 'contact',
    id: plain(String(object.id), 160),
    title: plain(object.displayName || ids.callsign || ids.mmsi || object.id, 80),
    type: object.objectType === 'vessel' ? 'Vessel' : object.objectType === 'satellite' ? 'Satellite' : 'Aircraft',
    domain: '',
    source: plain(object.sourceName, 120),
    sourceUrl: '',
    sourceKey: '',
    severity: null,
    country: '',
    place: '',
    lat,
    lon,
    time: timeMs(object.observedAt),
    timeEnd: null,
    precision: { label: 'reported position', approximate: false },
    entities: [],
  };
}

function anchor(geometry) {
  if (!geometry) return null;
  const c = geometry.coordinates;
  switch (geometry.type) {
    case 'Point': return c;
    case 'MultiPoint': return c[0];
    case 'LineString': return c[Math.floor(c.length / 2)];
    case 'MultiLineString': return c[0]?.[Math.floor(c[0].length / 2)];
    case 'Polygon': {
      const ring = c[0] || [];
      if (!ring.length) return null;
      const sum = ring.reduce((acc, [x, y]) => [acc[0] + x, acc[1] + y], [0, 0]);
      return [sum[0] / ring.length, sum[1] / ring.length];
    }
    case 'MultiPolygon': return anchor({ type: 'Polygon', coordinates: c[0] || [] });
    default: return null;
  }
}

/** A feature the overlay engine already normalised ({ key, props, geometry }), with its layer definition. */
export function featureItem(feature, definition) {
  const point = anchor(feature?.geometry);
  if (!point || !validLon(point[0]) || !validLat(point[1])) return null;
  const props = feature.props || {};
  const id = plain(props.id || feature.key, 160);
  const operator = plain(props.operator, 120);
  return {
    uid: `feature:${definition.id}:${id}`,
    kind: 'feature',
    id,
    layerId: definition.id,
    title: plain(props.name, 160) || plain(definition.name, 120),
    type: plain(props.type, 80) || plain(definition.name, 80),
    domain: '',
    source: plain(definition.source?.name, 120),
    sourceUrl: safeSourceUrl(props.sourceUrl) || '',
    sourceKey: '',
    severity: null,
    country: knownCountry(props.country),
    place: '',
    lat: point[1],
    lon: point[0],
    time: timeMs(props.observedAt),
    timeEnd: null,
    precision: { label: feature.geometry.type === 'Point' ? `as mapped in ${plain(definition.source?.name, 80)}` : 'shape, marked at its middle', approximate: feature.geometry.type !== 'Point' },
    entities: operator ? [{ name: operator, role: 'operator as published' }] : [],
  };
}

export function conflictItem(record) {
  if (!record?.id) return null;
  const approximate = isApproximate(record.wherePrec);
  const parties = [record.sideA, record.sideB].filter(Boolean);
  return {
    uid: `conflict:${record.id}`,
    kind: 'conflict',
    id: record.id,
    title: [record.place, record.dyad].filter(Boolean).join(' · ') || record.id,
    type: TYPE_LABELS[record.type] || record.type,
    domain: 'conflict-security',
    source: `UCDP Candidate${record.publishers?.length ? ` (${record.publishers.slice(0, 3).join(', ')}${record.publishers.length > 3 ? ', …' : ''})` : ''}`,
    sourceUrl: 'https://ucdp.uu.se/downloads/',
    // UCDP gives one id per event; "same record" links across items never apply here.
    sourceKey: '',
    severity: null,
    country: knownCountry(record.country),
    place: [record.place, record.admin1].filter(Boolean).join(', '),
    lat: record.lat,
    lon: record.lon,
    time: timeMs(record.date),
    timeEnd: timeMs(record.dateEnd),
    precision: {
      label: WHERE_PRECISION[record.wherePrec] || 'not given',
      date: DATE_PRECISION[record.datePrec] || 'not given',
      approximate,
      radiusKm: record.wherePrec === 2 ? 25 : undefined,
    },
    deaths: { low: record.low, best: record.best, high: record.high },
    flag: record.status && record.status !== 'Clear' ? record.status : '',
    publishers: record.publishers || [],
    entities: parties.map((name) => ({ name, role: 'party named by UCDP' })),
  };
}

export function itemsFromState(state = {}) {
  const reports = (Array.isArray(state.events) ? state.events : []).map(reportItem).filter(Boolean);
  const contacts = (Array.isArray(state.movingObjects) ? state.movingObjects : []).map(contactItem).filter(Boolean);
  return [...reports, ...contacts];
}

/** Reads loaded features from the overlay engine's store, read only. Layers that are off give nothing. */
export function itemsFromOverlays(store, { limitPerLayer = 20000 } = {}) {
  if (!store?.records) return [];
  const out = [];
  for (const record of store.records()) {
    if (!record.on || !record.data?.features) continue;
    // Conflict layers come in through their own full records, with precision and parties kept.
    if (record.definition.id.startsWith('conflict-')) continue;
    for (const feature of record.data.features.slice(0, limitPerLayer)) {
      const item = featureItem(feature, record.definition);
      if (item) out.push(item);
    }
  }
  return out;
}

/** bbox is { west, south, east, north }; west > east crosses the antimeridian. */
export function inBbox(item, bbox) {
  if (!bbox || item.lat == null || item.lon == null) return false;
  if (item.lat < bbox.south || item.lat > bbox.north) return false;
  return bbox.west <= bbox.east ? item.lon >= bbox.west && item.lon <= bbox.east : item.lon >= bbox.west || item.lon <= bbox.east;
}

/** Longitudes of a box from a map that repeats the world (170 to 200), as -180..180. west > east means it crosses the antimeridian. */
export function wrapLongitudes(a, b) {
  const west = Math.min(a, b);
  const east = Math.max(a, b);
  if (east - west >= 360) return { west: -180, east: 180 };
  const wrap = (lon) => ((((lon + 180) % 360) + 360) % 360) - 180;
  return { west: wrap(west), east: wrap(east) };
}

export function normalizeBbox(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const values = ['west', 'south', 'east', 'north'].map((key) => finiteNumber(raw[key]));
  if (!values.every(Number.isFinite)) return null;
  const [west, south, east, north] = values;
  if (south > north || south < -90 || north > 90 || west < -180 || west > 180 || east < -180 || east > 180) return null;
  return { west, south, east, north };
}

export function selectInBbox(items, bbox, kinds = ITEM_KINDS) {
  const wanted = new Set(kinds);
  return items.filter((item) => wanted.has(item.kind) && inBbox(item, bbox));
}
