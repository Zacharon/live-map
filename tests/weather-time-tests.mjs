import assert from "node:assert/strict";
import test from "node:test";
import { expandTimeDomain, formatAge, frameAge, frameAtOrBefore, framesFromIemScans, fromUtcInputValue, iemStamp, isoUtc, parseDuration, parseUtc, toUtcInputValue } from "../src/weather/time.js";
import { gibsTimeValue, radarTileUrl, satelliteProduct, satelliteTileUrl } from "../src/weather/providers.js";

const T = (s) => Date.parse(s);

test("parseUtc accepts UTC forms and refuses ambiguous or impossible times", () => {
  assert.equal(parseUtc("2026-12-16T19:40Z"), T("2026-12-16T19:40:00Z"));
  assert.equal(parseUtc("2026-12-16T19:40:00Z"), T("2026-12-16T19:40:00Z"));
  assert.equal(parseUtc("2026-12-16T19:40:00.000Z"), T("2026-12-16T19:40:00Z"));
  assert.equal(parseUtc("2026-12-16"), T("2026-12-16T00:00:00Z"));
  assert.equal(parseUtc("202612161940"), T("2026-12-16T19:40:00Z"));
  assert.equal(parseUtc("2026-12-16T19:40"), null, "a clock with no zone is not guessed");
  assert.equal(parseUtc("2026-12-16T19:40-05:00"), null, "a non-UTC offset is refused");
  assert.equal(parseUtc("2026-02-30"), null);
  assert.equal(parseUtc("2026-12-16T24:00Z"), null);
  assert.equal(parseUtc("nonsense"), null);
  assert.equal(parseUtc(undefined), null);
});

test("parseDuration reads GIBS periods", () => {
  assert.equal(parseDuration("PT10M"), 600_000);
  assert.equal(parseDuration("PT30M"), 1_800_000);
  assert.equal(parseDuration("P1D"), 86_400_000);
  assert.equal(parseDuration("PT1H"), 3_600_000);
  assert.equal(parseDuration("P"), null);
  assert.equal(parseDuration("PT0M"), null);
  assert.equal(parseDuration("10 minutes"), null);
});

test("IEM scan list becomes sorted unique frames; bad entries are dropped, not repaired", () => {
  const frames = framesFromIemScans({ scans: [{ ts: "2026-12-16T19:40Z" }, { ts: "2026-12-16T19:35Z" }, { ts: "2026-12-16T19:40Z" }, { ts: "garbage" }, {}, null] });
  assert.deepEqual(frames.map(isoUtc), ["2026-12-16T19:35:00Z", "2026-12-16T19:40:00Z"]);
  assert.deepEqual(framesFromIemScans(null), []);
  assert.deepEqual(framesFromIemScans({ scans: "x" }), []);
});

test("WMTS time domains expand inside the window, keep gaps and cap the count", () => {
  const domain = "2026-12-16T17:00:00Z/2026-12-16T17:30:00Z/PT10M,2026-12-16T18:00:00Z/2026-12-16T18:20:00Z/PT10M";
  const frames = expandTimeDomain(domain).map(isoUtc);
  assert.deepEqual(frames, ["2026-12-16T17:00:00Z", "2026-12-16T17:10:00Z", "2026-12-16T17:20:00Z", "2026-12-16T17:30:00Z", "2026-12-16T18:00:00Z", "2026-12-16T18:10:00Z", "2026-12-16T18:20:00Z"]);
  assert.ok(!frames.includes("2026-12-16T17:40:00Z"), "a gap stays a gap");
  const capped = expandTimeDomain("2026-12-01/2026-12-16T19:10:00Z/PT10M", { limit: 5 }).map(isoUtc);
  assert.deepEqual(capped, ["2026-12-16T18:30:00Z", "2026-12-16T18:40:00Z", "2026-12-16T18:50:00Z", "2026-12-16T19:00:00Z", "2026-12-16T19:10:00Z"]);
  const windowed = expandTimeDomain("2026-12-16/2026-12-16T19:10:00Z/PT10M", { fromMs: T("2026-12-16T18:45:00Z"), toMs: T("2026-12-16T19:05:00Z") }).map(isoUtc);
  assert.deepEqual(windowed, ["2026-12-16T18:50:00Z", "2026-12-16T19:00:00Z"]);
  assert.deepEqual(expandTimeDomain("2026-12-10/2026-12-12/P1D").map((ms) => isoUtc(ms).slice(0, 10)), ["2026-12-10", "2026-12-11", "2026-12-12"]);
  assert.deepEqual(expandTimeDomain("2026-12-12/2026-12-10/P1D"), [], "a reversed range yields nothing");
  assert.deepEqual(expandTimeDomain(""), []);
  assert.deepEqual(expandTimeDomain("2026-12-16T12:00:00Z").map(isoUtc), ["2026-12-16T12:00:00Z"]);
});

test("frameAtOrBefore never rounds forward", () => {
  const frames = ["2026-12-16T19:30Z", "2026-12-16T19:35Z", "2026-12-16T19:40Z"].map(parseUtc);
  assert.equal(frameAtOrBefore(frames, T("2026-12-16T19:39:59Z")), 1);
  assert.equal(frameAtOrBefore(frames, T("2026-12-16T19:40:00Z")), 2);
  assert.equal(frameAtOrBefore(frames, T("2026-12-16T20:40:00Z")), 2);
  assert.equal(frameAtOrBefore(frames, T("2026-12-16T19:29:00Z")), -1, "earlier than the window: no frame, not the first one");
  assert.equal(frameAtOrBefore([], Date.now()), -1);
});

test("latest-frame age turns stale past the threshold and missing when absent", () => {
  const now = T("2026-12-16T20:00:00Z");
  assert.equal(frameAge(T("2026-12-16T19:55:00Z"), now, 20 * 60_000).state, "fresh");
  assert.match(frameAge(T("2026-12-16T19:55:00Z"), now, 20 * 60_000).label, /5 min old/);
  const stale = frameAge(T("2026-12-16T19:00:00Z"), now, 20 * 60_000);
  assert.equal(stale.state, "stale");
  assert.match(stale.label, /^STALE/);
  assert.equal(frameAge(null, now, 1).state, "missing");
  assert.equal(formatAge(30_000), "under 1 min");
  assert.equal(formatAge(3 * 3_600_000), "3.0 h");
  assert.equal(formatAge(5 * 86_400_000), "5 days");
});

test("tile URLs carry exactly the listed frame time", () => {
  const ms = T("2026-12-16T19:35:00Z");
  assert.equal(iemStamp(ms), "202612161935");
  assert.equal(radarTileUrl(iemStamp(ms)), "https://mesonet.agron.iastate.edu/c/tile.py/1.0.0/ridge::USCOMP-N0Q-202612161935/{z}/{x}/{y}.png");
  const goes = satelliteProduct("GOES-East_ABI_Band13_Clean_Infrared");
  assert.equal(gibsTimeValue(goes, ms), "2026-12-16T19:35:00Z");
  assert.equal(satelliteTileUrl(goes, gibsTimeValue(goes, ms)), "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/GOES-East_ABI_Band13_Clean_Infrared/default/2026-12-16T19:35:00Z/GoogleMapsCompatible_Level6/{z}/{y}/{x}.png");
  const viirs = satelliteProduct("VIIRS_NOAA20_CorrectedReflectance_TrueColor");
  assert.equal(gibsTimeValue(viirs, ms), "2026-12-16", "daily products use a date");
  assert.equal(satelliteProduct("not-a-layer"), null);
});

test("datetime-local values are read as UTC", () => {
  const ms = T("2026-12-16T19:35:00Z");
  assert.equal(toUtcInputValue(ms), "2026-12-16T19:35");
  assert.equal(fromUtcInputValue("2026-12-16T19:35"), ms);
  assert.equal(fromUtcInputValue("2026-12-16"), null);
  assert.equal(fromUtcInputValue(""), null);
});
