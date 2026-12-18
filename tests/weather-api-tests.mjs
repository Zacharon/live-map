import assert from "node:assert/strict";
import test from "node:test";
import { alertPolygons, boundedFetch, clearWeatherCache, createWeatherResponse, gfsCandidates, parseDescribeDomains, windRangeFromIndex } from "../src/api/weather-response.js";

// Same real GFS subset as tests/weather-wind-tests.mjs (NOMADS, 2026-12-16 12Z f009, 10 m U/V).
const GFS_SUBSET_BASE64 = "R1JJQgAAAAIAAAAAAAABAgAAABUBAAcAAAIBAQfqDBAMAAAAAQAAAEgDAAAAAD8AAAAABgAAAAAAAAAAAAAAAAAAAAAAAAkAAAAHAAAAAP////8CveeAFNyTgDADGXUAFValgAAPQkAAD0JAQAAAACIEAAAAAAICAgBgAAAAAQAAAAlnAAAAAAr/AAAAAAAAAAAVBQAAAD8AAEJw98AAAAACCgAAAAAGBv8AAABUB53fWGpWgKELYp3Zbbj2JoUjxk5gpbIbTqN2mAhuKh5P9dKwuWTIyhN5m/XhzMysm5aKm1pHbaAz99sizK4q6SQlIgmyXAAd7hv5sBSG0Qw3Nzc3R1JJQgAAAAIAAAAAAAABCgAAABUBAAcAAAIBAQfqDBAMAAAAAQAAAEgDAAAAAD8AAAAABgAAAAAAAAAAAAAAAAAAAAAAAAkAAAAHAAAAAP////8CveeAFNyTgDADGXUAFValgAAPQkAAD0JAQAAAACIEAAAAAAIDAgBgAAAAAQAAAAlnAAAAAAr/AAAAAAAAAAAVBQAAAD8AAMQUdRQAAAACCwAAAAAGBv8AAABcB0QFaJSc4xAqkqnqWWopGhZjbo/LwLULK+3psJSgZgxJqj0DGdpIx1jF0gFkPibQMQg5yx5e2zRLpyE0mnABRSXcLXotJTGx9W6B3ftnZfCOBbWGCLCX8Dc3Nzc=";

const NOW = Date.parse("2026-12-16T19:40:00Z");
const req = (query) => new Request(`https://live.test/api/weather?${query}`);

function respond(body, { status = 200, headers = {} } = {}) {
  return new Response(typeof body === "string" || body instanceof Uint8Array ? body : JSON.stringify(body), { status, headers });
}

test("unknown products and layers are refused before any upstream request", async () => {
  clearWeatherCache();
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return respond({}); };
  assert.equal((await createWeatherResponse(req("product=tiles"), { fetchImpl, now: NOW })).status, 400);
  assert.equal((await createWeatherResponse(req("product=satellite&layer=https://evil.test/x"), { fetchImpl, now: NOW })).status, 400);
  assert.equal((await createWeatherResponse(new Request("https://live.test/api/weather?product=radar", { method: "POST", body: "{}" }), { fetchImpl, now: NOW })).status, 405);
  assert.equal(calls, 0);
});

test("radar frames come from the IEM scan list with coverage and source", async () => {
  clearWeatherCache();
  const urls = [];
  const fetchImpl = async (url, init) => {
    urls.push(url);
    assert.equal(init.redirect, "error", "redirects are refused");
    return respond({ scans: [{ ts: "2026-12-16T19:30Z" }, { ts: "2026-12-16T19:35Z" }, { ts: "2026-12-16T19:40Z" }, { ts: "2026-12-16T21:00Z" }] });
  };
  const response = await createWeatherResponse(req("product=radar"), { fetchImpl, now: NOW });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /s-maxage=60/);
  const body = await response.json();
  assert.deepEqual(body.frames, ["2026-12-16T19:30:00Z", "2026-12-16T19:35:00Z", "2026-12-16T19:40:00Z"], "a frame stamped in the future is dropped");
  assert.equal(body.latest, "2026-12-16T19:40:00Z");
  assert.match(body.coverage.label, /no radar coverage, which is not the same as no rain/);
  assert.match(urls[0], /^https:\/\/mesonet\.agron\.iastate\.edu\/json\/radar\?operation=list&product=N0Q&radar=USCOMP&start=2026-12-16T17:40Z&end=2026-12-16T19:40Z$/);
  // Second call inside the cache window makes no request.
  const again = await (await createWeatherResponse(req("product=radar"), { fetchImpl, now: NOW + 10_000 })).json();
  assert.equal(again.cache, "hit");
  assert.equal(urls.length, 1);
});

test("satellite frames expand the GIBS time domain; a daily layer never lists a day that has not begun", async () => {
  clearWeatherCache();
  const xml = (domain) => `<Domains><DimensionDomain><ows:Identifier>time</ows:Identifier><Domain>${domain}</Domain><Size>1</Size></DimensionDomain></Domains>`;
  assert.equal(parseDescribeDomains(xml("a/b/PT10M")), "a/b/PT10M");
  assert.equal(parseDescribeDomains("<Domains></Domains>"), "");
  const fetchImpl = async (url) => {
    if (url.includes("VIIRS")) return respond(xml("2026-12-09/2026-12-17/P1D"));
    return respond(xml("2026-12-16T17:00:00Z/2026-12-16T18:00:00Z/PT10M,2026-12-16T18:20:00Z/2026-12-16T19:10:00Z/PT10M"));
  };
  const ir = await (await createWeatherResponse(req("product=satellite&layer=GOES-East_ABI_Band13_Clean_Infrared"), { fetchImpl, now: NOW })).json();
  assert.equal(ir.frames.at(-1), "2026-12-16T19:10:00Z");
  assert.ok(!ir.frames.includes("2026-12-16T18:10:00Z"), "the provider's gap is kept");
  assert.equal(ir.frames[0], "2026-12-16T17:00:00Z");
  const viirs = await (await createWeatherResponse(req("product=satellite&layer=VIIRS_NOAA20_CorrectedReflectance_TrueColor"), { fetchImpl, now: NOW })).json();
  assert.equal(viirs.latest, "2026-12-16");
  assert.ok(!viirs.frames.includes("2026-12-17"));
});

test("upstream failures are visible, uncached and do not leak the upstream body", async () => {
  clearWeatherCache();
  const fetchImpl = async () => respond("private-upstream-body", { status: 503 });
  const response = await createWeatherResponse(req("product=radar"), { fetchImpl, now: NOW });
  assert.equal(response.status, 502);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const text = await response.text();
  assert.ok(!text.includes("private-upstream-body"));
  assert.match(JSON.parse(text).error, /HTTP 503/);
});

test("boundedFetch refuses other hosts, caps bytes and times out", async () => {
  await assert.rejects(boundedFetch("https://example.com/x", { fetchImpl: async () => respond("x"), maxBytes: 10 }), /Refused upstream host/);
  await assert.rejects(boundedFetch("http://mesonet.agron.iastate.edu/x", { fetchImpl: async () => respond("x"), maxBytes: 10 }), /Refused/);
  await assert.rejects(boundedFetch("https://user:pw@mesonet.agron.iastate.edu/x", { fetchImpl: async () => respond("x"), maxBytes: 10 }), /Refused/);
  await assert.rejects(boundedFetch("https://mesonet.agron.iastate.edu/x", { fetchImpl: async () => respond("x".repeat(50), { headers: { "content-length": "50" } }), maxBytes: 10 }), /larger than 10 bytes/);
  // No declared length: the streamed counter still stops it.
  const stream = () => new Response(new ReadableStream({ start(c) { for (let i = 0; i < 5; i += 1) c.enqueue(new Uint8Array(8)); c.close(); } }));
  await assert.rejects(boundedFetch("https://mesonet.agron.iastate.edu/x", { fetchImpl: async () => stream(), maxBytes: 20 }), /larger than 20 bytes/);
  const ok = await boundedFetch("https://mesonet.agron.iastate.edu/x", { fetchImpl: async () => stream(), maxBytes: 40 });
  assert.equal(ok.bytes.length, 40);
  let sawAbort = false;
  const hang = (url, init) => new Promise((_, reject) => init.signal.addEventListener("abort", () => { sawAbort = true; reject(new DOMException("aborted", "AbortError")); }));
  await assert.rejects(boundedFetch("https://mesonet.agron.iastate.edu/x", { fetchImpl: hang, maxBytes: 10, timeoutMs: 30 }), /timed out/);
  assert.ok(sawAbort, "the upstream request is aborted on timeout");
  const outer = new AbortController();
  const pending = boundedFetch("https://mesonet.agron.iastate.edu/x", { fetchImpl: hang, maxBytes: 10, signal: outer.signal });
  outer.abort();
  await assert.rejects(pending, /timed out|could not be reached/);
});

test("GFS cycle choice and inventory byte ranges", () => {
  const [newest, older] = gfsCandidates(NOW);
  assert.deepEqual([newest.ymd, newest.hh, newest.fff], ["20261216", "12", "009"]);
  assert.deepEqual([older.ymd, older.hh, older.fff], ["20261216", "06", "012"], "lead is capped at 12 h");
  const idx = ["584:34700000:d=2026121612:TMP:2 m above ground:9 hour fcst:", "585:34785881:d=2026121612:UGRD:10 m above ground:9 hour fcst:", "586:34864000:d=2026121612:VGRD:10 m above ground:9 hour fcst:", "587:34942540:d=2026121612:ICEG:10 m above mean sea level:9 hour fcst:"].join("\n");
  assert.deepEqual(windRangeFromIndex(idx), { start: 34785881, end: 34942539 });
  assert.equal(windRangeFromIndex("1:0:d=x:TMP:surface:anl:"), null);
});

test("wind: unpublished cycle falls back, real bytes decode, field validates", async () => {
  clearWeatherCache();
  const gfs = new Uint8Array(Buffer.from(GFS_SUBSET_BASE64, "base64"));
  const urls = [];
  const fetchImpl = async (url, init) => {
    urls.push(url);
    if (url.includes("/gfs.20261216/12/")) return respond("<Error>NoSuchKey</Error>", { status: 404 });
    if (url.endsWith(".idx")) return respond(`1:0:d=2026121606:UGRD:10 m above ground:12 hour fcst:\n2:270:d=2026121606:VGRD:10 m above ground:12 hour fcst:\n3:${gfs.length}:d=2026121606:ICEG:10 m above mean sea level:12 hour fcst:\n`);
    assert.equal(init.headers.range, `bytes=0-${gfs.length - 1}`);
    return respond(gfs, { status: 206 });
  };
  const response = await createWeatherResponse(req("product=wind"), { fetchImpl, now: NOW });
  const body = await response.json();
  assert.equal(response.status, 200, body.error);
  assert.equal(body.field.runTime, "2026-12-16T12:00:00Z", "run and valid time come from the GRIB, not the URL");
  assert.equal(body.field.synthetic, false);
  assert.match(body.field.source, /noaa-gfs-bdp-pds\.s3\.amazonaws\.com\/gfs\.20261216\/06\//);
  assert.ok(!urls.some((u) => u.includes("nomads")), "NOMADS is not asked when AWS simply lacks the cycle");
  assert.match(response.headers.get("cache-control"), /s-maxage=1800/);
});

test("wind: when no source has a field the error is explicit and nothing synthetic is returned", async () => {
  clearWeatherCache();
  const fetchImpl = async (url) => (url.includes("nomads") ? respond("<html>data file is not present</html>") : respond("boom", { status: 500 }));
  const response = await createWeatherResponse(req("product=wind"), { fetchImpl, now: NOW });
  assert.equal(response.status, 502);
  const body = await response.json();
  assert.equal(body.ok, false);
  assert.equal(body.field, undefined);
  assert.match(body.error, /GFS inventory returned HTTP 500/);
});

test("alerts keep only polygons, trim properties and count what is not drawn", () => {
  const collection = { features: [
    { id: "https://api.weather.gov/alerts/urn:1", geometry: { type: "Polygon", coordinates: [[[-90, 30], [-89, 30], [-89, 31], [-90, 30]]] }, properties: { event: "Tornado Warning", severity: "Extreme", description: "x".repeat(5000), areaDesc: "Somewhere", parameters: { big: true } } },
    { id: "https://api.weather.gov/alerts/urn:2", geometry: null, properties: { event: "Winter Storm Warning" } },
    { id: "javascript:alert(1)", geometry: { type: "MultiPolygon", coordinates: [] }, properties: { event: "Flood Warning" } },
  ] };
  const { drawn, total } = alertPolygons(collection);
  assert.equal(total, 3);
  assert.equal(drawn.length, 2);
  assert.equal(drawn[0].properties.event, "Tornado Warning");
  assert.equal(drawn[0].properties.description, undefined, "long text is not passed on");
  assert.equal(drawn[0].properties.parameters, undefined);
  assert.equal(drawn[0].properties.url, "https://api.weather.gov/alerts/urn:1");
  assert.equal(drawn[1].properties.url, undefined, "unsafe links are dropped");
});

test("a stale alerts copy is dated from the real fetch, not from the last cache hit", async () => {
  clearWeatherCache();
  const good = respond({ features: [{ id: "https://api.weather.gov/alerts/urn:1", geometry: { type: "Polygon", coordinates: [[[-90, 30], [-89, 30], [-89, 31], [-90, 30]]] }, properties: { event: "Tornado Warning" } }] });
  const first = await createWeatherResponse(req("product=alerts"), { fetchImpl: async () => good, now: NOW });
  assert.equal((await first.json()).cache, "miss");
  // Inside the 2 minute cache window: a hit, which must not move the fetch time.
  assert.equal((await (await createWeatherResponse(req("product=alerts"), { fetchImpl: async () => good, now: NOW + 100_000 })).json()).cache, "hit");
  const failing = async () => respond("boom", { status: 500 });
  const stale = await (await createWeatherResponse(req("product=alerts"), { fetchImpl: failing, now: NOW + 125_000 })).json();
  assert.equal(stale.stale, true);
  assert.equal(stale.staleSince, "2026-12-16T19:40:00Z");
});
