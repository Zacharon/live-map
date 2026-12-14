import assert from "node:assert/strict";
import test from "node:test";
import { normalizeNwsAlert, nwsProductTier, nwsSeverityScore } from "../src/data/providers/nws.js";
import { mergeDuplicateEvents } from "../src/events/event-deduplication.js";
import { toLegacyEvent } from "../src/events/normalized-event.js";
import { severityBand } from "../src/events/severity.js";
import { emptyDomainMessage } from "../src/ui/sources-status-panel.js";

// CAP field combinations copied from the live api.weather.gov feed on 2026-12-14.
const band = (properties) => severityBand(nwsSeverityScore(properties));
const alert = (event, severity, urgency, certainty, extra = {}) => ({ event, severity, urgency, certainty, ...extra });

test("NWS product tier is read from the event name", () => {
  assert.equal(nwsProductTier("Tornado Warning"), "warning");
  assert.equal(nwsProductTier("Flood Watch"), "watch");
  assert.equal(nwsProductTier("Coastal Flood Advisory"), "advisory");
  assert.equal(nwsProductTier("Special Weather Statement"), "statement");
  assert.equal(nwsProductTier("Test Message"), null);
});

test("CAP severity sets the band: Extreme critical, Severe high, Moderate medium, Minor low", () => {
  assert.equal(band(alert("Tornado Warning", "Extreme", "Immediate", "Observed")), "critical");
  assert.equal(band(alert("Extreme Wind Warning", "Extreme", "Immediate", "Unlikely")), "critical");
  assert.equal(band(alert("Flash Flood Warning", "Severe", "Immediate", "Likely")), "high");
  assert.equal(band(alert("Severe Thunderstorm Warning", "Severe", "Immediate", "Observed")), "high");
  assert.equal(band(alert("Flood Warning", "Severe", "Immediate", "Observed")), "high");
  assert.equal(band(alert("Freeze Warning", "Severe", "Expected", "Likely")), "high");
  assert.equal(band(alert("Gale Warning", "Moderate", "Expected", "Likely")), "medium");
  assert.equal(band(alert("Hazardous Seas Warning", "Moderate", "Immediate", "Observed")), "medium");
  assert.equal(band(alert("Flood Advisory", "Minor", "Expected", "Likely")), "low");
  assert.equal(band(alert("Coastal Flood Advisory", "Minor", "Immediate", "Observed")), "low");
  assert.equal(band(alert("Test Message", "Unknown", "Unknown", "Unknown")), "low");
});

test("NWS product tier caps lower products: Warning > Watch > Advisory > Statement", () => {
  assert.equal(band(alert("Tornado Watch", "Extreme", "Future", "Possible")), "high");
  assert.equal(band(alert("Flood Watch", "Severe", "Future", "Possible")), "high");
  assert.equal(band(alert("Wind Advisory", "Moderate", "Expected", "Likely")), "medium");
  assert.equal(band(alert("Extreme Cold Advisory", "Extreme", "Immediate", "Observed")), "medium");
  assert.equal(band(alert("Special Weather Statement", "Moderate", "Expected", "Observed")), "low");
  assert.equal(band(alert("Rip Current Statement", "Severe", "Expected", "Likely")), "low");
  // Within one CAP severity, a higher tier never scores below a lower one.
  const warning = nwsSeverityScore(alert("Flood Warning", "Severe", "Expected", "Likely"));
  const watch = nwsSeverityScore(alert("Flood Watch", "Severe", "Expected", "Likely"));
  const advisory = nwsSeverityScore(alert("Flood Advisory", "Severe", "Expected", "Likely"));
  const statement = nwsSeverityScore(alert("Flood Statement", "Severe", "Expected", "Likely"));
  assert.ok(warning >= watch && watch > advisory && advisory > statement);
});

test("Cancelled and past NWS alerts score low", () => {
  assert.equal(band(alert("Storm Watch", "Severe", "Past", "Observed")), "low");
  assert.equal(band(alert("Flood Warning", "Severe", "Immediate", "Observed", { messageType: "Cancel" })), "low");
});

function nwsFeature(id, event, severity, urgency, certainty) {
  return {
    id: `https://api.weather.gov/alerts/${id}`,
    geometry: { type: "Polygon", coordinates: [[[-135, 58], [-134, 58], [-134, 59], [-135, 59], [-135, 58]]] },
    properties: {
      id, event, severity, urgency, certainty,
      headline: `${event} issued December 14 at 5:52AM AKST until December 15 at 12:00AM AKST by NWS Juneau AK`,
      sent: "2026-12-14T14:52:00Z",
      effective: "2026-12-14T14:52:00Z",
      expires: "2026-12-15T09:00:00Z",
      web: `https://api.weather.gov/alerts/${id}`,
      senderName: "NWS Juneau AK",
    },
  };
}

test("Different NWS products from one office are not merged into one higher-severity record", () => {
  const now = new Date("2026-12-14T15:00:00Z");
  const gale = normalizeNwsAlert(nwsFeature("urn:gale", "Gale Warning", "Moderate", "Expected", "Likely"), now).event;
  const storm = normalizeNwsAlert(nwsFeature("urn:storm", "Storm Warning", "Severe", "Immediate", "Observed"), now).event;
  const galeUpdate = normalizeNwsAlert(nwsFeature("urn:gale-2", "Gale Warning", "Moderate", "Expected", "Likely"), now).event;
  const merged = mergeDuplicateEvents([gale, storm, galeUpdate]).map(toLegacyEvent);
  assert.equal(merged.length, 2);
  const galeRecord = merged.find((event) => event.subtype === "Gale Warning");
  assert.equal(galeRecord.severity, "medium");
  assert.equal(galeRecord.metadata.mergedSources.length, 2);
  assert.equal(merged.find((event) => event.subtype === "Storm Warning").severity, "high");
});

test("Conflict view explains an empty map when only unlocated headlines are loaded", () => {
  const leads = [
    { domain: "conflict-security", recordKind: "discovery-lead" },
    { domain: "conflict-security", recordKind: "discovery-lead" },
  ];
  const message = emptyDomainMessage("conflict-security", leads, true);
  assert.match(message, /No live source of located conflict events is connected/);
  assert.match(message, /2 records in this domain are leads or observations, not located event reports/);
  assert.match(emptyDomainMessage("conflict-security", [], true), /No live source of located conflict events/);
  assert.equal(emptyDomainMessage("conflict-security", [{ domain: "conflict-security", recordKind: "event" }], true), "");
});
