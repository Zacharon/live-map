import { mergeDuplicateEvents } from "../../events/event-deduplication.js";
import { withReadTimeQuality } from "../../events/event-quality.js";
import { toLegacyEvent } from "../../events/normalized-event.js";
import { timestampMs } from "../../events/value-semantics.js";
import { EVENT_PROVIDERS } from "./registry.js";
import { createMemoryProviderCache, createProviderCache } from "./cache.js";
import { fetchUsgsEvents } from "./usgs.js";
import { fetchEonetEvents } from "./eonet.js";
import { fetchNwsAlerts } from "./nws.js";
import { fetchGdacsEvents } from "./gdacs.js";
import { fetchReliefWebEvents } from "./reliefweb.js";
import { fetchCisaKevEvents } from "./cisa-kev.js";
import { fetchNvdEvents } from "./nvd.js";
import { fetchSecEdgarEvents } from "./sec-edgar.js";
import { fetchFredEvents } from "./fred.js";
import { fetchEiaEvents } from "./eia.js";
import { fetchGdeltDiscoveryLeads } from "./gdelt.js";
import { fetchOfficialFeedEvents } from "./rss-feed.js";
import { fetchStatuspageEvents } from "./statuspage.js";
import { fetchRipestatEvents } from "./ripestat.js";
import { fetchOpenNewsSocialSignals } from "./open-news-social.js";
import { fetchFirmsEvents } from "./firms.js";
import { fetchSwpcEvents } from "./swpc.js";
import { buildStorylines } from "../../intelligence/storyline-clustering.js";
import { scheduleForProvider } from "./scheduling.js";
import { createMemoryRequestBudgetStore, createRequestBudgetStore } from "./request-budget.js";
import { createMemoryProviderStateStore, createProviderStateStore } from "./provider-state.js";

import { fetchNhcEvents } from './nhc.js';
import { providerActivation } from './provider-activation.js';
import { abortError, createLinkedSignal } from "./fetch-timeout.js";
import { SourceTooLargeError, readSourceText } from "./source-body.js";

// Stay under Netlify's synchronous function limit (~10s) and the browser events timeout (15s).
// The deadline covers the whole /api/events request: stored read, store setup,
// provider fetches and cache I/O (see createEventsResponse).
export const EVENTS_ORCHESTRATION_DEADLINE_MS = 8000;

/**
 * Upstream work (provider fetches, the stored read) stops this long before the
 * deadline, so a provider that timed out can still read its stale cache.
 * @param {number} deadlineMs the whole request's deadline
 */
export function cacheReserveMs(deadlineMs) {
  return Math.min(500, Math.floor(deadlineMs / 5));
}

/**
 * Resolve with `work`, or with `fallback()` once `signal` aborts, whichever is
 * first. The abandoned work keeps running but no longer delays the response.
 * @template T
 * @param {Promise<T> | T} work
 * @param {AbortSignal | undefined} signal
 * @param {() => T} fallback
 * @returns {Promise<T>}
 */
export function settleBy(work, signal, fallback) {
  if (!signal) return Promise.resolve(work);
  if (signal.aborted) {
    Promise.resolve(work).catch(() => {});
    return Promise.resolve().then(fallback);
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      try { resolve(fallback()); } catch (error) { reject(error); }
    };
    signal.addEventListener("abort", onAbort, { once: true });
    Promise.resolve(work).then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

const ADAPTERS = {
  'nhc-current-storms': fetchNhcEvents,
  usgs: fetchUsgsEvents,
  eonet: fetchEonetEvents,
  "nws-alerts": fetchNwsAlerts,
  gdacs: fetchGdacsEvents,
  reliefweb: fetchReliefWebEvents,
  "cisa-kev": fetchCisaKevEvents,
  nvd: fetchNvdEvents,
  "sec-edgar": fetchSecEdgarEvents,
  fred: fetchFredEvents,
  eia: fetchEiaEvents,
  gdelt: fetchGdeltDiscoveryLeads,
  "official-rss": fetchOfficialFeedEvents,
  "security-rss": fetchOfficialFeedEvents,
  "weather-rss": fetchOfficialFeedEvents,
  "health-rss": fetchOfficialFeedEvents,
  "positive-rss": fetchOfficialFeedEvents,
  statuspage: fetchStatuspageEvents,
  ripestat: fetchRipestatEvents,
  "nasa-firms": fetchFirmsEvents,
  "noaa-swpc": fetchSwpcEvents,
  youtube: fetchOpenNewsSocialSignals,
  bluesky: fetchOpenNewsSocialSignals,
  mastodon: fetchOpenNewsSocialSignals,
  "hacker-news": fetchOpenNewsSocialSignals,
  wikimedia: fetchOpenNewsSocialSignals,
  twitch: fetchOpenNewsSocialSignals,
  kick: fetchOpenNewsSocialSignals,
};

/**
 * The last good answer of each source, in this server instance's memory. It is used again until the source
 * is due for its next refresh (keptAnswer), and after that only when the source fails (lastGoodRecords).
 */
const lastSuccess = new Map();

/**
 * The remembered answer while it is still inside its refresh period, or null when the source has to be asked.
 * Age is measured between request clocks; two requests that overlap can arrive here in either order.
 */
function keptAnswer(provider, context) {
  const kept = lastSuccess.get(provider.id);
  if (!kept || !(Math.abs(context.now - kept.now) < kept.keepMs)) return null;
  return kept.hours === null || kept.hours === context.hours ? kept.answer : null;
}

/**
 * A source that made a visitor wait this long and then failed is left alone for a minute. The good ones answer
 * in under a second. One that fails faster is asked again by the next request. The stored read may use 4 s of
 * the request first, which leaves a source 3.5 s: that is our delay, not its failure, so it does not count.
 */
const SLOW_FAILURE_MS = 4000;
export const SLOW_SOURCE_PAUSE_MS = 60_000;

/**
 * The last slow failure of each source, in this server instance's memory. A source that reads the time window
 * has one for each window: it can hang on a month and answer for a day.
 */
const slowFailure = new Map();
const windowKey = (provider, context) => `${provider.id} ${context.hours}`;

function endPause(provider, context) {
  slowFailure.delete(provider.id);
  slowFailure.delete(windowKey(provider, context));
}

/** Tests only: starts again as a server instance that has asked no source yet. */
export function resetSourceAnswersForTests() {
  lastSuccess.clear();
  slowFailure.clear();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function envValue(context, name) {
  if (!name) return "";
  return (context.env ?? globalThis?.process?.env ?? {})[name] || "";
}

function providerUserAgent(provider, context) {
  if (provider.userAgent) return provider.userAgent;
  const configured = envValue(context, provider.userAgentEnvVar);
  if (provider.userAgentFormat === "sec-contact" && configured) return `LiveWorldMap/1.0 contact:${configured}`;
  if (configured) return configured;
  return provider.userAgentFallback || null;
}

export async function fetchJsonWithTimeout(url, sourceName, options = {}) {
  const attempts = options.attempts ?? 2;
  const timeoutMs = options.timeoutMs ?? 12000;
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    if (options.signal?.aborted) throw abortError(`${sourceName} timed out.`);
    const linked = createLinkedSignal(options.signal, timeoutMs);
    try {
      const response = await fetch(url, {
        signal: linked.signal,
        headers: {
          accept: "application/json",
          "user-agent": options.userAgent || "LiveWorldMap/1.0 (+https://liveworldmap.netlify.app/)",
          ...options.headers,
        },
      });
      if (!response.ok) throw new Error(`${sourceName} returned ${response.status}`);
      return JSON.parse(await readSourceText(response, sourceName));
    } catch (error) {
      lastError = error?.name === "AbortError" ? abortError(`${sourceName} timed out.`) : error;
      if (lastError.name === "AbortError" || lastError instanceof SourceTooLargeError || options.signal?.aborted || attempt >= attempts) break;
      await sleep(300 * attempt + Math.round(Math.random() * 150));
    } finally {
      linked.clear();
    }
  }
  throw lastError;
}

function providerStatus(provider, result, _now) {
  const ok = result.status === "healthy" || result.status === "degraded";
  return {
    ok,
    status: result.status,
    count: result.events.length,
    acceptedCount: result.events.length,
    rejectedCount: result.rejectedCount,
    message: result.statusMessage || result.errorMessage || result.safeError || result.warnings?.[0] || (result.stale ? "Showing stale provider data" : ok ? "Live" : result.status === "configuration-required" ? "Configuration required" : "Unavailable"),
    lastAttemptedAt: result.fetchedAt,
    lastSuccessfulAt: result.lastSuccessfulAt || null,
    durationMs: result.durationMs,
    cached: result.cached,
    stale: result.stale,
    requestBudget: result.requestBudget || null,
    warnings: result.warnings || [],
    attachedReportCount: result.attachedReportCount || 0,
    standaloneEventCount: result.standaloneEventCount ?? result.events.length,
    observationCount: result.observations?.length || 0,
    recordKinds: result.recordKinds || {},
    recordsClustered: result.recordsClustered || 0,
    recordsPromoted: result.recordsPromoted || 0,
    nextScheduledRefreshAt: result.nextScheduledRefreshAt || null,
    stateStorageMode: result.stateStorageMode || "memory",
    attribution: provider.attribution,
    url: provider.homepageUrl,
  };
}

/** The last good records for a provider: this instance's memory first, then the durable cache. */
async function lastGoodRecords(provider, context) {
  const remembered = lastSuccess.get(provider.id);
  if (remembered) return remembered;
  const durableCached = context.providerCache ? await context.providerCache.get(provider.id) : null;
  return durableCached ? { events: durableCached.payload, fetchedAt: durableCached.metadata?.lastSuccessfulFetchAt } : null;
}

/** What is shown for a source that failed: its last good reports marked old, or none, and what went wrong. */
async function failureAnswer(provider, context, { error, fetchedAt, durationMs, requestBudget }) {
  const cached = await lastGoodRecords(provider, context);
  return {
    providerId: provider.id,
    status: cached ? "degraded" : "unavailable",
    events: cached?.events || [],
    fetchedAt,
    lastSuccessfulAt: cached?.fetchedAt || null,
    durationMs,
    recordCount: cached?.events?.length || 0,
    rejectedCount: 0,
    cached: Boolean(cached),
    stale: Boolean(cached),
    requestBudget,
    requestAttempted: true,
    errorCode: error.name === "AbortError" ? "timeout" : String(error.message || "").includes("429") ? "rate_limited" : "provider_error",
    errorMessage: error.message || "Provider unavailable",
  };
}

/**
 * The result when the whole-request deadline passes before a provider settles.
 * Synchronous on purpose: it must not wait on the cache I/O that ran out of time.
 */
function deadlineResult(provider, now) {
  const cached = lastSuccess.get(provider.id) || null;
  return {
    providerId: provider.id,
    status: cached ? "degraded" : "unavailable",
    events: cached?.events || [],
    fetchedAt: new Date(now).toISOString(),
    lastSuccessfulAt: cached?.fetchedAt || null,
    durationMs: null,
    recordCount: cached?.events?.length || 0,
    rejectedCount: 0,
    cached: Boolean(cached),
    stale: Boolean(cached),
    requestAttempted: true,
    errorCode: "timeout",
    errorMessage: "Provider did not finish before the events deadline.",
  };
}

export async function runProvider(provider, context) {
  const started = Date.now();
  const fetchedAt = new Date(started).toISOString();
  const adapter = ADAPTERS[provider.id];
  const activation = providerActivation(provider, context.env);
  if (!activation.allowed) return {providerId:provider.id,status:activation.status,events:[],fetchedAt,durationMs:Date.now()-started,recordCount:0,rejectedCount:0,cached:false,stale:false,requestAttempted:false,statusMessage:activation.reason};
  if (!adapter || provider.enabled === false) {
    return {
      providerId: provider.id,
      status: "unavailable",
      events: [],
      fetchedAt,
      durationMs: Date.now() - started,
      recordCount: 0,
      rejectedCount: 0,
      cached: false,
      stale: false,
      requestAttempted: false,
      errorCode: "provider_disabled",
      errorMessage: "Provider is disabled or not implemented.",
    };
  }
  const kept = keptAnswer(provider, context);
  if (kept) return { ...kept, cached: true };
  const failure = slowFailure.get(provider.id) || slowFailure.get(windowKey(provider, context));
  if (failure) {
    if (Math.abs(context.now - failure.now) < SLOW_SOURCE_PAUSE_MS) return failureAnswer(provider, context, failure);
    // This request asks again. Those that arrive before it knows more do not wait as well.
    failure.now = context.now;
  }
  const schedule = scheduleForProvider(provider.id);
  const budgetStore = context.requestBudgetStore || null;
  let requestBudget = null;
  let askedForWindow = false;
  // Charged once the adapter has tried upstream; adapters that make no request
  // (requestAttempted: false) are not charged.
  const chargeBudget = async () => {
    if (!budgetStore) return;
    const charged = budgetStore.recordRequest(provider.id, schedule.dailyRequestBudget);
    requestBudget = await settleBy(charged, context.signal, () => requestBudget);
  };
  try {
    requestBudget = budgetStore ? await budgetStore.get(provider.id, schedule.dailyRequestBudget) : null;
    const result = await adapter({
      ...context,
      // A source that reads the time window gives an answer for that window only.
      get hours() { askedForWindow = true; return context.hours; },
      provider,
      schedule,
      requestBudget,
      fetchJson: (url, sourceName) =>
        fetchJsonWithTimeout(url, sourceName, {
          timeoutMs: Math.min(provider.timeoutMs || schedule.requestTimeoutMs || 12000, context.deadlineMs || provider.timeoutMs || schedule.requestTimeoutMs || 12000),
          userAgent: providerUserAgent(provider, context),
          attempts: provider.fetchAttempts || schedule.maximumRetries,
          signal: context.signal,
        }),
    });
    endPause(provider, context);
    if (result.requestAttempted !== false) await chargeBudget();
    const events = result.events || [];
    const adapterStatus = result.status || (result.rejected?.length ? "degraded" : "healthy");
    const normalizedStatus = adapterStatus === "ok" ? "healthy" : adapterStatus;
    const successfulResult = events.length || normalizedStatus === "healthy" || normalizedStatus === "degraded";
    if (context.providerCache && successfulResult) {
      try {
        const expiresAt = new Date(Date.now() + Math.max(provider.freshnessMs || 900000, provider.refreshIntervalMs || 120000)).toISOString();
        const write = context.providerCache.set(provider.id, events, {
          providerResponseAt: fetchedAt,
          lastSuccessfulFetchAt: fetchedAt,
          sourceFreshness: provider.freshnessMs || null,
          expiresAt,
        });
        // A slow write is left to finish in the background once upstream time is up.
        await settleBy(write, context.signal, () => null);
      } catch {
        // Cache writes are best-effort; source health should reflect provider state, not storage availability.
      }
    }
    // "degraded" from the source itself means a part did not arrive, so it is asked again sooner.
    const keepMs = result.status === "degraded" ? Math.min(schedule.retryIntervalMs, schedule.refreshIntervalMs) : schedule.refreshIntervalMs;
    const answer = {
      providerId: provider.id,
      status: normalizedStatus,
      events,
      fetchedAt,
      lastSuccessfulAt: successfulResult ? fetchedAt : null,
      durationMs: Date.now() - started,
      recordCount: result.receivedCount ?? events.length + (result.rejected?.length || 0),
      rejectedCount: result.rejected?.length || 0,
      warnings: result.warnings || [],
      safeError: result.safeError || null,
      requestBudget,
      attachedReportCount: result.attachedReportCount || 0,
      standaloneEventCount: result.standaloneEventCount ?? events.length,
      observations: result.observations || [],
      recordsClustered: result.recordsClustered || 0,
      recordsPromoted: result.recordsPromoted || 0,
      recordKinds: events.reduce((acc, event) => {
        const kind = event.recordKind || "event";
        acc[kind] = (acc[kind] || 0) + 1;
        return acc;
      }, {}),
      nextScheduledRefreshAt: new Date(started + keepMs).toISOString(),
      stateStorageMode: context.providerStateStore?.mode || "memory",
      requestAttempted: result.requestAttempted !== false,
      cached: false,
      stale: false,
    };
    if (successfulResult) lastSuccess.set(provider.id, { events, fetchedAt, answer, now: context.now, hours: askedForWindow ? context.hours : null, keepMs });
    return answer;
  } catch (error) {
    const durationMs = Date.now() - started;
    // The source is down now, also for a window whose earlier answer is still inside its period.
    const remembered = lastSuccess.get(provider.id);
    if (remembered) remembered.keepMs = 0;
    const failed = { error, fetchedAt, durationMs, requestBudget, now: context.now };
    const answeredSince = remembered && remembered.now > context.now;
    endPause(provider, context);
    if (durationMs >= SLOW_FAILURE_MS && !answeredSince) slowFailure.set(askedForWindow ? windowKey(provider, context) : provider.id, failed);
    await chargeBudget().catch(() => {});
    failed.requestBudget = requestBudget;
    return failureAnswer(provider, context, failed);
  }
}

/**
 * @param {object} [options]
 * @param {number} [options.deadlineMs] the whole request's deadline length
 * @param {number} [options.deadlineAt] epoch ms (real clock) when the request
 *   must answer; set by createEventsResponse so earlier work counts against it
 */
export async function orchestrateProviders(options = {}) {
  const now = options.now || Date.now();
  const hours = options.hours || 168;
  const env = options.env || globalThis?.process?.env || {};
  const deadlineMs = Number.isFinite(options.deadlineMs) ? Math.max(1, options.deadlineMs) : EVENTS_ORCHESTRATION_DEADLINE_MS;
  const deadlineAt = Number.isFinite(options.deadlineAt) ? options.deadlineAt : Date.now() + deadlineMs;
  const fetchCutoffAt = deadlineAt - cacheReserveMs(deadlineMs);
  const deadline = createLinkedSignal(undefined, deadlineAt - Date.now());
  const overrides = Array.isArray(options.providerResultsOverride) ? options.providerResultsOverride : [];
  const overriddenIds = new Set(overrides.map((result) => result.providerId));
  const enabledProviders = EVENT_PROVIDERS.filter((provider) => provider.enabled !== false && !overriddenIds.has(provider.id));
  let settled;
  try {
    const providerCache = options.providerCache || (await settleBy(createProviderCache(env), deadline.signal, createMemoryProviderCache));
    const requestBudgetStore = options.requestBudgetStore || (await settleBy(createRequestBudgetStore(), deadline.signal, createMemoryRequestBudgetStore));
    const providerStateStore = options.providerStateStore || (await settleBy(createProviderStateStore(), deadline.signal, createMemoryProviderStateStore));
    settled = await Promise.allSettled(enabledProviders.map((provider) => {
      const schedule = scheduleForProvider(provider.id);
      // A provider's own timeout never outlasts the time left before the fetch cutoff.
      const timeLeft = Math.max(1, fetchCutoffAt - Date.now());
      const providerBudget = Math.max(1, Math.min(provider.timeoutMs || schedule.requestTimeoutMs || timeLeft, timeLeft));
      const linked = createLinkedSignal(deadline.signal, providerBudget);
      const run = runProvider(provider, {
        now,
        hours,
        env,
        providerCache,
        requestBudgetStore,
        providerStateStore,
        signal: linked.signal,
        deadlineMs: providerBudget,
      }).finally(() => linked.clear());
      return settleBy(run, deadline.signal, () => deadlineResult(provider, now));
    }));
  } finally {
    deadline.clear();
  }
  const providerResults = [...overrides, ...settled.map((item, index) =>
    item.status === "fulfilled"
      ? item.value
      : {
          providerId: enabledProviders[index].id,
          status: "unavailable",
          events: [],
          fetchedAt: new Date(now).toISOString(),
          durationMs: 0,
          recordCount: 0,
          rejectedCount: 0,
          cached: false,
          stale: false,
          errorCode: "orchestration_error",
          errorMessage: item.reason?.message || "Provider failed",
        }
  )];
  const cutoff = now - hours * 3600000;
  const events = providerResults
    .flatMap((result) => result.events)
    .filter((event) => {
      const occurredAt = timestampMs(event.startedAt);
      return occurredAt === null || occurredAt >= cutoff;
    });
  // Merge may keep an older stored score after it adopts a newer updatedAt.
  const dedupedEvents = mergeDuplicateEvents(events).map((event) => withReadTimeQuality(event, now));
  const duplicateCount = Math.max(0, events.length - dedupedEvents.length);
  const duplicateCountByProvider = Object.fromEntries(providerResults.map((result) => [result.providerId, 0]));
  if (duplicateCount) {
    const providers = [...new Set(events.map((event) => event.provider))];
    for (const providerId of providers) duplicateCountByProvider[providerId] = Math.round(duplicateCount / providers.length);
  }
  const sourceStatus = Object.fromEntries(
    providerResults.map((result) => {
      const provider = EVENT_PROVIDERS.find((item) => item.id === result.providerId);
      const status = providerStatus(provider, result, now);
      const times = result.events.map((event) => timestampMs(event.updatedAt ?? event.startedAt)).filter((time) => time !== null);
      const latest = times.length ? Math.max(...times) : null;
      return [
        result.providerId,
        {
          ...status,
          duplicateCount: duplicateCountByProvider[result.providerId] || 0,
          mostRecentSourceEventAt: latest !== null ? new Date(latest).toISOString() : null,
        },
      ];
    })
  );
  const unavailable = providerResults.filter((result) => result.status === "unavailable").length;
  const degraded = providerResults.filter((result) => result.status === "degraded").length;
  // An outage means every provider that tried upstream failed. Providers that
  // made no request (activation gate, no configured targets, exhausted budget)
  // neither cause nor prevent it; with nothing attempted there is no outage.
  const attempted = providerResults.filter((result) => result.requestAttempted !== false
    && (result.status === "healthy" || result.status === "degraded" || result.status === "unavailable"));
  const everyAttemptFailed = attempted.length > 0 && attempted.every((result) => result.status === "unavailable");
  /** @type {"no-current-provider-data" | "major-provider-outage" | "partial-data" | "operational"} */
  const systemStatus =
    dedupedEvents.length === 0 ? (everyAttemptFailed ? "major-provider-outage" : "no-current-provider-data") : unavailable || degraded ? "partial-data" : "operational";
  return {
    events: dedupedEvents.map(toLegacyEvent),
    canonicalEvents: dedupedEvents,
    providerResults: providerResults.map((result) => ({
      ...result,
      // Copy. The provider cache keeps the retrieval-time score.
      events: (result.events || []).map((event) => withReadTimeQuality(event, now)),
      duplicateCount: duplicateCountByProvider[result.providerId] || 0,
    })),
    observations: providerResults.flatMap((result) => result.observations || []).slice(0, 500),
    storylines: buildStorylines(providerResults.flatMap((result) => result.observations || []).slice(0, 500), { now }),
    sourceStatus,
    systemStatus,
    mode: systemStatus === "operational" ? "netlify-function" : "partial-netlify-function",
    errors: providerResults
      .filter((result) => result.errorMessage)
      .map((result) => `${result.providerId}: ${result.errorMessage}`),
  };
}
