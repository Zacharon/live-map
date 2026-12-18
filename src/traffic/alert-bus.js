// A small event API for traffic alerts, so the alerts lane can read them without reaching into the panel.
// onAlert(listener) returns an unsubscribe function. Listeners get a frozen copy and a throwing listener
// never stops the others.
const listeners = new Set();

export function onAlert(listener) {
  if (typeof listener !== 'function') throw new TypeError('onAlert needs a function');
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function emitAlert(alert) {
  const copy = Object.freeze({...alert});
  for (const listener of listeners) {
    try { listener(copy); } catch { /* One broken listener must not stop the rest. */ }
  }
  return copy;
}

export function alertListenerCount() {
  return listeners.size;
}

const TITLES = Object.freeze({
  appeared: 'Followed contact appeared', reappeared: 'Followed contact reported again', 'area-enter': 'Followed contact entered the map area',
  'area-exit': 'Followed contact left the map area', 'fence-enter': 'Followed contact entered a geofence', 'fence-exit': 'Followed contact left a geofence',
  'fence-quiet': 'Followed contact no longer reported in a geofence', squawk: 'Emergency squawk reported', quiet: 'No report from a followed contact',
});

/**
 * The shape the alerts inbox takes (pushAlert in src/alerts/index.js): {id, title, body, at, lat, lon, kind,
 * severity}. Traffic does not grade alerts, so severity is "unknown". Pass {silent: true} to pushAlert: the
 * traffic panel already announces each alert.
 */
export function toInboxAlert(alert) {
  const label = String(alert?.label || alert?.contactId || 'Contact').slice(0, 60);
  return {
    id: String(alert?.id || ''),
    title: `${TITLES[alert?.type] || 'Traffic alert'}: ${label}`,
    body: String(alert?.message || ''),
    at: Number.isFinite(alert?.at) ? new Date(alert.at).toISOString() : null,
    lat: Number.isFinite(alert?.latitude) ? alert.latitude : null,
    lon: Number.isFinite(alert?.longitude) ? alert.longitude : null,
    kind: 'traffic',
    severity: 'unknown',
  };
}
