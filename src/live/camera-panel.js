// The Cameras tab: public agency cameras near the map view, as a grid and as map points.
// Images are the agency's own and are never stored. A tile loads only while it is on screen, the desk is open,
// the Cameras tab is showing and the page is visible, and refreshes no faster than the operator's polite interval.
import { h, externalLink, clock } from './dom.js';
import { CAMERA_SOURCES, cameraSourceById } from './feeds.js';
import { boundsFromArray } from './geo.js';
import { ageMinutes } from './time.js';

export const GRID_LIMIT = 12;
export const STALE_IMAGE_MINUTES = 60;

export function createCameraPanel({ store, getView, flyTo, announce = () => {}, doc = globalThis.document, timers = globalThis, now = () => Date.now(), observe = true } = {}) {
  let shown = false;
  let tileMap = new Map(); // camera id -> { node, img, camera, loadedAt, imageTime, visible }
  let signature = '';
  let sweep = null;
  let observer = null;

  const root = h('div', { class: 'ld-panel ld-cameras', role: 'tabpanel', id: 'ld-panel-cameras', 'aria-labelledby': 'ld-tab-cameras' });
  const jump = h('select', { id: 'ld-cam-jump', 'aria-label': 'Go to a camera area', onchange: () => { const source = cameraSourceById(jump.value); if (source) flyTo(source.bbox); jump.value = ''; } },
    h('option', { value: '', text: 'Go to cameras in...' }), CAMERA_SOURCES.map((source) => h('option', { value: source.id, text: source.title })));
  const status = h('p', { class: 'ld-status', role: 'status', 'aria-live': 'polite' });
  const grid = h('div', { class: 'ld-cam-grid' });
  const sources = h('ul', { class: 'ld-source-list' });
  root.append(
    h('p', { class: 'ld-note', text: 'Official public cameras from the agencies that run them. Pictures load only while they are on screen and refresh no faster than every minute or two. No private, unsecured or scraped cameras. Nothing here reads faces or plates.' }),
    h('div', { class: 'ld-toolbar' }, jump), status, grid,
    h('h4', { class: 'ld-sub', text: 'Camera operators' }), sources);

  function renderSources() {
    sources.replaceChildren(...store.cameraSources().map(({ source, state, items, error }) => h('li', {},
      h('strong', { text: source.title }), ` \u00b7 ${state === 'ok' ? `${items.length} cameras listed` : state === 'loading' ? 'loading' : state === 'failed' ? `could not load: ${error}` : 'not loaded for this view'} \u00b7 `,
      externalLink(source.operatorUrl, source.operator), h('br'), h('span', { class: 'ld-fine', text: `${source.terms} Image time: ${source.imageTime === 'header' ? 'read from the operator\u2019s file header when available' : 'not published; shown as when this page loaded it'}.` }))));
  }

  function imageAge(entry) {
    if (entry.imageTime) {
      const minutes = ageMinutes(entry.imageTime, now());
      const stale = minutes !== null && minutes > STALE_IMAGE_MINUTES;
      return { text: `Operator image time ${clock(entry.imageTime)}${minutes === null ? '' : ` (${minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h`} old)`}${stale ? '. Stale: this camera is not updating.' : ''}`, stale };
    }
    if (entry.loadedAt) return { text: `Loaded ${clock(new Date(entry.loadedAt).toISOString(), { seconds: true })} on your clock. The operator does not publish the capture time.`, stale: false };
    return { text: 'Not loaded yet', stale: false };
  }

  function paint(entry) {
    const { text, stale } = imageAge(entry);
    entry.time.textContent = text;
    entry.node.classList.toggle('is-stale', stale);
  }

  function load(entry) {
    if (!shown || doc?.hidden || !entry.visible) return;
    const source = cameraSourceById(entry.camera.sourceId);
    const interval = (source?.refreshSeconds || 60) * 1000;
    if (entry.loadedAt && now() - entry.loadedAt < interval) return;
    entry.loadedAt = now();
    entry.node.classList.remove('is-failed');
    entry.img.src = `${entry.camera.imageUrl}${entry.camera.imageUrl.includes('?') ? '&' : '?'}_=${Math.floor(now() / 1000)}`;
    paint(entry);
  }

  async function refreshTimes() {
    const bySource = new Map();
    for (const entry of tileMap.values()) {
      const source = cameraSourceById(entry.camera.sourceId);
      if (source?.imageTime !== 'header' || !entry.visible) continue;
      bySource.set(source.id, [...(bySource.get(source.id) || []), entry.camera.id]);
    }
    for (const [sourceId, ids] of bySource) {
      const times = await store.cameraTimes(sourceId, ids.slice(0, 12));
      for (const [id, iso] of Object.entries(times)) {
        const entry = tileMap.get(id);
        if (entry && iso) { entry.imageTime = iso; paint(entry); }
      }
    }
  }

  function buildTile(camera) {
    const img = h('img', { alt: `${camera.name}, public camera image`, decoding: 'async', referrerpolicy: 'no-referrer' });
    const time = h('span', { class: 'ld-cam-time' });
    const source = cameraSourceById(camera.sourceId);
    const node = h('article', { class: 'ld-cam' },
      h('div', { class: 'ld-cam-media' }, img, h('div', { class: 'ld-cam-fail', text: 'Image unavailable right now' })),
      h('div', { class: 'ld-cam-body' },
        h('button', { type: 'button', class: 'ld-link', onclick: () => flyTo([camera.lon, camera.lat, camera.lon, camera.lat], 15), text: camera.name }),
        h('span', { class: 'ld-fine', text: `${source?.title || ''}${camera.distanceKm !== undefined ? ` \u00b7 ${camera.distanceKm} km from the map centre` : ''}${camera.placeNote ? ` \u00b7 ${camera.placeNote}` : ''}` }),
        time, externalLink(source?.operatorUrl, `Operator: ${source?.operator || ''}`, 'ld-fine')));
    const entry = { node, img, time, camera, loadedAt: 0, imageTime: null, visible: !observe };
    img.addEventListener('error', () => { node.classList.add('is-failed'); entry.loadedAt = 0; time.textContent = 'Image could not be loaded. Open the operator link.'; });
    img.addEventListener('load', () => { node.classList.remove('is-failed'); });
    if (observer) observer.observe(node);
    node.__entry = entry;
    return entry;
  }

  function update() {
    renderSources();
    const view = getView();
    if (!view) { status.textContent = 'The map is not ready.'; return; }
    const center = { lat: (view.north + view.south) / 2, lon: (view.east + view.west) / 2 };
    const covering = store.camerasCovering(view);
    const cameras = store.camerasNear(center, { radiusKm: 40, limit: GRID_LIMIT });
    const states = store.cameraSources().filter(({ source }) => covering.includes(source.id));
    if (!covering.length) status.textContent = 'No camera operator on this list covers the current map view. Use "Go to cameras in..." to jump to one.';
    else if (states.some((entry) => entry.state === 'loading')) status.textContent = 'Loading the camera list from the operator.';
    else if (states.every((entry) => entry.state === 'failed')) status.textContent = `Camera list unavailable: ${states[0].error}`;
    else if (!cameras.length) status.textContent = 'No listed camera within 40 km of the map centre. Move the map or use "Go to cameras in...".';
    else status.textContent = `${cameras.length} nearest cameras, from ${[...new Set(cameras.map((camera) => cameraSourceById(camera.sourceId)?.operator))].join(' and ')}.`;
    const next = cameras.map((camera) => camera.id).join('|');
    if (next === signature) return;
    signature = next;
    const nextMap = new Map();
    for (const camera of cameras) nextMap.set(camera.id, tileMap.get(camera.id) || buildTile(camera));
    for (const [id, entry] of tileMap) if (!nextMap.has(id)) { observer?.unobserve(entry.node); entry.img.removeAttribute('src'); }
    tileMap = nextMap;
    grid.replaceChildren(...[...tileMap.values()].map((entry) => entry.node));
    if (!observer) for (const entry of tileMap.values()) { entry.visible = true; }
    for (const entry of tileMap.values()) load(entry);
    announce(`${cameras.length} cameras near the map view.`);
  }

  function ensureLoaded() {
    const view = getView();
    if (!view) return;
    for (const id of store.camerasCovering(view)) void store.loadCameras(id);
  }

  function startSweep() {
    if (sweep !== null) return;
    sweep = timers.setInterval(() => { for (const entry of tileMap.values()) load(entry); void refreshTimes(); }, 15000);
  }

  function stopSweep() { if (sweep !== null) { timers.clearInterval(sweep); sweep = null; } }

  if (observe && typeof globalThis.IntersectionObserver === 'function') {
    observer = new globalThis.IntersectionObserver((records) => {
      for (const record of records) {
        const entry = record.target.__entry;
        if (!entry) continue;
        entry.visible = record.isIntersecting;
        if (entry.visible) load(entry);
      }
      void refreshTimes();
    }, { rootMargin: '80px' });
  }

  return {
    root,
    show() { shown = true; ensureLoaded(); startSweep(); update(); },
    hide() { shown = false; stopSweep(); },
    update() { if (shown) { ensureLoaded(); update(); } },
    // Called when the page becomes visible again.
    resume() { if (shown) { for (const entry of tileMap.values()) load(entry); } },
    visibleCameras: () => [...tileMap.values()].map((entry) => entry.camera),
    destroy() { shown = false; stopSweep(); observer?.disconnect(); observer = null; for (const entry of tileMap.values()) entry.img.removeAttribute('src'); tileMap.clear(); grid.replaceChildren(); },
    boundsOfSource: (id) => { const source = cameraSourceById(id); return source ? boundsFromArray(source.bbox) : null; },
  };
}
