import test from "node:test";
import assert from "node:assert/strict";
import { createDecipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import worker from "../src/worker.js";
import { MAX_SUBSCRIPTIONS, createPushResponse } from "../src/api/push-response.js";
import { feedFor } from "../src/push/feeds.js";
import { KEEP_DAYS, freshFor, messageFor, runAlerts } from "../src/push/run.js";
import { MAX_PAYLOAD, encrypt, fromBase64Url, newVapidKey, readSubscription, send, vapidHeader } from "../src/push/web-push.js";
import { stores } from "./helpers/push-stores.mjs";

const { subtle } = crypto;

// A browser's side of a subscription, made fresh for every run.
const browser = createECDH("prime256v1");
browser.generateKeys();
const browserAuth = randomBytes(16);
const keys = { p256dh: browser.getPublicKey("base64url"), auth: browserAuth.toString("base64url") };

/** Opens a message the way RFC 8291 tells a browser to, with Node's own crypto and none of our code. */
function open(body) {
  const [salt, size, sender] = [body.subarray(0, 16), body.readUInt32BE(16), body.subarray(21, 21 + body[20])];
  const info = Buffer.concat([Buffer.from("WebPush: info\0"), browser.getPublicKey(), sender]);
  const secret = Buffer.from(hkdfSync("sha256", browser.computeSecret(sender), browserAuth, info, 32));
  const derive = (name, length) => Buffer.from(hkdfSync("sha256", secret, salt, `Content-Encoding: ${name}\0`, length));
  const sealed = body.subarray(21 + sender.length);
  const cipher = createDecipheriv("aes-128-gcm", derive("aes128gcm", 16), derive("nonce", 12));
  cipher.setAuthTag(sealed.subarray(-16));
  const plain = Buffer.concat([cipher.update(sealed.subarray(0, -16)), cipher.final()]);
  return { size, end: plain.at(-1), text: plain.subarray(0, -1).toString("utf8") };
}

test("A browser can open what we encrypt, and nobody else can", async () => {
  const words = "Drone strike hits Kyiv, says the São Paulo desk";
  const body = Buffer.from(await encrypt(words, keys));
  assert.deepEqual(open(body), { size: 4096, end: 2, text: words });
  assert.notDeepEqual(body, Buffer.from(await encrypt(words, keys)), "a new key and salt every time");
  body[body.length - 20] ^= 1;
  assert.throws(() => open(body));
  assert.equal((await encrypt("x".repeat(MAX_PAYLOAD), keys)).length, 4096);
  await assert.rejects(encrypt("x".repeat(MAX_PAYLOAD + 1), keys));
});

test("The sender's identity is signed, for one push service and half a day", async () => {
  const vapid = await newVapidKey();
  const now = Date.parse("2026-12-24T12:00:00Z");
  const header = await vapidHeader("https://fcm.googleapis.com/fcm/send/abc", vapid, { subject: "https://github.com/Zacharon/live-map", now });
  const [, token, key] = header.match(/^vapid t=(\S+), k=(\S+)$/);
  const [head, claims, signature] = token.split(".");
  const read = (part) => JSON.parse(new TextDecoder().decode(fromBase64Url(part)));
  assert.deepEqual(read(head), { typ: "JWT", alg: "ES256" });
  assert.deepEqual(read(claims), { aud: "https://fcm.googleapis.com", exp: now / 1000 + 43200, sub: "https://github.com/Zacharon/live-map" });
  const verify = await subtle.importKey("raw", fromBase64Url(key), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  assert.ok(await subtle.verify({ name: "ECDSA", hash: "SHA-256" }, verify, fromBase64Url(signature), new TextEncoder().encode(`${head}.${claims}`)));
});

const address = (n = 1) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${n}`, keys });

test("Only addresses of known push services are accepted", () => {
  for (const good of ["https://fcm.googleapis.com/fcm/send/a", "https://updates.push.services.mozilla.com/wpush/v2/a", "https://web.push.apple.com/a", "https://wns2-by3p.notify.windows.com/w/?token=a"]) assert.ok(readSubscription({ endpoint: good, keys }), good);
  for (const bad of ["http://fcm.googleapis.com/a", "https://evil.example/a", "https://fcm.googleapis.com.evil.example/a", "https://evilnotify.windows.com/a", "https://fcm.googleapis.com:8443/a", "https://u:p@fcm.googleapis.com/a", "https://127.0.0.1/a", "x"]) assert.equal(readSubscription({ endpoint: bad, keys }), null, bad);
  assert.equal(readSubscription({ endpoint: address().endpoint, keys: { ...keys, p256dh: "AAAA" } }), null);
  assert.equal(readSubscription({ endpoint: address().endpoint, keys: { ...keys, p256dh: Buffer.concat([Buffer.of(5), browser.getPublicKey().subarray(1)]).toString("base64url") } }), null, "not a key a browser would send");
  assert.equal(readSubscription(null), null);
});

test("A push service that says the address is gone, fails or cannot be reached is told apart", async () => {
  const vapid = await newVapidKey();
  const say = async (reply) => send({ endpoint: address().endpoint, ...keys }, "{}", vapid, { subject: "https://x.test", fetchImpl: reply });
  assert.equal(await say(async () => new Response(null, { status: 201 })), "sent");
  assert.equal(await say(async () => new Response(null, { status: 410 })), "gone");
  assert.equal(await say(async () => new Response(null, { status: 429 })), "failed");
  assert.equal(await say(async () => new Response(null, { status: 302, headers: { location: "https://evil.example" } })), "failed");
  assert.equal(await say(async () => { throw new Error("offline"); }), "failed");
});

const NOW = Date.parse("2026-12-24T12:00:00Z");
const quake = (id, magnitude, lat = 35.7, lon = 139.7, minutesAgo = 5) => ({ id, properties: { mag: magnitude, time: NOW - minutesAgo * 60000, updated: NOW, place: "near Tokyo, Japan", status: "automatic", url: `https://earthquake.usgs.gov/earthquakes/eventpage/${id}`, title: `M ${magnitude} - near Tokyo` }, geometry: { type: "Point", coordinates: [lon, lat, 10] } });
const TOKYO = { words: "", kinds: ["earthquake"], min: 0, place: { name: "Tokyo", country: "Japan", lat: 35.69, lon: 139.75 }, km: 250 };
const STRONG = { words: "", kinds: [], min: 3, place: null, km: null };
// Runs whose turn it is to read earthquakes.
const turn = (n) => NOW - (NOW % 1200000) + n * 600000;

/** A stand-in for USGS and the push service. */
function world(features) {
  const sent = [];
  const state = { features, answer: 201, sent };
  state.fetchImpl = async (url) => {
    if (String(url).startsWith("https://fcm.")) { sent.push(String(url).split("/").pop()); return new Response(null, { status: state.answer }); }
    if (!state.features) return new Response("no", { status: 503 });
    return Response.json({ features: state.features });
  };
  return state;
}
const post = (body, headers = { "content-type": "application/json" }) => new Request("https://live-map.zacharyfavaron.workers.dev/api/push", { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });

for (const [name, fresh] of await stores()) {
  test(`${name}: a new subscription is tested first, then hears about new reports only, once`, async () => {
    const store = fresh();
    const outside = world([quake("old", 4)]);
    const options = { fetchImpl: outside.fetchImpl, now: NOW, store };
    const first = await (await createPushResponse(new Request("https://live-map.zacharyfavaron.workers.dev/api/push"), {}, options)).json();
    assert.equal(first.available, true);
    assert.equal(fromBase64Url(first.key).length, 65);
    assert.equal((await (await createPushResponse(new Request("https://live-map.zacharyfavaron.workers.dev/api/push"), {}, options)).json()).key, first.key, "one key for good");
    assert.deepEqual(await runAlerts(store, { scheduledTime: turn(0), ...options }), { idle: true }, "nobody to alert, nothing read");

    assert.deepEqual(await (await createPushResponse(post({ subscription: address(1), searches: [TOKYO] }), {}, options)).json(), { ok: true, alerts: 1 });
    assert.deepEqual(outside.sent, ["1"], "the test message");
    assert.equal((await store.subscribers("", 1))[0].searches[0].place.lat, 35.7, "the place is kept to about 10 km");

    const run = (n) => runAlerts(store, { scheduledTime: turn(n), fetchImpl: outside.fetchImpl, now: NOW + n * 600000 });
    assert.equal((await run(0)).found, 0, "what was there before is not news");
    assert.equal((await run(1)).found, 0);
    outside.features.push(quake("new", 5), quake("far", 6, -30, -70));
    assert.deepEqual(await run(2), { feed: "quakes", failed: false, found: 1, sent: 1 });
    assert.equal((await run(3)).found, 0, "each report once");

    outside.features = null;
    assert.equal((await run(4)).failed, true, "a feed that fails is not an empty feed");
    outside.features = [quake("old", 4), quake("new", 5), quake("newer", 4.2)];
    outside.answer = 500;
    assert.equal((await run(5)).sent, 0);
    outside.answer = 201;
    assert.deepEqual(await run(6), { feed: "quakes", failed: false, found: 0, sent: 1 }, "an alert that could not be sent waits");

    outside.answer = 410;
    outside.features.push(quake("last", 4.4));
    await run(7);
    assert.equal(await store.count(), 0, "a browser that is gone is forgotten");
  });

  test(`${name}: a quake corrected upwards reaches those who asked for strong ones`, async () => {
    const store = fresh();
    const outside = world([]);
    const options = { fetchImpl: outside.fetchImpl, now: NOW, store };
    await createPushResponse(post({ subscription: address(1), searches: [STRONG] }), {}, options);
    await createPushResponse(post({ subscription: address(2), searches: [TOKYO] }), {}, options);
    outside.sent.length = 0;
    const run = (n) => runAlerts(store, { scheduledTime: turn(n), fetchImpl: outside.fetchImpl, now: NOW + n * 600000 });
    await run(0);
    outside.features = [quake("a", 5.2)];
    await run(1);
    assert.deepEqual(outside.sent, ["2"]);
    outside.features = [quake("a", 6.1)];
    await run(2);
    assert.deepEqual(outside.sent, ["2", "1"]);
  });

  test(`${name}: switching off, long absence and a full house`, async () => {
    const store = fresh();
    const outside = world([]);
    const options = { fetchImpl: outside.fetchImpl, now: NOW, store };
    await createPushResponse(post({ subscription: address(1), searches: [TOKYO] }), {}, options);
    assert.deepEqual(await (await createPushResponse(post({ subscription: address(1), searches: [] }), {}, options)).json(), { ok: true, alerts: 0 });
    assert.equal(await store.count(), 0);
    await createPushResponse(post({ subscription: address(1), searches: [TOKYO] }), {}, options);
    const later = NOW + (KEEP_DAYS + 1) * 86400000;
    await runAlerts(store, { scheduledTime: later - (later % 86400000), fetchImpl: outside.fetchImpl, now: later });
    assert.equal(await store.count(), 0, "forgotten after 90 days without a visit");
    for (let n = 0; n < MAX_SUBSCRIPTIONS; n += 1) await store.save({ id: `x${n}`, endpoint: "e", p256dh: "p", auth: "a", searches: [], visited: NOW }, MAX_SUBSCRIPTIONS);
    assert.equal((await createPushResponse(post({ subscription: address(9), searches: [TOKYO] }), {}, options)).status, 503);
  });
}

test("Requests that are not ours, not JSON, too large or malformed are refused", async () => {
  const [[, fresh]] = await stores();
  const outside = world([]);
  const options = { fetchImpl: outside.fetchImpl, now: NOW, store: fresh() };
  const status = async (request) => (await createPushResponse(request, {}, options)).status;
  assert.equal(await status(post({}, { "content-type": "text/plain" })), 415);
  assert.equal(await status(post("{")), 400);
  assert.equal(await status(post("null")), 400);
  assert.equal(await status(post("x".repeat(20000))), 413);
  assert.equal(await status(post({ subscription: { endpoint: "https://evil.example/a", keys }, searches: [TOKYO] })), 400);
  assert.equal(await status(post({ subscription: address(), searches: Array.from({ length: 11 }, () => TOKYO) })), 400);
  assert.equal(await status(post({ subscription: address(), searches: [{ place: { name: "x" } }] })), 400);
  assert.equal(await status(new Request("https://live-map.zacharyfavaron.workers.dev/api/push", { method: "DELETE" })), 405);
  assert.deepEqual(outside.sent, [], "nothing was sent for any of them");
  outside.answer = 403;
  assert.equal(await status(post({ subscription: address(), searches: [TOKYO] })), 502);
  assert.equal(await options.store.count(), 0);
});

test("Without a database the site says so and the timer does nothing", async () => {
  assert.deepEqual(await (await worker.fetch(new Request("https://live-map.zacharyfavaron.workers.dev/api/push"), {})).json(), { available: false });
  assert.equal((await worker.fetch(post({}), {})).status, 503);
  await worker.scheduled({ scheduledTime: NOW }, {});
});

test("One alert covers everything new, and says where it comes from", () => {
  const row = (id, extra = {}) => ({ id, short: `M 5.0 ${id}`, title: "Magnitude 5.0 earthquake", source: "US Geological Survey", text: "Automatic reading, may be corrected", kind: "earthquake", severity: "medium", ...extra });
  const one = messageFor([row("usgs:a")]);
  assert.equal(one.url, "/profile?id=event:usgs:a");
  assert.match(one.body, /US Geological Survey\. Automatic reading/);
  const news = messageFor([row("news:b", { short: "Attack or explosion, Kyiv", title: "Drone strike hits Kyiv", source: "b.example", news: { outlets: 4 } })]);
  assert.match(news.body, /^Drone strike hits Kyiv\. Headlines from 4 outlets\. Not checked by us\.$/);
  assert.equal(messageFor([row("a"), row("b")]).title, "2 new reports");
  const huge = messageFor(Array.from({ length: 9 }, (_, n) => row(String(n), { short: "é".repeat(3000) })));
  assert.ok(new TextEncoder().encode(JSON.stringify(huge)).length < MAX_PAYLOAD);
  assert.deepEqual(freshFor([STRONG], [row("a", { severity: "high" })], new Map([["a", 3]])), []);
});

test("Every feed gets its turn, and a story that spreads becomes serious", async () => {
  assert.deepEqual([...new Set([0, 1, 2, 3].map((n) => feedFor(n * 300000)))].sort(), ["hazards", "news", "quakes"]);
  const [[, fresh]] = await stores();
  const store = fresh();
  const story = (outlets) => ({ schema: "live-map-news/1", builtAt: `2026-12-24T11:00:0${outlets.length}Z`, through: "2026-12-24T11:00:00Z", startedAt: "2026-12-23T11:00:00Z", stories: outlets.length ? [{ id: "news:aaaaaaaaaaaaaa", kind: "attack", place: "Kyiv", level: "town", country: null, lat: 50.4, lon: 30.5, first: "2026-12-24T09:00:00Z", last: "2026-12-24T10:00:00Z", outlets, reports: [{ title: "Drone strike hits Kyiv", url: "https://a.example/1", outlet: "a.example", at: "2026-12-24T09:00:00Z" }] }] : [] });
  let outlets = [], sent = 0;
  const fetchImpl = async (url) => { if (String(url).startsWith("https://fcm.")) { sent += 1; return new Response(null, { status: 201 }); } return Response.json(story(outlets)); };
  await createPushResponse(post({ subscription: address(1), searches: [STRONG] }), {}, { fetchImpl, now: NOW, store });
  // The turn of the news, and the minute after it: reading the file takes a run of its own.
  const run = async (n) => {
    const at = NOW - (NOW % 1200000) + 300000 + n * 1200000;
    await runAlerts(store, { scheduledTime: at, fetchImpl, now: at });
    return runAlerts(store, { scheduledTime: at + 60000, fetchImpl, now: at + 60000 });
  };
  await run(0);
  outlets = ["a.example"];
  assert.equal((await run(1)).found, 0, "one outlet is not serious yet");
  outlets = ["a.example", "b.example", "c.example"];
  assert.equal((await run(2)).found, 1);
  assert.equal((await run(3)).found, 0);
  assert.equal(sent, 2, "the test message and the alert");
});

test("Both hosts are set up, and the service worker keeps nothing", () => {
  const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
  assert.match(read("wrangler.toml"), /binding = "PUSH_DB"/);
  assert.match(read("wrangler.toml"), /crons = \["\* \* \* \* \*"\]/);
  assert.doesNotMatch(read("sw.js"), /caches|addEventListener\('fetch'/);
  assert.equal(JSON.parse(read("manifest.webmanifest")).display, "standalone");
});

test("The database has a fixed name, so a second build finds it instead of creating it again", () => {
  assert.match(readFileSync("wrangler.toml", "utf8"), /\[\[d1_databases\]\]\nbinding = "PUSH_DB"\ndatabase_name = "live-map-push-db"\n/);
});
