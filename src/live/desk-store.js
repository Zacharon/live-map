// Data for the desk: incident feeds and camera lists, each with its own visible state.
// Failure is never hidden: every feed keeps { state, error, fetchedAt } beside whatever it last held,
// and a feed that goes quiet is marked stale by age, not left looking fresh.
import { INCIDENT_FEEDS, CAMERA_SOURCES, feedById } from './feeds.js';
import { haversineKm } from '../annotate/geometry.js';
import { boundsFromArray, boundsIntersect, inBounds } from './geo.js';
import { createPoller } from './poller.js';

export const STALE_AFTER_MS = 6 * 60 * 1000;
const API = '/api/live-desk';

export function createDeskStore({ fetchJson, now = () => Date.now(), onChange = () => {}, intervalMs = 120000, isActive = () => true, doc = globalThis.document, timers = globalThis } = {}) {
  const incidents = new Map(INCIDENT_FEEDS.map((feed) => [feed.id, { id: feed.id, state: 'idle', items: [], dropped: { sensitive: 0, invalid: 0 }, newestAt: null, lagMinutes: null, fetchedAt: null, error: '', stale: false }]));
  const cameras = new Map(CAMERA_SOURCES.map((source) => [source.id, { id: source.id, state: 'idle', items: [], fetchedAt: null, error: '' }]));
  const active = new Set();
  let destroyed = false;
  const inflight = new Set();

  const emit = () => { if (!destroyed) onChange(); };

  async function loadFeed(feedId, signal) {
    const entry = incidents.get(feedId);
    if (!entry || destroyed) return entry;
    entry.state = entry.fetchedAt ? entry.state : 'loading';
    emit();
    try {
      const body = await fetchJson(`${API}?kind=incidents&feed=${encodeURIComponent(feedId)}`, { signal });
      if (destroyed || signal?.aborted) return entry;
      if (!body || body.ok === false || !Array.isArray(body.items)) throw new Error(body?.message || 'The source returned no usable rows.');
      Object.assign(entry, {
        state: body.stale ? 'stale' : 'ok', items: body.items, dropped: body.dropped || entry.dropped, newestAt: body.newestAt || null,
        lagMinutes: Number.isFinite(body.lagMinutes) ? body.lagMinutes : null, fetchedAt: now(), error: body.stale ? `Showing the last good copy: ${body.staleReason || 'source unavailable'}` : '', stale: Boolean(body.stale),
      });
    } catch (error) {
      if (signal?.aborted || destroyed) return entry;
      entry.error = String(error?.message || 'The feed could not be read.').slice(0, 160);
      // Keep older rows on screen but say they are old. A feed with nothing to show is 'failed'.
      entry.state = entry.items.length ? 'stale' : 'failed';
    }
    emit();
    return entry;
  }

  async function pollActive(signal) {
    const ids = [...active];
    await Promise.allSettled(ids.map((id) => loadFeed(id, signal)));
  }

  async function loadOnce(feedIds) {
    const controller = new AbortController();
    inflight.add(controller);
    try { await Promise.allSettled(feedIds.map((id) => loadFeed(id, controller.signal))); } finally { inflight.delete(controller); }
  }

  const poller = createPoller({ run: pollActive, intervalMs, isActive, doc, timers });

  function describe(entry) {
    const age = entry.fetchedAt === null ? null : now() - entry.fetchedAt;
    const state = entry.state === 'ok' && age !== null && age > STALE_AFTER_MS ? 'stale' : entry.state;
    return { ...entry, state };
  }

  return {
    feeds: () => INCIDENT_FEEDS.map((feed) => ({ feed, ...describe(incidents.get(feed.id)), active: active.has(feed.id) })),
    cameraSources: () => CAMERA_SOURCES.map((source) => ({ source, ...cameras.get(source.id) })),
    // Choose which feeds are polled. Feeds not listed are not fetched at all.
    setActiveFeeds(ids) {
      const wanted = new Set(ids.filter((id) => feedById(id)));
      const added = [...wanted].filter((id) => !active.has(id));
      active.clear();
      wanted.forEach((id) => active.add(id));
      if (added.length && poller.started) {
        // A round under way has its own list of feeds and refuses a refresh, so the new ones are asked here.
        if (poller.running) void loadOnce(added);
        else poller.refresh();
      }
      emit();
    },
    activeFeeds: () => [...active],
    startPolling() { poller.start(); },
    stopPolling() { poller.stop(); },
    polling: () => poller.started,
    loadOnce,
    async loadCameras(sourceId, signal) {
      const entry = cameras.get(sourceId);
      if (!entry || destroyed) return entry;
      // 'loading' and 'ok' are never re-requested: a change event must not start another request.
      if (entry.state === 'ok' || entry.state === 'loading') return entry;
      if (entry.state === 'failed' && now() - (entry.failedAt || 0) < 60000) return entry;
      entry.state = 'loading';
      emit();
      try {
        const body = await fetchJson(`${API}?kind=cameras&source=${encodeURIComponent(sourceId)}`, { signal });
        if (destroyed) return entry;
        if (!body || body.ok === false || !Array.isArray(body.items)) throw new Error(body?.message || 'The camera list was empty.');
        Object.assign(entry, { state: 'ok', items: body.items, fetchedAt: now(), error: '' });
      } catch (error) {
        if (!signal?.aborted && !destroyed) Object.assign(entry, { state: 'failed', failedAt: now(), error: String(error?.message || 'The camera list could not be read.').slice(0, 160) });
      }
      emit();
      return entry;
    },
    async cameraTimes(sourceId, ids, signal) {
      try {
        const body = await fetchJson(`${API}?kind=cameratimes&source=${encodeURIComponent(sourceId)}&ids=${encodeURIComponent(ids.join(','))}`, { signal });
        return body?.ok === false ? {} : body?.times || {};
      } catch { return {}; }
    },
    allIncidents() { return INCIDENT_FEEDS.flatMap((feed) => incidents.get(feed.id).items); },
    // For the map: rows of the feeds that are switched on. A feed keeps its rows when it is switched off.
    incidentsInBounds(bounds) { return this.allIncidents().filter((item) => active.has(item.feedId) && item.placed && inBounds(item, bounds)); },
    camerasNear(center, { radiusKm = 25, limit = 12 } = {}) {
      return [...cameras.values()].flatMap((entry) => entry.items)
        .map((item) => ({ item, km: haversineKm(center, item) })).filter((row) => row.km <= radiusKm)
        .sort((a, b) => a.km - b.km).slice(0, limit).map((row) => ({ ...row.item, distanceKm: Math.round(row.km * 10) / 10 }));
    },
    incidentsNear(center, { radiusKm = 10, limit = 50 } = {}) {
      return this.allIncidents().filter((item) => item.placed)
        .map((item) => ({ item, km: haversineKm(center, item) })).filter((row) => row.km <= radiusKm)
        .sort((a, b) => Date.parse(b.item.time) - Date.parse(a.item.time)).slice(0, limit).map((row) => ({ ...row.item, distanceKm: Math.round(row.km * 10) / 10 }));
    },
    feedsCovering(bounds) { return INCIDENT_FEEDS.filter((feed) => boundsIntersect(boundsFromArray(feed.bbox), bounds)).map((feed) => feed.id); },
    camerasCovering(bounds) { return CAMERA_SOURCES.filter((source) => boundsIntersect(boundsFromArray(source.bbox), bounds)).map((source) => source.id); },
    destroy() {
      destroyed = true;
      poller.stop();
      inflight.forEach((controller) => controller.abort());
      inflight.clear();
      active.clear();
    },
  };
}
