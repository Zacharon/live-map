// GET /api/orbit-catalog?group=<name>: CelesTrak GP mean elements for one fixed
// group, fetched server-side and cached. Positions computed from these
// elements are SGP4 estimates, never observations.
//
// CelesTrak usage policy (checked 2026-12-16, https://celestrak.org/usage-policy.php):
// data changes at most every 2 hours; a second download of an unchanged set
// gets HTTP 403; at most 50 HTTP errors per 2 hours; after 500/503 wait at
// least 15 minutes. So: one upstream request per group per 2 hours per
// instance, a CDN s-maxage covering the same window, no retry on 403/404, and
// a 15-minute back-off after any other failure.

import {parseOmmCsv, validateOmm, militaryReason, SOURCE as CELESTRAK_SOURCE} from '../map/orbit-catalog.js';

export const ORBIT_CATALOG_GROUPS = Object.freeze({
  stations: 'Space stations',
  visual: 'Brightest',
  active: 'Active satellites (civil filter applied)',
  'last-30-days': 'Launched in the last 30 days',
  weather: 'Weather',
  resource: 'Earth resources',
  sarsat: 'Search and rescue',
  science: 'Science',
  geodetic: 'Geodetic',
  engineering: 'Engineering',
  education: 'Education',
  cubesat: 'CubeSats',
  amateur: 'Amateur radio',
  satnogs: 'SatNOGS',
  starlink: 'Starlink',
  oneweb: 'OneWeb',
  'iridium-NEXT': 'Iridium NEXT',
  orbcomm: 'Orbcomm',
  globalstar: 'Globalstar',
  planet: 'Planet',
  spire: 'Spire',
  intelsat: 'Intelsat',
  ses: 'SES',
  geo: 'Geostationary',
  galileo: 'Galileo',
});
// Not offered: military, radar and analyst groups, and navigation groups run
// by armed services (GPS, GLONASS, BeiDou), in line with docs/SPACE_EXPLORER.md.

// Name patterns for objects widely reported as military, on top of
// militaryReason() in src/map/orbit-catalog.js. Best effort: names alone
// cannot identify every military payload.
const EXTRA_MILITARY = /\b(YAOGAN|COSMOS|KOSMOS|NAVSTAR|GPS B|GLONASS|BEIDOU|MUOS|WGS[ -]?\d|AEHF|DSCS|SKYNET|SICRAL|SYRACUSE|OFEQ|OFEK|IGS[ -]|SAR-LUPE|SARAH|HELIOS|CSO-\d|TJS|SHIYAN|LUCH|OLYMP|GSSAP|NOSS|LACROSSE|TOPAZ|PERSONA|BARS-M|LOTOS|PION|TUNDRA|MERIDIAN|RODNIK|STRELA|GONETS-M|BLAGOVEST)\b/i;

export const ORBIT_CATALOG_LIMITS = Object.freeze({
  minIntervalMs: 2 * 3600000,
  failureBackoffMs: 15 * 60000,
  timeoutMs: 20000,
  maxBytes: 8 * 1024 * 1024,
  maxObjects: 20000,
});

export const ORBIT_FIELDS = Object.freeze(['NORAD_CAT_ID', 'OBJECT_NAME', 'OBJECT_ID', 'EPOCH', 'MEAN_MOTION', 'ECCENTRICITY', 'INCLINATION',
  'RA_OF_ASC_NODE', 'ARG_OF_PERICENTER', 'MEAN_ANOMALY', 'BSTAR', 'MEAN_MOTION_DOT', 'MEAN_MOTION_DDOT']);

export function orbitCatalogUpstreamUrl(group) {
  if (!Object.hasOwn(ORBIT_CATALOG_GROUPS, group)) throw new Error('Unknown group');
  return `https://celestrak.org/NORAD/elements/gp.php?GROUP=${encodeURIComponent(group)}&FORMAT=CSV`;
}

const sharedState = {cache: new Map(), failures: new Map()};

export function resetOrbitCatalogCache() {
  sharedState.cache.clear();
  sharedState.failures.clear();
}

class UpstreamError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

async function readCapped(response, maxBytes) {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) throw new UpstreamError('Upstream response too large', 'too-large');
  if (!response.body?.getReader) {
    const text = await response.text();
    if (new TextEncoder().encode(text).length > maxBytes) throw new UpstreamError('Upstream response too large', 'too-large');
    return text;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = '';
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new UpstreamError('Upstream response too large', 'too-large');
      }
      text += decoder.decode(value, {stream: true});
    }
  } finally {
    reader.releaseLock?.();
  }
  return text + decoder.decode();
}

export function buildGroupPayload(group, csv, {retrievedAt, fetchedAt}) {
  const rows = [];
  let excludedMilitary = 0, rejected = 0, truncated = false;
  for (const raw of parseOmmCsv(csv)) {
    let row;
    try { row = validateOmm(raw); } catch { rejected++; continue; }
    if (militaryReason(row) || EXTRA_MILITARY.test(row.OBJECT_NAME)) { excludedMilitary++; continue; }
    if (rows.length >= ORBIT_CATALOG_LIMITS.maxObjects) { truncated = true; continue; }
    rows.push(ORBIT_FIELDS.map((key) => row[key] ?? null));
  }
  return {
    group,
    label: ORBIT_CATALOG_GROUPS[group],
    source: {...CELESTRAK_SOURCE, query: orbitCatalogUpstreamUrl(group)},
    retrievedAt,
    fetchedAt,
    count: rows.length,
    excludedMilitary,
    rejected,
    truncated,
    note: 'Mean orbital elements. Positions are SGP4 estimates, not observations. Military and armed-service navigation objects are left out by name; the filter is best effort.',
    fields: ORBIT_FIELDS,
    rows,
  };
}

function respond(body, status, {maxAge = 0, sMaxAge = 0} = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': status === 200 ? `public, max-age=${maxAge}, s-maxage=${sMaxAge}` : 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

function fresh(entry, now) {
  return entry && now - entry.fetchedAt < ORBIT_CATALOG_LIMITS.minIntervalMs;
}

function cachedResponse(entry, now, warning) {
  const remaining = Math.max(60, Math.floor((entry.fetchedAt + ORBIT_CATALOG_LIMITS.minIntervalMs - now) / 1000));
  const body = {...entry.payload, cached: true, ageSeconds: Math.round((now - entry.fetchedAt) / 1000), warnings: warning ? [warning] : []};
  return respond(body, 200, {maxAge: Math.min(600, remaining), sMaxAge: remaining});
}

export async function createOrbitCatalogResponse(request, {fetchImpl = globalThis.fetch, now = Date.now(), state = sharedState, timeoutMs = ORBIT_CATALOG_LIMITS.timeoutMs} = {}) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return respond({error: 'method-not-allowed'}, 405);
  const url = new URL(request.url);
  const group = url.searchParams.get('group') || '';
  if (!Object.hasOwn(ORBIT_CATALOG_GROUPS, group)) {
    return respond({error: 'unknown-group', message: 'Choose one of the listed groups.', groups: Object.keys(ORBIT_CATALOG_GROUPS)}, 400);
  }
  const entry = state.cache.get(group);
  if (fresh(entry, now)) return cachedResponse(entry, now);
  const failure = state.failures.get(group);
  if (failure && now < failure.until) {
    if (entry) return cachedResponse(entry, now, `CelesTrak refresh is paused after an error (${failure.status}); showing elements fetched earlier.`);
    return respond({error: 'provider-unavailable', status: failure.status, retryAfterSeconds: Math.ceil((failure.until - now) / 1000), message: 'CelesTrak is not available right now. No positions shown.'}, 503);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const upstream = await fetchImpl(orbitCatalogUpstreamUrl(group), {redirect: 'manual', signal: controller.signal, headers: {accept: 'text/csv'}});
    if (upstream.status !== 200) {
      // 403/404 will not change by asking again within the update window.
      const hard = upstream.status === 403 || upstream.status === 404 || (upstream.status >= 300 && upstream.status < 400);
      throw new UpstreamError(`CelesTrak answered ${upstream.status}`, hard ? `http-${upstream.status}-wait-2h` : `http-${upstream.status}`);
    }
    const text = await readCapped(upstream, ORBIT_CATALOG_LIMITS.maxBytes);
    const dateHeader = Date.parse(upstream.headers.get('date') || '');
    const retrievedAt = new Date(Number.isFinite(dateHeader) ? dateHeader : now).toISOString();
    const payload = buildGroupPayload(group, text, {retrievedAt, fetchedAt: new Date(now).toISOString()});
    if (!payload.count) throw new UpstreamError('No usable civil objects in the response', 'empty');
    state.cache.set(group, {fetchedAt: now, payload});
    state.failures.delete(group);
    return cachedResponse(state.cache.get(group), now);
  } catch (error) {
    const status = error instanceof UpstreamError ? error.status : error?.name === 'AbortError' ? 'timeout' : 'unavailable';
    const wait = String(status).endsWith('wait-2h') ? ORBIT_CATALOG_LIMITS.minIntervalMs : ORBIT_CATALOG_LIMITS.failureBackoffMs;
    state.failures.set(group, {until: now + wait, status});
    if (entry) return cachedResponse(entry, now, `CelesTrak refresh failed (${status}); showing elements fetched earlier.`);
    return respond({error: 'provider-unavailable', status, retryAfterSeconds: Math.ceil(wait / 1000), message: 'CelesTrak is not available right now. No positions shown.'}, 503);
  } finally {
    clearTimeout(timer);
  }
}
