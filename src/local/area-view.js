// Markup for the Local desk: tabs, report rows, severity icons and the delayed
// city-context card. Every value is escaped; every link goes through outLink.
// Icons are plain outlines drawn here for severity only. There is no weather
// graphic, radar or forecast: the desk shows what reports say, not a picture of it.
import { ageLabel, count, escape, monthLabel, outLink, timeTag } from './area-format.js';
import { TABS } from './area-model.js';

export const TAB_LABEL = { alerts: 'In view', weather: 'Weather', news: 'News', city: 'City totals' };

const ICON_PATHS = {
  critical: '<path d="M7 2h6l5 5v6l-5 5H7l-5-5V7z"/><path d="M10 6v5.2M10 13.6v.4"/>',
  high: '<path d="M10 2.6 18 16.4H2z"/><path d="M10 8v3.8M10 14v.4"/>',
  medium: '<path d="M10 2 18 10 10 18 2 10z"/><path d="M10 6.8v4M10 13v.4"/>',
  low: '<circle cx="10" cy="10" r="7.5"/><path d="M10 9v4.6M10 6.4v.4"/>',
  none: '<circle cx="10" cy="10" r="7.5" stroke-dasharray="2.6 2.4"/><path d="M8.2 8.1a1.9 1.9 0 1 1 2.9 1.6c-.8.5-1.1.9-1.1 1.7M10 14v.4"/>',
};

export function severityIcon(level) {
  const paths = ICON_PATHS[level] || ICON_PATHS.none;
  return `<svg class="local-sev-icon" viewBox="0 0 20 20" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths}</svg>`;
}

const sentenceCase = (text) => (text ? text[0].toUpperCase() + text.slice(1) : text);

function timeLine(row, { now, timeZone }) {
  const lead = row.kind === 'weather'
    ? [row.time !== null ? `Sent ${timeTag(row.time, timeZone)}` : 'Send time not reported', row.expires !== null ? `until ${timeTag(row.expires, timeZone)}` : ''].filter(Boolean).join(' ')
    : row.time !== null ? `Reported ${timeTag(row.time, timeZone)}` : 'Report time not given';
  const age = ageLabel(row.time, now);
  return `${lead}${age ? ` <span class="local-age">· ${escape(age)}</span>` : ''}`;
}

// One report. The main area is a real button so the whole row is keyboard and
// touch reachable; the source link sits beside it, never inside it.
export function renderRow(row, { demo, now, timeZone, activeId }) {
  const active = row.id !== '' && row.id === activeId;
  const kindChip = row.kind === 'weather' ? 'Weather' : row.kind === 'news' ? 'News' : row.domainLabel;
  const chips = [
    `<span class="local-sev-word">${escape(row.levelLabel)}</span>`,
    kindChip ? `<span class="local-chip">${escape(kindChip)}</span>` : '',
    row.status && row.status !== 'active' ? `<span class="local-chip">${escape(sentenceCase(row.status))}</span>` : '',
    row.approximate ? '<span class="local-chip" title="The place is an approximate point for the reported area">Approximate place</span>' : '',
  ].filter(Boolean).join('');
  const body = `<span class="local-sev" data-level="${escape(row.level)}">${severityIcon(row.level)}</span>
      <span class="local-row-body">
        <strong class="local-row-title">${escape(row.title)}</strong>
        <span class="local-row-chips">${chips}</span>
        ${row.facts.length ? `<span class="local-meta">${escape(row.facts.join(' · '))}</span>` : ''}
        <span class="local-area">${row.area ? `Area: ${escape(row.area)}` : 'Area not named in the report'}</span>
        <span class="local-meta local-row-time">${timeLine(row, { now, timeZone })}</span>
      </span>`;
  const source = demo
    ? '<span class="local-synthetic">Synthetic, no source</span>'
    : outLink(row.sourceUrl, `${row.sourceName || 'Source'} ${row.kind === 'weather' ? 'alert' : 'report'}`);
  const main = row.id
    ? `<button type="button" class="local-row-main" data-local-inspect="${escape(row.id)}"${active ? ' aria-current="true"' : ''}><span class="local-sr">Inspect report: </span>${body}</button>`
    : `<div class="local-row-main">${body}</div>`;
  return `<li class="local-row" data-local-row data-local-kind="${row.kind}" data-local-level="${escape(row.level)}"${row.id ? ` data-local-id="${escape(row.id)}"` : ''}>
    ${main}
    <span class="local-row-source">${demo ? '' : '<span class="local-meta">Source</span>'}${source}</span>
  </li>`;
}

export function renderRows(rows, options) {
  return `<ul class="local-rows">${rows.map((row) => renderRow(row, options)).join('')}</ul>`;
}

export function renderTabs(counts, tab) {
  const buttons = TABS.map((id) => {
    const selected = id === tab;
    const badge = Object.hasOwn(counts, id) ? ` <span class="local-tab-count">${count(counts[id])}<span class="local-sr"> reports</span></span>` : '';
    return `<button type="button" role="tab" class="local-tab" id="local-tab-${id}" data-local-tab="${id}" aria-selected="${selected}" aria-controls="local-panel-${id}"${selected ? '' : ' tabindex="-1"'}>${TAB_LABEL[id]}${badge}</button>`;
  }).join('');
  return `<div class="local-tabs" role="tablist" aria-label="Filter area reports">${buttons}</div>`;
}

// The tab panel wrapper. Inactive panels stay in the page, hidden, so a switch
// of city or tab never loses the evidence behind them.
export function panelAttrs(id, tab) {
  return `class="local-panel" role="tabpanel" id="local-panel-${id}" aria-labelledby="local-tab-${id}" data-local-panel="${id}"${id === tab ? '' : ' hidden'}`;
}

// Delayed, aggregate-only context for the whole city, shown beside the live
// reports so the two are never mistaken for each other.
export function renderContext(city, record, { demo }) {
  if (city === 'here' || (city !== 'seattle' && city !== 'chicago')) {
    return `<aside class="local-context" data-local-context="unavailable" aria-label="City context">
      <p class="local-kicker">City context</p>
      <p class="local-note">City totals are prepared for Seattle and Chicago only. Nothing is estimated for this area.</p>
    </aside>`;
  }
  if (!record) {
    return `<aside class="local-context" data-local-context="unavailable" aria-label="City context">
      <p class="local-kicker">City context</p>
      <p class="local-note">The ${city === 'chicago' ? 'Chicago' : 'Seattle'} summary is unavailable in this build, so no counts are shown.</p>
    </aside>`;
  }
  const period = `${monthLabel(record.coverage.start)} – ${monthLabel(record.coverage.end)}`;
  return `<aside class="local-context" data-local-context="${escape(city)}" aria-label="City context">
    <p class="local-kicker">City context</p>
    <p class="local-context-line"><strong class="local-context-figure">${count(record.total)}</strong> ${escape(record.unit)} <span class="local-meta">${escape(period)}, ${escape(record.label)} city-wide</span></p>
    <p class="local-chips" aria-label="How to read this"><span class="local-chip">Aggregate only</span><span class="local-chip">Delayed</span><span class="local-chip">Historic, not live</span></p>
    <p class="local-note">${demo ? 'An official record, separate from the demo reports above. ' : ''}These counts do not include the reports in view and show no individual call, address or location.</p>
    <button type="button" class="local-link-button" data-local-tab-jump="city">Open city totals</button>
  </aside>`;
}

export function renderFreshness(fresh, { demo, timeZone }) {
  if (!fresh.sources.length) {
    return '<p class="local-note local-fresh" data-local-freshness>Freshness: no loaded reports in this view to date.</p>';
  }
  const sources = fresh.sources.slice(0, 4).map((source) => `<li><span>${escape(source.name)}</span> <span class="local-meta">${count(source.count)} · ${source.newest === null ? 'time not reported' : `newest ${timeTag(source.newest, timeZone)}`}</span></li>`).join('');
  const more = fresh.sources.length > 4 ? `<p class="local-meta">${count(fresh.sources.length - 4)} more sources not listed.</p>` : '';
  return `<div class="local-fresh" data-local-freshness>
    <h4>Data freshness</h4>
    <p class="local-note">${demo ? 'Invented demo reports, timed by the demo clock.' : 'Each source is timed by its own reports in this view, not by when the map last refreshed.'}</p>
    <ul class="local-sources">${sources}</ul>${more}
  </div>`;
}
