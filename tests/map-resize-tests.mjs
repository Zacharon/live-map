import assert from 'node:assert/strict';
import test from 'node:test';

// Stands in for every Leaflet object and DOM node this check does not look at.
const anything = () => new Proxy(function () {}, {
  get: (_, key) => key === Symbol.toPrimitive ? () => 0 : key === 'then' ? undefined : anything(),
  set: () => true, apply: () => anything(), construct: () => anything(),
});

test('a size check recentres only after a real size change, so it cannot drive an endless redraw', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const box = { width: 800, height: 600 };
  const size = (x, y) => ({ x, y, equals: (other) => other.x === x && other.y === y });
  let known = size(box.width, box.height), recentres = 0;
  const map = new Proxy({
    getSize: () => known, getCenter: () => ({ lat: 1, lng: 2 }), getZoom: () => 4, options: {},
    invalidateSize() { known = size(box.width, box.height); return map; },
    setView() { recentres += 1; return map; },
  }, { get: (target, key) => key in target ? target[key] : key === 'then' ? undefined : anything() });
  const saved = { document: globalThis.document, window: globalThis.window, L: globalThis.L, Image: globalThis.Image };
  globalThis.Image = class { decode() { return Promise.reject(new Error('no images here')); } };
  t.after(() => Object.assign(globalThis, saved));
  const element = new Proxy({ getBoundingClientRect: () => box }, { get: (target, key) => key in target ? target[key] : anything() });
  globalThis.document = { getElementById: () => element, querySelector: () => null, createElement: () => anything(), addEventListener() {} };
  globalThis.window = { setTimeout: (...args) => setTimeout(...args), clearTimeout, addEventListener() {}, requestAnimationFrame() {}, innerWidth: 1200 };
  globalThis.L = new Proxy({ map: () => map }, { get: (target, key) => key in target ? target[key] : anything() });

  const { createMapController } = await import('../src/map/map-controller.js');
  const controller = createMapController({ view: { lat: 1, lon: 2, zoom: 4, basemap: 'dark' } });
  recentres = 0;
  for (let i = 0; i < 5; i += 1) { controller.invalidateMapSize(); t.mock.timers.tick(200); }
  assert.equal(recentres, 0, 'the size did not change');
  box.width = 500;
  controller.invalidateMapSize(); t.mock.timers.tick(200);
  assert.equal(recentres, 1, 'the size changed once');
});
