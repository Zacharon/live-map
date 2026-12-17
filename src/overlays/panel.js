// The layer panel. Built once with DOM calls; later changes update only the rows they touch, so typing
// in the search box or dragging an opacity slider never loses focus. Text goes in with textContent;
// the only markup is from inspector.js (escaped) and shapeSvg (validated shape and colour).
import { matchesQuery, SENSITIVE_NOTE } from './definitions.js';
import { featureHtml, pickListHtml } from './inspector.js';
import { shapeSvg } from './shapes.js';
import { STATUS } from './store.js';
import { safeSourceUrl } from '../sources/source-url.js';

let uid = 0;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function button(text, action, className = 'ovl-btn') {
  const node = el('button', className, text);
  node.type = 'button';
  node.dataset.act = action;
  return node;
}

function linkOrText(url, label) {
  const safe = safeSourceUrl(url);
  if (!safe) return el('span', null, label);
  const anchor = el('a', null, label);
  anchor.href = safe;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  return anchor;
}

const number = (value) => Number(value || 0).toLocaleString('en-US');

export function statusText(record) {
  const { status, view, definition, data } = record;
  switch (status) {
    case STATUS.loading: return data ? 'Updating…' : 'Loading…';
    case STATUS.failed: return 'Failed to load';
    case STATUS.zoom: return `Zoom in to see · from zoom ${definition.minZoom}`;
    case STATUS.empty: return 'Nothing mapped in this area';
    case STATUS.ready: {
      if (definition.kind === 'raster') return 'Showing';
      if (!view.shown) return 'None in view';
      return `${number(view.shown)} in view${view.grouped ? ` · ${number(view.grouped)} grouped` : ''}`;
    }
    default: return '';
  }
}

export function createPanel({ host, groups, store, styleOf, run, onZoomTo, onShare, rejected = [] }) {
  const id = `ovl${uid += 1}`;
  const root = el('div', 'ovl');
  root.setAttribute('role', 'region');
  root.setAttribute('aria-labelledby', `${id}-title`);

  const head = el('div', 'ovl-head');
  const title = el('h2', 'ovl-title', 'Layers');
  title.id = `${id}-title`;
  const activeCount = el('span', 'ovl-active', '');
  const clearButton = button('Turn all off', 'clear');
  const shareButton = button('Copy link', 'share');
  head.append(title, activeCount, clearButton, shareButton);

  const searchLabel = el('label', 'ovl-search');
  const searchText = el('span', 'ovl-sr', 'Search layers');
  const search = el('input');
  search.type = 'search';
  search.placeholder = 'Search layers, groups or sources';
  search.autocomplete = 'off';
  searchLabel.append(searchText, search);

  const summary = el('p', 'ovl-summary', '');
  const notice = el('p', 'ovl-notice', '');
  notice.setAttribute('role', 'status');

  const inspector = el('section', 'ovl-inspector');
  inspector.hidden = true;
  inspector.tabIndex = -1;
  inspector.setAttribute('aria-label', 'Selected map feature');
  const inspectorBody = el('div', 'ovl-inspect-body');
  const inspectorBar = el('div', 'ovl-inspect-bar');
  const backButton = button('Back to list', 'back');
  backButton.hidden = true;
  const closeButton = button('Close', 'close-inspector');
  inspectorBar.append(backButton, closeButton);
  inspector.append(inspectorBar, inspectorBody);

  const groupList = el('div', 'ovl-groups');
  const empty = el('p', 'ovl-empty', 'No layers match your search.');
  empty.hidden = true;

  const legend = el('section', 'ovl-legend');
  legend.setAttribute('aria-label', 'Key for the layers that are on');
  const legendTitle = el('h3', 'ovl-h3', 'Key');
  const legendList = el('ul', 'ovl-legend-list');
  legend.append(legendTitle, legendList);
  legend.hidden = true;

  root.append(head, searchLabel, summary, notice, inspector, groupList, empty, legend);
  if (!groups.length) {
    const none = el('p', 'ovl-empty', 'No layer packs are loaded.');
    root.insertBefore(none, groupList);
  }
  if (rejected.length) {
    const note = el('p', 'ovl-note', `${rejected.length} layer definition${rejected.length === 1 ? '' : 's'} could not be used and ${rejected.length === 1 ? 'is' : 'are'} left out.`);
    note.title = rejected.map((item) => `${item.id || 'unnamed'}: ${item.errors.join('; ')}`).join('\n');
    root.append(note);
  }

  const rows = new Map();
  const groupViews = [];
  for (const group of groups) {
    const details = el('details', 'ovl-group');
    details.open = true;
    const head2 = el('summary', 'ovl-group-head');
    const name = el('span', 'ovl-group-name', group.name);
    const count = el('span', 'ovl-group-count', '');
    head2.append(name, count);
    const groupOff = button('Turn group off', 'group-off', 'ovl-btn ovl-btn-small');
    groupOff.dataset.group = group.name;
    groupOff.hidden = true;
    const list = el('ul', 'ovl-rows');
    details.append(head2, groupOff, list);
    groupList.append(details);
    const view = { group, details, count, groupOff, ids: group.layers.map((layer) => layer.id) };
    groupViews.push(view);

    for (const definition of group.layers) {
      const style = styleOf(definition.id);
      const row = el('li', 'ovl-row');
      row.dataset.id = definition.id;
      const line = el('div', 'ovl-row-main');
      const label = el('label', 'ovl-toggle');
      const input = el('input');
      input.type = 'checkbox';
      input.setAttribute('role', 'switch');
      input.dataset.toggle = definition.id;
      const swatch = el('span', 'ovl-swatch');
      swatch.innerHTML = shapeSvg(style.shape, style.color, definition.kind, 18);
      const nameText = el('span', 'ovl-name', definition.name);
      label.append(input, swatch, nameText);
      line.append(label);
      if (definition.sensitivity === 'sensitive') {
        const badge = el('span', 'ovl-badge', 'Sensitive');
        line.append(badge);
      }
      const state = el('span', 'ovl-state', '');
      state.id = `${id}-${definition.id}-state`;
      input.setAttribute('aria-describedby', state.id);
      line.append(state);
      row.append(line);
      if (definition.sensitivity === 'sensitive') row.append(el('p', 'ovl-sens-note', definition.sensitiveNote || SENSITIVE_NOTE));

      const controls = el('div', 'ovl-controls');
      controls.hidden = true;
      const opacityLabel = el('label', 'ovl-opacity');
      const opacityText = el('span', null, 'Opacity');
      const opacity = el('input');
      opacity.type = 'range';
      opacity.min = '10';
      opacity.max = '100';
      opacity.step = '10';
      opacity.value = '100';
      opacity.dataset.opacity = definition.id;
      opacity.setAttribute('aria-label', `${definition.name} opacity`);
      opacityLabel.append(opacityText, opacity);
      const error = el('span', 'ovl-error', '');
      const retry = button('Retry', 'retry', 'ovl-btn ovl-btn-small');
      retry.dataset.id = definition.id;
      retry.hidden = true;
      const zoom = button('Zoom in', 'zoom', 'ovl-btn ovl-btn-small');
      zoom.dataset.id = definition.id;
      zoom.hidden = true;
      controls.append(opacityLabel, error, retry, zoom);
      row.append(controls);

      const about = el('details', 'ovl-about');
      about.append(el('summary', null, 'About this layer'));
      const facts = el('dl', 'ovl-facts');
      const fact = (term, value) => {
        if (!value) return;
        const dd = el('dd');
        if (typeof value === 'string') dd.textContent = value;
        else dd.append(value);
        facts.append(el('dt', null, term), dd);
      };
      fact('What', definition.description);
      fact('Coverage', definition.coverage || 'Not stated by the source');
      fact('Source', linkOrText(definition.source.url, definition.source.name));
      fact('Licence', definition.source.license ? linkOrText(definition.source.licenseUrl, definition.source.license) : 'Not stated');
      fact('As of', definition.asOf || 'Not stated');
      fact('Shown from', definition.minZoom ? `zoom ${definition.minZoom}` : '');
      fact('Credit', definition.source.attribution);
      about.append(facts);
      row.append(about);
      list.append(row);
      rows.set(definition.id, { row, input, state, controls, opacity, retry, zoom, error, definition, group: view });
    }
  }

  function updateRow(layerId) {
    const view = rows.get(layerId);
    const record = store.get(layerId);
    if (!view || !record) return;
    view.input.checked = record.on;
    view.row.classList.toggle('is-on', record.on);
    view.row.dataset.status = record.status;
    view.state.textContent = statusText(record);
    view.controls.hidden = !record.on;
    const percent = String(Math.round(record.opacity * 100));
    if (view.opacity.value !== percent && globalThis.document?.activeElement !== view.opacity) view.opacity.value = percent;
    view.retry.hidden = record.status !== STATUS.failed;
    view.error.textContent = record.status === STATUS.failed ? record.error : '';
    view.zoom.hidden = record.status !== STATUS.zoom;
  }

  function updateGroups() {
    let on = 0;
    for (const view of groupViews) {
      const count = view.ids.filter((layerId) => store.get(layerId).on).length;
      on += count;
      view.count.textContent = `${count} of ${view.ids.length} on`;
      view.groupOff.hidden = count === 0;
    }
    activeCount.textContent = on ? `${on} on` : 'All off';
    clearButton.disabled = on === 0;
  }

  function updateLegend() {
    const active = store.active();
    legend.hidden = active.length === 0;
    legendList.replaceChildren(...active.map((record) => {
      const style = styleOf(record.definition.id);
      const item = el('li', 'ovl-legend-item');
      const swatch = el('span', 'ovl-swatch');
      swatch.innerHTML = shapeSvg(style.shape, style.color, record.definition.kind, 14);
      item.append(swatch, el('span', 'ovl-name', record.definition.name), el('span', 'ovl-legend-state', statusText(record)));
      return item;
    }));
  }

  function updateSummary() {
    let shown = 0;
    let grouped = 0;
    let failed = 0;
    let loading = 0;
    for (const record of store.active()) {
      shown += record.status === STATUS.ready ? record.view.shown : 0;
      grouped += record.status === STATUS.ready ? record.view.grouped : 0;
      failed += record.status === STATUS.failed ? 1 : 0;
      loading += record.status === STATUS.loading ? 1 : 0;
    }
    const parts = [];
    if (shown) parts.push(`${number(shown)} features in view`);
    if (grouped) parts.push(`${number(grouped)} grouped into counts`);
    if (loading) parts.push(`${loading} loading`);
    if (failed) parts.push(`${failed} failed`);
    summary.textContent = parts.join(' · ');
  }

  function applySearch() {
    const query = search.value;
    let any = false;
    for (const view of groupViews) {
      let visible = 0;
      for (const layerId of view.ids) {
        const row = rows.get(layerId);
        const match = matchesQuery(row.definition, query);
        row.row.hidden = !match;
        if (match) visible += 1;
      }
      view.details.hidden = visible === 0;
      if (query && visible) view.details.open = true;
      any ||= visible > 0;
    }
    empty.hidden = any || !groups.length;
  }

  let picks = [];
  function showFeature(pick) {
    inspectorBody.innerHTML = featureHtml(pick);
    backButton.hidden = picks.length < 2;
  }
  function showPicks(list) {
    picks = list;
    inspector.hidden = false;
    if (list.length === 1) showFeature(list[0]);
    else {
      inspectorBody.innerHTML = pickListHtml(list);
      backButton.hidden = true;
    }
    inspector.focus({ preventScroll: false });
  }
  function closeInspector() {
    inspector.hidden = true;
    inspectorBody.replaceChildren();
    picks = [];
  }

  root.addEventListener('change', (event) => {
    const target = event.target;
    if (target.dataset.toggle) run('layers.set', { ids: [target.dataset.toggle], on: target.checked });
    if (target.dataset.opacity) run('layers.set', { ids: [target.dataset.opacity], opacity: Number(target.value) / 100 });
  });
  root.addEventListener('input', (event) => {
    const target = event.target;
    if (target === search) applySearch();
    // Live preview while dragging; the change event above records the final value.
    else if (target.dataset.opacity) store.setOpacity(target.dataset.opacity, Number(target.value) / 100);
  });
  root.addEventListener('click', (event) => {
    const target = event.target.closest('button');
    if (!target || !root.contains(target)) return;
    const action = target.dataset.act;
    if (action === 'clear') run('layers.clear', {});
    else if (action === 'share') onShare();
    else if (action === 'retry') store.retry(target.dataset.id);
    else if (action === 'zoom') onZoomTo(store.get(target.dataset.id).definition.minZoom);
    else if (action === 'group-off') {
      const view = groupViews.find((item) => item.group.name === target.dataset.group);
      const ids = view.ids.filter((layerId) => store.get(layerId).on);
      if (ids.length) run('layers.set', { ids, on: false });
    } else if (action === 'close-inspector') closeInspector();
    else if (action === 'back') {
      inspectorBody.innerHTML = pickListHtml(picks);
      backButton.hidden = true;
    } else if (target.dataset.pick != null) {
      const pick = picks[Number(target.dataset.pick)];
      if (pick) showFeature(pick);
    }
  });
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !inspector.hidden) { closeInspector(); event.stopPropagation(); }
  });

  host.append(root);
  for (const layerId of rows.keys()) updateRow(layerId);
  updateGroups();
  updateLegend();

  let countsFrame = null;
  return {
    root,
    update(change) {
      if (change?.id) updateRow(change.id);
      else for (const layerId of rows.keys()) updateRow(layerId);
      updateGroups();
      updateLegend();
      updateSummary();
    },
    // Counts change after every redraw; refresh the text on the next frame at most.
    refreshCounts() {
      if (countsFrame != null) return;
      countsFrame = (globalThis.requestAnimationFrame || ((fn) => setTimeout(fn, 16)))(() => {
        countsFrame = null;
        for (const record of store.active()) updateRow(record.definition.id);
        updateLegend();
        updateSummary();
      });
    },
    showPicks,
    closeInspector,
    notify(text) { notice.textContent = text; },
    focus() { search.focus(); },
    destroy() { root.remove(); },
  };
}
