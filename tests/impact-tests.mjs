import { test } from "node:test";
import assert from "node:assert/strict";
import { osintEvent } from "../src/lib/feeds/index.js";
import { match, scenario } from "../src/lib/impact-engine/index.js";
const now = Date.UTC(2026, 11, 13, 12);
test("JFK ground stop and NWS polygon match a scheduled flight through the same projection", () => {
  const sample = scenario("jfk", now);
  const hits = match(sample.profile, sample.events, now);
  assert.equal(hits.filter((h) => h.kind === "flight").length, 2);
  const middle = osintEvent({
    id: "nws",
    provider: "nws-alerts",
    category: "storm",
    startedAt: now,
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [-99, 38],
          [-96, 38],
          [-96, 42],
          [-99, 42],
          [-99, 38],
        ],
      ],
    },
  });
  assert.equal(match(sample.profile, [middle], now)[0].kind, "flight");
});
