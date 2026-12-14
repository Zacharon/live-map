import { watchChanges, orderFeed, findPlaces } from "../src/lib/feeds/watch.js";
import test from "node:test";
import assert from "node:assert/strict";
import { inView, trackingBox } from "../src/lib/feeds/viewport.js";
import { RAD } from "../src/lib/feeds/geography.js";
import { validateBbox } from "../src/moving-objects/schema.js";
import {
  viewportCircle,
  fetchBoundedPublicJson,
  withinBbox,
} from "../src/data/providers/public-tracking-fetch.js";
import { boundedText, sources, feedCache } from "../src/lib/feeds/server.js";
import { hostedFeeds } from "../netlify/functions/impact-feeds.mjs";

const camera = { lon: -60 * RAD, lat: -3 * RAD, w: 800, h: 600, bottom: 600, r: 5300, flat: false };
test("northern Brazil, back hemisphere, absent locations and drawer occlusion", () => {
  for (const flat of [true, false]) {
    const view = { ...camera, flat };
    assert.equal(inView({ point: [-60, -3] }, view), true);
    assert.equal(inView({ point: [-59, -3] }, { ...view, right: 430 }), false);
    assert.equal(inView({ point: [-60, -4] }, { ...view, bottom: 330 }), false);
    for (const point of [[-74, 40], [120, 3], [-46, -23], null]) assert.equal(inView({ point }, view), false);
  }
});
test("date line is continuous near the camera and hidden from the other side", () => {
  for (const flat of [true, false]) {
    const view = { ...camera, flat, lon: 179 * RAD };
    assert.ok(inView({ point: [-179.9, -3] }, view));
    assert.ok(!inView({ point: [0, -3] }, view));
    const ring = [
      [179, -5],
      [-179, -5],
      [-179, 0],
      [179, 0],
      [179, -5],
    ];
    assert.ok(
      !inView({ point: ring[0], geometry: { type: "Polygon", coordinates: [ring] } }, { ...view, lon: 0 }),
    );
  }
});
test("intersecting and enclosing polygons survive clipping, excluding holes", () => {
  function box(w, e, s, n) {
    return [
      [w, s],
      [w, n],
      [e, n],
      [e, s],
      [w, s],
    ];
  }
  const event = (...rings) => ({
    point: rings[0][0],
    geometry: { type: "MultiPolygon", coordinates: [rings] },
  });
  const outer = box(-72, -48, -13, 7),
    hole = box(-69, -51, -10, 4);
  assert.ok(inView(event(outer), camera));
  assert.ok(!inView(event(outer, hole), camera));
  assert.ok(inView(event(box(-69, -51, -4, -3)), camera));
  assert.ok(!inView(event(box(-88, -80, -8, 2)), camera));
});
test("air and sea areas are coarse, bounded and handle the antimeridian", () => {
  for (const kind of ["aircraft", "vessel"]) {
    for (const xy of [
      [-60.02, -3.12],
      [25, 60],
      [16, 83],
      [4, -79],
      [179, 0],
    ]) {
      const box = validateBbox(trackingBox(xy, kind).join(","));
      assert.ok(box.valid);
      if (xy[0] === 179) assert.ok(box.bbox.antimeridian);
      else assert.ok(viewportCircle(box.bbox).radiusKm <= (kind === "vessel" ? 250 : 250 * 1.852));
    }
  }
  assert.deepEqual(trackingBox([-60.021, -3.121], "aircraft"), trackingBox([-60, -3], "aircraft"));
  assert.throws(() => trackingBox([181, 0], "aircraft"));
});
test("aircraft 429 cools down all regions and consumes one attempted read", async () => {
  let requests = 0;
  const url = "https://api.adsb.lol/v2/point/40/-73/120";
  const opts = {
    providerId: "adsb-lol",
    now: 1000000000,
    fetchImpl: async () => {
      requests++;
      return new Response("", { status: 429, headers: { "retry-after": "600" } });
    },
  };
  await assert.rejects(fetchBoundedPublicJson(url, opts), /429/);
  await assert.rejects(fetchBoundedPublicJson(url + "0", { ...opts, now: opts.now + 180000 }), /budget/);
  assert.equal(requests, 1);
});
test("zero-key supplemental release fails closed for unreviewed feeds and malformed TLEs", async () => {
  for (const id of ["office-news", "principal-news", "cloudflare-news", "openai-status"])
    assert.ok(!hostedFeeds.has(id));
  assert.throws(() => sources.satnogs[1]('[{"tle0":"0 bad","tle1":"junk","tle2":"junk"}]'));
  await assert.rejects(
    boundedText(new Response("x", { headers: { "Content-Length": "1048577" } })),
    /exceeds/,
  );
  await assert.rejects(boundedText(new Response("two"), 2), /exceeds/);
});

test("cold satellite failures retry with backoff and respect provider pauses", async () => {
  let now = 1,
    calls = 0;
  const read = feedCache(
    async () => {
      calls++;
      return new Response("", { status: 503, headers: { "retry-after": calls === 1 ? "0" : "2400" } });
    },
    () => now,
  );
  assert.equal((await read("satnogs")).next, 600001);
  now += 599999;
  assert.equal((await read("satnogs")).cached, true);
  now++;
  assert.equal((await read("satnogs")).next, 3000001);
  assert.equal(calls, 2);
});

test("Watch revisions key by provider and ignore orbital clocks and private watches", () => {
  const report = {
    id: "x",
    provider: "test",
    scope: "public",
    category: "storm",
    title: "Storm",
    severity: null,
    point: [-60, -3],
  };
  const changes = watchChanges();
  changes.mark([report]);
  const revised = { ...report, severity: 80 },
    other = { ...report, provider: "two", point: [15, 50] };
  const sat = { ...report, id: "y", category: "satellite" },
    zone = { ...report, id: "z", scope: "reference" };
  const before = [revised, other, sat, zone];
  const { change } = changes.compare(before);
  assert.deepEqual(before.map(change), ["updated", "new", undefined, undefined]);
  assert.equal(changes.compare([{ ...report, stale: true }]).change(report), undefined);
  assert.deepEqual(orderFeed([other, report], "distance", [-60, -3]), [report, other]);
  assert.equal(findPlaces("JFK")[0].point[0], -73.7781);
  assert.equal(findPlaces("Brazil")[0].label, "Brazil");
});

test("one radius covers a narrow date-line crossing without admitting the far side", () => {
  for (const lon of [-179, 179]) {
    const box = validateBbox(trackingBox([lon, 2], "aircraft").join(",")).bbox;
    const circle = viewportCircle(box);
    assert.ok(circle && Math.abs(circle.longitude - lon) < 1e-6 && circle.radiusKm <= 250 * 1.852);
    for (const longitude of [-179.7, 179.7]) assert.ok(withinBbox({ longitude, latitude: 2 }, box));
    assert.ok(!withinBbox({ longitude: 0, latitude: 2 }, box));
    assert.ok(!withinBbox({ longitude: 179, latitude: 42 }, box));
    assert.equal(viewportCircle({ ...box, antimeridian: false }), null);
  }
});
