import fc from "fast-check";
import { test } from "node:test";
import assert from "node:assert/strict";
import { osintEvent, replayBuffer, HOUR } from "../src/lib/feeds/index.js";
import { match } from "../src/lib/impact-engine/index.js";

test("timeline model never serves a future capture or expired event", () => {
  fc.assert(
    fc.property(fc.array(fc.nat(10000), { minLength: 1, maxLength: 30 }), fc.nat(11000), (times, query) => {
      const store = replayBuffer(6);
      const ordered = times.sort((a, b) => a - b);
      ordered.forEach((at, i) => store.add(at, [{ timestamp: at, expires: at + 250, revision: i }]));
      const index = ordered.findLastIndex((at) => at <= query);
      const valid = index >= Math.max(0, ordered.length - 6) && query < ordered[index] + 250;
      assert.deepEqual(
        store.at(query).map((r) => r.revision),
        valid ? [index] : [],
      );
    }),
  );
});
test("flight destination and lookahead model agree across arrival boundaries", () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 1, max: 168 }),
      fc.integer({ min: 1, max: 180 }),
      fc.integer({ min: 1, max: 200 }),
      (window, delay, duration) => {
        const p = {
          lookahead: window,
          flights: [
            { name: "Example", from: "LAX", to: "JFK", start: delay * HOUR, end: (delay + 6) * HOUR },
          ],
        };
        const e = osintEvent({
          id: "test",
          startedAt: 0,
          expires: duration * HOUR,
          category: "airspace",
          metadata: { airport: "JFK" },
        });
        assert.equal(match(p, [e], 0).length, Number(delay <= window && delay + 6 <= duration));
      },
    ),
  );
});
