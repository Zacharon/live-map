// /api/weather: frame lists, the GFS 10 m wind field and NWS warning polygons.
// Fixed upstream hosts, redirects refused, per-request timeout, byte cap and an in-memory cache.
// Tiles themselves are not proxied: the browser loads them from the hosts allowed in src/security-headers.js.

import { decodeGrib2, windFieldFromGrib } from "../weather/grib2.js";
import { RADAR, SATELLITE_PRODUCTS, satelliteProduct } from "../weather/providers.js";
import { expandTimeDomain, framesFromIemScans, isoUtc } from "../weather/time.js";
import { validateWindField } from "../map/wind-field.js";
import { REGION_SOURCES, radarRegion, RADAR_REGIONS, SITE_RANGE_KM } from "../weather/regions.js";

export const WEATHER_UPSTREAM_HOSTS = Object.freeze([
  "mesonet.agron.iastate.edu",
  "gibs.earthdata.nasa.gov",
  "noaa-gfs-bdp-pds.s3.amazonaws.com",
  "nomads.ncep.noaa.gov",
  "api.weather.gov",
  "geo.weather.gc.ca",
]);

const USER_AGENT = "LiveWorldMap/1.0 (+https://liveworldmap.netlify.app/)";
const PRODUCTS = new Set(["radar", "radar-region", "satellite", "wind", "alerts"]);
const LIMITS = Object.freeze({
  radar: { bytes: 64 * 1024, ttlMs: 60_000, maxAge: 60 },
  "radar-region": { bytes: 256 * 1024, ttlMs: 60_000, maxAge: 60 },
  satellite: { bytes: 64 * 1024, ttlMs: 5 * 60_000, maxAge: 300 },
  windIndex: { bytes: 256 * 1024 },
  wind: { bytes: 1024 * 1024, ttlMs: 30 * 60_000, maxAge: 1800 },
  alerts: { bytes: 16 * 1024 * 1024, ttlMs: 2 * 60_000, maxAge: 120 },
});
const TIMEOUT_MS = 8000;
// The NWS alert feed is about 2.5 MB of JSON (about 170 KB gzipped). It gets its own
// budget (6 s, then one 3 s retry, inside the 10 s function limit), asks for gzip explicitly,
// and a recent good copy is served, marked stale, if a refresh fails.
const ALERTS_TIMEOUTS_MS = Object.freeze([6000, 3000]);
const ALERTS_STALE_LIMIT_MS = 30 * 60_000;
const cache = new Map();
let lastAlerts = null; // { value, at }

export class UpstreamError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = "UpstreamError";
    this.status = status;
  }
}

/** Fetch an allowlisted URL with a timeout and a streamed byte cap. Returns { status, headers, bytes }. */
export async function boundedFetch(url, { fetchImpl = globalThis.fetch, maxBytes, timeoutMs = TIMEOUT_MS, headers = {}, signal } = {}) {
  const target = new URL(url);
  if (target.protocol !== "https:" || !WEATHER_UPSTREAM_HOSTS.includes(target.hostname) || target.username || target.password || target.port) {
    throw new UpstreamError(`Refused upstream host ${target.hostname}`, 500);
  }
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response;
    try {
      response = await fetchImpl(target.href, { redirect: "error", signal: controller.signal, headers: { "user-agent": USER_AGENT, ...headers } });
    } catch {
      throw new UpstreamError(controller.signal.aborted ? `${target.hostname} timed out` : `${target.hostname} could not be reached`, 504);
    }
    const declared = Number(response.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > maxBytes) {
      await response.body?.cancel?.();
      throw new UpstreamError(`${target.hostname} response is larger than ${maxBytes} bytes`);
    }
    const chunks = [];
    let total = 0;
    if (response.body?.getReader) {
      const reader = response.body.getReader();
      try {
        for (;;) {
          let step;
          try {
            step = await reader.read();
          } catch {
            throw new UpstreamError(controller.signal.aborted ? `${target.hostname} timed out` : `${target.hostname} response failed`, 504);
          }
          if (step.done) break;
          total += step.value.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new UpstreamError(`${target.hostname} response is larger than ${maxBytes} bytes`);
          }
          chunks.push(step.value);
        }
      } finally {
        reader.releaseLock?.();
      }
    } else {
      const buffer = new Uint8Array(await response.arrayBuffer());
      if (buffer.byteLength > maxBytes) throw new UpstreamError(`${target.hostname} response is larger than ${maxBytes} bytes`);
      chunks.push(buffer);
      total = buffer.byteLength;
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { status: response.status, headers: response.headers, bytes };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

// These two feeds usually answer in about two seconds but sometimes stall on the first connection.
// A second short try keeps the whole wait under 10 seconds.
async function fetchWithRetry(url, options) {
  try {
    return await boundedFetch(url, { ...options, timeoutMs: 4500 });
  } catch (error) {
    if (error.status !== 504) throw error;
    return boundedFetch(url, { ...options, timeoutMs: 4500 });
  }
}

function text(bytes) {
  return new TextDecoder().decode(bytes);
}

function parseJsonBytes(bytes, host) {
  try {
    return JSON.parse(text(bytes));
  } catch {
    throw new UpstreamError(`${host} returned invalid JSON`);
  }
}

async function cached(key, ttlMs, now, load) {
  const hit = cache.get(key);
  if (hit && hit.expires > now) return { ...hit.value, cache: "hit" };
  const value = await load();
  cache.set(key, { value, expires: now + ttlMs });
  if (cache.size > 32) cache.delete(cache.keys().next().value);
  return { ...value, cache: "miss" };
}

export function clearWeatherCache() {
  cache.clear();
  lastAlerts = null;
}

async function radarFrames({ fetchImpl, now }) {
  const end = new Date(now);
  const start = new Date(now - 2 * 3_600_000);
  const fmt = (d) => `${d.toISOString().slice(0, 16)}Z`;
  const url = `https://mesonet.agron.iastate.edu/json/radar?operation=list&product=N0Q&radar=USCOMP&start=${fmt(start)}&end=${fmt(end)}`;
  const response = await fetchWithRetry(url, { fetchImpl, maxBytes: LIMITS.radar.bytes });
  if (response.status !== 200) throw new UpstreamError(`IEM radar list returned HTTP ${response.status}`);
  const frames = framesFromIemScans(parseJsonBytes(response.bytes, "IEM")).filter((ms) => ms <= now + 60_000);
  return {
    product: "radar",
    frames: frames.map(isoUtc),
    latest: frames.length ? isoUtc(frames.at(-1)) : null,
    stepMinutes: RADAR.stepMs / 60_000,
    tileTemplate: RADAR.tileTemplate,
    coverage: RADAR.coverage,
    source: { name: RADAR.publisher, url: RADAR.sourceUrl, license: RADAR.license, licenseUrl: RADAR.licenseUrl },
  };
}

/** The time dimension of the first layer in a WMS 1.3.0 GetCapabilities document. */
export function wmsTimeDomain(xml) {
  const match = /<Dimension\b[^>]*\bname="time"[^>]*>([^<]*)<\/Dimension>/i.exec(String(xml));
  return match ? match[1].trim() : "";
}

async function regionFrames(region, { fetchImpl, now }) {
  const from = now - 2 * 3_600_000;
  const source = REGION_SOURCES[region.kind];
  const common = { product: "radar-region", region: region.id, name: region.name, source: { name: source.publisher, url: source.url, license: source.license, licenseUrl: source.licenseUrl, attribution: source.attribution } };
  if (region.kind === "wms") {
    const url = `https://geo.weather.gc.ca/geomet?service=WMS&version=1.3.0&request=GetCapabilities&layer=${region.layer}`;
    const response = await boundedFetch(url, { fetchImpl, maxBytes: LIMITS["radar-region"].bytes });
    if (response.status !== 200) throw new UpstreamError(`MSC GeoMet capabilities returned HTTP ${response.status}`);
    const domain = wmsTimeDomain(text(response.bytes));
    const frames = expandTimeDomain(domain, { fromMs: from, toMs: now + 60_000, limit: 30 });
    return { ...common, frames: frames.map(isoUtc), latest: frames.length ? isoUtc(frames.at(-1)) : null, domain, coverage: `Canadian radar network, 1 km rain rate (snow is a separate product), every ${region.stepMs / 60_000} minutes. Away from the radars GeoMet draws nothing, which is not the same as no precipitation.` };
  }
  const fmt = (ms) => `${new Date(ms).toISOString().slice(0, 16)}Z`;
  const sites = await Promise.all(region.sites.map(async (site) => {
    const url = `https://mesonet.agron.iastate.edu/json/radar?operation=list&product=N0B&radar=${site.id}&start=${fmt(from)}&end=${fmt(now)}`;
    try {
      const response = await fetchWithRetry(url, { fetchImpl, maxBytes: LIMITS.radar.bytes });
      if (response.status !== 200) throw new UpstreamError(`HTTP ${response.status}`);
      const scans = framesFromIemScans(parseJsonBytes(response.bytes, "IEM")).filter((ms) => ms <= now + 60_000);
      return { id: site.id, name: site.name, lat: site.lat, lon: site.lon, scans: scans.map(isoUtc), latest: scans.length ? isoUtc(scans.at(-1)) : null };
    } catch (error) {
      return { id: site.id, name: site.name, lat: site.lat, lon: site.lon, scans: [], latest: null, error: error instanceof UpstreamError ? error.message : "scan list failed" };
    }
  }));
  if (sites.every((site) => site.error)) throw new UpstreamError(`IEM scan lists failed for every ${region.name} radar`);
  return { ...common, sites, rangeKm: SITE_RANGE_KM, coverage: `${region.name}: ${sites.length} NEXRAD radar${sites.length === 1 ? "" : "s"}, each drawn within about ${SITE_RANGE_KM} km. Outside the circles there is no radar coverage, which is not the same as no rain.` };
}

export function parseDescribeDomains(xml) {
  const blocks = String(xml).match(/<DimensionDomain>[\s\S]*?<\/DimensionDomain>/g) || [];
  for (const block of blocks) {
    if (!/<ows:Identifier>\s*time\s*<\/ows:Identifier>/i.test(block)) continue;
    const domain = /<Domain>([\s\S]*?)<\/Domain>/.exec(block);
    return domain ? domain[1].trim() : "";
  }
  return "";
}

async function satelliteFrames(product, { fetchImpl, now }) {
  const daily = product.period === "P1D";
  const from = now - product.windowHours * 3_600_000;
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  const startText = daily ? day(from) : `${new Date(from).toISOString().slice(0, 19)}Z`;
  const endText = daily ? day(now + 86_400_000) : `${new Date(now + 600_000).toISOString().slice(0, 19)}Z`;
  const url = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/1.0.0/${product.id}/default/${product.matrixSet}/all/${startText}--${endText}.xml`;
  const response = await boundedFetch(url, { fetchImpl, maxBytes: LIMITS.satellite.bytes });
  if (response.status !== 200) throw new UpstreamError(`GIBS time domain returned HTTP ${response.status}`);
  const domain = parseDescribeDomains(text(response.bytes));
  // GIBS lists the next UTC day before it exists; a daily frame is kept only once its day has begun.
  const frames = expandTimeDomain(domain, { fromMs: daily ? Date.parse(`${day(from)}T00:00:00Z`) : from, toMs: daily ? now : now + 600_000, limit: daily ? 8 : 36 });
  return {
    product: "satellite",
    layer: product.id,
    frames: frames.map((ms) => (daily ? new Date(ms).toISOString().slice(0, 10) : isoUtc(ms))),
    latest: frames.length ? (daily ? new Date(frames.at(-1)).toISOString().slice(0, 10) : isoUtc(frames.at(-1))) : null,
    period: product.period,
    domain,
    source: { name: product.publisher, url: product.sourceUrl, license: product.license, licenseUrl: product.licenseUrl },
  };
}

/** GFS cycles to try, newest first: the cycle about 4 h old and the one before it. */
export function gfsCandidates(now) {
  const sixHours = 6 * 3_600_000;
  const newest = Math.floor((now - 3.5 * 3_600_000) / sixHours) * sixHours;
  return [newest, newest - sixHours].map((cycle) => {
    const lead = Math.max(0, Math.min(12, Math.round((now - cycle) / (3 * 3_600_000)) * 3));
    const iso = new Date(cycle).toISOString();
    return { cycle, lead, ymd: iso.slice(0, 10).replaceAll("-", ""), hh: iso.slice(11, 13), fff: String(lead).padStart(3, "0") };
  });
}

/** Byte range of the 10 m UGRD and VGRD messages from a GFS .idx inventory. */
export function windRangeFromIndex(indexText) {
  const lines = String(indexText).split(/\r?\n/).filter(Boolean);
  const rows = lines.map((line) => {
    const parts = line.split(":");
    return { start: Number(parts[1]), variable: parts[3], level: parts[4] };
  });
  const u = rows.findIndex((row) => row.variable === "UGRD" && row.level === "10 m above ground");
  const v = rows.findIndex((row) => row.variable === "VGRD" && row.level === "10 m above ground");
  if (u < 0 || v < 0 || v !== u + 1 || !Number.isFinite(rows[u].start)) return null;
  const after = rows[v + 1];
  if (!after || !Number.isFinite(after.start) || after.start <= rows[u].start) return null;
  return { start: rows[u].start, end: after.start - 1 };
}

async function windFromAws(candidate, { fetchImpl, now, step }) {
  const base = `https://noaa-gfs-bdp-pds.s3.amazonaws.com/gfs.${candidate.ymd}/${candidate.hh}/atmos/gfs.t${candidate.hh}z.pgrb2.1p00.f${candidate.fff}`;
  const index = await boundedFetch(`${base}.idx`, { fetchImpl, maxBytes: LIMITS.windIndex.bytes });
  if (index.status === 404 || index.status === 403) return null;
  if (index.status !== 200) throw new UpstreamError(`GFS inventory returned HTTP ${index.status}`);
  const range = windRangeFromIndex(text(index.bytes));
  if (!range) throw new UpstreamError("GFS inventory has no 10 m wind entries");
  const grib = await boundedFetch(base, { fetchImpl, maxBytes: LIMITS.wind.bytes, headers: { range: `bytes=${range.start}-${range.end}` } });
  if (grib.status !== 206) throw new UpstreamError(`GFS byte range returned HTTP ${grib.status}`);
  return windFieldFromGrib(decodeGrib2(grib.bytes), { step, retrievedAt: now, source: base });
}

async function windFromNomads(candidate, { fetchImpl, now, step }) {
  const params = new URLSearchParams({ dir: `/gfs.${candidate.ymd}/${candidate.hh}/atmos`, file: `gfs.t${candidate.hh}z.pgrb2.1p00.f${candidate.fff}`, var_UGRD: "on", var_VGRD: "on", lev_10_m_above_ground: "on" });
  const url = `https://nomads.ncep.noaa.gov/cgi-bin/filter_gfs_1p00.pl?${params}`;
  const grib = await boundedFetch(url, { fetchImpl, maxBytes: LIMITS.wind.bytes });
  if (grib.status !== 200 || grib.bytes[0] !== 0x47) return null;
  return windFieldFromGrib(decodeGrib2(grib.bytes), { step, retrievedAt: now, source: url });
}

async function windField({ fetchImpl, now, res }) {
  const step = res === 1 ? 1 : 2;
  const errors = [];
  const started = performance.now();
  for (const candidate of gfsCandidates(now)) {
    // The page gives up after 20 seconds, so do not start another model run late.
    if (performance.now() - started > 9000) break;
    // AWS first. NOMADS only when AWS fails outright, not when the cycle is simply unpublished.
    for (const loader of [windFromAws, windFromNomads]) {
      let field;
      try {
        field = await loader(candidate, { fetchImpl, now, step });
      } catch (error) {
        errors.push(error instanceof UpstreamError ? error.message : `GFS decode failed: ${String(error?.message || error).slice(0, 120)}`);
        continue;
      }
      if (!field) break;
      const check = validateWindField(field);
      if (!check.valid) {
        errors.push(`Decoded wind field failed validation: ${check.errors.join(", ")}`);
        continue;
      }
      return { product: "wind", field, source: { name: "NOAA NCEP GFS", url: "https://registry.opendata.aws/noaa-gfs-bdp-pds/", license: "US Government public domain", licenseUrl: "https://www.weather.gov/disclaimer" } };
    }
  }
  throw new UpstreamError(errors.length ? errors.join("; ") : "No recent GFS cycle is published yet");
}

const ALERT_KEYS = ["event", "headline", "severity", "urgency", "certainty", "effective", "onset", "expires", "senderName"];

function safeHttpsUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export function alertPolygons(collection) {
  const features = Array.isArray(collection?.features) ? collection.features : [];
  const drawn = [];
  for (const feature of features) {
    const geometry = feature?.geometry;
    if (!geometry || (geometry.type !== "Polygon" && geometry.type !== "MultiPolygon")) continue;
    const props = feature.properties || {};
    const out = { id: String(props.id || feature.id || "").slice(0, 200) };
    for (const key of ALERT_KEYS) if (typeof props[key] === "string") out[key] = props[key].slice(0, 300);
    if (typeof props.areaDesc === "string") out.areaDesc = props.areaDesc.slice(0, 240);
    const link = safeHttpsUrl(feature.id) || safeHttpsUrl(props["@id"]);
    if (link) out.url = link;
    drawn.push({ type: "Feature", geometry: { type: geometry.type, coordinates: geometry.coordinates }, properties: out });
  }
  return { drawn, total: features.length };
}

async function fetchAlerts({ fetchImpl }) {
  const url = "https://api.weather.gov/alerts/active?status=actual";
  const options = { fetchImpl, maxBytes: LIMITS.alerts.bytes, headers: { accept: "application/geo+json", "accept-encoding": "gzip" } };
  try {
    return await boundedFetch(url, { ...options, timeoutMs: ALERTS_TIMEOUTS_MS[0] });
  } catch (error) {
    if (error.status !== 504) throw error;
    return boundedFetch(url, { ...options, timeoutMs: ALERTS_TIMEOUTS_MS[1] });
  }
}

async function alerts({ fetchImpl }) {
  const response = await fetchAlerts({ fetchImpl });
  if (response.status !== 200) throw new UpstreamError(`NWS alerts returned HTTP ${response.status}`);
  const { drawn, total } = alertPolygons(parseJsonBytes(response.bytes, "NWS"));
  return {
    product: "alerts",
    total,
    withoutPolygon: total - drawn.length,
    collection: { type: "FeatureCollection", features: drawn },
    source: { name: "NOAA National Weather Service", url: "https://api.weather.gov/alerts/active", license: "US Government public domain", licenseUrl: "https://www.weather.gov/disclaimer" },
  };
}

function json(body, status, maxAge) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": status === 200 ? `public, max-age=${Math.min(maxAge, 300)}, s-maxage=${maxAge}` : "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

export async function createWeatherResponse(request, { fetchImpl = globalThis.fetch, now = Date.now() } = {}) {
  if (request.method !== "GET") return json({ ok: false, error: "Method not allowed" }, 405, 0);
  const params = new URL(request.url).searchParams;
  const product = params.get("product") || "";
  if (!PRODUCTS.has(product)) return json({ ok: false, error: `product must be one of ${[...PRODUCTS].join(", ")}` }, 400, 0);
  try {
    let body;
    if (product === "radar") {
      body = await cached("radar", LIMITS.radar.ttlMs, now, () => radarFrames({ fetchImpl, now }));
    } else if (product === "radar-region") {
      const region = radarRegion(params.get("region") || "");
      if (!region) return json({ ok: false, error: `region must be one of ${RADAR_REGIONS.map((r) => r.id).join(", ")}` }, 400, 0);
      body = await cached(`radar-region:${region.id}`, LIMITS["radar-region"].ttlMs, now, () => regionFrames(region, { fetchImpl, now }));
    } else if (product === "satellite") {
      const layer = satelliteProduct(params.get("layer") || "");
      if (!layer) return json({ ok: false, error: `layer must be one of ${SATELLITE_PRODUCTS.map((p) => p.id).join(", ")}` }, 400, 0);
      body = await cached(`satellite:${layer.id}`, LIMITS.satellite.ttlMs, now, () => satelliteFrames(layer, { fetchImpl, now }));
    } else if (product === "wind") {
      const res = params.get("res") === "1" ? 1 : 2;
      body = await cached(`wind:${res}`, LIMITS.wind.ttlMs, now, () => windField({ fetchImpl, now, res }));
    } else {
      try {
        body = await cached("alerts", LIMITS.alerts.ttlMs, now, () => alerts({ fetchImpl }));
        if (body.cache === "miss" || !lastAlerts) lastAlerts = { value: body, at: now }; // a cache hit keeps the time of the real fetch
      } catch (error) {
        // A failed refresh keeps a recent good copy on screen, marked stale with its age, rather than a blank map.
        if (!lastAlerts || now - lastAlerts.at > ALERTS_STALE_LIMIT_MS) throw error;
        const message = error instanceof UpstreamError ? error.message : "refresh failed";
        return json({ ok: true, generatedAt: isoUtc(lastAlerts.at), ...lastAlerts.value, cache: "stale", stale: true, staleSince: isoUtc(lastAlerts.at), refreshError: message }, 200, 30);
      }
    }
    return json({ ok: true, generatedAt: isoUtc(now), ...body }, 200, LIMITS[product].maxAge);
  } catch (error) {
    const message = error instanceof UpstreamError ? error.message : "Weather request failed";
    return json({ ok: false, product, error: message, generatedAt: isoUtc(now) }, error instanceof UpstreamError ? error.status : 500, 0);
  }
}
