// Model and property tests for the moving-objects request budget and query boundary.
// Fake clocks only; every upstream is a local stub.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import * as fc from "fast-check";
import { createRequestCoordinator } from "../../src/moving-objects/request-coordinator.js";
import { fetchBoundedPublicJson } from "../../src/data/providers/public-tracking-fetch.js";
import { fetchAdsbLolAircraft } from "../../src/data/providers/adsb-lol.js";
import { fetchDigitrafficVessels } from "../../src/data/providers/digitraffic.js";
import { fetchOpenSkyAircraft } from "../../src/data/providers/opensky.js";
import { validateBbox } from "../../src/moving-objects/schema.js";
import { installUpstream } from "./lib/upstream.mjs";

/**
 * @typedef {{ kind: "request", key: string }
 *   | { kind: "settle", key: string }
 *   | { kind: "advance", ms: number }} CoordinatorStep
 * @typedef {{ kind: "loaded" } | { kind: "shared" } | { kind: "limited" }} Outcome
 */

const NUM_RUNS = 150;

test("coordinator: loads match a fixed-window model, never exceed the cap, duplicates share", async () => {
  const keys = ["a", "b", "c", "d", "e", "f"];
  /** @type {fc.Arbitrary<CoordinatorStep>} */
  const step = fc.oneof(
    { weight: 6, arbitrary: fc.constantFrom(...keys).map((key) => /** @type {CoordinatorStep} */ ({ kind: "request", key })) },
    { weight: 3, arbitrary: fc.constantFrom(...keys).map((key) => /** @type {CoordinatorStep} */ ({ kind: "settle", key })) },
    { weight: 2, arbitrary: fc.integer({ min: 0, max: 40 }).map((ms) => /** @type {CoordinatorStep} */ ({ kind: "advance", ms })) },
  );
  await fc.assert(fc.asyncProperty(
    fc.integer({ min: 1, max: 5 }), fc.integer({ min: 10, max: 50 }), fc.array(step, { maxLength: 60 }),
    async (cap, windowMs, steps) => {
      let clock = 0;
      const run = createRequestCoordinator({ maxRequests: cap, windowMs, now: () => clock });
      /** @type {{ key: string, at: number }[]} */
      const loads = [];
      /** @type {Map<string, { resolve: (v: string) => void, promise: Promise<unknown> }>} */
      const live = new Map();
      // Reference model.
      let windowStart = 0, used = 0;
      /** @type {number[]} */
      const windowLoads = [0];
      for (const s of steps) {
        if (s.kind === "advance") { clock += s.ms; continue; }
        if (s.kind === "settle") {
          live.get(s.key)?.resolve(`done:${s.key}`);
          if (live.has(s.key)) { await live.get(s.key)?.promise; live.delete(s.key); }
          await new Promise((resolve) => setImmediate(resolve));
          continue;
        }
        /** @type {Outcome} */
        let expected;
        if (live.has(s.key)) expected = { kind: "shared" };
        else {
          if (clock - windowStart >= windowMs) { windowStart = clock; used = 0; windowLoads.push(0); }
          if (used >= cap) expected = { kind: "limited" };
          else { used++; windowLoads[windowLoads.length - 1]++; expected = { kind: "loaded" }; }
        }
        const before = loads.length;
        let resolveLoad = (/** @type {string} */ _v) => {};
        const promise = run(s.key, () => {
          loads.push({ key: s.key, at: clock });
          return new Promise((resolve) => { resolveLoad = resolve; });
        }, () => "limited");
        await new Promise((resolve) => setImmediate(resolve)); // load starts on a microtask
        const started = loads.length - before;
        if (expected.kind === "loaded") {
          assert.equal(started, 1);
          live.set(s.key, { resolve: resolveLoad, promise });
        } else if (expected.kind === "shared") {
          assert.equal(started, 0);
          assert.equal(promise, live.get(s.key)?.promise, "a duplicate gets the in-flight promise");
        } else {
          assert.equal(started, 0);
          assert.equal(await promise, "limited");
        }
      }
      for (const n of windowLoads) assert.ok(n <= cap, `window loads ${n} > cap ${cap}`);
      for (const { resolve } of live.values()) resolve("done");
    },
  ), { numRuns: NUM_RUNS });
});

test("public tracking fetch: one upstream read per provider per 60 s, duplicates share, cache serves repeats", async () => {
  const providers = /** @type {const} */ ({ "adsb-lol": "api.adsb.lol", "digitraffic-ais": "meri.digitraffic.fi", "nhc-current-storms": "www.nhc.noaa.gov" });
  const ids = /** @type {(keyof typeof providers)[]} */ (Object.keys(providers));
  // Module state (cache, lastAttempt) is shared; each run starts far after the last.
  let base = Date.parse("2026-12-07T00:00:00Z");
  await fc.assert(fc.asyncProperty(
    fc.array(fc.record({
      dt: fc.integer({ min: 0, max: 90_000 }),
      batch: fc.array(fc.record({ provider: fc.constantFrom(...ids), path: fc.integer({ min: 0, max: 2 }) }), { minLength: 1, maxLength: 4 }),
    }), { maxLength: 25 }),
    async (steps) => {
      base += 10_000_000;
      let now = base;
      /** @type {{ provider: string, href: string, at: number }[]} */
      const fetches = [];
      for (const { dt, batch } of steps) {
        now += dt;
        const at = now;
        const results = await Promise.allSettled(batch.map(({ provider, path }) => fetchBoundedPublicJson(`https://${providers[provider]}/golden/${path}`, {
          providerId: provider, now: at,
          fetchImpl: async (/** @type {URL} */ target) => {
            fetches.push({ provider, href: String(target), at });
            return new Response(JSON.stringify({ ok: true }));
          },
        })));
        const hrefs = fetches.filter((f) => f.at === at).map((f) => f.href);
        assert.equal(new Set(hrefs).size, hrefs.length, "duplicates in one batch share one fetch");
        for (const result of results) if (result.status === "rejected") assert.match(String(result.reason), /budget/);
      }
      for (const id of ids) {
        const times = fetches.filter((f) => f.provider === id).map((f) => f.at);
        for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] >= 60_000, `${id} fetched twice within 60 s`);
      }
    },
  ), { numRuns: NUM_RUNS });
});

test("denied activation or unusable viewport makes zero upstream calls", async () => {
  const flag = fc.option(fc.constantFrom("true", "TRUE", "True", "1", "yes", "", " true", "false"), { nil: undefined });
  const goodBox = { south: 60, west: 24, north: 60.5, east: 25, antimeridian: false };
  const badBox = fc.oneof(
    fc.constant(null),
    fc.constant({ south: 10, west: 170, north: 20, east: -170, antimeridian: true }),
    fc.constant({ south: 0, west: 0, north: 30, east: 30, antimeridian: false }),
    fc.constant({ south: 61, west: 24, north: 60, east: 25, antimeridian: false }),
    fc.constant({ south: Number.NaN, west: 24, north: 60.5, east: 25, antimeridian: false }),
  );
  let calls = 0;
  const fetchImpl = async () => { calls++; return new Response("{}"); };
  await fc.assert(fc.asyncProperty(flag, flag, flag, badBox, async (adsbOn, terms, aisOn, box) => {
    calls = 0;
    const now = Date.parse("2026-12-07T00:00:00Z");
    if (!(adsbOn === "true" && terms === "true")) {
      const r = await fetchAdsbLolAircraft({ bbox: goodBox, now, env: { ADSB_LOL_ENABLED: adsbOn, ADSB_LOL_TERMS_REVIEWED: terms }, fetchImpl });
      assert.ok(["disabled", "license-required"].includes(r.status.status));
    }
    if (aisOn !== "true") await fetchDigitrafficVessels({ bbox: goodBox, now, env: { DIGITRAFFIC_ENABLED: aisOn }, fetchImpl });
    await fetchAdsbLolAircraft({ bbox: box, now, env: { ADSB_LOL_ENABLED: "true", ADSB_LOL_TERMS_REVIEWED: "true" }, fetchImpl });
    await fetchDigitrafficVessels({ bbox: box, now, env: { DIGITRAFFIC_ENABLED: "true" }, fetchImpl });
    assert.equal(calls, 0);
  }), { numRuns: NUM_RUNS });
});

test("OpenSky: a hung upstream is aborted by the request timeout and reported unavailable", async () => {
  const saved = { ...process.env };
  Object.assign(process.env, {
    OPENSKY_ENABLED: "true", OPENSKY_OPERATIONAL_LICENSE_CONFIRMED: "true",
    OPENSKY_CLIENT_ID: "golden-fake-timeout-client", OPENSKY_CLIENT_SECRET: "golden-fake-timeout-secret",
  });
  /** @type {(AbortSignal | undefined)[]} */
  const signals = [];
  try {
    const fetchImpl = async (/** @type {URL | string} */ target, /** @type {RequestInit | undefined} */ init) => {
      signals.push(init?.signal ?? undefined);
      if (new URL(String(target)).hostname === "auth.opensky-network.org") return Response.json({ access_token: ["golden", "fake", "timeout", "token"].join("-"), expires_in: 300 });
      // Never answers; only an abort ends it.
      return new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true }));
    };
    let settled = false;
    const pending = fetchOpenSkyAircraft({ bbox: { south: 60, west: 24, north: 60.5, east: 25 }, now: Date.parse("2029-01-01T00:00:00Z"), fetchImpl, timeoutMs: 20 })
      .finally(() => { settled = true; });
    for (let i = 0; i < 50 && signals.length < 2; i++) await new Promise((resolve) => setImmediate(resolve));
    assert.ok(signals.length >= 1 && signals.every((signal) => signal instanceof AbortSignal), "every OpenSky request carries an abort signal");
    for (let i = 0; i < 200 && !settled; i++) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.ok(settled, "the hung states request was aborted");
    const result = await pending;
    assert.equal(result.status.status, "provider-unavailable");
    assert.deepEqual(result.objects, []);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});

test("validateBbox: empty or non-numeric parts are refused", () => {
  for (const bbox of ["0,,1,", ",,,", "0,0,1,", " ,0,1,1", "0,0x1,1,2"]) {
    assert.equal(validateBbox(bbox).valid, false, bbox);
  }
});

test("validateBbox: viewports over the area cap are refused", () => {
  for (const bbox of ["0,-180,2,180", "-89,0,89,3", "0,170,2,169", "0,0,10,50"]) {
    assert.equal(validateBbox(bbox).valid, false, bbox);
  }
});

test("validateBbox: ordinary local viewports stay valid", () => {
  for (const bbox of ["0,0,1,1", "40,-74,41,-73", "10,170,20,-170", "60,24,60.5,25", "1e-3,0,1,1", "-0.5,-0.5,0.5,0.5"]) {
    assert.equal(validateBbox(bbox).valid, true, bbox);
  }
});

// ---- HTTP query boundary -------------------------------------------------

Object.assign(process.env, {
  ADSB_LOL_ENABLED: "true", ADSB_LOL_TERMS_REVIEWED: "true", DIGITRAFFIC_ENABLED: "true",
  OPENSKY_ENABLED: "true", OPENSKY_OPERATIONAL_LICENSE_CONFIRMED: "true",
  OPENSKY_CLIENT_ID: "golden-fake-model-client", OPENSKY_CLIENT_SECRET: "golden-fake-model-secret",
});
const realNow = Date.now;
// Later than every clock the budget property above used: its module state is shared.
let clock = Date.parse("2028-01-01T12:00:00Z");
// The route's coordinator binds Date.now when the module loads, so stub it first.
Date.now = () => clock;
const upstream = installUpstream([
  (url) => (url.hostname === "auth.opensky-network.org" ? Response.json({ access_token: ["golden", "fake", "model", "token"].join("-"), expires_in: 300 }) : undefined),
  (url) => {
    if (url.hostname !== "opensky-network.org") return undefined;
    const p = (/** @type {string} */ k) => Number(url.searchParams.get(k));
    const t = Math.floor(clock / 1000) - 5;
    const states = Array.from({ length: 12 }, (_, i) => {
      const f = (i + 1) / 13;
      return [`0c0d${String(i).padStart(2, "0")}`, `M${i}`, "X", t, t, p("lomin") + (p("lomax") - p("lomin")) * f, p("lamin") + (p("lamax") - p("lamin")) * f, 1000, false, 100, 0, 0, null, 1000, null, false, 0, 0];
    });
    return Response.json({ time: t, states });
  },
  (url) => {
    if (url.hostname !== "api.adsb.lol") return undefined;
    const [, , , lat, lon] = url.pathname.split("/");
    const ac = Array.from({ length: 12 }, (_, i) => ({ hex: `ae${String(i).padStart(4, "0")}`, lat: Number(lat) + i * 1e-4, lon: Number(lon) + i * 1e-4, seen_pos: 1 }));
    return Response.json({ now: clock, ac });
  },
  (url) => (url.hostname === "meri.digitraffic.fi" ? Response.json({ features: [] }) : undefined),
]);
const handler = (await import("../../netlify/functions/moving-objects.mjs")).default;
after(() => { Date.now = realNow; upstream.restore(); });

/** @param {Record<string, string>} params */
async function call(params) {
  clock += 61_000; // a fresh coordinator window, provider budget and rate-limit bucket
  const before = upstream.calls.length;
  const query = new URLSearchParams(params).toString();
  const response = await handler(new Request(`http://127.0.0.1/api/moving-objects?${query}`));
  const text = await response.text();
  assert.match(response.headers.get("content-type") ?? "", /^application\/json/, query);
  return { status: response.status, body: JSON.parse(text), upstreamCalls: upstream.calls.length - before, query };
}

/** @param {{ status: number, body: any, upstreamCalls: number, query: string }} r */
function checkInvariants(r) {
  assert.ok(r.status === 200 || r.status === 400, `${r.query} -> ${r.status}`);
  if (r.status === 400) assert.equal(r.upstreamCalls, 0, `${r.query} refused but called upstream`);
  if (r.status === 200) {
    const v = r.body.data.viewport;
    for (const k of ["south", "west", "north", "east"]) assert.ok(Number.isFinite(v[k]), `${r.query} ${k}`);
    assert.ok(v.south < v.north && v.south >= -90 && v.north <= 90 && v.west >= -180 && v.east <= 180, r.query);
    assert.ok(v.area <= 400, r.query);
    assert.ok(r.body.data.data.length <= 1000);
  }
}

const decimal = (/** @type {number} */ min, /** @type {number} */ max) => fc.double({ min, max, noNaN: true, noDefaultInfinity: true }).map((n) => String(Math.round(n * 1000) / 1000));
const validBox = fc.record({ s: fc.double({ min: -89, max: 85, noNaN: true }), w: fc.double({ min: -179, max: 170, noNaN: true }), h: fc.double({ min: 0.01, max: 4, noNaN: true }), wd: fc.double({ min: 0.01, max: 8, noNaN: true }) })
  .map(({ s, w, h, wd }) => [s, w, s + h, w + wd].map((n) => String(Math.round(n * 1000) / 1000)).join(","))
  .filter((text) => { const [s, w, n, e] = text.split(",").map(Number); return s < n && w < e && n <= 90 && e <= 180; });
const junk = fc.constantFrom("NaN", "abc", "Infinity", "-Infinity", "−5", "1,5", "--1", "", " ", " 1 ", "1e2", "0x10", "-0", "1e-3", "+3", "0b1");

test("query fuzz: every answer is JSON 200/400, refusals never call upstream, accepted viewports are bounded", async () => {
  const part = fc.oneof(decimal(-200, 200), junk);
  const bbox = fc.oneof(
    fc.array(part, { minLength: 3, maxLength: 3 }).map((p) => p.join(",")),
    fc.array(part, { minLength: 4, maxLength: 4 }).map((p) => p.join(",")),
    fc.array(part, { minLength: 5, maxLength: 5 }).map((p) => p.join(",")),
    validBox,
  );
  const limit = fc.option(fc.constantFrom("0", "-1", "1.9", "1e9", "", "abc", "5", "1", "1000", "1001", "Infinity", " 7 "), { nil: undefined });
  const type = fc.option(fc.constantFrom("all", "aircraft", "vessel", "ships", "", "ALL", "aircraft "), { nil: undefined });
  let withObjects = 0;
  await fc.assert(fc.asyncProperty(bbox, limit, type, async (b, l, t) => {
    /** @type {Record<string, string>} */
    const params = { bbox: b };
    if (l !== undefined) params.limit = l;
    if (t !== undefined) params.type = t;
    const r = await call(params);
    checkInvariants(r);
    if (r.status === 200 && r.body.data.data.length) withObjects++;
    if (t !== undefined && t !== "" && !["all", "aircraft", "vessel"].includes(t)) assert.equal(r.status, 400, r.query);
    if (r.status === 200 && l !== undefined && Number.isFinite(Number(l)) && l.trim() !== "") {
      assert.ok(r.body.data.data.length <= Math.max(1, Math.trunc(Number(l))), r.query);
    }
  }), { numRuns: 300 });
  assert.ok(withObjects > 20, `only ${withObjects} fuzz runs reached provider data`);
});

test("clearly valid viewports pass; clearly invalid ones are refused", async () => {
  await fc.assert(fc.asyncProperty(validBox, async (b) => {
    const r = await call({ bbox: b });
    checkInvariants(r);
    assert.equal(r.status, 200, r.query);
  }), { numRuns: 100 });
  const invalidPart = fc.constantFrom("NaN", "abc", "Infinity", "-Infinity", "−5", "--1", "0b2");
  await fc.assert(fc.asyncProperty(validBox, fc.integer({ min: 0, max: 3 }), invalidPart, async (b, at, bad) => {
    const parts = b.split(",");
    parts[at] = bad;
    const r = await call({ bbox: parts.join(",") });
    assert.equal(r.status, 400, r.query);
    assert.equal(r.upstreamCalls, 0);
  }), { numRuns: 100 });
  for (const bbox of ["1,2,3", "1,2,3,4,5", "10,0,5,1", "-91,0,0,1", "0,-181,1,0", "0,0,91,1", "0,0,1,181", "0,,1,", "0,-180,1,180", "0,181,1,0", "0,0,1,-181", "0,1,1,1"]) {
    const r = await call({ bbox });
    assert.equal(r.status, 400, bbox);
    assert.equal(r.upstreamCalls, 0, bbox);
  }
});

test("fixed boundary cases: NYC and zero coordinates are valid; limit clamps", async () => {
  for (const bbox of ["40,-74,41,-73", "0,0,1,1", "-1,-1,0,0", "-0.5,-0.5,0.5,0.5"]) {
    const r = await call({ bbox });
    checkInvariants(r);
    assert.equal(r.status, 200, bbox);
  }
  const nyc = await call({ bbox: "40,-74,41,-73" });
  assert.ok(nyc.body.data.data.length > 5, "the stub returns more objects than the smallest limits");
  assert.equal(nyc.body.data.providerStatus["adsb-lol"].status, "live");
  for (const [limit, max] of [["0", 1], ["-1", 1], ["1.9", 1], ["1", 1], ["5", 5], ["1e9", 1000]]) {
    const r = await call({ bbox: "40,-74,41,-73", limit: String(limit) });
    assert.equal(r.status, 200);
    assert.ok(r.body.data.data.length <= Number(max), `limit=${limit}`);
  }
});
