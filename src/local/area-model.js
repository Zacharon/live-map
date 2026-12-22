// What the Local desk shows about the area in view, as plain data. It reads only
// reports the map already loaded: nothing here invents an incident, a severity or
// a place. A report with no severity claim is "Not rated", never "Low".
import { severityBand, severityScore } from '../events/severity.js';
import { toMs } from './area-format.js';

export const TABS = Object.freeze(['alerts', 'weather', 'news', 'city']);
export const MAX_ROWS = 8;
const NWS_LEVEL = { Extreme: 'critical', Severe: 'high', Moderate: 'medium', Minor: 'low' };
const BAND_LEVEL = { critical: 'critical', high: 'high', medium: 'medium', low: 'low' };
export const LEVEL_LABEL = { critical: 'Critical', high: 'High', medium: 'Moderate', low: 'Low', none: 'Not rated' };
const LEVEL_RANK = { critical: 4, high: 3, medium: 2, low: 1, none: 0 };
const APPROXIMATE = /centroid|approximate|representative|fallback/i;

export const details = (event) => (event?.metadata?.details && typeof event.metadata.details === 'object' ? event.metadata.details : {});

export function isWeatherAlert(event) {
  if (!event || typeof event !== 'object') return false;
  const tags = Array.isArray(event.tags) ? event.tags : [];
  return event.provider === 'nws-alerts' || tags.includes('NWS');
}

// News here means what the providers themselves label as news or a discovery
// lead (GDELT articles, major-news domain). Nothing is guessed from wording.
export function isNewsReport(event) {
  if (!event || typeof event !== 'object' || isWeatherAlert(event)) return false;
  const tags = Array.isArray(event.tags) ? event.tags.map((tag) => String(tag).toLowerCase()) : [];
  return event.recordKind === 'discovery-lead' || event.domain === 'major-news' || event.provider === 'gdelt'
    || tags.includes('gdelt') || tags.includes('news');
}

export const reportKind = (event) => (isWeatherAlert(event) ? 'weather' : isNewsReport(event) ? 'news' : 'other');

// An alert with no point of its own (or, in older cached copies, one placed at
// a national fallback point) has no mapped area, so it cannot honestly be said
// to be "in view" anywhere.
const hasMappedArea = (event) => event?.geographic !== false && !/fallback/i.test(String(event?.metadata?.coordinateMethod || ''));

export const alertExpiry = (event) => toMs(details(event).Expires);
export const reportTime = (event) => toMs(event?.updatedAt) ?? toMs(event?.occurredAt) ?? toMs(event?.sourcePublishedAt) ?? toMs(event?.startedAt);

// Severity as the source stated it. NWS words keep the NWS meaning; discovery
// leads make no severity claim at all; anything unscored is "Not rated".
export function severityOf(event) {
  const nws = details(event).Severity;
  if (isWeatherAlert(event) && Object.hasOwn(NWS_LEVEL, nws)) return { level: NWS_LEVEL[nws], label: nws };
  if (event?.recordKind === 'discovery-lead' || isNewsReport(event)) return { level: 'none', label: LEVEL_LABEL.none };
  const band = severityBand(severityScore(event || {}));
  const level = Object.hasOwn(BAND_LEVEL, band) ? BAND_LEVEL[band] : 'none';
  return { level, label: LEVEL_LABEL[level] };
}

const rankOf = (event) => LEVEL_RANK[severityOf(event).level];

// Weather alerts among the scoped reports: current first by severity, then newest.
export function weatherAlerts(events, now = Date.now()) {
  const current = [];
  let expired = 0;
  let unmapped = 0;
  for (const event of Array.isArray(events) ? events : []) {
    if (!isWeatherAlert(event)) continue;
    if (!hasMappedArea(event)) { unmapped += 1; continue; }
    const expires = alertExpiry(event);
    if (event.status === 'resolved' || (expires !== null && expires < now)) { expired += 1; continue; }
    current.push(event);
  }
  current.sort((a, b) => rankOf(b) - rankOf(a) || (Number(b.severityScore) || 0) - (Number(a.severityScore) || 0) || (reportTime(b) ?? 0) - (reportTime(a) ?? 0));
  return { current, expired, unmapped };
}

// The loaded reports in view that are not weather alerts, newest first within severity.
function otherCurrent(events, kind) {
  return (Array.isArray(events) ? events : [])
    .filter((event) => event && typeof event === 'object' && reportKind(event) === kind)
    .sort((a, b) => rankOf(b) - rankOf(a) || (reportTime(b) ?? 0) - (reportTime(a) ?? 0));
}

export const newsReports = (events) => otherCurrent(events, 'news');

// Every current report in view: weather alerts that are still in force plus all
// other mapped reports, most severe first, then newest.
export function inViewReports(events, now = Date.now()) {
  const weather = weatherAlerts(events, now);
  const rest = (Array.isArray(events) ? events : []).filter((event) => event && typeof event === 'object' && !isWeatherAlert(event));
  const all = [...weather.current, ...rest].sort((a, b) => rankOf(b) - rankOf(a) || (reportTime(b) ?? 0) - (reportTime(a) ?? 0));
  return { all, weather, news: newsReports(events) };
}

// The rest of the loaded reports in view, counted by subject.
export function otherReports(events) {
  const groups = new Map();
  for (const event of Array.isArray(events) ? events : []) {
    if (!event || isWeatherAlert(event)) continue;
    const label = String(event.domainLabel || event.domain || 'Other');
    groups.set(label, (groups.get(label) || 0) + 1);
  }
  return [...groups].map(([label, n]) => ({ label, count: n })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

// One report as a row: only fields the report itself carries.
export function reportRow(event) {
  const info = details(event);
  const kind = reportKind(event);
  const severity = severityOf(event);
  const facts = kind === 'weather' ? [info.Severity, info.Urgency, info.Certainty].filter((value) => value && value !== 'Unknown') : [];
  const area = [event.place, event.locationName, event.region].find((value) => typeof value === 'string' && value.trim()) || '';
  const title = kind === 'weather' ? event.subtype || event.title : event.title || event.subtype;
  return {
    id: typeof event.id === 'string' || typeof event.id === 'number' ? String(event.id) : '',
    kind,
    title: String(title || (kind === 'weather' ? 'Weather alert' : 'Untitled report')),
    level: severity.level,
    levelLabel: severity.label,
    facts,
    area: String(area),
    approximate: APPROXIMATE.test(String(event.metadata?.coordinateMethod || '')),
    time: reportTime(event),
    expires: kind === 'weather' ? alertExpiry(event) : null,
    domainLabel: String(event.domainLabel || event.domain || ''),
    status: typeof event.status === 'string' ? event.status : '',
    sourceName: String(event.sourceName || event.source || event.provider || ''),
    sourceUrl: event.sourceUrl,
  };
}

// How fresh the loaded reports in view are, by source, from their own timestamps.
export function freshness(events) {
  const bySource = new Map();
  let newest = null;
  for (const event of Array.isArray(events) ? events : []) {
    if (!event || typeof event !== 'object') continue;
    const time = reportTime(event);
    const name = String(event.sourceName || event.source || event.provider || 'Unnamed source');
    const entry = bySource.get(name) || { name, count: 0, newest: null };
    entry.count += 1;
    if (time !== null && (entry.newest === null || time > entry.newest)) entry.newest = time;
    bySource.set(name, entry);
    if (time !== null && (newest === null || time > newest)) newest = time;
  }
  return { newest, sources: [...bySource.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)) };
}
