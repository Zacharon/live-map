// A source's answer is used again until that source is due for its next refresh, so most visitors do not
// wait for sources that were asked a moment ago.
//
// Every period comes from src/data/providers/scheduling.js. The clock is the `now` each request passes in,
// so nothing here waits. Blind spot: how often a request reaches a server that still remembers, which
// depends on the host.
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { orchestrateProviders, resetSourceAnswersForTests, runProvider } from "../src/data/providers/orchestrator.js";
import { EVENT_PROVIDERS } from "../src/data/providers/registry.js";
import { scheduleForProvider } from "../src/data/providers/scheduling.js";

const MINUTE = 60_000;
const START = Date.UTC(2026, 11, 26, 12);
const realFetch = globalThis.fetch;
beforeEach(resetSourceAnswersForTests);
after(() => { globalThis.fetch = realFetch; });

const quake = (id, time) => ({
  id, type: "Feature", geometry: { type: "Point", coordinates: [140, 35, 10] },
  properties: { mag: 6, time, updated: time, status: "reviewed", place: "Test", title: "M 6.0 - Test" },
});
const quakes = (...features) => ({ type: "FeatureCollection", features });

/** Answers every request with `answer(url)` and lists the addresses asked for. */
function upstream(answer) {
  const asked = [];
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    const body = answer(new URL(String(url)));
    if (body instanceof Error) throw body;
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status: 200 });
  };
  return asked;
}

const source = (id) => ({ ...EVENT_PROVIDERS.find((provider) => provider.id === id), fetchAttempts: 1 });
const ask = (id, now, extra = {}) => runProvider(source(id), { now, hours: 168, env: {}, deadlineMs: 5000, ...extra });

test("Within the refresh period the kept answer is used, and after it the source is asked again", async () => {
  const period = scheduleForProvider("usgs").refreshIntervalMs;
  const asked = upstream(() => quakes(quake(`q${asked.length}`, START)));

  const first = await ask("usgs", START);
  assert.equal(asked.length, 1);
  assert.equal(first.cached, false);

  const second = await ask("usgs", START + period - 1);
  assert.equal(asked.length, 1, "asked again inside the period");
  assert.deepEqual(second.events, first.events);
  assert.equal(second.status, "healthy");
  assert.equal(second.cached, true);
  assert.equal(second.stale, false, "an answer inside its period is not old");
  assert.equal(second.fetchedAt, first.fetchedAt, "the time shown is when the source was really asked");
  assert.equal(second.lastSuccessfulAt, first.lastSuccessfulAt);
  assert.equal(second.durationMs, first.durationMs);
  assert.equal(second.nextScheduledRefreshAt, first.nextScheduledRefreshAt);
  assert.equal(Date.parse(first.nextScheduledRefreshAt) - Date.parse(first.fetchedAt), period);

  const third = await ask("usgs", START + period);
  assert.equal(asked.length, 2, "not asked when the period was over");
  assert.equal(third.cached, false);
  assert.deepEqual(third.events.map((event) => event.id), ["usgs:q2"]);
});

test("A kept answer does not renew itself", async () => {
  const period = scheduleForProvider("usgs").refreshIntervalMs;
  const asked = upstream(() => quakes(quake("q", START)));
  for (let time = 0; time < 3 * period; time += period / 4) await ask("usgs", START + time);
  assert.equal(asked.length, 3);
});

test("A quiet answer is kept like any other", async () => {
  const asked = upstream(() => quakes());
  await ask("usgs", START);
  const again = await ask("usgs", START + 1);
  assert.equal(asked.length, 1);
  assert.equal(again.events.length, 0);
  assert.equal(again.status, "healthy");
});

test("A source that fails is asked again at once, and its last good reports stay marked old", async () => {
  const period = scheduleForProvider("usgs").refreshIntervalMs;
  let down = false;
  const asked = upstream(() => (down ? new TypeError("fetch failed") : quakes(quake("q", START))));
  await ask("usgs", START);
  down = true;
  for (const wait of [0, 1, 2]) {
    const failed = await ask("usgs", START + period + wait);
    assert.equal(failed.status, "degraded");
    assert.equal(failed.stale, true);
    assert.equal(failed.events.length, 1);
  }
  assert.equal(asked.length, 4, "every request after a failure asks again");
  down = false;
  assert.equal((await ask("usgs", START + period + 3)).status, "healthy");
});

test("An answer that is missing a part is kept for the retry time, not the whole period", async () => {
  const { refreshIntervalMs, retryIntervalMs } = scheduleForProvider("gdacs");
  assert.ok(retryIntervalMs < refreshIntervalMs, "GDACS no longer shows the difference; use another source");
  let partial = true;
  const asked = upstream((url) => (partial && !url.searchParams.has("eventlist") ? "<!doctype html>" : { type: "FeatureCollection", features: [] }));
  const first = await ask("gdacs", START);
  assert.equal(first.status, "degraded");
  assert.equal(Date.parse(first.nextScheduledRefreshAt) - Date.parse(first.fetchedAt), retryIntervalMs);
  partial = false;
  const requests = asked.length;
  const kept = await ask("gdacs", START + retryIntervalMs - 1);
  assert.equal(asked.length, requests);
  assert.equal(kept.status, "degraded");
  assert.match(kept.warnings[0], /tsunami/, "the missing part is still named");
  assert.equal((await ask("gdacs", START + retryIntervalMs)).status, "healthy");
});

test("Every source that reads several lists asks again sooner when one of them did not arrive", async () => {
  const env = { FRED_API_KEY: "test", EIA_API_KEY: "test", BLUESKY_ENABLED: "true" };
  const feed = '<?xml version="1.0"?><rss version="2.0"><channel><title>Feed</title><item><title>Notice</title><link>https://example.gov/a</link></item></channel></rss>';
  const missing = new TypeError("fetch failed");
  // The first address asked never answers; the rest do. FRED and EIA report a series they could not read as a rejected record.
  const answers = {
    bluesky: [missing, { feed: [] }], "official-rss": [missing, feed],
    fred: [{ observations: [] }], eia: [{ response: { data: [] } }],
  };
  for (const [id, [first, rest = first]] of Object.entries(answers)) {
    const { refreshIntervalMs, retryIntervalMs } = scheduleForProvider(id);
    const keptMs = Math.min(refreshIntervalMs, retryIntervalMs);
    let lost = "";
    const asked = upstream((url) => {
      lost ||= url.href;
      return url.href === lost ? first : rest;
    });
    assert.equal((await ask(id, START, { env })).status, "degraded", id);
    const requests = asked.length;
    await ask(id, START + keptMs - 1, { env });
    assert.equal(asked.length, requests, `${id}: asked again too soon`);
    await ask(id, START + keptMs, { env });
    assert.ok(asked.length > requests, `${id}: kept a partial answer too long`);
  }
});

test("A failure for one time window ends the kept answer for the other", async () => {
  let down = false;
  const asked = upstream(() => (down ? new TypeError("fetch failed") : { events: [] }));
  await ask("eonet", START, { hours: 168 });
  down = true;
  assert.equal((await ask("eonet", START + 1, { hours: 24 })).stale, true);
  asked.length = 0;
  const again = await ask("eonet", START + 2, { hours: 168 });
  assert.ok(asked.length > 0, "a source known to be down was shown as working");
  assert.equal(again.stale, true);
});

test("An answer that depends on the time window is only used for that window", async () => {
  const asked = upstream((url) => (url.hostname.includes("eonet") ? { events: [] } : { type: "FeatureCollection", features: [] }));
  for (const id of ["eonet", "gdacs"]) {
    asked.length = 0;
    await ask(id, START, { hours: 24 });
    const requests = asked.length;
    await ask(id, START + 1, { hours: 24 });
    assert.equal(asked.length, requests, `${id}: same window`);
    await ask(id, START + 2, { hours: 720 });
    assert.equal(asked.length, 2 * requests, `${id}: a day of reports was shown as a month`);
  }
  asked.length = 0;
  await ask("usgs", START, { hours: 24 });
  await ask("usgs", START + 1, { hours: 720 });
  assert.equal(asked.length, 1, "USGS sends the same list for every window");
});

test("A source that is switched off shows nothing it had kept", async () => {
  upstream(() => ({ activeStorms: [] }));
  assert.equal((await ask("nhc-current-storms", START, { env: { NHC_ENABLED: "true" } })).status, "healthy");
  const off = await ask("nhc-current-storms", START + 1, { env: { NHC_ENABLED: "false" } });
  assert.equal(off.status, "disabled");
  assert.equal(off.cached, false);
});

test("Two feeds in a row are the same, and building one changes nothing that is kept", async () => {
  const asked = upstream((url) => {
    if (url.hostname === "earthquake.usgs.gov") return quakes(quake("a", START - MINUTE), quake("b", START - 2 * MINUTE));
    if (url.hostname === "eonet.gsfc.nasa.gov") return { events: [] };
    return new TypeError("fetch failed");
  });
  const freeze = (value) => {
    if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
    Object.freeze(value);
    Object.values(value).forEach(freeze);
    return value;
  };
  // The kept records themselves: a later write to one of them throws.
  freeze((await ask("usgs", START)).events);
  const providerCache = { async get() { return null; }, async set() {} };
  const feed = () => orchestrateProviders({ now: START + 1, hours: 168, env: {}, providerCache });
  const first = await feed();
  const second = await feed();
  assert.equal(first.events.length, 2);
  assert.deepEqual(second.events, first.events);
  assert.deepEqual(second.canonicalEvents, first.canonicalEvents);
  assert.equal(second.systemStatus, first.systemStatus);
  assert.equal(asked.filter((url) => url.includes("earthquake.usgs.gov")).length, 1);
});

test("A source that answered with nothing is not an outage when only its kept answer is used", async () => {
  upstream((url) => (url.hostname === "earthquake.usgs.gov" ? quakes() : new TypeError("fetch failed")));
  const providerCache = { async get() { return null; }, async set() {} };
  await ask("usgs", START);
  const feed = await orchestrateProviders({ now: START + 1, hours: 168, env: {}, providerCache });
  assert.equal(feed.sourceStatus.usgs.cached, true);
  assert.equal(feed.sourceStatus.usgs.status, "healthy");
  assert.equal(feed.systemStatus, "no-current-provider-data");
});
