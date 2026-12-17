import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { clearWeatherCache, createWeatherResponse, wmsTimeDomain } from "../src/api/weather-response.js";
import { RADAR_REGIONS, geometTemplate, radarRegion, regionMembers, regionSlots, scanAtOrBefore, siteBounds, siteTileUrl } from "../src/weather/regions.js";

const fixture = (name) => readFileSync(new URL(`./fixtures/forecast/${name}`, import.meta.url), "utf8");
const IEM_AHG = fixture("iem-ahg-n0b-scans-20261217.json");
const GEOMET = fixture("geomet-radar-rrai-capabilities-trimmed.xml");
const NOW = Date.parse("2026-12-17T08:33:00Z");
const req = (query) => new Request(`https://live.test/api/weather?${query}`);
const respond = (body, { status = 200 } = {}) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
const ms = (iso) => Date.parse(iso);

test("each region lists its radars; site ranges are about 460 km", () => {
  assert.deepEqual(RADAR_REGIONS.map((r) => r.id), ["alaska", "hawaii", "puertorico", "guam", "canada"]);
  assert.equal(radarRegion("alaska").sites.length, 7);
  assert.equal(radarRegion("hawaii").sites.length, 4);
  const b = siteBounds(radarRegion("guam").sites[0]);
  assert.ok(Math.abs(b.north - b.south - 2 * 460 / 111.2) < 1e-9);
  assert.ok(b.east - b.west > b.north - b.south, "longitude span widens away from the equator");
  assert.equal(radarRegion("europe"), null, "no European source is offered");
});

test("10-minute slots end at the latest whole slot, and a site shows only a scan at or before the slot", () => {
  const slots = regionSlots(NOW);
  assert.equal(slots.length, 13);
  assert.equal(new Date(slots.at(-1)).toISOString(), "2026-12-17T08:30:00.000Z");
  const scans = ["08:00", "08:05", "08:11", "08:17", "08:22", "08:28"].map((t) => ms(`2026-12-17T${t}:00Z`));
  assert.equal(scanAtOrBefore(scans, ms("2026-12-17T08:30:00Z")), ms("2026-12-17T08:28:00Z"));
  assert.equal(scanAtOrBefore(scans, ms("2026-12-17T08:10:00Z")), ms("2026-12-17T08:05:00Z"), "never the 08:11 scan after the slot");
  assert.equal(scanAtOrBefore(scans, ms("2026-12-17T07:50:00Z")), null);
  assert.equal(scanAtOrBefore(scans, ms("2026-12-17T08:50:00Z")), null, "older than 10 minutes is not shown");
});

test("tile URLs use the exact scan time; GeoMet uses Web Mercator bbox tags for the globe", () => {
  assert.equal(siteTileUrl("AHG", ms("2026-12-17T08:28:00Z")), "https://mesonet.agron.iastate.edu/c/tile.py/1.0.0/ridge::AHG-N0B-202612170828/{z}/{x}/{y}.png");
  const url = geometTemplate(radarRegion("canada"), ms("2026-12-17T08:24:00Z"));
  assert.match(url, /^https:\/\/geo\.weather\.gc\.ca\/geomet\?SERVICE=WMS&VERSION=1\.3\.0&REQUEST=GetMap&LAYERS=RADAR_1KM_RRAI&/);
  assert.match(url, /CRS=EPSG:3857&BBOX=\{westProjected\},\{southProjected\},\{eastProjected\},\{northProjected\}/);
  assert.match(url, /TIME=2026-12-17T08:24:00Z$/);
  const members = regionMembers([{ region: radarRegion("puertorico"), sites: [{ id: "JUA", scans: [ms("2026-12-17T08:26:00Z")] }] }, { region: radarRegion("canada"), frames: [ms("2026-12-17T08:24:00Z")] }]);
  assert.deepEqual(members.map((m) => m.key), ["JUA", "canada"]);
  assert.equal(members[0].scanFor(ms("2026-12-17T08:30:00Z")), ms("2026-12-17T08:26:00Z"));
  assert.equal(members[1].scanFor(ms("2026-12-17T08:30:00Z")), ms("2026-12-17T08:24:00Z"));
  assert.equal(members[1].scanFor(ms("2026-12-17T08:31:00Z")), null, "older than one 6-minute step");
});

test("product=radar-region reads IEM scan lists per site and keeps a failed site visible", async () => {
  clearWeatherCache();
  const urls = [];
  const fetchImpl = async (url, init) => {
    urls.push(url);
    assert.equal(init.redirect, "error");
    return url.includes("radar=JUA") ? respond(IEM_AHG) : respond("oops", { status: 500 });
  };
  const response = await createWeatherResponse(req("product=radar-region&region=puertorico"), { fetchImpl, now: NOW });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.sites[0].scans.length, 6);
  assert.equal(body.sites[0].latest, "2026-12-17T08:28:00Z");
  assert.match(urls[0], /operation=list&product=N0B&radar=JUA&start=2026-12-17T06:33Z&end=2026-12-17T08:33Z$/);
  assert.match(body.coverage, /not the same as no rain/);

  clearWeatherCache();
  const partly = await (await createWeatherResponse(req("product=radar-region&region=hawaii"), { fetchImpl: async (url) => (url.includes("HKI") ? respond(IEM_AHG) : respond("x", { status: 500 })), now: NOW })).json();
  assert.equal(partly.sites.filter((s) => s.error).length, 3);
  clearWeatherCache();
  const none = await createWeatherResponse(req("product=radar-region&region=guam"), { fetchImpl: async () => respond("x", { status: 500 }), now: NOW });
  assert.equal(none.status, 502);
  assert.equal((await createWeatherResponse(req("product=radar-region&region=europe"), { fetchImpl, now: NOW })).status, 400);
});

test("product=radar-region for Canada expands the GeoMet time dimension to the last two hours", async () => {
  clearWeatherCache();
  assert.equal(wmsTimeDomain(GEOMET), "2026-12-17T06:00:00Z/2026-12-17T09:00:00Z/PT6M");
  const body = await (await createWeatherResponse(req("product=radar-region&region=canada"), { fetchImpl: async () => respond(GEOMET), now: NOW })).json();
  assert.equal(body.latest, "2026-12-17T08:30:00Z", "nothing after now");
  assert.equal(body.frames[0], "2026-12-17T06:36:00Z");
  assert.match(body.source.license, /End-use Licence/);
});

function alertsBody() {
  return { features: [{ id: "https://api.weather.gov/alerts/x", geometry: { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] }, properties: { event: "Test Warning", severity: "Severe" } }, { geometry: null, properties: { event: "Zone Advisory" } }] };
}

test("NWS alerts ask for gzip, retry a failed connection once, and serve a recent good copy marked stale when a refresh fails", async () => {
  clearWeatherCache();
  const seen = [];
  const ok = async (url, init) => { seen.push(init.headers); return respond(alertsBody()); };
  const first = await (await createWeatherResponse(req("product=alerts"), { fetchImpl: ok, now: NOW })).json();
  assert.equal(first.collection.features.length, 1);
  assert.equal(seen[0]["accept-encoding"], "gzip");

  let tries = 0;
  // A connection that drops is treated like a stall (HTTP 504 inside): one more try, then give up.
  const stalls = async () => {
    tries += 1;
    throw new TypeError("fetch failed");
  };
  // The cache entry has expired (2 min); both tries fail.
  const later = NOW + 5 * 60_000;
  const response = await createWeatherResponse(req("product=alerts"), { fetchImpl: stalls, now: later });
  const body = await response.json();
  assert.equal(tries, 2);
  assert.equal(response.status, 200);
  assert.equal(body.stale, true);
  assert.equal(body.staleSince, "2026-12-17T08:33:00Z");
  assert.match(body.refreshError, /could not be reached/);
  assert.equal(body.collection.features.length, 1);
  assert.match(response.headers.get("cache-control"), /s-maxage=30/);

  // After 30 minutes the old copy is no longer offered.
  const tooOld = await createWeatherResponse(req("product=alerts"), { fetchImpl: async () => respond("x", { status: 500 }), now: NOW + 31 * 60_000 });
  assert.equal(tooOld.status, 502);
});

// A DOM-free mount: any property a fake node does not know is a no-op method, so the panel can build and render.
function fake(extra = {}) {
  const own = { dataset: {}, style: {}, classList: { add() {}, remove() {} }, hidden: false, ...extra };
  return new Proxy(own, { get: (o, k) => (k in o ? o[k] : typeof k === "symbol" ? undefined : () => fake()), set: (o, k, v) => { o[k] = v; return true; } });
}

test("ticking a second region while the first list loads does not let the aborted refresh touch the new player", async () => {
  const saved = [globalThis.document, globalThis.requestAnimationFrame];
  globalThis.document = fake({ documentElement: fake() });
  globalThis.requestAnimationFrame = () => 0;
  const calls = [];
  // The first request ends with an AbortError as soon as it is aborted; later ones wait.
  const fetchJson = (url, { signal }) => new Promise((resolve, reject) => {
    calls.push(url);
    if (calls.length === 1) signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
  });
  const commands = {};
  const { mountWeather } = await import("../src/weather/index.js");
  const api = mountWeather({ map: fake(), L: fake(), host: fake(), fetchJson, commands: { register: (spec) => { commands[spec.name] = spec; } } });
  try {
    commands["weather.show"].run({ layers: ["regional"], regions: ["alaska"] });
    commands["weather.show"].run({ layers: ["regional"], regions: ["alaska", "hawaii"] });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const regional = commands["weather.status"].run().regional;
    assert.equal(regional.on, true);
    assert.equal(regional.frames, 0, "no slots are set until the newest list answers");
    assert.deepEqual(regional.missingFrames, []);
  } finally {
    api.destroy();
    [globalThis.document, globalThis.requestAnimationFrame] = saved;
  }
});
