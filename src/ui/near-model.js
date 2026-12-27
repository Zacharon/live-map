// What the first screen says about one place. Pure functions: no DOM, no network.
//
// The screen answers three questions: what happened near here, how sure is that,
// and what could not be checked. Every sentence below is built from the feed and
// from each source's own status, never from an assumption that a source worked.
import { eventTime } from '../alerts/rules.js';
import { formatAge, formatDistance, nearbyReports } from '../alerts/nearby.js';
import { haversineKm } from '../alerts/place-watch.js';
import { isActualAlert } from '../data/providers/nws.js';
import { kindId, kindOf } from '../map/report-symbols.js';

export const RADII_KM = Object.freeze([50, 100, 250, 500]);
export const DEFAULT_KM = 250;
const FURTHER_ROWS = 6;
export const WINDOW_DAYS = 7;
const HOUR = 3600000;
const WINDOW_MS = WINDOW_DAYS * 24 * HOUR;

const US_AREAS = new Set(['United States of America', 'Puerto Rico', 'Guam', 'United States Virgin Islands', 'American Samoa', 'Northern Mariana Islands']);
const COUNTRY_ALIASES = { us: 'united states of america', usa: 'united states of america', 'united states': 'united states of america', uk: 'united kingdom', uae: 'united arab emirates' };

export const inUnitedStates = (place) => US_AREAS.has(place?.country);
export const countryLabel = (country) => (country === 'United States of America' ? 'United States' : country || '');

/** Lower case, no accents, no punctuation, so "sao paulo" finds "São Paulo". */
export function foldText(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/ø/g, 'o').replace(/ł/g, 'l').replace(/ı/g, 'i').replace(/đ/g, 'd').replace(/ß/g, 'ss').replace(/æ/g, 'ae')
    .replace(/['’`.]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** Rows of places.json ([lon, lat, name, country], biggest first) as places. */
export function readPlaces(rows) {
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => Array.isArray(row) && Number.isFinite(row[0]) && Number.isFinite(row[1]) && typeof row[2] === 'string')
    .map(([lon, lat, name, country], rank) => ({ lat, lon, name, country: typeof country === 'string' ? country : '', rank, key: foldText(name) }));
}

/**
 * Towns matching what was typed, start of the name first, then bigger first.
 * "Portland, Maine" searches for Portland: the list holds countries, not states,
 * so two towns with one name and country each get `near`, the closest bigger town.
 */
export function findPlaces(places, query, limit = 6) {
  const [first, ...rest] = String(query ?? '').split(',');
  const name = foldText(first);
  if (name.length < 2) return [];
  const area = foldText(rest.join(' '));
  const country = COUNTRY_ALIASES[area] || area;
  const scored = [];
  for (const place of places) {
    const score = place.key === name ? 0 : place.key.startsWith(name) ? 1 : ` ${place.key}`.includes(` ${name}`) ? 2 : -1;
    if (score < 0) continue;
    scored.push({ place, score, other: country && !foldText(place.country).startsWith(country) ? 1 : 0 });
  }
  scored.sort((a, b) => a.other - b.other || a.score - b.score || a.place.rank - b.place.rank);
  const found = scored.slice(0, limit).map((entry) => entry.place);
  return found.map((place) => {
    const twin = found.some((other) => other !== place && other.key === place.key && other.country === place.country);
    return twin ? { ...place, near: nearestPlace(places.slice(0, place.rank), place)?.name || '' } : place;
  });
}

/** Closest listed town to a point, with its distance. */
export function nearestPlace(places, point) {
  let best = null;
  for (const place of places) {
    const distanceKm = haversineKm(point, place);
    if (!best || distanceKm < best.distanceKm) best = { ...place, distanceKm };
  }
  return best;
}

/** True when "Paris, Texas" only found a Paris somewhere else, so nobody is sent there unasked. */
export function areaMissed(place, query) {
  const area = foldText(String(query ?? '').split(',').slice(1).join(' '));
  return Boolean(area) && !foldText(place.country).startsWith(COUNTRY_ALIASES[area] || area);
}

/** The part of a place worth keeping in this browser. Null when stored text is not a place. */
export function savedPlace(raw) {
  let value = raw;
  if (typeof raw === 'string') { try { value = JSON.parse(raw); } catch { return null; } }
  if (!value || typeof value.name !== 'string' || !value.name || typeof value.country !== 'string') return null;
  if (!Number.isFinite(value.lat) || !Number.isFinite(value.lon) || Math.abs(value.lat) > 90 || Math.abs(value.lon) > 180) return null;
  return { name: value.name.slice(0, 80), country: value.country.slice(0, 80), lat: value.lat, lon: value.lon };
}

const number = (value) => Number(value).toLocaleString('en-US');

/** Kilometres and miles, with thousands commas, that never splits across two lines. */
export function distanceText(km) {
  const miles = km / 1.609344;
  const metric = km >= 1000 ? `${number(Math.round(km))} km` : formatDistance(km);
  return `${metric} (${miles < 10 ? miles.toFixed(1) : number(Math.round(miles))} mi)`.replace(/ /g, '\u00a0');
}

/** A title a person can read without knowing the feed. */
export function plainTitle(event) {
  if (event.type === 'earthquake' && Number.isFinite(event.magnitude)) return `Magnitude ${event.magnitude.toFixed(1)} earthquake`;
  const burn = /^prescribed (?:fire|burn)\s*/i;
  const title = String(event.title || 'Untitled report');
  // The weather service writes "Blizzard Warning issued December 21 at 1:48PM AKST until ... by NWS Fairbanks AK".
  if (event.provider === 'nws-alerts') return title.replace(/\s+issued\s.*$/i, '');
  return burn.test(title) ? `Planned burn: ${title.replace(burn, '')}` : title;
}

/** Who says so, and how far to trust it. `sure` is checked, early or listed. */
export function howSure(event) {
  if (event.provider === 'usgs') {
    return event.review === 'reviewed'
      ? { sure: 'checked', text: 'Checked by a seismologist' }
      : { sure: 'early', text: 'Automatic reading, may be corrected' };
  }
  if (event.provider === 'eonet') return { sure: 'listed', text: 'Listed by NASA, position approximate' };
  if (event.provider === 'gdacs') return { sure: 'early', text: 'Automatic estimate, not checked by a person' };
  if (event.provider === 'nasa-firms') return { sure: 'early', text: 'Heat seen by satellite, may not be a fire' };
  if (event.provider === 'news') return { sure: 'news', text: `${event.outlets === 1 ? 'A headline' : 'Headlines'} from ${outletWords(event.outlets)}, found by a program and not checked by us` };
  return { sure: 'listed', text: 'As published by the source, not checked by us' };
}

const SOURCE_NAMES = { usgs: 'US Geological Survey', 'nws-alerts': 'National Weather Service', eonet: 'NASA EONET', gdacs: 'GDACS', 'nasa-firms': 'NASA FIRMS' };

/** Higher is worse. A report without a rating stays unrated and sorts last. */
const RANK = Object.freeze({ low: 1, medium: 2, high: 3, critical: 4 });
export const severityRank = (severity) => RANK[severity] || 0;

// CAIRN stops counting at 60.
const outletWords = (n) => (n >= 60 ? '60 or more outlets' : count(n, 'outlet'));
/** "example.com" for one outlet, "4 outlets" for more. */
export const outletCount = (row) => (row.news.outlets === 1 ? row.source : outletWords(row.news.outlets));

// News carries no rating, and would sink under every small earthquake and under the dozens of US weather
// warnings in force on any day. What several outlets report goes after the serious reports and before
// those. This is an order for the list, never shown as a rating.
const WIDELY_REPORTED = 3;
const topRank = (row) => {
  if (row.news) return row.news.outlets >= WIDELY_REPORTED ? 2.9 : 1.5;
  return row.kind === 'warning' && row.severity === 'high' ? 2.8 : severityRank(row.severity);
};

/** Where it was, unless the title already says so. */
function whereText(event) {
  const where = String(event.locationName || '');
  return where === event.title || where === 'Global' ? '' : where;
}

/** A few words to put beside a mark on the globe. */
function shortName(event) {
  if (event.provider === 'news') return `${kindOf(event.category).one}, ${event.locationName}`;
  if (event.type !== 'earthquake' || !Number.isFinite(event.magnitude)) return plainTitle(event);
  const where = whereText(event).replace(/^\d+ km [NSEW]+ of /, '');
  return `M\u00a0${event.magnitude.toFixed(1)} ${where}`.trim();
}

function toRow(row, now) {
  const { record } = row;
  return {
    id: row.id,
    kind: kindId(record),
    severity: RANK[record.severity] === undefined ? 'unknown' : record.severity,
    title: plainTitle(record),
    short: shortName(record),
    where: whereText(record),
    distanceKm: row.distanceKm,
    at: row.at,
    ongoing: record.provider === 'eonet' && record.status !== 'resolved',
    recent: row.at !== null && now - row.at <= 24 * HOUR,
    magnitude: record.type === 'earthquake' && Number.isFinite(record.magnitude) ? record.magnitude : null,
    felt: record.feltReports > 0 ? `Felt by ${number(record.feltReports)} ${record.feltReports === 1 ? 'person' : 'people'} who reported it` : '',
    ...howSure(record),
    source: SOURCE_NAMES[record.provider] || row.source,
    sourceUrl: row.sourceUrl,
    lat: row.lat,
    lon: row.lon,
    ...(record.provider === 'news' ? { news: { outlets: record.outlets, reports: record.reports, level: record.level, last: Date.parse(record.updatedAt) } } : {}),
    // Known without a position only for a story that names a country and no town.
    ...(record.country ? { country: record.country } : {}),
  };
}

const isWarning = (event) => event.provider === 'nws-alerts';
const placed = (event) => Number.isFinite(event.latitude) && Number.isFinite(event.longitude);
const dayText = (ms) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
/** "this week", or "in the week to 12 November 2026" for a past one. */
export const weekWords = (brief) => (brief?.past ? `in the week to ${dayText(brief.past.to)}` : 'this week');
const inWindow = (event, now) => {
  const at = eventTime(event);
  return at !== null && at <= now && now - at <= WINDOW_MS;
};

/**
 * Reports near a place, newest first, plus the closest one anywhere.
 * US weather warnings are left out of the list: they cover areas, and the
 * distance to the middle of an area says nothing about this place. They are
 * asked for by position instead (pointAlerts), and counted in `warningsAround`.
 */
export function nearSummary(brief, place, { km = DEFAULT_KM, now = Date.now(), alertIds = [] } = {}) {
  const all = Array.isArray(brief?.events) ? brief.events : [];
  const reports = all.filter((event) => !isWarning(event) && inWindow(event, now));
  const rows = nearbyReports(reports, place, { km, sort: 'newest', now, limit: Infinity }).map((row) => toRow(row, now));
  const further = nearbyReports(reports, place, { km: Infinity, now, limit: Infinity }).filter((row) => row.distanceKm > km).slice(0, FURTHER_ROWS).map((row) => toRow(row, now));
  const closest = rows.length ? null : further[0] || null;
  const known = new Set(alertIds.map((id) => `nws-alerts:${id}`));
  const warningsAround = nearbyReports(all.filter((event) => isWarning(event) && !known.has(event.id)), place, { km, now, limit: Infinity }).length;
  // Stories that name this country and no town. They have no distance, so they are counted, not listed.
  const countryNews = reports.filter((event) => event.level === 'country' && foldText(event.locationName) === foldText(countryLabel(place.country))).length;
  return { rows, closest, further, warningsAround, countryNews };
}

/** Weather warnings in force at one spot, from api.weather.gov/alerts/active?point=. */
export function pointAlerts(payload, place, now = Date.now()) {
  const seen = new Set();
  const out = [];
  for (const feature of Array.isArray(payload?.features) ? payload.features : []) {
    if (!isActualAlert(feature)) continue;
    const { id, event, onset, effective, ends, expires, senderName } = feature.properties || {};
    const until = Date.parse(ends || expires || '');
    if (!id || !event || seen.has(id) || (Number.isFinite(until) && until <= now)) continue;
    seen.add(id);
    const from = Date.parse(onset || effective || '');
    out.push({
      id,
      title: String(event),
      from: Number.isFinite(from) ? from : null,
      until: Number.isFinite(until) ? until : null,
      office: String(senderName || 'US National Weather Service').replace(/^NWS /, 'National Weather Service, '),
      sourceUrl: `https://forecast.weather.gov/MapClick.php?lat=${place.lat.toFixed(2)}&lon=${place.lon.toFixed(2)}`,
    });
  }
  return out.sort((a, b) => (a.from ?? 0) - (b.from ?? 0));
}

const count = (n, one, many = `${one}s`) => `${number(n)} ${n === 1 ? one : many}`;
const list = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const answered = (status) => Boolean(status) && status.ok !== false && !status.stale;

// The feed keeps what started inside the week, so a flood from last month is absent even while it lasts.
const longEvents = (brief) => `Floods, droughts and other long events are listed only if they began ${brief?.past ? 'in that week' : 'this week'}.`;

// The sources the list depends on. Losing one of these changes the answer itself.
const CORE = [['usgs', 'earthquakes'], ['eonet', 'storms, wildfires and volcanoes']];
// News counts once it has been published: before that it is not covered, rather than not checked.
const newsPublished = (status) => Boolean(status?.news) && status.news.status !== 'configuration-required';
const core = (brief) => [...CORE.filter(([id]) => !(brief?.past && id === 'eonet')), ...(newsPublished(brief?.sourceStatus) ? [['news', 'the news']] : [])];
const NEWS_LIMITS = 'News is found by a program that reads headlines in English for attacks, explosions and protests. It misses many and gets some wrong.';

export function uncheckedCore(brief) {
  return core(brief).filter(([id]) => !answered(brief?.sourceStatus?.[id])).map(([, what]) => what);
}

const what = (rows) => count(rows.length, rows.every((row) => row.magnitude !== null) ? 'earthquake' : 'report');

/**
 * The one-line answer. Never says "nothing" about something that was not checked,
 * and never while a weather warning (`alerts`, from pointAlerts) covers the place.
 */
export function headline(summary, brief, place, { km = DEFAULT_KM, now = Date.now(), alerts = [] } = {}) {
  const { rows, closest } = summary;
  const near = `near ${place.name} ${weekWords(brief)}`;
  const ago = (at) => (brief?.past ? `on ${dayText(at)}` : formatAge(now - at));
  const unchecked = uncheckedCore(brief);
  const warned = alerts.length === 1 ? alerts[0].title : count(alerts.length, 'weather warning');
  if (rows.length) {
    const title = `${alerts.length ? `${warned}, and ` : ''}${what(rows)} ${near}`;
    const top = rows.filter((row) => row.magnitude !== null).sort((a, b) => b.magnitude - a.magnitude)[0];
    if (rows.length < 2 || !top) return { title, detail: '' };
    return { title, detail: `The strongest was magnitude ${top.magnitude.toFixed(1)}, ${distanceText(top.distanceKm)} away, ${ago(top.at)}.` };
  }
  const looked = `within ${distanceText(km)}`;
  const nearest = closest ? ` The closest report is ${closest.news ? `news from ${closest.where}` : `a ${closest.title.charAt(0).toLowerCase()}${closest.title.slice(1)}`}, ${distanceText(closest.distanceKm)} away, ${ago(closest.at)}.` : '';
  if (unchecked.length) return { title: `${alerts.length ? `${warned}. ` : ''}We could not check ${list(unchecked)} near ${place.name}`, detail: `Nothing from the other sources ${looked}.` };
  return {
    title: alerts.length ? `${warned} for ${place.name}, nothing else reported ${weekWords(brief)}` : `Nothing reported ${near}`,
    detail: `We looked ${looked}.${nearest} No report does not mean nothing happened.`,
  };
}

/** What the answer for a place leaves out, in one short paragraph. `alerts` is ok, failed, outside or pending. */
export function missingText(brief, place, alerts) {
  if (brief?.past) return pastMissing(brief);
  const status = brief?.sourceStatus || {};
  const parts = [];
  const lost = uncheckedCore(brief);
  if (alerts === 'failed') lost.push('weather warnings');
  if (lost.length) parts.push(`We could not check ${list(lost)} just now.`);
  // The survey records small earthquakes inside the US only. Elsewhere its list is patchy below about 4.5.
  const uncovered = ['crime', 'traffic', 'power cuts', ...(newsPublished(status) ? [] : ['local news']), inUnitedStates(place) ? 'earthquakes below magnitude 2.5' : 'most earthquakes below magnitude 4.5'];
  if (!answered(status['nasa-firms'])) uncovered.unshift('small fires');
  if (alerts === 'outside') uncovered.unshift('weather warnings');
  parts.push(`Not covered here: ${list(uncovered)}.`);
  if (status.gdacs && status.gdacs.status !== 'configuration-required' && !answered(status.gdacs)) parts.push('The UN and EU disaster feed did not answer.');
  else if (answered(status.gdacs)) parts.push(longEvents(brief));
  if (answered(status.news)) parts.push(NEWS_LIMITS);
  return parts.join(' ');
}

/** A past week comes from archives, which hold less than the live sources do. */
function pastMissing(brief) {
  const { from, to, newsFrom, whole } = brief.past;
  return [
    ...(whole ? [] : ['Part of this week is missing: one month of our archive did not load.']),
    'Past weeks hold earthquakes of magnitude 4.5 and up, floods, tropical cyclones, volcanoes, droughts and serious wildfires.',
    newsFrom === null || newsFrom > to ? 'We kept no news then.' : newsFrom > from ? `We kept news only from ${dayText(newsFrom)}.` : NEWS_LIMITS,
    longEvents(brief), 'Smaller earthquakes, weather warnings and small fires are not kept.',
  ].join(' ');
}

/** The same paragraph for the whole world, before a place is chosen. */
export function worldMissing(brief) {
  if (brief?.past) return pastMissing(brief);
  const status = brief?.sourceStatus || {};
  const wanted = [...core(brief), ['nws-alerts', 'US weather warnings'], ['gdacs', 'floods and other large disasters']];
  const old = wanted.filter(([id]) => status[id]?.stale).map(([, name]) => name);
  const lost = wanted.filter(([id]) => !answered(status[id]) && !status[id]?.stale).map(([, name]) => name);
  const parts = lost.length ? [`We could not check ${list(lost)} just now.`] : [];
  if (old.length) parts.push(`We show the last saved list of ${list(old)}, so newer ones may be missing.`);
  const unplaced = Number(brief?.unplaced?.['nws-alerts']) || 0;
  if (unplaced) parts.push(`${count(unplaced, 'US weather warning')} ${unplaced === 1 ? 'names an area but has' : 'name an area but have'} no position to draw.`);
  if (answered(status.gdacs)) parts.push(longEvents(brief));
  const news = newsPublished(status);
  if (news) parts.push(NEWS_LIMITS);
  parts.push(`Not covered here: ${news ? '' : 'war, '}crime, traffic, power cuts, ${news ? '' : 'local news, '}weather warnings outside the US and most earthquakes below magnitude 4.5.`);
  return parts.join(' ');
}

// Which source has to answer before "0" means none were reported.
const KIND_SOURCE = { earthquake: 'usgs', flood: 'gdacs', warning: 'nws-alerts', attack: 'news', protest: 'news' };
export const kindAnswered = (brief, kind) => answered(brief?.sourceStatus?.[KIND_SOURCE[kind] || (brief?.past ? 'gdacs' : 'eonet')]);

/**
 * When the reports were last read from their sources. The server uses a source's answer again until its
 * next refresh, so the oldest answer counts here, not the moment the feed was put together. An archived
 * week was read once, when it was built.
 */
export function checkedAt(brief, now = Date.now()) {
  const read = (brief?.past ? [] : ['usgs', 'eonet', 'gdacs', 'nasa-firms', 'reliefweb', 'nws-alerts']).map((id) => brief?.sourceStatus?.[id]).filter(answered)
    .map((status) => Date.parse(status.lastSuccessfulAt)).filter(Number.isFinite);
  return Math.min(now, Number(brief?.generatedAt) || now, ...read);
}

/** Each source behind this screen, with a plain state. */
export function checkedSources(brief, alerts, alertCount = 0, scope = 'for this place') {
  const status = brief?.sourceStatus || {};
  const all = [
    ['usgs', 'Earthquakes', 'US Geological Survey', 'https://earthquake.usgs.gov/'],
    ['eonet', 'Storms, wildfires, volcanoes, icebergs', 'NASA EONET', 'https://eonet.gsfc.nasa.gov/'],
    ['gdacs', 'Large disasters', 'GDACS, run by the UN and EU', 'https://www.gdacs.org/'],
    ['news', 'Attacks, explosions and protests in the news', 'The GDELT Project', 'https://www.gdeltproject.org/'],
    ['nasa-firms', 'Satellite fire detections', 'NASA FIRMS', 'https://firms.modaps.eosdis.nasa.gov/'],
    ['reliefweb', 'Humanitarian reports', 'ReliefWeb', 'https://reliefweb.int/'],
  ];
  const rows = all.filter(([id]) => !brief?.past || status[id]).map(([id, subject, who, url]) => {
    const row = { what: subject, who, url };
    const one = status[id];
    if (answered(one)) return { ...row, state: 'ok', text: `${brief?.past ? 'Archive has' : 'Answered with'} ${count(Number(one.count) || 0, id === 'news' ? 'story' : 'report', id === 'news' ? 'stories' : 'reports')} worldwide` };
    if (!one || one.status === 'configuration-required') return { ...row, state: 'off', text: brief?.past ? 'Not kept for this week' : 'Not connected' };
    return { ...row, state: 'down', text: one.stale ? 'Old copy only' : 'Did not answer' };
  });
  const warning = { what: 'Weather warnings', who: 'US National Weather Service', url: 'https://www.weather.gov/' };
  if (alerts === 'ok') rows.push({ ...warning, state: 'ok', text: alertCount ? `Answered with ${count(alertCount, 'warning')} ${scope}` : `Answered, no warning ${scope}` });
  else if (alerts === 'failed') rows.push({ ...warning, state: 'down', text: 'Did not answer' });
  else if (alerts === 'outside') rows.push({ ...warning, state: 'off', text: 'Covers the United States only' });
  return rows;
}

/** Every report from the last 7 days with a mark on the globe, and the news that names only a country. */
export function worldReports(brief, { now = Date.now() } = {}) {
  return (Array.isArray(brief?.events) ? brief.events : [])
    .filter((event) => inWindow(event, now) && (placed(event) || event.level === 'country'))
    .map((event) => toRow({ record: event, id: event.id, at: eventTime(event), lat: event.latitude, lon: event.longitude, source: event.sourceName || '', sourceUrl: event.sourceUrl, distanceKm: null }, now));
}

/** Rows that can be drawn. */
export const drawable = (rows) => rows.filter((row) => Number.isFinite(row.lat));

/** `serious` puts the worst first, stronger earthquakes ahead of weaker ones and widely reported news after the serious reports. `newest` is by time alone. */
export function sortReports(rows, order = 'serious') {
  const newest = (a, b) => b.at - a.at;
  if (order === 'newest') return [...rows].sort(newest);
  return [...rows].sort((a, b) => topRank(b) - topRank(a) || (b.news?.outlets ?? 0) - (a.news?.outlets ?? 0) || (b.magnitude ?? 0) - (a.magnitude ?? 0) || newest(a, b));
}

/** Reports per equal slice of time, split by severity, for the time strip. */
export function timeBins(rows, { from, to, bins }) {
  const out = Array.from({ length: bins }, () => ({ critical: 0, high: 0, medium: 0, low: 0, unknown: 0, total: 0 }));
  for (const row of rows) {
    if (row.at === null || row.at < from || row.at > to) continue;
    const bin = out[Math.min(bins - 1, Math.floor(((row.at - from) / (to - from)) * bins))];
    bin[row.severity] += 1;
    bin.total += 1;
  }
  return out;
}
