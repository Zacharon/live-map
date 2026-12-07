import assert from "node:assert/strict";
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
import { renderNotificationStatus, renderPlaceWatchAlerts, renderPlaceWatchList } from "../src/ui/place-watch-panel.js";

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
