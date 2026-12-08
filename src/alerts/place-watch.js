// Place watches: "tell me when something is reported near here".
//
// Watches live in this browser only (workspace storage). Matching runs in the
// page after each event load, so alerts arrive only while Live Map is open.
// Only mapped records with real coordinates can match; non-geographic records
// and discovery leads are never placed to make a match.
import { workspaceStorage } from "../ui/workspace-storage.js";

export const PLACE_WATCH_STORAGE_KEY = "liveMapPlaceWatches";
export const PLACE_WATCH_LIMIT = 10;
export const PLACE_WATCH_RADII_KM = [25, 100, 250, 500];
// Seen keys of reports no longer in range are kept for this many entries.
// Keys of reports in range now are always kept, however many there are.
const SEEN_LIMIT = 500;
const EARTH_RADIUS_KM = 6371.0088;

export function haversineKm(a, b) {
  const toRad = (value) => (value * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

function finite(value) {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function eventCoordinates(event = {}) {
  if (event.geographic === false || event.mapDisplayStatus === "not-mapped") return null;
  const lat = finite(event.lat ?? event.latitude ?? event.coordinates?.lat);
  const lon = finite(event.lon ?? event.lng ?? event.longitude ?? event.coordinates?.lon);
  if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon };
}

export function validatePlaceWatch(watch = {}) {
  const errors = [];
  if (!watch.name || String(watch.name).trim().length < 2) errors.push("Give the place a name of at least 2 characters.");
  const lat = finite(watch.lat);
  const lon = finite(watch.lon);
  if (lat === null || Math.abs(lat) > 90) errors.push("Latitude must be between -90 and 90.");
  if (lon === null || Math.abs(lon) > 180) errors.push("Longitude must be between -180 and 180.");
  const radius = finite(watch.radiusKm);
  if (radius === null || radius < 1 || radius > 2000) errors.push("Radius must be between 1 and 2000 km.");
  return { valid: errors.length === 0, errors };
}

function placeWatchId(now, lat, lon) {
  return `place-${Number(now).toString(36)}-${Math.round(Math.abs(Number(lat) * 1000 + Number(lon) * 7)).toString(36)}`;
}

export function createPlaceWatch({ name, lat, lon, radiusKm = 100, now = Date.now() } = {}) {
  return {
    id: placeWatchId(now, lat, lon),
    name: String(name || "").trim().slice(0, 80),
    lat: Math.round(Number(lat) * 10000) / 10000,
    lon: Math.round(Number(lon) * 10000) / 10000,
    radiusKm: Number(radiusKm),
    enabled: true,
    createdAt: now,
    // The first check marks everything already in range as seen, so creating
    // a watch never floods the person with old reports.
    primed: false,
    seenEventIds: [],
    lastAlertAt: null,
  };
}

// A stable key for "this report was already seen". Reports without an id are
// told apart by provider, source link and time, then by title and place.
// Never undefined, so id-less reports do not share one seen entry.
export function placeWatchEventKey(event = {}) {
  if (event.id !== undefined && event.id !== null && event.id !== "") return String(event.id);
  const origin = [event.provider ?? event.sourceName ?? "", event.sourceUrl ?? event.url ?? "", event.occurredAt ?? ""];
  if (origin.some((part) => part !== "")) return `no-id:${origin.join("|")}`;
  const point = eventCoordinates(event);
  return `no-id:${String(event.title ?? "")}|${point ? `${point.lat},${point.lon}` : ""}`;
}

// Stored watches come from browser storage, so any field may be malformed.
// Returns a watch whose fields are safe to use, or null when the place itself
// is unusable. A watch whose seen list cannot be trusted is unprimed, so its
// next check marks what is in range as seen instead of alerting on all of it.
// A watch with valid fields is returned unchanged.
export function normalizePlaceWatch(watch) {
  if (!watch || typeof watch !== "object" || Array.isArray(watch)) return null;
  if (!validatePlaceWatch(watch).valid) return null;
  const next = { ...watch };
  if (typeof next.id !== "string" || !next.id) next.id = placeWatchId(finite(next.createdAt) ?? 0, next.lat, next.lon);
  if (typeof next.enabled !== "boolean") next.enabled = true;
  if (typeof next.primed !== "boolean") next.primed = false;
  const seen = next.seenEventIds;
  const seenValid = Array.isArray(seen) && seen.every((key) => typeof key === "string" && key !== "");
  if (!seenValid) {
    next.seenEventIds = [];
    next.primed = false;
  }
  if (next.lastAlertAt !== null && !Number.isFinite(next.lastAlertAt)) next.lastAlertAt = null;
  return next;
}

export function eventsInPlaceWatch(watch, events = []) {
  if (!watch) return [];
  const center = { lat: Number(watch.lat), lon: Number(watch.lon) };
  return events
    .map((event) => {
      const point = eventCoordinates(event);
      if (!point) return null;
      const distanceKm = haversineKm(center, point);
      return distanceKm <= Number(watch.radiusKm) ? { event, distanceKm } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.distanceKm - b.distanceKm);
}

// Returns the updated watch and the matches that are new since the last check.
export function checkPlaceWatch(watch, events = [], now = Date.now()) {
  const safe = normalizePlaceWatch(watch);
  if (!safe?.enabled) return { watch: safe ?? watch, newMatches: [] };
  const loaded = Array.isArray(events) ? events : [];
  // Priming needs real data. Priming against nothing would leave every report
  // that already exists to alert on the first load.
  if (!safe.primed && loaded.length === 0) return { watch: safe, newMatches: [] };
  const matches = eventsInPlaceWatch(safe, loaded);
  const seen = new Set(safe.seenEventIds);
  const currentKeys = [...new Set(matches.map((match) => placeWatchEventKey(match.event)))];
  const newMatches = safe.primed ? matches.filter((match) => !seen.has(placeWatchEventKey(match.event))) : [];
  // Keep every key in range now, plus a recent window of earlier ones, so a
  // watch with more matches than the window never forgets what it alerted on.
  const current = new Set(currentKeys);
  const earlier = safe.seenEventIds.filter((key) => !current.has(key)).slice(-SEEN_LIMIT);
  return {
    watch: { ...safe, primed: true, seenEventIds: [...earlier, ...currentKeys], lastAlertAt: newMatches.length ? now : safe.lastAlertAt },
    newMatches,
  };
}

export function loadPlaceWatches(storage = workspaceStorage) {
  try {
    const parsed = JSON.parse(storage.getItem(PLACE_WATCH_STORAGE_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.map(normalizePlaceWatch).filter(Boolean).slice(0, PLACE_WATCH_LIMIT) : [];
  } catch {
    return [];
  }
}

export function savePlaceWatches(watches = [], storage = workspaceStorage) {
  storage.setItem(PLACE_WATCH_STORAGE_KEY, JSON.stringify(watches.slice(0, PLACE_WATCH_LIMIT)));
}

export function alertText(watch, match) {
  const event = match.event;
  const distance = match.distanceKm < 1 ? "under 1 km" : `${Math.round(match.distanceKm)} km`;
  const source = event.sourceName || event.provider || "Unknown source";
  return {
    title: `Near ${watch.name}: ${String(event.title || "New report").slice(0, 120)}`,
    body: `${distance} from your watched point. Reported by ${source}. Check the original source before acting.`,
  };
}
