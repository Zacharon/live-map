// Golden model: the map feed's refresh lifecycle (src/feed/refresh-lifecycle.js,
// used by loadEvents in src/app-controller.js). Properties, not examples:
// - only the newest of any number of overlapping requests changes the page,
//   whatever order the responses arrive in;
// - retry backoff is bounded and never shrinks while failures continue;
// - every failure is classified into the closed FailureKind set;
// - a success is never labelled as a failure and a failure never as a success.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as fc from "fast-check";
import {
  RETRY_BASE_MS, RETRY_CAP_MS, classifyFetchError, createGenerationGate, failureMessage,
  outcomeLabel, retryDelayMs, statusLabel, successOutcome,
} from "../../src/feed/refresh-lifecycle.js";

/** @typedef {import("../../src/feed/refresh-lifecycle.js").FailureKind} FailureKind */
/** @typedef {import("../../src/feed/refresh-lifecycle.js").RefreshOutcome} RefreshOutcome */

/** @type {FailureKind[]} */
const FAILURE_KINDS = ["browser-offline", "timeout", "non-json-response", "event-api-unavailable",
  "dns-network-failure", "http-error", "request-failure", "offline-preview"];

test("only the newest overlapping request is applied, in any arrival order", async () => {
  await fc.assert(fc.asyncProperty(fc.scheduler(), fc.integer({ min: 1, max: 6 }), async (s, requests) => {
    const gate = createGenerationGate();
    /** @type {number[]} */
    const applied = [];
    const inFlight = [];
    for (let i = 0; i < requests; i++) {
      const generation = gate.start();
      inFlight.push(s.schedule(Promise.resolve(generation)).then((g) => { if (gate.isCurrent(g)) applied.push(g); }));
    }
    await s.waitAll();
    await Promise.all(inFlight);
    assert.deepEqual(applied, [requests], `applied ${JSON.stringify(applied)}; scheduler ${s.report().map((r) => r.label).join(",")}`);
  }), { numRuns: 200 });
});

test("a request started after a response arrives makes that response stale only if it is not yet applied", async () => {
  await fc.assert(fc.property(fc.array(fc.boolean(), { minLength: 1, maxLength: 20 }), (startsBeforeResolve) => {
    const gate = createGenerationGate();
    for (const startAnother of startsBeforeResolve) {
      const mine = gate.start();
      if (startAnother) gate.start();
      assert.equal(gate.isCurrent(mine), !startAnother);
    }
  }));
});

test("retry backoff starts at the base, never shrinks while failures continue, and is capped", async () => {
  await fc.assert(fc.property(fc.integer({ min: 1, max: 1000 }), (failures) => {
    const delay = retryDelayMs(failures);
    assert.ok(delay >= RETRY_BASE_MS && delay <= RETRY_CAP_MS);
    assert.ok(retryDelayMs(failures + 1) >= delay);
  }));
  assert.equal(retryDelayMs(1), RETRY_BASE_MS);
  assert.equal(retryDelayMs(5), RETRY_CAP_MS);
});

test("every failure classifies into the closed set and has a user-safe message", async () => {
  const anyError = fc.oneof(
    fc.string().map((message) => new Error(message)),
    fc.string().map((message) => Object.assign(new Error(message), { name: "AbortError" })),
    fc.string(), fc.constant(null), fc.integer(),
  );
  await fc.assert(fc.property(anyError, fc.boolean(), (error, online) => {
    const kind = classifyFetchError(error, online);
    assert.ok(FAILURE_KINDS.includes(kind), kind);
    if (!online) assert.equal(kind, "browser-offline");
    if (online && error instanceof Error && error.name === "AbortError") assert.equal(kind, "timeout");
    const message = failureMessage(kind);
    assert.ok(message.length > 0);
    if (error instanceof Error && error.message.length > 3) assert.ok(!message.includes(error.message), "raw error text must not reach the page");
  }));
});

test("success and failure outcomes are labelled consistently", async () => {
  const envelope = fc.record({
    systemStatus: fc.constantFrom("operational", "partial-data", "no-current-provider-data", "major-provider-outage"),
    mode: fc.constantFrom("netlify-function", "partial-netlify-function", "cloudflare-workers", "partial-cloudflare-workers"),
    localPreview: fc.option(fc.record({ cacheOnly: fc.boolean() }), { nil: null }),
  });
  const counts = fc.record({ eventCount: fc.nat(50), errorCount: fc.nat(5) });
  await fc.assert(fc.property(envelope, counts, (result, count) => {
    const outcome = successOutcome(result, count);
    assert.notEqual(outcome.kind, "failed");
    assert.notEqual(outcomeLabel(outcome), "Refresh failed");
    assert.notEqual(statusLabel(outcome), "Feed unavailable");
    assert.deepEqual(successOutcome(result, count), outcome, "deterministic");
    if (!result.localPreview && count.eventCount === 0) assert.equal(outcome.kind, "no-data");
    const partialSignal = result.systemStatus === "partial-data" || result.mode.startsWith("partial-") || count.errorCount > 0;
    if (!result.localPreview && count.eventCount > 0 && result.systemStatus !== "no-current-provider-data") {
      assert.equal(outcome.kind, partialSignal ? "partial" : "fresh");
    }
  }));
  for (const failure of FAILURE_KINDS) {
    /** @type {RefreshOutcome} */
    const outcome = { kind: "failed", failure };
    assert.equal(outcomeLabel(outcome), "Refresh failed");
    assert.equal(statusLabel(outcome), "Feed unavailable");
  }
});
