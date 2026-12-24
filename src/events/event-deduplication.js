import { nullableScore, timestampMs, validCoordinates } from "./value-semantics.js";

function normalizeTitle(title) {
  return String(title || "")
    .toLowerCase()
    .replace(/magnitude\s+\d+(\.\d+)?/g, "magnitude")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function distanceKm(a, b) {
  const radius = 6371;
  const toRad = (value) => (value * Math.PI) / 180;
  const lat1 = toRad(a.latitude ?? a.lat);
  const lat2 = toRad(b.latitude ?? b.lat);
  const dLat = toRad((b.latitude ?? b.lat) - (a.latitude ?? a.lat));
  const dLon = toRad((b.longitude ?? b.lon) - (a.longitude ?? a.lon));
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * radius * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function titleSimilarity(a, b) {
  const left = new Set(normalizeTitle(a).split(" ").filter(Boolean));
  const right = new Set(normalizeTitle(b).split(" ").filter(Boolean));
  if (!left.size || !right.size) return 0;
  const intersection = [...left].filter((word) => right.has(word)).length;
  return intersection / Math.max(left.size, right.size);
}

const CYCLONE = /\b(tropical (cyclone|storm|depression)|hurricane|typhoon)\b/i;

// Agencies name one storm or quake differently ("08P" and "ZITA-26"), so time and place decide.
function sameHazardFromTwoSources(a, b, hoursApart, kmApart) {
  if (a.provider === b.provider || a.category !== b.category) return false;
  if (a.category === "earthquake") return hoursApart <= 2 / 60 && kmApart <= 100;
  return a.category === "storm" && CYCLONE.test(a.title) && CYCLONE.test(b.title) && hoursApart <= 24 && kmApart <= 150;
}

export function arePotentialDuplicates(a, b) {
  if (a.provider === b.provider && a.providerEventId && a.providerEventId === b.providerEventId) return true;
  // A seismic network gives each earthquake its own id, so two ids are two
  // quakes however close together they are. Aftershocks must not disappear.
  if (a.category === "earthquake" && a.provider === b.provider && a.providerEventId && b.providerEventId) return false;
  if (!validCoordinates(a.latitude ?? a.lat, a.longitude ?? a.lon) || !validCoordinates(b.latitude ?? b.lat, b.longitude ?? b.lon)) return false;
  if (timestampMs(a.startedAt) === null || timestampMs(b.startedAt) === null) return false;
  if (a.category !== b.category) return false;
  // One provider naming two different products (an NWS Gale Warning and a
  // Storm Warning from one office) describes two records, not one.
  if (a.provider === b.provider && a.subtype && b.subtype && a.subtype !== b.subtype) return false;
  const leftTime = timestampMs(a.startedAt);
  const rightTime = timestampMs(b.startedAt);
  if (leftTime === null || rightTime === null) return false;
  const timeDelta = Math.abs(leftTime - rightTime);
  if (sameHazardFromTwoSources(a, b, timeDelta / 3600000, distanceKm(a, b))) return true;
  if (timeDelta > 6 * 3600000) return false;
  if (distanceKm(a, b) > 35) return false;
  return titleSimilarity(a.title, b.title) >= 0.55;
}

function highestScore(...values) {
  const scores = values.map(nullableScore).filter((value) => value !== null);
  return scores.length ? Math.max(...scores) : null;
}

export function mergeDuplicateEvents(events) {
  const merged = [];
  for (const event of events) {
    const existing = merged.find((candidate) => arePotentialDuplicates(candidate, event));
    if (!existing) {
      merged.push({
        ...event,
        metadata: {
          ...event.metadata,
          mergedSources: [{ provider: event.provider, providerEventId: event.providerEventId, sourceUrl: event.sourceUrl }],
        },
      });
      continue;
    }
    const earliest = [timestampMs(existing.startedAt), timestampMs(event.startedAt)].filter((value) => value !== null);
    const latest = [timestampMs(existing.updatedAt), timestampMs(event.updatedAt)].filter((value) => value !== null);
    existing.startedAt = earliest.length ? new Date(Math.min(...earliest)).toISOString() : null;
    existing.updatedAt = latest.length ? new Date(Math.max(...latest)).toISOString() : null;
    existing.severity = highestScore(existing.severity, event.severity);
    existing.confidence = highestScore(existing.confidence, event.confidence);
    existing.metadata.mergedSources = [
      ...(existing.metadata.mergedSources || []),
      { provider: event.provider, providerEventId: event.providerEventId, sourceUrl: event.sourceUrl },
    ];
  }
  return merged;
}
