// How much of one source's answer does the server read? Every read stops at a limit, a source that sends
// more counts as failed, and its last good reports stay.
// Blind spots: the last test reads the code for the usual ways to take a whole body, not for every possible
// one, and only in src/data/providers. src/api has its own readers.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SOURCE_LIMIT_BYTES, readSourceText } from "../src/data/providers/source-body.js";
import { orchestrateProviders, resetSourceAnswersForTests } from "../src/data/providers/orchestrator.js";
import { fetchOpenSkyAircraft } from "../src/data/providers/opensky.js";
import { fetchReliefWebEvents } from "../src/data/providers/reliefweb.js";
import { fetchFirmsEvents } from "../src/data/providers/firms.js";
import { fetchOfficialFeedEvents } from "../src/data/providers/rss-feed.js";
import { OFFICIAL_FEED_REGISTRY } from "../src/data/providers/feed-registry.js";

const MB = 1024 * 1024;
const NOW = Date.UTC(2026, 11, 27, 12);

/** A body that sends one MB of spaces at a time and never ends by itself. It counts what was taken. */
function endless(first = "") {
  const seen = { megabytes: 0, cancelled: false };
  const body = new ReadableStream({
    pull(controller) {
      seen.megabytes += 1;
      if (seen.megabytes > 200) throw Error("read far past every limit");
      controller.enqueue(seen.megabytes === 1 && first ? new TextEncoder().encode(first) : new Uint8Array(MB).fill(32));
    },
    cancel() { seen.cancelled = true; },
  }, { highWaterMark: 0 });
  return { response: () => new Response(body, { status: 200 }), seen };
}

async function withFetch(answer, work) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push(String(url)); return answer(new URL(String(url)), init); };
  try { return await work(calls); } finally { globalThis.fetch = real; }
}

function stoppedInTime(seen, limit = SOURCE_LIMIT_BYTES) {
  assert.equal(seen.cancelled, true, "the rest is refused");
  assert.ok(seen.megabytes <= limit / MB + 1, `${seen.megabytes} MB were read`);
}

test("a body is read up to the limit and not past it", async () => {
  assert.equal(await readSourceText(new Response("x".repeat(10)), "S", 10), "x".repeat(10));
  await assert.rejects(readSourceText(new Response("x".repeat(11)), "S", 10), /S sent more than its byte limit/);
  await assert.rejects(readSourceText(new Response("é".repeat(6)), "S", 11), /byte limit/, "bytes count, not letters");
  assert.equal(await readSourceText(new Response(null), "S", 10), "");

  const euro = new TextEncoder().encode("€");
  const halves = new ReadableStream({ start(c) { c.enqueue(euro.slice(0, 1)); c.enqueue(euro.slice(1)); c.close(); } });
  assert.equal(await readSourceText(new Response(halves), "S", 10), "€", "a letter cut in two arrives whole");

  const announced = endless();
  await assert.rejects(readSourceText(new Response(announced.response().body, { headers: { "content-length": "11" } }), "S", 10), /byte limit/);
  assert.deepEqual(announced.seen, { megabytes: 0, cancelled: true }, "an announced length over the limit is not read at all");
});

test("a source that never stops sending fails once, and its last good reports stay", async (t) => {
  t.after(resetSourceAnswersForTests);
  resetSourceAnswersForTests();
  const quake = { type: "Feature", id: "a1", geometry: { type: "Point", coordinates: [1, 2, 3] }, properties: { mag: 5, place: "Testville", time: NOW - 3600000, updated: NOW - 3500000, url: "https://earthquake.usgs.gov/earthquakes/eventpage/a1", title: "M 5.0 - Testville", type: "earthquake", status: "reviewed" } };
  let flood = null;
  const answer = (url) => {
    if (url.hostname !== "earthquake.usgs.gov") return new Response("off", { status: 503 });
    return flood ? flood.response() : Response.json({ type: "FeatureCollection", metadata: { generated: NOW }, features: [quake] });
  };
  const usgs = async (now) => (await orchestrateProviders({ now, hours: 168, env: {} })).providerResults.find((result) => result.providerId === "usgs");

  await withFetch(answer, async (calls) => {
    assert.equal((await usgs(NOW)).events.length, 1);
    flood = endless();
    calls.length = 0;
    const result = await usgs(NOW + 3600000);
    stoppedInTime(flood.seen);
    assert.equal(calls.filter((url) => url.includes("earthquake.usgs.gov")).length, 1, "a second try would download it all again");
    assert.equal(result.status, "degraded");
    assert.equal(result.stale, true);
    assert.equal(result.events.length, 1);
    assert.match(result.errorMessage, /USGS sent more than its byte limit/);
  });
});

test("EONET's second address is not tried after an answer that is too large", async (t) => {
  t.after(resetSourceAnswersForTests);
  resetSourceAnswersForTests();
  const flood = endless();
  await withFetch((url) => (url.hostname === "eonet.gsfc.nasa.gov" ? flood.response() : new Response("off", { status: 503 })), async (calls) => {
    const result = (await orchestrateProviders({ now: NOW, hours: 168, env: {} })).providerResults.find((row) => row.providerId === "eonet");
    assert.match(result.errorMessage, /NASA EONET sent more than its byte limit/);
    assert.equal(calls.filter((url) => url.includes("eonet.gsfc.nasa.gov")).length, 1);
  });
});

test("the sources with their own request stop as well", async () => {
  let flood = endless();
  await withFetch(() => flood.response(), async () => {
    await assert.rejects(fetchReliefWebEvents({ now: NOW, hours: 72, env: { RELIEFWEB_APPNAME: "test" } }), /ReliefWeb sent more than its byte limit/);
    stoppedInTime(flood.seen);
    flood = endless("latitude,longitude\n");
    await assert.rejects(fetchFirmsEvents({ now: NOW, env: { NASA_FIRMS_MAP_KEY: "test" } }), /NASA FIRMS sent more than its byte limit/);
    stoppedInTime(flood.seen, 32 * MB);
  });
});

test("OpenSky: the size and the time limit both cover the body", async (t) => {
  const names = { OPENSKY_ENABLED: "true", OPENSKY_OPERATIONAL_LICENSE_CONFIRMED: "true", OPENSKY_CLIENT_ID: "test", OPENSKY_CLIENT_SECRET: "test" };
  const before = Object.fromEntries(Object.keys(names).map((name) => [name, process.env[name]]));
  Object.assign(process.env, names);
  t.after(() => { for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value; });
  const bbox = { south: 50, west: 0, north: 51, east: 1 };
  const ask = (states, token, now) => fetchOpenSkyAircraft({ bbox, now, timeoutMs: 200, fetchImpl: async (url, init) => (new URL(String(url)).hostname.startsWith("auth.") ? token(init) : states(init)) });
  const goodToken = () => Response.json({ access_token: "t", expires_in: 1 });

  const bigToken = endless();
  assert.equal((await ask(() => Response.json({ states: [] }), bigToken.response, NOW)).status.status, "provider-unavailable");
  stoppedInTime(bigToken.seen, MB);

  const bigStates = endless();
  assert.equal((await ask(bigStates.response, goodToken, NOW + 1e6)).status.status, "provider-unavailable");
  stoppedInTime(bigStates.seen);

  // The headers arrive, the rest never does.
  const stalled = ({ signal }) => new Response(new ReadableStream({ start(controller) { signal.addEventListener("abort", () => controller.error(signal.reason)); } }));
  const slow = await Promise.race([ask(stalled, goodToken, NOW + 2e6), new Promise((resolve) => { setTimeout(() => resolve("still waiting"), 5000).unref(); })]);
  assert.equal(slow?.status?.status, "provider-unavailable");
});

test("CISA's advisories are larger than the usual feed limit, and arrive", async () => {
  const cisa = OFFICIAL_FEED_REGISTRY.find((feed) => feed.id === "cisa-advisories");
  const other = { ...OFFICIAL_FEED_REGISTRY.find((feed) => feed.id === "sec-press-releases") };
  const threeMegabytes = `<rss><channel><item><title>Advisory</title><link>https://www.cisa.gov/a</link><pubDate>Wed, 23 Dec 2026 12:00:00 +0000</pubDate></item></channel></rss>${" ".repeat(3 * MB)}`;
  const load = (feed) => withFetch(() => new Response(threeMegabytes), () => fetchOfficialFeedEvents({ now: NOW, env: {}, feedRegistry: [feed], provider: { id: "official-rss", timeoutMs: 5000 } }));
  assert.equal((await load(cisa)).events.length, 1);
  await assert.rejects(load(other), /unavailable/, "the other feeds keep the smaller limit");
  const flood = endless();
  await withFetch(flood.response, () => assert.rejects(fetchOfficialFeedEvents({ now: NOW, env: {}, feedRegistry: [cisa], provider: { id: "official-rss", timeoutMs: 5000 } })));
  stoppedInTime(flood.seen, cisa.maxBytes);
});

const WHOLE_BODY = /\b\w*(?:response|answer|reply|res)\w*\s*\.\s*(?:json|text|arrayBuffer|blob|bytes)\s*\(/i;

test("no source adapter takes a whole body without a limit", () => {
  assert.match("const data = await response.json();", WHOLE_BODY);
  assert.match("text = await tokenResponse\r\n  .text()", WHOLE_BODY);
  assert.doesNotMatch("data = JSON.parse(await readSourceText(response, name));", WHOLE_BODY);
  assert.doesNotMatch("return Response.json", WHOLE_BODY);
  const folder = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/data/providers");
  const files = fs.readdirSync(folder).filter((file) => file.endsWith(".js"));
  assert.ok(files.length > 20, `only ${files.length} files were read`);
  assert.deepEqual(files.filter((file) => WHOLE_BODY.test(fs.readFileSync(path.join(folder, file), "utf8"))), []);
});
