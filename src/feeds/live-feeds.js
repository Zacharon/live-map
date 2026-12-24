// News by town and past months, in the shape the pages already use for reports. Pure: no DOM, no network.
//
// CAIRN builds both files (docs/NEWS_AND_HISTORY.md). The server and the page pass them through the
// readers here, which copy known fields only, so nothing else in a file can reach a reader.
import { gdacsSeverityScore } from '../data/providers/gdacs.js';
import { usgsSeverityScore } from '../data/providers/usgs.js';
import { severityBand } from '../events/severity.js';
import { safeSourceUrl } from '../sources/source-url.js';

export const NEWS_SCHEMA = 'live-map-news/1';
export const HISTORY_SCHEMA = 'live-map-history/1';
export const NEWS_MAX_BYTES = 3_000_000;
export const HISTORY_MAX_BYTES = 4_000_000;
/** The first week the published archive can show in full. */
export const FIRST_WEEK = '2026-01-08';
/** Fresh runs are two hours apart. After this long without one, news counts as an old copy. */
const NEWS_STALE_MS = 8 * 3600000;
const HOUR = 3600000;
const WEEK_MS = 7 * 24 * HOUR;

const UNSAFE = /[\p{Cc}\p{Cf}]/u;
const text = (value, max = 220) => (typeof value === 'string' && value.trim() && value.length <= max && !UNSAFE.test(value) ? value : null);
const time = (value) => (typeof value === 'string' && value.length <= 30 && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null);
const placed = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
const keep = (list, read, max) => (Array.isArray(list) ? list.slice(0, max).map(read).filter(Boolean) : []);

function readStory(raw) {
  const level = ['town', 'region', 'country'].includes(raw?.level) ? raw.level : null;
  const [first, last] = [time(raw?.first), time(raw?.last)];
  const reports = keep(raw?.reports, (one) => {
    const report = { title: text(one?.title), url: safeSourceUrl(one?.url), outlet: text(one?.outlet, 120), at: time(one?.at) };
    return Object.values(report).every(Boolean) ? report : null;
  }, 5);
  const outlets = keep(raw?.outlets, (one) => text(one, 120), 60);
  if (!level || !first || !last || !reports.length || !outlets.length || !text(raw.place, 120)) return null;
  if (!/^news:[0-9a-f]{8,20}$/.test(raw.id) || !['attack', 'protest'].includes(raw.kind)) return null;
  const country = /^[A-Z]{2}$/.test(raw.country) ? raw.country : null;
  if (level === 'country' ? !country : !placed(raw.lat, raw.lon)) return null;
  return { id: raw.id, kind: raw.kind, place: raw.place, level, country, lat: level === 'country' ? null : raw.lat, lon: level === 'country' ? null : raw.lon, first, last, outlets, reports };
}

/** A clean copy of news.json, or null when it is not one. */
export function readNews(raw) {
  const [builtAt, through, startedAt] = [time(raw?.builtAt), time(raw?.through), time(raw?.startedAt)];
  if (raw?.schema !== NEWS_SCHEMA || !builtAt || !through || !startedAt) return null;
  return { schema: NEWS_SCHEMA, builtAt, through, startedAt, stories: keep(raw.stories, readStory, 4000) };
}

function readQuake(raw) {
  if (!Array.isArray(raw)) return null;
  const [id, at, lat, lon, depth, magnitude, place, status] = raw;
  if (!text(id, 60) || !Number.isFinite(at) || !placed(lat, lon) || !Number.isFinite(magnitude)) return null;
  return [id, at, lat, lon, Number.isFinite(depth) ? depth : null, magnitude, text(place) || '', status === 'reviewed' ? 'reviewed' : 'automatic'];
}

function readDisaster(raw) {
  const [from, to, url] = [time(raw?.from), time(raw?.to), safeSourceUrl(raw?.url)];
  if (!/^[A-Z]{2}:\d{1,12}$/.test(raw?.id) || !text(raw.title) || !from || !placed(raw.lat, raw.lon)) return null;
  return { id: raw.id, title: raw.title, country: text(raw.country, 400) || '', lat: raw.lat, lon: raw.lon, from, to: to || from, level: text(raw.level, 20) || '', url: url?.startsWith('https://www.gdacs.org/') ? url : 'https://www.gdacs.org/' };
}

/** A clean copy of one month, or null when it is not that month. */
export function readHistory(raw, month) {
  const builtAt = time(raw?.builtAt);
  if (raw?.schema !== HISTORY_SCHEMA || raw.month !== month || !builtAt) return null;
  return { schema: HISTORY_SCHEMA, month, builtAt, newsFrom: time(raw.newsFrom), quakes: keep(raw.quakes, readQuake, 5000), disasters: keep(raw.disasters, readDisaster, 2000), news: keep(raw.news, readStory, 20000) };
}

// ---- As reports ----

/** A story as a report. Its severity stays open: how many outlets carry it is attention, not damage. */
export function storyEvent(story) {
  // The newest headline that names the place says more than "World news in brief".
  const newest = story.reports.find((one) => one.title.toLowerCase().includes(story.place.toLowerCase())) || story.reports[0];
  return {
    id: story.id, provider: 'news', type: 'news', category: story.kind, title: newest.title,
    latitude: story.lat, longitude: story.lon, country: story.country, level: story.level,
    locationName: story.place, startedAt: story.first, updatedAt: story.last, severity: null, status: null,
    sourceName: newest.outlet, sourceUrl: newest.url, outlets: story.outlets.length, reports: story.reports,
  };
}

function quakeEvent([id, at, latitude, longitude, depthKm, magnitude, place, review]) {
  const iso = new Date(at * 1000).toISOString();
  return {
    id: `usgs:${id}`, provider: 'usgs', type: 'earthquake', category: 'earthquake', title: `M ${magnitude.toFixed(1)} - ${place}`, latitude, longitude, locationName: place,
    startedAt: iso, updatedAt: iso, severity: severityBand(usgsSeverityScore(magnitude)), status: null, review, magnitude, depthKm, feltReports: null,
    sourceName: 'US Geological Survey', sourceUrl: `https://earthquake.usgs.gov/earthquakes/eventpage/${encodeURIComponent(id)}`,
  };
}

const DISASTERS = { FL: 'flood', TC: 'storm', VO: 'volcano', WF: 'wildfire', DR: 'drought', TS: 'tsunami' };
function disasterEvent(one) {
  return {
    id: `gdacs:${one.id}`, provider: 'gdacs', type: DISASTERS[one.id.slice(0, 2)] || 'other', category: DISASTERS[one.id.slice(0, 2)] || 'other', title: one.title,
    latitude: one.lat, longitude: one.lon, locationName: one.country, startedAt: one.from, updatedAt: one.to, severity: severityBand(gdacsSeverityScore({ alertlevel: one.level })), status: null,
    sourceName: 'GDACS', sourceUrl: one.url,
  };
}

/** What the page knows about news, in the form every other source reports itself. `answer` is /api/news, or null when it failed. */
export function newsStatus(answer, now = Date.now()) {
  if (answer?.reason === 'not-published') return { ok: false, status: 'configuration-required', stale: false, count: 0 };
  const news = answer?.available ? answer.news : null;
  if (!news) return { ok: false, status: 'unavailable', stale: false, count: 0 };
  return { ok: true, status: 'healthy', stale: now - Date.parse(news.through) > NEWS_STALE_MS, count: news.stories.length, from: news.startedAt };
}

/** The live feed with the week's news added. */
export function withNews(brief, answer, now = Date.now()) {
  const stories = answer?.available ? answer.news.stories : [];
  return { ...brief, sourceStatus: { ...brief.sourceStatus, news: newsStatus(answer, now) }, events: [...brief.events, ...stories.map(storyEvent)] };
}

// ---- Past weeks ----

/** "2026-11-12" as the last moment of that day here, or null when it is not a past day the archive can show. */
export function weekEnd(day, now = Date.now()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '') || day < FIRST_WEEK) return null;
  const end = new Date(`${day}T23:59:59`).getTime();
  return Number.isFinite(end) && end < now ? end : null;
}

/** The months a week touches, by the archive's clock. */
export function monthsOf(end) {
  return [...new Set([end - WEEK_MS, end].map((ms) => new Date(ms).toISOString().slice(0, 7)))];
}

/** A past week as a feed. `months` holds one clean month or null for each month the week touches. */
export function pastBrief(months, end) {
  const start = end - WEEK_MS;
  const whole = months.length > 0 && months.every(Boolean);
  const within = (event) => { const at = Date.parse(event.startedAt); return at >= start && at <= end; };
  const got = months.filter(Boolean);
  const [quakes, disasters, news] = [got.flatMap((month) => month.quakes.map(quakeEvent)), got.flatMap((month) => month.disasters.map(disasterEvent)), got.flatMap((month) => month.news.map(storyEvent))].map((events) => events.filter(within));
  const froms = got.map((month) => month.newsFrom).filter(Boolean).sort();
  const newsFrom = froms[0] || null;
  const status = (events) => ({ ok: whole, status: whole ? 'healthy' : 'unavailable', stale: false, count: events.length });
  return {
    fields: 'brief', past: { from: start, to: end, newsFrom: newsFrom && Date.parse(newsFrom), whole }, generatedAt: Math.min(...got.map((month) => Date.parse(month.builtAt))), unplaced: {},
    sourceStatus: { usgs: status(quakes), gdacs: status(disasters), news: newsFrom && Date.parse(newsFrom) <= end ? { ...status(news), from: newsFrom } : { ok: false, status: 'configuration-required', stale: false, count: 0 } },
    events: [...quakes, ...disasters, ...news],
  };
}
