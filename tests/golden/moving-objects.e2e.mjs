// Golden path: /api/moving-objects over the real Netlify handler.
// adsb-lol, digitraffic and OpenSky are switched on (OpenSky with FAKE
// credentials); every upstream is a local stub that counts calls per host.
// A fake clock steps past the 60 s per-provider budget between scenarios.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { installUpstream } from "./lib/upstream.mjs";

/** @typedef {{ south: number, west: number, north: number, east: number }} Box */
/** @typedef {{ status: number, type: string, text: string, body: any }} Reply */

const FAKE = {
  // Built at run time so the browser-side secret scan does not see a literal credential.
  clientId: ["golden", "fake", "opensky", "client", "7f3a"].join("-"),
  clientSecret: ["golden", "fake", "opensky", "secret", "9c1e"].join("-"),
  token: ["golden", "fake", "opensky", "token", "4b2d"].join("-"),
};
Object.assign(process.env, {
  ADSB_LOL_ENABLED: "true",
  ADSB_LOL_TERMS_REVIEWED: "true",
  DIGITRAFFIC_ENABLED: "true",
  OPENSKY_ENABLED: "true",
  OPENSKY_OPERATIONAL_LICENSE_CONFIRMED: "true",
  OPENSKY_CLIENT_ID: FAKE.clientId,
  OPENSKY_CLIENT_SECRET: FAKE.clientSecret,
});

const realNow = Date.now;
let clock = Date.parse("2026-12-07T12:00:00Z");
Date.now = () => clock;
const advance = () => { clock += 61_000; };

/** @type {string[]} */
const tokenBodies = [];
/** @type {string[]} */
const stateAuth = [];
/** Hosts whose stub answers 500 with a body that must never reach a client. */
const failing = new Set();
const UPSTREAM_ERROR_BODY = "golden-upstream-error-body-5e8a";
const failed = (/** @type {URL} */ url) => (failing.has(url.hostname) ? new Response(UPSTREAM_ERROR_BODY, { status: 500 }) : undefined);

/** Points spread inside a box, plus one just outside it. */
function spread(/** @type {Box} */ box, /** @type {number} */ count) {
  const points = [];
  for (let i = 0; i < count; i++) {
    const f = (i + 1) / (count + 1);
    points.push({ lat: box.south + (box.north - box.south) * f, lon: box.west + (box.east - box.west) * f });
  }
  return points;
}

const upstream = installUpstream([
  (url, init) => {
    if (url.hostname !== "auth.opensky-network.org") return undefined;
    tokenBodies.push(String(init?.body ?? ""));
    return Response.json({ access_token: FAKE.token, expires_in: 300 });
  },
  (url, init) => {
    if (url.hostname !== "opensky-network.org") return undefined;
    if (failing.has(url.hostname)) return failed(url);
    stateAuth.push(String(/** @type {Record<string, string>} */ (init?.headers ?? {}).authorization ?? ""));
    const p = (/** @type {string} */ k) => Number(url.searchParams.get(k));
    const box = { south: p("lamin"), west: p("lomin"), north: p("lamax"), east: p("lomax") };
    const t = Math.floor(clock / 1000) - 5;
    const states = spread(box, 3).map((pt, i) => [`0a0b${i}${Math.abs(Math.round(box.west)) % 10}`, `OSK${i}  `, "Finland", t, t, pt.lon, pt.lat, 9000, false, 200, 90, 0, ["private-sensor-1"], 9100, "1234", false, 0, 3]);
    return Response.json({ time: t, states });
  },
  (url) => {
    if (url.hostname !== "api.adsb.lol") return undefined;
    if (failing.has(url.hostname)) return failed(url);
    const [, , , lat, lon, nm] = url.pathname.split("/");
    const r = Number(nm) / 60 / 2; // degrees, well inside the query circle
    const c = { lat: Number(lat), lon: Number(lon) };
    const inside = spread({ south: c.lat - r, west: c.lon - r, north: c.lat + r, east: c.lon + r }, 8);
    const ac = [...inside, { lat: c.lat + Number(nm) / 60 * 0.95, lon: c.lon }].map((pt, i) => ({
      hex: `ad${String(i).padStart(4, "0")}`, flight: `ADS${i} `, lat: pt.lat, lon: pt.lon, seen_pos: 2,
      alt_geom: 30000, alt_baro: 29500, gs: 400, track: 45, type: "adsb_icao",
    }));
    return Response.json({ now: clock, ac });
  },
  (url) => {
    if (url.hostname !== "meri.digitraffic.fi") return undefined;
    const lat = Number(url.searchParams.get("latitude"));
    const lon = Number(url.searchParams.get("longitude"));
    const pts = [{ lat, lon }, { lat: lat + 0.01, lon: lon + 0.01 }, { lat: lat + 3, lon }];
    return Response.json({
      dataUpdatedTime: new Date(clock).toISOString(),
      features: pts.map((pt, i) => ({
        mmsi: 230000001 + i, type: "Feature", geometry: { type: "Point", coordinates: [pt.lon, pt.lat] },
        properties: { mmsi: 230000001 + i, sog: 10, cog: 100, heading: 100, navStat: 0, timestampExternal: clock - 5_000 },
      })),
    });
  },
]);

const handler = (await import("../../netlify/functions/moving-objects.mjs")).default;
/** @type {Reply[]} */
const replies = [];

/** @param {string} query @returns {Promise<Reply>} */
async function get(query) {
  const response = await handler(new Request(`http://127.0.0.1/api/moving-objects${query}`));
  const text = await response.text();
  const type = response.headers.get("content-type") ?? "";
  /** @type {Reply} */
  const reply = { status: response.status, type, text, body: JSON.parse(text) };
  replies.push(reply);
  return reply;
}

/** @param {string} host */
const callsTo = (host) => upstream.calls.filter((call) => call.host === host).length;
const hosts = ["api.adsb.lol", "meri.digitraffic.fi", "auth.opensky-network.org", "opensky-network.org"];
const snapshot = () => Object.fromEntries(hosts.map((host) => [host, callsTo(host)]));

/** @param {any} object @param {Box} box */
const inside = (object, box) => object.latitude >= box.south && object.latitude <= box.north && object.longitude >= box.west && object.longitude <= box.east;

after(() => { Date.now = realNow; upstream.restore(); });

test("missing bbox is a 400 JSON answer and calls no provider", async () => {
  const reply = await get("");
  assert.equal(reply.status, 400);
  assert.match(reply.type, /application\/json/);
  assert.deepEqual(reply.body.data.objects, []);
  assert.equal(reply.body.data.viewport, null);
  assert.equal(upstream.calls.length, 0);
});

test("global and oversized bboxes are refused before any provider call", async () => {
  for (const bbox of ["-90,-180,90,180", "0,0,30,30", "-60,-170,60,170"]) {
    const reply = await get(`?bbox=${bbox}`);
    assert.equal(reply.status, 400, bbox);
    assert.match(reply.type, /application\/json/);
    assert.ok(reply.body.warnings.length > 0, bbox);
  }
  assert.equal(upstream.calls.length, 0);
});

const helsinki = { south: 60, west: 24, north: 60.5, east: 25 };

test("a small viewport returns public objects at data.data, all inside it", async () => {
  const reply = await get("?bbox=60,24,60.5,25");
  assert.equal(reply.status, 200);
  assert.match(reply.type, /application\/json/);
  const objects = reply.body.data.data;
  assert.ok(Array.isArray(objects), "objects nest at data.data");
  assert.ok(objects.length > 0 && objects.length <= 500);
  for (const object of objects) assert.ok(inside(object, helsinki), `${object.id} is inside the viewport`);
  const providers = new Set(objects.map((/** @type {any} */ o) => o.providerId));
  assert.deepEqual([...providers].sort(), ["adsb-lol", "digitraffic-ais", "opensky"]);
  for (const object of objects) assert.equal(object.providerMetadata.sensors, undefined, "private provider metadata stays server-side");
  assert.equal(reply.body.data.providerStatus["adsb-lol"].status, "live");
  assert.deepEqual(snapshot(), { "api.adsb.lol": 1, "meri.digitraffic.fi": 1, "auth.opensky-network.org": 1, "opensky-network.org": 1 });
  assert.ok(tokenBodies[0].includes(FAKE.clientSecret), "the stub, not a live host, received the fake credential");
  assert.equal(stateAuth[0], `Bearer ${FAKE.token}`);
});

test("limit=5 caps the object count", async () => {
  advance();
  const reply = await get("?bbox=60,24,60.5,25&limit=5");
  assert.equal(reply.status, 200);
  const objects = reply.body.data.data;
  assert.ok(objects.length > 0 && objects.length <= 5);
  for (const object of objects) assert.ok(inside(object, helsinki));
  assert.equal(reply.body.data.truncated, true);
});

test("an antimeridian viewport is accepted and stays on its two sides", async () => {
  advance();
  const reply = await get("?bbox=10,170,20,-170");
  assert.equal(reply.status, 200);
  assert.match(reply.type, /application\/json/);
  assert.equal(reply.body.data.viewport.antimeridian, true);
  const sides = reply.body.data.data.map((/** @type {any} */ o) => Math.sign(o.longitude));
  assert.ok(sides.includes(1) && sides.includes(-1), "both halves of the split viewport are queried");
  for (const object of reply.body.data.data) {
    assert.ok(object.latitude >= 10 && object.latitude <= 20);
    assert.ok(object.longitude >= 170 || object.longitude <= -170, `${object.id} at ${object.longitude}`);
  }
});

test("identical concurrent requests share one upstream load per provider", async () => {
  advance();
  const before = snapshot();
  const all = await Promise.all(Array.from({ length: 6 }, () => get("?bbox=60.1,24.1,60.6,25.1&limit=50")));
  const afterCounts = snapshot();
  for (const reply of all) assert.equal(reply.status, 200);
  const ids = all.map((reply) => JSON.stringify(reply.body.data.data.map((/** @type {any} */ o) => o.id)));
  assert.equal(new Set(ids).size, 1, "every caller sees the same objects");
  assert.equal(afterCounts["api.adsb.lol"] - before["api.adsb.lol"], 1);
  assert.equal(afterCounts["meri.digitraffic.fi"] - before["meri.digitraffic.fi"], 1);
  assert.equal(afterCounts["opensky-network.org"] - before["opensky-network.org"], 1);
  assert.equal(afterCounts["auth.opensky-network.org"] - before["auth.opensky-network.org"], 0, "the token is reused");
});

test("an OpenSky 500 keeps the other providers' objects and reports OpenSky as failed", async () => {
  advance();
  failing.add("opensky-network.org");
  try {
    const reply = await get("?bbox=60.2,24.2,60.7,25.2");
    assert.equal(reply.status, 200);
    assert.match(reply.type, /application\/json/);
    const providers = new Set(reply.body.data.data.map((/** @type {any} */ o) => o.providerId));
    assert.deepEqual([...providers].sort(), ["adsb-lol", "digitraffic-ais"]);
    const opensky = reply.body.data.providerStatus.opensky;
    assert.equal(opensky.status, "provider-unavailable");
    assert.equal(opensky.ok, false);
    assert.ok(!reply.text.includes(UPSTREAM_ERROR_BODY), "the upstream body stays server-side");
    assert.ok(!/\n\s+at /.test(reply.text), "no stack trace");
  } finally {
    failing.clear();
  }
});

test("when every attempted provider fails the answer is a 502 JSON envelope", async () => {
  advance();
  failing.add("opensky-network.org");
  failing.add("api.adsb.lol");
  try {
    const reply = await get("?bbox=60.3,24.3,60.8,25.3&type=aircraft");
    assert.equal(reply.status, 502);
    assert.match(reply.type, /application\/json/);
    assert.deepEqual(reply.body.data.data, []);
    assert.equal(reply.body.data.providerStatus.opensky.status, "provider-unavailable");
    assert.equal(reply.body.data.providerStatus["adsb-lol"].status, "provider-unavailable");
    assert.ok(!reply.text.includes(UPSTREAM_ERROR_BODY), "the upstream body stays server-side");
  } finally {
    failing.clear();
  }
});

test("limit is applied after the cache: 31 limit variations of one bbox make one upstream load", async () => {
  advance();
  const before = snapshot();
  for (let limit = 1; limit <= 31; limit++) {
    const reply = await get(`?bbox=60.4,24.4,60.9,25.4&limit=${limit}`);
    assert.equal(reply.status, 200, `limit=${limit}`);
    assert.ok(reply.body.data.data.length > 0 && reply.body.data.data.length <= limit, `limit=${limit}`);
    assert.ok(!reply.body.warnings.some((/** @type {string} */ w) => /budget exhausted/i.test(w)), `limit=${limit} hit the shared budget`);
  }
  const afterCounts = snapshot();
  for (const host of ["api.adsb.lol", "meri.digitraffic.fi", "opensky-network.org"]) {
    assert.equal(afterCounts[host] - before[host], 1, `${host} loads`);
  }
  const other = await get("?bbox=60.45,24.45,60.95,25.45&limit=10");
  assert.equal(other.status, 200);
  assert.ok(!other.body.warnings.some((/** @type {string} */ w) => /Shared tracking request budget exhausted/.test(w)), "a different bbox still has budget");
});

test("no response carries the credential or token, and every response is JSON", () => {
  assert.ok(replies.length >= 12);
  for (const reply of replies) {
    assert.match(reply.type, /^application\/json/);
    for (const secret of Object.values(FAKE)) assert.ok(!reply.text.includes(secret), "secret leaked into a response body");
  }
  assert.ok(upstream.calls.every((call) => hosts.includes(call.host)), "no unexpected upstream host");
});
