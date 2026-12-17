// The Incidents tab: dispatch calls from cities that publish them as open data.
// What it never claims: a call is not a confirmed crime or emergency, status is shown only when the
// source states it, and every feed shows how old its newest row is.
import { h, externalLink, clock } from './dom.js';
import { INCIDENT_FEEDS } from './feeds.js';
import { incidentTimeline } from './incident-adapters.js';
import { ageLabel } from './time.js';
import { inBounds } from './geo.js';

export const LIST_LIMIT = 60;
const STATUS_TEXT = { active: 'Active', resolved: 'Resolved', unknown: 'Status not given' };

export function createIncidentPanel({ store, getView, flyTo, now = () => Date.now() } = {}) {
  const filters = { inView: true, status: 'all', category: 'all' };
  let shown = false;
  const root = h('div', { class: 'ld-panel ld-incidents', role: 'tabpanel', id: 'ld-panel-incidents', 'aria-labelledby': 'ld-tab-incidents' });
  const notice = h('p', { class: 'ld-warning', role: 'note' },
    h('strong', { text: 'Calls are not confirmed crimes. ' }),
    'These are dispatch records from public open data, not verified incidents and not emergency guidance. Medical, domestic, sexual, juvenile and suicide-related calls, and anything a city marks sensitive, are left out. Places are rounded to the block. Call 911 for an emergency.');
  const feedList = h('ul', { class: 'ld-feeds' });
  const controls = h('div', { class: 'ld-toolbar' });
  const timeline = h('div', { class: 'ld-timeline', role: 'img' });
  const summary = h('p', { class: 'ld-status', role: 'status', 'aria-live': 'polite' });
  const list = h('ol', { class: 'ld-incident-list' });

  const inView = h('input', { type: 'checkbox', id: 'ld-in-view', checked: true, onchange: () => { filters.inView = inView.checked; render(); } });
  const statusSel = h('select', { id: 'ld-status-filter', 'aria-label': 'Filter by status', onchange: () => { filters.status = statusSel.value; render(); } },
    h('option', { value: 'all', text: 'Any status' }), h('option', { value: 'active', text: 'Active (source says so)' }), h('option', { value: 'resolved', text: 'Resolved (source says so)' }), h('option', { value: 'unknown', text: 'Status not given' }));
  const catSel = h('select', { id: 'ld-cat-filter', 'aria-label': 'Filter by kind of call', onchange: () => { filters.category = catSel.value; render(); } },
    h('option', { value: 'all', text: 'All kinds' }), h('option', { value: 'fire', text: 'Fire and hazards' }), h('option', { value: 'traffic', text: 'Traffic' }), h('option', { value: 'police', text: 'Police calls' }), h('option', { value: 'other', text: 'Other' }));
  controls.append(h('label', { class: 'ld-check' }, inView, ' Only in the map view'), statusSel, catSel);
  root.append(notice, h('h4', { class: 'ld-sub', text: 'Cities' }), feedList, controls, summary, timeline, list);

  function chosen() { return new Set(store.activeFeeds()); }

  function renderFeeds() {
    const active = chosen();
    feedList.replaceChildren(...store.feeds().map(({ feed, state, items, lagMinutes, newestAt, dropped, error, active: on }) => {
      const box = h('input', { type: 'checkbox', id: `ld-feed-${feed.id}`, checked: active.has(feed.id) || on, onchange: () => {
        const next = new Set(store.activeFeeds());
        if (box.checked) next.add(feed.id); else next.delete(feed.id);
        store.setActiveFeeds([...next]);
        render();
      } });
      const lag = newestAt ? `newest row ${ageLabel(newestAt, now())}` : state === 'idle' ? 'not loaded' : '';
      const stateText = { idle: 'Off', loading: 'Loading', ok: `${items.length} rows`, stale: `Older copy, ${items.length} rows`, failed: 'Failed' }[state] || state;
      return h('li', { class: `ld-feed is-${state}` },
        h('label', { for: box.id }, box, ' ', h('strong', { text: feed.city }), ' ', h('span', { class: 'ld-fine', text: feed.title })),
        h('div', { class: 'ld-fine' },
          h('span', { class: `ld-chip ld-state-${state}`, text: stateText }), ' ',
          feed.delayed ? h('span', { class: 'ld-chip ld-delayed', text: 'Delayed' }) : null, ' ', lag ? `${lag}. ` : '',
          `Usual lag: ${feed.typicalLag}. `, lagMinutes !== null && lagMinutes > 180 ? 'This feed is hours behind, so it is history, not live. ' : '',
          dropped.sensitive ? `${dropped.sensitive} sensitive calls left out. ` : '', error ? h('span', { class: 'ld-error', text: error }) : null, ' ',
          externalLink(feed.sourceUrl, 'Source'), ' ', h('span', { text: feed.license })),
        h('div', { class: 'ld-fine', text: feed.note }));
    }));
  }

  function visibleRows() {
    const view = getView();
    const feeds = new Map(store.feeds().map((entry) => [entry.feed.id, entry]));
    let unplaced = 0;
    const rows = [];
    for (const entry of feeds.values()) {
      if (!entry.active && entry.state === 'idle') continue;
      for (const item of entry.items) {
        if (filters.status !== 'all' && item.status !== filters.status) continue;
        if (filters.category !== 'all' && item.category !== filters.category) continue;
        if (filters.inView && view) {
          if (!item.placed) { unplaced += 1; continue; }
          if (!inBounds(item, view)) continue;
        }
        rows.push(item);
      }
    }
    rows.sort((a, b) => Date.parse(b.time) - Date.parse(a.time));
    return { rows, unplaced };
  }

  function render() {
    renderFeeds();
    const { rows, unplaced } = visibleRows();
    const anyActive = store.activeFeeds().length > 0;
    const loading = store.feeds().some((entry) => entry.state === 'loading');
    if (!anyActive) summary.textContent = 'No city is switched on. Tick a city above, or move the map to one of them.';
    else if (loading && !rows.length) summary.textContent = 'Loading dispatch rows.';
    else if (!rows.length) summary.textContent = `No rows match${filters.inView ? ' in this map view' : ''}. That is not an all-clear: a quiet feed, a delayed feed or a filter can all show nothing.${unplaced ? ` ${unplaced} rows have no map position.` : ''}`;
    else summary.textContent = `${rows.length}${rows.length > LIST_LIMIT ? ` (newest ${LIST_LIMIT} shown)` : ''} rows${filters.inView ? ' in the map view' : ''}, newest first.${unplaced ? ` ${unplaced} more have no map position and are hidden by the view filter.` : ''}`;
    const bins = incidentTimeline(rows, { now: now(), hours: 24, buckets: 12 });
    const max = Math.max(1, ...bins.map((bin) => bin.count));
    timeline.setAttribute('aria-label', `Timeline, last 24 hours, rows per two-hour block, oldest first: ${bins.map((bin) => bin.count).join(', ')}`);
    timeline.replaceChildren(...bins.map((bin) => h('span', { class: 'ld-bar', title: `${clock(bin.start)}: ${bin.count} rows (${bin.active} active, ${bin.resolved} resolved)`, style: `height:${Math.round((bin.count / max) * 100)}%` })),
      h('span', { class: 'ld-timeline-axis', 'aria-hidden': 'true', text: '24 h ago \u2192 now' }));
    list.replaceChildren(...rows.slice(0, LIST_LIMIT).map((item) => {
      const button = item.placed
        ? h('button', { type: 'button', class: 'ld-link', onclick: () => flyTo([item.lon, item.lat, item.lon, item.lat], 16), text: item.type })
        : h('span', { class: 'ld-row-type', text: item.type });
      return h('li', { class: `ld-row is-${item.status}` },
        h('span', { class: 'ld-row-time' }, h('time', { datetime: item.time, text: ageLabel(item.time, now()) })),
        h('span', { class: 'ld-row-main' }, button, h('span', { class: 'ld-fine', text: `${item.place || 'Place not given'}${item.placed ? '' : ' (no map position)'} \u00b7 ${store.feeds().find((entry) => entry.feed.id === item.feedId)?.feed.city || ''}` })),
        h('span', { class: `ld-chip ld-status-${item.status}`, title: item.statusBasis, text: STATUS_TEXT[item.status] }));
    }));
  }

  return {
    root,
    show() { shown = true; render(); },
    hide() { shown = false; },
    update() { if (shown) render(); },
    feedsCatalog: () => INCIDENT_FEEDS,
  };
}
