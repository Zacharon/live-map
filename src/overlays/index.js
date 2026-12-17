// Overlay engine: one layer panel and one set of definitions, drawn on the 2D map and on the globe.
// mountOverlays() follows the lane module contract in docs/EXPANSION_PLAN.md. Packs are passed in by
// the integrator; this module never imports pack files itself.
import { collectDefinitions, groupDefinitions } from './definitions.js';
import { leafletBoundsToBbox, normalizeBbox, WORLD } from './geo.js';
import { createLeafletRenderer } from './leaflet-renderer.js';
import { createCesiumRenderer } from './cesium-renderer.js';
import { createPanel } from './panel.js';
import { readSelection, shareUrl, writeSelection } from './selection.js';
import { colorFor, shapeFor } from './shapes.js';
import { createOverlayStore, STATUS } from './store.js';

const DASHES = [[], [7, 5], [2, 4], [10, 4, 2, 4], [4, 3, 4, 8]];
const VIEW_DEBOUNCE_MS = 200;
const GLOBE_CHECK_MS = 1500;

export function buildStyles(definitions) {
  const styles = new Map();
  const counters = { point: 0, line: 0, area: 0, raster: 0 };
  definitions.forEach((definition, index) => {
    const nth = counters[definition.kind]++;
    styles.set(definition.id, {
      shape: definition.kind === 'point' ? shapeFor(definition.icon, nth) : null,
      color: colorFor(definition.color, index),
      dash: definition.kind === 'line' || definition.kind === 'area' ? DASHES[nth % DASHES.length] : [],
    });
  });
  return styles;
}

export function layerSummary(record) {
  const { definition } = record;
  return {
    id: definition.id,
    name: definition.name,
    group: definition.group,
    kind: definition.kind,
    on: record.on,
    status: record.status,
    error: record.error || undefined,
    opacity: record.opacity,
    sensitivity: definition.sensitivity,
    minZoom: definition.minZoom,
    inView: record.status === STATUS.ready ? record.view.shown : undefined,
    grouped: record.status === STATUS.ready ? record.view.grouped : undefined,
    coverage: definition.coverage || undefined,
    asOf: record.data?.asOf || definition.asOf || undefined,
    source: { name: definition.source.name, url: definition.source.url || undefined, license: definition.source.license || undefined, licenseUrl: definition.source.licenseUrl || undefined },
  };
}

// Commands shared by the panel buttons and the agent. Returned as plain objects so tests can run them.
export function overlayCommands({ store }) {
  const known = (ids) => {
    const unknown = ids.filter((id) => !store.get(id));
    if (unknown.length) throw new Error(`Unknown layer: ${unknown.slice(0, 5).join(', ')}`);
  };
  return [
    {
      name: 'layers.list', title: 'List map layers', effect: 'read',
      description: 'List the map overlay layers: id, name, group, on and load status. Use layers.inspect for source, licence, coverage and counts.',
      input: { type: 'object', properties: { query: { type: 'string', maxLength: 80 }, active: { type: 'boolean' } } },
      run({ query = '', active } = {}) {
        const words = query.toLowerCase().split(/\s+/).filter(Boolean);
        return store.records()
          .filter((record) => active === undefined || record.on === active)
          .filter((record) => words.every((word) => `${record.definition.name} ${record.definition.group} ${record.definition.source.name}`.toLowerCase().includes(word)))
          // Short on purpose: the whole list has to fit in one agent step.
          .map(({ definition, on, status, opacity }) => ({ id: definition.id, name: definition.name, group: definition.group, on, status, ...(opacity < 1 ? { opacity } : {}) }));
      },
    },
    {
      name: 'layers.set', title: 'Set map layers', effect: 'view',
      description: 'Turn a map overlay layer on or off by id (or several with ids), or set opacity from 0.05 to 1.',
      input: {
        type: 'object',
        properties: {
          id: { type: 'string', maxLength: 64 },
          ids: { type: 'array', maxItems: 100, items: { type: 'string', maxLength: 64 } },
          on: { type: 'boolean' },
          opacity: { type: 'number', minimum: 0.05, maximum: 1 },
        },
      },
      run({ id, ids: many, on, opacity }) {
        const ids = [...new Set([...(id === undefined ? [] : [id]), ...(many || [])])];
        if (!ids.length) throw new Error('Give id or ids');
        known(ids);
        if (on === undefined && opacity === undefined) throw new Error('Give on, opacity or both');
        if (opacity !== undefined) for (const layerId of ids) store.setOpacity(layerId, opacity);
        if (on !== undefined) store.setEnabled(ids, on);
        return ids.map((layerId) => layerSummary(store.get(layerId)));
      },
    },
    {
      name: 'layers.clear', title: 'Turn all map layers off', effect: 'view',
      description: 'Turn every map overlay layer off.',
      input: { type: 'object', properties: {} },
      run() { return { turnedOff: store.clear() }; },
    },
    {
      name: 'layers.inspect', title: 'Inspect a map layer', effect: 'read',
      description: 'Describe one map overlay layer: status, source, licence, coverage and counts. With featureId, also return that loaded feature.',
      input: { type: 'object', required: ['id'], properties: { id: { type: 'string', maxLength: 64 }, featureId: { type: 'string', maxLength: 200 } } },
      run({ id, featureId }) {
        known([id]);
        const record = store.get(id);
        const summary = { ...layerSummary(record), description: record.definition.description || undefined, attribution: record.definition.source.attribution || undefined };
        if (featureId === undefined) return summary;
        const feature = record.data?.features.find((item) => item.props.id === featureId);
        return { ...summary, feature: feature ? { ...feature.props, geometryType: feature.geometry.type } : null };
      },
    },
  ];
}

export function mountOverlays(context = {}) {
  const { map, L, getGlobe = () => null, host, commands = null, announce = () => {}, fetchJson = null, storage = null, packs = [] } = context;
  const place = context.location || globalThis.location;
  const { definitions, rejected } = collectDefinitions(packs);
  const styles = buildStyles(definitions);
  const styleOf = (id) => styles.get(id);
  const store = createOverlayStore({ definitions, fetchJson, readViewport: () => currentViewport() });
  const known = new Set(definitions.map((definition) => definition.id));
  const local = new Map(overlayCommands({ store }).map((command) => [command.name, command]));
  const unregister = [];
  if (commands?.register) {
    for (const command of local.values()) {
      try { unregister.push(commands.register(command)); } catch { /* already registered by an earlier mount */ }
    }
  }
  const run = (name, input) => {
    if (commands?.run && unregister.length) return commands.run(name, input, { actor: 'person' });
    try { return Promise.resolve({ ok: true, result: local.get(name).run(input) }); } catch (error) { return Promise.resolve({ ok: false, error: error.message }); }
  };

  let leaflet = null;
  let cesium = null;
  let globeTimer = null;
  let viewTimer = null;
  let persistTimer = null;
  let destroyed = false;
  let lastGlobe = null;

  function liveGlobe() {
    try {
      const globe = getGlobe();
      return globe?.ok && globe.viewer && !globe.viewer.isDestroyed?.() ? globe : null;
    } catch {
      return null;
    }
  }

  function currentViewport() {
    const globe = liveGlobe();
    if (globe) {
      let bbox = null;
      try { bbox = normalizeBbox(globe.currentBbox?.()); } catch { bbox = null; }
      let zoom = NaN;
      try { zoom = globe.currentTarget?.().zoom; } catch { zoom = NaN; }
      return { bbox: bbox || WORLD, zoom: Number.isFinite(zoom) ? zoom : map?.getZoom?.() ?? 2 };
    }
    if (!map) return { bbox: WORLD, zoom: 2 };
    return { bbox: leafletBoundsToBbox(map.getBounds()) || WORLD, zoom: map.getZoom() };
  }

  function onViewChange() {
    if (viewTimer != null) clearTimeout(viewTimer);
    viewTimer = setTimeout(() => {
      viewTimer = null;
      if (!destroyed) store.setViewport(currentViewport());
    }, VIEW_DEBOUNCE_MS);
  }

  const onPick = (picks) => {
    panel.showPicks(picks);
    announce(picks.length === 1 ? `Selected ${picks[0].feature.props.name || 'a feature'} on ${picks[0].definition.name}.` : `${picks.length} features here. Choose one from the list.`);
  };

  function drawn() { panel.refreshCounts(); }

  function syncGlobe() {
    if (destroyed) return;
    const globe = store.active().length ? liveGlobe() : null;
    if (cesium && (!globe || cesium.viewer !== globe.viewer)) {
      try { if (!cesium.viewer.isDestroyed?.()) cesium.viewer.camera.moveEnd.removeEventListener(onViewChange); } catch { /* viewer already gone */ }
      cesium.destroy();
      cesium = null;
    }
    if (!cesium && globe) {
      try {
        cesium = createCesiumRenderer({ globe, store, styleOf, onPick, announce, onDrawn: drawn });
        globe.viewer.camera.moveEnd.addEventListener(onViewChange);
        cesium.sync();
      } catch {
        cesium = null;
        panel.notify('Layers could not be drawn on the globe. They are still on the flat map.');
      }
    }
    const present = Boolean(globe);
    if (present !== lastGlobe) {
      lastGlobe = present;
      if (store.active().length) onViewChange();
    }
  }

  function startRendering() {
    if (!leaflet && map && L) {
      leaflet = createLeafletRenderer({ map, L, store, styleOf, onPick, announce, onDrawn: drawn });
      map.on('moveend', onViewChange);
    }
    // The globe can appear or vanish at any time; check while layers are on, never otherwise.
    if (globeTimer == null) globeTimer = setInterval(syncGlobe, GLOBE_CHECK_MS);
    syncGlobe();
  }

  function stopRendering() {
    if (globeTimer != null) clearInterval(globeTimer);
    globeTimer = null;
    if (viewTimer != null) clearTimeout(viewTimer);
    viewTimer = null;
    if (leaflet) {
      map.off('moveend', onViewChange);
      leaflet.destroy();
      leaflet = null;
    }
    syncGlobe();
    lastGlobe = null;
  }

  function persist() {
    if (persistTimer != null) clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      persistTimer = null;
      const active = store.active();
      const opacity = Object.fromEntries(active.map((record) => [record.definition.id, record.opacity]));
      writeSelection(storage, active.map((record) => record.definition.id), opacity);
    }, 300);
  }

  async function share() {
    const ids = store.active().map((record) => record.definition.id);
    const url = shareUrl(place?.href || '', ids);
    if (!url) { panel.notify('A link could not be made here.'); return; }
    try {
      await globalThis.navigator.clipboard.writeText(url);
      panel.notify(ids.length ? 'Link copied. It opens the map with these layers on.' : 'Link copied. It opens the map with all layers off.');
    } catch {
      panel.notify(`Copy this link: ${url}`);
    }
  }

  function zoomTo(zoom) {
    const globe = liveGlobe();
    if (globe?.applyView && globe.currentTarget) globe.applyView({ ...globe.currentTarget(), zoom: Math.max(zoom, globe.currentTarget().zoom || 0) }, { animate: true });
    else map?.setZoom?.(Math.max(zoom, map.getZoom()));
  }

  const panel = createPanel({ host, groups: groupDefinitions(definitions), store, styleOf, run, onZoomTo: zoomTo, onShare: share, rejected });

  store.subscribe((change) => {
    if (destroyed) return;
    panel.update(change);
    const active = store.active().length;
    if (active && !leaflet && !cesium) startRendering();
    if (change.type === 'selection' || change.type === 'style') persist();
    if (change.type === 'selection') {
      if (active) syncGlobe();
      else stopRendering();
    }
    leaflet?.sync(change);
    cesium?.sync(change);
    if (change.type === 'data' && change.id) {
      const record = store.get(change.id);
      if (record.status === STATUS.failed) announce(`${record.definition.name} failed to load.`);
      else if (record.status === STATUS.empty) announce(`${record.definition.name}: nothing mapped in this area.`);
    }
  });

  // Restore: a shared link first, then the saved choice. Sensitive layers stay off unless chosen.
  const initial = readSelection({ search: place?.search || '', storage, known });
  for (const [id, value] of Object.entries(initial.opacity)) store.setOpacity(id, value);
  store.setViewport(currentViewport());
  if (initial.ids?.length) store.setEnabled(initial.ids, true);
  panel.update();

  return {
    open() {
      host.hidden = false;
      host.classList.add('ovl-open');
      panel.focus();
    },
    close() {
      host.classList.remove('ovl-open');
      host.hidden = true;
    },
    // The integrator may call this when the globe opens or closes, instead of waiting for the check.
    syncGlobe,
    // Draw now (after a layout change, for example); returns how many glyphs and shapes were drawn.
    redraw() {
      leaflet?.drawNow();
      cesium?.drawNow();
      return { map: leaflet?.drawnCount() ?? 0, globe: cesium?.drawnCount() ?? 0 };
    },
    destroy() {
      if (destroyed) return;
      store.destroy();
      stopRendering();
      if (persistTimer != null) clearTimeout(persistTimer);
      destroyed = true;
      cesium?.destroy();
      cesium = null;
      for (const off of unregister) off?.();
      panel.destroy();
    },
    // For tests and the agent dock.
    store,
    shareUrl: () => shareUrl(place?.href || '', store.active().map((record) => record.definition.id)),
  };
}
