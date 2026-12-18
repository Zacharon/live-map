// Contact rows, filters, sorting and counts for the traffic table. Pure functions over the aircraft and vessels
// the page already loaded (getState().movingObjects). Nothing here fetches, and nothing is inferred: a value
// the feed does not carry stays null and shows as unknown.
import {speedInKnots} from '../moving-objects/contact-history.js';
import {plainText} from '../motion/text.js';

const FEET_PER_M = 1 / 0.3048;
export const STALE_AFTER_S = 600;

// Codes a transponder can be set to. The words describe what the code is for, not what happened.
export const EMERGENCY_SQUAWKS = Object.freeze({
  '7500': 'the code for unlawful interference',
  '7600': 'the code for radio failure',
  '7700': 'the code for a general emergency',
});

// AIS navigational status as the vessel reports it. true and false mean under way or not, null means the
// status says nothing about movement.
const NAV_STATUS = Object.freeze({
  0: ['Under way using engine', true], 1: ['At anchor', false], 2: ['Not under command', null],
  3: ['Restricted manoeuvrability', null], 4: ['Constrained by draught', null], 5: ['Moored', false],
  6: ['Aground', false], 7: ['Engaged in fishing', null], 8: ['Under way sailing', true],
});

const num = (value) => (value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));
const text = (value, max = 80) => {
  const out = plainText(value, max);
  return out || null;
};

function meta(object) {
  return object?.providerMetadata?.public || object?.providerMetadata || {};
}

/** The squawk the feed reported, or null. Only OpenSky carries it today. */
export function reportedSquawk(object) {
  const value = object?.squawk ?? object?.identifiers?.squawk ?? meta(object).squawk;
  const code = value == null ? '' : String(value).trim();
  return /^[0-7]{4}$/.test(code) ? code : null;
}

function groundState(object) {
  if (object.objectType !== 'aircraft') return null;
  if (object.status === 'on-ground') return true;
  // ADSB.lol writes "position reported" when its barometric altitude is not "ground".
  if (object.status === 'airborne' || object.status === 'position reported') return false;
  return null;
}

/** One table row. Every field comes from the loaded contact; unknowns are null. */
export function contactRow(object, now = Date.now()) {
  const kind = object?.objectType === 'vessel' ? 'vessel' : 'aircraft';
  const ids = object?.identifiers || {};
  const observedAt = num(object?.observedAt);
  const altitudeM = kind === 'aircraft' ? num(object?.altitude) : null;
  const navCode = kind === 'vessel' ? num(meta(object).navigationStatus) : null;
  const nav = navCode == null ? null : NAV_STATUS[navCode] || null;
  const squawk = kind === 'aircraft' ? reportedSquawk(object) : null;
  const classification = text(object?.classification, 60);
  const row = {
    id: String(object?.id ?? ''),
    kind,
    name: text(object?.displayName, 60) || text(ids.callsign, 20) || String(object?.id ?? 'Unknown'),
    callsign: text(ids.callsign, 20),
    hex: kind === 'aircraft' ? text(ids.icao24, 12) : null,
    mmsi: kind === 'vessel' ? text(ids.mmsi, 12) : null,
    imo: kind === 'vessel' ? text(ids.imo, 12) : null,
    // Only a vessel operator the feed names is kept. Aircraft operators are never shown: for a private
    // aircraft that would be an owner name.
    operator: kind === 'vessel' ? text(object?.operator ?? ids.operator, 80) : null,
    vesselType: kind === 'vessel' && classification && classification !== 'unknown' ? classification : null,
    altitudeFt: altitudeM == null ? null : Math.round(altitudeM * FEET_PER_M),
    speedKn: object ? speedInKnots(object) : null,
    heading: num(object?.heading),
    onGround: object ? groundState(object) : null,
    navStatus: nav ? nav[0] : null,
    underway: nav ? nav[1] : null,
    squawk,
    emergency: squawk ? EMERGENCY_SQUAWKS[squawk] || null : null,
    observedAt,
    ageS: observedAt == null ? null : Math.max(0, Math.round((now - observedAt) / 1000)),
    lat: num(object?.latitude),
    lon: num(object?.longitude),
    source: text(object?.sourceName, 80),
    providerId: text(object?.providerId, 40),
  };
  row.stale = Boolean(object?.stale) || (row.ageS != null && row.ageS > STALE_AFTER_S);
  row.haystack = [row.name, row.callsign, row.hex, row.mmsi, row.imo, row.operator, row.vesselType]
    .filter(Boolean).join(' ').toLowerCase();
  return row;
}

export const GROUND = Object.freeze(['any', 'ground', 'air']);
export const NAV = Object.freeze(['any', 'underway', 'stopped']);
export const AGE_LIMITS_MIN = Object.freeze([1, 5, 10, 30, 60]);

export const DEFAULT_FILTER = Object.freeze({
  text: '', kinds: Object.freeze(['aircraft', 'vessel']), altMinFt: null, altMaxFt: null, speedMinKn: null, speedMaxKn: null,
  ground: 'any', nav: 'any', vesselType: '', maxAgeMin: null, emergencyOnly: false,
});

const bounded = (value, min, max) => {
  const n = num(value);
  return n == null ? null : Math.min(max, Math.max(min, n));
};

/** Cleans any filter-like input. Unknown keys are dropped, ranges clamped, bad values reset. */
export function cleanFilter(raw = {}) {
  const kinds = Array.isArray(raw.kinds) ? [...new Set(raw.kinds.filter((k) => k === 'aircraft' || k === 'vessel'))] : [...DEFAULT_FILTER.kinds];
  return {
    text: plainText(raw.text, 60),
    kinds,
    altMinFt: bounded(raw.altMinFt, -2000, 100000),
    altMaxFt: bounded(raw.altMaxFt, -2000, 100000),
    speedMinKn: bounded(raw.speedMinKn, 0, 2000),
    speedMaxKn: bounded(raw.speedMaxKn, 0, 2000),
    ground: GROUND.includes(raw.ground) ? raw.ground : 'any',
    nav: NAV.includes(raw.nav) ? raw.nav : 'any',
    vesselType: plainText(raw.vesselType, 60),
    maxAgeMin: AGE_LIMITS_MIN.includes(num(raw.maxAgeMin)) ? num(raw.maxAgeMin) : null,
    emergencyOnly: raw.emergencyOnly === true,
  };
}

export function filterIsActive(filter) {
  const f = cleanFilter(filter);
  return Boolean(f.text || f.kinds.length !== 2 || f.altMinFt != null || f.altMaxFt != null || f.speedMinKn != null
    || f.speedMaxKn != null || f.ground !== 'any' || f.nav !== 'any' || f.vesselType || f.maxAgeMin != null || f.emergencyOnly);
}

// A range filter only passes a known value. An unknown altitude is not "below 10,000 ft".
const inRange = (value, min, max) => {
  if (min == null && max == null) return true;
  if (value == null) return false;
  return (min == null || value >= min) && (max == null || value <= max);
};

/** True when a row passes a cleaned filter. Aircraft-only tests skip vessels and the other way round. */
export function rowMatches(row, f) {
  if (!f.kinds.includes(row.kind)) return false;
  if (f.text) {
    for (const word of f.text.toLowerCase().split(/\s+/)) if (word && !row.haystack.includes(word)) return false;
  }
  if (!inRange(row.speedKn, f.speedMinKn, f.speedMaxKn)) return false;
  if (f.maxAgeMin != null && (row.ageS == null || row.ageS > f.maxAgeMin * 60)) return false;
  if (row.kind === 'aircraft') {
    if (!inRange(row.altitudeFt, f.altMinFt, f.altMaxFt)) return false;
    if (f.ground === 'ground' && row.onGround !== true) return false;
    if (f.ground === 'air' && row.onGround !== false) return false;
    if (f.emergencyOnly && !row.emergency) return false;
  } else {
    if (f.nav === 'underway' && row.underway !== true) return false;
    if (f.nav === 'stopped' && row.underway !== false) return false;
    if (f.vesselType && row.vesselType !== f.vesselType) return false;
    if (f.emergencyOnly) return false;
  }
  return true;
}

/**
 * The map hook. Returns a pure predicate over raw moving objects: true keeps the contact on the map.
 * `now` is read on every call so the age filter stays current.
 */
export function contactPredicate(filter, now = () => Date.now()) {
  const f = cleanFilter(filter);
  return (object) => rowMatches(contactRow(object, now()), f);
}

export const SORT_KEYS = Object.freeze(['name', 'kind', 'altitudeFt', 'speedKn', 'ageS', 'id']);

/** Sorts a copy. Unknown values go last in both directions, then name breaks ties. */
export function sortRows(rows, key = 'ageS', dir = 'asc') {
  const field = SORT_KEYS.includes(key) ? key : 'ageS';
  const sign = dir === 'desc' ? -1 : 1;
  const value = (row) => (field === 'id' ? row.hex || row.mmsi || row.id : row[field]);
  return [...rows].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    if (x == null && y == null) return a.name.localeCompare(b.name);
    if (x == null) return 1;
    if (y == null) return -1;
    const order = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
    return order * sign || a.name.localeCompare(b.name);
  });
}

/** Counts for the summary line. Unknowns are counted as unknown, never folded into another bucket. */
export function summarize(rows) {
  const out = {total: rows.length, aircraft: 0, vessels: 0, onGround: 0, airborne: 0, groundUnknown: 0, underway: 0, stopped: 0, navUnknown: 0, stale: 0, emergency: 0};
  for (const row of rows) {
    if (row.stale) out.stale++;
    if (row.kind === 'aircraft') {
      out.aircraft++;
      if (row.onGround === true) out.onGround++;
      else if (row.onGround === false) out.airborne++;
      else out.groundUnknown++;
      if (row.emergency) out.emergency++;
    } else {
      out.vessels++;
      if (row.underway === true) out.underway++;
      else if (row.underway === false) out.stopped++;
      else out.navUnknown++;
    }
  }
  return out;
}

export function vesselTypes(rows) {
  return [...new Set(rows.map((row) => row.vesselType).filter(Boolean))].sort();
}

/** Builds rows, filters and sorts in one pass. Fast enough for several thousand contacts. */
export function tableModel(objects, {filter = DEFAULT_FILTER, sortKey = 'ageS', sortDir = 'asc', now = Date.now()} = {}) {
  const f = cleanFilter(filter);
  const all = (Array.isArray(objects) ? objects : []).filter((o) => o && (o.objectType === 'aircraft' || o.objectType === 'vessel')).map((o) => contactRow(o, now));
  const matching = all.filter((row) => rowMatches(row, f));
  return {all: summarize(all), shown: summarize(matching), rows: sortRows(matching, sortKey, sortDir), vesselTypes: vesselTypes(all), filterActive: filterIsActive(f)};
}

export function ageText(seconds) {
  if (seconds == null) return 'Unknown';
  if (seconds < 60) return `${seconds} s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`;
  return `${Math.floor(seconds / 3600)} h ${Math.floor((seconds % 3600) / 60)} min`;
}
