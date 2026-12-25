import { EVENT_PROVIDERS } from "../data/providers/registry.js";
import { EVENTS_ORCHESTRATION_DEADLINE_MS, cacheReserveMs, orchestrateProviders, settleBy } from "../data/providers/orchestrator.js";
import { createLinkedSignal } from "../data/providers/fetch-timeout.js";
import { DOMAIN_SOURCE_STATUS, PROVIDER_SOURCE_REGISTRY } from "../data/providers/source-registry.js";
import { countryByCode, countryForEvent } from "../data/countries.js";
import { RECORD_KINDS } from "../events/normalized-event.js";
import { SOURCE_DOMAINS, VERIFICATION_STATES } from "../sources/master-source-registry.js";
import { allowedValue, parseHoursParam, sanitizeCountryCode } from "./request-validation.js";
import { shapedPayload } from "./events-brief.js";
import { readStoredUsgs, unavailableStoredUsgs } from "../ingestion/usgs-read-model.js";

const headers = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "public, max-age=60, s-maxage=60, stale-while-revalidate=300",
  "access-control-allow-origin": "*",
};

const EVENT_DOMAINS = SOURCE_DOMAINS;

const providerSourceRegistry = Object.fromEntries(
  PROVIDER_SOURCE_REGISTRY.map((provider) => [
    provider.id,
    {
      name: provider.name,
      url: provider.homepageUrl || provider.sourceUrl,
      type: provider.integrationType || provider.status,
      attribution: provider.attribution,
      refreshIntervalMs: provider.refreshIntervalMs,
      freshnessMs: provider.freshnessMs,
      categories: provider.categories,
      domains: provider.domains,
      status: provider.status,
      implemented: provider.implemented,
      credentialRequired: provider.credentialRequired,
      documentationUrl: provider.documentationUrl,
      limitations: provider.limitations,
    },
  ])
);

const sourceRegistry = Object.fromEntries(
  EVENT_PROVIDERS.map((provider) => [
    provider.id,
    {
      name: provider.name,
      url: provider.homepageUrl || provider.sourceUrl,
      type: provider.integrationType,
      attribution: provider.attribution,
      refreshIntervalMs: provider.refreshIntervalMs,
      freshnessMs: provider.freshnessMs,
      categories: provider.categories,
      domains: provider.domains,
      status: provider.status,
      implemented: provider.implemented,
      credentialRequired: provider.credentialRequired,
      documentationUrl: provider.documentationUrl,
      limitations: provider.limitations,
    },
  ])
);

function parseApiParams(request) {
  const url = new URL(request.url);
  const warnings = [];
  const country = sanitizeCountryCode(url.searchParams.get("country"));
  const normalizedCountry = country ? countryByCode(country)?.iso3 || null : null;
  if (country && !normalizedCountry) warnings.push("Invalid country filter ignored.");

  const recordKind = allowedValue(url.searchParams.get("recordKind"), RECORD_KINDS, null);
  if (url.searchParams.get("recordKind") && !recordKind) warnings.push("Invalid recordKind filter ignored.");

  const verification = allowedValue(url.searchParams.get("verification"), VERIFICATION_STATES, null);
  if (url.searchParams.get("verification") && !verification) warnings.push("Invalid verification filter ignored.");

  const domain = allowedValue(url.searchParams.get("domain"), EVENT_DOMAINS, null);
  if (url.searchParams.get("domain") && !domain) warnings.push("Invalid domain filter ignored.");

  return {
    hours: parseHoursParam(url.searchParams, warnings),
    filters: {
      recordKind,
      verification,
      domain,
      country: normalizedCountry,
    },
    warnings,
  };
}

function eventVerification(event) {
  return event.verification?.state || event.metadata?.verificationStatus || event.verificationStatus || "single-source";
}

function applyApiFilters(events, filters) {
  return events.filter((event) => {
    if (filters.recordKind && event.recordKind !== filters.recordKind) return false;
    if (filters.domain && event.domain !== filters.domain) return false;
    if (filters.verification && eventVerification(event) !== filters.verification) return false;
    if (filters.country) {
      const requested = countryByCode(filters.country);
      const eventCountry = countryForEvent(event);
      if (!requested || eventCountry?.iso3 !== requested.iso3) return false;
    }
    return true;
  });
}

function responseMode(result, runtimeMode) {
  if (!runtimeMode) return result.mode;
  return result.systemStatus === "operational" ? runtimeMode : `partial-${runtimeMode}`;
}

// A 204 must have a null body: `new Response("", { status: 204 })` throws in Node/undici.
export function createEventsOptionsResponse() {
  return new Response(null, {
    status: 204,
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, OPTIONS",
      "access-control-allow-headers": "content-type",
      "access-control-max-age": "86400",
      "cache-control": "no-store",
    },
  });
}

/**
 * The stored read shares the request deadline: it must finish before the
 * upstream cutoff, or it reports the stored USGS source as unavailable.
 */
async function storedUsgsResult(options, hours, now, cutoffAt) {
  const enabled = Boolean(options.usgsDb) || options.env?.LIVE_MAP_STORED_USGS === "true";
  if (!enabled) return null;
  const cutoff = createLinkedSignal(undefined, cutoffAt - Date.now());
  try {
    return await settleBy(readStoredUsgsOnce(options, hours, now, cutoffAt), cutoff.signal, () => unavailableStoredUsgs(now));
  } finally {
    cutoff.clear();
  }
}

async function readStoredUsgsOnce(options, hours, now, cutoffAt) {
  if (options.usgsDb) {
    try { return await readStoredUsgs(options.usgsDb, { hours, now }); }
    catch { return unavailableStoredUsgs(now); }
  }
  const connectionString = options.env?.HYPERDRIVE?.connectionString || options.env?.DATABASE_URL;
  if (!connectionString) return unavailableStoredUsgs(now);
  let client;
  try {
    const pg = await import("pg");
    const Client = pg.Client || pg.default.Client;
    const timeoutMs = Math.max(1, Math.min(2000, cutoffAt - Date.now()));
    client = new Client({
      connectionString,
      connectionTimeoutMillis: timeoutMs,
      query_timeout: timeoutMs,
      statement_timeout: timeoutMs,
    });
    await client.connect();
    return await readStoredUsgs(client, { hours, now });
  } catch {
    return unavailableStoredUsgs(now);
  } finally {
    await client?.end().catch(() => {});
  }
}

export async function createEventsResponse(request, options = {}) {
  if (request.method === "OPTIONS") return createEventsOptionsResponse();
  if (request.method !== "GET") {
    return new Response(
      JSON.stringify({ error: "method-not-allowed", message: "Use GET for event feeds." }),
      { status: 405, headers: { ...headers, "cache-control": "no-store" } },
    );
  }

  try {
    // Request configuration stays in the provider context. Mutating process.env
    // around awaited work leaks flags/credentials between concurrent requests.
    // One deadline for the whole request, on the real clock: the stored read,
    // store setup, provider fetches and cache I/O all spend from it.
    const deadlineMs = Number.isFinite(options.deadlineMs) ? Math.max(1, options.deadlineMs) : EVENTS_ORCHESTRATION_DEADLINE_MS;
    const deadlineAt = Date.now() + deadlineMs;
    const result = await (async () => {
      const { hours, filters, warnings } = parseApiParams(request);
      const generatedAt = options.now ?? Date.now();
      const storedUsgs = await storedUsgsResult(options, hours, generatedAt, deadlineAt - cacheReserveMs(deadlineMs));
      const providerResultsOverride = [
        ...(storedUsgs ? [storedUsgs] : []),
        ...(options.providerResultsOverride || []),
      ];
      const providerResult = await orchestrateProviders({ hours, now: generatedAt, env: options.env,
        providerResultsOverride, deadlineMs, deadlineAt });
      const canonicalEvents = applyApiFilters(providerResult.canonicalEvents, filters);
      const legacyEvents = applyApiFilters(providerResult.events, filters);

      return {
        events: legacyEvents,
        canonicalEvents,
        generatedAt,
        filters,
        hours,
        sources: EVENT_PROVIDERS.filter((provider) => providerResult.sourceStatus[provider.id]?.ok).map((provider) => provider.name),
        sourceStatus: providerResult.sourceStatus,
        sourceRegistry,
        providerSourceRegistry,
        domainSourceStatus: Object.fromEntries(DOMAIN_SOURCE_STATUS.map(([domainId, status, message]) => [domainId, { status, message }])),
        providerResults: providerResult.providerResults,
        observationSummary: {
          total: providerResult.observations.length,
          retained: "metadata-only",
          coverageGaps: providerResult.storylines.flatMap((storyline) => storyline.coverageGaps).filter((item, index, values) => values.indexOf(item) === index),
        },
        storylines: providerResult.storylines,
        observations: providerResult.observations,
        systemStatus: providerResult.systemStatus,
        changeCursor: storedUsgs?.changeCursor || null,
        mode: responseMode(providerResult, options.runtimeMode),
        errors: providerResult.errors,
        warnings: [...warnings, ...(providerResult.errors || [])],
      };
    })();

    const responseHeaders = options.usgsDb || options.env?.LIVE_MAP_STORED_USGS === "true"
      ? { ...headers, "cache-control": "public, max-age=15, s-maxage=30" }
      : headers;
    return new Response(JSON.stringify(shapedPayload(new URL(request.url).searchParams, result)), { status: 200, headers: responseHeaders });
  } catch {
    return new Response(
      JSON.stringify({
        error: "Unable to load event feeds",
        detail: "The event feed orchestration failed before provider diagnostics could be produced.",
        generatedAt: Date.now(),
        sourceRegistry,
        providerSourceRegistry,
        sourceStatus: {},
        providerResults: [],
        storylines: [],
        observations: [],
        mode: "error",
      }),
      { status: 500, headers: { ...headers, "cache-control": "no-store" } }
    );
  }
}
