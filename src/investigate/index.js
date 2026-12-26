// Investigate: select reports, contacts, map layer features and UCDP conflict events by box or by the
// current view; see them as a table, counts by type, source, severity and country, and a shared
// timeline whose brush filters every view; a link graph with reasons; case files; and a country or
// area brief. Works on public data already loaded. Nothing loads or draws until the person acts.
// Contract: docs/EXPANSION_PLAN.md (module contract). Docs: docs/INVESTIGATE.md.
import { FACETS, formatItemTime, sortItems } from './analysis.js';
import { briefText, knownCountries } from './brief.js';
import { caseToHtml, caseToMarkdown, exportCaseJson, parseCaseJson } from './case-file.js';
import { createInvestigation } from './core.js';
import { clear, download, h, safeFileName } from './dom.js';
import { LINK_TYPES, neighbours } from './graph.js';
import { forceLayout } from './layout.js';
import { createGraphView, KIND_NAMES } from './graph-view.js';
import { ITEM_KINDS, KIND_LABELS, normalizeBbox } from './items.js';
import { createMapLayer } from './map-layer.js';
import { createTimeline } from './timeline.js';

const TABLE_ROWS = 300;
const IMPORT_BYTES = 2_000_000;
const TABS = [['table', 'Table'], ['charts', 'Counts'], ['graph', 'Links'], ['brief', 'Brief'], ['cases', 'Cases']];
const bboxSchema = { type: 'object', required: ['west', 'south', 'east', 'north'], properties: {
  west: { type: 'number', minimum: -180, maximum: 180 }, south: { type: 'number', minimum: -90, maximum: 90 },
  east: { type: 'number', minimum: -180, maximum: 180 }, north: { type: 'number', minimum: -90, maximum: 90 },
} };

function currentBbox(map, getGlobe) {
  try {
    const globe = getGlobe?.();
    if (globe?.ok && globe.currentBbox) {
      const b = normalizeBbox(globe.currentBbox());
      if (b) return { bbox: b, label: 'Globe view' };
    }
  } catch { /* fall back to the flat map */ }
  if (!map?.getBounds) return null;
  const bounds = map.getBounds();
  const west = bounds.getWest();
  const east = bounds.getEast();
  // A view wider than the world selects everything in latitude range.
  const wide = east - west >= 360;
  const wrap = (lon) => ((((lon + 180) % 360) + 360) % 360) - 180;
  const bbox = normalizeBbox({ west: wide ? -180 : wrap(west), east: wide ? 180 : wrap(east), south: Math.max(-90, bounds.getSouth()), north: Math.min(90, bounds.getNorth()) });
  return bbox ? { bbox, label: 'Map view' } : null;
}

function currentView(map) {
  if (!map?.getCenter) return null;
  const c = map.getCenter();
  return { lat: Math.round(c.lat * 1e4) / 1e4, lon: Math.round(c.lng * 1e4) / 1e4, zoom: map.getZoom() };
}

export function mountInvestigate({ map, L = globalThis.L, getGlobe = () => null, host, getState = () => ({}), commands = null, announce = () => {}, storage = null, getOverlays = null, openReport = null }) {
  if (!host) throw new Error('mountInvestigate needs a host element');
  const core = createInvestigation({ getState, storage, getOverlayStore: () => getOverlays?.()?.store || null });
  const layer = createMapLayer({ map, L });
  const disposers = [];
  let built = false;
  let opened = false;
  let tab = 'table';
  let sort = { key: 'time', direction: 'desc' };
  let selectController = null;

  host.classList.add('lm-investigate');
  // ---------- skeleton (built on first open, so mounting costs nothing) ----------
  const status = h('p', { class: 'lm-inv-status', role: 'status' });
  const kindBoxes = ITEM_KINDS.map((kind) => h('input', { type: 'checkbox', checked: true, value: kind }));
  const viewButton = h('button', { type: 'button', class: 'lm-primary', onclick: () => selectView() }, 'Use current view');
  // While a box is being drawn the panel shrinks to the status line and this button, so the map is free.
  const cancelBoxButton = h('button', { type: 'button', class: 'lm-inv-cancel-box', hidden: true, onclick: () => { stopDrawing(); status.textContent = 'Box drawing cancelled.'; boxButton.focus(); } }, 'Cancel box');
  const boxButton = h('button', { type: 'button', onclick: () => drawBox(), disabled: !layer.available }, 'Draw a box');
  const clearButton = h('button', { type: 'button', onclick: () => clearSelection() }, 'Clear');
  const timeline = createTimeline({ onBrush: (range) => { core.setRange(range); refresh({ keepTimeline: true }); }, announce });
  const tabButtons = TABS.map(([id, label]) => h('button', { type: 'button', role: 'tab', id: `lm-inv-tab-${id}`, 'aria-controls': `lm-inv-panel-${id}`, 'aria-selected': id === tab ? 'true' : 'false', tabindex: id === tab ? '0' : '-1', onclick: () => setTab(id), onkeydown: (event) => tabKeys(event, id) }, label));
  const panels = Object.fromEntries(TABS.map(([id]) => [id, h('div', { role: 'tabpanel', id: `lm-inv-panel-${id}`, 'aria-labelledby': `lm-inv-tab-${id}`, class: 'lm-inv-panel', hidden: id !== tab })]));
  const detail = h('div', { class: 'lm-inv-detail', 'aria-live': 'polite' });
  const graphView = createGraphView({ onSelect: (id) => focusItem(id, { from: 'graph' }) });

  function build() {
    if (built) return;
    built = true;
    host.append(
      h('p', { class: 'lm-inv-note' }, 'Works on public data already loaded in this page and the UCDP conflict snapshot. Automatic links show shared records, names as published, or nearness; never cause or intent. Not for targeting or locating people.'),
      h('div', { class: 'lm-inv-row' }, viewButton, boxButton, clearButton),
      h('fieldset', { class: 'lm-inv-kinds' }, h('legend', {}, 'Include'), ...kindBoxes.map((box) => h('label', {}, box, ` ${KIND_LABELS[box.value]}s`))),
      status, cancelBoxButton,
      timeline.element,
      h('div', { class: 'lm-inv-tabs', role: 'tablist', 'aria-label': 'Investigation views' }, ...tabButtons),
      ...Object.values(panels),
      detail,
    );
    status.textContent = 'Nothing selected. Use the current view or draw a box on the map.';
    renderCases();
  }

  // ---------- selection ----------
  const kinds = () => kindBoxes.filter((box) => box.checked).map((box) => box.value);

  async function runSelect(bbox, label) {
    selectController?.abort();
    selectController = new AbortController();
    if (kinds().includes('conflict') && core.conflict().status !== 'ready') status.textContent = 'Loading the UCDP conflict snapshot (about 2 MB, once)…';
    else status.textContent = 'Selecting…';
    const result = await core.select({ bbox, label, kinds: kinds(), signal: selectController.signal });
    // Closed during the load (close() aborts it) gives stale. A select run by the agent with the panel closed
    // returns its counts and draws nothing: closing removes the tool's marks.
    if (result.stale || !opened) return result;
    layer.setBox?.(bbox);
    refresh();
    const message = `${label}: ${result.selected} item${result.selected === 1 ? '' : 's'} selected${result.leftOutOverLimit ? `, ${result.leftOutOverLimit} more left out over the limit` : ''}.${result.warning ? ` ${result.warning}` : ''}`;
    if (!result.selected) status.textContent = message; // refresh() writes the status only when there are items.
    announce(message);
    return result;
  }

  function selectView() {
    const view = currentBbox(map, getGlobe);
    if (!view) { status.textContent = 'The map view is not available.'; return null; }
    return runSelect(view.bbox, view.label);
  }

  function stopDrawing() {
    layer.cancelBox();
    host.classList.remove('is-drawing');
    cancelBoxButton.hidden = true;
  }

  function drawBox() {
    const tell = (text) => { status.textContent = text; announce(text); };
    const ok = layer.startBox({
      onFirst: () => tell('Now click or tap the opposite corner.'),
      onDone: (bbox) => { stopDrawing(); runSelect(bbox, 'Drawn box'); },
      onCancel: () => { stopDrawing(); tell('Box drawing cancelled.'); },
    });
    if (ok) {
      host.classList.add('is-drawing');
      cancelBoxButton.hidden = false;
      tell('Click or tap one corner of the area on the map.');
    }
  }

  function clearSelection() {
    selectController?.abort();
    core.select({ bbox: null, label: '', kinds: [] });
    layer.clear();
    refresh();
    status.textContent = 'Selection cleared.';
  }

  // ---------- rendering ----------
  function setTab(id) {
    tab = id;
    for (const button of tabButtons) {
      const on = button.id === `lm-inv-tab-${id}`;
      button.setAttribute('aria-selected', String(on));
      button.tabIndex = on ? 0 : -1;
    }
    for (const [key, panel] of Object.entries(panels)) panel.hidden = key !== id;
    renderTab();
  }
  function tabKeys(event, id) {
    const index = TABS.findIndex(([key]) => key === id);
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = TABS[(index + step + TABS.length) % TABS.length][0];
    setTab(next);
    tabButtons.find((b) => b.id === `lm-inv-tab-${next}`).focus();
  }

  function refresh({ keepTimeline = false } = {}) {
    if (!built) return;
    const s = core.state;
    const shown = core.filtered();
    if (!keepTimeline) {
      const bins = core.bins();
      timeline.update({ ...bins, extent: bins.bins.length ? { from: bins.bins[0].from, to: bins.bins.at(-1).to } : null }, s.range);
    }
    if (s.selection.length) {
      const sum = core.summary();
      const parts = ITEM_KINDS.filter((kind) => sum.byKind[kind]).map((kind) => `${sum.byKind[kind]} ${KIND_LABELS[kind].toLowerCase()}${sum.byKind[kind] === 1 ? '' : 's'}`);
      status.textContent = `${s.label}${s.fromCase ? ' (saved case)' : ''}: ${shown.length} of ${s.selection.length} shown${parts.length ? ` (${parts.join(', ')})` : ''}${sum.approximatePlaces ? `; ${sum.approximatePlaces} with an approximate place` : ''}.`;
    }
    layer.show(shown, { onPick: (uid) => focusItem(uid, { from: 'map' }), focusUid: s.focus });
    renderTab();
    renderDetail();
  }

  function renderTab() {
    if (!built) return;
    if (tab === 'table') renderTable();
    else if (tab === 'charts') renderCharts();
    else if (tab === 'graph') renderGraph();
    else if (tab === 'brief') renderBriefPanel();
    else if (tab === 'cases') renderCases();
  }

  function renderTable() {
    const panel = clear(panels.table);
    const items = sortItems(core.filtered(), sort.key, sort.direction);
    if (!items.length) { panel.append(h('p', { class: 'lm-inv-note' }, core.state.selection.length ? 'No items match the filters.' : 'Nothing selected yet.')); return; }
    const columns = [['kind', 'Kind'], ['title', 'Item'], ['type', 'Type'], ['source', 'Source'], ['time', 'Time (UTC)'], ['country', 'Country']];
    const head = h('tr', {}, columns.map(([key, label]) => h('th', { scope: 'col', 'aria-sort': sort.key === key ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none' },
      h('button', { type: 'button', class: 'lm-inv-sort', onclick: () => { sort = { key, direction: sort.key === key && sort.direction === 'desc' ? 'asc' : 'desc' }; renderTable(); } }, label))));
    const body = h('tbody');
    for (const item of items.slice(0, TABLE_ROWS)) {
      body.append(h('tr', { class: item.uid === core.state.focus ? 'is-focus' : '' },
        h('td', {}, KIND_LABELS[item.kind]),
        h('td', {}, h('button', { type: 'button', class: 'lm-inv-linkbutton', 'data-uid': item.uid, 'aria-pressed': item.uid === core.state.focus ? 'true' : 'false', onclick: () => focusItem(item.uid, { from: 'table' }) }, item.title),
          item.precision?.approximate ? h('span', { class: 'lm-inv-badge' }, 'approximate place') : null),
        h('td', {}, item.type || '—'),
        h('td', {}, item.source || '—'),
        h('td', {}, formatItemTime(item)),
        h('td', {}, item.country || '—')));
    }
    panel.append(h('div', { class: 'lm-inv-tablewrap' }, h('table', { class: 'lm-inv-table' }, h('caption', { class: 'lm-inv-sr' }, 'Selected items'), h('thead', {}, head), body)));
    if (items.length > TABLE_ROWS) panel.append(h('p', { class: 'lm-inv-note' }, `Showing the first ${TABLE_ROWS} of ${items.length}. Narrow the time filter or counts to see the rest.`));
  }

  function renderCharts() {
    const panel = clear(panels.charts);
    const items = core.filtered();
    if (!core.state.selection.length) { panel.append(h('p', { class: 'lm-inv-note' }, 'Nothing selected yet.')); return; }
    const facets = core.state.facets;
    if (Object.keys(facets).length) panel.append(h('button', { type: 'button', onclick: () => { core.clearFacets(); refresh(); } }, 'Clear count filters'));
    panel.append(h('p', { class: 'lm-inv-note' }, 'Press a bar to filter every view by it. Severity is only what a report gave; conflict events and map features are not rated.'));
    const counted = core.summary({ top: 10 });
    for (const facet of FACETS) {
      const rows = counted.facets[facet.key] || (facet.key === 'kind' ? ITEM_KINDS.map((kind) => ({ value: kind, count: items.filter((i) => i.kind === kind).length })).filter((r) => r.count) : []);
      const max = Math.max(1, ...rows.map((r) => r.count));
      const list = h('ul', { class: 'lm-inv-bars' });
      for (const row of rows) {
        const pressed = facets[facet.key]?.has(row.value) ? 'true' : 'false';
        list.append(h('li', {}, h('button', { type: 'button', class: 'lm-inv-barbutton', 'aria-pressed': pressed, disabled: row.other === true, onclick: () => { core.toggleFacet(facet.key, row.value); refresh(); } },
          h('span', { class: 'lm-inv-barlabel' }, facet.key === 'kind' ? KIND_LABELS[row.value] : row.value),
          h('span', { class: 'lm-inv-bartrack', 'aria-hidden': 'true' }, h('span', { class: 'lm-inv-barfill', style: `width:${Math.round((row.count / max) * 100)}%` })),
          h('span', { class: 'lm-inv-barcount' }, String(row.count)))));
      }
      panel.append(h('section', { class: 'lm-inv-facet' }, h('h3', {}, facet.label), rows.length ? list : h('p', { class: 'lm-inv-note' }, 'None.')));
    }
    const deaths = counted.conflictDeaths;
    if (deaths?.events) panel.append(h('p', { class: 'lm-inv-note' }, `UCDP fatality estimates as published for ${deaths.events} conflict events: best ${deaths.best} (low ${deaths.low}, high ${deaths.high})${deaths.missing ? `; ${deaths.missing} without an estimate` : ''}. Provisional.`));
  }

  function renderGraph() {
    const panel = clear(panels.graph);
    const s = core.state;
    const km = h('input', { type: 'number', min: '0.1', max: '500', step: '1', value: String(s.settings.km), 'aria-label': 'Near: within kilometres' });
    const hours = h('input', { type: 'number', min: '0.1', max: '2160', step: '1', value: String(s.settings.hours), 'aria-label': 'Near: within hours' });
    const apply = h('button', { type: 'button', onclick: () => { core.setSettings({ km: Number(km.value), hours: Number(hours.value) }); renderGraph(); } }, 'Apply');
    const graph = core.graph();
    panel.append(h('div', { class: 'lm-inv-row' }, h('label', {}, 'Near within ', km, ' km'), h('label', {}, 'and ', hours, ' h'), apply));
    const notes = [];
    if (graph.truncated) notes.push(`Only the ${graph.nodes.filter((n) => n.origin === 'data' && n.kind !== 'entity').length} newest items are drawn; narrow the selection or the time filter to see the rest.`);
    if (graph.skipped) notes.push(`${graph.skipped} item(s) with an approximate place get no "near" links.`);
    if (graph.limitReached) notes.push('The link limit (600) was reached; some links are not drawn.');
    if (notes.length) panel.append(h('p', { class: 'lm-inv-note' }, notes.join(' ')));
    const positions = forceLayout(graph);
    panel.append(graphView.element);
    graphView.render(graph, positions, s.focus);
    // The person's own nodes and links.
    const label = h('input', { type: 'text', maxlength: '120', placeholder: 'Name of your node', 'aria-label': 'Name of your own node' });
    const nodeOptions = () => graph.nodes.map((n) => h('option', { value: n.id }, `${KIND_NAMES[n.kind] || n.kind}: ${n.label.slice(0, 60)}`));
    const from = h('select', { 'aria-label': 'Link from' }, nodeOptions());
    const to = h('select', { 'aria-label': 'Link to' }, nodeOptions());
    const linkLabel = h('input', { type: 'text', maxlength: '120', placeholder: 'How they relate', 'aria-label': 'Link label' });
    const tryRun = (fn) => { try { fn(); renderGraph(); } catch (error) { status.textContent = error.message; } };
    panel.append(h('h3', {}, 'Your nodes and links'), h('p', { class: 'lm-inv-note' }, 'These are your own notes, drawn with dashed lines and kept apart from links found in the data.'),
      h('div', { class: 'lm-inv-row' }, label, h('button', { type: 'button', onclick: () => tryRun(() => { core.addUserNode(label.value); announce('Node added.'); }) }, 'Add node')),
      graph.nodes.length >= 2 ? h('div', { class: 'lm-inv-row' }, from, to, linkLabel, h('button', { type: 'button', onclick: () => tryRun(() => { core.addUserLink(from.value, to.value, linkLabel.value); announce('Link added.'); }) }, 'Add link')) : null);
    const mine = [...s.user.nodes.map((n) => ({ id: n.id, text: `Node: ${n.label}` })), ...s.user.links.map((l) => ({ id: l.id, text: `Link: ${l.label}` }))];
    if (mine.length) panel.append(h('ul', { class: 'lm-inv-mine' }, mine.map((m) => h('li', {}, m.text, ' ', h('button', { type: 'button', class: 'lm-danger', onclick: () => { core.removeUser(m.id); renderGraph(); } }, 'Remove')))));
  }

  function renderBriefPanel() {
    const panel = clear(panels.brief);
    const items = core.allItems();
    const select = h('select', { 'aria-label': 'Country' }, h('option', { value: '' }, 'Current view'), knownCountries(items).map((name) => h('option', { value: name }, name)));
    const out = h('div', { class: 'lm-inv-brief' });
    const show = () => {
      const scope = select.value ? { country: select.value } : (() => { const v = currentBbox(map, getGlobe); return v ? { bbox: v.bbox, label: v.label } : null; })();
      clear(out);
      if (!scope) { out.append(h('p', {}, 'The map view is not available.')); return; }
      const brief = core.brief(scope);
      const d = brief.conflict.deaths;
      out.append(
        h('h3', {}, brief.label),
        h('ul', {},
          h('li', {}, `Reports loaded: ${brief.reports.count}${brief.reports.byType.length ? ` (${brief.reports.byType.slice(0, 5).map((r) => `${r.value} ${r.count}`).join(', ')})` : ''}`),
          h('li', {}, `Hazard reports (natural hazards and weather): ${brief.hazards.count}`),
          h('li', {}, brief.conflict.count
            ? `UCDP conflict events: ${brief.conflict.count} (${brief.conflict.byType.map((r) => `${r.value} ${r.count}`).join(', ')}). Deaths as published: best ${d.best}, low ${d.low}, high ${d.high}${d.missing ? `, ${d.missing} without an estimate` : ''}. ${brief.conflict.approximate} with an approximate place, ${brief.conflict.flagged} flagged by UCDP for checking.`
            : 'UCDP conflict events: none in the loaded data for this scope.'),
          brief.conflict.parties.length ? h('li', {}, `Parties named most often: ${brief.conflict.parties.slice(0, 6).map((r) => `${r.value} (${r.count})`).join('; ')}`) : null,
          h('li', {}, `Mapped facilities and places counted: ${brief.facilities.count}${brief.facilities.byLayer.length ? ` (${brief.facilities.byLayer.slice(0, 4).map((r) => `${r.value} ${r.count}`).join(', ')})` : ''}`),
          brief.contacts == null ? null : h('li', {}, `Contacts reported in this area right now: ${brief.contacts}`)),
        h('h4', {}, 'Coverage'), h('ul', { class: 'lm-inv-coverage' }, brief.coverage.map((line) => h('li', {}, line))),
        h('button', { type: 'button', onclick: async () => { try { await globalThis.navigator.clipboard.writeText(briefText(brief)); announce('Brief copied.'); } catch { status.textContent = 'Copy is not allowed here.'; } } }, 'Copy as text'));
    };
    const conflictButton = core.conflict().status === 'ready' ? null : h('button', { type: 'button', onclick: async () => {
      status.textContent = 'Loading the UCDP conflict snapshot…';
      try { await core.ensureConflict(); status.textContent = 'Conflict data loaded.'; } catch { status.textContent = `Conflict data failed: ${core.conflict().error}`; }
      renderBriefPanel();
    } }, 'Load conflict data');
    panel.append(h('p', { class: 'lm-inv-note' }, 'Counts and names from loaded data only, each with its coverage. No scores or rankings.'),
      h('div', { class: 'lm-inv-row' }, select, h('button', { type: 'button', class: 'lm-primary', onclick: show }, 'Show brief'), conflictButton), out);
  }

  function linkRowsForBrief(value) {
    const graph = core.graph();
    const label = new Map(graph.nodes.map((n) => [n.id, n.label]));
    if (!value.items.length) return [];
    return graph.links.map((l) => ({ fromLabel: label.get(l.source) || l.source, toLabel: label.get(l.target) || l.target, reason: l.reason, origin: l.origin }));
  }

  function renderCases() {
    const panel = clear(panels.cases);
    const s = core.state;
    const name = h('input', { type: 'text', maxlength: '80', value: s.caseName || '', placeholder: 'Case name', 'aria-label': 'Case name' });
    const notes = h('textarea', { rows: '4', maxlength: '20000', 'aria-label': 'Case notes', oninput: () => core.setNotes(notes.value) });
    notes.value = s.notes;
    const fileInput = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: () => importFile(fileInput) });
    const exportAs = (kind) => {
      const value = core.toCase(name.value, currentView(map));
      const base = safeFileName(value.name);
      if (kind === 'json') download(`${base}.case.json`, exportCaseJson(value), 'application/json');
      else if (kind === 'md') download(`${base}.md`, caseToMarkdown(value, { links: linkRowsForBrief(value) }), 'text/markdown');
      else download(`${base}.html`, caseToHtml(value, { links: linkRowsForBrief(value) }), 'text/html');
      announce('Export ready.');
    };
    panel.append(
      h('p', { class: 'lm-inv-note' }, 'Cases are saved in this browser only (up to 20, 1.5 MB in all). They keep the shown items, your notes, your nodes and links, the time filter and the map view. Export to keep a copy.'),
      h('div', { class: 'lm-inv-row' }, name, h('button', { type: 'button', class: 'lm-primary', disabled: !s.selection.length, onclick: () => { const r = core.save(name.value, currentView(map)); status.textContent = r.ok ? `Saved "${r.value.name}" with ${r.value.items.length} items.` : r.error; announce(status.textContent); renderCases(); } }, 'Save case')),
      h('label', { class: 'lm-inv-block' }, 'Notes', notes),
      h('div', { class: 'lm-inv-row' },
        h('button', { type: 'button', disabled: !s.selection.length, onclick: () => exportAs('json') }, 'Export JSON'),
        h('button', { type: 'button', disabled: !s.selection.length, onclick: () => exportAs('md') }, 'Brief (Markdown)'),
        h('button', { type: 'button', disabled: !s.selection.length, onclick: () => exportAs('html') }, 'Brief (printable HTML)'),
        h('button', { type: 'button', onclick: () => fileInput.click() }, 'Import JSON'), fileInput));
    const cases = core.cases();
    panel.append(h('h3', {}, `Saved in this browser (${cases.length})`));
    if (!cases.length) panel.append(h('p', { class: 'lm-inv-note' }, 'No saved cases.'));
    else panel.append(h('ul', { class: 'lm-inv-cases' }, cases.map((c) => h('li', {},
      h('span', {}, `${c.name} · ${c.items.length} items · ${c.updatedAt.slice(0, 16).replace('T', ' ')} UTC`), ' ',
      h('button', { type: 'button', onclick: () => openCase(c) }, 'Open'),
      h('button', { type: 'button', class: 'lm-danger', onclick: () => { if (globalThis.confirm?.(`Delete the case "${c.name}" from this browser?`) === false) return; core.removeCase(c.id); renderCases(); } }, 'Delete')))));
  }

  function openCase(value) {
    const result = core.open(value);
    if (!result.ok) { status.textContent = `Case not opened: ${result.errors.join('; ')}`; return; }
    layer.setBox?.(null);
    if (result.value.view && map?.setView) map.setView([result.value.view.lat, result.value.view.lon], result.value.view.zoom, { animate: false });
    refresh();
    announce(`Opened case "${result.value.name}" with ${result.value.items.length} items.`);
  }

  async function importFile(input) {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > IMPORT_BYTES) { status.textContent = 'The file is larger than 2 MB.'; return; }
    const parsed = parseCaseJson(await file.text());
    if (!parsed.ok) { status.textContent = `Import refused: ${parsed.errors.join('; ')}`; return; }
    openCase(parsed.value);
  }

  // ---------- focus and detail ----------
  function focusItem(uid, { from } = {}) {
    core.setFocus(uid);
    const item = core.filtered().find((i) => i.uid === uid);
    if (item && from !== 'map') layer.show(core.filtered(), { onPick: (id) => focusItem(id, { from: 'map' }), focusUid: uid });
    if (from === 'map') refresh();
    else {
      renderDetail();
      if (tab === 'graph') graphView.select(uid);
      else if (tab === 'table') {
        renderTable();
        if (from === 'table') [...panels.table.querySelectorAll('button[data-uid]')].find((b) => b.dataset.uid === uid)?.focus();
      }
    }
    announce(item ? `Selected ${item.title}.` : 'Selected.');
  }

  function renderDetail() {
    clear(detail);
    const s = core.state;
    if (!s.focus) return;
    const item = core.filtered().find((i) => i.uid === s.focus);
    const graph = tab === 'graph' ? core.graph() : null;
    if (!item) {
      const node = graph?.nodes.find((n) => n.id === s.focus);
      if (node) detail.append(h('h3', {}, `${KIND_NAMES[node.kind]}: ${node.label}`), h('p', { class: 'lm-inv-note' }, node.origin === 'user' ? 'Your own node.' : 'A name exactly as published in the data. It is not a profile.'));
      return;
    }
    const rows = [
      ['Kind', KIND_LABELS[item.kind]], ['Type', item.type], ['Source', item.source], ['Time', formatItemTime(item) + (item.timeEnd && item.timeEnd !== item.time ? ` to ${formatItemTime(item, item.timeEnd)}` : '')],
      ['Date precision', item.precision?.date], ['Place', [item.place, item.country].filter(Boolean).join(', ')], ['Place precision', item.precision?.label],
      ['Position', item.lat != null ? `${item.lat.toFixed(3)}, ${item.lon.toFixed(3)}` : 'not mapped'],
      ['Deaths (UCDP)', item.deaths?.best != null ? `best ${item.deaths.best}, low ${item.deaths.low ?? '?'}, high ${item.deaths.high ?? '?'}` : null],
      ['Parties as published', item.entities?.filter((e) => e.role.startsWith('party')).map((e) => e.name).join('; ')],
      ['UCDP flag', item.flag], ['Severity as given', item.severity && item.severity !== 'unknown' ? item.severity : null],
      ['Publishers', item.publishers?.length ? item.publishers.join('; ') : null],
    ].filter(([, value]) => value);
    detail.append(h('h3', {}, item.title), h('dl', {}, rows.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])));
    const actions = h('div', { class: 'lm-inv-row' });
    if (item.lat != null && map) actions.append(h('button', { type: 'button', onclick: () => layer.focus(item) }, 'Show on map'));
    if (item.kind === 'report' && typeof openReport === 'function') actions.append(h('button', { type: 'button', onclick: () => openReport(item.id) }, 'Open report'));
    if (item.sourceUrl) actions.append(h('a', { href: item.sourceUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Source'));
    detail.append(actions);
    if (graph) {
      const links = neighbours(graph, item.uid);
      if (links.length) detail.append(h('h4', {}, 'Links'), h('ul', {}, links.slice(0, 30).map(({ link }) => h('li', {}, `${LINK_TYPES[link.type]}: ${link.reason}`))));
    }
  }

  // ---------- commands ----------
  const reg = (spec) => { if (commands?.register) { try { disposers.push(commands.register(spec)); } catch { /* registered by an earlier mount */ } } };
  reg({
    name: 'investigate.open', title: 'Open the investigation tool', effect: 'view',
    description: 'Open the investigation panel: select reports, contacts, map layer features and UCDP conflict events in an area, then see a table, counts, a timeline, a link graph, case files and a country brief.',
    input: { type: 'object', properties: { tab: { type: 'string', enum: TABS.map(([id]) => id) } } },
    async run({ tab: next } = {}) {
      if (commands?.run) await commands.run('tools.open', { tool: 'investigate' }, { actor: 'person' });
      api.open();
      if (next) setTab(next);
      return { open: true, tab };
    },
  });
  reg({
    name: 'investigate.select', title: 'Select items in an area', effect: 'view',
    description: 'Select loaded items inside a box (west, south, east, north in degrees; west greater than east crosses the dateline) or, without a box, the current map view. Marks are drawn only while the panel is open; with it closed you get the counts. kinds limits the kinds: report, contact, feature, conflict. Returns counts; conflict events come from the provisional UCDP Candidate snapshot, not live.',
    input: { type: 'object', properties: { bbox: bboxSchema, kinds: { type: 'array', maxItems: 4, items: { type: 'string', enum: ITEM_KINDS } }, label: { type: 'string', maxLength: 80 } } },
    async run({ bbox, kinds: only, label } = {}) {
      build();
      if (only) for (const box of kindBoxes) box.checked = only.includes(box.value);
      let area = null;
      if (bbox) {
        const clean = normalizeBbox(bbox);
        if (!clean) throw new Error('bbox is not valid: south must be below north');
        area = { bbox: clean, label: label || 'Requested area' };
      } else area = currentBbox(map, getGlobe);
      if (!area) throw new Error('The map view is not available');
      const result = await runSelect(area.bbox, label || area.label);
      return result.stale ? { stale: true } : core.summary();
    },
  });
  reg({
    name: 'investigate.summary', title: 'Summarise the selection', effect: 'read',
    description: 'Counts of the current investigation selection by kind, type, source, severity and country, its time range and the UCDP fatality estimates as published. With country, return a brief for that country from loaded data, with coverage notes. No scores.',
    input: { type: 'object', properties: { country: { type: 'string', maxLength: 80 }, top: { type: 'integer', minimum: 1, maximum: 20 } } },
    run({ country, top = 5 } = {}) {
      if (country) {
        const brief = core.brief({ country });
        return { brief: briefText(brief), counts: { reports: brief.reports.count, hazards: brief.hazards.count, conflictEvents: brief.conflict.count, facilities: brief.facilities.count }, coverage: brief.coverage };
      }
      return core.summary({ top });
    },
  });
  reg({
    name: 'investigate.case-save', title: 'Save the investigation as a case', effect: 'write',
    description: 'Save the shown items, notes, your own graph nodes and links, the time filter and the map view as a named case in this browser.',
    input: { type: 'object', required: ['name'], properties: { name: { type: 'string', maxLength: 80 }, notes: { type: 'string', maxLength: 20000 } } },
    run({ name, notes }) {
      if (!core.state.selection.length) throw new Error('Nothing is selected to save');
      if (notes !== undefined) core.setNotes(notes);
      const result = core.save(name, currentView(map));
      if (!result.ok) throw new Error(result.error);
      if (built && tab === 'cases') renderCases();
      return { id: result.value.id, name: result.value.name, items: result.value.items.length };
    },
  });

  const api = {
    open() {
      build();
      host.hidden = false;
      opened = true;
      refresh();
    },
    close() {
      opened = false;
      selectController?.abort();
      stopDrawing();
      // Closing removes the tool's marks from the map; the selection stays for next time.
      layer.clear();
      host.hidden = true;
    },
    destroy() {
      selectController?.abort();
      layer.destroy();
      for (const off of disposers) off?.();
      disposers.length = 0;
      clear(host);
      built = false;
      opened = false;
    },
    // For tests and the integrator.
    core,
    isOpen: () => opened,
  };
  return api;
}
