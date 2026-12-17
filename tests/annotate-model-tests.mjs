import test from 'node:test';
import assert from 'node:assert/strict';
import {importGeoJson, exportGeoJson, cleanBoard, cleanFeature, loadBoards, saveBoards, createHistory, emptyStore, LIMITS, BOARDS_KEY} from '../src/annotate/model.js';
import {distanceM, lengthM, polygonAreaM2, circleAreaM2, pointInPolygon, pointInCircle, ringEnclosesPole, circleRing, formatDistance} from '../src/annotate/geometry.js';
import {linkNeighborhood, layout, anchorOf} from '../src/annotate/links.js';
import {measureFeature} from '../src/annotate/index.js';

const memStorage = () => { const m = new Map(); return {getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); return true; }}; };
const feature = (geometry, properties = {}) => ({type: 'Feature', geometry, properties});

test('GeoJSON import accepts collections, features and bare geometries', () => {
  const fc = importGeoJson(JSON.stringify({type: 'FeatureCollection', features: [
    feature({type: 'Point', coordinates: [10, 20]}, {name: 'Port', radiusM: 500}),
    feature({type: 'LineString', coordinates: [[0, 0], [1, 1]]}),
    feature({type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1]]]}, {geofence: true}),
    feature(null, {name: 'Shipping company'}),
  ]}));
  assert.deepEqual(fc.features.map((f) => f.properties.kind), ['circle', 'line', 'polygon', 'entity']);
  assert.deepEqual(fc.features[2].geometry.coordinates[0].at(-1), [0, 0], 'rings are closed');
  assert.equal(fc.features[2].properties.geofence, true);
  assert.equal(importGeoJson('{"type":"Point","coordinates":[1,2]}').features.length, 1);
});

test('GeoJSON import validation and size limits', () => {
  const bad = (value) => () => importGeoJson(typeof value === 'string' ? value : JSON.stringify(value));
  assert.throws(bad('{nope'), /not valid JSON/);
  assert.throws(bad({type: 'Topology'}), /Expected/);
  assert.throws(bad({type: 'FeatureCollection', features: []}), /No features/);
  assert.throws(bad(feature({type: 'MultiPolygon', coordinates: []})), /not supported/);
  assert.throws(bad(feature({type: 'Point', coordinates: [200, 0]})), /out of range/);
  assert.throws(bad(feature({type: 'Point', coordinates: ['1', 0]})), /numbers/);
  assert.throws(bad(feature({type: 'LineString', coordinates: [[0, 0]]})), /at least 2/);
  assert.throws(bad(feature({type: 'Polygon', coordinates: [[[0, 0], [1, 1], [0, 0]]]})), /3 distinct/);
  assert.throws(bad(feature(null, {})), /needs a name/);
  assert.throws(bad(feature({type: 'Point', coordinates: [0, 0]}, {radiusM: -5})), /radiusM/);
  assert.throws(bad(feature({type: 'LineString', coordinates: Array.from({length: LIMITS.positionsPerFeature + 1}, (_, i) => [i / 1e4, 0])})), /more than/);
  assert.throws(bad({type: 'FeatureCollection', features: Array(LIMITS.featuresPerBoard + 1).fill(feature({type: 'Point', coordinates: [0, 0]}))}), /At most/);
  assert.throws(() => importGeoJson('x'.repeat(LIMITS.importBytes + 1)), /1 MB/);
});

test('imported properties are reduced to known plain fields', () => {
  const [f] = importGeoJson('{"type":"Feature","id":"../../etc","geometry":{"type":"Point","coordinates":[1,2]},"properties":{"name":"<img src=x onerror=alert(1)>Harbour\\u0000","__proto__":{"polluted":true},"color":"red;","script":"x","note":"line one\\nline two"}}').features;
  assert.equal(f.properties.name, 'img src=x onerror=alert(1)Harbour');
  assert.equal(f.properties.color, '#ffb347');
  assert.equal(f.properties.note, 'line one\nline two');
  assert.deepEqual(Object.keys(f.properties).sort(), ['color', 'kind', 'name', 'note']);
  assert.notEqual(f.id, '../../etc');
  assert.equal({}.polluted, undefined);
});

test('export round-trips through import, links included', () => {
  const board = cleanBoard({name: 'Case', features: [
    {type: 'Feature', id: 'ship', geometry: {type: 'Point', coordinates: [5, 52]}, properties: {name: 'Ship'}},
    {type: 'Feature', id: 'port', geometry: {type: 'Point', coordinates: [4.4, 51.9]}, properties: {name: 'Port', radiusM: 3000}},
    {type: 'Feature', id: 'co', geometry: null, properties: {name: 'Company'}},
  ], links: [{fromId: 'ship', toId: 'port', label: 'calls at'}, {fromId: 'port', toId: 'co', label: 'run by'}]});
  const back = importGeoJson(exportGeoJson(board));
  assert.deepEqual(back.features.map((f) => f.id), ['ship', 'port', 'co']);
  assert.equal(back.links.length, 2);
  assert.throws(() => cleanBoard({features: board.features, links: [{fromId: 'ship', toId: 'nowhere'}]}), /two different annotations/);
});

test('boards persist with a byte cap; damaged storage falls back safely', () => {
  const storage = memStorage();
  const store = emptyStore();
  assert.equal(saveBoards(storage, store), null);
  assert.equal(loadBoards(storage).boards.length, 1);
  storage.setItem(BOARDS_KEY, '{"schema":"live-map-annotate/1","boards":[{"features":[{"type":"Feature","geometry":{"type":"Point","coordinates":[999,0]}}]}]}');
  assert.equal(loadBoards(storage).boards[0].features.length, 0, 'invalid board dropped, empty one created');
  storage.setItem(BOARDS_KEY, 'garbage');
  assert.equal(loadBoards(storage).boards.length, 1);
  const huge = {...store, boards: [{...store.boards[0], features: [{type: 'Feature', id: 'x', geometry: null, properties: {kind: 'entity', name: 'x', note: 'y'.repeat(LIMITS.storeBytes)}}]}]};
  assert.match(saveBoards(storage, huge), /over 1 MB/);
});

test('undo and redo walk snapshots; a new edit clears redo', () => {
  const h = createHistory('a');
  h.push('b'); h.push('c');
  assert.equal(h.undo(), 'b');
  assert.equal(h.undo(), 'a');
  assert.equal(h.undo(), null);
  assert.equal(h.redo(), 'b');
  h.push('d');
  assert.equal(h.canRedo(), false);
  assert.equal(h.get(), 'd');
  for (let i = 0; i < LIMITS.history + 10; i++) h.push(i);
  let n = 0; while (h.undo() !== null) n++;
  assert.equal(n, LIMITS.history);
});

test('measuring: distance, length, polygon and circle area', () => {
  assert.ok(Math.abs(distanceM([0, 0], [1, 0]) - 111195) < 5);
  assert.ok(Math.abs(lengthM([[0, 0], [1, 0], [1, 1]]) - 222390) < 10);
  const deg = polygonAreaM2([[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]]);
  assert.ok(Math.abs(deg / 1e6 - 12364) < 25, `1°×1° at the equator ≈ 12,364 km², got ${deg / 1e6}`);
  const hole = polygonAreaM2([[[0, 0], [2, 0], [2, 2], [0, 2]], [[0.5, 0.5], [1.5, 0.5], [1.5, 1.5], [0.5, 1.5]]]);
  assert.ok(Math.abs(hole / polygonAreaM2([[[0, 0], [2, 0], [2, 2], [0, 2]]]) - 0.75) < 0.01);
  assert.ok(Math.abs(circleAreaM2(1000) - Math.PI * 1e6) / (Math.PI * 1e6) < 1e-4);
  assert.match(measureFeature(cleanFeature(feature({type: 'Point', coordinates: [0, 0]}, {radiusM: 1000}))).text, /Radius 1\.00 km/);
  assert.equal(formatDistance(1500), '1.50 km (0.8 nmi)');
});

test('antimeridian: measuring and containment across 180°', () => {
  const ring = [[179, -1], [-179, -1], [-179, 1], [179, 1], [179, -1]];
  assert.ok(Math.abs(polygonAreaM2([ring]) / 1e6 - 49455) < 50, 'a 2°×2° box across 180° measures like one at 0°');
  assert.ok(pointInPolygon([180, 0], [ring]));
  assert.ok(pointInPolygon([-179.5, 0], [ring]));
  assert.ok(pointInPolygon([179.5, 0.5], [ring]));
  assert.ok(!pointInPolygon([0, 0], [ring]));
  assert.ok(!pointInPolygon([178, 0], [ring]));
  assert.ok(Math.abs(lengthM([[179.5, 0], [-179.5, 0]]) - 111195) < 5, 'the short way across 180°');
  const [lon] = anchorOf({geometry: {type: 'Polygon', coordinates: [ring]}});
  assert.ok(Math.abs(Math.abs(lon) - 180) < 1e-6, 'link anchor sits on the shape, not at 0°');
});

test('poles: circles work at the pole; polygons around a pole are detected', () => {
  assert.ok(pointInCircle([123, 89.9], [0, 90], 20000));
  assert.ok(!pointInCircle([0, 80], [0, 90], 20000));
  const ring = circleRing([0, 90], 500000, 16);
  assert.ok(ring.every(([lon, lat]) => Number.isFinite(lon) && lat > 85));
  assert.equal(ringEnclosesPole(ring), true);
  assert.equal(ringEnclosesPole([[0, 0], [1, 0], [1, 1], [0, 0]]), false);
});

test('link graph reuses knowledge-graph neighbourhoods with entities', () => {
  const board = cleanBoard({features: [
    {type: 'Feature', id: 'ship', geometry: {type: 'Point', coordinates: [5, 52]}, properties: {name: 'Ship'}},
    {type: 'Feature', id: 'port', geometry: {type: 'Point', coordinates: [4.4, 51.9]}, properties: {name: 'Port'}},
    {type: 'Feature', id: 'co', geometry: null, properties: {name: 'Company'}},
    {type: 'Feature', id: 'lone', geometry: {type: 'Point', coordinates: [0, 0]}, properties: {name: 'Unlinked'}},
  ], links: [{fromId: 'ship', toId: 'port', label: 'calls at'}, {fromId: 'port', toId: 'co', label: 'run by'}]});
  const g = linkNeighborhood(board, 'ship');
  assert.deepEqual(g.nodes.map((n) => n.id).sort(), ['co', 'port', 'ship']);
  assert.equal(g.edges.length, 2);
  const all = linkNeighborhood(board, null);
  assert.ok(!all.nodes.some((n) => n.id === 'lone'));
  const pts = layout(g, 200);
  assert.deepEqual(pts.get('ship'), [100, 100]);
});
