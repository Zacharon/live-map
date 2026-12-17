import test from 'node:test';
import assert from 'node:assert/strict';
import { collectDefinitions, groupDefinitions, matchesQuery, normalizeCollection, safeTileTemplate, stackOrder, validateDefinition } from '../src/overlays/definitions.js';
import { bboxContains, isWorld, leafletBoundsToBbox, normalizeBbox, padBbox, pointInBbox, splitBbox, wrapLon } from '../src/overlays/geo.js';
import { parseIds, readSelection, shareUrl, STORAGE_KEY, writeSelection } from '../src/overlays/selection.js';
import { compactCount, SHAPE_NAMES, shapeFor, shapeSvg, traceShape } from '../src/overlays/shapes.js';
import { cellSizeFor, createFan, gridCluster, hitTest } from '../src/overlays/cluster.js';
import { hitPaths, preparePaths } from '../src/overlays/paths.js';
import { buildStyles } from '../src/overlays/index.js';

const source = { name: 'Synthetic source', url: 'https://example.org/data', license: 'CC0-1.0', licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/' };
const def = (overrides = {}) => ({ id: 'plants', group: 'Energy', name: 'Power plants', kind: 'point', source, load: async () => ({ type: 'FeatureCollection', features: [] }), ...overrides });
const point = (lon, lat, properties = {}) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties });

test('a valid definition is frozen and keeps only checked values', () => {
  const result = validateDefinition(def({ color: '#abc', minZoom: 4, icon: 'Nuclear', source: { ...source, url: 'javascript:alert(1)' } }));
  assert.equal(result.ok, true);
  assert.equal(Object.isFrozen(result.definition), true);
  assert.equal(result.definition.minZoom, 4);
  assert.equal(result.definition.icon, 'nuclear');
  assert.equal(result.definition.source.url, null, 'unsafe source URL is dropped');
  assert.equal(result.definition.sensitivity, 'normal');
});

test('bad definitions are refused with reasons, and duplicates are refused', () => {
  for (const bad of [null, def({ id: 'has space' }), def({ kind: 'blob' }), def({ name: '' }), def({ load: undefined }), def({ source: {} }), def({ kind: 'raster', tiles: { url: 'http://insecure/{z}/{x}/{y}.png' } })]) {
    const result = validateDefinition(bad);
    assert.equal(result.ok, false, JSON.stringify(bad?.id));
    assert.ok(result.errors.length);
  }
  const { definitions, rejected } = collectDefinitions([[def(), def({ name: 'Second copy' })], 'not an array', [def({ id: 'ports', group: 'Transport', name: 'Ports' })]]);
  assert.deepEqual(definitions.map((item) => item.id), ['plants', 'ports']);
  assert.equal(rejected.length, 1);
  assert.deepEqual(rejected[0].errors, ['duplicate id']);
});

test('tile templates must be https and keep their placeholders', () => {
  assert.equal(safeTileTemplate('https://{s}.tiles.example.org/{z}/{x}/{y}.png'), 'https://{s}.tiles.example.org/{z}/{x}/{y}.png');
  assert.equal(safeTileTemplate('http://tiles.example.org/{z}/{x}/{y}.png'), null);
  assert.equal(safeTileTemplate('https://user:pw@tiles.example.org/{z}/{x}/{y}.png'), null);
  assert.equal(safeTileTemplate('https://tiles.example.org/{z}/{x}/{y}.png" onerror="x'), null);
});

test('stack order puts raster, then areas, lines and points, keeping catalogue order inside a kind', () => {
  const { definitions } = collectDefinitions([[
    def({ id: 'p1' }), def({ id: 'l1', kind: 'line' }), def({ id: 'r1', kind: 'raster', tiles: { url: 'https://t.example.org/{z}/{x}/{y}.png' } }),
    def({ id: 'a1', kind: 'area' }), def({ id: 'p2' }),
  ]]);
  assert.deepEqual(stackOrder(definitions), ['r1', 'a1', 'l1', 'p1', 'p2']);
  assert.deepEqual(groupDefinitions(definitions).map((group) => group.layers.length), [5]);
});

test('search matches every word across name, group and source', () => {
  const { definition } = validateDefinition(def());
  assert.equal(matchesQuery(definition, 'power energy'), true);
  assert.equal(matchesQuery(definition, 'synthetic'), true);
  assert.equal(matchesQuery(definition, 'power cables'), false);
  assert.equal(matchesQuery(definition, '  '), true);
});

test('features are checked against the layer kind; unknown values are left out, never invented', () => {
  const { definition } = validateDefinition(def());
  const data = normalizeCollection({
    type: 'FeatureCollection',
    features: [
      point(10, 20, { name: 'A', operator: '  Op  ', extra: 'dropped', sourceUrl: 'javascript:alert(1)' }),
      point(200, 20, { name: 'Wrapped' }),
      point(10, 95),
      { type: 'Feature', geometry: { type: 'LineString', coordinates: [[0, 0], [1, 1]] }, properties: {} },
      { type: 'Feature', geometry: null },
      { type: 'Feature', geometry: { type: 'MultiPoint', coordinates: [[1, 1], [2, 2], ['x', 3]] }, properties: { name: 'Multi', sourceUrl: 'https://example.org/x' } },
    ],
  }, definition);
  assert.equal(data.features.length, 3);
  assert.equal(data.invalid, 3);
  assert.deepEqual(data.features[0].props, { name: 'A', operator: 'Op' });
  assert.equal(data.features[0].props.id, undefined, 'no id is made up');
  assert.equal(data.features[1].geometry.coordinates[0], -160, 'longitude is wrapped');
  assert.equal(data.features[2].props.sourceUrl, 'https://example.org/x');
  assert.equal(data.points.count, 4, 'a MultiPoint contributes each valid point');
  assert.equal(data.points.owner[3], 2);
  assert.throws(() => normalizeCollection({ type: 'Feature' }, definition), /feature collection/);
});

test('feature limits are reported, not silently hidden', () => {
  const { definition } = validateDefinition(def());
  const features = Array.from({ length: 12 }, (_, i) => point(i, i));
  const data = normalizeCollection({ type: 'FeatureCollection', features }, definition, 10);
  assert.equal(data.features.length, 10);
  assert.equal(data.truncated, 2);
});

test('bboxes handle the antimeridian and world copies', () => {
  assert.equal(wrapLon(190), -170);
  assert.equal(wrapLon(-190), 170);
  assert.equal(wrapLon(540), 180);
  const crossing = normalizeBbox({ west: 170, south: -10, east: 190, north: 10 });
  assert.deepEqual(crossing, { west: 170, south: -10, east: -170, north: 10 });
  assert.equal(pointInBbox(175, 0, crossing), true);
  assert.equal(pointInBbox(-175, 0, crossing), true);
  assert.equal(pointInBbox(0, 0, crossing), false);
  assert.deepEqual(splitBbox(crossing).map((box) => [box.west, box.east]), [[170, 180], [-180, -170]]);
  assert.equal(isWorld(normalizeBbox({ west: -400, south: -90, east: 400, north: 90 })), true);
  // A Cesium rectangle that already crosses.
  assert.deepEqual(normalizeBbox({ west: 160, south: 0, east: -160, north: 5 }), { west: 160, south: 0, east: -160, north: 5 });
  assert.equal(normalizeBbox({ west: NaN, south: 0, east: 1, north: 1 }), null);
  const bounds = { getWest: () => -200, getSouth: () => -5, getEast: () => -160, getNorth: () => 5 };
  assert.deepEqual(leafletBoundsToBbox(bounds), { west: 160, south: -5, east: -160, north: 5 });
});

test('containment and padding work across the antimeridian', () => {
  const outer = padBbox({ west: 170, south: -10, east: -170, north: 10 }, 0.25);
  assert.equal(outer.west, 165);
  assert.equal(outer.east, -165);
  assert.equal(bboxContains(outer, { west: 172, south: -5, east: -175, north: 5 }), true);
  assert.equal(bboxContains(outer, { west: 150, south: -5, east: -175, north: 5 }), false);
  assert.equal(bboxContains({ west: -180, south: -90, east: 180, north: 90 }, { west: 170, south: 0, east: -170, north: 1 }), true);
  assert.equal(bboxContains({ west: 0, south: 0, east: 10, north: 10 }, { west: 2, south: 2, east: 12, north: 5 }), false);
});

test('selection is ids only; the URL wins over storage, unknown and malformed ids are dropped', () => {
  const memory = new Map();
  const storage = { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => { memory.set(key, value); return true; } };
  const known = new Set(['plants', 'ports']);
  assert.equal(writeSelection(storage, ['plants', 'ports'], { plants: 0.4, ports: 1 }), true);
  assert.deepEqual(JSON.parse(memory.get(STORAGE_KEY)), { on: ['plants', 'ports'], opacity: { plants: 0.4 } });
  assert.deepEqual(readSelection({ search: '', storage, known }), { ids: ['plants', 'ports'], opacity: { plants: 0.4 }, from: 'storage' });
  assert.deepEqual(readSelection({ search: '?layers=ports,ghost,<x>,ports', storage, known }).ids, ['ports']);
  assert.deepEqual(readSelection({ search: '?layers=', storage, known }).ids, [], 'an empty shared list means all off');
  memory.set(STORAGE_KEY, '{not json');
  assert.equal(readSelection({ search: '', storage, known }).ids, null);
  assert.deepEqual(parseIds('a,b,a', null), ['a', 'b']);
  const url = shareUrl('https://map.example/?view=1&layers=old#x', ['plants', 'ports']);
  assert.equal(new URL(url).searchParams.get('layers'), 'plants,ports');
  assert.equal(new URL(url).searchParams.get('view'), '1');
  assert.equal(new URL(shareUrl('https://map.example/?layers=a', [])).searchParams.has('layers'), false);
});

test('point layers get distinct shapes; icons map to shapes and SVG stays safe', () => {
  const { definitions } = collectDefinitions([[def({ id: 'a' }), def({ id: 'b' }), def({ id: 'c', icon: 'nuclear' }), def({ id: 'd', kind: 'line' })]]);
  const styles = buildStyles(definitions);
  const shapes = ['a', 'b', 'c'].map((id) => styles.get(id).shape);
  assert.equal(new Set(shapes).size, 3);
  assert.equal(styles.get('c').shape, 'star');
  assert.equal(styles.get('d').shape, null);
  assert.equal(shapeFor('unknown-icon', 2), SHAPE_NAMES[2]);
  assert.ok(!shapeSvg('circle', '"><script>', 'point').includes('<script>'));
  assert.equal(compactCount(999), '999');
  assert.equal(compactCount(1234), '1.2k');
  assert.equal(compactCount(35000), '35k');
  const calls = [];
  const ctx = new Proxy({}, { get: (_, name) => (...args) => calls.push([name, ...args]) });
  traceShape(ctx, 'square', 10, 10, 5);
  assert.equal(calls.filter(([name]) => name === 'lineTo').length, 3);
});

test('grid clustering groups points per cell and keeps a stable seed', () => {
  const xs = [1, 5, 40, 41, 100];
  const ys = [1, 5, 40, 41, 100];
  const glyphs = gridCluster(xs, ys, [10, 11, 12, 13, 14], 28);
  assert.deepEqual(glyphs.map((glyph) => glyph.members), [[10, 11], [12, 13], [14]]);
  assert.equal(glyphs[0].seed, 0);
  assert.equal(glyphs[0].x, 3);
  assert.equal(cellSizeFor(100, 1000, 800), 28);
  assert.equal(cellSizeFor(900, 1920, 1080, 1), 28);
  assert.ok(cellSizeFor(35000, 1920, 1080, 30) > 28, 'many busy layers get coarser cells');
});

test('glyphs from different layers in one cell fan out, and a click lists them all', () => {
  const place = createFan(28);
  const a = place({ x: 50, y: 50 });
  const b = place({ x: 52, y: 51 });
  assert.deepEqual(a, { x: 50, y: 50 });
  assert.notDeepEqual(b, { x: 52, y: 51 });
  const drawn = [{ ...a, r: 6, id: 'one', order: 1 }, { ...b, r: 6, id: 'two', order: 2 }, { x: 300, y: 300, r: 6, id: 'far', order: 3 }];
  const hits = hitTest(drawn, 51, 45, 8);
  assert.deepEqual(hits.map((item) => item.id).sort(), ['one', 'two']);
});

test('35,000 points across 30 layers cluster well inside a frame budget', () => {
  const started = performance.now();
  let glyphCount = 0;
  for (let layer = 0; layer < 30; layer += 1) {
    const n = 35000 / 30;
    const xs = new Float64Array(n); const ys = new Float64Array(n); const members = Array.from({ length: n }, (_, i) => i);
    for (let i = 0; i < n; i += 1) { xs[i] = (i * 7919 + layer * 13) % 1920; ys[i] = (i * 104729 + layer * 31) % 1080; }
    glyphCount += gridCluster(xs, ys, members, cellSizeFor(35000, 1920, 1080, 30)).length;
  }
  const elapsed = performance.now() - started;
  assert.ok(glyphCount <= 6000, `points were grouped into ${glyphCount} glyphs`);
  assert.ok(elapsed < 250, `clustering took ${elapsed.toFixed(1)} ms`);
});

test('line and area hit tests respect holes and lines crossing the antimeridian', () => {
  const square = [[[-10, -10], [10, -10], [10, 10], [-10, 10], [-10, -10]], [[-2, -2], [2, -2], [2, 2], [-2, 2], [-2, -2]]];
  const area = preparePaths([{ geometry: { type: 'Polygon', coordinates: square } }], 'area');
  const merc = (lon, lat) => [(lon + 180) / 360, 0.5 - Math.log((1 + Math.sin(lat * Math.PI / 180)) / (1 - Math.sin(lat * Math.PI / 180))) / (4 * Math.PI)];
  assert.deepEqual(hitPaths(area, ...merc(5, 5), 1e-6), [0]);
  assert.deepEqual(hitPaths(area, ...merc(0, 0), 1e-6), [], 'inside the hole');
  const cable = preparePaths([{ geometry: { type: 'LineString', coordinates: [[170, 0], [-170, 0]] } }], 'line');
  assert.ok(cable[0].maxX > 1, 'the line is unwrapped eastwards instead of crossing the world');
  assert.deepEqual(hitPaths(cable, ...merc(-175, 0), 1e-4), [0]);
  assert.deepEqual(hitPaths(cable, ...merc(0, 0), 1e-4), []);
});
