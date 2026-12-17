// Geofences: polygons and circles from a board, flagged as fences, checked
// against observed moving-object positions and against mapped reports while
// the page is open.
//
// This reuses the place-watch rules (src/alerts/place-watch.js): the first
// check primes (marks what is already inside as known, no alert), reports
// are keyed with placeWatchEventKey, and only real coordinates match
// (eventCoordinates). Fence shapes live on the annotate board, not in a second
// alert store: place-watch storage holds circles only (lat, lon, radius, at
// most 10) and its validation would drop a polygon. Runtime state (who is
// inside, which reports were seen) is kept in page memory only.
//
// A contact that stops reporting is neither "exited" nor "inside": it is
// "no longer reported", and no reason is inferred.

import {eventCoordinates, placeWatchEventKey} from '../alerts/place-watch.js';
import {pointInPolygon, pointInCircle, ringEnclosesPole} from './geometry.js';

export const FENCE_LIMIT = 50;
// A position older than this is not used to decide enter or exit.
export const FENCE_MAX_AGE_MS = 15 * 60000;
const SEEN_LIMIT = 2000;

export function fenceFromFeature(feature) {
  const p = feature?.properties || {};
  if (!p.geofence) return null;
  if (p.kind === 'circle' && feature.geometry?.type === 'Point') {
    return {id: feature.id, name: p.name || 'Unnamed fence', kind: 'circle', center: feature.geometry.coordinates, radiusM: p.radiusM};
  }
  if (p.kind === 'polygon' && feature.geometry?.type === 'Polygon') {
    if (ringEnclosesPole(feature.geometry.coordinates[0])) return null;
    return {id: feature.id, name: p.name || 'Unnamed fence', kind: 'polygon', rings: feature.geometry.coordinates};
  }
  return null;
}

/** Why a feature cannot be a fence, or null when it can. */
export function fenceProblem(feature) {
  const kind = feature?.properties?.kind;
  if (kind !== 'polygon' && kind !== 'circle') return 'Only polygons and circles can be geofences.';
  if (kind === 'polygon' && ringEnclosesPole(feature.geometry.coordinates[0])) return 'A polygon around a pole cannot be a geofence; draw a circle instead.';
  return null;
}

export function contains(fence, lon, lat) {
  return fence.kind === 'circle' ? pointInCircle([lon, lat], fence.center, fence.radiusM) : pointInPolygon([lon, lat], fence.rings);
}

export function createFenceMonitor() {
  // fenceId -> {primed, inside:Set, seen:Set, reportsPrimed}
  const state = new Map();
  const entry = (id) => {
    if (!state.has(id)) state.set(id, {primed: false, inside: new Set(), missing: new Set(), seen: new Set(), reportsPrimed: false});
    return state.get(id);
  };

  /** Observed positions. Returns enter/exit/no-longer-reported transitions. */
  function checkContacts(fences, objects, now = Date.now()) {
    const alerts = [];
    const usable = (objects || []).filter((o) => Number.isFinite(o?.latitude) && Number.isFinite(o?.longitude) && Number.isFinite(o?.observedAt)
      && now - o.observedAt <= FENCE_MAX_AGE_MS && o.observedAt <= now + 60000 && !o.replay);
    const present = new Set(usable.map((o) => o.id));
    for (const fence of fences) {
      const s = entry(fence.id);
      const nowInside = new Set(usable.filter((o) => contains(fence, o.longitude, o.latitude)).map((o) => o.id));
      if (s.primed) {
        for (const o of usable) {
          if (nowInside.has(o.id) && !s.inside.has(o.id)) alerts.push({type: 'enter', fence, object: o, at: o.observedAt});
          if (!nowInside.has(o.id) && s.inside.has(o.id)) alerts.push({type: 'exit', fence, object: o, at: o.observedAt});
        }
        for (const id of s.inside) {
          if (!present.has(id) && !s.missing.has(id)) {
            alerts.push({type: 'no-longer-reported', fence, object: {id}, at: now});
            s.missing.add(id);
          }
        }
      }
      // Keep a silent contact in the inside set: it has not been seen leaving.
      const keep = new Set(nowInside);
      for (const id of s.inside) if (!present.has(id)) keep.add(id);
      for (const id of present) s.missing.delete(id);
      s.inside = keep;
      s.primed = true;
    }
    return alerts;
  }

  /** Mapped reports (events). Only new reports inside a fence alert. */
  function checkReports(fences, events) {
    const alerts = [];
    const list = Array.isArray(events) ? events : [];
    for (const fence of fences) {
      const s = entry(fence.id);
      if (!s.reportsPrimed && !list.length) continue;
      for (const event of list) {
        const point = eventCoordinates(event);
        if (!point || !contains(fence, point.lon, point.lat)) continue;
        const key = placeWatchEventKey(event);
        if (s.seen.has(key)) continue;
        s.seen.add(key);
        if (s.reportsPrimed) alerts.push({type: 'report', fence, event, at: Date.now()});
      }
      if (s.seen.size > SEEN_LIMIT) s.seen = new Set([...s.seen].slice(-SEEN_LIMIT));
      s.reportsPrimed = true;
    }
    return alerts;
  }

  return {
    checkContacts,
    checkReports,
    insideCount: (id) => state.get(id)?.inside.size ?? 0,
    forget(id) { state.delete(id); },
    reset() { state.clear(); },
  };
}

export function alertMessage(alert) {
  const name = alert.object?.displayName || alert.object?.id || 'A contact';
  switch (alert.type) {
    case 'enter': return `${name} reported inside ${alert.fence.name}`;
    case 'exit': return `${name} reported outside ${alert.fence.name}`;
    case 'no-longer-reported': return `${name} is no longer reported (last seen inside ${alert.fence.name}). Why is not known.`;
    default: return `New report inside ${alert.fence.name}: ${String(alert.event?.title || 'report').slice(0, 120)}. Check the source.`;
  }
}
