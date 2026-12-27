// Golden path: events-api ("Events feed API"), per-provider status machine.
//
// Seam: `orchestrateProviders` from src/data/providers/orchestrator.js, called
// directly with the real provider registry and real adapters. Only
// globalThis.fetch is stubbed (tests/golden/lib/upstream.mjs routes). Three
// controlled providers (usgs, eonet, nws-alerts) get a generated upstream
// outcome per run; every other host gets the shared lib's fast 503. A no-op
// providerCache is passed so the durable cache does not add state; the
// orchestrator's module-level last-success memory does persist across runs, so
// the model tracks it. Before each run the request clock moves on by a generated
// step and the time window is chosen again:
//   - inside a provider's refresh period its last good answer is used again and
//     the provider is not contacted, whatever its upstream would do now. EONET
//     takes the window in its request, so there only for the same window;
//   - after it, a failure is `degraded` with the earlier records, or
//     `unavailable` with none when there never was a good answer.
//
// Invariants checked for every generated outcome vector:
//   1. every enabled provider has exactly one sourceStatus entry and one providerResult;
//   2. each controlled provider's status matches the model, so one provider's
//      failure never removes another provider's events;
//   3. returned event ids are exactly the union of the model's per-provider ids;
//   4. systemStatus depends only on (status multiset, event count): the same
//      key always maps to the same value, and it matches the reachable branches;
//   5. every sourceStatus status is in the literal set the code can produce;
//   6. a provider is contacted exactly when the model says its answer is due, and
//      `cached` and `stale` say which of the two kinds of old answer was used.
// Separate tests pin the major-provider-outage branch and NWS date validation.
//
// Run: node tests/golden/events-api.model.mjs

import { test, after } from "node:test";
import assert from "node:assert/strict";
import * as fc from "fast-check";
import { installUpstream } from "./lib/upstream.mjs";
import { orchestrateProviders } from "../../src/data/providers/orchestrator.js";
import { EVENT_PROVIDERS } from "../../src/data/providers/registry.js";
import { normalizeNwsAlert } from "../../src/data/providers/nws.js";
import { timestampMs } from "../../src/events/event-values.js";

/**
 * Status literals a sourceStatus entry can carry, collected from orchestrator.js
 * (healthy/degraded/unavailable, adapter `ok` normalised to healthy) plus the
 * pass-through statuses of provider-activation.js and adapters, plus the
 * orchestrator's request-budget gate.
 * @typedef {"healthy" | "degraded" | "unavailable" | "configuration-required" | "disabled" | "license-required"} ProviderStatus
 */
/** @type {ReadonlySet<ProviderStatus>} */
const PROVIDER_STATUSES = new Set(["healthy", "degraded", "unavailable", "configuration-required", "disabled", "license-required"]);

/**
 * @typedef {"no-current-provider-data" | "major-provider-outage" | "partial-data" | "operational"} SystemStatus
 */

/**
 * One provider's upstream behaviour for a run.
 * @typedef {{ kind: "ok", valid: number, invalid: number }
 *   | { kind: "malformed" }
 *   | { kind: "http-error", status: number }
 *   | { kind: "network-error" }} Outcome
 */

/** @typedef {"usgs" | "eonet" | "nws-alerts"} ControlledId */
/** @typedef {{ status: "healthy" | "degraded" | "unavailable", ids: string[], asked: boolean, cached: boolean, stale: boolean }} ModelEntry */

/** @type {Record<ControlledId, string>} */
const HOSTS = { usgs: "earthquake.usgs.gov", eonet: "eonet.gsfc.nasa.gov", "nws-alerts": "api.weather.gov" };
/** @type {ControlledId[]} */
const CONTROLLED = ["usgs", "eonet", "nws-alerts"];
/** All three refresh every two minutes (src/data/providers/scheduling.js). Written out, so a changed period shows here. */
const PERIOD_MS = 120_000;
/** The providers whose request names the time window. */
const WINDOWED = new Set(["eonet"]);

/**
 * Valid records sit 3 degrees of latitude apart so deduplication never merges them;
 * each provider maps to a different category, so cross-provider merges cannot happen either.
 * @param {ControlledId} id
 * @param {string} key
 * @param {number} index
 * @param {number} now
 */
function validRecord(id, key, index, now) {
  const lat = -45 + index * 3;
  const lon = 20 + index * 3;
  const when = new Date(now - 60_000).toISOString();
  if (id === "usgs") {
    return {
      id: key, type: "Feature", geometry: { type: "Point", coordinates: [lon, lat, 10] },
      properties: { mag: 5, time: now - 60_000, updated: now - 30_000, status: "reviewed", place: `Golden ${key}`, title: `M 5.0 - Golden ${key}` },
    };
  }
  if (id === "eonet") {
    return {
      id: key, title: `Golden wildfire ${key}`, categories: [{ id: "wildfires", title: "Wildfires" }],
      geometry: [{ date: when, type: "Point", coordinates: [lon, lat] }],
    };
  }
  return {
    id: `https://api.weather.gov/alerts/${key}`, type: "Feature", geometry: { type: "Point", coordinates: [lon, lat] },
    properties: { id: key, event: "Flood Warning", headline: `Golden alert ${key}`, sent: when, effective: when, severity: "Moderate" },
  };
}

/**
 * Records the adapter rejects (no geometry for USGS/EONET; non-HTTP(S) source URL for NWS).
 * @param {ControlledId} id
 * @param {string} key
 */
function invalidRecord(id, key) {
  if (id === "usgs") return { id: key, type: "Feature", geometry: null, properties: { mag: 5, time: Date.now() } };
  if (id === "eonet") return { id: key, title: "No geometry", categories: [{ title: "Wildfires" }], geometry: [] };
  return { id: key, type: "Feature", geometry: null, properties: { id: key, event: "Flood Warning", web: "ftp://alerts.invalid/golden" } };
}

/** @param {ControlledId} id @param {unknown[]} records */
function envelope(id, records) {
  return id === "eonet" ? { events: records } : { type: "FeatureCollection", features: records };
}

/** @param {ControlledId} id @param {string} key */
function eventId(id, key) {
  return `${id}:${key}`;
}

/** @type {fc.Arbitrary<Outcome>} */
const outcomeArb = fc.oneof(
  fc.record({ kind: fc.constant(/** @type {const} */ ("ok")), valid: fc.integer({ min: 0, max: 3 }), invalid: fc.integer({ min: 0, max: 2 }) }),
  fc.record({ kind: fc.constant(/** @type {const} */ ("malformed")) }),
  fc.record({ kind: fc.constant(/** @type {const} */ ("http-error")), status: fc.integer({ min: 500, max: 599 }) }),
  fc.record({ kind: fc.constant(/** @type {const} */ ("network-error")) }),
);

/** @type {fc.Arbitrary<Record<ControlledId, Outcome>>} */
const runArb = fc.record({ usgs: outcomeArb, eonet: outcomeArb, "nws-alerts": outcomeArb });

/** How far the clock moves before a run: both sides of the end of a period, and well past it. */
const stepArb = fc.oneof(fc.constantFrom(0, 1, PERIOD_MS / 2, PERIOD_MS - 1), { arbitrary: fc.constantFrom(PERIOD_MS, PERIOD_MS + 1, 3 * PERIOD_MS), weight: 2 });
/**
 * These five run first and in this order, so chance never decides whether a state is reached.
 * @param {Outcome} outcome
 */
const all = (outcome) => ({ usgs: outcome, eonet: outcome, "nws-alerts": outcome });
/** @type {[Record<ControlledId, Outcome>, number, number][]} */
const EVERY_STATE = [
  [all({ kind: "ok", valid: 2, invalid: 0 }), PERIOD_MS, 168], // asked
  [all({ kind: "network-error" }), PERIOD_MS - 1, 168], // kept to the last moment
  [all({ kind: "network-error" }), 0, 24], // EONET asked for the other window, the others kept
  [all({ kind: "network-error" }), 0, 168], // EONET is known to be down, so its first answer is over too
  [all({ kind: "network-error" }), 1, 168], // due, asked and down: the old answer, marked old
];
/** Both windows hold every record the runs can make, so only the choice of answer depends on them. */
const hoursArb = fc.constantFrom(24, 168);

/**
 * Reference for systemStatus under this harness. Every uncontrolled provider
 * either makes no request (activation gate, nvd/eia/fred without targets) or
 * gets a 503, so "every attempted request failed" is exactly "no controlled
 * provider was healthy or degraded". With no events that is the outage branch.
 * @param {Record<ControlledId, ModelEntry>} expected
 * @param {string[]} statuses every sourceStatus status
 * @param {number} eventCount
 * @returns {SystemStatus}
 */
function expectedSystemStatus(expected, statuses, eventCount) {
  if (eventCount === 0) {
    const anyControlledAnswered = CONTROLLED.some((id) => expected[id].status === "healthy" || expected[id].status === "degraded");
    return anyControlledAnswered ? "no-current-provider-data" : "major-provider-outage";
  }
  return statuses.some((status) => status === "unavailable" || status === "degraded") ? "partial-data" : "operational";
}

/** Model of the orchestrator's module-level last-success memory, keyed by provider. */
/** @type {Map<ControlledId, { ids: string[], status: "healthy" | "degraded", at: number, hours: number }>} */
const lastSuccessModel = new Map();
/** The request clock. Records are dated from it too. */
let clock = Date.now();
/** @type {Map<string, string>} */
const systemStatusByKey = new Map();
let runCounter = 0;

const enabledIds = EVENT_PROVIDERS.filter((provider) => provider.enabled !== false).map((provider) => provider.id).sort();
const noopCache = { async get() { return null; }, async set() {} };

/** @type {Record<ControlledId, Outcome>} */
let current;
/** @type {Record<ControlledId, string>} */
let currentRun;

const upstream = installUpstream(CONTROLLED.map((id) => (url) => {
  if (url.hostname !== HOSTS[id]) return undefined;
  const outcome = current[id];
  if (outcome.kind === "network-error") throw new TypeError("fetch failed");
  if (outcome.kind === "http-error") return new Response("upstream error", { status: outcome.status });
  if (outcome.kind === "malformed") return new Response("{ not json", { status: 200, headers: { "content-type": "application/json" } });
  const now = clock;
  const records = [
    ...Array.from({ length: outcome.valid }, (_, index) => validRecord(id, `${currentRun[id]}-v${index}`, index, now)),
    ...Array.from({ length: outcome.invalid }, (_, index) => invalidRecord(id, `${currentRun[id]}-x${index}`)),
  ];
  return Response.json(envelope(id, records));
}));

after(() => upstream.restore());

/**
 * Advance the model for one run and return the expected entry per controlled provider.
 * @param {Record<ControlledId, Outcome>} outcomes
 * @param {number} hours
 * @returns {Record<ControlledId, ModelEntry>}
 */
function stepModel(outcomes, hours) {
  /** @type {Partial<Record<ControlledId, ModelEntry>>} */
  const expected = {};
  for (const id of CONTROLLED) {
    const outcome = outcomes[id];
    const last = lastSuccessModel.get(id);
    if (last && clock - last.at < PERIOD_MS && (!WINDOWED.has(id) || last.hours === hours)) {
      expected[id] = { status: last.status, ids: last.ids, asked: false, cached: true, stale: false };
    } else if (outcome.kind === "ok") {
      const ids = Array.from({ length: outcome.valid }, (_, index) => eventId(id, `${currentRun[id]}-v${index}`));
      const status = outcome.invalid > 0 ? "degraded" : "healthy";
      lastSuccessModel.set(id, { ids, status, at: clock, hours });
      expected[id] = { status, ids, asked: true, cached: false, stale: false };
    } else {
      // A failure also ends the kept answer of the other window: the provider is known to be down.
      if (last) last.at = -Infinity;
      expected[id] = last ? { status: "degraded", ids: last.ids, asked: true, cached: true, stale: true }
        : { status: "unavailable", ids: [], asked: true, cached: false, stale: false };
    }
  }
  return /** @type {Record<ControlledId, ModelEntry>} */ (expected);
}

/**
 * One orchestration run against the model.
 * @param {Record<ControlledId, Outcome>} outcomes
 * @param {number} [step] how far the clock moves first
 * @param {number} [hours]
 */
async function runOnce(outcomes, step = PERIOD_MS, hours = 168) {
  runCounter += 1;
  clock += step;
  current = outcomes;
  currentRun = { usgs: `u${runCounter}`, eonet: `e${runCounter}`, "nws-alerts": `n${runCounter}` };
  const expected = stepModel(outcomes, hours);
  const before = upstream.calls.length;
  const result = await orchestrateProviders({ now: clock, hours, env: {}, providerCache: noopCache });
  return { expected, result, contacted: new Set(upstream.calls.slice(before).map((call) => call.host)) };
}

// Runs first, while the orchestrator's last-success memory is empty: every
// attempted upstream request fails, so the feed is an outage, not "no data".
test("every attempted provider failing is a major-provider-outage", async () => {
  const failing = /** @type {Record<ControlledId, Outcome>} */ ({ usgs: { kind: "network-error" }, eonet: { kind: "http-error", status: 503 }, "nws-alerts": { kind: "malformed" } });
  const { result } = await runOnce(failing);
  assert.equal(result.canonicalEvents.length, 0);
  for (const id of CONTROLLED) assert.equal(result.sourceStatus[id].status, "unavailable");
  assert.equal(result.systemStatus, "major-provider-outage");

  // One provider answering, even with no records, is "no current data", not an outage.
  const oneAnswers = /** @type {Record<ControlledId, Outcome>} */ ({ ...failing, eonet: { kind: "ok", valid: 0, invalid: 0 } });
  const second = await runOnce(oneAnswers);
  assert.equal(second.result.canonicalEvents.length, 0);
  assert.equal(second.result.systemStatus, "no-current-provider-data");
});

test("per-provider status machine holds for arbitrary upstream outcomes", async () => {
  await fc.assert(
    fc.asyncProperty(runArb, stepArb, hoursArb, async (outcomes, step, hours) => {
      const { expected, result, contacted } = await runOnce(outcomes, step, hours);

      // 1. exactly one status entry and one result per enabled provider
      assert.deepEqual(Object.keys(result.sourceStatus).sort(), enabledIds);
      assert.deepEqual(result.providerResults.map((item) => item.providerId).sort(), enabledIds);

      // 2. controlled providers follow the model, independently of each other
      for (const id of CONTROLLED) {
        const status = result.sourceStatus[id];
        assert.equal(status.status, expected[id].status, `${id} status for ${JSON.stringify(outcomes[id])}`);
        assert.equal(status.ok, expected[id].status === "healthy" || expected[id].status === "degraded");
        assert.equal(status.count, expected[id].ids.length);
        assert.equal(status.cached, expected[id].cached, `${id} cached`);
        assert.equal(status.stale, expected[id].stale, `${id} stale`);
        assert.equal(contacted.has(HOSTS[id]), expected[id].asked, `${id} contacted ${step} ms later with a window of ${hours} hours`);
      }

      // 3. events are exactly the union of the model's per-provider records
      const expectedIds = CONTROLLED.flatMap((id) => expected[id].ids).sort();
      assert.deepEqual(result.canonicalEvents.map((event) => event.id).sort(), expectedIds);
      assert.deepEqual(result.events.map((event) => event.id).sort(), expectedIds);

      // 4. systemStatus is a function of (status multiset, event count)
      const statuses = Object.values(result.sourceStatus).map((entry) => entry.status);
      assert.ok(!statuses.every((status) => status === "unavailable"));
      const key = `${[...statuses].sort().join(",")}|${result.canonicalEvents.length}`;
      const seen = systemStatusByKey.get(key);
      if (seen !== undefined) assert.equal(result.systemStatus, seen, `systemStatus differs for ${key}`);
      systemStatusByKey.set(key, result.systemStatus);
      assert.equal(result.systemStatus, expectedSystemStatus(expected, statuses, result.canonicalEvents.length));

      // 5. status literals stay inside the known set
      for (const [id, entry] of Object.entries(result.sourceStatus)) {
        assert.ok(PROVIDER_STATUSES.has(entry.status), `${id} has unknown status ${entry.status}`);
      }
    }),
    { examples: EVERY_STATE, numRuns: EVERY_STATE.length + 18 },
  );
});

/** NWS clock fields: a valid ISO time, a junk string, a blank, or absent. */
const nwsClockArb = fc.oneof(
  fc.date({ min: new Date("2020-01-01T00:00:00Z"), max: new Date("2030-01-01T00:00:00Z"), noInvalidDate: true }).map((date) => date.toISOString()),
  fc.constantFrom("not-a-date", "2026-13-45T99:99:99Z", "soon", " "),
  fc.constant(undefined),
);

test("NWS never turns an invalid alert clock into a time", async () => {
  await fc.assert(
    fc.property(nwsClockArb, nwsClockArb, nwsClockArb, (onset, effective, sent) => {
      const feature = {
        id: "https://api.weather.gov/alerts/golden-clock", type: "Feature", geometry: { type: "Point", coordinates: [-90, 35] },
        properties: { id: "golden-clock", event: "Flood Warning", headline: "Golden clock", severity: "Moderate", onset, effective, sent },
      };
      const { event } = normalizeNwsAlert(feature, new Date("2026-12-07T00:00:00Z"));
      assert.ok(event, "a valid alert with bad clocks is kept, its clocks nulled");
      /** @param {...unknown} values */
      const firstValid = (...values) => {
        const found = values.find((value) => timestampMs(value) !== null);
        return found === undefined ? null : new Date(/** @type {string} */ (found)).toISOString();
      };
      // An invalid onset is treated as absent: the next reported clock is used, never an invented one.
      assert.equal(event.startedAt, firstValid(onset, effective, sent));
      assert.equal(event.updatedAt, firstValid(sent, effective));
      const onsetDetail = event.metadata.details.Onset;
      assert.equal(onsetDetail, timestampMs(onset) === null ? "Not reported" : onset);
    }),
    { numRuns: 200 },
  );
});
