// A saved search: words, kinds, how serious, and a place. Pure: no DOM, no network, no storage.
// The page uses it to filter and to count what is new. The Worker uses the same `matches` to decide
// what to send when the page is closed, so both always agree.
import { haversineKm } from '../alerts/place-watch.js';
import { KINDS, kindOf } from '../map/report-symbols.js';
import { RADII_KM, countryLabel, foldText, savedPlace, severityRank } from '../ui/near-model.js';

export const MAX_SEARCHES = 20;
/** Searches one browser may send alerts for. */
export const MAX_ALERTS = 10;
const MAX_SEEN = 1500;
/** News has no rating, so for it "how serious" means how many outlets report it. */
export const WIDELY = 3;
export const LEVELS = Object.freeze([
  { min: 0, label: 'Any seriousness' },
  { min: 2, label: 'Medium and up' },
  { min: 3, label: 'High and up' },
]);

const KIND_IDS = KINDS.map((kind) => kind.id);

// Folding text is by far the slowest part of a match, so each search and each report is folded once and
// remembered for as long as it exists. Neither is changed after it is made.
const remembered = (make) => { const kept = new WeakMap(); return (key) => { let value = kept.get(key); if (value === undefined) kept.set(key, value = make(key)); return value; }; };
const wordsOf = remembered((search) => foldText(search.words).split(' ').filter(Boolean).slice(0, 6).map((word) => ` ${word}`));
/** A report's words, ready to match. A row that carries them as `folded` was read back from storage. */
export const textOf = remembered((row) => row.folded ?? ` ${foldText([row.title, row.where, kindOf(row.kind).label, ...(row.news?.reports || []).map((one) => one.title)].join(' '))}`);
/** A degree of latitude is a little more than this, so a wider gap needs no exact distance. */
const KM_PER_DEGREE = 111;

/** What a report counts as when a search asks for serious ones only. Widely reported news counts as high. */
export const weightOf = (row) => (row.news ? (row.news.outlets >= WIDELY ? 3 : 0) : severityRank(row.severity));

/** A clean copy of a search from storage or from a request. Null when it is not one. */
export function readSearch(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const place = raw.place ? savedPlace(raw.place) : null;
  if (raw.place && !place) return null;
  const kinds = Array.isArray(raw.kinds) ? KIND_IDS.filter((id) => raw.kinds.includes(id)) : [];
  const search = {
    words: typeof raw.words === 'string' ? raw.words.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 80) : '',
    // Every kind is the same as no choice.
    kinds: kinds.length === KIND_IDS.length ? [] : kinds,
    min: LEVELS.some((level) => level.min === raw.min) ? raw.min : 0,
    place, km: place && RADII_KM.includes(raw.km) ? raw.km : null,
  };
  return place && !search.km ? null : search;
}

/** True when a report fits. With a place, only reports that have a position can. */
export function matches(search, row) {
  if (search.kinds.length && !search.kinds.includes(row.kind)) return false;
  if (weightOf(row) < search.min) return false;
  if (search.place && !(Number.isFinite(row.lat) && Math.abs(row.lat - search.place.lat) * KM_PER_DEGREE <= search.km && haversineKm(search.place, row) <= search.km)) return false;
  return !search.words || wordsOf(search).every((word) => textOf(row).includes(word));
}

/** A name built from the search itself: "Floods, high and up, within 250 km of Dhaka". */
export function searchName(search) {
  const kinds = search.kinds.map((id) => kindOf(id).label);
  const what = kinds.length > 3 ? `${kinds.length} kinds of report` : kinds.length ? kinds.map((label, index) => (index ? label.charAt(0).toLowerCase() + label.slice(1) : label)).join(', ') : 'All reports';
  const level = search.min ? `, ${LEVELS.find((one) => one.min === search.min).label.toLowerCase()}` : '';
  const where = search.place ? `, within ${search.km} km of ${search.place.name}${search.place.country ? `, ${countryLabel(search.place.country)}` : ''}` : '';
  return `${search.words ? `“${search.words}”: ` : ''}${what}${level}${where}`;
}

/** The searches kept in this browser. Anything unreadable is dropped. */
export function readSaved(text) {
  let list;
  try { list = JSON.parse(text || '[]'); } catch { return []; }
  return (Array.isArray(list) ? list : []).slice(0, MAX_SEARCHES).map((raw) => {
    const search = readSearch(raw);
    return search && typeof raw.id === 'string' && /^[a-z0-9]{6,24}$/.test(raw.id)
      ? { ...search, id: raw.id, alert: raw.alert === true, seen: (Array.isArray(raw.seen) ? raw.seen : []).filter((id) => typeof id === 'string' && id.length <= 200).slice(0, MAX_SEEN) }
      : null;
  }).filter(Boolean);
}

/** Matching reports not yet seen. A search is saved with everything it finds marked as seen, so it starts at none. */
export const unseen = (saved, rows) => { const seen = new Set(saved.seen); return rows.filter((row) => matches(saved, row) && !seen.has(row.id)); };
export const markSeen = (saved, rows) => ({ ...saved, seen: rows.filter((row) => matches(saved, row)).map((row) => row.id).slice(0, MAX_SEEN) });
export const sameSearch = (a, b) => JSON.stringify(readSearch(a)) === JSON.stringify(readSearch(b));
