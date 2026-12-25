// Smaller answers from the same feed, chosen with `/api/events?fields=`.
// `brief` is cut to what the "near a place" screen reads.
// The full feed is about 500 KB compressed for a week; reports with a position are about 20 KB.
// Reports without a position are counted per provider, so a reader can say what it left out.
import { safeSourceUrl } from "../sources/source-url.js";

const finite = (value) => (typeof value === "number" && Number.isFinite(value) ? value : null);

export function briefEvent(event) {
  return {
    id: event.id,
    provider: event.provider ?? null,
    title: event.title ?? null,
    category: event.category ?? null,
    type: event.type ?? null,
    latitude: event.latitude,
    longitude: event.longitude,
    locationName: event.locationName ?? null,
    startedAt: event.startedAt ?? null,
    updatedAt: event.updatedAt ?? null,
    severity: event.severity ?? null,
    status: event.status ?? null,
    review: event.metadata?.rawStatus ?? null,
    magnitude: finite(event.metadata?.magnitude),
    depthKm: finite(event.metadata?.depthKm),
    feltReports: finite(event.metadata?.feltReports),
    sourceName: event.sourceName ?? null,
    sourceUrl: safeSourceUrl(event.sourceUrl),
  };
}

export function briefPayload(payload) {
  if (payload.fields === "brief") return payload;
  const events = [];
  /** @type {Record<string, number>} */
  const unplaced = {};
  for (const event of payload.events || []) {
    if (finite(event.latitude) !== null && finite(event.longitude) !== null) events.push(briefEvent(event));
    else unplaced[event.provider || "unknown"] = (unplaced[event.provider || "unknown"] || 0) + 1;
  }
  const sourceStatus = Object.fromEntries(Object.entries(payload.sourceStatus || {}).map(([id, status]) => [id, {
    ok: status?.ok ?? null,
    status: status?.status ?? null,
    count: status?.count ?? null,
    message: status?.message ?? null,
    lastSuccessfulAt: status?.lastSuccessfulAt ?? null,
    stale: status?.stale ?? false,
    name: payload.sourceRegistry?.[id]?.name ?? id,
    url: safeSourceUrl(payload.sourceRegistry?.[id]?.url),
  }]));
  return {
    fields: "brief",
    generatedAt: payload.generatedAt ?? null,
    hours: payload.hours ?? null,
    systemStatus: payload.systemStatus ?? null,
    sourceStatus,
    unplaced,
    events,
  };
}

/**
 * `fields=workspace`: everything the map workspace reads. `canonicalEvents` and each
 * provider's own `events` repeat the reports already in `events`, so they are left out;
 * the counts beside them stay.
 */
export function workspacePayload(payload) {
  const { canonicalEvents: _repeated, ...rest } = payload;
  return {
    ...rest,
    fields: "workspace",
    providerResults: (payload.providerResults || []).map(({ events, ...result }) => ({ ...result, acceptedCount: events?.length || 0 })),
  };
}

/** The answer in the shape the request asked for. Any other `fields` value gets the full answer. */
export function shapedPayload(searchParams, payload) {
  switch (searchParams.get("fields")) {
    case "brief": return briefPayload(payload);
    case "workspace": return workspacePayload(payload);
    default: return payload;
  }
}

/** For a caller that holds a finished response. Errors and answers already cut pass through unchanged. */
export async function withBriefOption(request, response) {
  if (response.status !== 200 || request.method !== "GET") return response;
  if (new URL(request.url).searchParams.get("fields") !== "brief") return response;
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  return new Response(JSON.stringify(briefPayload(await response.json())), { status: 200, headers });
}
