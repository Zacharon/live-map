// Investigation state without the DOM: what is selected, the shared filters, the person's own graph
// nodes and links, and case files. The panel and the agent commands both drive this object.
import { loadConflictRecords, CONFLICT_RELEASES, CONFLICT_WINDOW } from '../overlays/packs/conflict.js';
import { abortable } from '../overlays/packs/_snapshot.js';
import { applyFilters, deathTotals, facetCounts, FACETS, sortItems, timeBins, timeExtent } from './analysis.js';
import { buildBrief } from './brief.js';
import { CASE_SCHEMA, deleteCase, loadCases, newCaseId, saveCase, snapshotItem, validateCase } from './case-file.js';
import { buildGraph, LIMITS as GRAPH_LIMITS } from './graph.js';
import { conflictItem, ITEM_KINDS, itemsFromOverlays, itemsFromState, plain, selectInBbox } from './items.js';

export const MAX_SELECTION = 5000;

export function createInvestigation({ getState = () => ({}), getOverlayStore = () => null, loadConflict = loadConflictRecords, storage = null, now = () => Date.now(), random = Math.random } = {}) {
  let conflictItems = null;
  let conflictStatus = 'not-loaded';
  let conflictError = '';
  let conflictPromise = null;
  const s = {
    selection: [], label: '', bbox: null, kinds: [...ITEM_KINDS], truncated: 0,
    range: null, facets: {}, focus: null,
    user: { nodes: [], links: [] }, settings: { km: 25, hours: 24 },
    notes: '', caseId: null, caseName: '', fromCase: false,
  };
  let seq = 0;

  async function ensureConflict(signal) {
    if (conflictItems) return conflictItems;
    if (!conflictPromise) {
      conflictStatus = 'loading';
      // The shared load takes no caller's signal: one caller leaving must not fail the others.
      conflictPromise = loadConflict({})
        .then((records) => {
          conflictItems = records.map(conflictItem).filter(Boolean);
          conflictStatus = 'ready';
          return conflictItems;
        })
        .catch((error) => {
          conflictPromise = null;
          conflictStatus = 'failed';
          conflictError = plain(error?.message, 140) || 'Conflict data could not be loaded.';
          throw error;
        });
    }
    return abortable(conflictPromise, signal);
  }

  function overlayStore() {
    try { return getOverlayStore() || null; } catch { return null; }
  }

  function allItems() {
    return [...itemsFromState(getState() || {}), ...itemsFromOverlays(overlayStore()), ...(conflictItems || [])];
  }

  function activeLayers() {
    const store = overlayStore();
    if (!store?.records) return [];
    return store.records().filter((record) => record.on && record.data && !record.definition.id.startsWith('conflict-')).map((record) => ({ id: record.definition.id, name: record.definition.name }));
  }

  async function select({ bbox, label = 'Selected area', kinds = s.kinds, signal } = {}) {
    const ticket = ++seq;
    const wanted = kinds.filter((kind) => ITEM_KINDS.includes(kind));
    let warning = '';
    if (wanted.includes('conflict')) {
      try { await ensureConflict(signal); } catch { warning = `Conflict events left out: ${conflictError}`; }
    }
    if (ticket !== seq || signal?.aborted) return { stale: true };
    const found = selectInBbox(allItems(), bbox, wanted);
    s.selection = found.slice(0, MAX_SELECTION);
    s.truncated = Math.max(0, found.length - MAX_SELECTION);
    s.bbox = bbox;
    s.label = plain(label, 80) || 'Selected area';
    s.kinds = wanted;
    s.range = null;
    s.facets = {};
    s.focus = null;
    s.caseId = null;
    s.caseName = '';
    s.fromCase = false;
    return { ...summary(), warning };
  }

  const filtered = () => applyFilters(s.selection, { range: s.range, facets: s.facets });
  const facetOnly = () => applyFilters(s.selection, { facets: s.facets });

  function summary({ top = 5 } = {}) {
    const items = filtered();
    const byKind = Object.fromEntries(ITEM_KINDS.map((kind) => [kind, items.filter((item) => item.kind === kind).length]));
    const extent = timeExtent(items);
    return {
      label: s.label,
      bbox: s.bbox,
      fromCase: s.fromCase,
      selected: s.selection.length,
      shown: items.length,
      leftOutOverLimit: s.truncated,
      byKind,
      timeFilter: s.range,
      timeExtent: extent ? { from: new Date(extent.from).toISOString(), to: new Date(extent.to).toISOString() } : null,
      facets: Object.fromEntries(FACETS.filter((f) => f.key !== 'kind').map((f) => [f.key, facetCounts(items, f.key, top)])),
      conflictDeaths: byKind.conflict ? deathTotals(items) : undefined,
      approximatePlaces: items.filter((item) => item.precision?.approximate).length,
      conflictData: conflictStatus === 'ready'
        ? `UCDP Candidate ${CONFLICT_RELEASES.join(' and ')}, events dated ${CONFLICT_WINDOW.from} to ${CONFLICT_WINDOW.to}; provisional, not live`
        : conflictStatus === 'failed' ? `not loaded: ${conflictError}` : conflictStatus,
      note: 'Counts of loaded items only; no scores. Reports cover only what this page loaded.',
    };
  }

  function setRange(range) { s.range = range && range.from <= range.to ? { from: range.from, to: range.to } : null; }
  function toggleFacet(key, value) {
    const values = new Set(s.facets[key] || []);
    if (values.has(value)) values.delete(value); else values.add(value);
    s.facets = { ...s.facets, [key]: values };
    if (!values.size) delete s.facets[key];
  }
  function clearFacets() { s.facets = {}; }

  function graph() {
    // Newest first, so a large selection draws its most recent items.
    return buildGraph(sortItems(filtered(), 'time', 'desc'), { km: s.settings.km, hours: s.settings.hours, user: s.user });
  }

  function addUserNode(label, note = '') {
    if (s.user.nodes.length >= GRAPH_LIMITS.userNodes) throw new Error(`At most ${GRAPH_LIMITS.userNodes} of your own nodes`);
    const text = plain(label, 120);
    if (!text) throw new Error('Give the node a name');
    const node = { id: `user:n${now().toString(36)}${Math.floor(random() * 1e6).toString(36)}`, label: text, note: plain(note, 2000) };
    s.user = { ...s.user, nodes: [...s.user.nodes, node] };
    return node;
  }
  function addUserLink(from, to, label = 'related') {
    if (!from || !to || from === to) throw new Error('Choose two different nodes');
    if (s.user.links.length >= GRAPH_LIMITS.userLinks) throw new Error(`At most ${GRAPH_LIMITS.userLinks} of your own links`);
    const link = { id: `user:l${now().toString(36)}${Math.floor(random() * 1e6).toString(36)}`, from, to, label: plain(label, 120) || 'related' };
    s.user = { ...s.user, links: [...s.user.links, link] };
    return link;
  }
  function removeUser(id) {
    s.user = { nodes: s.user.nodes.filter((n) => n.id !== id), links: s.user.links.filter((l) => l.id !== id && l.from !== id && l.to !== id) };
  }

  function brief(scope) {
    const state = getState() || {};
    return buildBrief(allItems(), scope, { hours: state.hours, conflictLoaded: conflictStatus === 'ready', activeLayers: activeLayers() });
  }

  function toCase(name, view = null) {
    const stamp = new Date(now()).toISOString();
    const items = filtered().slice(0, 500).map(snapshotItem);
    return {
      schema: CASE_SCHEMA,
      id: s.caseId || newCaseId(now(), random),
      name: plain(name, 80) || s.caseName || s.label || 'Untitled case',
      createdAt: stamp,
      updatedAt: stamp,
      notes: s.notes,
      view,
      range: s.range,
      settings: s.settings,
      items,
      graph: { nodes: s.user.nodes, links: s.user.links.filter((l) => items.some((i) => i.uid === l.from || i.uid === l.to) || l.from.startsWith('user:') || l.to.startsWith('user:')) },
    };
  }

  function save(name, view) {
    const value = toCase(name, view);
    const existing = loadCases(storage);
    const prior = existing.find((c) => c.id === value.id);
    if (prior) value.createdAt = prior.createdAt;
    const result = saveCase(storage, value, existing);
    if (result.ok) { s.caseId = value.id; s.caseName = value.name; }
    return { ...result, value };
  }

  /** Opens a validated case: its saved items become the selection, independent of what is loaded now. */
  function open(raw) {
    const checked = validateCase(raw);
    if (!checked.ok) return checked;
    const value = checked.value;
    s.selection = value.items.map((item) => ({ ...item, fromCase: true }));
    s.truncated = 0;
    s.label = value.name;
    s.bbox = null;
    s.range = value.range;
    s.facets = {};
    s.focus = null;
    s.user = { nodes: value.graph.nodes, links: value.graph.links };
    s.settings = value.settings;
    s.notes = value.notes;
    s.caseId = value.id;
    s.caseName = value.name;
    s.fromCase = true;
    return checked;
  }

  return {
    state: s,
    select, summary, filtered, facetOnly, setRange, toggleFacet, clearFacets, graph, brief,
    addUserNode, addUserLink, removeUser, toCase, save, open,
    cases: () => loadCases(storage),
    removeCase: (id) => deleteCase(storage, id),
    allItems,
    ensureConflict,
    conflict: () => ({ status: conflictStatus, error: conflictError, count: conflictItems?.length ?? 0 }),
    bins: () => timeBins(facetOnly()),
    setNotes(text) { s.notes = typeof text === 'string' ? text.slice(0, 20000) : ''; },
    setSettings({ km, hours }) {
      if (Number.isFinite(km)) s.settings.km = Math.min(500, Math.max(0.1, km));
      if (Number.isFinite(hours)) s.settings.hours = Math.min(24 * 90, Math.max(0.1, hours));
    },
    setFocus(uid) { s.focus = uid || null; },
  };
}
