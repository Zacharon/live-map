// Local desk: what the loaded reports say about the area in view, plus dated
// city-level historic totals from official open data. The browser contacts no
// third party here: alerts come from reports already on the map, and the city
// totals come from a module prepared by scripts/refresh-local-summary.mjs.
// See docs/LOCAL_REPORTS.md.
import { CITY_AGGREGATES } from './city-aggregates.js';
import { safeSourceUrl } from '../sources/source-url.js';
import { count, dayLabel, escape, monthLabel, outLink, plural, timeTag, toMs } from './area-format.js';
import { MAX_ROWS, TABS, freshness, inViewReports, otherReports, reportRow, weatherAlerts } from './area-model.js';
import { panelAttrs, renderContext, renderFreshness, renderRows, renderTabs } from './area-view.js';

export { isWeatherAlert, otherReports, weatherAlerts } from './area-model.js';

export const SUMMARY_SCHEMA = 'live-map/local-city-aggregates/v1';
export const STALE_AFTER_DAYS = 45;
export const MAX_ALERTS = 5;
export const REFRESH_COMMAND = 'node scripts/refresh-local-summary.mjs --fetch';
export const INSPECT_EVENT = 'live-map-local-inspect';
const CITIES = new Set(['seattle', 'chicago']);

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

const rowOptions = ({ demo, now, timeZone, activeId }) => ({ demo, now, timeZone, activeId });

function weatherNotes({ current, expired, unmapped }, shown) {
  return [
    current.length > shown ? `${plural(current.length - shown, 'more alert')} in the report list.` : '',
    expired ? `${plural(expired, 'expired alert')} not shown.` : '',
    unmapped ? `${plural(unmapped, 'alert')} without a mapped area not counted here.` : '',
  ].filter(Boolean);
}

const noteLine = (notes) => (notes.length ? `<p class="local-note">${escape(notes.join(' '))}</p>` : '');

function renderWeather(events, options, tab) {
  const { demo } = options;
  const result = weatherAlerts(events, options.now);
  const shown = result.current.slice(0, MAX_ALERTS);
  const heading = demo ? 'Demo weather alerts (synthetic)' : 'Weather alerts in view';
  const lead = demo
    ? 'Invented alerts for trying the interface. They are not forecasts or warnings.'
    : 'From National Weather Service alerts already loaded on this map. Open an alert for its current wording.';
  const body = shown.length
    ? renderRows(shown.map(reportRow), rowOptions(options))
    : `<p class="local-empty">${demo ? 'No demo weather alerts in this view.' : 'No loaded weather alerts in this view. This is not an all-clear: alerts outside the loaded window or without a mapped area do not appear.'}</p>`;
  const official = demo ? '' : '<p class="local-note">For current warnings, check <a href="https://www.weather.gov/" target="_blank" rel="noopener noreferrer">weather.gov ↗</a> or local emergency management.</p>';
  return `<div ${panelAttrs('weather', tab)}><section class="local-block" data-local-weather>
    <h3>${heading}</h3>
    <p class="local-note">${lead}</p>
    ${body}
    ${noteLine(weatherNotes(result, shown.length))}
    ${official}
  </section></div>`;
}

function renderNews(events, options, tab) {
  const { demo } = options;
  const { news } = inViewReports(events, options.now);
  const shown = news.slice(0, MAX_ROWS);
  const body = shown.length
    ? renderRows(shown.map(reportRow), rowOptions(options))
    : `<p class="local-empty">${demo ? 'No demo news in this view.' : 'No loaded news reports with a mapped location in this view. This is not a lack of news: items without a place, or outside the loaded window, do not appear.'}</p>`;
  return `<div ${panelAttrs('news', tab)}><section class="local-block" data-local-news>
    <h3>${demo ? 'Demo news in view (synthetic)' : 'News in view'}</h3>
    <p class="local-note">${demo ? 'Invented items for trying the interface.' : 'News leads already loaded on this map. They are pointers to a publisher, not confirmed incidents. Open the source to read the story.'}</p>
    ${body}
    ${noteLine([news.length > shown.length ? `${plural(news.length - shown.length, 'more item')} in the report list.` : ''].filter(Boolean))}
  </section></div>`;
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

function renderAlerts(events, options, tab, context) {
  const { demo } = options;
  const { all, weather } = inViewReports(events, options.now);
  const shown = all.slice(0, MAX_ROWS);
  const body = shown.length
    ? renderRows(shown.map(reportRow), rowOptions(options))
    : `<p class="local-empty">${demo ? 'No demo reports in this view.' : 'Nothing loaded with a mapped location in this view. This is not an all-clear: reports outside the loaded window or without a mapped place do not appear.'}</p>`;
  const notes = [
    all.length > shown.length ? `${plural(all.length - shown.length, 'more report')} in the report list.` : '',
    ...weatherNotes({ current: [], expired: weather.expired, unmapped: weather.unmapped }, 0),
  ].filter(Boolean);
  return `<div ${panelAttrs('alerts', tab)}>
    <section class="local-block" data-local-alerts>
      <h3>${demo ? 'Demo reports in view (synthetic)' : 'Reports in view'}</h3>
      <p class="local-note">Most severe first, then newest. Only loaded reports with a mapped place inside this map view.</p>
      ${body}
      ${noteLine(notes)}
    </section>
    ${renderOther(events, demo)}
    ${context}
    ${renderFreshness(freshness(events), options)}
  </div>`;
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

function renderHistory(city, record, { demo, now, timeZone, monthlyOpen }, tab) {
  const open = `<div ${panelAttrs('city', tab)}>`;
  const partOfDemo = demo ? '<p class="local-note" data-local-not-demo>Official historic record. Not part of the demo.</p>' : '';
  if (city === 'here') {
    return `<section class="local-block" data-local-history="unavailable">${open}
      <h3>City totals</h3>
      ${partOfDemo}
      <p class="local-empty">City-level historic totals are prepared for Seattle and Chicago only. This view has no summary, which does not mean nothing happened here. Check your city's open-data portal.</p>
    </div></section>`;
  }
  if (!record) {
    return `<section class="local-block" data-local-history="unavailable">${open}
      <h3>City totals</h3>
      ${partOfDemo}
      <p class="local-empty">The ${city === 'chicago' ? 'Chicago' : 'Seattle'} summary is unavailable in this build. No counts are shown rather than estimates.</p>
      <p class="local-note">An operator can prepare it with <code>${escape(REFRESH_COMMAND)}</code>.</p>
    </div></section>`;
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
  // The City's required notice stays outside the tab panel, so it is on screen
  // wherever the Chicago data is used, whichever tab is open.
  return `<section class="local-block" data-local-history="${escape(city)}">${open}
    <h3>${escape(record.measure)}</h3>
    ${partOfDemo}
    <p class="local-chips" aria-label="How to read this"><span class="local-chip">Aggregate only</span><span class="local-chip">Delayed</span><span class="local-chip">Historic, not live</span></p>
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
    </div>
    ${record.requiredNotice ? `<p class="local-notice" data-local-required-notice>${escape(record.requiredNotice)}</p>` : ''}
  </section>`;
}

const AREA_LABEL = { seattle: 'Seattle', chicago: 'Chicago', here: 'This area' };

export function renderLocalReports({ city = null, events = [], demo = false } = {}, { summary = CITY_AGGREGATES, now = Date.now(), timeZone, monthlyOpen = false, tab = 'alerts', activeId = null } = {}) {
  const area = Object.hasOwn(AREA_LABEL, city) ? city : null;
  if (!area) {
    return '<section class="local-reports" data-local-city="none"><p class="local-empty">Choose Seattle, Chicago or This area to see weather alerts and public records for that place.</p></section>';
  }
  const list = Array.isArray(events) ? events : [];
  const options = { demo: Boolean(demo), now, timeZone, monthlyOpen, activeId };
  const current = TABS.includes(tab) ? tab : 'alerts';
  const record = area === 'here' ? null : citySummary(summary, area);
  const { all, weather, news } = inViewReports(list, now);
  const counts = { alerts: all.length, weather: weather.current.length, news: news.length };
  return `<section class="local-reports" data-local-city="${area}" data-local-active-tab="${current}"${demo ? ' data-local-demo' : ''}>
    ${demo ? '<p class="local-warning" data-local-demo-notice>Demo mode: reports in this view are invented. City totals below come from official records and are kept separate.</p>' : ''}
    <h3 class="local-heading">${escape(AREA_LABEL[area])}</h3>
    ${renderTabs(counts, current)}
    ${renderAlerts(list, options, current, renderContext(area, record, options))}
    ${renderWeather(list, options, current)}
    ${renderNews(list, options, current)}
    ${renderHistory(area, record, options, current)}
    <p class="local-note">Informational only. In an emergency, call your local emergency number.</p>
  </section>`;
}

const TAB_KEYS = { ArrowRight: 1, ArrowLeft: -1 };

// Takes an empty host and returns the presenter the Local desk calls with
// {city, events, demo}. Rewrites the host only when the output changes, so map
// moves that keep the same reports do not reset focus or open sections.
//
// Choosing a report dispatches a bubbling `live-map-local-inspect` CustomEvent
// from the host with detail {id}. The host page decides what inspecting means.
export function createLocalReports(root, options = {}) {
  let last = null;
  let state = {};
  let tab = 'alerts';
  let activeId = null;

  function draw(focus) {
    if (!root) return;
    const monthlyOpen = Boolean(root.querySelector?.('[data-local-monthly]')?.open);
    const html = renderLocalReports(state || {}, { ...options, now: options.now ?? Date.now(), monthlyOpen, tab, activeId });
    if (html !== last) {
      last = html;
      root.innerHTML = html;
    }
    if (focus) focusFirst(root, focus);
  }

  function choose(next, focus) {
    if (!TABS.includes(next)) return;
    tab = next;
    draw(focus);
  }

  function onClick(event) {
    const hit = event?.target?.closest?.('[data-local-inspect],[data-local-tab],[data-local-tab-jump]');
    if (!hit) return;
    const { localInspect, localTab, localTabJump } = hit.dataset || {};
    if (localInspect) {
      activeId = localInspect;
      root.dispatchEvent(new CustomEvent(INSPECT_EVENT, { bubbles: true, composed: true, detail: { id: localInspect } }));
      draw({ inspect: localInspect });
    } else if (localTab) choose(localTab, { tab: localTab });
    else if (localTabJump) choose(localTabJump, { tab: localTabJump });
  }

  // Arrow keys move between tabs; Home and End jump to the ends.
  function onKeydown(event) {
    const tabButton = event?.target?.closest?.('[role="tab"][data-local-tab]');
    if (!tabButton) return;
    const at = TABS.indexOf(tabButton.dataset.localTab);
    const target = event.key === 'Home' ? 0 : event.key === 'End' ? TABS.length - 1
      : Object.hasOwn(TAB_KEYS, event.key) ? (at + TAB_KEYS[event.key] + TABS.length) % TABS.length : -1;
    if (target < 0) return;
    event.preventDefault?.();
    choose(TABS[target], { tab: TABS[target] });
  }

  root?.addEventListener?.('click', onClick);
  root?.addEventListener?.('keydown', onKeydown);

  function update(next = {}) {
    state = next || {};
    draw();
  }
  // The host can mark which report its inspector is showing, or clear it.
  update.setActive = (id) => { activeId = id == null || id === '' ? null : String(id); draw(); };
  update.setTab = (next) => choose(next);
  update.destroy = () => {
    root?.removeEventListener?.('click', onClick);
    root?.removeEventListener?.('keydown', onKeydown);
  };
  return update;
}

// Redrawing replaces the host's children, so put keyboard focus back where it was.
function focusFirst(root, focus) {
  const nodes = focus.tab ? root.querySelectorAll?.('[role="tab"][data-local-tab]') : root.querySelectorAll?.('[data-local-inspect]');
  // The same report can sit in several panels; focus the one on screen.
  const onScreen = (node) => node.closest?.('[role="tabpanel"]')?.hidden !== true;
  const match = [...(nodes || [])].find((node) => (focus.tab ? node.dataset.localTab === focus.tab : node.dataset.localInspect === focus.inspect) && onScreen(node));
  match?.focus?.();
}
