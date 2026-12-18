// Case files: validation, storage limits, import refusal and escaped briefs. Plus the core used by
// the panel and the agent commands.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CASE_LIMITS, CASE_SCHEMA, caseToHtml, caseToMarkdown, deleteCase, escapeMarkdown, loadCases, parseCaseJson, saveCase, snapshotItem, STORAGE_KEY, validateCase } from '../src/investigate/case-file.js';
import { createInvestigation } from '../src/investigate/core.js';
import { createMapLayer } from '../src/investigate/map-layer.js';
import { withDom } from './alerts-fake-dom.mjs';

const T0 = Date.parse('2026-12-10T00:00:00Z');
const memory = () => {
  const data = new Map();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); return true; }, data };
};
const hostile = '<img src=x onerror=alert(1)>**bold** [x](javascript:alert(1))';
const baseCase = (extra = {}) => ({
  schema: CASE_SCHEMA, id: 'case-1', name: 'Test case', createdAt: '2026-12-10T00:00:00Z', updatedAt: '2026-12-10T00:00:00Z', notes: 'line one\nline two',
  view: { lat: 10, lon: 20, zoom: 5 }, range: null, settings: { km: 25, hours: 24 },
  items: [{ uid: 'report:a', kind: 'report', id: 'a', title: hostile, type: 'Flood', source: 'Feed <b>A</b>', sourceUrl: 'https://example.org/a?x=1&y=2', lat: 10, lon: 20, time: T0, precision: { label: 'as given', approximate: false } }],
  graph: { nodes: [{ id: 'user:n1', label: 'Mine' }], links: [{ id: 'user:l1', from: 'user:n1', to: 'report:a', label: 'related' }] },
  ...extra,
});

test('a valid case round-trips and is cleaned', () => {
  const result = validateCase(baseCase());
  assert.equal(result.ok, true);
  assert.equal(result.value.items.length, 1);
  assert.equal(result.value.graph.links.length, 1);
  const again = parseCaseJson(JSON.stringify(result.value));
  assert.deepEqual(again.value, result.value);
});

test('import refuses wrong formats, bad items, unsafe urls and oversize files', () => {
  assert.equal(parseCaseJson('not json').ok, false);
  assert.equal(parseCaseJson(JSON.stringify({ schema: 'other' })).ok, false);
  assert.equal(parseCaseJson('x'.repeat(CASE_LIMITS.importBytes + 1)).ok, false);
  assert.equal(validateCase(baseCase({ id: '../../etc' })).ok, false);
  assert.equal(validateCase(baseCase({ items: [{ uid: 'evil:a', kind: 'evil', title: 'x' }] })).ok, false);
  const unsafe = validateCase(baseCase({ items: [{ ...baseCase().items[0], sourceUrl: 'javascript:alert(1)', lat: 999 }] }));
  assert.equal(unsafe.ok, true);
  assert.equal(unsafe.value.items[0].sourceUrl, '');
  assert.equal(unsafe.value.items[0].lat, null);
  const dangling = validateCase(baseCase({ graph: { nodes: [], links: [{ id: 'user:l9', from: 'report:zz', to: 'report:a', label: 'x' }] } }));
  assert.equal(dangling.value.graph.links.length, 0, 'links to missing nodes are dropped');
  const tooMany = validateCase(baseCase({ items: Array.from({ length: CASE_LIMITS.items + 1 }, (_, i) => ({ ...baseCase().items[0], uid: `report:${i}` })) }));
  assert.equal(tooMany.ok, false);
});

test('storage keeps count and size limits and survives a refusing browser', () => {
  const storage = memory();
  for (let i = 0; i < CASE_LIMITS.cases; i += 1) assert.equal(saveCase(storage, baseCase({ id: `case-${i}` })).ok, true);
  const over = saveCase(storage, baseCase({ id: 'case-extra' }));
  assert.equal(over.ok, false);
  assert.match(over.error, /At most 20/);
  assert.equal(saveCase(storage, baseCase({ id: 'case-3', name: 'Renamed' })).ok, true, 'replacing a case is allowed');
  assert.equal(loadCases(storage).find((c) => c.id === 'case-3').name, 'Renamed');
  assert.equal(deleteCase(storage, 'case-3').cases.length, CASE_LIMITS.cases - 1);
  const refusing = { getItem: () => null, setItem: () => false };
  assert.match(saveCase(refusing, baseCase()).error, /did not allow saving/);
  storage.data.set(STORAGE_KEY, '{broken');
  assert.deepEqual(loadCases(storage), []);
  const huge = baseCase({ notes: 'n'.repeat(CASE_LIMITS.notes), items: Array.from({ length: 500 }, (_, i) => ({ ...baseCase().items[0], uid: `report:${i}`, title: 't'.repeat(300) })) });
  const fresh = memory();
  for (let i = 0; i < 10; i += 1) saveCase(fresh, { ...huge, id: `case-${i}` });
  assert.ok(fresh.data.get(STORAGE_KEY).length <= CASE_LIMITS.bytes);
});

test('Markdown and HTML briefs escape feed text and keep sources, times and limits', () => {
  const value = validateCase(baseCase()).value;
  const links = [{ fromLabel: hostile, toLabel: 'Mine', reason: 'Your link: <script>x</script>', origin: 'user' }];
  const md = caseToMarkdown(value, { links, generatedAt: '2026-12-17T10:00:00Z' });
  assert.doesNotMatch(md, /<img|<script|\]\(javascript/);
  assert.match(md, /&lt;img/);
  assert.match(md, /\\\*\\\*bold\\\*\\\*/);
  assert.match(md, /\[source\]\(https:\/\/example\.org\/a\?x=1&y=2\)/);
  assert.match(md, /2026\\-12\\-10 00:00 UTC/);
  assert.match(md, /## Limits/);
  assert.match(md, /not live/);
  assert.match(md, /\(yours\)/);
  const html = caseToHtml(value, { links, generatedAt: '2026-12-17T10:00:00Z' });
  assert.doesNotMatch(html, /<img|<script>x|<b>A/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /href="https:\/\/example\.org\/a\?x=1&amp;y=2"/);
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /<h2>Limits<\/h2>/);
  assert.equal(escapeMarkdown('a|b\nc'), 'a\\|b c');
});

test('core: select by box, filter, summarise, graph and save a case', async () => {
  const storage = memory();
  const state = {
    hours: 168,
    events: [
      { id: 'r1', title: 'Flood near town', lat: 10, lon: 20, occurredAt: T0, severity: 'high', source: 'Feed', sourceUrl: 'https://example.org/1', countryName: 'Chad', domain: 'natural-disaster' },
      { id: 'r2', title: 'Far away', lat: -40, lon: -60, occurredAt: T0, severity: 'low', source: 'Feed', countryName: 'Argentina' },
    ],
    movingObjects: [{ id: 'aircraft:1', latitude: 10.1, longitude: 20.1, observedAt: T0 + 3600e3, objectType: 'aircraft', displayName: 'ABC1', owner: 'Hidden' }],
  };
  const records = [{ id: 'ucdp-1', lon: 20.02, lat: 10.02, place: 'Town', type: 'one-sided', date: '2026-12-09', dateEnd: '2026-12-09', datePrec: 1, wherePrec: 1, low: 1, best: 1, high: 2, dyad: 'G - Civilians', sideA: 'Group G', sideB: 'Civilians', publishers: ['Wire'], status: 'Clear', country: 'Chad', admin1: '' }];
  let loads = 0;
  const core = createInvestigation({ getState: () => state, storage, loadConflict: async () => { loads += 1; return records; }, now: () => T0, random: () => 0.5 });
  const result = await core.select({ bbox: { west: 19, south: 9, east: 21, north: 11 }, label: 'Box' });
  assert.equal(result.selected, 3);
  assert.deepEqual(result.byKind, { report: 1, contact: 1, feature: 0, conflict: 1 });
  assert.match(result.conflictData, /provisional, not live/);
  await core.select({ bbox: { west: 19, south: 9, east: 21, north: 11 } });
  assert.equal(loads, 1, 'the conflict snapshot loads once');
  core.setRange({ from: T0 - 1, to: T0 + 1 });
  assert.equal(core.summary().shown, 1);
  core.setRange(null);
  core.toggleFacet('kind', 'conflict');
  assert.equal(core.filtered().length, 1);
  core.clearFacets();
  const graph = core.graph();
  assert.ok(graph.links.some((l) => l.type === 'near'));
  const node = core.addUserNode('Hypothesis');
  core.addUserLink(node.id, 'report:r1', 'check');
  assert.throws(() => core.addUserLink(node.id, node.id), /two different/);
  core.setNotes('Look again tomorrow');
  const saved = core.save('My case', { lat: 10, lon: 20, zoom: 6 });
  assert.equal(saved.ok, true);
  assert.equal(saved.value.items.length, 3);
  assert.doesNotMatch(JSON.stringify(saved.value), /Hidden/);
  const reopened = createInvestigation({ getState: () => ({}), storage, loadConflict: async () => [] });
  const [stored] = reopened.cases();
  assert.equal(reopened.open(stored).ok, true);
  assert.equal(reopened.summary().selected, 3);
  assert.equal(reopened.state.notes, 'Look again tomorrow');
  assert.equal(reopened.state.user.links.length, 1);
  const shape = (items) => items.map(({ uid, entities, sourceKey }) => ({ uid, entities, sourceKey }));
  assert.deepEqual(shape(reopened.state.selection), shape(stored.items), 'shared names and source records survive a reopen');
  assert.ok(reopened.state.selection.some((item) => item.entities.length || item.sourceKey), 'and there is something to keep');
  const brief = core.brief({ country: 'Chad' });
  assert.equal(brief.conflict.count, 1);
});

test('core: a failed conflict load is reported and the rest still selects', async () => {
  const core = createInvestigation({ getState: () => ({ events: [{ id: 'r1', title: 'x', lat: 1, lon: 1, occurredAt: T0 }] }), loadConflict: async () => { throw new Error('HTTP 503'); } });
  const result = await core.select({ bbox: { west: 0, south: 0, east: 2, north: 2 } });
  assert.equal(result.selected, 1);
  assert.match(result.warning, /Conflict events left out: HTTP 503/);
  assert.match(core.summary().conflictData, /not loaded/);
});

test('an imported case with extreme times has them cleared, so the timeline stays small', () => {
  const item = baseCase().items[0];
  const result = validateCase(baseCase({ items: [{ ...item, time: 0, timeEnd: 8.64e15 }] }));
  assert.equal(result.ok, true);
  assert.equal(result.value.items[0].time, null);
  assert.equal(result.value.items[0].timeEnd, null);
  assert.equal(validateCase(baseCase({ items: [{ ...item, time: T0 }] })).value.items[0].time, T0);
});

test('core: the shared conflict load survives the first caller leaving, and a closed select is ignored', async () => {
  let release;
  let seen;
  const gate = new Promise((resolve) => { release = resolve; });
  const records = [{ id: 'u1', lon: 20.02, lat: 10.02, place: 'Town', type: 'one-sided', date: '2026-12-09', dateEnd: '2026-12-09', datePrec: 1, wherePrec: 1, low: 1, best: 1, high: 2, dyad: 'G - Civilians', sideA: 'Group G', sideB: 'Civilians', publishers: [], status: 'Clear', country: 'Chad' }];
  const core = createInvestigation({ getState: () => ({}), loadConflict: async (options) => { seen = options; await gate; return records; } });
  const bbox = { west: 19, south: 9, east: 21, north: 11 };
  const first = new AbortController();
  const a = core.select({ bbox, kinds: ['conflict'], signal: first.signal });
  const b = core.select({ bbox, kinds: ['conflict'] });
  first.abort();
  assert.deepEqual(await a, { stale: true });
  assert.equal(seen.signal, undefined, 'the shared load takes no caller signal');
  release();
  const done = await b;
  assert.equal(done.selected, 1);
  assert.equal(done.warning, '');
  const again = await core.select({ bbox, kinds: ['conflict'] });
  assert.equal(again.selected, 1, 'the load was not left failed or aborted');
  const left = new AbortController();
  const c = core.select({ bbox: null, kinds: ['conflict'], signal: left.signal });
  left.abort();
  assert.deepEqual(await c, { stale: true }, 'an aborted select does not change the selection');
  assert.equal(core.state.selection.length, 1);
});

test('snapshotItem clears both coordinates when either lat or lon is missing or invalid', () => {
  const half = snapshotItem({ ...baseCase().items[0], lat: 10, lon: null });
  assert.equal(half.lat, null);
  assert.equal(half.lon, null);
  const badLat = validateCase(baseCase({ items: [{ ...baseCase().items[0], lat: 999, lon: 20 }] }));
  assert.equal(badLat.ok, true);
  assert.equal(badLat.value.items[0].lat, null);
  assert.equal(badLat.value.items[0].lon, null);
  const badLon = validateCase(baseCase({ items: [{ ...baseCase().items[0], lat: 10, lon: null }] }));
  assert.equal(badLon.ok, true);
  assert.doesNotThrow(() => caseToMarkdown(badLon.value));
  assert.doesNotThrow(() => caseToHtml(badLon.value));
});

test('core: starting a new selection after opening a saved case does not overwrite the saved case', async () => {
  const storage = memory();
  const state = { events: [{ id: 'r1', title: 'First', lat: 10, lon: 20, occurredAt: T0 }] };
  let n = 0;
  const core = createInvestigation({ getState: () => state, storage, loadConflict: async () => [], now: () => T0, random: () => { n += 1; return n / 10; } });
  await core.select({ bbox: { west: 19, south: 9, east: 21, north: 11 }, kinds: ['report'], label: 'First box' });
  const first = core.save('Original case');
  assert.equal(first.ok, true);
  assert.equal(core.open(first.value).ok, true);
  assert.equal(core.state.caseId, first.value.id);
  await core.select({ bbox: { west: 19, south: 9, east: 21, north: 11 }, kinds: ['report'], label: 'Second box' });
  assert.equal(core.state.caseId, null);
  const second = core.save('New case');
  assert.equal(second.ok, true);
  assert.notEqual(second.value.id, first.value.id);
  assert.equal(core.cases().length, 2);
});

test('map-layer bindTooltip uses safe textContent node or escaped fallback for hostile titles', async () => {
  const tooltips = [];
  const makeL = () => ({
    layerGroup: () => ({ addTo() {}, clearLayers() {}, addLayer() {}, removeLayer() {}, remove() {} }),
    circleMarker: () => ({ bindTooltip(content) { tooltips.push(content); }, on() {} }),
  });
  const map = { getContainer: () => ({ classList: { add() {}, remove() {} } }) };
  const item = { uid: 'report:x', kind: 'report', title: '<img src=x onerror=alert(1)>', lat: 10, lon: 20, precision: { approximate: false } };
  const headless = createMapLayer({ map, L: makeL() });
  headless.show([item]);
  assert.equal(typeof tooltips[0], 'string');
  assert.doesNotMatch(tooltips[0], /<img/);
  assert.match(tooltips[0], /&lt;img/);
  await withDom(async () => {
    const withBrowser = createMapLayer({ map, L: makeL() });
    withBrowser.show([item]);
    assert.equal(tooltips[1].tagName, 'SPAN');
    assert.equal(tooltips[1].textContent, '<img src=x onerror=alert(1)>');
  });
});
