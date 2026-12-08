import assert from "node:assert/strict";
import { test } from "node:test";
import { createSourceObservation } from "../src/intelligence/source-observations.js";
import { buildStorylines } from "../src/intelligence/storyline-clustering.js";
import { buildStoryFeed, filterStoriesByPlace, placesNamedIn, storyPlaceSummary } from "../src/intelligence/story-feed.js";
import { renderLatestIntelligence } from "../src/ui/latest-intelligence.js";
import {
  alertText,
  checkPlaceWatch,
  createPlaceWatch,
  eventCoordinates,
  eventsInPlaceWatch,
  haversineKm,
  loadPlaceWatches,
  PLACE_WATCH_STORAGE_KEY,
  savePlaceWatches,
  validatePlaceWatch,
} from "../src/alerts/place-watch.js";
import * as placeWatchModule from "../src/alerts/place-watch.js";
import { renderNotificationStatus, renderPlaceWatchAlerts, renderPlaceWatchList } from "../src/ui/place-watch-panel.js";
import { setupPlaceWatch } from "../src/ui/place-watch-controller.js";

// Places come from capitalised country names in headlines only.
assert.deepEqual(placesNamedIn("Sudan ceasefire talks resume").map((c) => c.iso3), ["SDN"]);
assert.deepEqual(placesNamedIn("South Sudan floods displace thousands").map((c) => c.iso3), ["SSD"]);
assert.deepEqual(placesNamedIn("Russia and Ukraine trade drone strikes").map((c) => c.iso3), ["RUS", "UKR"]);
assert.deepEqual(placesNamedIn("Thanksgiving turkey prices rise"), []);
assert.deepEqual(placesNamedIn("US and UK officials meet"), [], "two-letter codes are too ambiguous to place");
assert.deepEqual(placesNamedIn(""), []);

const now = Date.parse("2026-12-06T12:00:00Z");
const observations = [
  createSourceObservation({ provider: "gdelt", url: "https://a.example/1", title: "Sudan ceasefire talks resume in Jeddah", sourceOrganizationId: "a.example", sourceOrganizationName: "a.example", publishedAt: "2026-12-06T08:00:00Z" }),
  createSourceObservation({ provider: "gdelt", url: "https://b.example/1", title: "Sudan ceasefire talks resume in Jeddah", sourceOrganizationId: "b.example", sourceOrganizationName: "b.example", publishedAt: "2026-12-06T10:00:00Z" }),
  createSourceObservation({ provider: "gdelt", url: "javascript:alert(1)", title: "Sudan ceasefire talks resume <script>x</script>", sourceOrganizationId: "c.example", sourceOrganizationName: "c.example", publishedAt: "2026-12-06T09:00:00Z" }),
  createSourceObservation({ provider: "gdelt", url: "https://d.example/2", title: "Central bank holds interest rates steady", sourceOrganizationId: "d.example", sourceOrganizationName: "d.example", publishedAt: "2026-12-06T11:00:00Z" }),
];
const storylines = buildStorylines(observations, { now });
const stories = buildStoryFeed(storylines, observations);
const sudan = stories.find((story) => story.places.some((place) => place.iso3 === "SDN"));
assert.ok(sudan, "Sudan story is grouped");
assert.equal(sudan.firstSeenAt, "2026-12-06T08:00:00.000Z");
assert.equal(sudan.lastSeenAt, "2026-12-06T10:00:00.000Z");
assert.ok(sudan.sources.length >= 2, "every outlet is listed");
assert.ok(sudan.reports.every((report) => report.url === null || report.url.startsWith("https://")), "unsafe links are dropped");
assert.equal(sudan.places[0].basis, "named-in-headline");
const ratesStory = stories.find((story) => story.title.startsWith("Central bank"));
assert.deepEqual(ratesStory.places, [], "no place is invented for a story that names none");

const summary = storyPlaceSummary(stories);
assert.equal(summary[0].iso3, "SDN");
assert.equal(summary[0].storyCount, filterStoriesByPlace(stories, "SDN").length);
assert.equal(filterStoriesByPlace(stories, null).length, stories.length);

const markup = renderLatestIntelligence(storylines, observations, { now });
assert.match(markup, /First seen/);
assert.match(markup, /Last seen/);
assert.match(markup, /data-story-place="SDN"/);
assert.match(markup, /not on the map/);
assert.doesNotMatch(markup, /<script>x<\/script>/);
assert.doesNotMatch(markup, /href="javascript:/);
assert.match(markup, /More reports do not make a story verified/);
const filtered = renderLatestIntelligence(storylines, observations, { now, placeIso3: "SDN" });
assert.match(filtered, /data-story-place-clear/);
assert.doesNotMatch(filtered, /Central bank holds/);
assert.match(renderLatestIntelligence([], []), /No open-news or social observations are enabled/);

// Place watches.
assert.ok(Math.abs(haversineKm({ lat: 27.9506, lon: -82.4572 }, { lat: 28.5384, lon: -81.3789 }) - 125) < 5, "Tampa to Orlando is about 125 km");
const tampa = createPlaceWatch({ name: "Tampa", lat: 27.9506, lon: -82.4572, radiusKm: 100, now });
assert.equal(validatePlaceWatch(tampa).valid, true);
assert.equal(validatePlaceWatch({ ...tampa, lat: 120 }).valid, false);
assert.equal(validatePlaceWatch({ ...tampa, radiusKm: 0 }).valid, false);
assert.equal(validatePlaceWatch({ ...tampa, name: "" }).valid, false);

const near = { id: "near", title: "Storm warning", lat: 27.77, lon: -82.64, sourceName: "NWS" };
const far = { id: "far", title: "Earthquake", lat: 35.0, lon: 139.0 };
const unplaced = { id: "lead", title: "Tampa news lead", geographic: false, lat: 27.95, lon: -82.45 };
const nullCoords = { id: "null", title: "No coordinates", lat: null, lon: null };
assert.equal(eventCoordinates(nullCoords), null, "null coordinates are not read as 0,0");
assert.equal(eventCoordinates(unplaced), null, "non-geographic records never match");
assert.deepEqual(eventsInPlaceWatch(tampa, [near, far, unplaced, nullCoords]).map((m) => m.event.id), ["near"]);

const primed = checkPlaceWatch(tampa, [near], now);
assert.equal(primed.newMatches.length, 0, "first check never alerts on what is already there");
assert.equal(primed.watch.primed, true);
const later = { id: "later", title: "Flooding reported", lat: 28.0, lon: -82.5, sourceName: "Example" };
const second = checkPlaceWatch(primed.watch, [near, later], now + 60000);
assert.deepEqual(second.newMatches.map((m) => m.event.id), ["later"]);
assert.equal(checkPlaceWatch(second.watch, [near, later], now + 120000).newMatches.length, 0, "a report alerts once");
assert.equal(checkPlaceWatch({ ...second.watch, enabled: false }, [{ ...later, id: "x" }], now).newMatches.length, 0);
const text = alertText(tampa, second.newMatches[0]);
assert.match(text.title, /^Near Tampa: Flooding reported/);
assert.match(text.body, /Check the original source/);

const memory = new Map();
const fakeStorage = { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => { memory.set(key, value); return true; } };
savePlaceWatches([second.watch, { name: "bad" }], fakeStorage);
assert.equal(loadPlaceWatches(fakeStorage).length, 1, "invalid stored watches are dropped");
memory.set(PLACE_WATCH_STORAGE_KEY, "{not json");
assert.deepEqual(loadPlaceWatches(fakeStorage), []);

const list = renderPlaceWatchList([{ ...tampa, name: "<b>Home</b>" }], [near, far]);
assert.match(list, /1 mapped report in range now/);
assert.doesNotMatch(list, /<b>Home<\/b>/);
assert.match(renderNotificationStatus("default"), /data-place-watch-notify/);
assert.match(renderNotificationStatus("denied"), /alerts show here instead/);
assert.match(renderPlaceWatchAlerts([{ eventId: "later", title: "Near Tampa", body: "x", at: now }], now), /data-place-watch-event="later"/);

console.log("ok - Story feed and place watches keep headline places and alerts honest");

// Place watch repairs. Each block reproduces one reported failure.
const home = () => createPlaceWatch({ name: "Home", lat: 10, lon: 10, radiusKm: 100, now: 1 });
const placeWatchEventKey = (event) => placeWatchModule.placeWatchEventKey(event);
const inRange = (count, prefix = "e") => Array.from({ length: count }, (_, i) => ({ id: `${prefix}${i}`, title: `Report ${i}`, lat: 10, lon: 10 }));

test("a corrupt saved watch never throws and never alerts on what is already there", () => {
  for (const seenEventIds of [5, "e0", { 0: "e0" }, null, [null], [{}]]) {
    const corrupt = { ...home(), primed: true, seenEventIds };
    const result = checkPlaceWatch(corrupt, inRange(3), 2);
    assert.equal(result.newMatches.length, 0, `seenEventIds ${JSON.stringify(seenEventIds)} caused an alert storm`);
    assert.ok(Array.isArray(result.watch.seenEventIds));
    assert.equal(checkPlaceWatch(result.watch, inRange(3), 3).newMatches.length, 0);
    assert.equal(checkPlaceWatch(result.watch, inRange(4), 3).newMatches.length, 1, "later reports still alert");
  }
  const stash = new Map([[PLACE_WATCH_STORAGE_KEY, JSON.stringify([
    { ...home(), primed: true, seenEventIds: 5, enabled: "yes", lastAlertAt: "soon" },
    { ...home(), id: 42, primed: "true" },
  ])]]);
  const storage = { getItem: (key) => stash.get(key) ?? null, setItem: (key, value) => { stash.set(key, value); return true; } };
  const loaded = loadPlaceWatches(storage);
  assert.equal(loaded.length, 2, "a watch with a usable place survives malformed fields");
  for (const watch of loaded) {
    assert.ok(Array.isArray(watch.seenEventIds) && watch.seenEventIds.every((key) => typeof key === "string"));
    assert.equal(typeof watch.id, "string");
    assert.equal(typeof watch.enabled, "boolean");
    assert.equal(typeof watch.primed, "boolean");
    assert.ok(watch.lastAlertAt === null || Number.isFinite(watch.lastAlertAt));
    assert.equal(checkPlaceWatch(watch, inRange(5), 2).newMatches.length, 0);
  }
  // A valid watch reads back exactly as it was saved.
  const valid = checkPlaceWatch(home(), inRange(2), 2).watch;
  savePlaceWatches([valid], storage);
  assert.deepEqual(loadPlaceWatches(storage), [valid]);
});

test("a watch saved before any reports load primes on the first real data", () => {
  const empty = checkPlaceWatch(home(), [], 2);
  assert.equal(empty.newMatches.length, 0);
  assert.equal(empty.watch.primed, false, "priming against no data is not priming");
  const first = checkPlaceWatch(empty.watch, [{ id: "old", title: "Old", lat: 10, lon: 10 }], 3);
  assert.equal(first.newMatches.length, 0, "reports that existed when the watch was created never alert");
  assert.equal(first.watch.primed, true);
  assert.equal(checkPlaceWatch(first.watch, [{ id: "old", lat: 10, lon: 10 }, { id: "new", lat: 10, lon: 10 }], 4).newMatches.length, 1);
});

test("more than the seen limit of current matches alerts once, not forever", () => {
  const events = inRange(501);
  const first = checkPlaceWatch(home(), events, 2);
  assert.equal(first.newMatches.length, 0);
  assert.equal(checkPlaceWatch(first.watch, events, 3).newMatches.length, 0, "a second check of the same 501 reports alerts on none");
  const plus = checkPlaceWatch(first.watch, [...events, { id: "fresh", lat: 10, lon: 10 }], 3);
  assert.deepEqual(plus.newMatches.map((m) => m.event.id), ["fresh"]);
  assert.equal(checkPlaceWatch(plus.watch, [...events, { id: "fresh", lat: 10, lon: 10 }], 4).newMatches.length, 0);
  // Reports that have left the feed are forgotten only beyond a recent window.
  let watch = plus.watch;
  for (let round = 0; round < 5; round++) watch = checkPlaceWatch(watch, inRange(400, `r${round}-`), 5 + round).watch;
  assert.ok(watch.seenEventIds.length <= 500 + 400, `seen set is bounded (${watch.seenEventIds.length})`);
});

test("reports without an id each get their own stable key", () => {
  const primedWatch = checkPlaceWatch(home(), [{ id: "anchor", lat: 50, lon: 50 }], 2).watch;
  const a = { provider: "usgs", title: "Quake A", lat: 10, lon: 10 };
  const b = { provider: "usgs", title: "Quake B", lat: 10.1, lon: 10 };
  const c = { provider: "usgs", sourceUrl: "https://example.test/c", occurredAt: "2026-12-07T00:00:00Z", lat: 10.2, lon: 10 };
  const first = checkPlaceWatch(primedWatch, [a], 3);
  assert.equal(first.newMatches.length, 1);
  const next = checkPlaceWatch(first.watch, [a, b, { ...b }], 4);
  assert.deepEqual(next.newMatches.map((m) => m.event.title), ["Quake B"], "a second id-less report still alerts");
  const third = checkPlaceWatch(next.watch, [a, b, c], 5);
  assert.equal(third.newMatches.length, 1);
  assert.equal(checkPlaceWatch(third.watch, [a, b, c], 6).newMatches.length, 0, "each id-less report alerts once");
  assert.ok(third.watch.seenEventIds.every((key) => typeof key === "string" && key.length > 0), JSON.stringify(third.watch.seenEventIds));
  assert.equal(placeWatchEventKey({ id: "x" }), "x");
  assert.equal(placeWatchEventKey(c), placeWatchEventKey({ ...c }));
  assert.notEqual(placeWatchEventKey(c), placeWatchEventKey({ ...c, occurredAt: "2026-12-07T01:00:00Z" }));
});

// The real controller over a minimal fake page.
function placeWatchPage({ stored = [] } = {}) {
  const pageStorage = new Map([[PLACE_WATCH_STORAGE_KEY, JSON.stringify(stored)]]);
  const element = () => ({ dataset: {}, innerHTML: "", textContent: "", hidden: false, open: false, value: "", addEventListener() {}, focus() {}, querySelector: () => ({ disabled: false }) });
  const elements = new Map();
  const saved = ["localStorage", "document"].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  const define = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  define("localStorage", { getItem: (key) => pageStorage.get(key) ?? null, setItem: (key, value) => pageStorage.set(key, value) });
  define("document", { getElementById: (id) => { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); } });
  const mapController = { map: { getCenter: () => ({ lat: 10, lng: 10 }), on() {} }, renderPlaceWatches() {}, fitPlaceWatch() {} };
  return {
    pageStorage,
    mapController,
    cleanup() {
      for (const [name, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete globalThis[name];
      }
    },
  };
}

test("a corrupt stored watch cannot break the feed's alert check", () => {
  const page = placeWatchPage({ stored: [{ ...home(), primed: true, seenEventIds: 5 }] });
  try {
    const controller = setupPlaceWatch({ mapController: page.mapController, scope: {} });
    assert.deepEqual(controller.checkEvents(inRange(3), 2), [], "no throw and no alert storm");
    assert.equal(controller.checkEvents(inRange(4), 3).length, 1);
  } finally {
    page.cleanup();
  }
});

test("notifications use the service worker registration where the constructor throws (Android Chrome)", async () => {
  const page = placeWatchPage({ stored: [checkPlaceWatch(home(), inRange(1), 1).watch] });
  const shown = [];
  class AndroidNotification {
    constructor() { throw new TypeError("Failed to construct 'Notification': Illegal constructor. Use ServiceWorkerRegistration.showNotification() instead."); }
    static get permission() { return "granted"; }
  }
  const registration = { showNotification: async (title, options) => { shown.push({ title, tag: options.tag }); } };
  const scope = { Notification: AndroidNotification, navigator: { serviceWorker: { getRegistration: async () => registration } } };
  try {
    const controller = setupPlaceWatch({ mapController: page.mapController, scope });
    const fresh = controller.checkEvents(inRange(2), 2);
    assert.equal(fresh.length, 1, "the in-page alert is recorded");
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(shown.length, 1, "the registration shows the notification");
    assert.match(shown[0].title, /^Near Home/);
    // No service worker: the constructor failure is caught and the in-page alert stands.
    const bare = setupPlaceWatch({ mapController: page.mapController, scope: { Notification: AndroidNotification } });
    assert.equal(bare.checkEvents(inRange(3), 3).length, 1);
    await new Promise((resolve) => setTimeout(resolve, 20));
  } finally {
    page.cleanup();
  }
});
