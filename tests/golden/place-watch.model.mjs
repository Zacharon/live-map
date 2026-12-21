// Model-based tests for place watches: sequences of create / refresh / disable /
// remove / reload-from-storage against a tiny reference model.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as fc from "fast-check";
import {
  checkPlaceWatch,
  createPlaceWatch,
  eventsInPlaceWatch,
  haversineKm,
  loadPlaceWatches,
  PLACE_WATCH_LIMIT,
  PLACE_WATCH_RADII_KM,
  savePlaceWatches,
} from "../../src/alerts/place-watch.js";

/**
 * @typedef {{ lat: number, lon: number }} Point
 * @typedef {{ id: string, title: string, [key: string]: unknown }} FeedEvent
 * @typedef {{ kind: "mapped", id: string, point: Point, shape: "lat" | "latitude" | "coordinates" }
 *   | { kind: "unmapped", id: string, point: Point, why: "geographic-false" | "not-mapped" | "null" | "empty" | "boolean" | "missing" }} EventSpec
 * @typedef {{ kind: "create", site: number, radius: number }
 *   | { kind: "refresh", events: number[] }
 *   | { kind: "disable", index: number }
 *   | { kind: "remove", index: number }
 *   | { kind: "reload" }} Command
 * @typedef {{ id: string, center: Point, radiusKm: number, enabled: boolean, primed: boolean, seen: Set<string> }} ModelWatch
 */

/** Reference great-circle distance via 3D unit vectors (independent of the haversine under test). */
function referenceKm(/** @type {Point} */ a, /** @type {Point} */ b) {
  const v = (/** @type {Point} */ p) => {
    const lat = (p.lat * Math.PI) / 180, lon = (p.lon * Math.PI) / 180;
    return [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
  };
  const [x1, y1, z1] = v(a), [x2, y2, z2] = v(b);
  const cross = Math.hypot(y1 * z2 - z1 * y2, z1 * x2 - x1 * z2, x1 * y2 - y1 * x2);
  return 6371.0088 * Math.atan2(cross, x1 * x2 + y1 * y2 + z1 * z2);
}

/** Watch sites, including the antimeridian and both poles. */
const SITES = [
  { lat: 35.6, lon: 140.1 }, { lat: 0, lon: 179.95 }, { lat: -16.5, lon: -179.9 },
  { lat: 89.6, lon: 10 }, { lat: -89.7, lon: -120 }, { lat: 51.5, lon: -0.05 },
];
const wrapLon = (/** @type {number} */ lon) => ((((lon + 180) % 360) + 360) % 360) - 180;
const clampLat = (/** @type {number} */ lat) => Math.max(-90, Math.min(90, lat));
const MARGIN_KM = 0.01; // distances this close to a radius are not judged

/** @param {EventSpec} spec @returns {FeedEvent} */
function toEvent(spec) {
  const base = { id: spec.id, title: `Report ${spec.id}` };
  const { lat, lon } = spec.point;
  if (spec.kind === "mapped") {
    if (spec.shape === "lat") return { ...base, lat, lon };
    if (spec.shape === "latitude") return { ...base, latitude: lat, longitude: lon };
    return { ...base, coordinates: { lat, lon } };
  }
  switch (spec.why) {
    case "geographic-false": return { ...base, geographic: false, lat, lon };
    case "not-mapped": return { ...base, mapDisplayStatus: "not-mapped", lat, lon };
    case "null": return { ...base, lat: null, lon: null };
    case "empty": return { ...base, lat: "", lon: "" };
    case "boolean": return { ...base, lat: true, lon: false };
    case "missing": return base;
  }
}

const pointNear = fc.record({ site: fc.integer({ min: 0, max: SITES.length - 1 }), dLat: fc.double({ min: -6, max: 6, noNaN: true }), dLon: fc.double({ min: -8, max: 8, noNaN: true }) })
  .map(({ site, dLat, dLon }) => ({ lat: clampLat(SITES[site].lat + dLat), lon: wrapLon(SITES[site].lon + dLon) }));

const pointClose = fc.record({ site: fc.integer({ min: 0, max: SITES.length - 1 }), dLat: fc.double({ min: -2.5, max: 2.5, noNaN: true }), dLon: fc.double({ min: -3, max: 3, noNaN: true }) })
  .map(({ site, dLat, dLon }) => ({ lat: clampLat(SITES[site].lat + dLat), lon: wrapLon(SITES[site].lon + dLon) }));

/** A pool of up to 40 uniquely-identified events. */
const eventPool = fc.array(fc.oneof(
  { weight: 5, arbitrary: fc.record({ point: pointClose, shape: fc.constantFrom("lat", "latitude", "coordinates") }).map((e) => ({ kind: "mapped", ...e })) },
  { weight: 2, arbitrary: fc.record({ point: pointClose, why: fc.constantFrom("geographic-false", "not-mapped", "null", "empty", "boolean", "missing") }).map((e) => ({ kind: "unmapped", ...e })) },
), { minLength: 1, maxLength: 40, size: "large" }).map((specs) => specs.map((spec, i) => /** @type {EventSpec} */ ({ ...spec, id: `ev-${i}` })));

/** @param {number} poolSize @returns {fc.Arbitrary<Command>} */
const command = (poolSize) => fc.oneof(
  { weight: 3, arbitrary: fc.record({ site: fc.integer({ min: 0, max: SITES.length - 1 }), radius: fc.constantFrom(...PLACE_WATCH_RADII_KM) }).map((c) => /** @type {Command} */ ({ kind: "create", ...c })) },
  { weight: 5, arbitrary: fc.subarray([...Array(poolSize).keys()]).map((events) => /** @type {Command} */ ({ kind: "refresh", events })) },
  { weight: 1, arbitrary: fc.nat(12).map((index) => /** @type {Command} */ ({ kind: "disable", index })) },
  { weight: 1, arbitrary: fc.nat(12).map((index) => /** @type {Command} */ ({ kind: "remove", index })) },
  { weight: 2, arbitrary: fc.constant(/** @type {Command} */ ({ kind: "reload" })) },
);

test("watch lifecycle: each (watch, event) alerts at most once, priming never alerts, disabled and unmapped never alert", async () => {
  // Priming needs real data: a watch created while nothing is loaded stays
  // unprimed and primes, silently, on the first non-empty load.
  let totalAlerts = 0, reloads = 0;
  const scenario = eventPool.chain((pool) => fc.tuple(fc.constant(pool), fc.array(command(pool.length), { maxLength: 40, size: "large" })));
  await fc.assert(fc.property(scenario, ([pool, commands]) => {
    const memory = new Map();
    const storage = { getItem: (/** @type {string} */ k) => memory.get(k) ?? null, setItem: (/** @type {string} */ k, /** @type {string} */ v) => { memory.set(k, v); return true; } };
    /** @type {any[]} */
    let watches = [];
    /** @type {ModelWatch[]} */
    const model = [];
    /** @type {FeedEvent[]} */
    let loaded = [];
    /** @type {Set<string>} */
    const alerted = new Set();
    let now = Date.parse("2026-12-07T00:00:00Z");

    /** In range by the reference distance, or undefined when too close to call. */
    const judge = (/** @type {ModelWatch} */ w, /** @type {EventSpec} */ spec) => {
      if (spec.kind !== "mapped") return false;
      const d = referenceKm(w.center, spec.point);
      return Math.abs(d - w.radiusKm) < MARGIN_KM ? undefined : d <= w.radiusKm;
    };
    const specById = new Map(pool.map((spec) => [spec.id, spec]));

    for (const cmd of commands) {
      now += 60_000;
      if (cmd.kind === "create") {
        if (watches.length >= PLACE_WATCH_LIMIT) continue;
        const site = SITES[cmd.site];
        const draft = createPlaceWatch({ name: `Site ${cmd.site}`, lat: site.lat, lon: site.lon, radiusKm: cmd.radius, now });
        const first = checkPlaceWatch(draft, loaded, now);
        assert.deepEqual(first.newMatches, [], "the first check after creation never alerts");
        watches.push(first.watch);
        const m = { id: draft.id, center: { lat: draft.lat, lon: draft.lon }, radiusKm: cmd.radius, enabled: true, primed: loaded.length > 0, seen: new Set() };
        assert.equal(first.watch.primed, m.primed, "a watch primes only against loaded data");
        for (const e of loaded) { const spec = specById.get(e.id); if (spec && judge(m, spec) !== false) m.seen.add(e.id); }
        model.push(m);
      } else if (cmd.kind === "refresh") {
        loaded = cmd.events.map((i) => toEvent(pool[i]));
        watches = watches.map((watch, wi) => {
          const m = model[wi];
          const { watch: next, newMatches } = checkPlaceWatch(watch, loaded, now);
          const got = newMatches.map((match) => String(match.event.id));
          if (!m.enabled) assert.deepEqual(got, [], "a disabled watch never alerts");
          const priming = m.enabled && !m.primed;
          if (priming) {
            assert.deepEqual(got, [], `priming on the first real data never alerts (${loaded.length} loaded)`);
            m.primed = loaded.length > 0;
          }
          for (const id of got) {
            const spec = /** @type {EventSpec} */ (specById.get(id));
            assert.equal(spec.kind, "mapped", `unmapped event ${id} alerted`);
            assert.notEqual(judge(m, spec), false, `${id} alerted outside the radius`);
            assert.ok(!m.seen.has(id), `${id} alerted after it was seen`);
            const pair = `${m.id}|${id}`;
            assert.ok(!alerted.has(pair), `${pair} alerted twice`);
            alerted.add(pair);
            totalAlerts++;
          }
          if (m.enabled) {
            for (const e of loaded) {
              const spec = /** @type {EventSpec} */ (specById.get(e.id));
              const verdict = judge(m, spec);
              if (!priming && verdict === true && !m.seen.has(e.id)) assert.ok(got.includes(e.id), `${e.id} in range and new, but no alert`);
              if (verdict !== false) m.seen.add(e.id);
            }
          }
          return next;
        });
      } else if (cmd.kind === "disable") {
        if (!watches.length) continue;
        const i = cmd.index % watches.length;
        watches[i] = { ...watches[i], enabled: false };
        model[i].enabled = false;
      } else if (cmd.kind === "remove") {
        if (!watches.length) continue;
        const i = cmd.index % watches.length;
        watches.splice(i, 1);
        model.splice(i, 1);
      } else {
        savePlaceWatches(watches, storage);
        const reloaded = loadPlaceWatches(storage);
        assert.deepEqual(reloaded, watches, "a storage round trip keeps every watch as it was");
        watches = reloaded;
        reloads += watches.length ? 1 : 0;
      }
      savePlaceWatches(watches, storage);
    }
  }), { numRuns: 300 });
  assert.ok(totalAlerts > 300 && reloads > 50, `the scenarios are not vacuous (${totalAlerts} alerts, ${reloads} reloads)`);
});

test("a stored watch with corrupt fields loads without throwing and never alerts on its first check", async () => {
  const garbage = fc.oneof(fc.anything(), fc.array(fc.oneof(fc.string(), fc.integer(), fc.constant(null), fc.object())));
  const site = SITES[0];
  const events = Array.from({ length: 30 }, (_, i) => ({ id: `ev-${i}`, title: "x", lat: site.lat + (i % 5) * 0.01, lon: site.lon }));
  await fc.assert(fc.property(fc.record({ primed: garbage, seenEventIds: garbage, enabled: garbage, lastAlertAt: garbage, id: garbage }, { requiredKeys: [] }), (fields) => {
    const memory = new Map();
    const storage = { getItem: (/** @type {string} */ k) => memory.get(k) ?? null, setItem: (/** @type {string} */ k, /** @type {string} */ v) => { memory.set(k, v); return true; } };
    const watch = { ...createPlaceWatch({ name: "Site", lat: site.lat, lon: site.lon, radiusKm: 25, now: 1 }), ...fields };
    memory.set("liveMapPlaceWatches", JSON.stringify([watch]));
    const stored = JSON.parse(memory.get("liveMapPlaceWatches"))[0];
    const [loaded] = loadPlaceWatches(storage);
    assert.ok(loaded, "a watch with a usable place is kept");
    const first = checkPlaceWatch(loaded, events, 2);
    // A watch whose seen list was valid keeps it; any other first check is a silent prime.
    const seenOk = Array.isArray(stored.seenEventIds) && stored.seenEventIds.every((/** @type {unknown} */ key) => typeof key === "string" && key.length > 0);
    const trusted = seenOk && stored.primed === true;
    if (!trusted) assert.deepEqual(first.newMatches, [], "a repaired watch re-primes instead of alerting");
    const again = checkPlaceWatch(first.watch, events, 3);
    assert.deepEqual(again.newMatches, [], "nothing alerts twice");
    savePlaceWatches([again.watch], storage);
    assert.deepEqual(loadPlaceWatches(storage), [again.watch], "a repaired watch round-trips unchanged");
  }), { numRuns: 500 });
});

test("haversine agrees with an independent reference, including antimeridian and poles", async () => {
  const anyPoint = fc.record({ lat: fc.double({ min: -90, max: 90, noNaN: true }), lon: fc.double({ min: -180, max: 180, noNaN: true }) });
  await fc.assert(fc.property(fc.oneof(anyPoint, pointNear), fc.oneof(anyPoint, pointNear), (a, b) => {
    const d = haversineKm(a, b);
    assert.ok(Math.abs(d - referenceKm(a, b)) < 1e-6 * Math.max(1, d) + 1e-6, `${JSON.stringify([a, b])}`);
    assert.ok(Math.abs(d - haversineKm(b, a)) < 1e-9 * Math.max(1, d));
  }), { numRuns: 1000 });
  // Fixed antimeridian and pole checks: short hops must stay short.
  assert.ok(haversineKm({ lat: 0, lon: 179.9 }, { lat: 0, lon: -179.9 }) < 23);
  assert.ok(haversineKm({ lat: 89.9, lon: 0 }, { lat: 89.9, lon: 180 }) < 23);
  assert.ok(Math.abs(haversineKm({ lat: 90, lon: 0 }, { lat: -90, lon: 0 }) - Math.PI * 6371.0088) < 1e-6);
});

test("matching across the antimeridian and near the poles agrees with the reference", async () => {
  const watchArb = fc.record({ site: fc.integer({ min: 0, max: SITES.length - 1 }), radius: fc.constantFrom(...PLACE_WATCH_RADII_KM) });
  await fc.assert(fc.property(watchArb, fc.array(pointNear, { maxLength: 30 }), ({ site, radius }, points) => {
    const watch = createPlaceWatch({ name: "Site", lat: SITES[site].lat, lon: SITES[site].lon, radiusKm: radius, now: 1 });
    const events = points.map((point, i) => ({ id: `p${i}`, title: "x", lat: point.lat, lon: point.lon }));
    const matched = new Set(eventsInPlaceWatch(watch, events).map((m) => m.event.id));
    events.forEach((event, i) => {
      const d = referenceKm({ lat: watch.lat, lon: watch.lon }, points[i]);
      if (Math.abs(d - radius) < MARGIN_KM) return;
      assert.equal(matched.has(event.id), d <= radius, `${event.id} at ${d.toFixed(3)} km of ${radius}`);
    });
  }), { numRuns: 500 });
  // Concrete: a report 10 km across the date line matches; one 10 km from a pole on the far side matches.
  const fiji = createPlaceWatch({ name: "Date line", lat: -16.5, lon: 179.95, radiusKm: 25, now: 1 });
  assert.equal(eventsInPlaceWatch(fiji, [{ id: "a", lat: -16.5, lon: -179.97 }]).length, 1);
  const pole = createPlaceWatch({ name: "Pole", lat: 89.95, lon: 0, radiusKm: 25, now: 1 });
  assert.equal(eventsInPlaceWatch(pole, [{ id: "b", lat: 89.95, lon: 180 }]).length, 1);
});
