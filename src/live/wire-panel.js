// The Wire tab: a dense, time-ordered list of the news already loaded on the page.
import { h, externalLink } from './dom.js';
import { buildNewsList } from './news-list.js';
import { ageLabel } from './time.js';

export function createWirePanel({ getState, getView, now = () => Date.now() } = {}) {
  const state = { scope: 'news', inView: false };
  const root = h('div', { class: 'ld-panel ld-wire', role: 'tabpanel', id: 'ld-panel-wire', 'aria-labelledby': 'ld-tab-wire' });
  const scope = h('select', { id: 'ld-wire-scope', 'aria-label': 'Which reports', onchange: () => { state.scope = scope.value; render(); } },
    h('option', { value: 'news', text: 'News and discovery leads' }), h('option', { value: 'all', text: 'Every loaded report' }));
  const inView = h('input', { type: 'checkbox', id: 'ld-wire-view', onchange: () => { state.inView = inView.checked; render(); } });
  const summary = h('p', { class: 'ld-status', role: 'status', 'aria-live': 'polite' });
  const list = h('ol', { class: 'ld-wire-list' });
  root.append(
    h('p', { class: 'ld-note', text: 'Headlines and reports the map has already loaded, newest first. Each row is the source\u2019s own title, publisher and link. Items marked Lead come from discovery sources such as GDELT: they point to a publisher and do not confirm anything.' }),
    h('div', { class: 'ld-toolbar' }, scope, h('label', { class: 'ld-check' }, inView, ' Only in the map view')), summary, list);

  function render() {
    const events = getState()?.events || [];
    const result = buildNewsList(events, { now: now(), limit: 80, scope: state.scope, bounds: state.inView ? getView() : null });
    summary.textContent = result.total
      ? `${result.rows.length}${result.total > result.rows.length ? ` of ${result.total}` : ''} rows from ${events.length} loaded reports.`
      : `Nothing to list from ${events.length} loaded reports${state.inView ? ' in this view' : ''}. That is not evidence that nothing is happening.`;
    list.replaceChildren(...result.rows.map((row) => h('li', { class: 'ld-wire-row' },
      h('span', { class: 'ld-row-time', text: row.ageMinutes === null ? 'time not given' : ageLabel(new Date(row.time).toISOString(), now()) }),
      h('span', { class: 'ld-row-main' },
        row.url ? externalLink(row.url, row.title, 'ld-wire-title') : h('span', { class: 'ld-wire-title', text: row.title }),
        h('span', { class: 'ld-fine', text: `${row.source}${row.place ? ` \u00b7 ${row.place}` : ' \u00b7 place not given'}` })),
      row.lead ? h('span', { class: 'ld-chip ld-lead', title: 'A discovery lead points to a publisher. It confirms nothing.', text: 'Lead' }) : null)));
  }

  return { root, show: render, update: render, hide() {} };
}
