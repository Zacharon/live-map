// Link graph: automatic links only from facts, each with a reason; user links kept apart; layout.
import test from 'node:test';
import assert from 'node:assert/strict';
import { haversineKm } from '../src/annotate/geometry.js';
import { buildGraph, LIMITS, neighbours } from '../src/investigate/graph.js';
import { forceLayout } from '../src/investigate/layout.js';
import { conflictItem, featureItem, reportItem } from '../src/investigate/items.js';

const T0 = Date.parse('2026-12-10T00:00:00Z');
const H = 3600e3;
const report = (id, extra = {}) => reportItem({ id, title: `R ${id}`, lat: 10, lon: 20, occurredAt: T0, source: 'Feed', ...extra });
const conflict = (id, extra = {}) => conflictItem({ id, lon: 20, lat: 10, place: 'Town', type: 'state-based', date: '2026-12-10', dateEnd: '2026-12-10', datePrec: 1, wherePrec: 1, low: 1, best: 1, high: 1, dyad: 'A - B', sideA: 'Government of A', sideB: 'Group B', publishers: [], status: 'Clear', country: 'X', ...extra });

test('distance is great-circle kilometres', () => {
  assert.ok(Math.abs(haversineKm({ lat: 0, lon: 0 }, { lat: 0, lon: 1 }) - 111.19) < 0.1);
});

test('same source record links name the record', () => {
  const graph = buildGraph([report('a', { sourceUrl: 'https://example.org/x' }), report('b', { sourceUrl: 'https://example.org/x', lat: 50 }), report('c', { sourceUrl: 'https://example.org/y', lat: -50 })], { km: 1, hours: 1 });
  const same = graph.links.filter((l) => l.type === 'same-record');
  assert.equal(same.length, 1);
  assert.match(same[0].reason, /https:\/\/example\.org\/x/);
  assert.equal(same[0].origin, 'data');
});

test('entity nodes come only from names published on two or more items', () => {
  const graph = buildGraph([conflict('1'), conflict('2', { sideB: 'Group C', lat: 40 }), conflict('3', { sideA: 'Government of Z', sideB: 'Group Q', lat: -40 })], { km: 1, hours: 1 });
  const entities = graph.nodes.filter((n) => n.kind === 'entity');
  assert.deepEqual(entities.map((n) => n.label), ['Government of A']);
  const links = graph.links.filter((l) => l.type === 'entity');
  assert.equal(links.length, 2);
  assert.match(links[0].reason, /party named by UCDP: "Government of A"/);
});

test('the UCDP category "Civilians" is not treated as a named actor', () => {
  const graph = buildGraph([conflict('1', { sideB: 'Civilians' }), conflict('2', { sideA: 'Group Z', sideB: 'Civilians', lat: 40 })], { km: 1, hours: 1 });
  assert.equal(graph.nodes.filter((n) => n.kind === 'entity').length, 0);
});

test('near links state distance and hours, and skip approximate places', () => {
  const items = [
    report('a'),
    report('b', { lat: 10.05, occurredAt: T0 + 2 * H }),
    report('c', { lat: 10.05, occurredAt: T0 + 50 * H }),
    conflict('d', { wherePrec: 4 }),
  ];
  const graph = buildGraph(items, { km: 25, hours: 24 });
  const near = graph.links.filter((l) => l.type === 'near');
  assert.equal(near.length, 1);
  assert.match(near[0].reason, /^5\.6 km and 2 h apart \(limits 25 km, 24 h/);
  assert.equal(graph.skipped, 1);
  assert.ok(!near.some((l) => l.source === 'conflict:d' || l.target === 'conflict:d'));
});

test('near links per node are capped and the node limit is reported', () => {
  const crowd = Array.from({ length: 30 }, (_, i) => report(String(i), { lat: 10 + i * 0.001 }));
  const graph = buildGraph(crowd, { km: 25, hours: 24 });
  for (const node of graph.nodes) assert.ok(neighbours(graph, node.id).filter((n) => n.link.type === 'near').length <= LIMITS.nearPerNode * 2);
  const big = buildGraph(Array.from({ length: 250 }, (_, i) => report(String(i), { lat: i % 80 })), { km: 1, hours: 1 });
  assert.equal(big.truncated, true);
  assert.ok(big.nodes.length <= 200);
  assert.equal(big.nodes.length, 160, 'room is kept for names that link items');
});

test('user nodes and links are marked as the person\'s own and must connect existing nodes', () => {
  const user = { nodes: [{ id: 'user:n1', label: 'My idea' }], links: [{ id: 'user:l1', from: 'user:n1', to: 'report:a', label: 'maybe related' }, { id: 'user:l2', from: 'user:n1', to: 'report:missing', label: 'x' }] };
  const graph = buildGraph([report('a')], { user });
  const mine = graph.links.filter((l) => l.origin === 'user');
  assert.equal(mine.length, 1);
  assert.equal(mine[0].type, 'user');
  assert.match(mine[0].reason, /^Your link: maybe related/);
  assert.equal(graph.nodes.find((n) => n.id === 'user:n1').origin, 'user');
});

test('feature operators link only on the exact published name', () => {
  const def = { id: 'refineries', name: 'Refineries', source: { name: 'Wikidata' } };
  const a = featureItem({ key: 'r:0', props: { id: 'Q1', name: 'A', operator: 'Shell' }, geometry: { type: 'Point', coordinates: [1, 1] } }, def);
  const b = featureItem({ key: 'r:1', props: { id: 'Q2', name: 'B', operator: 'shell' }, geometry: { type: 'Point', coordinates: [50, 50] } }, def);
  const c = featureItem({ key: 'r:2', props: { id: 'Q3', name: 'C', operator: 'Shell plc' }, geometry: { type: 'Point', coordinates: [-50, -50] } }, def);
  const graph = buildGraph([a, b, c], { km: 1, hours: 1 });
  assert.equal(graph.nodes.filter((n) => n.kind === 'entity').length, 1, 'case differs only; "Shell plc" is a different name');
});

test('layout is deterministic, inside the box and readable for 200 nodes', () => {
  const items = Array.from({ length: 200 }, (_, i) => report(String(i), { lat: (i % 20) * 0.01, lon: Math.floor(i / 20) * 0.01 }));
  const graph = buildGraph(items, { km: 3, hours: 24 });
  const started = performance.now();
  const one = forceLayout(graph, { width: 600, height: 420 });
  const elapsed = performance.now() - started;
  const two = forceLayout(graph, { width: 600, height: 420 });
  assert.deepEqual([...one], [...two]);
  for (const { x, y } of one.values()) assert.ok(x >= 0 && x <= 600 && y >= 0 && y <= 420);
  const points = [...one.values()];
  let overlaps = 0;
  for (let i = 0; i < points.length; i += 1) for (let j = i + 1; j < points.length; j += 1) if (Math.hypot(points[i].x - points[j].x, points[i].y - points[j].y) < 2) overlaps += 1;
  assert.ok(overlaps < 10, `${overlaps} nodes sit on top of each other`);
  assert.ok(elapsed < 3000, `layout took ${elapsed} ms`);
});
