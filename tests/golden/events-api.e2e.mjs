// Golden path: events-api ("Events feed API").
// One GET /api/events request goes through all three production runtimes:
//   - the Netlify function default export (also served at /.netlify/functions/events)
//   - the Cloudflare Worker `fetch` handler in src/worker.js
//   - the Cloudflare Pages function `onRequest` in functions/api/events.js
// Upstream is hermetic (tests/golden/lib/upstream.mjs): USGS returns one Japan
// quake, every other host returns a fast 503 whose body carries a sentinel that
// must never reach the API payload.
// Run: node tests/golden/events-api.e2e.mjs

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { installUpstream, usgsQuake } from "./lib/upstream.mjs";
import netlifyEvents from "../../netlify/functions/events.mjs";
import worker from "../../src/worker.js";
import { onRequest as pagesEvents } from "../../functions/api/events.js";
import { resetSourceAnswersForTests } from "../../src/data/providers/orchestrator.js";
import { EVENT_PROVIDERS } from "../../src/data/providers/registry.js";
import { countryForEvent } from "../../src/data/countries.js";

/** @typedef {"netlify" | "worker" | "pages"} RuntimeKind */
/** @typedef {{ kind: RuntimeKind, call: (request: Request) => Promise<Response> }} Runtime */
/** @typedef {{ kind: RuntimeKind, response: Response, text: string, body: Record<string, any> }} Captured */

const EVENTS_URL = "https://local.test/api/events?hours=24&country=JPN";
const SENTINEL = "GOLDEN-UPSTREAM-SENTINEL-7f3c";
const CONTRACT_FIELDS = [
  "events", "canonicalEvents", "generatedAt", "filters", "sources", "sourceStatus",
  "sourceRegistry", "providerSourceRegistry", "domainSourceStatus", "providerResults",
  "systemStatus", "mode", "errors", "changeCursor",
];

/** Worker env: assets binding only; no stored-USGS, no credentials. */
const workerEnv = { ASSETS: { fetch: async () => new Response("asset") } };

/**
 * The worker copies its env into a replacement `globalThis.process` object.
 * Restore the real one after each call so the test runner keeps its process.
 * @param {Request} request
 */
async function callWorker(request) {
  const realProcess = globalThis.process;
  try {
    return await worker.fetch(request, workerEnv);
  } finally {
    globalThis.process = realProcess;
  }
}

/**
 * The Pages function installs its env the same way as the worker.
 * @param {Request} request
 * @param {Record<string, string>} [env]
 */
async function callPages(request, env = {}) {
  const realProcess = globalThis.process;
  try {
    return await pagesEvents({ request, env });
  } finally {
    globalThis.process = realProcess;
  }
}

/** @type {Runtime[]} */
const RUNTIMES = [
  { kind: "netlify", call: (request) => netlifyEvents(request) },
  { kind: "worker", call: callWorker },
  { kind: "pages", call: (request) => callPages(request) },
];

const now = Date.now();
/** @type {ReturnType<typeof installUpstream>} */
let upstream;
/** @type {Map<RuntimeKind, Captured>} */
const captured = new Map();

before(async () => {
  upstream = installUpstream([
    (url) => (url.hostname === "earthquake.usgs.gov" ? Response.json(usgsQuake(now)) : undefined),
    (url) => new Response(`upstream failure ${SENTINEL} at ${url.hostname}`, { status: 503 }),
  ]);
  const request = new Request(EVENTS_URL, { headers: { "x-forwarded-for": "198.51.100.71", "cf-connecting-ip": "198.51.100.71" } });
  for (const runtime of RUNTIMES) {
    // Each host is its own server: it has to reach the sources itself, not use what the last one kept.
    resetSourceAnswersForTests();
    const asked = upstream.calls.length;
    const response = await runtime.call(request);
    const text = await response.text();
    assert.ok(upstream.calls.slice(asked).some((call) => call.host === "earthquake.usgs.gov"), `${runtime.kind} did not ask USGS`);
    captured.set(runtime.kind, { kind: runtime.kind, response, text, body: JSON.parse(text) });
  }
});

after(() => upstream.restore());

/** @param {RuntimeKind} kind */
function result(kind) {
  const value = captured.get(kind);
  assert.ok(value, `${kind} response captured`);
  return value;
}

for (const { kind } of RUNTIMES) {
  test(`${kind}: GET /api/events returns the contract envelope`, () => {
    const { response, body } = result(kind);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") || "", /^application\/json/);
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
    for (const field of CONTRACT_FIELDS) assert.ok(Object.hasOwn(body, field), `${kind} missing ${field}`);
    assert.ok(Array.isArray(body.events));
    assert.ok(Array.isArray(body.canonicalEvents));
    assert.equal(typeof body.generatedAt, "number");
    assert.equal(body.filters.country, "JPN");
    assert.equal(body.hours, 24);
    assert.equal(body.changeCursor, null);
  });

  test(`${kind}: healthy USGS quake is returned for JPN`, () => {
    const { body } = result(kind);
    assert.equal(body.sourceStatus.usgs.ok, true);
    assert.equal(body.sourceStatus.usgs.status, "healthy");
    const quake = body.canonicalEvents.find((/** @type {any} */ event) => event.id === "usgs:golden-quake-1");
    assert.ok(quake, "golden quake present in canonicalEvents");
    assert.equal(countryForEvent(quake)?.iso3, "JPN");
    assert.ok(body.events.some((/** @type {any} */ event) => event.id === "usgs:golden-quake-1"));
    assert.ok(body.sources.includes(EVENT_PROVIDERS.find((provider) => provider.id === "usgs")?.name));
  });

  test(`${kind}: failing providers stay in sourceStatus as not-ok`, () => {
    const { body } = result(kind);
    for (const provider of EVENT_PROVIDERS.filter((item) => item.enabled !== false)) {
      assert.ok(Object.hasOwn(body.sourceStatus, provider.id), `${kind} sourceStatus lost ${provider.id}`);
    }
    assert.equal(body.sourceStatus.eonet.ok, false);
    assert.equal(body.sourceStatus.eonet.status, "unavailable");
    assert.ok(body.providerResults.some((/** @type {any} */ item) => item.providerId === "eonet" && item.status === "unavailable"));
    assert.ok(body.errors.some((/** @type {string} */ message) => message.startsWith("eonet:")));
    assert.equal(body.systemStatus, "partial-data");
  });

  test(`${kind}: upstream response bodies never leak into the payload`, () => {
    const { text } = result(kind);
    assert.ok(!text.includes(SENTINEL), `${kind} payload contains upstream body text`);
  });

  test(`${kind}: OPTIONS is 204 with a null body and CORS headers`, async () => {
    const runtime = RUNTIMES.find((item) => item.kind === kind);
    assert.ok(runtime);
    const preflight = await runtime.call(new Request(EVENTS_URL, { method: "OPTIONS", headers: { "x-forwarded-for": "198.51.100.73", "cf-connecting-ip": "198.51.100.73" } }));
    assert.equal(preflight.status, 204);
    assert.equal(preflight.body, null);
    assert.equal(await preflight.text(), "");
    assert.equal(preflight.headers.get("access-control-allow-origin"), "*");
    assert.match(preflight.headers.get("access-control-allow-methods") || "", /\bGET\b/);
    assert.match(preflight.headers.get("access-control-allow-methods") || "", /\bOPTIONS\b/);
  });

  test(`${kind}: POST is 405 JSON`, async () => {
    const runtime = RUNTIMES.find((item) => item.kind === kind);
    assert.ok(runtime);
    const post = await runtime.call(new Request(EVENTS_URL, { method: "POST", headers: { "x-forwarded-for": "198.51.100.72", "cf-connecting-ip": "198.51.100.72" } }));
    assert.equal(post.status, 405);
    assert.match(post.headers.get("content-type") || "", /^application\/json/);
    assert.equal((await post.json()).error, "method-not-allowed");
  });
}

test("Netlify, Worker and Pages agree on top-level keys and event ids", () => {
  const netlify = result("netlify").body;
  const cf = result("worker").body;
  const pages = result("pages").body;
  assert.deepEqual(Object.keys(cf).sort(), Object.keys(netlify).sort());
  assert.deepEqual(Object.keys(pages).sort(), Object.keys(netlify).sort());
  /** @param {any[]} events */
  const ids = (events) => events.map((event) => event.id).sort();
  assert.deepEqual(ids(cf.canonicalEvents), ids(netlify.canonicalEvents));
  assert.deepEqual(ids(cf.events), ids(netlify.events));
  assert.deepEqual(ids(pages.canonicalEvents), ids(netlify.canonicalEvents));
  assert.equal(netlify.mode, "partial-netlify-function");
  assert.equal(cf.mode, "partial-cloudflare-workers");
  assert.equal(pages.mode, "partial-cloudflare-pages-function");
});

test("pages: over the rate limit is JSON 429 with Retry-After, like the Worker", async () => {
  const env = { API_RATE_LIMIT_REQUESTS: "1", API_RATE_LIMIT_WINDOW_SECONDS: "60" };
  const headers = { "x-forwarded-for": "198.51.100.74", "cf-connecting-ip": "198.51.100.74" };
  const first = await callPages(new Request(EVENTS_URL, { method: "POST", headers }), env);
  assert.equal(first.status, 405);
  const limited = await callPages(new Request(EVENTS_URL, { method: "POST", headers }), env);
  assert.equal(limited.status, 429);
  assert.match(limited.headers.get("content-type") || "", /^application\/json/);
  assert.ok(Number(limited.headers.get("retry-after")) >= 1);
  assert.equal((await limited.json()).error, "rate-limited");
});

test("pages: a declared body over the limit is JSON 413, like the Worker", async () => {
  const headers = { "x-forwarded-for": "198.51.100.75", "cf-connecting-ip": "198.51.100.75", "content-length": "20000" };
  const tooLarge = await callPages(new Request(EVENTS_URL, { method: "POST", headers }));
  assert.equal(tooLarge.status, 413);
  assert.match(tooLarge.headers.get("content-type") || "", /^application\/json/);
  assert.equal((await tooLarge.json()).error, "payload-too-large");
});

test("upstream stayed hermetic: only stubbed hosts were contacted", () => {
  assert.ok(upstream.calls.some((call) => call.host === "earthquake.usgs.gov"));
  assert.ok(upstream.calls.some((call) => call.host === "eonet.gsfc.nasa.gov"));
});
