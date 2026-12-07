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

export function createPlaceWatch({ name, lat, lon, radiusKm = 100, now = Date.now() } = {}) {
  return {
    id: `place-${now.toString(36)}-${Math.round(Math.abs(Number(lat) * 1000 + Number(lon) * 7)).toString(36)}`,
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
  if (!watch?.enabled) return { watch, newMatches: [] };
  const matches = eventsInPlaceWatch(watch, events);
  const seen = new Set(watch.seenEventIds || []);
  const newMatches = watch.primed ? matches.filter((match) => !seen.has(match.event.id)) : [];
  for (const match of matches) seen.add(match.event.id);
  const seenEventIds = [...seen].slice(-SEEN_LIMIT);
  return {
    watch: { ...watch, primed: true, seenEventIds, lastAlertAt: newMatches.length ? now : watch.lastAlertAt },
    newMatches,
  };
}

export function loadPlaceWatches(storage = workspaceStorage) {
  try {
    const parsed = JSON.parse(storage.getItem(PLACE_WATCH_STORAGE_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.filter((watch) => validatePlaceWatch(watch).valid).slice(0, PLACE_WATCH_LIMIT) : [];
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
