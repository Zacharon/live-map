// "What is close to me right now", from the reports already loaded. No requests.
// A short list, or an empty one, means nothing was loaded close by. It does not mean it is safe.
import { eventCoordinates, haversineKm } from './place-watch.js';
import { cleanText, eventTime } from './rules.js';
import { CLOCK_DRIFT_MS } from '../events/value-semantics.js';
import { safeSourceUrl } from '../sources/source-url.js';

export const NEARBY_RADII_KM = Object.freeze([10, 25, 50, 100, 250, 500]);
export const NEARBY_NOTE = 'Only reports loaded in this page are listed, from the sources that answered. No report nearby is not a sign that it is safe.';

/** Rows for reports with real coordinates within `km` of `origin`, sorted by distance then newest, or by time. */
export function nearbyReports(events, origin, { km = 100, sort = 'distance', now = Date.now(), limit = 50 } = {}) {
  if (!origin || !Number.isFinite(origin.lat) || !Number.isFinite(origin.lon)) return [];
  const rows = [];
  for (const event of Array.isArray(events) ? events : []) {
    const point = eventCoordinates(event);
    if (!point) continue;
    const distanceKm = haversineKm(origin, point);
    if (distanceKm > km) continue;
    const at = eventTime(event);
    rows.push({
      id: cleanText(event.id, 120),
      title: cleanText(event.title || 'Untitled report', 160),
      distanceKm,
      at,
      ageMs: at === null ? null : now - at,
      source: cleanText(event.sourceName || event.source || event.publisher || 'Unknown source', 80),
      sourceUrl: safeSourceUrl(event.sourceUrl) || safeSourceUrl(event.providerUrl),
      severity: event.severity || 'unknown',
      category: cleanText(event.categoryLabel || event.category || '', 40),
      lat: point.lat,
      lon: point.lon,
      record: event,
    });
  }
  const byTime = (a, b) => (b.at ?? -Infinity) - (a.at ?? -Infinity);
  rows.sort(sort === 'newest' ? (a, b) => byTime(a, b) || a.distanceKm - b.distanceKm : (a, b) => a.distanceKm - b.distanceKm || byTime(a, b));
  return rows.slice(0, limit);
}

// A negative age is a report that starts later, such as a storm watch for tomorrow.
export function formatAge(ageMs) {
  if (ageMs === null || ageMs === undefined) return 'time not reported';
  const minutes = Math.floor(Math.abs(ageMs) / 60000);
  if (minutes < 1 || (ageMs < 0 && ageMs > -CLOCK_DRIFT_MS)) return 'just now';
  const hours = Math.floor(minutes / 60);
  const length = minutes < 60 ? `${minutes} min` : hours < 48 ? `${hours} h` : `${Math.floor(hours / 24)} days`;
  return ageMs < 0 ? `starts in ${length}` : `${length} ago`;
}

export function formatDistance(km) {
  if (km < 1) return `${Math.round(km * 1000)} m`;
  return `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
}
