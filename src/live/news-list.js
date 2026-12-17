// A dense, time-ordered list of what the page has already loaded. It reads getState().events only.
// It scrapes nothing and fetches nothing: each row is the source's own headline, publisher and link.
import { safeSourceUrl } from '../sources/source-url.js';
import { isNewsReport, reportTime } from '../local/area-model.js';
import { inBounds } from './geo.js';

function placeOf(event) {
  const named = [event.place, event.locationName, event.region, event.country].find((value) => typeof value === 'string' && value.trim());
  return named ? named.trim().slice(0, 80) : '';
}

export function buildNewsList(events, { now = Date.now(), limit = 60, scope = 'news', bounds = null } = {}) {
  const rows = [];
  for (const event of Array.isArray(events) ? events : []) {
    if (!event || typeof event !== 'object') continue;
    if (scope === 'news' && !isNewsReport(event)) continue;
    const point = Number.isFinite(Number(event.lat)) && Number.isFinite(Number(event.lon ?? event.lng)) ? { lat: Number(event.lat), lon: Number(event.lon ?? event.lng) } : null;
    if (bounds && !(point && inBounds(point, bounds))) continue;
    const title = String(event.title || event.subtype || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!title) continue;
    const time = reportTime(event);
    const minutes = time === null ? null : Math.max(0, Math.round((now - time) / 60000));
    rows.push({
      id: String(event.id ?? `${title}-${time}`),
      title,
      source: String(event.sourceName || event.source || event.provider || 'Unnamed source').slice(0, 60),
      url: safeSourceUrl(event.sourceUrl || event.url || ''),
      time, ageMinutes: minutes,
      place: placeOf(event),
      // GDELT, Google News and similar are pointers to a publisher. They are never confirmation.
      lead: event.recordKind === 'discovery-lead' || /gdelt|google-news/i.test(String(event.provider || '')),
    });
  }
  rows.sort((a, b) => (b.time ?? -1) - (a.time ?? -1));
  return { rows: rows.slice(0, limit), total: rows.length };
}
