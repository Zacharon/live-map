import assert from "node:assert/strict";
import test from "node:test";
import { createReporter, validateEventPayload } from "../scripts/lib/live-map-checks.mjs";

function errors(fields, partial = false) {
  const reporter = createReporter();
  const event = { id: "sample", lat: 0, lon: 0, sourceName: "Demo", sourceUrl: "https://example.invalid/", ...fields };
  validateEventPayload({
    events: [event], generatedAt: Date.now(),
    sourceStatus: { demo: { ok: !partial, status: partial ? "down" : "ok" } },
    ...(partial ? { mode: "partial-netlify-function", errors: ["offline"] } : {}),
  }, reporter);
  return reporter.failed.map(check => check.name);
}

for (const value of ["", "  ", false, true, [], [0], {}, null, Infinity]) {
  test("invalid coordinate: " + String(value) + " (" + typeof value + ")", () => {
    for (const [key, alternate] of [["lat", "latitude"], ["lon", "longitude"]]) {
      assert.deepEqual(errors({ [key]: value, [alternate]: value }), ["event API coordinates"]);
    }
  });
}

test("preserve valid zero, bounds, numeric strings, aliases and non-geographic records", () => {
  for (const fields of [{}, { lat: "-90", lon: "180" }, { lat: 90, lon: -180 },
    { lat: null, latitude: "0", lon: null, longitude: " 0 " }, { geographic: false, lat: null, lon: null }]) {
    assert.deepEqual(errors(fields), []);
  }
  assert.deepEqual(errors({ lat: 91 }), ["event API coordinates"]);
  assert.deepEqual(errors({ lon: -181 }), ["event API coordinates"]);
});

test("require a nonblank source label and valid URL", () => {
  for (const sourceName of ["", "  ", true, {}, ["agency"]]) {
    assert.deepEqual(errors({ sourceName }), ["event API attribution"]);
  }
  assert.deepEqual(errors({ sourceName: " ", source: " Agency " }), []);
  assert.deepEqual(errors({ sourceName: null, source: " ", providerName: "Agency" }), []);
  assert.deepEqual(errors({ sourceUrl: "" }), ["event API attribution"]);
});

test("partial feeds permit provider failures but still check each event", () => {
  assert.deepEqual(errors({}, true), []);
  assert.deepEqual(errors({ lat: false, sourceName: " " }, true), ["event API coordinates", "event API attribution"]);
});
