import test from "node:test";
import assert from "node:assert/strict";
import { filteredEvents, textMatcher } from "../src/events/event-filters.js";
import { aroundReport, checkedText, keyFigures, renderAround } from "../src/ui/osint-dashboard-v2/report-brief.js";
import { renderEventDetailDrawer, reportText } from "../src/ui/osint-dashboard-v2/event-detail-drawer.js";

const HOUR = 3600000;
const NOW = Date.parse("2026-12-23T06:00:00Z");
const quake = (id, magnitude, lat, lon, hoursAgo) => ({
  id, provider: "usgs", category: "earthquake", title: `M ${magnitude.toFixed(1)} - 66 km ENE of Shikotan`, severity: "medium", lat, lon,
  occurredAt: NOW - hoursAgo * HOUR, details: { Magnitude: magnitude.toFixed(1), Depth: "79.7 km", Status: "reviewed" },
});

test("A magnitude is found however a person writes it", () => {
  const title = "M 5.4 - 120 km S of Akureyri, Iceland";
  for (const query of ["M5", "m5.4", "M 5", " m 5.4 ", "iceland"]) assert.ok(textMatcher(query)(title), query);
  for (const query of ["M4", "M5.3", "M54"]) assert.ok(!textMatcher(query)(title), query);
  assert.ok(!textMatcher("m1")("M 12.5"));
  assert.ok(!textMatcher("m5")("item5"));
  const filters = { categories: new Set(["earthquake"]), severities: new Set(["medium"]), query: "M5" };
  assert.deepEqual(filteredEvents([quake("a", 5.4, 1, 1, 1), quake("b", 4.9, 1, 1, 1)], filters, 24, "newest", NOW).map((event) => event.id), ["a"]);
});

test("The figures at the top are the source's own, and a missing one is left out", () => {
  assert.deepEqual(keyFigures(quake("a", 7.1, 43, 147, 5)).slice(0, 2), [{ label: "Magnitude", value: "7.1" }, { label: "Depth", value: "80 km" }]);
  assert.deepEqual(keyFigures({ category: "earthquake", occurredAt: null }), [{ label: "When", value: "Unknown" }]);
  const warning = { provider: "nws-alerts", category: "storm", occurredAt: NOW, details: { Expires: new Date(NOW + 14 * 60000).toISOString(), Certainty: "Observed" } };
  assert.deepEqual(keyFigures(warning, NOW).slice(0, 2), [{ label: "Warning ends", value: "in 14 min" }, { label: "Certainty", value: "Observed" }]);
  assert.equal(keyFigures(warning, NOW + HOUR)[0].value, "Ended");
});

test("What happened around a report is counted from every loaded report, biggest first", () => {
  const main = quake("main", 7.1, 43, 147, 90);
  const all = [main, quake("small", 4.4, 43.1, 147, 83), quake("larger", 5.2, 43, 147.5, 60), quake("away", 6, 10, 10, 2), { ...quake("storm", 5, 43, 147, 3), category: "storm" }];
  assert.deepEqual(aroundReport(main, all).map((row) => row.event.id), ["larger", "small"]);
  const markup = renderAround(main, all);
  assert.match(markup, /2 other earthquakes within 300 km in the reports loaded now\. This is the strongest\./);
  assert.match(markup, /11 km away, 7 h after/);
  assert.match(renderAround(all[1], all), /The strongest was magnitude 7\.1/);
  assert.match(renderAround({ ...main, id: "x" }, []), /No other earthquakes within 300 km/);
  // The list may be filtered. The count must not be.
  const drawer = renderEventDetailDrawer(main, { allEvents: [main], loadedEvents: all });
  assert.match(drawer, /2 other earthquakes within 300 km/);
});

test("A run of earthquakes gets a chart that says what it shows", () => {
  const main = quake("main", 6, 43, 147, 50), all = [main, quake("a", 4, 43, 147, 40), quake("b", 4.5, 43, 147, 30), quake("c", 5, 43, 147, 5)];
  const markup = renderAround(main, all);
  assert.match(markup, /aria-label="4 earthquakes by time and magnitude, from magnitude 4\.0 to 6\.0"/);
  assert.equal(markup.match(/<i[ >]/g).length, 4);
  assert.equal(markup.match(/is-own/g).length, 1);
});

test("A report without a position says so instead of leaving the map silent", () => {
  assert.match(renderAround({ id: "cve", category: "cyber", title: "CVE" }, []), /The source gave no point for this report/);
});

test("Who checked it comes from the source's own status", () => {
  assert.equal(checkedText(quake("a", 5, 1, 1, 1)), "Checked by a seismologist");
  assert.equal(checkedText({ provider: "usgs", details: { Status: "automatic" } }), "Automatic reading, may be corrected");
});

test("Weather bulletins read as sentences, and the long part waits", () => {
  const bulletin = "TORSGF The National Weather Service in Springfield has issued a * Tornado Warning for... Northeastern Greene County in southwestern Missouri... * Until 1245 AM CST. * At 1232 AM CST, a severe thunderstorm was located over Fair Grove. HAZARD...Tornado. SOURCE...Radar indicated rotation. Recommended action: Take cover now!";
  const markup = reportText(bulletin);
  assert.doesNotMatch(markup, /TORSGF/);
  assert.match(markup, /has issued a Tornado Warning for\.\.\./);
  assert.match(markup, /<b>Hazard<\/b> Tornado\./);
  assert.match(reportText(`${bulletin} ${"IMPACT...Flying debris will be dangerous to those caught without shelter. ".repeat(6)}`), /<details><summary>Read the rest<\/summary>/);
  assert.match(reportText("<img src=x>"), /&lt;img/);
  assert.match(reportText(""), /no summary/);
});
