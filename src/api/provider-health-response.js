import { orchestrateProviders } from "../data/providers/orchestrator.js";
import { EVENT_PROVIDERS } from "../data/providers/registry.js";
import { parseHoursParam } from "./request-validation.js";
import { envelope } from "./envelope.js";

const headers = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "access-control-allow-origin": "*",
};

const jsonResponse = (data, options) => envelope(data, { ...options, headers });

function sanitizeStatus(providerId, status = {}, result = {}) {
  return {
    providerId,
    name: EVENT_PROVIDERS.find((provider) => provider.id === providerId)?.name || providerId,
    implementationStatus: status.status || "unknown",
    ok: Boolean(status.ok),
    lastAttemptedAt: status.lastAttemptedAt || null,
    lastSuccessfulAt: status.lastSuccessfulAt || null,
    durationMs: status.durationMs || result.durationMs || 0,
    receivedCount: result.recordCount ?? status.count ?? 0,
    acceptedCount: status.acceptedCount ?? status.count ?? 0,
    rejectedCount: status.rejectedCount ?? result.rejectedCount ?? 0,
    duplicateCount: status.duplicateCount ?? result.duplicateCount ?? 0,
    clusteredCount: status.recordsClustered ?? result.recordsClustered ?? 0,
    promotedCount: status.recordsPromoted ?? result.recordsPromoted ?? 0,
    requestBudget: status.requestBudget ? {
      status: status.requestBudget.status,
      remainingRequests: status.requestBudget.remainingRequests,
      // The budget store names the daily limit `allowedRequests` (src/data/providers/request-budget.js).
      limit: status.requestBudget.allowedRequests,
    } : null,
    retryState: result.errorCode || "none",
    cacheMode: status.stateStorageMode || result.stateStorageMode || "memory",
    stale: Boolean(status.stale),
    nextRefreshAt: status.nextScheduledRefreshAt || null,
    circuitBreakerState: result.circuitBreakerState || "closed",
    sanitizedError: result.errorMessage || status.message || null,
    adapterVersion: "1",
    sourceRegistryUrl: status.url || null,
    warnings: status.warnings || result.warnings || [],
  };
}

export async function createProviderHealthResponse(request, options = {}) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "GET") {
    return jsonResponse(null, { status: 405, errors: ["Use GET for provider health."] });
  }
  const warnings = [];
  const hours = parseHoursParam(new URL(request.url).searchParams, warnings);
  const result = await orchestrateProviders({ hours, now: Date.now(), env: options.env });
  const resultByProvider = Object.fromEntries((result.providerResults || []).map((item) => [item.providerId, item]));
  const providers = Object.entries(result.sourceStatus || {}).map(([providerId, status]) => sanitizeStatus(providerId, status, resultByProvider[providerId] || {}));
  return jsonResponse({
    systemStatus: result.systemStatus,
    mode: options.runtimeMode || result.mode,
    providers,
    note: "Technical diagnostics are sanitized and not a security boundary.",
  }, {
    sourceStatus: result.sourceStatus,
    warnings: [...warnings, ...(result.errors || [])],
  });
}
