// Layer state and loading. No DOM and no map here, so every rule is testable in Node.
// Each layer has one request at a time: a newer request, turning the layer off or leaving its zoom
// range aborts the old one, and a response that arrives after that is dropped.
import { normalizeCollection, stackOrder } from './definitions.js';
import { bboxContains, isWorld, padBbox, splitBbox, WORLD } from './geo.js';

export const STATUS = Object.freeze({
  off: 'off', loading: 'loading', ready: 'ready', empty: 'empty', failed: 'failed', zoom: 'zoom',
});

const LOAD_TIMEOUT_MS = 20000;

export function safeError(error) {
  if (error?.name === 'TimeoutError' || error?.code === 'timeout') return 'The source did not answer in time.';
  const message = typeof error?.message === 'string' ? error.message : '';
  // Keep a short plain message; never a stack, a URL with a query or a payload.
  const clean = message.replace(/https?:\/\/\S+/g, 'the source').replace(/\s+/g, ' ').trim().slice(0, 140);
  return clean || 'The source could not be loaded.';
}

export function createOverlayStore({ definitions, fetchJson = null, readViewport = null, timeoutMs = LOAD_TIMEOUT_MS, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const layers = new Map();
  const order = stackOrder(definitions);
  const listeners = new Set();
  let viewport = { bbox: WORLD, zoom: 2 };
  for (const definition of definitions) {
    layers.set(definition.id, {
      definition, on: false, opacity: 1, status: STATUS.off, error: '', data: null,
      loadedBbox: null, loadedZoom: null, seq: 0, controller: null, timer: null, view: { shown: 0, grouped: 0 },
    });
  }

  const emit = (change) => { for (const listener of Array.from(listeners)) listener(change); };

  function abort(record) {
    if (record.timer != null) clearTimer(record.timer);
    record.timer = null;
    record.seq += 1;
    if (record.controller) {
      const controller = record.controller;
      record.controller = null;
      try { controller.abort(); } catch { /* aborting twice is harmless */ }
    }
  }

  function needsLoad(record) {
    const { definition } = record;
    if (!definition.load) return false;
    // A failed layer waits for Retry instead of hitting a failing source on every pan.
    if (record.status === STATUS.failed) return false;
    if (record.controller) return !bboxContains(record.pendingBbox, viewport.bbox);
    if (!record.data) return true;
    if (definition.static || isWorld(record.loadedBbox)) return false;
    return !bboxContains(record.loadedBbox, viewport.bbox);
  }

  async function load(record) {
    abort(record);
    const seq = record.seq;
    const controller = new AbortController();
    record.controller = controller;
    record.status = STATUS.loading;
    record.error = '';
    emit({ id: record.definition.id, type: 'status' });
    const bbox = padBbox(viewport.bbox, 0.25) || WORLD;
    record.pendingBbox = bbox;
    let timedOut = false;
    record.timer = setTimer(() => { timedOut = true; controller.abort(); }, timeoutMs);
    try {
      const collection = await record.definition.load({ bbox, bboxes: splitBbox(bbox), zoom: viewport.zoom, signal: controller.signal, fetchJson });
      if (seq !== record.seq || !record.on) return;
      const data = normalizeCollection(collection, record.definition);
      record.data = data;
      record.loadedBbox = bbox;
      record.loadedZoom = viewport.zoom;
      record.status = data.features.length ? STATUS.ready : STATUS.empty;
    } catch (error) {
      if (seq !== record.seq || !record.on) return;
      record.status = STATUS.failed;
      record.error = timedOut ? 'The source did not answer in time.' : safeError(error);
    } finally {
      if (seq === record.seq) {
        if (record.timer != null) clearTimer(record.timer);
        record.timer = null;
        record.controller = null;
      }
    }
    emit({ id: record.definition.id, type: 'data' });
  }

  function refresh(record) {
    if (!record.on) return;
    const { definition } = record;
    if (viewport.zoom < definition.minZoom) {
      if (record.controller) abort(record);
      if (record.status === STATUS.failed) record.error = '';
      if (record.status !== STATUS.zoom) {
        record.status = STATUS.zoom;
        emit({ id: definition.id, type: 'status' });
      }
      return;
    }
    if (!definition.load) {
      // Tile layers report their own state through setRasterStatus().
      if (record.status === STATUS.zoom || record.status === STATUS.off) {
        record.status = STATUS.loading;
        emit({ id: definition.id, type: 'status' });
      }
      return;
    }
    if (needsLoad(record)) {
      load(record);
      return;
    }
    if (record.status === STATUS.zoom) {
      // Back in range with data that still covers the view.
      record.status = record.data ? (record.data.features.length ? STATUS.ready : STATUS.empty) : STATUS.loading;
      emit({ id: definition.id, type: 'status' });
      if (!record.data) load(record);
    }
  }

  function setOn(record, on) {
    if (record.on === on) return false;
    record.on = on;
    if (!on) {
      abort(record);
      record.status = STATUS.off;
      record.error = '';
      // Turning a layer off frees its features; turning it on again reloads them.
      record.data = null;
      record.loadedBbox = null;
      record.view = { shown: 0, grouped: 0 };
      emit({ id: record.definition.id, type: 'status' });
      return true;
    }
    record.status = STATUS.off;
    refresh(record);
    if (record.status === STATUS.off) {
      record.status = STATUS.loading;
      emit({ id: record.definition.id, type: 'status' });
    }
    return true;
  }

  const get = (id) => layers.get(id) || null;

  return {
    order,
    get,
    ids: () => [...layers.keys()],
    records: () => [...layers.values()],
    active: () => order.map(get).filter((record) => record.on),
    viewport: () => viewport,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    setViewport(next) {
      if (!next?.bbox || !Number.isFinite(next.zoom)) return;
      viewport = { bbox: next.bbox, zoom: next.zoom };
      for (const record of layers.values()) refresh(record);
      emit({ type: 'viewport' });
    },
    setEnabled(ids, on) {
      const changed = [];
      // Load for the view the person is looking at now, not the one seen when layers were last on.
      if (on && readViewport) {
        const next = readViewport();
        if (next?.bbox && Number.isFinite(next.zoom)) viewport = { bbox: next.bbox, zoom: next.zoom };
      }
      for (const id of ids) {
        const record = get(id);
        if (record && setOn(record, Boolean(on))) changed.push(id);
      }
      if (changed.length) emit({ type: 'selection', ids: changed });
      return changed;
    },
    setOpacity(id, opacity) {
      const record = get(id);
      if (!record || !Number.isFinite(opacity)) return false;
      record.opacity = Math.max(0.05, Math.min(1, opacity));
      emit({ id, type: 'style' });
      return true;
    },
    clear() {
      const ids = [...layers.values()].filter((record) => record.on).map((record) => record.definition.id);
      return this.setEnabled(ids, false);
    },
    retry(id) {
      const record = get(id);
      if (!record?.on) return false;
      if (!record.definition.load) {
        record.status = STATUS.loading;
        emit({ id, type: 'retry' });
        return true;
      }
      record.data = null;
      record.loadedBbox = null;
      if (viewport.zoom < record.definition.minZoom) { refresh(record); return true; }
      load(record);
      return true;
    },
    setRasterStatus(id, status, error = '') {
      const record = get(id);
      if (!record?.on || record.definition.load || record.status === STATUS.zoom) return;
      if (record.status === status && record.error === error) return;
      record.status = status;
      record.error = error;
      emit({ id, type: 'status' });
    },
    setViewCounts(id, counts) {
      const record = get(id);
      if (!record) return;
      record.view = { shown: counts.shown || 0, grouped: counts.grouped || 0 };
    },
    destroy() {
      for (const record of layers.values()) abort(record);
      listeners.clear();
    },
  };
}
