// /api/forecast: NOAA GFS forecast maps, GFS-Wave heights, point forecasts and NWS text.
// Model output only, always with its run time and valid time. Fixed upstream hosts, redirects
// refused, per-request timeouts, byte caps, bounded parallel requests and an in-memory cache.
//
//   product=run                          newest complete GFS run (f120 published) and the steps
//   product=field&var=&run=&fh=          one global 1° field, quantised to 16 bits
//   product=point&lat=&lon=              multi-day series at one point (GFS 0.25° via NOMADS)
//   product=nws&lat=&lon=                NWS forecast text, US points only

import { boundedFetch, UpstreamError } from "./weather-response.js";
import { decodeGrib2, globalDegreeGrid, sampleMessage } from "../weather/grib2.js";
import { FORECAST_STEPS, FORECAST_VARIABLES, forecastVariable, matchesGrib } from "../forecast/variables.js";

const AWS = "https://noaa-gfs-bdp-pds.s3.amazonaws.com";
const NOMADS = "https://nomads.ncep.noaa.gov/cgi-bin";
const SIX_HOURS = 6 * 3_600_000;
const PRODUCTS = new Set(["run", "field", "point", "nws"]);
const LIMITS = Object.freeze({
  index: { bytes: 256 * 1024 },
  message: { bytes: 2 * 1024 * 1024 },
  wave: { bytes: 2 * 1024 * 1024, timeoutMs: 8500 },
  pointStep: { bytes: 64 * 1024, timeoutMs: 6000 },
  nws: { bytes: 512 * 1024 },
});
const TTL = Object.freeze({ run: 10 * 60_000, field: 6 * 3_600_000, point: 60 * 60_000, pointPartial: 2 * 60_000, nws: 15 * 60_000 });
const MAX_AGE = Object.freeze({ run: 300, field: 21_600, point: 1800, nws: 900 });
// Point series: 3-hourly for the first two days from now, 6-hourly to the end of day five.
const POINT_PARALLEL = 6;
const POINT_BUILDS_AT_ONCE = 2;
// Netlify ends a synchronous function at about 10 s, so each reply has one deadline: every fetch gets only
// the time left, and a fallback or further try is skipped when less than FALLBACK_MIN_MS remains.
export const REPLY_DEADLINE_MS = 8000;
const FALLBACK_MIN_MS = 1500;
// NOMADS publishes no rate limit we could find. This per-instance budget is kept low: two uncached
// point series (at most 29 requests each) and a couple of map fallbacks a minute.
const NOMADS_PER_MINUTE = 60;

const SOURCE_GFS = Object.freeze({ name: "NOAA NCEP Global Forecast System (GFS)", url: "https://registry.opendata.aws/noaa-gfs-bdp-pds/", license: "NOAA open data, no restrictions; attribution requested", licenseUrl: "https://registry.opendata.aws/noaa-gfs-bdp-pds/" });
const SOURCE_WAVE = Object.freeze({ name: "NOAA NCEP GFS-Wave (WAVEWATCH III) via NOMADS", url: "https://nomads.ncep.noaa.gov/", license: "US Government public domain", licenseUrl: "https://www.weather.gov/disclaimer" });
const SOURCE_NWS = Object.freeze({ name: "NOAA National Weather Service API", url: "https://www.weather.gov/documentation/services-web-api", license: "US Government public domain", licenseUrl: "https://www.weather.gov/disclaimer" });

// NOMADS grib filter names, used for the point series and as a fallback for maps.
const NOMADS_NAMES = Object.freeze({
  temp: [["TMP"], ["2_m_above_ground"]],
  wind: [["UGRD", "VGRD"], ["10_m_above_ground"]],
  gust: [["GUST"], ["surface"]],
  precip: [["PRATE"], ["surface"]],
  accum: [["APCP"], ["surface"]],
  cloud: [["TCDC"], ["entire_atmosphere"]],
  pressure: [["PRMSL"], ["mean_sea_level"]],
  rh: [["RH"], ["2_m_above_ground"]],
  cape: [["CAPE"], ["surface"]],
});

const cache = new Map();
const building = new Map();
let pointBuilds = 0;
let nomadsBudget = { windowStart: 0, used: 0 };

export function clearForecastCache() {
  cache.clear();
  building.clear();
  pointBuilds = 0;
  nomadsBudget = { windowStart: 0, used: 0 };
}

/** Takes `count` NOMADS requests from this minute's budget, all or none. */
function takeNomads(now, count) {
  if (now - nomadsBudget.windowStart >= 60_000) nomadsBudget = { windowStart: now, used: 0 };
  if (nomadsBudget.used + count > NOMADS_PER_MINUTE) throw new UpstreamError("NOAA NOMADS request budget for this minute is used up; try again in a minute", 503);
  nomadsBudget.used += count;
}

/**
 * One build per key at a time: later callers share the build already running. That build runs on its first
 * caller's deadline, so a later caller whose shared build failed builds again while it has time of its own.
 * A busy or over-budget answer (503) is passed on as it is.
 */
async function shared(key, deadline, load) {
  const running = building.get(key);
  if (running) {
    try {
      return await running;
    } catch (error) {
      if (!(error instanceof UpstreamError) || error.status === 503 || deadline - performance.now() < FALLBACK_MIN_MS) throw error;
      return shared(key, deadline, load);
    }
  }
  const build = load().finally(() => building.delete(key));
  building.set(key, build);
  return build;
}

/** boundedFetch cut to the time left before the reply deadline. */
function fetchBy(deadline, url, options) {
  const left = Math.floor(deadline - performance.now());
  if (left <= 0) throw new UpstreamError("Forecast reply deadline reached; try again", 504);
  return boundedFetch(url, { ...options, timeoutMs: Math.min(options.timeoutMs ?? left, left) });
}

async function cached(key, ttlMs, now, load, max = 64) {
  const hit = cache.get(key);
  if (hit && hit.expires > now) {
    // Refresh the entry's place so busy keys stay.
    cache.delete(key);
    cache.set(key, hit);
    return { ...hit.value, cache: "hit" };
  }
  const value = await load();
  cache.set(key, { value, expires: now + (typeof ttlMs === "function" ? ttlMs(value) : ttlMs) });
  while (cache.size > max) cache.delete(cache.keys().next().value);
  return { ...value, cache: "miss" };
}

const text = (bytes) => new TextDecoder().decode(bytes);
const iso = (ms) => new Date(ms).toISOString().replace(".000Z", "Z");

/** "2026121700" -> { ms, ymd, hh } or null. Only the four daily cycles, not in the future, at most 7 days old. */
export function parseRun(value, now) {
  const m = /^(\d{4})(\d{2})(\d{2})(00|06|12|18)$/.exec(String(value || ""));
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]));
  if (!Number.isFinite(ms) || iso(ms).slice(0, 13).replace(/[-T]/g, "") !== value) return null;
  if (ms > now || ms < now - 7 * 86_400_000) return null;
  return { ms, id: value, ymd: value.slice(0, 8), hh: value.slice(8) };
}

function runFromMs(ms) {
  const s = iso(ms);
  const id = s.slice(0, 13).replace(/[-T]/g, "");
  return { ms, id, ymd: id.slice(0, 8), hh: id.slice(8) };
}

const fff = (fh) => String(fh).padStart(3, "0");
const atmosUrl = (run, fh) => `${AWS}/gfs.${run.ymd}/${run.hh}/atmos/gfs.t${run.hh}z.pgrb2.1p00.f${fff(fh)}`;

/** Byte range of the first idx line matching `pattern` (and, with `pair`, the line right after it). */
export function rangeFromIndex(indexText, pattern, pair = null) {
  const lines = String(indexText).split(/\r?\n/).filter(Boolean);
  const at = lines.findIndex((line) => pattern.test(line));
  if (at < 0) return null;
  let last = at;
  if (pair) {
    if (!pair.test(lines[at + 1] || "")) return null;
    last = at + 1;
  }
  const start = Number(lines[at].split(":")[1]);
  const next = lines[last + 1];
  const end = next ? Number(next.split(":")[1]) - 1 : null;
  if (!Number.isFinite(start) || (end !== null && !(end > start))) return null;
  return { start, end };
}

// ---------- run ----------

/** The newest run whose last step (f120) is published, newest first among the last four cycles. */
async function latestRun({ fetchImpl, now, deadline }) {
  const newest = Math.floor((now - 3.5 * 3_600_000) / SIX_HOURS) * SIX_HOURS;
  const tried = [];
  for (let k = 0; k < 4; k += 1) {
    if (k > 0 && deadline - performance.now() < FALLBACK_MIN_MS) throw new UpstreamError(`No complete GFS run found in time (tried ${tried.join(", ")}); try again`, 504);
    const run = runFromMs(newest - k * SIX_HOURS);
    const response = await fetchBy(deadline, `${atmosUrl(run, 120)}.idx`, { fetchImpl, maxBytes: LIMITS.index.bytes, headers: { range: "bytes=0-0" } });
    tried.push(run.id);
    if (response.status === 200 || response.status === 206) {
      return {
        product: "run",
        run: run.id,
        runTime: iso(run.ms),
        steps: FORECAST_STEPS.map((fh) => ({ fh, validTime: iso(run.ms + fh * 3_600_000) })),
        variables: FORECAST_VARIABLES.map((v) => ({ id: v.id, label: v.label, base: v.base, derived: v.derived })),
        model: "NOAA GFS 1.0° (maps), 0.25° (point forecasts)",
        source: SOURCE_GFS,
      };
    }
    if (response.status !== 404 && response.status !== 403) throw new UpstreamError(`GFS inventory returned HTTP ${response.status}`);
  }
  throw new UpstreamError(`No complete GFS run found (tried ${tried.join(", ")})`);
}

// ---------- fields ----------

/** Quantise to unsigned 16-bit, little-endian, base64. 65535 marks "no value". */
export function encodeField(values) {
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (min === Infinity) throw new UpstreamError("Decoded field has no values");
  const scale = max > min ? (max - min) / 65534 : 1;
  const bytes = new Uint8Array(values.length * 2);
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i];
    const q = Number.isFinite(v) ? Math.round((v - min) / scale) : 65535;
    bytes[i * 2] = q & 255;
    bytes[i * 2 + 1] = q >> 8;
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return { encoding: "uint16le-base64", offset: min, scale, missing: 65535, data: btoa(binary), min, max };
}

function pickMessage(messages, variable) {
  const candidates = messages.filter((m) => matchesGrib(m, variable.grib));
  if (variable.id === "accum") return candidates.find((m) => m.statistic?.process === 1 && m.statistic.startHours === 0) || null;
  return candidates[0] || null;
}

function fieldValues(messages, variable) {
  if (variable.id === "wind") {
    const u = messages.find((m) => matchesGrib(m, variable.grib));
    const v = messages.find((m) => matchesGrib(m, { ...variable.grib, number: 3 }));
    if (!u || !v) throw new UpstreamError("GFS message has no 10 m U/V pair");
    const gu = globalDegreeGrid(u);
    const gv = globalDegreeGrid(v);
    const out = new Float32Array(gu.values.length);
    for (let i = 0; i < out.length; i += 1) out[i] = Math.hypot(gu.values[i], gv.values[i]);
    return { grid: gu, values: out, message: u };
  }
  const message = pickMessage(messages, variable);
  if (!message) throw new UpstreamError(`GFS file has no ${variable.label} message`);
  const grid = globalDegreeGrid(message);
  const out = new Float32Array(grid.values.length);
  for (let i = 0; i < out.length; i += 1) out[i] = variable.convert(grid.values[i]);
  return { grid, values: out, message };
}

async function atmosMessages(variable, run, fh, { fetchImpl, now, deadline }) {
  const base = atmosUrl(run, fh);
  const errors = [];
  try {
    const index = await fetchBy(deadline, `${base}.idx`, { fetchImpl, maxBytes: LIMITS.index.bytes });
    if (index.status !== 200) throw new UpstreamError(`GFS inventory returned HTTP ${index.status}`, index.status === 404 ? 404 : 502);
    const range = rangeFromIndex(text(index.bytes), variable.idx, variable.pair);
    if (!range) throw new UpstreamError(`GFS f${fff(fh)} has no ${variable.label}`, 404);
    const grib = await fetchBy(deadline, base, { fetchImpl, maxBytes: LIMITS.message.bytes, headers: { range: `bytes=${range.start}-${range.end ?? ""}` } });
    if (grib.status !== 206) throw new UpstreamError(`GFS byte range returned HTTP ${grib.status}`);
    return { messages: decodeGrib2(grib.bytes), via: "AWS Open Data" };
  } catch (error) {
    if (error instanceof UpstreamError && error.status === 404) throw error;
    errors.push(error instanceof UpstreamError ? error.message : `GFS decode failed: ${String(error?.message || error).slice(0, 120)}`);
  }
  // AWS failed outright: one try at NOMADS, which serves the same files, if there is time and budget.
  if (deadline - performance.now() < FALLBACK_MIN_MS) throw new UpstreamError(`${errors.join("; ")}; no time left for the NOMADS fallback, try again`, 504);
  takeNomads(now, 1);
  const [vars, levs] = NOMADS_NAMES[variable.id];
  const params = new URLSearchParams({ dir: `/gfs.${run.ymd}/${run.hh}/atmos`, file: `gfs.t${run.hh}z.pgrb2.1p00.f${fff(fh)}` });
  for (const name of vars) params.set(`var_${name}`, "on");
  for (const name of levs) params.set(`lev_${name}`, "on");
  const grib = await fetchBy(deadline, `${NOMADS}/filter_gfs_1p00.pl?${params}`, { fetchImpl, maxBytes: LIMITS.message.bytes });
  if (grib.status !== 200 || grib.bytes[0] !== 0x47) throw new UpstreamError(`${errors.join("; ")}; NOMADS fallback returned HTTP ${grib.status}`);
  return { messages: decodeGrib2(grib.bytes), via: "NOMADS (AWS failed)" };
}

async function waveMessages(run, fh, { fetchImpl, now, deadline }) {
  // GFS-Wave on AWS uses JPEG 2000 packing; the NOMADS filter repacks a subregion with simple packing.
  takeNomads(now, 1);
  const params = new URLSearchParams({ dir: `/gfs.${run.ymd}/${run.hh}/wave/gridded`, file: `gfswave.t${run.hh}z.global.0p25.f${fff(fh)}.grib2`, var_HTSGW: "on", subregion: "", toplat: "90", leftlon: "0", rightlon: "360", bottomlat: "-90" });
  const grib = await fetchBy(deadline, `${NOMADS}/filter_gfswave.pl?${params}`, { fetchImpl, maxBytes: LIMITS.wave.bytes, timeoutMs: LIMITS.wave.timeoutMs });
  if (grib.status === 404) throw new UpstreamError(`GFS-Wave f${fff(fh)} is not published for this run`, 404);
  if (grib.status !== 200 || grib.bytes[0] !== 0x47) throw new UpstreamError(`NOMADS GFS-Wave returned HTTP ${grib.status}`);
  return { messages: decodeGrib2(grib.bytes), via: "NOMADS grib filter" };
}

async function field(variable, run, fh, { fetchImpl, now, deadline }) {
  if (variable.needsLead && fh === 0) throw new UpstreamError("Accumulated precipitation starts after the first step: pick a later time", 404);
  const started = performance.now();
  const { messages, via } = variable.wave ? await waveMessages(run, fh, { fetchImpl, now, deadline }) : await atmosMessages(variable, run, fh, { fetchImpl, now, deadline });
  const { grid, values, message } = fieldValues(messages, variable);
  if (message.referenceTime !== run.ms) throw new UpstreamError("GFS message run time does not match the requested run");
  const lead = message.statistic ? message.statistic.startHours + message.statistic.lengthHours : message.forecastHours;
  if (lead !== fh) throw new UpstreamError(`GFS message is for +${lead} h, not +${fh} h`);
  const encoded = encodeField(values);
  return {
    product: "field",
    var: variable.id,
    label: variable.label,
    base: variable.base,
    model: variable.wave ? "NOAA GFS-Wave 0.25°, shown at 1°" : "NOAA GFS 1.0°",
    run: run.id,
    runTime: iso(run.ms),
    fh,
    validTime: iso(run.ms + fh * 3_600_000),
    derived: variable.derived,
    grid: { lat0: grid.lat0, lon0: grid.lon0, dLat: grid.dLat, dLon: grid.dLon, nLat: grid.nLat, nLon: grid.nLon },
    ...encoded,
    retrievedAt: iso(now),
    via,
    buildMs: Math.round(performance.now() - started),
    source: variable.wave ? SOURCE_WAVE : SOURCE_GFS,
  };
}

// ---------- point series ----------

/** Forecast hours for a point series: 3-hourly for 48 h from the current step, then 6-hourly to +120 h. */
export function pointLeads(runMs, now) {
  const current = Math.max(0, Math.min(120, Math.floor((now - runMs) / (3 * 3_600_000)) * 3));
  return FORECAST_STEPS.filter((fh) => fh >= current && (fh <= current + 48 || fh % 6 === 0));
}

async function mapLimit(items, limit, deadline, fn) {
  const results = Array.from({ length: items.length }, () => null);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next;
      next += 1;
      if (performance.now() > deadline) {
        results[index] = { error: "skipped: time budget used up" };
        continue;
      }
      try {
        results[index] = await fn(items[index]);
      } catch (error) {
        results[index] = { error: error instanceof UpstreamError ? error.message : `decode failed: ${String(error?.message || error).slice(0, 100)}` };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** Values at one point from one NOMADS subset holding every point variable. */
export function pointValues(messages, lat, lon) {
  const at = (spec, extra = () => true) => {
    const message = messages.find((m) => matchesGrib(m, spec) && extra(m));
    return message ? sampleMessage(message, lat, lon) : null;
  };
  const round = (value, digits) => (value == null ? null : Math.round(value * 10 ** digits) / 10 ** digits);
  const kelvin = at({ discipline: 0, category: 0, number: 0, surfaceType: 103, surfaceValue: 2 });
  const u = at({ discipline: 0, category: 2, number: 2, surfaceType: 103, surfaceValue: 10 });
  const v = at({ discipline: 0, category: 2, number: 3, surfaceType: 103, surfaceValue: 10 });
  const rate = at({ discipline: 0, category: 1, number: 7, surfaceType: 1, productTemplate: 0 });
  const total = at({ discipline: 0, category: 1, number: 8, surfaceType: 1, productTemplate: 8 }, (m) => m.statistic?.process === 1 && m.statistic.startHours === 0);
  const pressure = at({ discipline: 0, category: 3, number: 1, surfaceType: 101 });
  let windFrom = null;
  if (u != null && v != null) windFrom = Math.round(((Math.atan2(-u, -v) * 180) / Math.PI + 360) % 360);
  return {
    temp: round(kelvin == null ? null : kelvin - 273.15, 1),
    wind: round(u != null && v != null ? Math.hypot(u, v) : null, 1),
    windFrom,
    gust: round(at({ discipline: 0, category: 2, number: 22, surfaceType: 1 }), 1),
    precipRate: round(rate == null ? null : rate * 3600, 2),
    precipTotal: round(total, 2),
    cloud: round(at({ discipline: 0, category: 6, number: 1, surfaceType: 10, productTemplate: 0 }), 0),
    pressure: round(pressure == null ? null : pressure / 100, 1),
    rh: round(at({ discipline: 0, category: 1, number: 1, surfaceType: 103, surfaceValue: 2 }), 0),
  };
}

/** NOMADS 0.25° subregion just around the point: 2 x 2 grid points, longitudes 0-360. */
export function pointBox(lat, lon) {
  const lon360 = ((lon % 360) + 360) % 360;
  let bottom = Math.floor(lat * 4) / 4;
  if (bottom >= 90) bottom = 89.75;
  const left = Math.floor(lon360 * 4) / 4;
  return { bottom, top: bottom + 0.25, left, right: left + 0.25, lon360 };
}

async function pointSeries(lat, lon, { fetchImpl, now, deadline }) {
  const run = await cached("run", TTL.run, now, () => latestRun({ fetchImpl, now, deadline }));
  const runInfo = parseRun(run.run, now + 1) || runFromMs(Date.parse(run.runTime));
  const box = pointBox(lat, lon);
  // Cached per grid box and run: the decoded 2 x 2 subsets, sampled at the requested point on every reply.
  const key = `point:${run.run}:${box.bottom}:${box.left}`;
  // A series with missing steps is kept only briefly, so the gaps fill on a later request without a fresh set each time.
  const keep = (value) => (value.leads.some((lead) => lead.error) ? TTL.pointPartial : TTL.point);
  const grid = await cached(key, keep, now, () => shared(key, deadline, async () => {
    if (pointBuilds >= POINT_BUILDS_AT_ONCE) throw new UpstreamError("Point forecasts are busy; try again in a minute", 503);
    const leads = pointLeads(runInfo.ms, now);
    takeNomads(now, leads.length);
    pointBuilds += 1;
    const started = performance.now();
    try {
      const results = await mapLimit(leads, POINT_PARALLEL, deadline, async (fh) => {
        const params = new URLSearchParams({ dir: `/gfs.${runInfo.ymd}/${runInfo.hh}/atmos`, file: `gfs.t${runInfo.hh}z.pgrb2.0p25.f${fff(fh)}` });
        for (const name of ["TMP", "UGRD", "VGRD", "GUST", "PRATE", "APCP", "TCDC", "PRMSL", "RH"]) params.set(`var_${name}`, "on");
        for (const name of ["2_m_above_ground", "10_m_above_ground", "surface", "entire_atmosphere", "mean_sea_level"]) params.set(`lev_${name}`, "on");
        params.set("subregion", "");
        params.set("toplat", String(box.top));
        params.set("leftlon", String(box.left));
        params.set("rightlon", String(box.right));
        params.set("bottomlat", String(box.bottom));
        const grib = await fetchBy(deadline, `${NOMADS}/filter_gfs_0p25.pl?${params}`, { fetchImpl, maxBytes: LIMITS.pointStep.bytes, timeoutMs: LIMITS.pointStep.timeoutMs });
        if (grib.status !== 200 || grib.bytes[0] !== 0x47) throw new UpstreamError(`NOMADS returned HTTP ${grib.status} for +${fh} h`);
        const messages = decodeGrib2(grib.bytes);
        if (!messages.length || messages.some((m) => m.referenceTime !== runInfo.ms)) throw new UpstreamError(`NOMADS +${fh} h is from a different run`);
        if (messages.some((m) => (m.statistic ? m.statistic.startHours + m.statistic.lengthHours : m.forecastHours) !== fh)) throw new UpstreamError(`NOMADS returned another step for +${fh} h`);
        return { messages };
      });
      if (!results.some((r) => r && !r.error)) throw new UpstreamError(`No forecast steps could be read: ${results.map((r) => r?.error || "no data").slice(0, 3).join("; ")}`);
      return { leads: leads.map((fh, i) => ({ fh, ...results[i] })), ms: Math.round(performance.now() - started) };
    } finally {
      pointBuilds -= 1;
    }
  }), 128);
  const steps = [];
  const missing = [];
  for (const r of grid.leads) {
    if (!r.messages) {
      missing.push({ fh: r.fh, validTime: iso(runInfo.ms + r.fh * 3_600_000), error: r.error || "no data" });
      continue;
    }
    const values = pointValues(r.messages, lat, box.lon360);
    // The total since the run started is zero at the run start by definition.
    steps.push({ fh: r.fh, validTime: iso(runInfo.ms + r.fh * 3_600_000), ...values, precipTotal: r.fh === 0 ? 0 : values.precipTotal });
  }
  // Precipitation in each interval: the difference of the run totals. Derived, and labelled so.
  for (let i = 0; i < steps.length; i += 1) {
    const prev = steps[i - 1];
    const cur = steps[i];
    cur.precip = prev && prev.precipTotal != null && cur.precipTotal != null ? Math.max(0, Math.round((cur.precipTotal - prev.precipTotal) * 100) / 100) : null;
    cur.precipHours = prev ? cur.fh - prev.fh : null;
  }
  return {
    product: "point",
    lat: Math.round(lat * 1e4) / 1e4,
    lon: Math.round(lon * 1e4) / 1e4,
    model: "NOAA GFS 0.25°, bilinear between the four nearest grid points",
    run: run.run,
    runTime: run.runTime,
    steps,
    missing,
    units: { temp: "C", wind: "ms", gust: "ms", precipRate: "mmh", precipTotal: "mm", precip: "mm", cloud: "pct", pressure: "hPa", rh: "pct", windFrom: "degrees, direction the wind comes from" },
    derived: "Wind speed and direction from U and V at 10 m. Interval precipitation is the difference between GFS run totals (APCP from the run start). Pressure is reduced to sea level.",
    timing: { ms: grid.ms, requests: grid.leads.length, parallel: POINT_PARALLEL },
    source: { ...SOURCE_GFS, via: "NOMADS grib filter (0.25° subregion)" },
    cache: grid.cache,
  };
}

// ---------- NWS text ----------

function nwsForecastUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === "https:" && url.hostname === "api.weather.gov" && /^\/gridpoints\/[A-Z]{3}\/\d+,\d+\/forecast$/.test(url.pathname) && !url.search ? url.href : null;
  } catch {
    return null;
  }
}

async function nwsText(lat, lon, { fetchImpl, now, deadline }) {
  const la = lat.toFixed(4).replace(/\.?0+$/, "");
  const lo = lon.toFixed(4).replace(/\.?0+$/, "");
  return cached(`nws:${lat.toFixed(2)}:${lon.toFixed(2)}`, TTL.nws, now, async () => {
    const headers = { accept: "application/geo+json" };
    const points = await fetchBy(deadline, `https://api.weather.gov/points/${la},${lo}`, { fetchImpl, maxBytes: LIMITS.nws.bytes, headers });
    if (points.status === 404) return { product: "nws", available: false, reason: "The NWS forecasts only for the United States and its territories. This point is outside them.", source: SOURCE_NWS };
    if (points.status !== 200) throw new UpstreamError(`NWS points returned HTTP ${points.status}`);
    let meta;
    try {
      meta = JSON.parse(text(points.bytes));
    } catch {
      throw new UpstreamError("NWS points returned invalid JSON");
    }
    const forecastUrl = nwsForecastUrl(meta?.properties?.forecast);
    if (!forecastUrl) return { product: "nws", available: false, reason: "NWS has no forecast office grid for this point.", source: SOURCE_NWS };
    const forecast = await fetchBy(deadline, forecastUrl, { fetchImpl, maxBytes: LIMITS.nws.bytes, headers });
    if (forecast.status !== 200) throw new UpstreamError(`NWS forecast returned HTTP ${forecast.status}`);
    let body;
    try {
      body = JSON.parse(text(forecast.bytes));
    } catch {
      throw new UpstreamError("NWS forecast returned invalid JSON");
    }
    const str = (value, max) => (typeof value === "string" ? value.slice(0, max) : null);
    const periods = (Array.isArray(body?.properties?.periods) ? body.properties.periods : []).slice(0, 14).map((p) => ({
      name: str(p.name, 60),
      startTime: str(p.startTime, 40),
      endTime: str(p.endTime, 40),
      isDaytime: p.isDaytime === true,
      temperature: Number.isFinite(p.temperature) ? p.temperature : null,
      temperatureUnit: str(p.temperatureUnit, 2),
      windSpeed: str(p.windSpeed, 40),
      windDirection: str(p.windDirection, 4),
      shortForecast: str(p.shortForecast, 120),
      detailedForecast: str(p.detailedForecast, 600),
    }));
    const place = meta.properties.relativeLocation?.properties;
    return {
      product: "nws",
      available: true,
      office: str(meta.properties.cwa, 4),
      place: place ? [str(place.city, 60), str(place.state, 4)].filter(Boolean).join(", ") : null,
      updated: str(body?.properties?.updateTime || body?.properties?.updated, 40),
      periods,
      link: `https://forecast.weather.gov/MapClick.php?lat=${la}&lon=${lo}`,
      source: SOURCE_NWS,
    };
  }, 128);
}

// ---------- handler ----------

function json(body, status, maxAge) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": status === 200 ? `public, max-age=${Math.min(maxAge, 3600)}, s-maxage=${maxAge}` : "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

function coordinate(params, name, limit) {
  const raw = params.get(name);
  if (raw == null || !/^-?\d{1,3}(\.\d{1,6})?$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isFinite(value) && Math.abs(value) <= limit ? value : null;
}

export async function createForecastResponse(request, { fetchImpl = globalThis.fetch, now = Date.now(), deadlineMs = REPLY_DEADLINE_MS } = {}) {
  const deadline = performance.now() + deadlineMs;
  if (request.method !== "GET") return json({ ok: false, error: "Method not allowed" }, 405, 0);
  const params = new URL(request.url).searchParams;
  const product = params.get("product") || "";
  if (!PRODUCTS.has(product)) return json({ ok: false, error: `product must be one of ${[...PRODUCTS].join(", ")}` }, 400, 0);
  try {
    let body;
    if (product === "run") {
      body = await cached("run", TTL.run, now, () => latestRun({ fetchImpl, now, deadline }));
    } else if (product === "field") {
      const variable = forecastVariable(params.get("var") || "");
      if (!variable) return json({ ok: false, error: `var must be one of ${FORECAST_VARIABLES.map((v) => v.id).join(", ")}` }, 400, 0);
      const run = parseRun(params.get("run"), now);
      if (!run) return json({ ok: false, error: "run must be a GFS cycle from the last 7 days, as YYYYMMDDHH with HH 00, 06, 12 or 18" }, 400, 0);
      const fh = Number(params.get("fh"));
      if (!/^\d{1,3}$/.test(params.get("fh") || "") || !FORECAST_STEPS.includes(fh)) return json({ ok: false, error: "fh must be a forecast hour from 0 to 120 in steps of 3" }, 400, 0);
      body = await cached(`field:${variable.id}:${run.id}:${fh}`, TTL.field, now, () => field(variable, run, fh, { fetchImpl, now, deadline }), 48);
    } else {
      const lat = coordinate(params, "lat", 90);
      const lon = coordinate(params, "lon", 180);
      if (lat == null || lon == null) return json({ ok: false, error: "lat must be -90 to 90 and lon -180 to 180, as decimal degrees" }, 400, 0);
      body = product === "point" ? await pointSeries(lat, lon, { fetchImpl, now, deadline }) : await nwsText(lat, lon, { fetchImpl, now, deadline });
    }
    return json({ ok: true, generatedAt: iso(now), ...body }, 200, body.missing?.length ? TTL.pointPartial / 1000 : MAX_AGE[product]);
  } catch (error) {
    const message = error instanceof UpstreamError ? error.message : "Forecast request failed";
    return json({ ok: false, product, error: message, generatedAt: iso(now) }, error instanceof UpstreamError ? error.status : 500, 0);
  }
}
