import assert from "node:assert/strict";
import test from "node:test";
import { coverageGrid, cellAt, unproject } from "../src/lib/feeds/coverage.js";
import { projectPoint } from "../src/lib/feeds/viewport.js";
import { osintEvent, HOUR } from "../src/lib/feeds/index.js";
const now = Date.now();
const make = (id, lon = 10, fields = {}) =>
  osintEvent({
    id,
    provider: "usgs",
    title: "Report " + id,
    category: "earthquake",
    startedAt: now - 30000,
    longitude: lon,
    latitude: 10,
    ...fields,
  });
test("heat bins wrap, preserve stale evidence and exclude unknown, estimated and future positions", () => {
  const rows = [
    make("a", 180),
    make("b", -180),
    make("stale", 2, { stale: true }),
    make("future", 1, { startedAt: now + 1 }),
    make("no", 1, { geographic: false }),
    make("sat", 1, { category: "satellite" }),
    { ...make("demo"), scope: "simulation" },
  ];
  const grid = coverageGrid(rows, now, 6, 4);
  assert.equal(grid.cells.size, 2);
  assert.equal(cellAt(grid, [-180, 10]).rows.length, 2);
  assert.equal(cellAt(grid, [2, 10]).tone, "stale");
  assert.equal(cellAt(grid, [33, 0]), undefined);
  assert.equal(coverageGrid([make("old", 5, { startedAt: now - 7 * HOUR })], now, 6, 1).cells.size, 0);
});
test("polygons remain areas and never become point readings", () => {
  const area = make("alert", 3, {
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [3, 3],
          [4, 4],
          [3, 5],
          [3, 3],
        ],
      ],
    },
  });
  const g = coverageGrid([area], now, 24, 4);
  assert.equal(g.cells.size, 0);
  assert.equal(g.areas.length, 1);
});
test("hit testing matches rotated globe, flat projection and antimeridian", () => {
  for (const flat of [false, true]) {
    const v = { w: 900, h: 500, r: 220, lat: 0.4, lon: 3.1, flat };
    const p = unproject(projectPoint([-175, 32], v), v);
    assert.ok(Math.abs(p[0] + 175) < 1e-5 && Math.abs(p[1] - 32) < 1e-5);
    if (!flat) assert.equal(unproject([0, 0], v), null);
  }
});
import {
  visits,
  briefing,
  comparePlaces,
  timeline,
  incidentJournal,
} from "../src/lib/impact-engine/insights.js";
import { adaptiveQuality } from "../src/map/impact-quality.js";
test("visit delta survives a reload without persisting titles, provider IDs, tracks or personal records", () => {
  let saved;
  const storage = { getItem: () => saved, setItem: (_, s) => (saved = s) };
  const a = make("private-marker"),
    b = make("two");
  const v = visits(storage, now);
  v.remember([a, { ...b, scope: "private" }, make("plane", 12, { category: "aircraft" })], now);
  assert.equal(JSON.parse(saved).keys.length, 1);
  assert.doesNotMatch(saved, /private-marker|usgs|Report|plane|longitude|point/);
  const rows = [{ ...a, severity: 90 }, b, make("position", 12, { category: "vessel" })];
  const after = visits(storage, now + 50);
  const summary = briefing(rows, now + 50, 6, after.compare(rows));
  assert.equal(summary.added, 1);
  assert.equal(summary.revised, 1);
  assert.equal(summary.items[0].e.severity, 90);
  after.mark(rows);
  assert.equal(briefing(rows, now + 50, 6, after.compare(rows)).items.length, 0);
  assert.equal(visits(storage, now + 25 * HOUR).compare(rows).at, undefined);
  const blocked = visits({
    getItem() {
      throw Error("disabled");
    },
    setItem() {
      throw Error("disabled");
    },
  });
  blocked.remember(rows, now);
  assert.equal(blocked.stored, false);
});
test("comparison uses the same buckets, real area intersection and no missing locations", () => {
  const p = make("P", 10, { startedAt: now - 6 * HOUR }),
    q = make("Q", 30, { startedAt: now });
  const area = make("alert", 3, {
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [9, 9],
          [11, 9],
          [11, 11],
          [9, 11],
          [9, 9],
        ],
      ],
    },
  });
  const [a, b] = comparePlaces(
    [p, q, area, make("missing", 10, { geographic: false }), make("flight", 10, { category: "aircraft" })],
    [
      { point: [10, 10], radius: 1 },
      { point: [30, 10], radius: 1 },
    ],
    now,
    6,
  );
  assert.deepEqual(
    a.events.map((e) => e.id),
    ["alert", "P"],
  );
  assert.equal(a.bars[0], 1);
  assert.equal(b.bars[11], 1);
  assert.equal(b.events.length, 1);
});
test("timeline separates publication, ingestion and revisions, with no replay lookahead or inferred resolutions", () => {
  const a = make("q"),
    b = make("b", 1, { provider: "gdacs", startedAt: now - 60000, sourceUrl: "javascript:void(0)" });
  a.related = [b, b];
  const j = incidentJournal();
  j.capture([a], now);
  j.capture([{ ...a, stale: true }], now + 100);
  j.capture([{ ...a, severity: 80 }], now + 200);
  j.capture([], now + 300);
  const steps = timeline(a, j, now + 300);
  assert.equal(steps.length, 5);
  assert.equal(steps[0].sourceUrl, null);
  assert.equal(steps[0].id, "b");
  assert.equal(steps.at(-1).detail, "Score unknown → 80");
  assert.equal(timeline(a, j, now + 110).length, 4);
  assert.equal(timeline(a, j, now - 40000).length, 0);
});
test("adaptive mode needs sustained pressure, ignores idle gaps, recovers slowly and resets", () => {
  const control = adaptiveQuality();
  let t = 1;
  const ticks = (count, ms) => {
    for (let i = 0; i < count; i++) control.sample((t += ms), true);
  };
  ticks(60, 40);
  assert.equal(control.tier, 0);
  control.sample((t += 900), false);
  ticks(73, 40);
  assert.equal(control.tier, 1);
  ticks(100, 16);
  assert.equal(control.tier, 1);
  ticks(400, 16);
  assert.equal(control.tier, 0);
  ticks(500, 40);
  assert.equal(control.tier, 2);
  control.reset();
  assert.equal(control.tier, 0);
});
test("when a provider returns its original reports stay read, first-visible reports count and linked revisions register", () => {
  let saved;
  const store = { getItem: () => saved, setItem: (_, x) => (saved = x) };
  const a = make("first"),
    b = make("second"),
    later = make("later", 10, { startedAt: now + 20 }),
    linked = make("linked", 10, { provider: "other" });
  a.related = [linked];
  visits(store, now).remember([a, b, later], now);
  visits(store, now + 10).remember([b], now + 10);
  const v = visits(store, now + 30);
  assert.equal(v.compare([a]).change(a), undefined);
  const revised = { ...a, related: [{ ...linked, title: "Revised source title" }] };
  assert.equal(v.compare([revised]).change(revised), "updated");
  assert.equal(v.compare([later]).change(later), "new");
  assert.equal(
    comparePlaces(
      [{ ...a, related: [{ ...linked, timestamp: now + 30 }] }],
      [{ point: [10, 10], radius: 2 }],
      now,
      6,
    )[0].sources,
    1,
  );
});
