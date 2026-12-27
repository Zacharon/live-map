import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { briefPayload, withBriefOption } from "../src/api/events-brief.js";
import { fetchEonetEvents } from "../src/data/providers/eonet.js";
import { fetchNwsAlerts } from "../src/data/providers/nws.js";
import { shownCount, workspaceCoverage } from "../src/ui/watch-workspace.js";
import {
  areaMissed, checkedAt, checkedSources, distanceText, findPlaces, headline, kindAnswered, missingText, nearSummary, plainTitle, pointAlerts, readPlaces, savedPlace, sortReports, timeBins, worldMissing, worldReports,
} from "../src/ui/near-model.js";

const HOUR = 3600000;
const NOW = Date.parse("2026-12-21T23:00:00Z");
const OK = { ok: true, status: "healthy", stale: false, count: 3 };
const DOWN = { ok: false, status: "unavailable", stale: false, count: 0 };
const LA = { name: "Los Angeles", country: "United States of America", lat: 34.05, lon: -118.24 };
const PARIS = { name: "Paris", country: "France", lat: 48.86, lon: 2.35 };
const quake = (id, magnitude, lat, lon, hoursAgo = 2) => ({
  id: `usgs:${id}`, provider: "usgs", type: "earthquake", category: "earthquake", title: `M ${magnitude}`, magnitude,
  latitude: lat, longitude: lon, locationName: "somewhere", startedAt: NOW - hoursAgo * HOUR, updatedAt: NOW, review: "automatic", sourceUrl: "https://earthquake.usgs.gov/x",
});
const brief = (events, sourceStatus = { usgs: OK, eonet: OK }) => ({ fields: "brief", events, sourceStatus });
const say = (feed, place, options = {}) => headline(nearSummary(feed, place, { now: NOW, ...options }), feed, place, { now: NOW, ...options });

const places = readPlaces([
  [2.35, 48.86, "Paris", "France"], [-46.63, -23.55, "São Paulo", "Brazil"], [-122.67, 45.52, "Portland", "United States of America"],
  [-71.06, 42.36, "Boston", "United States of America"], [-70.26, 43.66, "Portland", "United States of America"], ["bad"],
]);

test("Town search ignores accents, puts whole names first and tells twins apart", () => {
  assert.equal(places.length, 5);
  assert.equal(findPlaces(places, "sao paulo")[0].name, "São Paulo");
  assert.deepEqual(findPlaces(places, "portland").map((place) => place.near), ["Paris", "Boston"]);
  assert.deepEqual(findPlaces(places, "p"), []);
  assert.deepEqual(findPlaces(places, "zzzz"), []);
});

test("\"Checked\" gives the age of the oldest answer on the screen, not of the page", () => {
  const read = (minutesAgo, status = OK) => ({ ...status, lastSuccessfulAt: new Date(NOW - minutesAgo * 60000).toISOString() });
  const at = (sourceStatus, generatedAt = NOW) => (NOW - checkedAt({ generatedAt, sourceStatus }, NOW)) / 60000;
  assert.equal(at({ usgs: read(1), eonet: read(2), gdacs: read(9), "nws-alerts": read(0) }), 9);
  assert.equal(at({ usgs: read(1) }, NOW - 5 * 60000), 5, "a shared copy made earlier is as old as the copy");
  assert.equal(at({ usgs: read(1), gdacs: read(600, { ...OK, stale: true }), eonet: read(700, DOWN) }), 1, "old copies and outages have their own words");
  assert.equal(at({ usgs: read(1), news: read(300) }), 1, "news is built on its own schedule");
  assert.equal(at({ usgs: read(-3) }, NOW + 60000), 0, "a clock that runs ahead never gives a time to come");
  assert.equal(at({ usgs: OK }, undefined), 0);
  assert.equal(at({ usgs: read(1), "nasa-firms": read(29) }), 29, "a source that can draw a report counts too");
  const archived = { past: {}, generatedAt: NOW - 2 * HOUR, sourceStatus: { usgs: read(900) } };
  assert.equal((NOW - checkedAt(archived, NOW)) / HOUR, 2, "an archived week is as old as its build");
});

test("Paris, Texas never opens Paris, France without asking", () => {
  const [first] = findPlaces(places, "Paris, Texas");
  assert.equal(areaMissed(first, "Paris, Texas"), true);
  assert.equal(areaMissed(first, "Paris, France"), false);
  assert.equal(areaMissed(findPlaces(places, "boston, usa")[0], "boston, usa"), false);
});

test("Stored text that is not a place is ignored", () => {
  for (const bad of ["", "{", "null", '{"name":"X"}', '{"name":"X","country":"Y","lat":200,"lon":0}']) assert.equal(savedPlace(bad), null);
  assert.deepEqual(savedPlace(JSON.stringify({ ...PARIS, extra: 1 })), PARIS);
});

test("Only reports inside the radius and the last 7 days are listed, newest first", () => {
  const feed = brief([quake("old", 5, 34.1, -118.2, 24 * 8), quake("a", 3, 34.1, -118.2, 30), quake("b", 2.6, 34.2, -118.3, 1), quake("far", 6, 10, 10), quake("future", 5, 34.1, -118.2, -5)]);
  const { rows, closest } = nearSummary(feed, LA, { now: NOW });
  assert.deepEqual(rows.map((row) => row.id), ["usgs:b", "usgs:a"]);
  assert.deepEqual(rows.map((row) => row.recent), [true, false]);
  assert.equal(closest, null);
  const answer = say(feed, LA);
  assert.equal(answer.title, "2 earthquakes near Los Angeles this week");
  assert.match(answer.detail, /strongest was magnitude 3\.0/);
  assert.equal(nearSummary(brief([quake("far", 6, 10, 10)]), LA, { now: NOW }).closest.id, "usgs:far");
});

test("The headline never says nothing happened when a main source failed", () => {
  assert.equal(say(brief([]), PARIS).title, "Nothing reported near Paris this week");
  assert.match(say(brief([]), PARIS).detail, /does not mean nothing happened/);
  for (const broken of [{ usgs: DOWN, eonet: OK }, { usgs: { ...OK, stale: true }, eonet: OK }, { eonet: OK }]) {
    const answer = say(brief([], broken), PARIS);
    assert.equal(answer.title, "We could not check earthquakes near Paris");
    assert.match(missingText(brief([], broken), PARIS, "outside"), /^We could not check earthquakes just now\./);
  }
});

test("A weather warning in force is in the headline, even with no other report", () => {
  const alerts = [{ id: "1", title: "Wind Advisory" }];
  assert.match(say(brief([]), LA, { alerts }).title, /^Wind Advisory for Los Angeles/);
  assert.match(say(brief([quake("a", 3, 34.1, -118.2)]), LA, { alerts }).title, /^Wind Advisory, and 1 earthquake near/);
});

test("The missing line names weather warnings when they failed or do not cover the place", () => {
  assert.match(missingText(brief([]), LA, "failed"), /could not check weather warnings just now/);
  assert.doesNotMatch(missingText(brief([]), LA, "ok"), /weather warnings/);
  assert.match(missingText(brief([]), PARIS, "outside"), /Not covered here: .*weather warnings/);
  const states = checkedSources(brief([], { usgs: OK, eonet: DOWN }), "failed").map((row) => row.state);
  assert.deepEqual(states, ["ok", "down", "off", "off", "off", "off", "down"]);
});

test("Point alerts drop tests, ended alerts and repeats", () => {
  const feature = (id, extra = {}) => ({ properties: { id, event: "Wind Advisory", status: "Actual", onset: "2026-12-21T20:00:00Z", ends: "2026-12-22T20:00:00Z", senderName: "NWS Los Angeles", ...extra } });
  const out = pointAlerts({ features: [feature("a"), feature("a"), feature("b", { status: "Test" }), feature("c", { ends: "2026-12-21T22:00:00Z" })] }, LA, NOW);
  assert.deepEqual(out.map((alert) => alert.id), ["a"]);
  assert.equal(out[0].office, "National Weather Service, Los Angeles");
  assert.deepEqual(pointAlerts(null, LA, NOW), []);
});

test("Distances and titles read plainly", () => {
  assert.equal(distanceText(2264).replace(/\u00a0/g, " "), "2,264 km (1,407 mi)");
  assert.doesNotMatch(distanceText(250), / /);
  assert.equal(plainTitle({ title: "Prescribed Fire Oak Ridge" }), "Planned burn: Oak Ridge");
  assert.equal(plainTitle({ provider: "nws-alerts", title: "Blizzard Warning issued December 21 at 1:48PM AKST until December 22 by NWS Fairbanks AK" }), "Blizzard Warning");
});

test("The world list drops old and unplaced reports and puts the worst first", () => {
  const feed = brief([
    { ...quake("a", 4, 0, 0, 1), severity: "medium" }, { ...quake("b", 6, 0, 0, 5), severity: "high" }, { ...quake("c", 7, 0, 0, 200), severity: "critical" },
    { ...quake("d", 5, null, null), severity: "critical" }, { ...quake("e", 6.4, 0, 0, 50), severity: "high" }, { ...quake("f", 3, 0, 0, 3) },
  ]);
  const rows = worldReports(feed, { now: NOW });
  assert.deepEqual(sortReports(rows).map((row) => row.id), ["usgs:e", "usgs:b", "usgs:a", "usgs:f"]);
  assert.deepEqual(sortReports(rows, "newest").map((row) => row.id), ["usgs:a", "usgs:f", "usgs:b", "usgs:e"]);
  assert.equal(rows.find((row) => row.id === "usgs:f").severity, "unknown", "no rating is not a low rating");
  const bins = timeBins(rows, { from: NOW - 60 * HOUR, to: NOW, bins: 6 });
  assert.deepEqual(bins.map((bin) => bin.total), [0, 1, 0, 0, 0, 3]);
  assert.equal(bins[1].high, 1);
});

test("The world line says what failed, what is old and what has no position", () => {
  const state = { usgs: OK, eonet: { ...OK, stale: true }, "nws-alerts": OK, gdacs: DOWN };
  const text = worldMissing({ ...brief([], state), unplaced: { "nws-alerts": 893 } });
  assert.match(text, /^We could not check floods and other large disasters just now\./);
  assert.match(text, /last saved list of storms.*newer ones may be missing/);
  assert.match(text, /893 US weather warnings name an area but have no position/);
  assert.doesNotMatch(text, /only if they began this week/);
  const heard = { usgs: OK, eonet: OK, "nws-alerts": OK, gdacs: OK };
  assert.match(worldMissing(brief([], heard)), /Floods, droughts and other long events are listed only if they began this week/);
  assert.match(missingText(brief([], heard), PARIS, "outside"), /only if they began this week/);
  assert.equal(kindAnswered(brief([], state), "flood"), false, "a silent source is not a zero");
  assert.equal(kindAnswered(brief([], state), "earthquake"), true);
});

test("A quiet place still gets the nearest reports outside its circle", () => {
  const { rows, further } = nearSummary(brief([quake("far", 5, 10, 10), quake("nearer", 5, 40, 5), quake("in", 4, 48.9, 2.4)]), PARIS, { now: NOW });
  assert.deepEqual(rows.map((row) => row.id), ["usgs:in"]);
  assert.deepEqual(further.map((row) => row.id), ["usgs:nearer", "usgs:far"]);
});

const full = {
  generatedAt: NOW, hours: 168, systemStatus: "partial", sourceStatus: { usgs: OK }, sourceRegistry: { usgs: { name: "USGS", url: "https://earthquake.usgs.gov/" } },
  events: [
    { id: "a", provider: "usgs", title: "M 5", latitude: 0, longitude: 0, sourceUrl: "javascript:alert(1)", summary: "long", metadata: { magnitude: 5, rawStatus: "reviewed", details: {} } },
    { id: "b", provider: "nws-alerts", title: "Gale Warning", latitude: null, longitude: null },
  ],
};

test("The brief feed keeps placed reports, counts the rest and drops unsafe links", () => {
  const out = briefPayload(full);
  assert.equal(out.events.length, 1);
  assert.equal(out.events[0].magnitude, 5);
  assert.equal(out.events[0].review, "reviewed");
  assert.ok(!out.events[0].sourceUrl);
  assert.ok(!("summary" in out.events[0]));
  assert.deepEqual(out.unplaced, { "nws-alerts": 1 });
  assert.equal(out.sourceStatus.usgs.name, "USGS");
});

test("The brief option leaves the default answer and errors alone, and keeps headers", async () => {
  const reply = (status = 200) => new Response(JSON.stringify(full), { status, headers: { "cache-control": "public, max-age=60", "content-length": "5" } });
  const plain = reply();
  assert.equal(await withBriefOption(new Request("https://x.test/api/events?hours=168"), plain), plain);
  const failed = reply(503);
  assert.equal(await withBriefOption(new Request("https://x.test/api/events?fields=brief"), failed), failed);
  const cut = await withBriefOption(new Request("https://x.test/api/events?fields=brief"), reply());
  assert.equal(cut.headers.get("cache-control"), "public, max-age=60");
  assert.equal(cut.headers.get("content-length"), null);
  assert.equal((await cut.json()).fields, "brief");
});

const upstream = (payload) => ({ hours: 24 * 3650, now: new Date(NOW), fetchJson: async () => payload });

test("Weather service test messages are not shown as warnings", async () => {
  const feature = (id, status) => ({ id: `https://api.weather.gov/alerts/${id}`, geometry: null, properties: { id, status, event: "Tornado Warning", headline: "Tornado Warning", areaDesc: "Somewhere", severity: "Extreme", sent: "2026-12-21T19:00:00Z", expires: "2030-12-22T20:00:00Z" } });
  const { events } = await fetchNwsAlerts(upstream({ features: [feature("real", "Actual"), feature("drill", "Test")] }));
  assert.equal(events.length, 1);
});

test("A planned burn is low severity and a wildfire is still high", async () => {
  const entry = (id, title) => ({ id, title, link: "https://eonet.gsfc.nasa.gov/x", closed: null, categories: [{ id: "wildfires", title: "Wildfires" }], sources: [], geometry: [{ date: "2026-12-21T10:00:00Z", type: "Point", coordinates: [-100, 40] }] });
  const { events } = await fetchEonetEvents(upstream({ events: [entry("1", "Prescribed Fire Oak"), entry("2", "Oak Wildfire")] }));
  assert.deepEqual(events.map((event) => event.severity), [20, 70]);
});

test("The full map says how many reports it left out and which source is missing", () => {
  assert.equal(shownCount(60, 416), "Showing the 60 most serious of 416 reports in view. Zoom in for the rest.");
  assert.equal(shownCount(1, 1), "Showing all 1 report in view");
  assert.equal(shownCount(0, 0), "No reports to draw here");
  assert.equal(workspaceCoverage({ apiStatus: "ready", sourceStatus: { usgs: OK, gdacs: DOWN } }).label, "Missing: disaster alerts (GDACS)");
  assert.equal(workspaceCoverage({ apiStatus: "ready", sourceStatus: { usgs: OK, eonet: OK } }).label, "All 2 sources answered");
});

// Runs boot.js against a stand-in page and returns which page it chose before first paint.
function bootPage(search, { hash = "", globe = false, asked = [] } = {}) {
  const root = { dataset: {} };
  const link = {};
  const template = { content: {} };
  vm.runInNewContext(readFileSync(new URL("../boot.js", import.meta.url), "utf8"), {
    URLSearchParams, Promise, Array, Object, Boolean, location: { search, hash },
    document: {
      documentElement: root, head: { append: (node) => { if (node?.rel === "preload") asked.push(node.href); } }, addEventListener() {},
      createElement: () => ({ setAttribute(name, value) { this[name] = value; } }), getElementById: () => template,
      importNode: () => ({ querySelectorAll: () => [link] }), querySelector: () => (globe ? {} : null),
    },
  });
  return root.dataset.page;
}

test("The bare address opens the place screen, and any saved view opens the full map", () => {
  for (const search of ["", "?utm_source=mail", "?fbclid=1&gclid=2", "?week=2026-11-12"]) assert.equal(bootPage(search), "near");
  for (const search of ["?view=explore", "?demo=foundation", "?event=usgs:1&utm_source=mail"]) assert.equal(bootPage(search), "tools");
  assert.equal(bootPage("", { hash: "#sources" }), "tools");
  assert.equal(bootPage("", { hash: "#" }), "near");
  assert.equal(bootPage("", { globe: true }), "tools");
});

test("Only the place screen of this week asks for its reports before its scripts have loaded", () => {
  const askedBy = (search) => { const asked = []; bootPage(search, { asked }); return asked; };
  assert.deepEqual(askedBy(""), ["/api/events?hours=168&fields=brief"]);
  assert.deepEqual(askedBy("?week=2026-11-12"), []);
  assert.deepEqual(askedBy("?view=explore"), []);
});
