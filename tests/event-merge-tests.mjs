// mergeDuplicateEvents looks records up by id, category and time instead of testing every pair.
// arePotentialDuplicates stays the only rule: these tests compare the merge with testing every pair.
import test from "node:test";
import assert from "node:assert/strict";
import * as fc from "fast-check";
import { arePotentialDuplicates, mergeDuplicateEvents } from "../src/events/event-deduplication.js";

const NOW = Date.parse("2026-12-25T12:00:00Z");

/** Which input records end up in one kept record, by testing every pair in order. */
function everyPair(events) {
  const kept = [];
  for (const event of events) {
    const existing = kept.find((record) => arePotentialDuplicates(record.event, event));
    if (!existing) { kept.push({ event: { ...event }, members: [event.sourceUrl] }); continue; }
    const starts = [existing.event.startedAt, event.startedAt].filter(Boolean).map((value) => Date.parse(value));
    existing.event.startedAt = starts.length ? new Date(Math.min(...starts)).toISOString() : null;
    existing.members.push(event.sourceUrl);
  }
  return kept.map((record) => record.members);
}

// Small pools, so ids, places, titles and times collide often. Hours sit around the 2-minute, 6-hour and 24-hour limits.
const record = fc.record({
  provider: fc.constantFrom("usgs", "gdacs", "eonet", "nws-alerts"),
  providerEventId: fc.constantFrom(null, "1", "2", "3", "4", "5", "6"),
  category: fc.constantFrom("earthquake", "storm", "wildfire"),
  subtype: fc.constantFrom(null, "Gale Warning", "Storm Warning"),
  title: fc.constantFrom("Tropical Cyclone ZITA-26", "Tropical Cyclone 08P", "M 5.1 earthquake near Tonga", "Gale Warning: Dixon Entrance", "Wildfire in Oregon"),
  latitude: fc.constantFrom(null, -18, -18.2, -17.2, 40),
  longitude: fc.constantFrom(-150, -150.1, -149),
  startedAt: fc.constantFrom(null, 0, 0.02, 0.05, 3, 6, 6.5, 23, 24, 25, 48).map((hours) => (hours === null ? null : new Date(NOW - hours * 3600000).toISOString())),
});

test("the merge joins exactly the records that testing every pair joins", () => {
  let joined = 0;
  fc.assert(fc.property(fc.array(record, { maxLength: 40 }), (records) => {
    const events = records.map((event, index) => ({ ...event, id: String(index), sourceUrl: `https://source.test/${index}`, metadata: {} }));
    const expected = everyPair(events);
    if (expected.length < events.length) joined += 1;
    assert.deepEqual(mergeDuplicateEvents(events).map((event) => event.metadata.mergedSources.map((source) => source.sourceUrl)), expected);
  }), { numRuns: 400 });
  assert.ok(joined > 50, `too few runs contained duplicates: ${joined}`);
});

test("a kept record that gets its time from a second copy still joins a later report nearby", () => {
  const base = { provider: "gdacs", providerEventId: "1", category: "wildfire", title: "Wildfire in Oregon", latitude: 44, longitude: -121, startedAt: null, metadata: {} };
  const timed = { ...base, startedAt: "2026-12-25T10:00:00Z" };
  const other = { ...timed, provider: "eonet", providerEventId: "9", startedAt: "2026-12-25T11:00:00Z" };
  assert.equal(mergeDuplicateEvents([base, timed, other]).length, 1);
});
