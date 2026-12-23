import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { between, project, sunPosition, unproject, wrapLon } from "../src/map/globe-math.js";
import { duskAt, tileSources } from "../src/map/earth-tiles.js";
import { createCanvasTiles } from "../src/map/canvas-tiles.js";
import { KINDS, kindId, symbolMarkup, toolKindId } from "../src/map/report-symbols.js";
import { mapKeyRows } from "../src/ui/osint-dashboard-v2/legend-panel.js";

const near = (actual, wanted, within, what) => assert.ok(Math.abs(actual - wanted) <= within, `${what}: ${actual}, wanted ${wanted}`);

test("The night falls where it really is", () => {
  // Equinox and solstice times from the US Naval Observatory, in UTC.
  near(sunPosition(Date.parse("2026-03-20T14:46:00Z")).lat, 0, 0.1, "equinox");
  near(sunPosition(Date.parse("2026-06-21T08:24:00Z")).lat, 23.44, 0.1, "June solstice");
  near(sunPosition(Date.parse("2026-12-21T20:50:00Z")).lat, -23.44, 0.1, "December solstice");
  // The equation of time passes zero in mid April, so noon UTC has the sun over Greenwich.
  near(sunPosition(Date.parse("2026-04-15T12:00:00Z")).lon, 0, 0.5, "noon at Greenwich");
  near(sunPosition(Date.parse("2026-04-15T00:00:00Z")).lon % 360, -180, 0.5, "midnight at Greenwich");
});

test("A point on the globe goes to the screen and back", () => {
  const view = { lat: 35, lon: 140 };
  for (const [lat, lon] of [[35, 140], [60, 170], [-10, 120], [5, -170]]) {
    const at = project(view, lat, lon), back = unproject(view, at.x, at.y);
    assert.ok(at.z > 0);
    near(back.lat, lat, 1e-9, "latitude");
    near(wrapLon(back.lon - lon), 0, 1e-9, "longitude");
  }
  assert.ok(project(view, -35, -40).z < 0, "the far side faces away");
  assert.equal(unproject(view, 1, 1), null);
  near(wrapLon(between({ lat: 0, lon: 170 }, { lat: 0, lon: -170 }, 0.5).lon - 180), 0, 1e-9, "the short way over the date line");
});

test("The world view needs no network and close views pick a source that has the detail", () => {
  assert.equal(tileSources({ x: 3, y: 2, z: 4 }).base, null);
  const region = tileSources({ x: 27, y: 12, z: 5 });
  assert.match(region.base, /World_Ocean_Base\/MapServer\/tile\/5\/12\/27$/);
  assert.match(region.lights, /VIIRS_Black_Marble\/.*\/5\/12\/27\.png$/);
  assert.deepEqual(region.lamps, [0, 0, 1]);
  const street = tileSources({ x: 1819, y: 806, z: 11 });
  assert.match(street.base, /World_Dark_Gray_Base/);
  // NASA's lights stop at zoom 8, so zoom 11 shows one eighth of that picture.
  assert.match(street.lights, /\/8\/100\/227\.png$/);
  assert.deepEqual(street.lamps, [3 / 8, 6 / 8, 1 / 8]);
  assert.equal(tileSources({ x: 1, y: 1, z: 14 }).lights, null);
  assert.equal(tileSources({ x: -1, y: 0, z: 5 }).base, tileSources({ x: 31, y: 0, z: 5 }).base, "the map wraps");
  assert.deepEqual([duskAt(5), duskAt(13)], [1, 0]);
});

test("Every address the painted Earth asks is allowed by the page's security policy", () => {
  const policy = readFileSync("netlify.toml", "utf8");
  const street = tileSources({ x: 1819, y: 806, z: 11 });
  for (const url of [street.base, street.hills, street.lights]) assert.ok(policy.includes(new URL(url).origin), url);
});

test("The first picture of the Earth stays light", () => {
  const size = (name) => statSync(`vendor/earth/${name}.webp`).size;
  assert.ok(size("relief-2048") + size("lights-2048") < 250_000);
});

function fakeLeaflet() {
  const made = [];
  return { made, tileLayer(url) { const layer = { url, handlers: {}, on(name, run) { this.handlers[name] = run; return this; } }; made.push(layer); return layer; }, layerGroup: (layers) => ({ layers }) };
}

test("The light map uses Esri's light canvas and reports a failure once", () => {
  const L = fakeLeaflet();
  let failures = 0, loads = 0;
  createCanvasTiles(L, { light: true, onLoad: () => { loads += 1; }, onFail: () => { failures += 1; } });
  const ground = L.made.find((layer) => layer.url.includes("Base"));
  assert.match(ground.url, /World_Light_Gray_Base/);
  ground.handlers.tileerror(); ground.handlers.tileerror(); ground.handlers.tileload(); ground.handlers.tileerror();
  assert.equal(failures, 0, "a loaded tile starts the count again");
  ground.handlers.tileerror(); ground.handlers.tileerror(); ground.handlers.tileerror();
  assert.deepEqual([failures, loads], [1, 1]);
});

test("Each kind of report has its own symbol, and the key explains every mark", () => {
  assert.equal(new Set(KINDS.map((kind) => kind.path)).size, KINDS.length);
  assert.equal(kindId({ provider: "nws-alerts", category: "storm" }), "warning");
  assert.equal(kindId({ category: "conflict" }), "other");
  assert.equal(toolKindId({ category: "conflict" }), "conflict");
  assert.match(symbolMarkup("no such kind"), /^<svg/);
  const key = mapKeyRows({ leads: true }), order = ["Critical", "High", "Medium", "Low", "Unknown"].map((word) => key.indexOf(word));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.ok(order[0] >= 0);
  assert.match(key, /from 2016, not live/);
});
