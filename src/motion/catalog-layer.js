// Cesium layer for the satellite catalog: one PointPrimitiveCollection, fed by
// a same-origin module worker (main-thread slices when workers are missing).
// Points are SGP4 estimates; failed solutions are hidden, not guessed.

import {buildSatrecs, propagateSlice} from './catalog.js';

export const CATALOG_UPDATE_MS = 2000;
const SLICE = 1500;
const COLORS = {fresh: '#5fe3ff', dated: '#d9b779', stale: '#a58a62'};

export function createCatalogLayer({getGlobe, onPick, onStats = () => {}, workerUrl = new URL('./catalog-worker.js', import.meta.url)}) {
  let objects = [];
  let collection = null;
  let viewer = null;
  let Cesium = null;
  let worker = null;
  let satrecs = null;
  let timer = null;
  let seq = 0;
  let pending = false;
  let handler = null;
  let alive = true;
  let lastStats = {drawn: 0, hidden: 0, ms: 0, propagateMs: 0};

  function attach() {
    const globe = getGlobe?.();
    if (!globe?.ok || !globe.viewer) return false;
    if (viewer === globe.viewer && collection) return true;
    detach();
    ({viewer, Cesium} = globe);
    collection = viewer.scene.primitives.add(new Cesium.PointPrimitiveCollection({blendOption: Cesium.BlendOption.OPAQUE}));
    handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction((movement) => {
      const picked = viewer.scene.pick(movement.position);
      const id = picked?.primitive && picked.collection === collection ? picked.id : null;
      if (typeof id === 'string' && id.startsWith('sat:')) onPick?.(objects.find((o) => `sat:${o.id}` === id) || null);
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
    return true;
  }

  function detach() {
    handler?.destroy();
    handler = null;
    if (collection && viewer && !viewer.isDestroyed?.()) {
      viewer.scene.primitives.remove(collection);
      viewer.scene.requestRender();
    }
    collection = null;
    viewer = null;
  }

  function rebuildPoints() {
    if (!collection) return;
    collection.removeAll();
    const colors = Object.fromEntries(Object.entries(COLORS).map(([k, v]) => [k, Cesium.Color.fromCssColorString(v)]));
    for (const o of objects) {
      collection.add({id: `sat:${o.id}`, position: Cesium.Cartesian3.ZERO, pixelSize: o.ageState === 'fresh' ? 3 : 2.5, color: colors[o.ageState] || colors.stale, show: false});
    }
  }

  function apply(buffer, startedAt) {
    if (!collection || !alive) return;
    const values = new Float64Array(buffer);
    const n = Math.min(collection.length, values.length / 3);
    let drawn = 0;
    const scratch = new Cesium.Cartesian3();
    for (let i = 0; i < n; i++) {
      const point = collection.get(i);
      const x = values[i * 3];
      if (Number.isFinite(x)) {
        scratch.x = x; scratch.y = values[i * 3 + 1]; scratch.z = values[i * 3 + 2];
        point.position = scratch;
        point.show = true;
        drawn++;
      } else point.show = false;
    }
    lastStats = {drawn, hidden: n - drawn, ms: Date.now(), propagateMs: Math.round(performance.now() - startedAt)};
    onStats(lastStats);
    viewer.scene.requestRender();
  }

  function startWorker() {
    if (worker || typeof Worker === 'undefined') return Boolean(worker);
    try {
      worker = new Worker(workerUrl, {type: 'module'});
    } catch {
      worker = null;
      return false;
    }
    worker.onerror = () => { worker?.terminate(); worker = null; satrecs = null; };
    return true;
  }

  // Fallback: propagate in slices on the main thread between frames.
  async function propagateMain(ms) {
    satrecs ||= buildSatrecs(objects.map((o) => o.omm));
    const out = new Float64Array(satrecs.length * 3);
    for (let start = 0; start < satrecs.length; start += SLICE) {
      propagateSlice(satrecs, ms, start, Math.min(satrecs.length, start + SLICE), out);
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (!alive) return null;
    }
    return out.buffer;
  }

  async function tick() {
    if (pending || !objects.length || !attach()) return;
    pending = true;
    const startedAt = performance.now();
    const ms = Date.now();
    try {
      if (worker) {
        const mySeq = ++seq;
        const active = worker;
        const buffer = await new Promise((resolve) => {
          const done = (value) => { clearTimeout(limit); active.removeEventListener('message', listener); resolve(value); };
          const listener = (event) => {
            if (event.data?.type === 'positions' && event.data.seq === mySeq) done(event.data.buffer);
          };
          // A worker that cannot load or answer is replaced by main-thread slices.
          const limit = setTimeout(() => done(null), 10000);
          active.addEventListener('message', listener);
          active.postMessage({type: 'propagate', ms, seq: mySeq});
        });
        if (buffer) apply(buffer, startedAt);
        else {
          worker?.terminate();
          worker = null;
        }
      } else {
        const buffer = await propagateMain(ms);
        if (buffer) apply(buffer, startedAt);
      }
    } finally {
      pending = false;
    }
  }

  return {
    setObjects(next) {
      objects = next.slice();
      satrecs = null;
      if (!attach()) return false;
      rebuildPoints();
      if (startWorker()) worker.postMessage({type: 'load', omms: objects.map((o) => o.omm)});
      tick();
      return true;
    },
    start() {
      if (timer) return;
      timer = setInterval(tick, CATALOG_UPDATE_MS);
      tick();
    },
    stop() {
      clearInterval(timer);
      timer = null;
    },
    stats: () => ({...lastStats, total: objects.length}),
    objectById: (id) => objects.find((o) => o.id === String(id)) || null,
    destroy() {
      alive = false;
      clearInterval(timer);
      timer = null;
      worker?.terminate();
      worker = null;
      detach();
      objects = [];
    },
  };
}
