// Live desk: official news video, public cameras, dispatch-call incidents and a wire list.
// mountLiveDesk(context) follows the lane contract. Importing this file does nothing. Nothing is fetched,
// polled or added to the map until open() runs, and close() or destroy() removes every timer, listener,
// request, map layer and player.
import { h } from './dom.js';
import { createDeskStore } from './desk-store.js';
import { createNewsPanel } from './news-panel.js';
import { createCameraPanel } from './camera-panel.js';
import { createIncidentPanel } from './incident-panel.js';
import { createWirePanel } from './wire-panel.js';
import { buildNewsList } from './news-list.js';
import { boundsFromArray } from './geo.js';

export { normaliseIncidents } from './incident-adapters.js';
export { normaliseCameras } from './camera-adapters.js';

export const TABS = Object.freeze([['video', 'News video'], ['cameras', 'Cameras'], ['incidents', 'Incidents'], ['wire', 'Wire']]);

// Shape place watch understands: id, title, lat, lon. Only rows with a real map position are included.
export function toWatchEvents(incidents) {
  return incidents.filter((item) => item.placed).map((item) => ({
    id: item.id, title: `${item.type}${item.place ? ` near ${item.place}` : ''}`, lat: item.lat, lon: item.lon, occurredAt: item.time, updatedAt: item.updatedAt || item.time,
    provider: 'live-desk', recordKind: 'dispatch-call', status: item.status, sourceName: item.source.name, sourceUrl: item.source.url,
  }));
}

export function mountLiveDesk(context = {}) {
  const { map, L, host, getState = () => ({ events: [] }), commands, announce = () => {}, fetchJson, onIncidents, now = () => Date.now(), doc = globalThis.document, timers = globalThis } = context;
  if (!host) throw new Error('mountLiveDesk needs a host element');
  if (typeof fetchJson !== 'function') throw new Error('mountLiveDesk needs fetchJson');

  let opened = false;
  let destroyed = false;
  let tab = 'video';
  let moveTimer = null;
  const listeners = new Set();
  let cameraLayer = null;
  let incidentLayer = null;
  const unregister = [];

  const viewBounds = () => {
    if (!map?.getBounds) return null;
    const b = map.getBounds();
    return { south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() };
  };
  const viewCenter = () => { const c = map?.getCenter?.(); return c ? { lat: c.lat, lon: c.lng } : null; };

  function flyTo(box, zoom) {
    if (!map) return;
    const [west, south, east, north] = box;
    if (west === east && south === north) map.setView([south, west], zoom || 15);
    else map.fitBounds([[south, west], [north, east]], { maxZoom: zoom || 13 });
  }

  function emitIncidents() {
    const all = store.allIncidents();
    for (const callback of listeners) { try { callback(all); } catch { /* a watcher error must not stop the desk */ } }
    if (typeof onIncidents === 'function') { try { onIncidents(all); } catch { /* same */ } }
  }

  const store = createDeskStore({
    fetchJson, now, doc, timers,
    isActive: () => opened && !doc?.hidden,
    onChange: () => { if (destroyed) return; refresh(); },
  });

  const news = createNewsPanel({ announce, timers });
  const cameras = createCameraPanel({ store, getView: viewBounds, flyTo, announce, doc, timers, now });
  const incidents = createIncidentPanel({ store, getView: viewBounds, flyTo, now });
  const wire = createWirePanel({ getState, getView: viewBounds, now });
  const panels = { video: news, cameras, incidents, wire };

  const tablist = h('div', { class: 'ld-tabs', role: 'tablist', 'aria-label': 'Live desk sections' });
  const tabButtons = new Map();
  for (const [id, label] of TABS) {
    const button = h('button', { type: 'button', role: 'tab', id: `ld-tab-${id}`, 'aria-controls': `ld-panel-${id}`, 'aria-selected': 'false', tabindex: '-1', class: 'ld-tab', text: label, onclick: () => setTab(id) });
    tabButtons.set(id, button);
    tablist.append(button);
  }
  tablist.addEventListener('keydown', (event) => {
    const ids = TABS.map(([id]) => id);
    const index = ids.indexOf(tab);
    const next = { ArrowRight: ids[(index + 1) % ids.length], ArrowLeft: ids[(index + ids.length - 1) % ids.length], Home: ids[0], End: ids.at(-1) }[event.key];
    if (next) { event.preventDefault(); setTab(next); tabButtons.get(next).focus(); }
  });

  const shell = h('section', { class: 'live-desk', 'aria-label': 'Live desk' },
    h('header', { class: 'ld-head' }, h('h3', { class: 'ld-title', text: 'Live desk' }), h('p', { class: 'ld-fine', text: 'Official streams, public cameras and open dispatch data. Free sources only.' })),
    tablist, news.root, cameras.root, incidents.root, wire.root);
  shell.hidden = true;
  for (const panel of Object.values(panels)) panel.root.hidden = true;
  host.append(shell);

  // Leaflet parses popup strings as HTML, and these words come from city feeds.
  const popup = (text) => h('span', { text });

  function updateLayers() {
    if (!map || !L || !opened) return;
    cameraLayer?.clearLayers();
    incidentLayer?.clearLayers();
    const view = viewBounds();
    if (tab === 'cameras') {
      for (const camera of cameras.visibleCameras()) {
        L.circleMarker([camera.lat, camera.lon], { radius: 6, weight: 2, color: '#28e5e1', fillColor: '#0b1420', fillOpacity: 0.9 })
          .bindPopup(popup(`${camera.name} (public camera, ${camera.sourceId})`)).addTo(cameraLayer);
      }
    }
    if (tab === 'incidents' && view) {
      for (const item of store.incidentsInBounds(view).slice(0, 250)) {
        const color = item.status === 'active' ? '#ff6b5e' : item.status === 'resolved' ? '#9fb3c4' : '#f2d04b';
        L.circleMarker([item.lat, item.lon], { radius: 5, weight: 1.5, color, fillColor: color, fillOpacity: 0.55 })
          .bindPopup(popup(`${item.type}. ${item.place || 'Place rounded'}. Dispatch call, not a confirmed incident.`)).addTo(incidentLayer);
      }
    }
  }

  function autoSelectFeeds() {
    const view = viewBounds();
    if (!view || store.activeFeeds().length) return;
    store.setActiveFeeds(store.feedsCovering(view).slice(0, 4));
  }

  function refresh() {
    if (!opened || destroyed) return;
    if (tab === 'incidents') incidents.update();
    if (tab === 'cameras') cameras.update();
    if (tab === 'wire') wire.update();
    updateLayers();
    emitIncidents();
  }

  function setTab(id) {
    if (!panels[id]) return;
    if (tab === 'video' && id !== 'video') news.stop();
    panels[tab]?.hide?.();
    tab = id;
    for (const [key, button] of tabButtons) { button.setAttribute('aria-selected', String(key === id)); button.tabIndex = key === id ? 0 : -1; }
    for (const [key, panel] of Object.entries(panels)) panel.root.hidden = key !== id;
    if (opened) {
      if (id === 'incidents') { autoSelectFeeds(); store.startPolling(); void store.loadOnce(store.activeFeeds()); }
      panels[id].show?.();
      updateLayers();
    }
  }

  function onMove() {
    if (moveTimer !== null) timers.clearTimeout(moveTimer);
    moveTimer = timers.setTimeout(() => {
      moveTimer = null;
      if (!opened) return;
      if (tab === 'incidents') { const covering = store.feedsCovering(viewBounds()); if (!store.activeFeeds().length) store.setActiveFeeds(covering.slice(0, 4)); }
      refresh();
    }, 350);
  }

  const onVisible = () => { if (opened && !doc.hidden) cameras.resume(); };

  function open({ tab: wanted } = {}) {
    if (destroyed) return;
    if (!opened) {
      opened = true;
      shell.hidden = false;
      if (map && L) { cameraLayer = L.layerGroup().addTo(map); incidentLayer = L.layerGroup().addTo(map); map.on('moveend', onMove); }
      doc?.addEventListener('visibilitychange', onVisible);
    }
    setTab(wanted && panels[wanted] ? wanted : tab);
  }

  function close() {
    if (!opened) return;
    opened = false;
    news.stop();
    cameras.hide();
    incidents.hide();
    store.stopPolling();
    if (moveTimer !== null) { timers.clearTimeout(moveTimer); moveTimer = null; }
    map?.off?.('moveend', onMove);
    doc?.removeEventListener('visibilitychange', onVisible);
    for (const layer of [cameraLayer, incidentLayer]) { layer?.clearLayers(); map?.removeLayer?.(layer); }
    cameraLayer = incidentLayer = null;
    shell.hidden = true;
  }

  function destroy() {
    if (destroyed) return;
    close();
    destroyed = true;
    unregister.splice(0).forEach((fn) => fn?.());
    store.destroy();
    cameras.destroy();
    listeners.clear();
    shell.remove();
  }

  // Commands share the desk's own code, so people and the agent get the same rows and the same limits.
  const near = (input) => {
    const center = Number.isFinite(input.lat) && Number.isFinite(input.lon) ? { lat: input.lat, lon: input.lon } : viewCenter();
    return center;
  };
  if (commands?.register) {
    const where = { lat: { type: 'number', minimum: -90, maximum: 90 }, lon: { type: 'number', minimum: -180, maximum: 180 }, radiusKm: { type: 'number', minimum: 0.5, maximum: 100 }, limit: { type: 'integer', minimum: 1, maximum: 60 } };
    unregister.push(
      commands.register({ name: 'live.open', title: 'Open the live desk', description: 'Open the live desk on News video, Cameras, Incidents or Wire.', effect: 'view',
        input: { type: 'object', properties: { tab: { type: 'string', enum: TABS.map(([id]) => id) } } }, run: ({ tab: wanted }) => { open({ tab: wanted }); return { open: true, tab }; } }),
      commands.register({ name: 'live.cameras.near', title: 'Public cameras near a point', description: 'List official public cameras near a point, or the map centre. Returns name, operator link and image URL; never reads the pictures.', effect: 'read',
        input: { type: 'object', properties: where }, run: async (input) => {
          const center = near(input);
          if (!center) return { cameras: [], note: 'No point given and the map is not ready.' };
          const view = { south: center.lat - 0.3, north: center.lat + 0.3, west: center.lon - 0.4, east: center.lon + 0.4 };
          await Promise.all(store.camerasCovering(view).map((id) => store.loadCameras(id)));
          return { center, cameras: store.camerasNear(center, { radiusKm: input.radiusKm ?? 10, limit: input.limit ?? 12 }) };
        } }),
      commands.register({ name: 'live.incidents.near', title: 'Dispatch calls near a point', description: 'List recent dispatch calls from open city data near a point, or the map centre. Calls are not confirmed incidents. Sensitive types are already removed.', effect: 'read',
        input: { type: 'object', properties: where }, run: async (input) => {
          const center = near(input);
          if (!center) return { incidents: [], note: 'No point given and the map is not ready.' };
          const view = { south: center.lat - 0.2, north: center.lat + 0.2, west: center.lon - 0.3, east: center.lon + 0.3 };
          const ids = store.feedsCovering(view);
          await store.loadOnce(ids);
          return { center, feeds: store.feeds().filter(({ feed }) => ids.includes(feed.id)).map(({ feed, state, lagMinutes }) => ({ id: feed.id, city: feed.city, state, lagMinutes, delayed: Boolean(feed.delayed) })), incidents: store.incidentsNear(center, { radiusKm: input.radiusKm ?? 5, limit: input.limit ?? 30 }), disclaimer: 'Dispatch calls, not confirmed crimes.' };
        } }),
      commands.register({ name: 'live.news.list', title: 'Loaded news, newest first', description: 'List the news and reports already loaded on the page, newest first, with source, age and place.', effect: 'read',
        input: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 100 }, scope: { type: 'string', enum: ['news', 'all'] } } },
        run: ({ limit = 30, scope = 'news' }) => buildNewsList(getState()?.events || [], { now: now(), limit, scope }) }));
  }

  return {
    open, close, destroy,
    isOpen: () => opened,
    getIncidents: () => store.allIncidents(),
    getWatchEvents: () => toWatchEvents(store.allIncidents()),
    // Subscribe to the normalised incident array. Returns an unsubscribe function.
    onIncidents(callback) { listeners.add(callback); return () => listeners.delete(callback); },
    setBounds: (box) => flyTo(box),
    _store: store, _boundsFromArray: boundsFromArray,
  };
}
