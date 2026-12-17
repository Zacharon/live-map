// Durable track history, opt-in, kept in this browser only (IndexedDB).
// Stores observed reports and nothing else: no owner, operator, route or
// inferred value. A retention limit and a size cap are enforced on every
// write; one contact or everything can be deleted; history can be exported.

import {cleanSamples} from './track-math.js';
import {plainText} from './text.js';
import {speedInKnots} from '../moving-objects/contact-history.js';

export const HISTORY_SETTINGS_KEY = 'liveMapTrackHistory';
export const HISTORY_SCHEMA = 'live-map-track-history/1';
export const RETENTION_DAYS = Object.freeze([1, 3, 7, 30]);
export const HISTORY_LIMITS = Object.freeze({contacts: 300, samplesPerContact: 4000, totalSamples: 60000, bytes: 6 * 1024 * 1024});
const DAY = 86400000;
// Rough stored size of one sample, used for the byte cap.
const SAMPLE_BYTES = 96;

export function readSettings(storage) {
  try {
    const raw = JSON.parse(storage?.getItem(HISTORY_SETTINGS_KEY) || '{}');
    return {enabled: raw.enabled === true, retentionDays: RETENTION_DAYS.includes(raw.retentionDays) ? raw.retentionDays : 7};
  } catch {
    return {enabled: false, retentionDays: 7};
  }
}

export function writeSettings(storage, settings) {
  return storage?.setItem(HISTORY_SETTINGS_KEY, JSON.stringify({enabled: settings.enabled === true, retentionDays: RETENTION_DAYS.includes(settings.retentionDays) ? settings.retentionDays : 7}));
}

const cleanText = (value, max) => plainText(value, max);

/** The only fields a stored contact keeps. */
export function contactRecord(object, samples) {
  return {
    id: cleanText(object.id, 100),
    objectType: object.objectType === 'vessel' ? 'vessel' : object.objectType === 'satellite' ? 'satellite' : 'aircraft',
    displayName: cleanText(object.displayName, 60),
    providerId: cleanText(object.providerId, 40),
    sourceName: cleanText(object.sourceName, 80),
    samples,
  };
}

/**
 * Samples from a live moving object: its observed track plus its latest
 * report. Speed is converted to knots here, once; a speed whose unit the
 * feed did not state becomes null rather than a guess.
 */
export function samplesOf(object) {
  const latest = {latitude: object.latitude, longitude: object.longitude, observedAt: object.observedAt, altitude: object.altitude, speed: object.speed, heading: object.heading};
  return cleanSamples([...(object.observedTrack || []), latest]).map((s) => ({...s, speed: s.speed == null ? null : speedInKnots({...object, speed: s.speed})}));
}

/** Merges new reports, drops expired ones and caps the per-contact count. */
export function mergeSamples(existing, incoming, {now, retentionDays}) {
  const cutoff = now - retentionDays * DAY;
  return cleanSamples([...(existing || []), ...(incoming || [])])
    .filter((s) => s.observedAt >= cutoff && s.observedAt <= now + 60000)
    .slice(-HISTORY_LIMITS.samplesPerContact);
}

/**
 * Applies retention and the global caps to every record. Oldest samples go
 * first; contacts with nothing left are removed. Returns the kept records and
 * the ids to delete.
 */
export function enforceLimits(records, {now, retentionDays}) {
  const kept = [];
  const removed = [];
  for (const record of records) {
    const samples = mergeSamples(record.samples, [], {now, retentionDays});
    if (samples.length) kept.push({...record, samples});
    else removed.push(record.id);
  }
  const cap = Math.min(HISTORY_LIMITS.totalSamples, Math.floor(HISTORY_LIMITS.bytes / SAMPLE_BYTES));
  let total = kept.reduce((sum, r) => sum + r.samples.length, 0);
  if (total > cap || kept.length > HISTORY_LIMITS.contacts) {
    // Trim from the globally oldest samples until under the caps.
    const all = kept.flatMap((r) => r.samples.map((s) => [s.observedAt, r]));
    all.sort((a, b) => a[0] - b[0]);
    const drop = new Map();
    for (const [t, r] of all) {
      if (total <= cap) break;
      drop.set(r.id, Math.max(drop.get(r.id) || 0, t));
      total--;
    }
    for (const r of kept) if (drop.has(r.id)) r.samples = r.samples.filter((s) => s.observedAt > drop.get(r.id));
    const nonEmpty = kept.filter((r) => r.samples.length);
    for (const r of kept) if (!r.samples.length) removed.push(r.id);
    nonEmpty.sort((a, b) => b.samples.at(-1).observedAt - a.samples.at(-1).observedAt);
    for (const r of nonEmpty.slice(HISTORY_LIMITS.contacts)) removed.push(r.id);
    return {kept: nonEmpty.slice(0, HISTORY_LIMITS.contacts), removed};
  }
  return {kept, removed};
}

export function memoryBackend() {
  const map = new Map();
  return {
    async get(id) { return map.has(id) ? structuredClone(map.get(id)) : null; },
    async put(record) { map.set(record.id, structuredClone(record)); },
    async delete(id) { map.delete(id); },
    async all() { return [...map.values()].map((r) => structuredClone(r)); },
    async clear() { map.clear(); },
  };
}

/** IndexedDB backend. Opens lazily, so importing this module touches nothing. */
export function indexedDbBackend(name = 'live-map-track-history') {
  let opening = null;
  const open = () => {
    opening ||= new Promise((resolve, reject) => {
      if (!globalThis.indexedDB) { reject(new Error('This browser cannot store history')); return; }
      const request = globalThis.indexedDB.open(name, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('contacts', {keyPath: 'id'});
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('History store unavailable'));
    });
    return opening;
  };
  const run = async (mode, work) => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('contacts', mode);
      const result = work(tx.objectStore('contacts'));
      tx.oncomplete = () => resolve(result.result);
      tx.onerror = () => reject(tx.error || new Error('History write failed'));
      tx.onabort = () => reject(tx.error || new Error('History write aborted'));
    });
  };
  return {
    get: (id) => run('readonly', (store) => store.get(id)).then((r) => r ?? null),
    put: (record) => run('readwrite', (store) => store.put(record)),
    delete: (id) => run('readwrite', (store) => store.delete(id)),
    all: () => run('readonly', (store) => store.getAll()),
    clear: () => run('readwrite', (store) => store.clear()),
    async close() { if (opening) (await opening).close(); opening = null; },
  };
}

export function createTrackStore({backend, now = () => Date.now()}) {
  async function record(objects, {retentionDays}) {
    const at = now();
    let written = 0;
    for (const object of objects || []) {
      if (!object?.id || !['aircraft', 'vessel', 'satellite'].includes(object.objectType)) continue;
      const incoming = samplesOf(object);
      if (!incoming.length) continue;
      const existing = await backend.get(String(object.id).slice(0, 100));
      const samples = mergeSamples(existing?.samples, incoming, {now: at, retentionDays});
      if (existing && samples.length === existing.samples.length && samples.at(-1)?.observedAt === existing.samples.at(-1)?.observedAt) continue;
      await backend.put({...contactRecord(object, samples), updatedAt: at});
      written++;
    }
    if (written) await prune({retentionDays});
    return written;
  }
  async function prune({retentionDays}) {
    const {kept, removed} = enforceLimits(await backend.all(), {now: now(), retentionDays});
    for (const id of removed) await backend.delete(id);
    for (const r of kept) await backend.put(r);
    return {kept: kept.length, removed: removed.length};
  }
  async function list() {
    return (await backend.all()).map((r) => ({id: r.id, objectType: r.objectType, displayName: r.displayName, providerId: r.providerId, sourceName: r.sourceName, samples: r.samples.length, first: r.samples[0]?.observedAt ?? null, last: r.samples.at(-1)?.observedAt ?? null}))
      .sort((a, b) => (b.last ?? 0) - (a.last ?? 0));
  }
  async function exportAll() {
    return JSON.stringify({schema: HISTORY_SCHEMA, exportedAt: new Date(now()).toISOString(), note: 'Observed reports saved in this browser. Positions between reports were not stored or inferred.', contacts: await backend.all()}, null, 1);
  }
  async function stats() {
    const all = await backend.all();
    const samples = all.reduce((sum, r) => sum + r.samples.length, 0);
    return {contacts: all.length, samples, approxBytes: samples * SAMPLE_BYTES};
  }
  return {record, prune, list, get: (id) => backend.get(id), remove: (id) => backend.delete(id), clear: () => backend.clear(), exportAll, stats};
}
