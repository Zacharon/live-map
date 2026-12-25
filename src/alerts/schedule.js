// Quiet hours, snooze lengths and notification batching. Pure and testable: time and timers are passed in.

export const SNOOZE_CHOICES = Object.freeze([
  { id: '1h', label: '1 hour', ms: 3600000 },
  { id: '4h', label: '4 hours', ms: 4 * 3600000 },
  { id: '24h', label: '24 hours', ms: 24 * 3600000 },
]);

export const DEFAULT_QUIET = Object.freeze({ enabled: false, start: '22:00', end: '07:00', timeZone: '' });

/** "HH:MM" to minutes after midnight, or null. */
export function parseClock(text) {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(text ?? '').trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export function validTimeZone(name) {
  if (!name) return false;
  try { new Intl.DateTimeFormat('en-GB', { timeZone: name }); return true; } catch { return false; }
}

/** Minutes after local midnight at `ms` in the zone (empty or unknown means this device's zone). */
export function localMinutes(ms, timeZone = '') {
  const options = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  if (validTimeZone(timeZone)) options.timeZone = timeZone;
  const parts = new Intl.DateTimeFormat('en-GB', options).formatToParts(new Date(ms));
  const get = (type) => Number(parts.find((part) => part.type === type)?.value);
  return (get('hour') % 24) * 60 + get('minute');
}

/**
 * Is `ms` inside quiet hours? The window may cross midnight (22:00 to 07:00). Equal start and end
 * mean no window. Quiet hours hold back the system notification and the sound only; alerts still
 * reach the inbox.
 */
export function isQuietHours(ms, quiet = DEFAULT_QUIET) {
  if (!quiet?.enabled) return false;
  const start = parseClock(quiet.start);
  const end = parseClock(quiet.end);
  if (start === null || end === null || start === end) return false;
  const minutes = localMinutes(ms, quiet.timeZone);
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}

export function normalizeQuiet(raw) {
  const quiet = { ...DEFAULT_QUIET };
  if (raw && typeof raw === 'object') {
    quiet.enabled = raw.enabled === true;
    if (parseClock(raw.start) !== null) quiet.start = String(raw.start).trim().padStart(5, '0');
    if (parseClock(raw.end) !== null) quiet.end = String(raw.end).trim().padStart(5, '0');
    if (validTimeZone(raw.timeZone)) quiet.timeZone = raw.timeZone;
  }
  return quiet;
}

/**
 * Collects alerts for `delayMs`, then calls flush(items) once. A burst gives one flush, so one
 * notification. Timers are injectable for tests.
 */
export function createBatcher({ delayMs = 4000, flush, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let pending = [];
  let handle = null;
  function run() {
    handle = null;
    const batch = pending;
    pending = [];
    if (batch.length) flush(batch);
  }
  return {
    add(item) {
      pending.push(item);
      if (handle === null) handle = setTimer(run, delayMs);
    },
    flushNow() { if (handle !== null) { clearTimer(handle); } run(); },
    cancel() { if (handle !== null) clearTimer(handle); handle = null; pending = []; },
    size: () => pending.length,
  };
}

/** Title, body and tag for one notification covering a batch. */
export function notificationFor(items) {
  if (items.length === 1) return { title: items[0].title, body: items[0].body || 'New alert in Live Map', tag: `alert:${items[0].id}` };
  const top = items.slice(0, 3).map((item) => item.title).join('; ');
  return { title: `${items.length} new alerts in Live Map`, body: items.length > 3 ? `${top}; and ${items.length - 3} more` : top, tag: 'alerts-batch' };
}

export const SETTINGS_KEY = 'liveMapAlertSettings';

// Whether an alert could reach someone who is not looking at this tab: as a system
// notification or as a sound. If not, a hidden tab has no reason to keep loading reports.
export function alertsReachHiddenTab(storage, scope = globalThis) {
  if (scope.Notification?.permission === 'granted') return true;
  try { return JSON.parse(storage.getItem(SETTINGS_KEY) || 'null')?.sound === true; } catch { return false; }
}
