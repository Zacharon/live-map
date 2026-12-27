// One source that does not answer must not make every visitor wait for it.
//
// Time is simulated: a source that hangs is given up after 7.5 s, and none of these tests waits for that.
// Blind spots: how many server instances a host runs (each finds out for itself), and an answer that is
// slow but arrives, which is waited for as before.
import test, { afterEach, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { EVENT_PROVIDERS } from "../src/data/providers/registry.js";
import { SLOW_SOURCE_PAUSE_MS, orchestrateProviders, resetSourceAnswersForTests } from "../src/data/providers/orchestrator.js";

const START = Date.UTC(2026, 11, 27, 18);
const realFetch = globalThis.fetch;
/** What NASA EONET does: "hangs", "breaks" (an error at once), "answers", or "hangs on a month". */
let eonet;
let usgsHangs;
let asked;

const isEonet = (url) => new URL(String(url)).hostname === "eonet.gsfc.nasa.gov";
const fire = { id: "EONET_1", title: "Wildfire - Test", categories: [{ id: "wildfires", title: "Wildfires" }], sources: [{ id: "X", url: "https://example.gov/1" }], geometry: [{ type: "Point", coordinates: [10, 10], date: new Date(START - 3600000).toISOString() }] };
const quake = { id: "a", type: "Feature", geometry: { type: "Point", coordinates: [140, 35, 10] }, properties: { mag: 6, time: START - 60000, updated: START - 60000, status: "reviewed", place: "Test", title: "M 6.0 - Test" } };

beforeEach(() => {
  resetSourceAnswersForTests();
  mock.timers.enable({ apis: ["Date", "setTimeout"], now: START });
  eonet = "hangs";
  usgsHangs = false;
  asked = 0;
  globalThis.fetch = (url, { signal } = {}) => {
    const never = () => new Promise((resolve, reject) => { signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true }); });
    if (new URL(String(url)).hostname === "earthquake.usgs.gov") return usgsHangs ? never() : Promise.resolve(Response.json({ type: "FeatureCollection", features: [quake] }));
    if (!isEonet(url)) return Promise.reject(Error(`unexpected request to ${url}`));
    asked += 1;
    if (eonet === "answers" || (eonet === "hangs on a month" && !String(url).includes("days=30"))) return Promise.resolve(Response.json({ events: [fire] }));
    if (eonet === "breaks") return Promise.resolve(new Response("down", { status: 503 }));
    return never();
  };
});
afterEach(() => {
  mock.timers.reset();
  globalThis.fetch = realFetch;
});

// Only USGS and EONET are asked. The others are given, so that their own retries do not blur the waiting time.
const providerResultsOverride = EVENT_PROVIDERS.filter((provider) => !["usgs", "eonet"].includes(provider.id))
  .map((provider) => ({ providerId: provider.id, status: "disabled", events: [], recordCount: 0, rejectedCount: 0, requestAttempted: false }));
const providerCache = { async get() { return null; }, async set() {} };
const feedFor = (options = {}) => orchestrateProviders({ hours: 168, env: {}, providerCache, providerResultsOverride, ...options });

/** Lets everything run that does not wait for a timer. */
async function settle() {
  for (let turn = 0; turn < 400; turn += 1) await new Promise((resolve) => { setImmediate(resolve); });
}

/** One visit. `waited` is how long it took in simulated time; the clock only moves when nothing else is left to do. */
async function visit(options = {}) {
  const from = Date.now();
  let done = null;
  const work = feedFor(options).then((feed) => { done = { waited: Date.now() - from, feed, eonet: feed.sourceStatus.eonet }; });
  await settle();
  while (!done && Date.now() - from < 20_000) {
    mock.timers.tick(100);
    await settle();
  }
  await work;
  return done;
}

test("the first visitor waits for a source that hangs, the next ones for a minute do not", async () => {
  const first = await visit();
  assert.ok(first.waited >= 7000, `it was given up after ${first.waited} ms`);
  assert.equal(first.eonet.status, "unavailable");
  assert.equal(first.feed.sourceStatus.usgs.ok, true);
  assert.equal(asked, 1);

  for (const seconds of [1, 20, 30]) {
    mock.timers.tick(seconds * 1000);
    const next = await visit();
    assert.equal(next.waited, 0, "nobody waits for it again");
    assert.equal(next.eonet.status, "unavailable", "it is still shown as down");
    assert.equal(next.eonet.message, first.eonet.message);
    assert.equal(next.eonet.lastAttemptedAt, first.eonet.lastAttemptedAt, "the time shown is when it was really asked");
    assert.equal(next.feed.systemStatus, first.feed.systemStatus);
    assert.deepEqual(next.feed.errors, first.feed.errors);
  }
  assert.equal(asked, 1);
});

test("after the minute one visitor asks again, and those who arrive meanwhile do not wait", async () => {
  await visit();
  mock.timers.setTime(START + SLOW_SOURCE_PAUSE_MS);
  const asking = visit();
  await settle();
  assert.equal(asked, 2, "asked once more");
  let quick = null;
  const meanwhile = feedFor().then((feed) => { quick = feed; });
  await settle();
  assert.equal(quick?.sourceStatus.eonet.status, "unavailable", "the second visitor has its answer while the first still waits");
  assert.equal(asked, 2);
  await meanwhile;
  assert.ok((await asking).waited >= 7000);
  assert.equal((await visit()).waited, 0, "still down: the pause starts again");
  assert.equal(asked, 2);
});

test("a source that comes back is shown at once when it is asked again", async () => {
  await visit();
  eonet = "answers";
  mock.timers.setTime(START + SLOW_SOURCE_PAUSE_MS);
  const back = await visit();
  assert.equal(back.eonet.status, "healthy");
  assert.equal(back.eonet.count, 1);
  // The old failure is over, also when the source has to be asked again soon: it breaks for another window.
  eonet = "breaks";
  await visit({ hours: 24 });
  eonet = "answers";
  const before = asked;
  assert.equal((await visit()).eonet.status, "healthy");
  assert.equal(asked, before + 1);
});

test("the last good reports stay, marked old, without waiting", async () => {
  eonet = "answers";
  await visit();
  eonet = "hangs";
  mock.timers.setTime(START + 3 * 60_000);
  assert.ok((await visit()).waited >= 7000);
  const next = await visit();
  assert.equal(next.waited, 0);
  assert.equal(next.eonet.status, "degraded");
  assert.equal(next.eonet.stale, true);
  assert.equal(next.eonet.count, 1);
  assert.equal(next.eonet.lastSuccessfulAt, new Date(START).toISOString());
  assert.ok(next.feed.events.some((event) => event.provider === "eonet"));
});

test("a source that fails fast is asked again by the next visitor", async () => {
  eonet = "breaks";
  await visit();
  const before = asked;
  eonet = "answers";
  assert.equal((await visit()).eonet.status, "healthy");
  assert.equal(asked, before + 1);
});

test("a fast failure after a slow one ends the pause", async () => {
  await visit();
  eonet = "breaks";
  mock.timers.setTime(START + SLOW_SOURCE_PAUSE_MS);
  await visit();
  eonet = "answers";
  assert.equal((await visit()).eonet.status, "healthy");
});

test("a visit that had little time left says nothing about the source", async () => {
  // 4 s: what is left when the stored read has used all the time it may use.
  for (const deadlineMs of [1000, 4000]) {
    eonet = "hangs";
    assert.equal((await visit({ deadlineMs })).eonet.status, "unavailable");
    const before = asked;
    await visit({ deadlineMs });
    assert.equal(asked, before + 1, "the source never had a fair chance");
  }
});

test("a source that hangs on a month still answers for a day", async () => {
  eonet = "hangs on a month";
  assert.ok((await visit({ hours: 720 })).waited >= 7000);
  assert.equal((await visit({ hours: 24 })).eonet.status, "healthy");
  const before = asked;
  const month = await visit({ hours: 720 });
  assert.equal(month.waited, 0, "the month is still paused after the day was answered");
  assert.equal(month.eonet.stale, true);
  assert.equal(asked, before);
});

test("a source that ignores the window is paused once for all windows", async () => {
  eonet = "answers";
  usgsHangs = true;
  assert.ok((await visit({ hours: 720 })).waited >= 7000);
  const day = await visit({ hours: 24 });
  assert.equal(day.waited, 0);
  assert.equal(day.feed.sourceStatus.usgs.status, "unavailable");
});

test("a slow failure does not overrule a newer good answer", async () => {
  const slow = visit();
  await settle();
  mock.timers.tick(1000);
  eonet = "answers";
  let newer = null;
  const quick = feedFor().then((feed) => { newer = feed; });
  await settle();
  await quick;
  assert.equal(newer.sourceStatus.eonet.status, "healthy");
  await slow;
  assert.equal((await visit()).eonet.status, "healthy");
});
