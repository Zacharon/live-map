import test from 'node:test';
import assert from 'node:assert/strict';
import { collectDefinitions } from '../src/overlays/definitions.js';
import { createOverlayStore, safeError, STATUS } from '../src/overlays/store.js';
import { overlayCommands } from '../src/overlays/index.js';
import { featureHtml, pickListHtml } from '../src/overlays/inspector.js';
import { createCommands } from '../src/agent/commands.js';

const source = { name: 'Synthetic source', url: 'https://example.org/data', license: 'CC0-1.0' };
const fc = (features) => ({ type: 'FeatureCollection', features });
const point = (lon, lat, properties = {}) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties });
const world = { west: -180, south: -90, east: 180, north: 90 };
const europe = { west: -10, south: 35, east: 30, north: 60 };
const pacific = { west: 170, south: -10, east: -170, north: 10 };

// A loader whose calls stay pending until the test settles them.
function deferredLoader() {
  const calls = [];
  const load = (args) => new Promise((resolve, reject) => {
    const call = { args, resolve, reject, aborted: false };
    args.signal.addEventListener('abort', () => { call.aborted = true; reject(Object.assign(new Error('aborted'), { name: 'AbortError' })); });
    calls.push(call);
  });
  return { calls, load };
}

function makeStore(defs, options = {}) {
  const { definitions } = collectDefinitions([defs]);
  const store = createOverlayStore({ definitions, ...options });
  const events = [];
  store.subscribe((change) => events.push(change));
  return { store, events };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

test('turning a layer on loads it for the padded view; the result is checked and counted', async () => {
  const loader = deferredLoader();
  const { store } = makeStore([{ id: 'plants', group: 'Energy', name: 'Plants', kind: 'point', source, load: loader.load }]);
  store.setViewport({ bbox: europe, zoom: 5 });
  store.setEnabled(['plants'], true);
  assert.equal(store.get('plants').status, STATUS.loading);
  assert.equal(loader.calls.length, 1);
  const { bbox, bboxes, zoom } = loader.calls[0].args;
  assert.equal(zoom, 5);
  assert.ok(bbox.west < europe.west && bbox.east > europe.east, 'requested box is padded');
  assert.equal(bboxes.length, 1);
  loader.calls[0].resolve(fc([point(1, 50, { name: 'A' }), point(2, 51), { type: 'Feature', geometry: null }]));
  await tick();
  const record = store.get('plants');
  assert.equal(record.status, STATUS.ready);
  assert.equal(record.data.features.length, 2);
  assert.equal(record.data.invalid, 1);
});

test('an antimeridian view reaches the loader as one crossing box and two split boxes', () => {
  const loader = deferredLoader();
  const { store } = makeStore([{ id: 'cables', group: 'Net', name: 'Cables', kind: 'line', source, load: loader.load }]);
  store.setViewport({ bbox: pacific, zoom: 4 });
  store.setEnabled(['cables'], true);
  const { bbox, bboxes } = loader.calls[0].args;
  assert.ok(bbox.west > bbox.east);
  assert.deepEqual(bboxes.map((box) => box.west < box.east), [true, true]);
});

test('rapid toggling aborts the old request and drops its late answer', async () => {
  const loader = deferredLoader();
  const { store } = makeStore([{ id: 'ports', group: 'Transport', name: 'Ports', kind: 'point', source, load: loader.load }]);
  store.setViewport({ bbox: world, zoom: 2 });
  store.setEnabled(['ports'], true);
  store.setEnabled(['ports'], false);
  store.setEnabled(['ports'], true);
  assert.equal(loader.calls.length, 2);
  assert.equal(loader.calls[0].aborted, true, 'first request was aborted');
  assert.equal(store.get('ports').status, STATUS.loading);
  loader.calls[1].resolve(fc([point(5, 5, { name: 'New' })]));
  await tick();
  assert.equal(store.get('ports').data.features[0].props.name, 'New');
  // A stale success arriving late must not replace current data.
  loader.calls[0].resolve(fc([point(9, 9, { name: 'Stale' })]));
  await tick();
  assert.equal(store.get('ports').data.features[0].props.name, 'New');
  store.setEnabled(['ports'], false);
  assert.equal(store.get('ports').data, null, 'off frees the features');
  assert.equal(store.get('ports').status, STATUS.off);
});

test('panning outside the loaded box aborts and reloads; panning inside reuses data', async () => {
  const loader = deferredLoader();
  const { store } = makeStore([{ id: 'cams', group: 'Cameras', name: 'Cameras', kind: 'point', source, load: loader.load }]);
  store.setViewport({ bbox: europe, zoom: 6 });
  store.setEnabled(['cams'], true);
  store.setViewport({ bbox: { west: -5, south: 40, east: 25, north: 55 }, zoom: 6 });
  assert.equal(loader.calls.length, 1, 'inside the pending box: no new request');
  store.setViewport({ bbox: pacific, zoom: 6 });
  assert.equal(loader.calls.length, 2);
  assert.equal(loader.calls[0].aborted, true);
  loader.calls[1].resolve(fc([point(175, 0)]));
  await tick();
  store.setViewport({ bbox: { west: 172, south: -5, east: -175, north: 5 }, zoom: 6 });
  assert.equal(loader.calls.length, 2, 'still inside the loaded box across the antimeridian');
});

test('static layers load once whatever the view', async () => {
  let calls = 0;
  const { store } = makeStore([{ id: 'plants', group: 'Energy', name: 'Plants', kind: 'point', static: true, source, load: async () => { calls += 1; return fc([point(0, 0)]); } }]);
  store.setViewport({ bbox: europe, zoom: 5 });
  store.setEnabled(['plants'], true);
  await tick();
  store.setViewport({ bbox: pacific, zoom: 5 });
  await tick();
  assert.equal(calls, 1);
});

test('a failure is visible with a safe message, waits for Retry, and Retry can succeed', async () => {
  let fail = true;
  let calls = 0;
  const { store } = makeStore([{ id: 'nuke', group: 'Nuclear', name: 'Reactors', kind: 'point', source, load: async () => {
    calls += 1;
    if (fail) throw new Error('HTTP 503 from https://secret.example/api?key=abc\n  at stack line');
    return fc([point(1, 1)]);
  } }]);
  store.setViewport({ bbox: europe, zoom: 3 });
  store.setEnabled(['nuke'], true);
  await tick();
  const record = store.get('nuke');
  assert.equal(record.status, STATUS.failed);
  assert.ok(!record.error.includes('secret.example') && !record.error.includes('key='), record.error);
  store.setViewport({ bbox: pacific, zoom: 3 });
  await tick();
  assert.equal(calls, 1, 'no hammering a failing source on pan');
  fail = false;
  assert.equal(store.retry('nuke'), true);
  await tick();
  assert.equal(store.get('nuke').status, STATUS.ready);
  assert.equal(calls, 2);
});

test('a load that never answers times out and aborts its request', async () => {
  const loader = deferredLoader();
  let fire = null;
  const { store } = makeStore([{ id: 'slow', group: 'G', name: 'Slow', kind: 'point', source, load: loader.load }], {
    setTimer: (fn) => { fire = fn; return 1; }, clearTimer: () => {},
  });
  store.setViewport({ bbox: world, zoom: 2 });
  store.setEnabled(['slow'], true);
  fire();
  await tick();
  assert.equal(loader.calls[0].aborted, true);
  assert.equal(store.get('slow').status, STATUS.failed);
  assert.match(store.get('slow').error, /did not answer in time/);
});

test('a wrong payload or a wrong geometry kind fails or empties, never throws out of the store', async () => {
  const { store } = makeStore([
    { id: 'junk', group: 'G', name: 'Junk', kind: 'point', source, load: async () => ({ hello: 'world' }) },
    { id: 'kind', group: 'G', name: 'Lines only', kind: 'line', source, load: async () => fc([point(1, 1)]) },
    { id: 'sync', group: 'G', name: 'Throws', kind: 'area', source, load: () => { throw new TypeError('boom'); } },
  ]);
  store.setViewport({ bbox: world, zoom: 3 });
  store.setEnabled(['junk', 'kind', 'sync'], true);
  await tick();
  assert.equal(store.get('junk').status, STATUS.failed);
  assert.equal(store.get('kind').status, STATUS.empty);
  assert.equal(store.get('kind').data.invalid, 1);
  assert.equal(store.get('sync').status, STATUS.failed);
});

test('below minZoom nothing loads; zooming in loads; zooming out aborts', async () => {
  const loader = deferredLoader();
  const { store } = makeStore([{ id: 'cams', group: 'Cameras', name: 'Cameras', kind: 'point', minZoom: 8, source, load: loader.load }]);
  store.setViewport({ bbox: world, zoom: 3 });
  store.setEnabled(['cams'], true);
  assert.equal(store.get('cams').status, STATUS.zoom);
  assert.equal(loader.calls.length, 0);
  store.setViewport({ bbox: europe, zoom: 9 });
  assert.equal(loader.calls.length, 1);
  store.setViewport({ bbox: world, zoom: 4 });
  assert.equal(loader.calls[0].aborted, true);
  assert.equal(store.get('cams').status, STATUS.zoom);
  store.setViewport({ bbox: europe, zoom: 9 });
  loader.calls[1].resolve(fc([point(1, 50)]));
  await tick();
  store.setViewport({ bbox: world, zoom: 4 });
  store.setViewport({ bbox: { west: 0, south: 45, east: 5, north: 50 }, zoom: 10 });
  assert.equal(store.get('cams').status, STATUS.ready, 'data still covering the view is reused');
  assert.equal(loader.calls.length, 2);
});

test('raster layers take their status from the tile renderer', () => {
  const { store } = makeStore([{ id: 'radar', group: 'Weather', name: 'Radar', kind: 'raster', tiles: { url: 'https://tiles.example.org/{z}/{x}/{y}.png' }, source }]);
  store.setEnabled(['radar'], true);
  assert.equal(store.get('radar').status, STATUS.loading);
  store.setRasterStatus('radar', STATUS.failed, 'Map tiles from this source are not loading.');
  assert.equal(store.get('radar').status, STATUS.failed);
  store.retry('radar');
  assert.equal(store.get('radar').status, STATUS.loading);
});

test('destroy aborts every request', () => {
  const loader = deferredLoader();
  const { store } = makeStore([
    { id: 'a', group: 'G', name: 'A', kind: 'point', source, load: loader.load },
    { id: 'b', group: 'G', name: 'B', kind: 'point', source, load: loader.load },
  ]);
  store.setEnabled(['a', 'b'], true);
  store.destroy();
  assert.deepEqual(loader.calls.map((call) => call.aborted), [true, true]);
});

test('sensitive layers start off like every layer and turn on as an ordinary toggle', async () => {
  const { store } = makeStore([{ id: 'bases', group: 'Military', name: 'Bases', kind: 'point', sensitivity: 'sensitive', source, load: async () => fc([point(1, 1)]) }]);
  assert.equal(store.get('bases').on, false);
  store.setEnabled(['bases'], true);
  await tick();
  assert.equal(store.get('bases').status, STATUS.ready);
});

test('commands go through the shared registry: list, set, inspect and clear', async () => {
  const { store } = makeStore([
    { id: 'plants', group: 'Energy', name: 'Power plants', kind: 'point', source, asOf: '2026-11', load: async () => fc([point(1, 1, { id: 'P-1', name: 'Plant one' })]) },
    { id: 'lines', group: 'Energy', name: 'Power lines', kind: 'line', source, load: async () => fc([]) },
  ]);
  const commands = createCommands();
  for (const command of overlayCommands({ store })) commands.register(command);
  assert.deepEqual(commands.list().map((item) => [item.name, item.effect]), [['layers.list', 'read'], ['layers.set', 'view'], ['layers.clear', 'view'], ['layers.inspect', 'read']]);
  const set = await commands.run('layers.set', { ids: ['plants'], on: true, opacity: 0.5 }, { actor: 'agent' });
  assert.equal(set.ok, true, set.error);
  await tick();
  const listed = await commands.run('layers.list', { active: true });
  assert.deepEqual(listed.result.map((item) => [item.id, item.status, item.opacity]), [['plants', 'ready', 0.5]]);
  const inspected = await commands.run('layers.inspect', { id: 'plants', featureId: 'P-1' });
  assert.equal(inspected.result.feature.name, 'Plant one');
  assert.equal(inspected.result.asOf, '2026-11');
  assert.equal((await commands.run('layers.set', { ids: ['ghost'], on: true })).ok, false);
  assert.equal((await commands.run('layers.set', { ids: ['plants'] })).ok, false, 'nothing to change is an error');
  assert.equal((await commands.run('layers.set', { on: true })).ok, false, 'no id is an error');
  const single = await commands.run('layers.set', { id: 'lines', on: true }, { actor: 'agent' });
  assert.equal(single.ok, true, single.error);
  const shape = (await commands.run('layers.list', {})).result.map(({ id, name, group, on }) => ({ id, name, group, on }));
  assert.deepEqual(shape, [{ id: 'plants', name: 'Power plants', group: 'Energy', on: true }, { id: 'lines', name: 'Power lines', group: 'Energy', on: true }]);
  assert.equal((await commands.run('layers.set', { ids: ['plants'], opacity: 3 })).ok, false);
  const cleared = await commands.run('layers.clear', {});
  assert.deepEqual(cleared.result.turnedOff, ['plants', 'lines']);
  assert.equal(store.active().length, 0);
});

test('safe errors drop URLs and stacks', () => {
  assert.equal(safeError(new Error('bad at https://x.example/a?token=1')), 'bad at the source');
  assert.equal(safeError({}), 'The source could not be loaded.');
  assert.equal(safeError(Object.assign(new Error('x'), { name: 'TimeoutError' })), 'The source did not answer in time.');
});

test('the inspector escapes every value and only links http(s) URLs', async () => {
  const [definition] = collectDefinitions([[{ id: 'x', group: 'G', name: 'Layer <b>', kind: 'point', asOf: '2026-12-01',
    source: { name: 'Src "q"', url: 'https://example.org/', license: 'ODbL-1.0', licenseUrl: 'javascript:alert(1)', attribution: '© <OSM>' }, load: async () => fc([]) }]]).definitions;
  const html = featureHtml({ definition, lat: 51.5, lon: -0.12, feature: { props: {
    name: '<img src=x onerror=alert(1)>', type: 'plant', operator: 'O&M', sourceUrl: 'https://example.org/rec?a=1&b=2', id: '"id"' } } });
  assert.ok(!html.includes('<img'), html);
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(html.includes('O&amp;M'));
  assert.ok(html.includes('href="https://example.org/rec?a=1&amp;b=2"'));
  assert.ok(html.includes('rel="noopener noreferrer"'));
  assert.ok(!html.includes('javascript:'), 'unsafe licence link is not linked');
  assert.ok(html.includes('51.5000° N, 0.1200° W'));
  assert.ok(html.includes('2026-12-01 <small>(layer date)</small>'), 'layer date is labelled as such');
  assert.ok(!html.includes('Operator</dt><dd></dd>'));
  const noDate = featureHtml({ definition: { ...definition, asOf: '' }, lat: NaN, lon: NaN, feature: { props: {} } });
  assert.ok(noDate.includes('Unnamed feature'));
  assert.ok(!noDate.includes('Data date'), 'an unknown date is left out');
  assert.ok(!noDate.includes('Coordinates'));
  const list = pickListHtml(Array.from({ length: 45 }, (_, i) => ({ definition, feature: { props: { name: `<n${i}>` } } })));
  assert.ok(list.includes('45 features here'));
  assert.ok(list.includes('5 more here'));
  assert.ok(!list.includes('<n0>'));
});
