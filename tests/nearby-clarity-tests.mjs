import test from "node:test";
import assert from "node:assert/strict";
import { SORT_OPTIONS, groupStats, sortEvents } from "../src/events/feed-organization.js";
import { loadSavedViews } from "../src/ui/saved-views.js";
import { filteredEvents } from "../src/events/event-filters.js";
import { arePotentialDuplicates, mergeDuplicateEvents } from "../src/events/event-deduplication.js";
import { severityBand } from "../src/events/severity.js";
import { shownPresetId, CONSUMER_PRESETS } from "../src/consumer/presets.js";
import { CATEGORIES } from "../src/config.js";
import { timelineOverview } from "../src/ui/terminal-data.js";
import { normalizeUsgsFeature, usgsSeverityScore } from "../src/data/providers/usgs.js";
import { normalizeNwsAlert } from "../src/data/providers/nws.js";
import { toLegacyEvent } from "../src/events/normalized-event.js";

const HOUR = 3600000;
const NOW = Date.parse("2026-12-21T23:00:00Z");

function quake(id, magnitude, minutesAgo = 60) {
  return normalizeUsgsFeature({
    id,
    geometry: { type: "Point", coordinates: [-157.944, 55.238, 5] },
    properties: { mag: magnitude, title: `M ${magnitude} - 106 km SE of Perryville, Alaska`, place: "106 km SE of Perryville, Alaska", time: NOW - minutesAgo * 60000, updated: NOW, status: "automatic" },
  }, new Date(NOW)).event;
}

function alert(id, areaDesc, geometry = null) {
  return normalizeNwsAlert({
    id: `https://api.weather.gov/alerts/${id}`,
    geometry,
    properties: { id, event: "Gale Warning", headline: "Gale Warning issued December 21 at 3:02PM AKST by NWS Juneau AK", areaDesc, severity: "Severe", certainty: "Likely", urgency: "Expected", onset: "2026-12-21T20:00:00Z", sent: "2026-12-21T19:00:00Z", expires: "2026-12-22T20:00:00Z", senderName: "NWS Juneau AK" },
  }, new Date(NOW)).event;
}

test("A group header counts critical and high reports separately", () => {
  const stats = groupStats([{ severity: "critical" }, { severity: "high" }, { severity: "high" }, { severity: "low" }]);
  assert.equal(stats.criticalCount, 1);
  assert.equal(stats.highCount, 2);
});

test("A report dated in the future is not counted as new", () => {
  assert.equal(groupStats([{ severity: "low", occurredAt: Date.now() + 30 * 24 * HOUR }]).newCount, 0);
});

test("Every sort on offer orders reports by a field that reports have", () => {
  const known = { id: "known", severity: "high", confidence: 90, corroborationScore: 5, attentionScore: 5, freshnessScore: 90, country: "A", firstReportedAt: NOW, occurredAt: NOW - HOUR, updatedAt: NOW };
  const other = { id: "other", severity: "low", confidence: 10, corroborationScore: 1, attentionScore: 1, freshnessScore: 10, country: "B", firstReportedAt: NOW - HOUR, occurredAt: NOW, updatedAt: NOW - HOUR };
  for (const [sort] of SORT_OPTIONS) {
    // Without a field to go by, both orders fall back to the newest occurrence, "other".
    if (sort === "newest-occurred") assert.equal(sortEvents([known, other], sort)[0].id, "other");
    else assert.equal(sortEvents([other, known], sort)[0].id, "known", sort);
  }
});

test("A saved view whose sort is no longer offered opens in the default order", () => {
  const before = globalThis.localStorage;
  globalThis.localStorage = { getItem: () => JSON.stringify([{ name: "Mine", sort: "distance" }, { name: "Kept", sort: "country" }]) };
  try {
    const views = loadSavedViews();
    assert.equal(views.find((view) => view.name === "Mine").sort, "highest-severity");
    assert.equal(views.find((view) => view.name === "Kept").sort, "country");
    for (const view of views) assert.ok(SORT_OPTIONS.some(([id]) => id === view.sort), view.name);
  } finally {
    if (before === undefined) delete globalThis.localStorage; else globalThis.localStorage = before;
  }
});

test("The report timeline ends now, not at a scheduled future date", () => {
  const maintenance = { occurredAt: Date.parse("2027-01-26T07:00:00Z") };
  const overview = timelineOverview([maintenance, { occurredAt: NOW - 2 * HOUR }, { occurredAt: NOW - HOUR }], 24, NOW);
  assert.equal(overview.end, NOW - HOUR);
  assert.ok(overview.stops.length > 1);
  assert.equal(timelineOverview([maintenance], 24, NOW), null);
});

test("Last 24 hours leaves out a report scheduled weeks ahead and keeps a warning that starts tomorrow", () => {
  const filters = { query: "", categories: new Set(["storm", "infrastructure"]), severities: new Set(["low"]) };
  const base = { severityScore: 20 };
  const output = filteredEvents([
    { ...base, id: "maintenance", category: "infrastructure", occurredAt: Date.now() + 35 * 24 * HOUR },
    { ...base, id: "warning", category: "storm", occurredAt: Date.now() + 20 * HOUR },
  ], filters, 24, "highest-severity");
  assert.deepEqual(output.map((event) => event.id), ["warning"]);
});

test("Two USGS quakes near each other stay two quakes with their own ratings", () => {
  const small = quake("ak1", 2.9);
  const large = quake("ak2", 5.2, 90);
  assert.equal(arePotentialDuplicates(small, large), false);
  const merged = mergeDuplicateEvents([small, large]).map(toLegacyEvent);
  assert.equal(merged.length, 2);
  assert.equal(merged.find((event) => event.title.startsWith("M 2.9")).severity, "low");
});

test("Merging copies of an unrated report leaves it unrated", () => {
  const event = { ...quake("ak1", 5), severity: null };
  assert.equal(mergeDuplicateEvents([event, { ...event }])[0].severity, null);
});

test("Quake severity follows the USGS magnitude classes", () => {
  const band = (magnitude) => severityBand(usgsSeverityScore(magnitude));
  assert.deepEqual([2.5, 3.3, 3.9].map(band), ["low", "low", "low"]);
  assert.deepEqual([4, 5.5, 5.9].map(band), ["medium", "medium", "medium"]);
  assert.deepEqual([6, 7, 7.9].map(band), ["high", "high", "high"]);
  assert.equal(band(8), "critical");
  assert.equal(band(null), "unknown");
  assert.equal(band(undefined), "unknown");
});

test("A preset is only shown as chosen while its filters are the ones in effect", () => {
  const all = new Set(Object.keys(CATEGORIES));
  const { domains, layers } = CONSUMER_PRESETS.conflicts;
  assert.equal(shownPresetId("conflicts", { domains: new Set(), categories: all }), null);
  assert.equal(shownPresetId("conflicts", { domains: new Set(domains), categories: new Set(layers) }), "conflicts");
  assert.equal(shownPresetId("explore", { domains: new Set(), categories: all }), "explore");
  assert.equal(shownPresetId("explore", { domains: new Set(["weather"]), categories: all }), null);
});

test("A weather alert without a mapped area is not placed on the map", () => {
  const event = toLegacyEvent(alert("a1", "Dixon Entrance"));
  assert.equal(event.lat, null);
  assert.equal(event.lon, null);
  assert.equal(event.geographic, false);
  assert.equal(event.mapDisplayStatus, "not-mapped");
  assert.match(event.coordinateMethod, /fallback/i);
});

test("Alerts for different areas are not merged because both lack a map area", () => {
  assert.equal(mergeDuplicateEvents([alert("a1", "Dixon Entrance"), alert("a2", "Clarence Strait")]).length, 2);
});

test("A weather alert has a plain title and keeps the bulletin line in its details", () => {
  assert.equal(alert("a1", "Dixon Entrance").title, "Gale Warning: Dixon Entrance");
  const many = alert("a2", "Dixon Entrance; Clarence Strait; Chatham Strait");
  assert.equal(many.title, "Gale Warning: Dixon Entrance and 2 more areas");
  assert.match(many.metadata.details.Headline, /issued December 21/);
});

test("One cyclone or quake named differently by two agencies counts once", () => {
  const at = (provider, category, title, startedAt, latitude, longitude) => ({
    id: `${provider}:${title}`, provider, providerEventId: title, category, title, startedAt, updatedAt: startedAt, latitude, longitude, severity: 50, confidence: 80, metadata: {},
  });
  const nasa = at("eonet", "storm", "Tropical Cyclone 08P", "2026-12-22T18:00:00Z", -11.6, -148);
  const gdacs = at("gdacs", "storm", "Tropical Cyclone ZITA-26", "2026-12-22T06:00:00Z", -11.6, -148);
  const [storm, ...others] = mergeDuplicateEvents([nasa, gdacs]);
  assert.equal(others.length, 0);
  assert.deepEqual(storm.metadata.mergedSources.map((source) => source.provider), ["eonet", "gdacs"]);
  assert.equal(arePotentialDuplicates(nasa, { ...gdacs, latitude: -20 }), false, "another cyclone far away");
  assert.equal(arePotentialDuplicates(nasa, { ...gdacs, title: "Severe Thunderstorm Warning" }), false, "a warning is not the cyclone");
  assert.equal(arePotentialDuplicates(nasa, { ...gdacs, provider: "eonet" }), false, "one agency's two storms stay two");

  const survey = at("usgs", "earthquake", "M 5.8 - 12 km N of Van, Turkey", "2026-12-19T21:36:20Z", 38.95, 43.7);
  const estimate = at("gdacs", "earthquake", "Earthquake in Turkey", "2026-12-19T21:36:22Z", 38.91, 43.73);
  assert.equal(mergeDuplicateEvents([survey, estimate]).length, 1);
  assert.equal(mergeDuplicateEvents([survey, { ...estimate, startedAt: "2026-12-19T21:50:00Z" }]).length, 2, "an aftershock is another quake");
});
