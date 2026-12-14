import { safeSourceUrl } from "../../sources/source-url.js";
import { timestampMs } from "../../events/event-values.js";

export const HOUR = 3600000;
export function coordinate(p) {
  return (
    Array.isArray(p) &&
    Number.isFinite(p[0]) &&
    Math.abs(p[0]) <= 180 &&
    Number.isFinite(p[1]) &&
    Math.abs(p[1]) <= 90
  );
}
export function polygons(g) {
  return g?.type === "Polygon" ? [g.coordinates] : g?.type === "MultiPolygon" ? g.coordinates : [];
}
function shape(row) {
  if (row.geographic === false || row.mapDisplayStatus === "not-mapped") return null;
  const g = row.geometry;
  if (g && ["Polygon", "MultiPolygon"].includes(g.type)) {
    const parts = polygons(g);
    let count = 0;
    return Array.isArray(parts) &&
      parts.length &&
      parts.every(
        (part) =>
          Array.isArray(part) &&
          part.length &&
          part.every(
            (ring) =>
              Array.isArray(ring) &&
              ring.length >= 4 &&
              (count += ring.length) <= 20000 &&
              ring.every(coordinate) &&
              ring[0][0] === ring.at(-1)[0] &&
              ring[0][1] === ring.at(-1)[1],
          ),
      )
      ? g
      : null;
  }
  if ((row.provider === "nws-alerts" && !g) || /fallback/i.test(row.metadata?.coordinateMethod)) return null;
  const p = g ? g.type === "Point" && g.coordinates : [row.longitude, row.latitude];
  return coordinate(p) ? { type: "Point", coordinates: p.slice(0, 2) } : null;
}

// A bounded projection, never a copy of an upstream document or private payload.
export function osintEvent(row, status = {}) {
  const meta = row.metadata || {};
  const geometry = shape(row);
  const point = geometry?.type === "Point" ? geometry.coordinates : (polygons(geometry)[0]?.[0]?.[0] ?? null);
  const severity = row.severityScore ?? row.severity;
  const expiry = timestampMs(meta.details?.Expires, row.expires);
  const provider = row.providerId || row.provider || "unknown";
  const source = row.sourceName || row.publisher || provider;
  return {
    id: String(row.id),
    scope: "public",
    dateOnly: row.dateOnly === true,
    keywords: [
      row.providerEventId,
      row.type,
      row.country,
      row.region,
      row.place,
      row.locationName,
      row.status,
      row.identifiers?.mmsi,
      row.identifiers?.icao24,
      meta.feedId,
      meta.airport,
      meta.magnitude,
      meta.ticker,
      meta.symbol,
      ...(Array.isArray(row.tags) ? row.tags : []),
    ]
      .filter((x) => typeof x === "string" || typeof x === "number")
      .slice(0, 24)
      .map((x) => String(x).slice(0, 120)),
    source,
    provider,
    category: row.objectType || row.category || "news",
    title: String(row.title || row.displayName || source).slice(0, 300),
    geometry,
    point,
    timestamp: timestampMs(
      row.observedAt,
      row.startedAt,
      row.occurredAt,
      row.publishedAt,
      row.sourcePublishedAt,
    ),
    severity: Number.isFinite(severity) && severity >= 0 && severity <= 100 ? severity : null,
    entities: [
      ...new Set(
        [
          ...(Array.isArray(row.entities) ? row.entities : []),
          meta.vendorProject,
          meta.product,
          row.identifiers?.callsign,
          provider === "statuspage" ? source.replace(/ Status$/i, "") : null,
        ]
          .filter((x) => typeof x === "string" && x.trim())
          .map((x) => x.trim().slice(0, 100)),
      ),
    ].slice(0, 32),
    sourceUrl: safeSourceUrl(row.sourceUrl || row.canonicalUrl || row.url),
    sourceStatus: status.status || row.sourceStatus || "unknown",
    stale: Boolean(status.stale || row.stale),
    expires: expiry,
    resolved: row.status === "resolved",
    heading: Number.isFinite(row.heading) ? row.heading : null,
    altitude: Number.isFinite(row.altitude) ? row.altitude : null,
    altitudeOrDepth: row.altitude ?? meta.depthKm ?? null,
    speed: Number.isFinite(row.speed) ? row.speed : null,
    expiresAt: expiry,
    confidence: Number.isFinite(row.confidence) ? row.confidence : null,
    rawSummary: {
      type: row.type || null,
      magnitude: meta.magnitude ?? null,
      depthKm: meta.depthKm ?? null,
      airport: meta.airport ?? null,
      motion: meta.motion ?? null,
      window: meta.window ?? null,
      intensity: meta.intensity ?? null,
      tag: row.identifiers?.icao24 ?? null,
    },
    rawPayload: {
      type: row.type || null,
      magnitude: meta.magnitude ?? null,
      intensity: meta.intensity ?? null,
    },
  };
}

function reportKey(r) {
  return JSON.stringify([r.provider || r.providerId, r.providerEventId || r.id]);
}
function project(row, envelope) {
  return osintEvent(row, envelope.sourceStatus?.[row.provider || row.providerId]);
}
export function projectSnapshot(envelope) {
  if (!Array.isArray(envelope?.canonicalEvents)) throw Error("Missing event snapshot");
  const raw = new Map(),
    observations = new Map();
  const remember = (r) => {
    if (r?.id) observations.set(reportKey(r), r);
  };
  for (const group of envelope.providerResults || []) {
    for (const r of group.events || []) if (r?.id) raw.set(reportKey(r), r);
    for (const r of group.observations || []) remember(r);
  }
  const reports = envelope.canonicalEvents
    .filter((r) => r?.id)
    .map((row) => {
      const card = project(raw.get(reportKey(row)) || row, envelope);
      const related = [];
      for (const ref of row.metadata?.mergedSources || []) {
        const key = reportKey(ref);
        const original = raw.get(key);
        if (original && key !== reportKey(row)) {
          // Nearby reports from one authority can describe different events.
          if (original.provider === row.provider || original.category !== row.category) continue;
          const {
            id,
            provider,
            title,
            source,
            timestamp,
            sourceUrl,
            sourceStatus,
            stale,
            category,
            keywords,
            entities,
          } = project(original, envelope);
          related.push({
            id,
            provider,
            title,
            source,
            timestamp,
            sourceUrl,
            sourceStatus,
            stale,
            category,
            keywords,
            entities,
          });
        }
        raw.delete(key);
      }
      raw.delete(reportKey(row));
      if (related.length) card.related = related;
      return card;
    });
  for (const row of envelope.observations || [])
    if (row?.id) {
      reports.push(project(row, envelope));
      observations.delete(reportKey(row));
    }
  const search = [];
  for (const row of [...raw.values(), ...observations.values()]) {
    const event = project(row, envelope);
    if (event.point || row.provider === "nws-alerts") reports.push(event);
    else search.push(event);
  }
  return { reports, search };
}
export function projectReports(envelope) {
  return projectSnapshot(envelope).reports;
}
export const feeds = {
  public: {
    url: "/api/impact-feeds?group=reports",
    parse: (body) => {
      if (!Array.isArray(body.data?.reports)) throw Error("Missing public reports");
      return body.data.reports.filter(
        (r) =>
          r &&
          typeof r.id === "string" &&
          typeof r.title === "string" &&
          typeof r.category === "string" &&
          Array.isArray(r.entities) &&
          (!r.point || coordinate(r.point)),
      );
    },
  },
  movement: {
    url: "/api/moving-objects",
    parse: (body) =>
      body.data.data
        .filter((row) => row?.id)
        .map((row) => osintEvent(row, body.sourceStatus?.[row.providerId])),
  },
  extra: {
    url: "/api/impact-feeds",
    parse: (body) =>
      body.data.events
        .filter((row) => row?.id)
        .map((row) => osintEvent(row, body.sourceStatus?.[row.provider])),
  },
};
export async function readFeed(adapter, query = "", options = {}) {
  const response = await fetch(adapter.url + query, {
    cache: "no-store",
    signal: AbortSignal.timeout(17000),
    ...options,
  });
  const body = await response.json();
  if (!response.ok) throw Error("Feed unavailable (" + response.status + ")");
  return {
    search:
      adapter === feeds.public || adapter.url.endsWith("?group=reports")
        ? feeds.public.parse({ data: { reports: body.data?.search || [] } })
        : [],
    events: adapter.parse(body),
    status: body.sourceStatus || {},
    generatedAt: body.generatedAt,
  };
}

// Keep versioned public snapshots in memory. Never backdate later edits or
// interpolate aircraft between observations. The first read has only event clocks.
export function replayBuffer(limit = 48) {
  const history = [];
  if (!Number.isInteger(limit) || limit < 1) throw Error("Invalid history capacity");
  return {
    add(at, events) {
      history.push({ at, events });
      while (history.length > limit || history[0]?.at < at - 24 * HOUR) history.shift();
    },
    at(time, retrospective = false) {
      const snapshot = history.findLast((item) => item.at <= time) || (retrospective ? history.at(-1) : null);
      return (snapshot?.events || []).filter(
        (e) =>
          e.timestamp != null &&
          e.timestamp <= time &&
          e.timestamp >= time - 24 * HOUR &&
          (!["aircraft", "vessel"].includes(e.category) || time - e.timestamp <= 600000) &&
          (!e.expires || e.expires > time) &&
          !e.resolved,
      );
    },
    get since() {
      return history[0]?.at;
    },
  };
}
