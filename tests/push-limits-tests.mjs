// The alert service under pressure: a full house, one greedy visitor, addresses that fail, a run that is
// cut short, and preview builds. tests/push-tests.mjs has the ordinary cases.
import test from "node:test";
import assert from "node:assert/strict";
import { createECDH, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { MAX_SUBSCRIPTIONS, createPushResponse } from "../src/api/push-response.js";
import { runAlerts } from "../src/push/run.js";
import worker from "../src/worker.js";
import { pushStore } from "../src/push/store.js";
import { matches, readSearch } from "../src/searches/search.js";
import { d1, stores } from "./helpers/push-stores.mjs";

const browser = createECDH("prime256v1");
browser.generateKeys();
const keys = { p256dh: browser.getPublicKey("base64url"), auth: randomBytes(16).toString("base64url") };

const HOST = "https://live-map.zacharyfavaron.workers.dev";
const MINUTE = 60000;
const DAY = 86400000;
// Noon, when it is the turn of the earthquakes. They have one again every ten minutes.
const NOW = Date.parse("2026-12-24T12:00:00Z");
const TOKYO = { words: "", kinds: ["earthquake"], min: 0, place: { name: "Tokyo", country: "Japan", lat: 35.69, lon: 139.75 }, km: 250 };
const quake = (id, at = NOW) => ({ id, properties: { mag: 5, time: at - 5 * MINUTE, updated: at, place: "near Tokyo, Japan", status: "automatic", url: `https://earthquake.usgs.gov/earthquakes/eventpage/${id}`, title: "M 5 - near Tokyo" }, geometry: { type: "Point", coordinates: [139.7, 35.7, 10] } });

/** A stand-in for the feeds and the push services. `state.answer(name)` is what the push service says. */
function world() {
  const state = { quakes: [], stories: [], built: 0, sent: [], answer: () => 201 };
  state.fetchImpl = async (url) => {
    const { hostname, pathname } = new URL(url);
    if (hostname === "fcm.googleapis.com") { const name = pathname.split("/").pop(); const status = state.answer(name); if (status === 201) state.sent.push(name); return new Response(null, { status }); }
    if (hostname === "earthquake.usgs.gov") return Response.json({ features: state.quakes });
    if (pathname.endsWith("news.json")) return Response.json({ schema: "live-map-news/1", builtAt: new Date(NOW + state.built).toISOString(), through: "2026-12-24T11:00:00Z", startedAt: "2026-12-23T11:00:00Z", stories: state.stories });
    return new Response("no", { status: 503 });
  };
  return state;
}
const request = (body, { host = HOST, headers = {} } = {}) => new Request(`${host}/api/push`, body ? { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) } : { headers });
const from = (address) => ({ headers: { "cf-connecting-ip": address } });
const subscription = (name) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys });
/** Asks for alerts, from an address of its own unless one is given. */
let visitors = 0;
const join = (outside, store, name, { now = NOW, searches = [TOKYO], ...more } = {}) => { visitors += 1; return createPushResponse(request({ subscription: subscription(name), searches }, { ...from(`198.51.${visitors >> 8}.${visitors % 256}`), ...more }), {}, { fetchImpl: outside.fetchImpl, now, store }); };
const minute = (outside, store, n) => runAlerts(store, { scheduledTime: NOW + n * MINUTE, fetchImpl: outside.fetchImpl, now: NOW + n * MINUTE });
/** Runs minute `from` up to and including minute `to`. */
async function minutes(outside, store, first, last) { const all = []; for (let n = first; n <= last; n += 1) all.push(await minute(outside, store, n)); return all; }
const times = (list) => list.reduce((counts, name) => counts.set(name, (counts.get(name) || 0) + 1), new Map());

for (const [kind, fresh] of await stores()) {
  test(`${kind}: requests that arrive together cannot take more places than there are`, async () => {
    const store = fresh(), outside = world();
    await join(outside, store, "first");
    for (let n = 1; n < MAX_SUBSCRIPTIONS - 2; n += 1) await store.save({ id: `x${n}`, endpoint: "e", p256dh: "p", auth: "a", searches: [], visited: NOW }, MAX_SUBSCRIPTIONS);
    assert.equal(await store.count(), MAX_SUBSCRIPTIONS - 2);
    const answers = await Promise.all(["a", "b", "c", "d", "e"].map((name) => join(outside, store, name)));
    assert.deepEqual(answers.map((one) => one.status).sort(), [200, 200, 503, 503, 503]);
    assert.equal(await store.count(), MAX_SUBSCRIPTIONS);
    assert.equal((await join(outside, store, "first")).status, 200, "who has a place keeps it");
    const before = outside.sent.length;
    assert.equal((await join(outside, store, "late")).status, 503);
    assert.equal(outside.sent.length, before, "a full house sends no test message");
  });

  test(`${kind}: one address takes ten new places a day at most`, async () => {
    const store = fresh(), outside = world();
    const status = async (name, address, more) => (await join(outside, store, name, { ...from(address), ...more })).status;
    for (let n = 0; n < 10; n += 1) assert.equal(await status(`a${n}`, "203.0.113.7"), 200);
    assert.equal(await status("a10", "203.0.113.7"), 429);
    assert.equal(await status("a10", "203.0.113.7", { headers: { "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "192.0.2.1", "x-real-ip": "192.0.2.1" } }), 429, "a header that anyone can set changes nothing");
    assert.equal(outside.sent.length, 10, "nor is a test message sent");
    assert.equal(await status("a3", "203.0.113.7"), 200, "a known browser can still change its searches");
    assert.equal(await status("b", "203.0.113.8"), 200);
    for (let n = 0; n < 10; n += 1) assert.equal(await status(`c${n}`, `2001:db8:5:${n}::${n}`), 200);
    assert.equal(await status("c10", "2001:db8:5:ffff:1:2:3:4"), 429, "one home has a whole block of IPv6 addresses");
    assert.equal(await status("c10", "2001:db8:6::1"), 200);
    assert.equal(await status("a10", "203.0.113.7", { now: NOW + DAY }), 200, "the next day starts at none");
  });

  test(`${kind}: addresses that fail step aside, and are dropped after six failures in a row`, async () => {
    const store = fresh(), outside = world();
    for (let n = 0; n < 40; n += 1) await join(outside, store, `bad${n}`);
    await join(outside, store, "good");
    await minutes(outside, store, 0, 9);
    outside.sent.length = 0;
    outside.answer = (name) => (name === "good" ? 201 : 500);
    outside.quakes = [quake("new")];
    await minutes(outside, store, 10, 25);
    assert.deepEqual(outside.sent, ["good"], "forty that fail do not hold up the one that works");
    outside.answer = (name) => (["good", "bad0"].includes(name) ? 201 : 500);
    await minutes(outside, store, 26, 370);
    assert.deepEqual([...times(outside.sent)].sort(), [["bad0", 1], ["good", 1]], "one that works again gets its alert once");
    assert.equal(await store.count(), 2, "the others are dropped");
    outside.answer = () => 500;
    outside.quakes = [quake("later", NOW + 370 * MINUTE)];
    await minutes(outside, store, 371, 385);
    assert.equal(await store.count(), 2, "one failure alone drops nobody");
  });

  test(`${kind}: a run that is cut short anywhere is taken up again, without a second alert`, async () => {
    for (let cut = 1; ; cut += 1) {
      const real = fresh(), outside = world();
      for (const name of ["a", "b", "c"]) await join(outside, real, name);
      await minutes(outside, real, 0, 9);
      outside.sent.length = 0;
      outside.quakes = [quake("new")];
      let calls = 0, last = "";
      const dying = new Proxy(real, { get: (target, name) => (typeof target[name] !== "function" ? target[name] : (...args) => { calls += 1; if (calls === cut) last = String(name); if (calls >= cut) throw new Error("out of time"); return target[name](...args); }) });
      await runAlerts(dying, { scheduledTime: NOW + 10 * MINUTE, fetchImpl: outside.fetchImpl, now: NOW + 10 * MINUTE }).catch(() => {});
      if (calls < cut) break;
      await minutes(outside, real, 11, 30);
      const got = times(outside.sent);
      assert.deepEqual([...got.keys()].sort(), ["a", "b", "c"], `cut at ${cut}, ${last}: nobody is missed`);
      // Only between sending and writing it down can one repeat. It has the same tag, so it replaces the first.
      if (last !== "settle") assert.deepEqual([...got.values()], [1, 1, 1], `cut at ${cut}, ${last}: once each`);
    }
  });

  test(`${kind}: two runs at the same time send once`, async () => {
    const store = fresh(), outside = world();
    for (const name of ["a", "b"]) await join(outside, store, name);
    await minutes(outside, store, 0, 9);
    outside.sent.length = 0;
    outside.quakes = [quake("new")];
    await Promise.all([minute(outside, store, 10), minute(outside, store, 10)]);
    await minutes(outside, store, 11, 20);
    assert.deepEqual(outside.sent.sort(), ["a", "b"]);
  });
}

const story = (n, outlets = 1) => ({ id: `news:${n.toString(16).padStart(14, "0")}`, kind: "attack", place: "Kyiv", level: "town", country: null, lat: 50.4, lon: 30.5, first: "2026-12-24T09:00:00Z", last: "2026-12-24T10:00:00Z", outlets: Array.from({ length: outlets }, (_, i) => `o${i}.example`), reports: [{ title: `Drone strike number ${n} hits Kyiv`, url: `https://o.example/${n}`, outlet: "o.example", at: "2026-12-24T09:00:00Z" }] });

test("A full house and a flood of news are spread over several runs, and everybody hears once per batch", async () => {
  const [[, fresh]] = await stores();
  const store = fresh(), outside = world();
  await join(outside, store, "a0");
  const searches = Array.from({ length: 10 }, (_, n) => readSearch({ words: n ? `nothing${n}` : "drone" }));
  for (let n = 1; n < MAX_SUBSCRIPTIONS; n += 1) await store.save({ id: `x${String(n).padStart(3, "0")}`, endpoint: `https://fcm.googleapis.com/fcm/send/a${n}`, ...keys, searches, visited: NOW }, MAX_SUBSCRIPTIONS);
  outside.stories = Array.from({ length: 4000 }, (_, n) => story(n));
  await minutes(outside, store, 0, 9);
  assert.deepEqual(outside.sent, ["a0"], "what was there before is not news");
  outside.stories.push(...Array.from({ length: 130 }, (_, n) => story(5000 + n)));
  outside.built = MINUTE;
  // The news has its turn at minute 25. The thirty that do not fit are new again at minute 45.
  const runs = await minutes(outside, store, 25, 44);
  const matched = runs.filter((run) => run.found);
  assert.equal(matched.reduce((sum, run) => sum + run.found, 0), MAX_SUBSCRIPTIONS - 1);
  assert.ok(matched.length > 1, "more than one run was needed");
  assert.ok(runs.every((run) => run.sent <= 10), "and none sends more than its time allows");
  assert.ok([...times(outside.sent.slice(1)).values()].every((count) => count === 1));
});

test("Each story and each search is folded once, however many pairs they make", () => {
  const rows = Array.from({ length: 40 }, (_, n) => ({ id: `r${n}`, title: `Drone strike ${n}`, where: "Kyiv", kind: "attack", severity: "unknown", lat: 50.4, lon: 30.5, news: { outlets: 1, reports: [{ title: "São Paulo" }] } }));
  const searches = Array.from({ length: 50 }, (_, n) => readSearch({ words: `strike ${n}` }));
  const { normalize } = String.prototype;
  let folded = 0;
  String.prototype.normalize = function (...args) { folded += 1; return normalize.apply(this, args); };
  let found = 0;
  try { for (const search of searches) for (const row of rows) if (matches(search, row)) found += 1; } finally { String.prototype.normalize = normalize; }
  assert.ok(found >= 40);
  assert.equal(folded, rows.length + searches.length);
});

test("The name of a place never reaches the database", async () => {
  const [[, fresh]] = await stores();
  const store = fresh(), outside = world(), kept = [];
  const { save } = store;
  store.save = (row, ...rest) => { kept.push(row); return save(row, ...rest); };
  await join(outside, store, "a");
  assert.deepEqual(kept[0].searches[0].place, { lat: 35.7, lon: 139.8 });
  assert.doesNotMatch(JSON.stringify(kept), /Tokyo|Japan/);
});

const sqlite = await import("node:sqlite").catch(() => null);
if (sqlite) {
  test("An internet address is stored only as a scrambled count, and that is gone the next day", async () => {
    const db = d1(sqlite.DatabaseSync), outside = world(), written = [];
    const watched = { ...db, prepare: (sql) => { const { bind } = db.prepare(sql); return { ...db.prepare(sql), bind: (...values) => { written.push(...values); return bind(...values); } }; } };
    const store = pushStore(watched);
    await join(outside, store, "a", from("203.0.113.7"));
    const digest = async (text) => Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))).toString("base64url");
    assert.ok(written.length > 5);
    for (const value of written) assert.ok(!String(value).includes("203.0.113.7") && !String(value).includes(await digest("203.0.113.7")));
    const left = async (sql) => (await db.prepare(sql).all()).results[0].n;
    const takers = "SELECT COUNT(*) AS n FROM push_takers", salts = "SELECT COUNT(*) AS n FROM push_settings WHERE name LIKE 'salt:%'";
    assert.deepEqual([await left(takers), await left(salts)], [1, 1]);
    await createPushResponse(request({ subscription: subscription("a"), searches: [] }), {}, { fetchImpl: outside.fetchImpl, now: NOW, store });
    await runAlerts(store, { scheduledTime: NOW + DAY, fetchImpl: outside.fetchImpl, now: NOW + DAY });
    assert.deepEqual([await left(takers), await left(salts)], [0, 0], "also when nobody has alerts any more");
  });

  test("A database made by an earlier version gets the tables it lacks", async () => {
    const db = d1(sqlite.DatabaseSync), outside = world(), store = pushStore(db);
    await join(outside, store, "a");
    for (const table of ["push_takers", "push_trouble"]) await db.prepare(`DROP TABLE ${table}`).run();
    assert.equal((await join(outside, store, "b")).status, 200);
  });
}

test("A preview build neither takes nor sends alerts, though it has the real database", async () => {
  const [[, fresh]] = await stores();
  const outside = world(), asked = [];
  const store = new Proxy(fresh(), { get: (target, name) => (...args) => { asked.push(name); return target[name](...args); } });
  const options = { fetchImpl: outside.fetchImpl, now: NOW, store };
  for (const host of ["https://3cc83ddf-live-map.zacharyfavaron.workers.dev", "https://some-branch-live-map.zacharyfavaron.workers.dev"]) {
    assert.deepEqual(await (await createPushResponse(request(null, { host }), {}, options)).json(), { available: false });
    assert.equal((await createPushResponse(request({ subscription: subscription("a"), searches: [TOKYO] }, { host }), {}, options)).status, 503);
  }
  assert.deepEqual([asked, outside.sent], [[], []], "the database is not touched and nothing is sent");
});

test("The Netlify copy calls the Worker itself, and no other site can", async () => {
  const { alertsUrl } = await import("../src/push/site.js");
  assert.equal(alertsUrl("liveworldmap.netlify.app"), `${HOST}/api/push`);
  for (const other of ["deploy-preview-177--liveworldmap.netlify.app", "live-map.zacharyfavaron.workers.dev", "localhost"]) assert.equal(alertsUrl(other), "/api/push");
  const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
  assert.doesNotMatch(read("netlify.toml"), /from = "\/api\/push"/);
  assert.match(read("netlify.toml"), /connect-src 'self' https:\/\/live-map\.zacharyfavaron\.workers\.dev /);
  const [[, fresh]] = await stores();
  const store = fresh(), outside = world();
  const allowed = async (method, origin) => (await createPushResponse(new Request(`${HOST}/api/push`, { method, headers: { origin } }), {}, { fetchImpl: outside.fetchImpl, now: NOW, store })).headers.get("access-control-allow-origin");
  for (const method of ["OPTIONS", "GET"]) {
    assert.equal(await allowed(method, "https://liveworldmap.netlify.app"), "https://liveworldmap.netlify.app");
    for (const origin of ["https://evil.example", "https://deploy-preview-1--liveworldmap.netlify.app", "null"]) assert.equal(await allowed(method, origin), null, origin);
  }
});

test("A feed that never ends is left alone after three megabytes", async () => {
  const [[, fresh]] = await stores();
  const store = fresh(), outside = world();
  await join(outside, store, "a");
  let megabytes = 0;
  const endless = () => new Response(new ReadableStream({ pull(controller) { megabytes += 1; if (megabytes > 40) controller.close(); else controller.enqueue(new Uint8Array(1_000_000).fill(32)); } }));
  const run = await runAlerts(store, { scheduledTime: NOW, now: NOW, fetchImpl: async () => endless() });
  assert.equal(run.failed, true);
  assert.ok(megabytes < 8, `read ${megabytes} MB`);
});

/** The service worker's listeners, with what it shows and opens. */
function serviceWorker() {
  const heard = {}, opened = [], shown = [];
  const self = { location: { origin: HOST }, addEventListener: (name, run) => { heard[name] = run; }, clients: { openWindow: (url) => { opened.push(url); } }, registration: { showNotification: async (title, options) => { shown.push({ title, body: options.body, url: options.data.url }); } } };
  vm.runInNewContext(readFileSync(new URL("../sw.js", import.meta.url), "utf8"), { self, URL, String });
  return { heard, opened, shown };
}

test("An alert that arrives while the page is closed is shown, also when its text cannot be read", async () => {
  const { heard, shown } = serviceWorker();
  const waits = [];
  const arrive = (data) => heard.push({ data, waitUntil: (work) => waits.push(work) });
  arrive({ json: () => ({ title: "M 5.0 near Tokyo", body: "US Geological Survey", url: "/profile?id=event:usgs:a" }) });
  arrive({ json: () => { throw new SyntaxError("not JSON"); } });
  arrive(null);
  await Promise.all(waits);
  assert.equal(waits.length, 3, "the browser waits until each one is shown");
  assert.deepEqual(shown.map(({ title, url }) => [title, url]), [["M 5.0 near Tokyo", "/profile?id=event:usgs:a"], ["New reports", "/"], ["New reports", "/"]]);
  assert.ok(shown.every(({ body }) => body));
});

test("The site's timer sends the alerts", async (context) => {
  const { DatabaseSync } = await import("node:sqlite");
  const database = d1(DatabaseSync), outside = world();
  await join(outside, pushStore(database), "timer");
  // The worker uses the real fetch and clock, so both are replaced for this test only. 12:01 is not a minute for collecting.
  context.mock.method(globalThis, "fetch", outside.fetchImpl);
  context.mock.timers.enable({ apis: ["Date"], now: NOW + MINUTE });
  const tick = async (n) => { context.mock.timers.setTime(NOW + n * MINUTE); await worker.scheduled({ scheduledTime: NOW + n * MINUTE }, { PUSH_DB: database }); };
  for (const n of [1, 2, 3, 4]) await tick(n);
  assert.deepEqual(outside.sent, ["timer"], "only the test message so far");
  outside.quakes = [quake("new", NOW + 9 * MINUTE)];
  for (const n of [11, 12, 13, 14]) await tick(n);
  assert.deepEqual(outside.sent, ["timer", "timer"], "the test message, then the new earthquake");
});

test("A notification with a broken address opens the first page", () => {
  const { heard, opened } = serviceWorker();
  for (const url of ["http://[bad", "https://evil.example/", "//evil.example/x", "/profile?id=a"]) heard.notificationclick({ notification: { close() {}, data: { url } }, waitUntil() {} });
  assert.deepEqual(opened, ["/", "/", "/", `${HOST}/profile?id=a`]);
});

test("The page says what is stored, who carries it, when it ends and how late it can be", () => {
  const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
  for (const page of ["index.html", "globe.html"]) for (const words of [/address your browser gives us/, /push service of your browser’s maker/, /90 days without a visit/, /scrambled form of your internet address/]) assert.match(read(page), words);
  const said = read("src/ui/saved-searches.js");
  for (const words of [/US weather warnings are never sent/, /news within three hours/, /hours longer/, /never come/]) assert.match(said, words);
  assert.doesNotMatch(`${said}${read("src/api/push-response.js")}`, /half an hour late|usually within half an hour/);
});
