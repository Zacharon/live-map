// The page must not say something its own data contradicts: a reason, a time, a severity or a status.
import assert from "node:assert/strict";
import test from "node:test";
import { reportLine } from "../src/agent/brief.js";
import { compactReport, selectReports } from "../src/agent/read-commands.js";
import { formatAge, nearbyReports } from "../src/alerts/nearby.js";
import { LAYER_CATALOG } from "../src/data/layers.js";
import { observationFromGdeltArticle } from "../src/data/providers/gdelt.js";
import { createMemoryProviderStateStore } from "../src/data/providers/provider-state.js";
import { fetchSecEdgarEvents } from "../src/data/providers/sec-edgar.js";
import { normalizeSwpcAlert } from "../src/data/providers/swpc.js";
import { renderLatestIntelligence } from "../src/ui/latest-intelligence.js";
import { emptyDomainMessage } from "../src/ui/sources-status-panel.js";
import { renderLensGuide } from "../src/ui/watch-workspace.js";

const NOW = Date.parse("2026-12-26T12:00:00Z");
const HOUR = 3_600_000;

// NOAA's own wording, shortened. Read from services.swpc.noaa.gov on 2026-12-26; G3 and up follow the same form.
const noaa = (headline, scale = "") => ({
  product_id: "TEST", issue_datetime: "2026-12-26 05:01:35.787",
  message: `Space Weather Message Code: TEST\r\nSerial Number: 1\r\nIssue Time: 2026 Dec 26 0501 UTC\r\n\r\n${headline}\r\n${scale ? `NOAA Scale: ${scale}\r\n` : ""}\r\nNOAA Space Weather Scale descriptions can be found at\r\nwww.swpc.noaa.gov/noaa-scales-explanation\r\n\r\nPotential Impacts: Spacecraft - Minor impact on satellite operations possible.`,
});
const swpc = (...message) => normalizeSwpcAlert(noaa(...message), 0, new Date(NOW)).event;

test("Space weather: a strong storm that is happening ranks above a warning of a weak one", () => {
  const ranked = [
    swpc("WARNING: Geomagnetic K-index of 4 expected"),
    swpc("WARNING: Geomagnetic K-index of 5 expected", "G1 - Minor"),
    swpc("ALERT: Geomagnetic K-index of 6", "G2 - Moderate"),
    swpc("ALERT: Geomagnetic K-index of 7", "G3 - Strong"),
    swpc("ALERT: Geomagnetic K-index of 8", "G4 - Severe"),
  ].map((event) => event.severity);
  assert.deepEqual(ranked, [...new Set(ranked)].sort((a, b) => a - b), `not rising: ${ranked}`);
  assert.equal(swpc("WARNING: Geomagnetic K-index of 4 expected").severityLabel, "low");
  assert.equal(swpc("ALERT: Geomagnetic K-index of 8", "G4 - Severe").severityLabel, "high");
  assert.equal(swpc("WATCH: Geomagnetic Storm Category G3 Predicted").severity, swpc("ALERT: Geomagnetic K-index of 7", "G3 - Strong").severity, "the scale in a headline counts too");
});

test("Space weather: a cancelled message is over, and a missing time stays missing", () => {
  const cancelled = swpc("CANCEL WATCH: Geomagnetic Storm Category G3 Predicted");
  assert.deepEqual([cancelled.status, cancelled.severityLabel], ["resolved", "low"]);
  assert.equal(swpc("CONTINUED ALERT: Electron 2MeV Integral Flux exceeded 1,000pfu").status, "active");
  assert.equal(swpc("ALERT: Geomagnetic K-index of 5", "G1 - Minor").startedAt, "2026-12-26T05:01:35.787Z", "NOAA writes UTC without saying so");
  const undated = normalizeSwpcAlert({ product_id: "TEST", message: "ALERT: Type II Radio Emission" }, 0, new Date(NOW)).event;
  assert.deepEqual([undated.startedAt, undated.updatedAt], [null, null]);
});

test("SEC filings do not vanish on the second look", async () => {
  const company = { name: "Test", tickers: ["T"], filings: { recent: { form: ["8-K"], accessionNumber: ["0000320193-26-000001"], filingDate: ["2026-12-24"], reportDate: ["2026-12-24"], primaryDocument: ["a.htm"], items: ["2.02"] } } };
  const look = () => fetchSecEdgarEvents({ now: NOW, env: { SEC_CONTACT_EMAIL: "desk@live-map.dev" }, secCiks: "320193", providerStateStore: createMemoryProviderStateStore(), fetchJson: async () => company });
  assert.deepEqual([(await look()).events.length, (await look()).events.length], [1, 1]);
});

test("GDELT storylines keep the time GDELT gave", () => {
  const seen = observationFromGdeltArticle({ url: "https://news.example/a", title: "A headline", domain: "news.example", seendate: "20261225T093000Z" }, {}, new Date(NOW));
  assert.equal(seen.observedAt, "2026-12-25T09:30:00.000Z");
});

test("An empty list blames the source that is down, never the visitor's filters", () => {
  const down = { "nws-alerts": { ok: false, status: "unavailable" } };
  assert.equal(emptyDomainMessage("weather", [], true, down), "Provider temporarily unavailable.");
  assert.equal(emptyDomainMessage("weather", [], false, down), "Provider temporarily unavailable.");
  // Near misses: every source answered, or one is only switched off.
  assert.equal(emptyDomainMessage("weather", [], true, { "nws-alerts": { ok: true, status: "healthy" } }), "Filtered out by current settings.");
  for (const status of ["configuration-required", "disabled", "license-required"]) for (const filters of [true, false]) assert.doesNotMatch(emptyDomainMessage("weather", [], filters, { "nws-alerts": { ok: false, status } }), /temporarily unavailable/, status);
});

const watch = { id: "nws:watch", title: "Winter Storm Watch", severity: "high", occurredAt: NOW + 20 * HOUR, updatedAt: NOW - HOUR, lat: 40, lon: -100, sourceName: "NWS" };

test("The map assistant finds a warning that was sent now and starts later", () => {
  const found = selectReports({ events: [watch] }, null, { sinceHours: 24 }, NOW).reports;
  assert.equal(found.length, 1);
  assert.equal(found[0].ageHours, 1);
  assert.match(reportLine(found[0]), /updated 1 h ago; starts in 20 h/);
  // Near misses: an old report stays out, and one with only a future time has no known update.
  assert.equal(selectReports({ events: [{ ...watch, updatedAt: NOW - 48 * HOUR }] }, null, { sinceHours: 24 }, NOW).reports.length, 0);
  assert.equal(compactReport({ ...watch, updatedAt: null }, NOW).ageHours, null);
  for (const occurredAt of [NOW - 2 * HOUR, NOW + 4 * 60_000]) assert.doesNotMatch(reportLine(compactReport({ ...watch, occurredAt }, NOW)), /starts in/);
});

test("A report that starts later says when, not that its time is missing or that it is new", () => {
  assert.equal(formatAge(-20 * HOUR), "starts in 20 h");
  assert.deepEqual([-30_000, -4 * 60_000, -6 * 60_000].map(formatAge), ["just now", "just now", "starts in 6 min"], "a clock may run a few minutes slow");
  assert.equal(formatAge(20 * HOUR), "20 h ago");
  const [row] = nearbyReports([watch], { lat: 40, lon: -100 }, { now: NOW });
  assert.equal(formatAge(row.ageMs), "starts in 20 h");
});

test("A layer that is served is not called planned", () => {
  const byId = new Map(LAYER_CATALOG.map((layer) => [layer.id, layer]));
  for (const id of ["storms", "floods", "droughts", "severe-weather-alerts", "vulnerability-alerts", "service-outages", "volcanoes"]) {
    assert.equal(byId.get(id).implemented, true, id);
    assert.doesNotMatch(`${byId.get(id).status} ${byId.get(id).sourceType}`, /planned/i, id);
  }
  assert.equal(byId.get("tsunamis").status, "Planned", "not served yet");
  assert.deepEqual(LAYER_CATALOG.filter((layer) => layer.implemented && /planned/i.test(layer.sourceType)).map((layer) => layer.id), []);
});

test("The weather guide points to the radar and forecast tools the page has", () => {
  const parts = { summary: {}, div: { innerHTML: "" } };
  const guide = (demo) => { renderLensGuide({ hidden: true, querySelector: (name) => parts[name] }, { selectedPreset: "weather", demo }); return parts.div.innerHTML; };
  assert.doesNotMatch(guide(false), /Not connected|Synthetic|Wind arrows/);
  assert.match(guide(false), /Radar &amp; wind/);
  assert.match(guide(false), /not radar/, "the marks on the map are still not radar");
  assert.match(guide(true), /data-wind-proof-toggle/);
});

test("An empty News tab does not claim that no source is switched on", () => {
  const empty = renderLatestIntelligence([], []);
  assert.doesNotMatch(empty, /are enabled|configuration-gated/);
  assert.match(empty, /No stories to show/);
});
