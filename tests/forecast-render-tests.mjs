import assert from "node:assert/strict";
import test from "node:test";
import { contourLevels, contourSegments, createSampler } from "../src/forecast/field.js";
import { inNwsArea, stepAtOrBefore } from "../src/forecast/index.js";
import { FORECAST_STEPS, FORECAST_VARIABLES, buildLut, cloudColor, formatValue, legendStops, lutIndex, unitFor } from "../src/forecast/variables.js";

function field(fn, missing = () => false) {
  const nLat = 181;
  const nLon = 360;
  const values = new Float32Array(nLat * nLon);
  for (let r = 0; r < nLat; r += 1) for (let c = 0; c < nLon; c += 1) values[r * nLon + c] = missing(90 - r, c) ? Number.NaN : fn(90 - r, c);
  return { grid: { lat0: 90, lon0: 0, dLat: -1, dLon: 1, nLat, nLon }, values };
}

test("time steps run every 3 h from the run to +120 h", () => {
  assert.equal(FORECAST_STEPS.length, 41);
  assert.equal(FORECAST_STEPS[1] - FORECAST_STEPS[0], 3);
  assert.equal(FORECAST_STEPS.at(-1), 120);
  const times = [0, 3, 6, 9].map((h) => h * 3_600_000);
  assert.equal(stepAtOrBefore(times, 7 * 3_600_000), 2, "never rounds forward");
  assert.equal(stepAtOrBefore(times, -1), 0);
  assert.equal(stepAtOrBefore(times, 99 * 3_600_000), 3);
});

test("the sampler interpolates, wraps across the dateline and falls back to the nearest point at a coast", () => {
  const f = field((lat, lon) => lon);
  const sample = createSampler(f);
  assert.equal(sample(10, 10), 10);
  assert.ok(Math.abs(sample(10, 10.5) - 10.5) < 1e-6);
  // Between 359 and 0 (= 360 again): interpolates 359 -> 0, not 359 -> 1.
  assert.ok(Math.abs(sample(10, 359.5) - 179.5) < 1e-6, "neighbour across 0° is column 0");
  assert.equal(sample(10, -1), sample(10, 359), "negative longitudes wrap");
  assert.equal(sample(10, 719), sample(10, 359), "a second world copy wraps");
  assert.equal(sample(91, 0), null);
  const coast = createSampler(field(() => 2, (lat, lon) => lon >= 11));
  assert.equal(coast(10, 10.2), 2, "nearest of the four is sea");
  assert.equal(coast(10, 10.8), null, "nearest of the four is land");
});

test("colour lookup: index 0 is transparent, values below the first stop of rain-like layers draw nothing", () => {
  for (const variable of FORECAST_VARIABLES) {
    const { lut, min, max } = buildLut(variable, "light");
    assert.equal(lut.length, 1024, variable.id);
    assert.equal(lutIndex(Number.NaN, variable, min, max), 0);
    assert.equal(lutIndex(max * 10 + 1000, variable, min, max), 255, `${variable.id} clamps at the top`);
  }
  const precip = FORECAST_VARIABLES.find((v) => v.id === "precip");
  const { min, max } = buildLut(precip);
  assert.equal(lutIndex(0.05, precip, min, max), 0, "drizzle below 0.1 mm/h is not coloured");
  assert.ok(lutIndex(0.1, precip, min, max) > 0);
  const temp = FORECAST_VARIABLES.find((v) => v.id === "temp");
  assert.ok(lutIndex(-60, temp, -40, 45) > 0, "temperature clamps instead of disappearing");
});

test("cloud is dark grey on the light theme and light grey on the dark one; clear sky is transparent", () => {
  const cloud = FORECAST_VARIABLES.find((v) => v.id === "cloud");
  const light = buildLut(cloud, "light");
  const dark = buildLut(cloud, "sensor");
  assert.deepEqual(Array.from(light.lut.subarray(255 * 4, 255 * 4 + 3)), cloudColor("light"));
  assert.deepEqual(Array.from(dark.lut.subarray(255 * 4, 255 * 4 + 3)), cloudColor("sensor"));
  assert.equal(light.lut[lutIndex(5, cloud, light.min, light.max) * 4 + 3], 0);
  assert.ok(light.lut[255 * 4 + 3] > 200);
  assert.match(legendStops(cloud, "light")[0][1], /^rgba\(/);
});

test("units: metric and US for every base unit", () => {
  assert.equal(formatValue(0, "C", "us"), "32 °F");
  assert.equal(formatValue(-0.2, "C"), "0 °C", "no negative zero");
  assert.equal(formatValue(10, "ms"), "36 km/h");
  assert.equal(formatValue(10, "ms", "us"), "22 mph");
  assert.equal(formatValue(25.4, "mm", "us"), "1.00 in");
  assert.equal(formatValue(1013.25, "hPa", "us"), "29.92 inHg");
  assert.equal(formatValue(2, "m", "us"), "7 ft");
  assert.equal(formatValue(null, "C"), "no value");
  assert.equal(unitFor("jkg", "us").label, "J/kg");
});

test("isobars: marching squares put a level between the right samples, saddles split cleanly", () => {
  // A ramp 1000..1008 across 5 columns: the 1004 line runs down the middle column.
  const w = 5;
  const h = 3;
  const values = new Float32Array(w * h).map((_, i) => 1000 + (i % w) * 2);
  const segments = contourSegments(values, w, h, [1004]).get(1004);
  assert.equal(segments.length, 2);
  for (const [x0, y0, x1, y1] of segments) {
    assert.equal(x0, 2);
    assert.equal(x1, 2);
    assert.equal(Math.abs(y1 - y0), 1);
  }
  const saddle = contourSegments(Float32Array.from([0, 10, 10, 0]), 2, 2, [5]).get(5);
  assert.equal(saddle.length, 2);
  assert.deepEqual(contourLevels(1001, 1013, 4), [1004, 1008, 1012]);
  assert.equal(contourSegments(Float32Array.from([0, Number.NaN, 10, 10]), 2, 2, [5]).get(5).length, 0, "a cell with a gap is skipped");
});

test("NWS text is offered only for US points, territories included", () => {
  assert.ok(inNwsArea(39.74, -104.99));
  assert.ok(inNwsArea(61.2, -149.9), "Anchorage");
  assert.ok(inNwsArea(21.3, -157.8), "Honolulu");
  assert.ok(inNwsArea(18.4, -66.1), "San Juan");
  assert.ok(inNwsArea(13.45, 144.8), "Guam");
  assert.ok(!inNwsArea(51.5, -0.1), "London");
  assert.ok(!inNwsArea(-33.9, 151.2), "Sydney");
});

// A DOM-free mount: any property a fake node does not know is a no-op method, so the panel can build and render.
function fake(extra = {}) {
  const own = { dataset: {}, style: {}, classList: { add() {}, remove() {} }, hidden: false, ...extra };
  return new Proxy(own, { get: (o, k) => (k in o ? o[k] : typeof k === "symbol" ? undefined : () => fake()), set: (o, k, v) => { o[k] = v; return true; } });
}
const later = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

async function mounted(fetchJson) {
  const saved = [globalThis.document, globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame];
  globalThis.document = fake({ documentElement: fake() });
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  const commands = {};
  const mod = await import("../src/forecast/index.js");
  const api = mod.mountForecast({ map: fake(), L: fake(), host: fake(), fetchJson, commands: { register: (spec) => { commands[spec.name] = spec; } } });
  return { api, commands, done() { api.destroy(); [globalThis.document, globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame] = saved; } };
}

test("a layer chosen again after Off in the same model run gets its frames", async () => {
  const runBody = { ok: true, run: "2026121712", runTime: "2026-12-17T12:00:00Z", steps: [0, 3, 6].map((h) => ({ validTime: new Date(Date.parse("2026-12-17T12:00:00Z") + h * 3_600_000).toISOString() })) };
  const { commands, done } = await mounted(async (url) => (url.includes("product=run") ? runBody : { ok: false, error: "no field in this test" }));
  try {
    await commands["forecast.show"].run({ layer: "temp" });
    await later();
    assert.notEqual(commands["forecast.status"].run().requested, null, "first choice loads frames");
    commands["forecast.show"].run({ layer: "off" });
    await commands["forecast.show"].run({ layer: "temp" });
    await later();
    assert.notEqual(commands["forecast.status"].run().requested, null, "the second choice, in the same run, loads frames too");
  } finally { done(); }
});

test("NWS text of an earlier US point never lands on a later non-US point", async () => {
  const series = { ok: true, lat: 0, lon: 0, model: "GFS", runTime: "2026-12-17T12:00:00Z", steps: [], missing: [], units: {}, derived: "" };
  let releaseNws;
  let releaseLondon;
  const heldNws = new Promise((resolve) => { releaseNws = resolve; });
  const heldLondon = new Promise((resolve) => { releaseLondon = resolve; });
  const { commands, done } = await mounted((url) => (url.includes("product=nws") ? heldNws : url.includes("lat=51.5") ? heldLondon.then(() => series) : Promise.resolve(series)));
  try {
    const first = commands["forecast.point"].run({ lat: 39.74, lon: -104.99 });
    await later();
    const second = commands["forecast.point"].run({ lat: 51.5, lon: -0.1 });
    await later();
    // The Denver text arrives while London is still loading.
    releaseNws({ ok: true, available: true, place: "Denver", periods: [] });
    await later();
    releaseLondon();
    assert.equal((await second).nws, null);
    await first;
  } finally { done(); }
});
