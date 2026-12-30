import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { clearForecastCache, createForecastResponse, encodeField, parseRun, pointBox, pointLeads, pointValues, rangeFromIndex } from "../src/api/forecast-response.js";
import { decodeField } from "../src/forecast/field.js";
import { forecastVariable } from "../src/forecast/variables.js";
import { decodeGrib2, globalDegreeGrid, sampleMessage } from "../src/weather/grib2.js";

// Real upstream bytes, trimmed (see tests/fixtures/forecast/README.md for where each came from).
const fixture = (name) => readFileSync(new URL(`./fixtures/forecast/${name}`, import.meta.url));
const CAPE_AWS = fixture("gfs-2026121700-f024-cape-1p00-aws.grb2");
const CAPE_NOMADS = fixture("gfs-2026121700-f024-cape-1p00-nomads-subset.grb2");
const POINT = fixture("gfs-2026121700-f024-point-0p25-nomads.grb2");
const WAVE = fixture("gfswave-2026121700-f024-htsgw-0p25-nomads-biscay.grb2");
const IDX = fixture("gfs-2026121700-f024-1p00-trimmed.idx").toString("utf8");
const NWS_POINTS = fixture("nws-points-denver-20261217.json").toString("utf8");
const NWS_FORECAST = fixture("nws-forecast-denver-20261217.json").toString("utf8");

const RUN = Date.parse("2026-12-17T00:00:00Z");
const NOW = Date.parse("2026-12-17T09:00:00Z");
const req = (query) => new Request(`https://live.test/api/forecast?${query}`);
const respond = (body, { status = 200, headers = {} } = {}) => new Response(body instanceof Uint8Array || typeof body === "string" ? body : JSON.stringify(body), { status, headers });

test("complex-packed GFS (AWS, 5.3) decodes to the same values wgrib2 wrote with simple packing (NOMADS, 5.0)", () => {
  const [aws] = decodeGrib2(CAPE_AWS);
  const [nomads] = decodeGrib2(CAPE_NOMADS);
  assert.equal(aws.packing, "5.3");
  assert.equal(nomads.packing, "5.0");
  assert.equal(aws.referenceTime, RUN);
  assert.equal(aws.forecastHours, 24);
  const grid = globalDegreeGrid(aws);
  assert.deepEqual([grid.nLat, grid.nLon], [181, 360]);
  // NOMADS cut 25-40N, 255-275E (the southern Plains to the Gulf) and scans northward.
  const g = nomads.grid;
  assert.deepEqual([g.ni, g.nj, g.la1, g.lo1, g.scanMode], [21, 16, 25, 255, 64]);
  let compared = 0;
  let worst = 0;
  for (let j = 0; j < g.nj; j += 1) {
    for (let i = 0; i < g.ni; i += 1) {
      const lat = g.la1 + j;
      const lon = g.lo1 + i;
      const reference = nomads.values[j * g.ni + i];
      const ours = grid.values[(90 - lat) * 360 + lon];
      worst = Math.max(worst, Math.abs(reference - ours));
      compared += 1;
    }
  }
  assert.equal(compared, 336);
  // GFS stores CAPE to whole J/kg; both decoders must agree to that precision.
  assert.ok(worst <= 0.5, `largest difference ${worst} J/kg`);
  assert.ok(grid.values.some((v) => v > 1000), "the field has real convective values");
});

test("a multi-variable NOMADS point subset reads instantaneous and interval (4.8) products", () => {
  const messages = decodeGrib2(POINT);
  const intervals = messages.filter((m) => m.productTemplate === 8);
  assert.ok(intervals.length >= 3);
  const total = intervals.find((m) => m.number === 8 && m.statistic.startHours === 0);
  assert.deepEqual(total.statistic, { process: 1, startHours: 0, lengthHours: 24 });
  const values = pointValues(messages, 51.5, 359.5);
  // 51.5N 359.5E is a grid node: TMP there is 282.598 K in the subset, so 9.4 °C.
  assert.equal(values.temp, 9.4);
  assert.equal(values.wind, 7.9, "hypot(-0.635, 7.912) at the node");
  assert.ok(values.windFrom > 170 && values.windFrom < 190, "v is positive (blowing north), so it comes from the south");
  assert.equal(values.cloud, 100);
  assert.ok(values.pressure > 995 && values.pressure < 1000, `pressure ${values.pressure}`);
  const instant = messages.find((m) => m.category === 1 && m.number === 7 && m.productTemplate === 0);
  assert.equal(values.precipRate, Math.round(sampleMessage(instant, 51.5, 359.5) * 3600 * 100) / 100, "the instantaneous rate, not the 6-hour average");
  assert.ok(values.precipTotal > 0 && values.precipTotal < 1, "the 0-24 h total, not the 18-24 h bucket");
  assert.ok(values.rh > 80 && values.rh < 90);
});

test("GFS-Wave from NOMADS carries a land bitmap: land is NaN, sea keeps its height", () => {
  const [wave] = decodeGrib2(WAVE);
  assert.equal(wave.discipline, 10);
  assert.equal(wave.bitmap, true);
  const land = Array.from(wave.values).filter(Number.isNaN).length;
  assert.ok(land > 0 && land < wave.values.length, `${land} land points`);
  assert.equal(sampleMessage(wave, 48.25, 357.5), null, "inland Brittany has no wave height");
  const sea = sampleMessage(wave, 47, 353);
  assert.ok(sea > 2 && sea < 6, `Bay of Biscay ${sea} m`);
  const grid = globalDegreeGrid(wave);
  assert.ok(Number.isFinite(grid.values[(90 - 47) * 360 + 353]), "a 1° node keeps the 0.25° value even with lo1 stored as 352.000015");
});

test("idx ranges: the first matching line, wind as a U/V pair, accumulations from the run start", () => {
  const temp = forecastVariable("temp");
  assert.deepEqual(rangeFromIndex(IDX, temp.idx), { start: 34978340, end: 35052494 });
  const wind = forecastVariable("wind");
  assert.deepEqual(rangeFromIndex(IDX, wind.idx, wind.pair), { start: 35461713, end: 35618571 });
  const accum = forecastVariable("accum");
  const range = rangeFromIndex(IDX, accum.idx);
  assert.equal(range.start, 35930112, "0-1 day acc, not the 18-24 hour bucket");
  assert.equal(rangeFromIndex(IDX, /:NOPE:/), null);
  assert.ok(forecastVariable("precip").idx.test("595:1:d=2026121700:PRATE:surface:anl:"));
  assert.ok(!forecastVariable("precip").idx.test("595:1:d=2026121700:PRATE:surface:18-24 hour ave fcst:"));
});

test("16-bit field encoding round-trips within one quantisation step and keeps missing points", () => {
  const values = new Float32Array(360 * 181).map((_, i) => (i % 997) / 10 - 20);
  values[5] = Number.NaN;
  const encoded = encodeField(values);
  const decoded = decodeField({ ...encoded, grid: { lat0: 90, lon0: 0, dLat: -1, dLon: 1, nLat: 181, nLon: 360 } });
  assert.ok(Number.isNaN(decoded.values[5]));
  let worst = 0;
  values.forEach((v, i) => { if (i !== 5) worst = Math.max(worst, Math.abs(v - decoded.values[i])); });
  assert.ok(worst <= encoded.scale, `error ${worst}`);
  assert.throws(() => decodeField({ ...encoded, data: encoded.data.slice(8), grid: decoded.grid }), /size/);
});

test("run ids, point leads and the point box", () => {
  assert.equal(parseRun("2026121700", NOW).ms, RUN);
  assert.equal(parseRun("2026121703", NOW), null, "not a GFS cycle");
  assert.equal(parseRun("2026121718", NOW), null, "in the future");
  assert.equal(parseRun("2026120100", NOW), null, "too old");
  assert.equal(parseRun("../../etc", NOW), null);
  const leads = pointLeads(RUN, NOW);
  assert.equal(leads[0], 9, "the step at or before now");
  assert.ok(leads.includes(57) && !leads.includes(60) === false);
  assert.equal(leads.at(-1), 120);
  assert.ok(leads.filter((fh) => fh > 57).every((fh) => fh % 6 === 0), "6-hourly after two days");
  assert.deepEqual(pointBox(51.1, -0.1), { bottom: 51, top: 51.25, left: 359.75, right: 360, lon360: 359.9 });
});

function awsFetch({ failAws = false, calls = [] } = {}) {
  return async (url, init) => {
    calls.push({ url, range: init.headers.range });
    assert.equal(init.redirect, "error");
    if (url.endsWith(".f120.idx")) return url.includes("gfs.20261217/00") ? respond("x", { status: 206 }) : respond("", { status: 404 });
    if (url.includes("filter_gfs_1p00.pl")) return respond(new Uint8Array(CAPE_NOMADS));
    if (failAws) return respond("down", { status: 500 });
    if (url.endsWith(".f024.idx")) return respond(IDX);
    if (url.endsWith(".f024") && init.headers.range === "bytes=36739700-36782577") return respond(new Uint8Array(CAPE_AWS), { status: 206 });
    return respond("", { status: 404 });
  };
}

test("product=run finds the newest run with all 120 hours published", async () => {
  clearForecastCache();
  const calls = [];
  const response = await createForecastResponse(req("product=run"), { fetchImpl: awsFetch({ calls }), now: Date.parse("2026-12-17T10:30:00Z") });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.run, "2026121700", "06Z is not complete yet, so 00Z");
  assert.equal(body.steps.length, 41);
  assert.equal(body.steps[8].validTime, "2026-12-18T00:00:00Z");
  assert.match(calls[0].url, /gfs\.20261217\/06\/atmos\/gfs\.t06z\.pgrb2\.1p00\.f120\.idx$/);
  assert.equal(calls[0].range, "bytes=0-0");
});

test("product=field cuts one message by byte range, decodes, converts and caches", async () => {
  clearForecastCache();
  const calls = [];
  const response = await createForecastResponse(req("product=field&var=cape&run=2026121700&fh=24"), { fetchImpl: awsFetch({ calls }), now: NOW });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /s-maxage=21600/);
  const body = await response.json();
  assert.equal(body.validTime, "2026-12-18T00:00:00Z");
  assert.equal(body.runTime, "2026-12-17T00:00:00Z");
  assert.equal(body.via, "AWS Open Data");
  const field = decodeField(body);
  const reference = globalDegreeGrid(decodeGrib2(CAPE_AWS)[0]).values;
  assert.ok(Math.abs(field.values[(90 - 30) * 360 + 265] - reference[(90 - 30) * 360 + 265]) <= body.scale);
  assert.equal(calls.length, 2);
  const again = await (await createForecastResponse(req("product=field&var=cape&run=2026121700&fh=24"), { fetchImpl: awsFetch({ calls }), now: NOW + 1000 })).json();
  assert.equal(again.cache, "hit");
  assert.equal(calls.length, 2);
});

test("product=field falls back to NOMADS only when AWS fails outright, and says so", async () => {
  clearForecastCache();
  const body = await (await createForecastResponse(req("product=field&var=cape&run=2026121700&fh=24"), { fetchImpl: awsFetch({ failAws: true }), now: NOW })).json();
  assert.equal(body.ok, true);
  assert.equal(body.via, "NOMADS (AWS failed)");
});

test("bad input is refused before any upstream request", async () => {
  clearForecastCache();
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return respond("", { status: 500 }); };
  for (const query of ["product=tiles", "product=field&var=snow&run=2026121700&fh=24", "product=field&var=temp&run=2026121700&fh=4", "product=field&var=temp&run=2026121700&fh=123", "product=field&var=temp&run=20261217&fh=24", "product=point&lat=91&lon=0", "product=point&lat=10&lon=abc", "product=nws&lat=1e3&lon=0"]) {
    const response = await createForecastResponse(req(query), { fetchImpl, now: NOW });
    assert.equal(response.status, 400, query);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
  assert.equal((await createForecastResponse(new Request("https://live.test/api/forecast?product=run", { method: "POST", body: "{}" }), { fetchImpl, now: NOW })).status, 405);
  assert.equal(calls, 0);
});

test("accumulated precipitation at the run start is refused, not shown as zero", async () => {
  clearForecastCache();
  const response = await createForecastResponse(req("product=field&var=accum&run=2026121700&fh=0"), { fetchImpl: awsFetch(), now: NOW });
  assert.equal(response.status, 404);
  assert.match((await response.json()).error, /starts after the first step/);
});

test("product=point bounds parallel requests, keeps steps it could read and lists the rest", async () => {
  clearForecastCache();
  let active = 0;
  let peak = 0;
  const urls = [];
  const fetchImpl = async (url) => {
    if (url.endsWith(".f120.idx")) return respond("x", { status: 206 });
    urls.push(url);
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active -= 1;
    return url.includes("pgrb2.0p25.f024") ? respond(new Uint8Array(POINT)) : respond("busy", { status: 503 });
  };
  const response = await createForecastResponse(req("product=point&lat=51.5&lon=-0.5"), { fetchImpl, now: NOW });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.ok(peak <= 6, `peak parallel ${peak}`);
  assert.equal(urls.length, pointLeads(RUN, NOW).length);
  assert.match(urls[0], /^https:\/\/nomads\.ncep\.noaa\.gov\/cgi-bin\/filter_gfs_0p25\.pl\?dir=%2Fgfs\.20261217%2F00%2Fatmos&file=gfs\.t00z\.pgrb2\.0p25\.f009&/);
  assert.match(urls[0], /toplat=51\.75&leftlon=359\.5&rightlon=359\.75&bottomlat=51\.5/);
  assert.equal(body.steps.length, 1);
  assert.equal(body.steps[0].validTime, "2026-12-18T00:00:00Z");
  assert.equal(body.steps[0].precip, null, "no interval amount without the step before it");
  assert.equal(body.missing.length, urls.length - 1);
  assert.match(body.missing[0].error, /HTTP 503/);
  assert.equal(body.timing.requests, urls.length);
  assert.match(response.headers.get("cache-control"), /max-age=120\b/, "a partial series is not kept by the CDN either");
  const first = urls.length;
  await createForecastResponse(req("product=point&lat=51.5&lon=-0.5"), { fetchImpl, now: NOW + 60_000 });
  assert.equal(urls.length, first, "still cached after a minute");
  await createForecastResponse(req("product=point&lat=51.5&lon=-0.5"), { fetchImpl, now: NOW + 180_000 });
  assert.ok(urls.length > first, "a partial series is asked for again after two minutes");
});

test("product=point refuses a NOMADS answer for another step", async () => {
  clearForecastCache();
  const fetchImpl = async (url) => (url.endsWith(".f120.idx") ? respond("x", { status: 206 }) : respond(new Uint8Array(POINT)));
  const body = await (await createForecastResponse(req("product=point&lat=51.5&lon=-0.5"), { fetchImpl, now: NOW })).json();
  assert.equal(body.steps.length, 1, "only +24 h matches the file");
  assert.ok(body.missing.every((m) => /another step/.test(m.error)));
});

test("product=point caches the grid box it fetched: nearby points and parallel requests share one set of NOMADS requests", async () => {
  clearForecastCache();
  let nomads = 0;
  const fetchImpl = async (url) => {
    if (url.endsWith(".f120.idx")) return respond("x", { status: 206 });
    nomads += 1;
    await new Promise((resolve) => setTimeout(resolve, 5));
    return respond(new Uint8Array(POINT));
  };
  const leads = pointLeads(RUN, NOW).length;
  // Two requests at once for the same box: one build.
  const [a, b] = await Promise.all([req("product=point&lat=51.5&lon=-0.5"), req("product=point&lat=51.52&lon=-0.45")].map(async (r) => (await createForecastResponse(r, { fetchImpl, now: NOW })).json()));
  assert.equal(a.ok && b.ok, true);
  assert.equal(nomads, leads, "parallel requests for one box share the build");
  // A small move inside the same 0.25° box: no new requests, but sampled at the new point.
  const c = await (await createForecastResponse(req("product=point&lat=51.7&lon=-0.3"), { fetchImpl, now: NOW + 1000 })).json();
  assert.equal(nomads, leads);
  assert.equal(c.cache, "hit");
  assert.equal(c.lat, 51.7);
  assert.notEqual(c.steps[0].temp, a.steps[0].temp, "values come from the requested point, not the first one");
  assert.equal(a.steps[0].temp, pointValues(decodeGrib2(POINT), 51.5, 359.5).temp);
});

test("product=point: a request that joined a build which ran out of time builds again on its own time", async (t) => {
  clearForecastCache();
  // The test moves the clock, so a busy machine cannot change how many requests are sent.
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  let nomads = 0;
  let hanging = true;
  const fetchImpl = async (url, init) => {
    if (url.endsWith(".f120.idx")) return respond("x", { status: 206 });
    nomads += 1;
    if (!hanging) return respond(new Uint8Array(POINT));
    // NOMADS hangs until the first request's time is up, then answers.
    return new Promise((_, reject) => init.signal.addEventListener("abort", () => {
      hanging = false;
      clock = 121;
      reject(new Error("aborted"));
    }));
  };
  const first = createForecastResponse(req("product=point&lat=51.5&lon=-0.5"), { fetchImpl, now: NOW, deadlineMs: 120 });
  while (nomads < 6) await new Promise((resolve) => setImmediate(resolve));
  const second = createForecastResponse(req("product=point&lat=51.52&lon=-0.45"), { fetchImpl, now: NOW, deadlineMs: 4000 });
  const [a, b] = await Promise.all([first, second]);
  const leads = pointLeads(RUN, NOW).length;
  assert.notEqual(a.status, 200, "the first request ran out of time");
  assert.equal(b.status, 200, "the second had time left and is not failed by the first one's deadline");
  assert.equal((await b.json()).steps.length, 1);
  assert.equal(nomads, 6 + leads, "six requests hung in the first build; then one further build");
});

test("NOMADS requests have a per-minute budget; when it is spent the reply is a retryable 503, not data", async () => {
  clearForecastCache();
  let nomads = 0;
  const fetchImpl = async (url) => {
    if (url.endsWith(".f120.idx")) return respond("x", { status: 206 });
    nomads += 1;
    return respond(new Uint8Array(POINT));
  };
  assert.equal((await createForecastResponse(req("product=point&lat=51.5&lon=-0.5"), { fetchImpl, now: NOW })).status, 200);
  assert.equal((await createForecastResponse(req("product=point&lat=40&lon=-105"), { fetchImpl, now: NOW + 1000 })).status, 200);
  const used = nomads;
  const refused = await createForecastResponse(req("product=point&lat=30&lon=10"), { fetchImpl, now: NOW + 2000 });
  assert.equal(refused.status, 503);
  assert.equal(refused.headers.get("cache-control"), "no-store");
  const body = await refused.json();
  assert.equal(body.ok, false);
  assert.match(body.error, /budget.*try again/);
  assert.equal(body.steps, undefined);
  assert.equal(nomads, used, "no request is made once the budget is spent");
  assert.equal((await createForecastResponse(req("product=point&lat=30&lon=10"), { fetchImpl, now: NOW + 61_000 })).status, 200, "a new minute has a new budget");
});

test("each reply has one deadline: fetches get the time left and fallbacks are skipped near the end", async () => {
  const hang = (urls) => async (url, init) => {
    urls.push(url);
    return new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted"))));
  };
  clearForecastCache();
  let urls = [];
  let started = performance.now();
  let response = await createForecastResponse(req("product=field&var=cape&run=2026121700&fh=24"), { fetchImpl: hang(urls), now: NOW, deadlineMs: 300 });
  assert.ok(performance.now() - started < 1000, "field answered in time");
  assert.equal(response.status, 504);
  assert.equal((await response.json()).ok, false);
  assert.ok(!urls.some((u) => u.includes("nomads")), "no NOMADS fallback without time for it");

  clearForecastCache();
  urls = [];
  response = await createForecastResponse(req("product=run"), { fetchImpl: async (url) => { urls.push(url); return respond("", { status: 404 }); }, now: NOW, deadlineMs: 1000 });
  assert.equal(response.status, 504);
  assert.equal(urls.length, 1, "no further run tries without time for them");

  clearForecastCache();
  urls = [];
  started = performance.now();
  response = await createForecastResponse(req("product=nws&lat=39.74&lon=-104.99"), { fetchImpl: hang(urls), now: NOW, deadlineMs: 200 });
  assert.ok(performance.now() - started < 1000, "NWS answered in time");
  assert.equal(response.status, 504);
  assert.equal((await response.json()).ok, false);
});

test("the default reply deadline leaves room under Netlify's 10 s limit", async () => {
  const { REPLY_DEADLINE_MS } = await import("../src/api/forecast-response.js");
  assert.ok(REPLY_DEADLINE_MS >= 8000 && REPLY_DEADLINE_MS <= 8500, String(REPLY_DEADLINE_MS));
});

test("product=nws follows the points lookup to the gridpoint forecast, and only to api.weather.gov", async () => {
  clearForecastCache();
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    if (url.startsWith("https://api.weather.gov/points/")) return respond(NWS_POINTS);
    return respond(NWS_FORECAST);
  };
  const body = await (await createForecastResponse(req("product=nws&lat=39.74&lon=-104.99"), { fetchImpl, now: NOW })).json();
  assert.deepEqual(urls, ["https://api.weather.gov/points/39.74,-104.99", "https://api.weather.gov/gridpoints/BOU/63,62/forecast"]);
  assert.equal(body.available, true);
  assert.equal(body.place, "Denver, CO");
  assert.equal(body.periods.length, 4);
  assert.ok(body.periods[0].detailedForecast.length > 10);

  clearForecastCache();
  const evil = async (url) => (url.includes("/points/") ? respond({ properties: { forecast: "https://evil.test/gridpoints/BOU/1,1/forecast" } }) : respond({}));
  const refused = await (await createForecastResponse(req("product=nws&lat=39.74&lon=-104.99"), { fetchImpl: evil, now: NOW })).json();
  assert.equal(refused.available, false);

  clearForecastCache();
  const outside = await (await createForecastResponse(req("product=nws&lat=51.5&lon=-0.1"), { fetchImpl: async () => respond({ status: 404 }, { status: 404 }), now: NOW })).json();
  assert.equal(outside.available, false);
  assert.match(outside.reason, /United States/);
});
