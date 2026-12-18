// Follow list and its alerts. The list is saved in workspace storage; the alert state lives in page memory.
// Checks read the contacts the page already loaded, so following makes no request and there is no global
// polling. A quiet contact is "no report since", never a crash, a stop or a shutdown.
import {plainText} from '../motion/text.js';
import {createFenceMonitor, FENCE_MAX_AGE_MS} from '../annotate/geofence.js';
import {reportedSquawk, EMERGENCY_SQUAWKS} from './contacts.js';

export const FOLLOW_KEY = 'liveMapTrafficFollow';
export const FOLLOW_SCHEMA = 'live-map-traffic-follow/1';
export const FOLLOW_LIMIT = 50;
export const QUIET_MINUTES = Object.freeze([5, 10, 15, 30, 60]);
const ID = /^(aircraft|vessel):~?[a-z0-9_-]{1,40}$/i;

export function emptyFollow() {
  return {schema: FOLLOW_SCHEMA, quietMinutes: 10, items: []};
}

function cleanItem(raw) {
  const id = plainText(raw?.id, 60);
  if (!ID.test(id)) return null;
  return {id, label: plainText(raw.label, 60) || id, addedAt: Number.isFinite(raw.addedAt) ? raw.addedAt : null};
}

export function cleanFollow(raw) {
  if (!raw || raw.schema !== FOLLOW_SCHEMA || !Array.isArray(raw.items)) return emptyFollow();
  const seen = new Set();
  const items = [];
  for (const item of raw.items) {
    const clean = cleanItem(item);
    if (!clean || seen.has(clean.id)) continue;
    seen.add(clean.id);
    items.push(clean);
    if (items.length >= FOLLOW_LIMIT) break;
  }
  return {schema: FOLLOW_SCHEMA, quietMinutes: QUIET_MINUTES.includes(raw.quietMinutes) ? raw.quietMinutes : 10, items};
}

export function loadFollow(storage) {
  try { return cleanFollow(JSON.parse(storage?.getItem(FOLLOW_KEY) || 'null')); } catch { return emptyFollow(); }
}

/** Returns an error string when the browser refuses to save, otherwise null. */
export function saveFollow(storage, follow) {
  return storage?.setItem(FOLLOW_KEY, JSON.stringify(cleanFollow(follow))) === false ? 'This browser refused to save the follow list.' : null;
}

/** Turns a typed hex code or MMSI into a contact id, or a loaded contact's id unchanged. */
export function followIdFrom(input) {
  const value = plainText(input, 60).toLowerCase();
  if (ID.test(value)) return value;
  if (/^[0-9a-f]{6}$/.test(value)) return `aircraft:${value}`;
  if (/^[0-9]{9}$/.test(value)) return `vessel:${value}`;
  return null;
}

export function addFollow(follow, {id, label}, now = Date.now()) {
  const clean = cleanItem({id, label, addedAt: now});
  if (!clean) throw new Error('That is not a contact id. Use a loaded contact, a 6-character hex code or a 9-digit MMSI.');
  if (follow.items.some((item) => item.id === clean.id)) return follow;
  if (follow.items.length >= FOLLOW_LIMIT) throw new Error(`You can follow at most ${FOLLOW_LIMIT} contacts.`);
  return {...follow, items: [...follow.items, clean]};
}

export function removeFollow(follow, id) {
  return {...follow, items: follow.items.filter((item) => item.id !== id)};
}

/** Inside a {south, west, north, east} box, including one that crosses the antimeridian. */
export function inBounds(bounds, lat, lon) {
  if (!bounds || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < bounds.south || lat > bounds.north) return false;
  return bounds.west <= bounds.east ? lon >= bounds.west && lon <= bounds.east : lon >= bounds.west || lon <= bounds.east;
}

const usable = (o) => o && Number.isFinite(o.latitude) && Number.isFinite(o.longitude) && Number.isFinite(o.observedAt) && !o.replay;

function message(type, label, extra = {}) {
  switch (type) {
    case 'appeared': return `${label} appears in the loaded contacts.`;
    case 'reappeared': return `${label} is reported again in the loaded contacts.`;
    case 'area-enter': return `${label} reported inside the current map area.`;
    case 'area-exit': return `${label} reported outside the current map area.`;
    case 'fence-enter': return `${label} reported inside ${extra.fence}.`;
    case 'fence-exit': return `${label} reported outside ${extra.fence}.`;
    case 'fence-quiet': return `${label} is no longer reported (last seen inside ${extra.fence}). Why is not known.`;
    case 'squawk': return `${label}: squawk ${extra.code} reported by the feed (${EMERGENCY_SQUAWKS[extra.code]}). Check official sources before drawing conclusions.`;
    case 'quiet': return `No report from ${label} for ${extra.minutes} minutes. Why is not known; it may have left the loaded map area or receiver coverage.`;
    default: return `${label}: ${type}.`;
  }
}

/**
 * Compares followed contacts with the previous check. The first check primes: what is already there does
 * not alert, except a reported emergency squawk.
 */
export function createFollowMonitor({fenceMonitor = createFenceMonitor()} = {}) {
  const states = new Map();
  let sequence = 0;

  function check({objects = [], follow, bounds = null, fences = [], now = Date.now()}) {
    const alerts = [];
    const quietMs = (follow?.quietMinutes || 10) * 60000;
    const byId = new Map();
    for (const o of objects) if (usable(o)) byId.set(String(o.id), o);
    const push = (type, item, object, extra = {}) => alerts.push({
      id: `traffic-${now}-${++sequence}`, source: 'traffic', type, contactId: item.id, label: item.label,
      message: message(type, item.label, extra), at: now, observedAt: object?.observedAt ?? null,
      latitude: object?.latitude ?? null, longitude: object?.longitude ?? null, ...extra,
    });
    const followed = [];
    const ids = new Set();
    for (const item of follow?.items || []) {
      ids.add(item.id);
      let s = states.get(item.id);
      if (!s) { s = {primed: false, present: false, seenBefore: false, inArea: null, lastObservedAt: null, quietAlerted: false, squawk: null}; states.set(item.id, s); }
      const object = byId.get(item.id);
      if (object) {
        followed.push({...object, displayName: item.label});
        if (s.primed && !s.present) push(s.seenBefore ? 'reappeared' : 'appeared', item, object);
        const fresh = now - object.observedAt <= FENCE_MAX_AGE_MS && object.observedAt <= now + 60000;
        const inArea = fresh ? inBounds(bounds, object.latitude, object.longitude) : null;
        if (s.primed && inArea != null && s.inArea != null && inArea !== s.inArea) push(inArea ? 'area-enter' : 'area-exit', item, object);
        if (inArea != null) s.inArea = inArea;
        const code = reportedSquawk(object);
        const emergency = code && EMERGENCY_SQUAWKS[code] ? code : null;
        if (emergency && emergency !== s.squawk) push('squawk', item, object, {code: emergency});
        s.squawk = emergency;
        if (s.lastObservedAt == null || object.observedAt > s.lastObservedAt) {
          s.lastObservedAt = object.observedAt;
          s.quietAlerted = false;
        }
        s.present = true;
        s.seenBefore = true;
      } else {
        s.present = false;
        s.inArea = null;
      }
      if (s.lastObservedAt != null && !s.quietAlerted && now - s.lastObservedAt >= quietMs) {
        push('quiet', item, null, {minutes: Math.round(quietMs / 60000)});
        s.quietAlerted = true;
      }
      s.primed = true;
    }
    for (const id of states.keys()) if (!ids.has(id)) states.delete(id);
    const labels = new Map((follow?.items || []).map((item) => [item.id, item]));
    for (const alert of fenceMonitor.checkContacts(fences, followed, now)) {
      const item = labels.get(String(alert.object?.id)) || {id: String(alert.object?.id), label: String(alert.object?.id)};
      const type = alert.type === 'enter' ? 'fence-enter' : alert.type === 'exit' ? 'fence-exit' : 'fence-quiet';
      push(type, item, alert.type === 'no-longer-reported' ? null : alert.object, {fence: alert.fence.name, fenceId: alert.fence.id});
    }
    return alerts;
  }

  /** What the panel shows for each followed contact. */
  function status(id, now = Date.now()) {
    const s = states.get(id);
    if (!s || s.lastObservedAt == null) return {present: false, lastObservedAt: null, ageS: null, inArea: null, squawk: null};
    return {present: s.present, lastObservedAt: s.lastObservedAt, ageS: Math.max(0, Math.round((now - s.lastObservedAt) / 1000)), inArea: s.inArea, squawk: s.squawk};
  }

  return {check, status, reset() { states.clear(); fenceMonitor.reset(); }};
}
