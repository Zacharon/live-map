// /api/traffic: airport weather and FAA status for the traffic panel.
//   ?kind=airport&icao=KJFK[&faa=JFK]   latest METAR and TAF for one station, plus FAA NAS items for `faa`
//   ?kind=nas                           every current FAA NAS item (US airports only)
// Upstreams are two fixed https hosts: aviationweather.gov (NOAA Aviation Weather Center Data API, which does
// not allow cross-origin browser calls) and nasstatus.faa.gov. Redirects are refused, every call times out
// and is byte-capped, answers are cached, and a per-instance budget keeps the shared AWC limit of 100
// requests a minute out of reach. On failure the last good copy is served, marked stale.
import {sanitizeText} from './request-validation.js';
import {parseNasStatus} from '../traffic/nas-status.js';

export const TRAFFIC_HOSTS = Object.freeze(new Set(['aviationweather.gov', 'nasstatus.faa.gov']));
export const TRAFFIC_LIMITS = Object.freeze({
  timeoutMs: 8000, metarBytes: 64 * 1024, tafBytes: 128 * 1024, nasBytes: 512 * 1024,
  cacheEntries: 300, staleIfErrorMs: 60 * 60 * 1000, upstreamPerMinute: 40,
});
const TTL_MS = Object.freeze({metar: 2 * 60_000, taf: 10 * 60_000, nas: 60_000, none: 10 * 60_000});
const USER_AGENT = 'LiveMapTraffic/1.0 (public airport weather reader)';
export const TRAFFIC_SOURCES = Object.freeze({
  awc: {name: 'NOAA Aviation Weather Center', url: 'https://aviationweather.gov/data/api/', terms: 'https://www.weather.gov/disclaimer', license: 'US public domain (NWS)'},
  faa: {name: 'FAA NAS Status', url: 'https://nasstatus.faa.gov/', terms: 'https://www.faa.gov/web_policies', license: 'US federal government work; no separate licence published'},
});

const cache = new Map();
let budget = {windowStart: 0, used: 0};

export function clearTrafficCache() { cache.clear(); budget = {windowStart: 0, used: 0}; }

function json(body, {status = 200, maxAge = 60} = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': status === 200 ? `public, max-age=${maxAge}, s-maxage=${maxAge * 2}, stale-while-revalidate=120` : 'no-store',
      'access-control-allow-origin': '*',
    },
  });
}

const failure = (status, code, message) => json({ok: false, error: code, message}, {status});

function takeBudget(now, limits) {
  if (now - budget.windowStart >= 60_000) budget = {windowStart: now, used: 0};
  if (budget.used >= limits.upstreamPerMinute) throw new Error('budget');
  budget.used++;
}

async function readCapped(response, maxBytes) {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) throw new Error('too-large');
  if (!response.body?.getReader) {
    const text = await response.text();
    if (text.length > maxBytes) throw new Error('too-large');
    return text;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = '';
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) { await reader.cancel().catch(() => {}); throw new Error('too-large'); }
    text += decoder.decode(value, {stream: true});
  }
  return text + decoder.decode();
}

async function fetchText(rawUrl, {fetchFn, limits, maxBytes, accept, now}) {
  const url = new URL(rawUrl);
  if (url.protocol !== 'https:' || url.username || url.password || !TRAFFIC_HOSTS.has(url.hostname)) throw new Error('host-not-allowed');
  takeBudget(now, limits);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), limits.timeoutMs);
  try {
    const response = await fetchFn(url.href, {redirect: 'manual', signal: controller.signal, headers: {accept, 'user-agent': USER_AGENT}});
    if (response.status >= 300 && response.status < 400) throw new Error('redirect-refused');
    // AWC answers 204 when a station has no report in the window.
    if (response.status === 204) return '';
    if (!response.ok) throw new Error(`upstream-${response.status}`);
    return await readCapped(response, maxBytes);
  } finally { clearTimeout(timer); }
}

function remember(key, value) {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > TRAFFIC_LIMITS.cacheEntries) cache.delete(cache.keys().next().value);
}

async function cached(key, ttl, now, produce) {
  const hit = cache.get(key);
  if (hit && now - hit.at < hit.ttl) return {value: hit.value, fetchedAt: hit.at, cached: true, stale: false};
  try {
    const value = await produce();
    // An empty answer is kept for a shorter time than a report would be, so a station that comes back shows soon.
    remember(key, {at: now, ttl: value == null ? Math.min(ttl, TTL_MS.none) : ttl, value});
    return {value, fetchedAt: now, cached: false, stale: false};
  } catch (error) {
    if (hit && now - hit.at < TRAFFIC_LIMITS.staleIfErrorMs) return {value: hit.value, fetchedAt: hit.at, cached: true, stale: true, staleReason: reason(error)};
    throw error;
  }
}

function reason(error) {
  const message = String(error?.message || '');
  if (error?.name === 'AbortError') return 'upstream-timeout';
  if (['too-large', 'redirect-refused', 'budget', 'host-not-allowed'].includes(message) || message.startsWith('upstream-') || message.startsWith('nas-')) return message;
  return 'upstream-failed';
}

const num = (value) => (value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));
const str = (value, max = 80) => {
  const text = sanitizeText(value, {maxLength: max});
  let out = '';
  for (const ch of text) if (ch !== '<' && ch !== '>') out += ch;
  return out || null;
};
const isoFromSeconds = (value) => (num(value) == null ? null : new Date(num(value) * 1000).toISOString());
const isoFromText = (value) => {
  const ms = Date.parse(String(value || ''));
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};
const clouds = (list) => (Array.isArray(list) ? list.slice(0, 8).map((c) => ({cover: str(c?.cover, 6), base: num(c?.base)})) : []);
// AWC sends "VRB" or degrees for direction and "10+" or a number for visibility.
const dirOrVrb = (value) => (String(value).toUpperCase() === 'VRB' ? 'VRB' : num(value));
const visib = (value) => (value == null ? null : str(value, 8));

/** Keeps only the METAR fields the panel shows, typed and length-capped. */
export function trimMetar(row) {
  if (!row || typeof row !== 'object') return null;
  return {
    icaoId: str(row.icaoId, 8), name: str(row.name, 120), metarType: row.metarType === 'SPECI' ? 'SPECI' : 'METAR',
    observedAt: isoFromSeconds(row.obsTime), reportTime: isoFromText(row.reportTime), receiptTime: isoFromText(row.receiptTime),
    rawOb: str(row.rawOb, 600), temp: num(row.temp), dewp: num(row.dewp), wdir: dirOrVrb(row.wdir), wspd: num(row.wspd), wgst: num(row.wgst),
    visib: visib(row.visib), altim: num(row.altim), wxString: str(row.wxString, 60), cover: str(row.cover, 6), clouds: clouds(row.clouds), vertVis: num(row.vertVis),
    fltCat: ['VFR', 'MVFR', 'IFR', 'LIFR'].includes(row.fltCat) ? row.fltCat : null, lat: num(row.lat), lon: num(row.lon), elevM: num(row.elev),
  };
}

export function trimTaf(row) {
  if (!row || typeof row !== 'object') return null;
  return {
    icaoId: str(row.icaoId, 8), name: str(row.name, 120), issueTime: isoFromText(row.issueTime), bulletinTime: isoFromText(row.bulletinTime),
    validFrom: isoFromSeconds(row.validTimeFrom), validTo: isoFromSeconds(row.validTimeTo), rawTAF: str(row.rawTAF, 2000),
    fcsts: Array.isArray(row.fcsts) ? row.fcsts.slice(0, 30).map((f) => ({
      timeFrom: isoFromSeconds(f?.timeFrom), timeTo: isoFromSeconds(f?.timeTo), timeBec: isoFromSeconds(f?.timeBec),
      fcstChange: ['FM', 'BECMG', 'TEMPO', 'PROB'].includes(f?.fcstChange) ? f.fcstChange : null, probability: num(f?.probability),
      wdir: dirOrVrb(f?.wdir), wspd: num(f?.wspd), wgst: num(f?.wgst), visib: visib(f?.visib), wxString: str(f?.wxString, 60), clouds: clouds(f?.clouds), vertVis: num(f?.vertVis),
    })) : [],
  };
}

function latestFor(text, icao, trim) {
  if (!text.trim()) return null;
  const rows = JSON.parse(text);
  if (!Array.isArray(rows)) throw new Error('upstream-unexpected');
  const mine = rows.filter((row) => String(row?.icaoId || '').toUpperCase() === icao);
  return trim(mine[0] || null);
}

async function station(kind, icao, ctx) {
  const path = kind === 'metar' ? 'metar' : 'taf';
  const maxBytes = kind === 'metar' ? ctx.limits.metarBytes : ctx.limits.tafBytes;
  return cached(`${kind}:${icao}`, TTL_MS[kind], ctx.now, async () => {
    const text = await fetchText(`https://aviationweather.gov/api/data/${path}?ids=${icao}&format=json`, {...ctx, maxBytes, accept: 'application/json'});
    return latestFor(text, icao, kind === 'metar' ? trimMetar : trimTaf);
  });
}

async function nas(ctx) {
  return cached('nas', TTL_MS.nas, ctx.now, async () => parseNasStatus(await fetchText('https://nasstatus.faa.gov/api/airport-status-information', {...ctx, maxBytes: ctx.limits.nasBytes, accept: 'application/xml, text/xml'})));
}

// One part of the answer. A failed part does not fail the others.
async function part(work) {
  try {
    const result = await work();
    return {status: result.value == null ? 'none' : 'ok', data: result.value, fetchedAt: new Date(result.fetchedAt).toISOString(), cached: result.cached, stale: result.stale, ...(result.staleReason ? {staleReason: result.staleReason} : {})};
  } catch (error) {
    return {status: 'unavailable', data: null, error: reason(error)};
  }
}

const CODE = /^[A-Z0-9]{3,4}$/;

export async function createTrafficResponse(request, {fetchFn = globalThis.fetch, now = Date.now(), limits = TRAFFIC_LIMITS} = {}) {
  if (request.method !== 'GET') return failure(405, 'method-not-allowed', 'Use GET.');
  const params = new URL(request.url).searchParams;
  const kind = params.get('kind');
  const ctx = {fetchFn, now, limits: {...TRAFFIC_LIMITS, ...limits}};

  if (kind === 'nas') {
    const result = await part(() => nas(ctx));
    if (result.status === 'unavailable') return failure(502, result.error, 'The FAA status could not be read.');
    return json({ok: true, kind, source: TRAFFIC_SOURCES.faa, coverage: 'US airports only', ...result}, {maxAge: 60});
  }
  if (kind !== 'airport') return failure(400, 'bad-kind', 'kind must be airport or nas.');

  const icao = String(params.get('icao') || '').trim().toUpperCase();
  if (!CODE.test(icao)) return failure(400, 'bad-icao', 'icao must be 3 or 4 letters or digits.');
  const faaRaw = params.get('faa');
  const faa = faaRaw == null || faaRaw === '' ? null : String(faaRaw).trim().toUpperCase();
  if (faa != null && !CODE.test(faa)) return failure(400, 'bad-faa', 'faa must be 3 or 4 letters or digits.');

  const [metar, taf, status] = await Promise.all([
    part(() => station('metar', icao, ctx)),
    part(() => station('taf', icao, ctx)),
    faa ? part(() => nas(ctx)) : Promise.resolve(null),
  ]);
  const body = {
    ok: true, kind, icao, fetchedAt: new Date(now).toISOString(),
    metar, taf,
    faa: status ? {...status, airport: faa, data: status.data ? {updatedAt: status.data.updatedAt, updatedText: status.data.updatedText, items: status.data.items.filter((item) => item.airport === faa)} : null} : null,
    sources: faa ? [TRAFFIC_SOURCES.awc, TRAFFIC_SOURCES.faa] : [TRAFFIC_SOURCES.awc],
    note: 'Not for flight planning. Check official sources.',
  };
  return json(body, {maxAge: 60});
}
