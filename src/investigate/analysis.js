// Counts and filters for a selection: facets (type, source, severity, country), a time histogram and
// the shared time brush. Every view reads the same filtered list, so the brush filters them all.
// Counts are counts of loaded items, never scores.

export const FACETS = Object.freeze([
  { key: 'kind', label: 'Kind' },
  { key: 'type', label: 'Type' },
  { key: 'source', label: 'Source' },
  { key: 'severity', label: 'Severity' },
  { key: 'country', label: 'Country' },
]);
export const NOT_GIVEN = 'Not given';
export const NOT_RATED = 'Not rated by the source';

export function facetValue(item, key) {
  if (key === 'severity') {
    if (item.severity == null) return NOT_RATED;
    return item.severity === 'unknown' ? NOT_GIVEN : item.severity;
  }
  if (key === 'source') return item.kind === 'conflict' ? 'UCDP Candidate' : item.source || NOT_GIVEN;
  const value = item[key];
  return typeof value === 'string' && value ? value : NOT_GIVEN;
}

/** [{ value, count }] sorted by count, then name. `limit` folds the rest into one "Other" row. */
export function facetCounts(items, key, limit = 12) {
  const counts = new Map();
  for (const item of items) {
    const value = facetValue(item, key);
    counts.set(value, (counts.get(value) || 0) + 1);
  }
  const rows = [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
  if (rows.length <= limit) return rows;
  const rest = rows.slice(limit - 1).reduce((sum, row) => sum + row.count, 0);
  return [...rows.slice(0, limit - 1), { value: `${rows.length - limit + 1} others`, count: rest, other: true }];
}

/** An item overlaps [from, to] when its own time span does. Items without a time never match a brush. */
export function inRange(item, range) {
  if (!range) return true;
  if (item.time == null) return false;
  const end = item.timeEnd ?? item.time;
  return item.time <= range.to && end >= range.from;
}

/** facets: { key: Set(values) } — an item must match one value in every facet given. */
export function applyFilters(items, { range = null, facets = {} } = {}) {
  const active = Object.entries(facets).filter(([, values]) => values && values.size);
  return items.filter((item) => inRange(item, range) && active.every(([key, values]) => values.has(facetValue(item, key))));
}

export function timeExtent(items) {
  let from = Infinity;
  let to = -Infinity;
  for (const item of items) {
    if (item.time == null) continue;
    from = Math.min(from, item.time);
    to = Math.max(to, item.timeEnd ?? item.time);
  }
  return Number.isFinite(from) ? { from, to: Math.max(to, from + 1) } : null;
}

const HOUR = 3600e3;
const DAY = 24 * HOUR;
const STEPS = [HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, DAY, 2 * DAY, 7 * DAY, 14 * DAY, 30 * DAY, 91 * DAY, 365 * DAY];

/** Even bins over the extent, at a readable step (hours to years). Counts by kind for stacked bars. */
export function timeBins(items, extent = timeExtent(items), target = 40) {
  if (!extent) return { step: 0, bins: [], undated: items.length };
  const span = extent.to - extent.from;
  // Past a century of span the largest readable step would still give thousands of bins: cap at about `target`.
  const step = STEPS.find((s) => span / s <= target) || Math.max(STEPS[STEPS.length - 1], Math.ceil(span / target));
  const start = Math.floor(extent.from / step) * step;
  const count = Math.max(1, Math.ceil((extent.to - start) / step));
  const bins = Array.from({ length: count }, (_, index) => ({ from: start + index * step, to: start + (index + 1) * step, total: 0, byKind: {} }));
  let undated = 0;
  for (const item of items) {
    if (item.time == null) { undated += 1; continue; }
    const index = Math.min(count - 1, Math.max(0, Math.floor((item.time - start) / step)));
    bins[index].total += 1;
    bins[index].byKind[item.kind] = (bins[index].byKind[item.kind] || 0) + 1;
  }
  return { step, bins, undated };
}

/** Sums UCDP fatality estimates as published. Unknown values are counted apart, never as zero. */
export function deathTotals(items) {
  const out = { events: 0, low: 0, best: 0, high: 0, missing: 0 };
  for (const item of items) {
    if (item.kind !== 'conflict') continue;
    out.events += 1;
    const d = item.deaths || {};
    if (d.best == null) { out.missing += 1; continue; }
    out.best += d.best;
    out.low += d.low ?? d.best;
    out.high += d.high ?? d.best;
  }
  return out;
}

export function sortItems(items, key = 'time', direction = 'desc') {
  const sign = direction === 'asc' ? 1 : -1;
  const value = (item) => (key === 'time' ? item.time ?? -Infinity : key === 'deaths' ? item.deaths?.best ?? -1 : String(facetValue(item, key) || item[key] || '').toLowerCase());
  return [...items].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    return (x < y ? -1 : x > y ? 1 : 0) * sign || a.uid.localeCompare(b.uid);
  });
}

/** UCDP publishes days, not times, so a conflict event never shows a clock time. */
export const formatItemTime = (item, ms = item.time) => formatTime(ms, { withTime: item.kind !== 'conflict' });

const MAX_DATE_MS = 8.64e15;

export function formatTime(ms, { withTime = true } = {}) {
  if (!Number.isFinite(ms) || Math.abs(ms) > MAX_DATE_MS) return 'Time not given';
  const iso = new Date(ms).toISOString();
  return withTime ? `${iso.slice(0, 16).replace('T', ' ')} UTC` : iso.slice(0, 10);
}
