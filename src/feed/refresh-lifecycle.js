// Decisions for one /api/events refresh: how a failure is classified, what the
// outcome is called, how long to wait before retrying, and whether a response
// is still the newest request. No I/O here; src/app-controller.js does the I/O.

/**
 * @typedef {"browser-offline" | "timeout" | "non-json-response" | "event-api-unavailable"
 *   | "dns-network-failure" | "http-error" | "request-failure" | "offline-preview"} FailureKind
 */

/**
 * @typedef {{ kind: "fresh" }
 *   | { kind: "partial" }
 *   | { kind: "no-data" }
 *   | { kind: "local-preview", cacheOnly: boolean }
 *   | { kind: "snapshots" }
 *   | { kind: "failed", failure: FailureKind }} RefreshOutcome
 */

/**
 * The parts of an /api/events envelope that decide the outcome.
 * @typedef {{ systemStatus?: string, mode?: string, localPreview?: { cacheOnly?: boolean } | null }} EnvelopeSummary
 */

export const RETRY_BASE_MS = 30_000;
export const RETRY_CAP_MS = 5 * 60 * 1000;

/**
 * Exponential backoff after consecutive failures: 30 s, 60 s, 120 s, 240 s, then 5 min.
 * @param {number} failures consecutive failures so far, at least 1
 */
export function retryDelayMs(failures) {
  return Math.min(RETRY_CAP_MS, RETRY_BASE_MS * 2 ** Math.min(Math.max(failures, 1) - 1, 4));
}

/**
 * @param {unknown} error
 * @param {boolean} online navigator.onLine
 * @returns {FailureKind}
 */
export function classifyFetchError(error, online) {
  if (!online) return "browser-offline";
  const { name, message } = error instanceof Error ? error : { name: "", message: String(error) };
  if (name === "AbortError") return "timeout";
  if (/JSON|Unexpected token/i.test(message)) return "non-json-response";
  if (/API 5|Function/i.test(message)) return "event-api-unavailable";
  if (/Failed to fetch|NetworkError|ERR_NAME_NOT_RESOLVED|Name not resolved|Load failed/i.test(message)) return "dns-network-failure";
  if (/API [4-5]\d\d/i.test(message)) return "http-error";
  return "request-failure";
}

/** @param {FailureKind} kind */
export function failureMessage(kind) {
  switch (kind) {
    case "browser-offline": return "Your browser appears to be offline.";
    case "timeout": return "The report service took too long to respond.";
    case "non-json-response": return "The report service sent an unreadable response.";
    case "event-api-unavailable": return "The report service is unavailable.";
    case "dns-network-failure": return "The network request failed.";
    case "http-error": return "The report service returned an error.";
    case "offline-preview": return "Local preview has no provider APIs. Use ?demo=foundation for synthetic fixtures.";
    case "request-failure": return "The report service could not be reached.";
  }
}

/**
 * @param {EnvelopeSummary} result
 * @param {{ eventCount: number, errorCount: number }} counts after the result was applied
 * @returns {RefreshOutcome}
 */
export function successOutcome(result, { eventCount, errorCount }) {
  if (result.localPreview) return { kind: "local-preview", cacheOnly: Boolean(result.localPreview.cacheOnly) };
  if (result.systemStatus === "no-current-provider-data" || eventCount === 0) return { kind: "no-data" };
  if (result.systemStatus === "partial-data" || result.mode?.startsWith("partial-") || errorCount > 0) return { kind: "partial" };
  return { kind: "fresh" };
}

/** Text for the refresh button after a manual refresh. @param {RefreshOutcome} outcome */
export function outcomeLabel(outcome) {
  switch (outcome.kind) {
    case "fresh": return "Reports refreshed";
    case "partial": return "Refreshed, some sources missing";
    case "no-data": return "No provider data";
    case "local-preview": return outcome.cacheOnly ? "Saved public reads reloaded" : "Local public data refreshed";
    case "snapshots": return "Public snapshots";
    case "failed": return "Refresh failed";
  }
}

/** Text for the header status chip. @param {RefreshOutcome} outcome */
export function statusLabel(outcome) {
  switch (outcome.kind) {
    case "fresh": return "Feed online";
    case "partial": return "Some sources missing";
    case "no-data": return "No provider data";
    case "local-preview": return outcome.cacheOnly ? "Saved public reads" : "Local public data";
    case "snapshots": return "Public snapshots";
    case "failed": return "Feed unavailable";
  }
}

/** @param {RefreshOutcome} outcome */
export const isWarning = (outcome) => outcome.kind !== "fresh" && outcome.kind !== "local-preview";

/**
 * Only the newest request may change state. Starting a request makes every
 * earlier one stale; a stale response is dropped without touching the page.
 */
export function createGenerationGate() {
  let current = 0;
  return {
    start: () => ++current,
    /** @param {number} generation */
    isCurrent: (generation) => generation === current,
  };
}
