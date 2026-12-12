// Local desk: what the loaded reports say about the area in view, plus dated
// city-level historic totals from official open data. The browser contacts no
// third party here: alerts come from reports already on the map, and the city
// totals come from a module prepared by scripts/refresh-local-summary.mjs.
// See docs/LOCAL_REPORTS.md.
import { CITY_AGGREGATES } from './city-aggregates.js';
import { safeSourceUrl, sourceLink } from '../sources/source-url.js';

export const SUMMARY_SCHEMA = 'live-map/local-city-aggregates/v1';
export const STALE_AFTER_DAYS = 45;
export const MAX_ALERTS = 5;
export const REFRESH_COMMAND = 'node scripts/refresh-local-summary.mjs --fetch';
const CITIES = new Set(['seattle', 'chicago']);
const SEVERITY_RANK = { Extreme: 4, Severe: 3, Moderate: 2, Minor: 1 };

const escape = (value) => String(value ?? '').replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
const count = (n) => Number(n).toLocaleString('en-US');
const plural = (n, one, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;

function toMs(value) {
  if (value == null || value === '') return null;
  const ms = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function formatTime(ms, timeZone) {
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', ...(timeZone ? { timeZone } : {}) }).format(ms);
}

function timeTag(ms, timeZone) {
  return `<time datetime="${escape(new Date(ms).toISOString())}">${escape(formatTime(ms, timeZone))}</time>`;
}

// 'YYYY-MM' or 'YYYY-MM-DD' as a calendar label, never shifted by the viewer's zone.
function monthLabel(key) {
  const [year, month] = String(key).split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(Date.UTC(year, month - 1, 1));
}

function dayLabel(key) {
  const [year, month, day] = String(key).split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(Date.UTC(year, month - 1, day));
}

// The arrow marks a link that opens elsewhere, so it is added only when the
// destination passed the shared URL check.
const outLink = (url, label) => sourceLink(url, safeSourceUrl(url) ? `${label} ↗` : label, 'local-source');

const details = (event) => (event?.metadata?.details && typeof event.metadata.details === 'object' ? event.metadata.details : {});

export function isWeatherAlert(event) {
  if (!event || typeof event !== 'object') return false;
  const tags = Array.isArray(event.tags) ? event.tags : [];
  return event.provider === 'nws-alerts' || tags.includes('NWS');
}

// An alert placed at the national fallback point has no mapped area, so it
// cannot honestly be said to be "in view" anywhere.
const hasMappedArea = (event) => !/fallback/i.test(String(event?.metadata?.coordinateMethod || ''));

function alertExpiry(event) {
  return toMs(details(event).Expires);
}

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
  const rank = (event) => SEVERITY_RANK[details(event).Severity] ?? 0;
  const time = (event) => toMs(event.updatedAt) ?? toMs(event.occurredAt) ?? 0;
  current.sort((a, b) => rank(b) - rank(a) || (Number(b.severityScore) || 0) - (Number(a.severityScore) || 0) || time(b) - time(a));
  return { current, expired, unmapped };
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

// Accepts only a summary in the published shape, so a damaged or hand-edited
// module shows as unavailable instead of as numbers.
export function citySummary(summary, city) {
  if (!summary || summary.schema !== SUMMARY_SCHEMA || !CITIES.has(city)) return null;
  const record = summary.cities?.[city];
  const validCount = n => Number.isSafeInteger(n) && n >= 0;
  if (record?.id !== city || !validCount(record.total) || !validCount(record.otherCount)) return null;
  if (!safeSourceUrl(record.dataset?.url) || !Array.isArray(record.caveats)) return null;
  if (![record.unit, record.measure, record.label].every(value => typeof value === 'string' && value.trim())) return null;
  if (city === 'chicago' && (typeof record.requiredNotice !== 'string' || !record.requiredNotice.trim())) return null;
  const { start, end, months } = record.coverage || {};
  if (months !== 12 || !Array.isArray(record.monthly) || record.monthly.length !== months) return null;
  const cursor = new Date(start);
  if (!Number.isFinite(cursor.getTime()) || cursor.getUTCDate() !== 1 || cursor.toISOString().slice(0, 10) !== start) return null;
  let monthlyTotal = 0;
  for (const row of record.monthly) {
    if (row?.month !== cursor.toISOString().slice(0, 7) || !(row.count === null || validCount(row.count))) return null;
    monthlyTotal += row.count ?? 0;
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  cursor.setUTCDate(0);
  if (cursor.toISOString().slice(0, 10) !== end || monthlyTotal !== record.total) return null;
  if (!Array.isArray(record.categories) || !record.categories.every(row =>
    typeof row?.label === 'string' && row.label.trim() && validCount(row.count) && row.count >= 100)) return null;
  if (record.categories.reduce((n, row) => n + row.count, record.otherCount) !== record.total) return null;
  return record;
}

function renderAlert(event, { demo, timeZone }) {
  const info = details(event);
  const facts = [info.Severity, info.Urgency, info.Certainty].filter((value) => value && value !== 'Unknown');
  const sent = toMs(event.updatedAt) ?? toMs(event.occurredAt);
  const expires = alertExpiry(event);
  const area = event.place || event.locationName || event.region || '';
  const when = [sent !== null ? `Sent ${timeTag(sent, timeZone)}` : 'Send time not reported', expires !== null ? `until ${timeTag(expires, timeZone)}` : ''].filter(Boolean).join(' ');
  const link = demo ? '<span class="local-synthetic">Synthetic, no source</span>' : outLink(event.sourceUrl, `${event.sourceName || 'NWS'} alert`);
  return `<li class="local-alert">
    <strong>${escape(event.subtype || event.title || 'Weather alert')}</strong>
    ${facts.length ? `<span class="local-meta">${escape(facts.join(' · '))}</span>` : ''}
    ${area ? `<span class="local-area">${escape(area)}</span>` : ''}
    <span class="local-meta">${when}</span>
    ${link}
  </li>`;
}

function renderWeather(events, { demo, now, timeZone }) {
  const { current, expired, unmapped } = weatherAlerts(events, now);
  const shown = current.slice(0, MAX_ALERTS);
  const notes = [
    current.length > shown.length ? `${plural(current.length - shown.length, 'more alert')} in the report list.` : '',
    expired ? `${plural(expired, 'expired alert')} not shown.` : '',
    unmapped ? `${plural(unmapped, 'alert')} without a mapped area not counted here.` : '',
  ].filter(Boolean);
  const heading = demo ? 'Demo weather alerts (synthetic)' : 'Weather alerts in view';
  const lead = demo
    ? 'Invented alerts for trying the interface. They are not forecasts or warnings.'
    : 'From National Weather Service alerts already loaded on this map. Open an alert for its current wording.';
  const body = shown.length
    ? `<ul class="local-alerts">${shown.map((event) => renderAlert(event, { demo, timeZone })).join('')}</ul>`
    : `<p class="local-empty">${demo ? 'No demo weather alerts in this view.' : 'No loaded weather alerts in this view. This is not an all-clear: alerts outside the loaded window or without a mapped area do not appear.'}</p>`;
  const official = demo ? '' : '<p class="local-note">For current warnings, check <a href="https://www.weather.gov/" target="_blank" rel="noopener noreferrer">weather.gov ↗</a> or local emergency management.</p>';
  return `<section class="local-block" data-local-weather>
    <h3>${heading}</h3>
    <p class="local-note">${lead}</p>
    ${body}
    ${notes.length ? `<p class="local-note">${escape(notes.join(' '))}</p>` : ''}
    ${official}
  </section>`;
}

function renderOther(events, demo) {
  const groups = otherReports(events);
  const total = groups.reduce((sum, group) => sum + group.count, 0);
  return `<section class="local-block" data-local-other>
    <h3>${demo ? 'Other demo reports in view' : 'Other loaded reports in view'}</h3>
    ${total
      ? `<ul class="local-counts">${groups.map((group) => `<li><span>${escape(group.label)}</span> <strong>${count(group.count)}</strong></li>`).join('')}</ul>`
      : `<p class="local-empty">No other ${demo ? 'demo' : 'loaded'} reports with a mapped location in this view.</p>`}
  </section>`;
}

function renderBars(monthly) {
  const values = monthly.map((row) => row.count ?? 0);
  const max = Math.max(1, ...values);
  const width = 12;
  const gap = 4;
  const height = 48;
  const bars = monthly.map((row, index) => {
    const h = row.count == null ? 0 : Math.max(1, Math.round((row.count / max) * height));
    return `<rect x="${index * (width + gap)}" y="${height - h}" width="${width}" height="${h}" rx="1"></rect>`;
  }).join('');
  return `<svg class="local-bars" viewBox="0 0 ${monthly.length * (width + gap) - gap} ${height}" width="100%" height="${height}" fill="currentColor" aria-hidden="true" focusable="false">${bars}</svg>`;
}

function renderHistory(city, record, { demo, now, timeZone, monthlyOpen }) {
  const partOfDemo = demo ? '<p class="local-note" data-local-not-demo>Official historic record. Not part of the demo.</p>' : '';
  if (city === 'here') {
    return `<section class="local-block" data-local-history="unavailable">
      <h3>City totals</h3>
      ${partOfDemo}
      <p class="local-empty">City-level historic totals are prepared for Seattle and Chicago only. This view has no summary, which does not mean nothing happened here. Check your city's open-data portal.</p>
    </section>`;
  }
  if (!record) {
    return `<section class="local-block" data-local-history="unavailable">
      <h3>City totals</h3>
      ${partOfDemo}
      <p class="local-empty">The ${city === 'chicago' ? 'Chicago' : 'Seattle'} summary is unavailable in this build. No counts are shown rather than estimates.</p>
      <p class="local-note">An operator can prepare it with <code>${escape(REFRESH_COMMAND)}</code>.</p>
    </section>`;
  }
  const prepared = toMs(record.preparedAt);
  const sourceUpdated = toMs(record.dataset.sourceUpdatedAt);
  const ageDays = prepared === null ? null : Math.floor((now - prepared) / 86_400_000);
  const stale = ageDays === null || ageDays > STALE_AFTER_DAYS;
  const period = `${monthLabel(record.coverage.start)} – ${monthLabel(record.coverage.end)}`;
  const missing = record.monthly.filter((row) => row.count == null).length;
  const rows = record.monthly.map((row) => `<tr><th scope="row">${escape(monthLabel(row.month))}</th><td>${row.count == null ? 'Not published' : count(row.count)}</td></tr>`).join('');
  const categories = Array.isArray(record.categories) ? record.categories : [];
  // Chicago's publisher advises against comparing periods, so its months are
  // listed but not drawn as a trend.
  const chart = city === 'seattle' ? renderBars(record.monthly) : '';
  return `<section class="local-block" data-local-history="${escape(city)}">
    <h3>${escape(record.measure)}</h3>
    ${partOfDemo}
    <p class="local-period">${escape(period)} · ${escape(record.label)} city-wide</p>
    <p class="local-total"><strong>${count(record.total)}</strong> ${escape(record.unit)}${missing ? ` <span class="local-meta">(${plural(missing, 'month')} not published)</span>` : ''}</p>
    ${chart}
    <details class="local-monthly" data-local-monthly${monthlyOpen ? ' open' : ''}>
      <summary>Counts by month</summary>
      <table class="local-table"><caption>${escape(record.label)} ${escape(record.unit)} by month</caption><thead><tr><th scope="col">Month</th><th scope="col">${escape(record.unit[0].toUpperCase() + record.unit.slice(1))}</th></tr></thead><tbody>${rows}</tbody></table>
    </details>
    ${categories.length ? `<h4>Largest published categories</h4>
    <ul class="local-counts">${categories.map((row) => `<li><span>${escape(row.label)}</span> <strong>${count(row.count)}</strong></li>`).join('')}${record.otherCount ? `<li><span>All other categories</span> <strong>${count(record.otherCount)}</strong></li>` : ''}</ul>` : ''}
    <h4>Coverage and delay</h4>
    <p class="local-note">${escape(dayLabel(record.coverage.start))} to ${escape(dayLabel(record.coverage.end))}, ${escape(record.timeZone)}. ${escape(record.delay)}</p>
    <ul class="local-caveats">${(record.caveats || []).map((text) => `<li>${escape(text)}</li>`).join('')}<li>City-wide totals only. Individual calls and reports, addresses and locations are not shown or stored.</li><li>Historic counts, not current conditions or emergency information.</li></ul>
    <p class="local-note" data-local-evidence>Source: ${outLink(record.dataset.url, `${record.dataset.name} · ${record.dataset.publisher}`)}. Licence: ${record.dataset.termsUrl ? outLink(record.dataset.termsUrl, record.dataset.license) : escape(record.dataset.license)}.
      Summary prepared ${prepared === null ? 'at an unknown time' : timeTag(prepared, timeZone)}${sourceUpdated !== null ? `; the publisher's data was last updated ${timeTag(sourceUpdated, timeZone)}` : ''}.</p>
    ${stale ? `<p class="local-warning" data-local-stale>This summary is ${ageDays === null ? 'undated' : `${plural(ageDays, 'day')} old`}. The publisher may have revised these counts since. Refresh with <code>${escape(REFRESH_COMMAND)}</code>.</p>` : ''}
    ${record.requiredNotice ? `<p class="local-notice" data-local-required-notice>${escape(record.requiredNotice)}</p>` : ''}
  </section>`;
}

const AREA_LABEL = { seattle: 'Seattle', chicago: 'Chicago', here: 'This area' };

export function renderLocalReports({ city = null, events = [], demo = false } = {}, { summary = CITY_AGGREGATES, now = Date.now(), timeZone, monthlyOpen = false } = {}) {
  const area = Object.hasOwn(AREA_LABEL, city) ? city : null;
  if (!area) {
    return '<section class="local-reports" data-local-city="none"><p class="local-empty">Choose Seattle, Chicago or This area to see weather alerts and public records for that place.</p></section>';
  }
  const list = Array.isArray(events) ? events : [];
  const options = { demo: Boolean(demo), now, timeZone, monthlyOpen };
  return `<section class="local-reports" data-local-city="${area}"${demo ? ' data-local-demo' : ''}>
    ${demo ? '<p class="local-warning" data-local-demo-notice>Demo mode: reports in this view are invented. City totals below come from official records and are kept separate.</p>' : ''}
    <h3 class="local-heading">${escape(AREA_LABEL[area])}</h3>
    ${renderWeather(list, options)}
    ${renderOther(list, options.demo)}
    ${renderHistory(area, area === 'here' ? null : citySummary(summary, area), options)}
    <p class="local-note">Informational only. In an emergency, call your local emergency number.</p>
  </section>`;
}

// Takes an empty host and returns the presenter the Local desk calls with
// {city, events, demo}. Rewrites the host only when the output changes, so map
// moves that keep the same reports do not reset focus or open sections.
export function createLocalReports(root, options = {}) {
  let last = null;
  return function update(state = {}) {
    if (!root) return;
    const monthlyOpen = Boolean(root.querySelector?.('[data-local-monthly]')?.open);
    const html = renderLocalReports(state || {}, { ...options, now: options.now ?? Date.now(), monthlyOpen });
    if (html === last) return;
    last = html;
    root.innerHTML = html;
  };
}
