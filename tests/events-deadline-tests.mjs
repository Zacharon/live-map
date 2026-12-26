import assert from "node:assert/strict";
import { orchestrateProviders } from "../src/data/providers/orchestrator.js";
import { fetchOfficialFeedEvents } from "../src/data/providers/rss-feed.js";
import { fetchReliefWebEvents } from "../src/data/providers/reliefweb.js";
import { createLinkedSignal } from "../src/data/providers/fetch-timeout.js";
import { createEventsResponse } from "../src/api/events-response.js";

const never = () => new Promise(() => {});
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** @param {Promise<unknown>} work @param {number} ms @param {string} label */
const within = (work, ms, label) => Promise.race([
  work,
  new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} exceeded ${ms}ms`)), ms)),
]);

/**
 * Runs work beside a plain timer for the same time. A busy computer is late for both, so `late` is what the
 * work itself adds. That keeps the limit tight without failing when the computer is slow.
 * @template T @param {number} ms @param {string} label @param {() => Promise<T>} work
 */
async function beside(ms, label, work) {
  const started = Date.now();
  const timer = sleep(ms).then(() => Date.now());
  const value = await within(work(), 5 * ms, label);
  const ended = Date.now();
  const dueAt = await timer;
  return { value, dueAt, late: ended - dueAt, elapsed: ended - started };
}

function hangUntilAbort(url, init) {
  return new Promise((resolve, reject) => {
    if (!init?.signal) {
      reject(new Error(`missing signal ${url}`));
      return;
    }
    const fail = () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
    if (init.signal.aborted) {
      fail();
      return;
    }
    init.signal.addEventListener("abort", fail, { once: true });
  });
}

const originalFetch = globalThis.fetch;
try {
  globalThis.fetch = hangUntilAbort;
  const started = Date.now();
  const result = await Promise.race([
    orchestrateProviders({
      now: Date.now(),
      hours: 168,
      deadlineMs: 250,
      env: {},
      providerCache: {
        async get(providerId) {
          if (providerId !== "usgs") return null;
          return {
            payload: [{
              id: "usgs:stale",
              provider: "usgs",
              title: "Stale quake",
              startedAt: new Date().toISOString(),
              severity: 50,
            }],
            metadata: { lastSuccessfulFetchAt: "2026-10-01T00:00:00.000Z" },
          };
        },
        async set() {},
      },
    }),
    new Promise((_, reject) => setTimeout(() => reject(new Error("orchestration exceeded the test deadline")), 1500)),
  ]);
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 1500, `orchestration took ${elapsed}ms`);
  const usgsResult = result.providerResults.find((item) => item.providerId === "usgs");
  const feedResult = result.providerResults.find((item) => item.providerId === "official-rss");
  assert.equal(result.sourceStatus.usgs.status, "degraded");
  assert.equal(result.sourceStatus.usgs.cached, true);
  assert.equal(result.sourceStatus.usgs.stale, true);
  assert.equal(usgsResult.errorCode, "timeout");
  assert.ok(result.events.some((event) => event.id === "usgs:stale"));
  assert.equal(result.sourceStatus["official-rss"].status, "unavailable");
  assert.equal(feedResult.errorCode, "timeout");
  assert.equal(result.sourceStatus.eonet.ok, false);
  assert.equal(result.systemStatus, "partial-data");
  for (const providerResult of result.providerResults) {
    assert.doesNotMatch(providerResult.errorMessage || "", /missing signal/);
  }
  console.log(`PASS events orchestration deadline returned partial sourceStatus in ${elapsed}ms`);

  let inFlight = 0;
  let maxInFlight = 0;
  globalThis.fetch = async (url, init) => {
    assert.ok(init?.signal, `feed fetch missing signal ${url}`);
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 180));
    inFlight -= 1;
    const id = String(url).includes("feed-b") ? "b" : "a";
    return new Response(
      `<rss><channel><item><title>Feed ${id}</title><link>https://example.gov/${id}</link><guid>${id}</guid><pubDate>Tue, 09 Jun 2026 00:00:00 GMT</pubDate><description>Official update</description></item></channel></rss>`,
      { status: 200, headers: { "content-type": "application/rss+xml" } },
    );
  };
  const feed = (id) => ({
    id,
    providerId: "official-rss",
    name: id,
    url: `https://example.gov/${id}.xml`,
    domain: "technology-cyber",
    category: "cyber",
    type: "cyber-advisory",
    sourceTier: "tier-1-primary-official",
    verificationState: "primary-confirmed",
    publicationPolicy: { maxDescriptionChars: 80, allowFullText: false },
  });
  const feeds = await fetchOfficialFeedEvents({
    now: Date.parse("2026-06-09T01:00:00Z"),
    provider: { id: "official-rss", name: "Official RSS", timeoutMs: 5000 },
    deadlineMs: 5000,
    feedRegistry: [feed("feed-a"), feed("feed-b")],
  });
  assert.equal(maxInFlight, 2, "both feeds are read at the same time");
  assert.equal(feeds.events.length, 2);
  console.log("PASS official feeds run in parallel");

  globalThis.fetch = hangUntilAbort;
  const reliefSignal = createLinkedSignal(undefined, 150);
  const reliefStarted = Date.now();
  const reliefError = await Promise.race([
    fetchReliefWebEvents({
      now: Date.now(),
      hours: 72,
      signal: reliefSignal.signal,
      deadlineMs: 150,
      env: { RELIEFWEB_APPNAME: "live-map-test" },
    }).then(() => new Error("ReliefWeb should have timed out"), (error) => error),
    new Promise((resolve) => setTimeout(() => resolve(new Error("ReliefWeb fetch ignored its timeout")), 1000)),
  ]);
  reliefSignal.clear();
  assert.equal(reliefError.name, "AbortError");
  assert.ok(Date.now() - reliefStarted < 1000);
  console.log("PASS ReliefWeb fetch aborts on its timeout");

  // The most that work may end after its deadline. The deadlines are long, so that a deadline spent twice
  // or a timeout that ignores the time already used is late by far more.
  const SLACK_MS = 150;

  // Bug 6: cache I/O is inside the deadline. A durable cache whose reads and
  // writes never settle must not hold the orchestration past its deadline.
  globalThis.fetch = hangUntilAbort;
  const { value: hungCache, late: hungCacheLate, elapsed: hungCacheElapsed } = await beside(900, "orchestration with a hung provider cache", () => orchestrateProviders({
    now: Date.now(),
    hours: 168,
    deadlineMs: 900,
    env: {},
    providerCache: { get: never, set: never },
  }));
  assert.ok(hungCacheLate < SLACK_MS, `hung cache held orchestration ${hungCacheLate}ms past its deadline`);
  assert.equal(hungCache.sourceStatus.eonet.ok, false);
  assert.equal(hungCache.providerResults.find((item) => item.providerId === "eonet").errorCode, "timeout");
  console.log(`PASS hung cache I/O stays inside the deadline (${hungCacheElapsed}ms)`);

  // Bug 6: the stored USGS read is inside the deadline too.
  const hungDb = { query: never };
  const { value: hungDbResponse, late: hungDbLate, elapsed: hungDbElapsed } = await beside(900, "events response with a hung stored read", () => createEventsResponse(new Request("https://local.test/api/events"), {
    env: {},
    usgsDb: hungDb,
    deadlineMs: 900,
  }));
  assert.equal(hungDbResponse.status, 200);
  const hungDbBody = await hungDbResponse.json();
  assert.equal(hungDbBody.sourceStatus.usgs.status, "unavailable");
  assert.ok(hungDbLate < SLACK_MS, `hung stored read held the response ${hungDbLate}ms past its deadline`);
  console.log(`PASS hung stored read stays inside the deadline (${hungDbElapsed}ms)`);

  // Bug 5: provider timeouts are capped at the time left, not the full deadline.
  // The request started 1500 ms before orchestration, so every upstream fetch
  // must abort by the request deadline even though each provider allows 12-20 s.
  // A timeout that ignores the time already used ends 720 ms late or more.
  const abortedAt = [];
  globalThis.fetch = (url, init) => hangUntilAbort(url, init).catch((error) => {
    abortedAt.push(Date.now());
    throw error;
  });
  const deadlineAt = Date.now() + 2400;
  await sleep(1500);
  const lateStart = await beside(deadlineAt - Date.now(), "late-started orchestration", () => orchestrateProviders({ now: Date.now(), hours: 168, deadlineMs: 2400, deadlineAt, env: {}, providerCache: { async get() { return null; }, async set() {} } }));
  assert.ok(abortedAt.length > 0, "some provider fetched upstream");
  assert.ok(Math.max(...abortedAt) <= lateStart.dueAt + SLACK_MS, `a fetch ran ${Math.max(...abortedAt) - lateStart.dueAt}ms past the request deadline`);
  assert.ok(lateStart.late < SLACK_MS, `orchestration ended ${lateStart.late}ms past the request deadline`);
  console.log(`PASS provider timeouts capped at the time left (${lateStart.elapsed}ms)`);

  // Bug 5 through the route: a slow stored read leaves less time for providers.
  abortedAt.length = 0;
  const slowDb = { async query() { await sleep(1200); throw new Error("stored read failed"); } };
  const slow = await beside(2400, "events response with a slow stored read", () => createEventsResponse(new Request("https://local.test/api/events"), {
    env: {},
    usgsDb: slowDb,
    deadlineMs: 2400,
  }));
  assert.equal(slow.value.status, 200);
  assert.ok(slow.late < SLACK_MS, `slow stored read plus providers ended ${slow.late}ms past the deadline`);
  assert.ok(Math.max(...abortedAt) <= slow.dueAt + SLACK_MS, "a provider fetch outlived the request deadline");
  console.log(`PASS stored read and providers share one deadline (${slow.elapsed}ms)`);
} finally {
  globalThis.fetch = originalFetch;
}
