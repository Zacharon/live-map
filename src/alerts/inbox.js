// The alert inbox: one list for rule matches and for alerts other tools push in.
// Items are deduplicated by id, capped, and saved in this browser only.
import { safeSourceUrl } from '../sources/source-url.js';
import { cleanText } from './rules.js';

export const INBOX_KEY = 'liveMapAlertInbox';
export const INBOX_LIMIT = 200;
const DISMISSED_LIMIT = 1000;
const SEVERITIES = ['critical', 'high', 'medium', 'low', 'unknown'];

const coordinate = (value, max) => {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const number = Number(value);
  return Number.isFinite(number) && Math.abs(number) <= max ? number : null;
};

const MAX_DATE_MS = 8.64e15;

const timeOf = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const ms = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(ms) && Math.abs(ms) <= MAX_DATE_MS ? ms : null;
};

/**
 * Turns anything into one safe inbox item, or null when it has no usable id or title.
 * Other tools call this through pushAlert, so every field is treated as untrusted text.
 */
export function normalizeAlert(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object') return null;
  const id = cleanText(raw.id, 200);
  const title = cleanText(raw.title, 160);
  if (!id || !title) return null;
  let lat = coordinate(raw.lat, 90);
  let lon = coordinate(raw.lon, 180);
  if (lat === null || lon === null) { lat = null; lon = null; }
  return {
    id,
    title,
    body: cleanText(raw.body, 400),
    at: timeOf(raw.at),
    receivedAt: now,
    sourceUrl: safeSourceUrl(raw.sourceUrl),
    lat,
    lon,
    kind: cleanText(raw.kind, 40) || 'other',
    severity: SEVERITIES.includes(raw.severity) ? raw.severity : 'unknown',
    ruleId: typeof raw.ruleId === 'string' ? cleanText(raw.ruleId, 60) : null,
    read: raw.read === true,
  };
}

export function createInbox({ storage, now = () => Date.now() } = {}) {
  let items = [];
  let dismissed = [];
  const listeners = new Set();

  try {
    const saved = JSON.parse(storage?.getItem?.(INBOX_KEY) || 'null');
    if (saved && Array.isArray(saved.items)) {
      const ids = new Set();
      for (const raw of saved.items.slice(0, INBOX_LIMIT)) {
        const item = normalizeAlert(raw, now());
        if (item && !ids.has(item.id)) { ids.add(item.id); items.push({ ...item, receivedAt: Number.isFinite(raw.receivedAt) ? raw.receivedAt : item.receivedAt }); }
      }
      dismissed = Array.isArray(saved.dismissed) ? saved.dismissed.filter((id) => typeof id === 'string').slice(-DISMISSED_LIMIT) : [];
    }
  } catch {
    items = [];
    dismissed = [];
  }
  const known = new Set([...items.map((item) => item.id), ...dismissed]);

  function commit() {
    try { storage?.setItem?.(INBOX_KEY, JSON.stringify({ items, dismissed })); } catch { /* A full or blocked store leaves the inbox in memory only. */ }
    for (const listener of listeners) listener();
  }

  function forget(removedIds) {
    dismissed = [...dismissed, ...removedIds].slice(-DISMISSED_LIMIT);
  }

  return {
    /** Adds one alert. Returns the stored item, or null for a duplicate or an unusable alert. */
    add(raw) {
      const item = normalizeAlert(raw, now());
      if (!item || known.has(item.id)) return null;
      known.add(item.id);
      items = [item, ...items].sort((a, b) => (b.at ?? b.receivedAt) - (a.at ?? a.receivedAt));
      if (items.length > INBOX_LIMIT) {
        forget(items.slice(INBOX_LIMIT).map((old) => old.id));
        items = items.slice(0, INBOX_LIMIT);
      }
      commit();
      return item;
    },
    list: () => items,
    unread: () => items.reduce((count, item) => count + (item.read ? 0 : 1), 0),
    markRead(id, read = true) {
      const item = items.find((entry) => entry.id === id);
      if (!item || item.read === read) return false;
      item.read = read;
      commit();
      return true;
    },
    markAllRead() {
      let changed = false;
      for (const item of items) if (!item.read) { item.read = true; changed = true; }
      if (changed) commit();
      return changed;
    },
    remove(id) {
      const before = items.length;
      items = items.filter((item) => item.id !== id);
      if (items.length === before) return false;
      forget([id]);
      commit();
      return true;
    },
    clear() {
      forget(items.map((item) => item.id));
      items = [];
      commit();
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
}
