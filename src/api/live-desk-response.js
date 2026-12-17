// /api/live-desk: the one server hop for the live desk.
//   ?kind=incidents&feed=<id>            normalised incident rows for one city feed
//   ?kind=cameras&source=<id>            normalised camera list for one operator (JSON or XML, read as text)
//   ?kind=environment&source=tsunami|buoys  NWS tsunami messages or NDBC buoy observations (no CORS at the publisher)
//   ?kind=cameratimes&source=<id>&ids=a,b  Last-Modified of up to 12 camera images (HEAD requests)
// The browser never talks to the city portals, so the page CSP needs no new connect-src host. The proxy calls
// fixed https hosts only, refuses redirects, times out, caps bytes and caches, so one visitor cannot make the
// server a general fetcher and a slow city cannot stall the page.
import { allowedValue, sanitizeText } from './request-validation.js';
import { ALLOWED_PROXY_HOSTS, INCIDENT_FEEDS, CAMERA_SOURCES, cameraSourceById, feedById, usesXml } from '../live/feeds.js';
import { normaliseIncidents } from '../live/incident-adapters.js';
import { normaliseCameras } from '../live/camera-adapters.js';
import { ENVIRONMENT_SOURCES, environmentSourceById, normaliseBuoys, normaliseTsunami } from '../live/environment-adapters.js';

export const LIVE_DESK_LIMITS = Object.freeze({ timeoutMs: 8000, maxBytes: 1_500_000, cacheEntries: 64, staleIfErrorMs: 30 * 60 * 1000, headTimeoutMs: 4000, maxTimeIds: 12 });
const TTL_MS = { environment: 5 * 60_000, incidents: 60_000, cameras: 10 * 60_000, cameratimes: 60_000 };
const cache = new Map();
// One entry per camera, so asking for the same cameras in another order or mix reads nothing new.
const cameraTimes = new Map();
const CAMERA_TIME_ENTRIES = 2000;

export function clearLiveDeskCache() { cache.clear(); cameraTimes.clear(); }

function json(body, { status = 200, maxAge = 60 } = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': status === 200 ? `public, max-age=${maxAge}, s-maxage=${maxAge}, stale-while-revalidate=120` : 'no-store',
      'access-control-allow-origin': '*',
    },
  });
}

function failure(status, code, message) { return json({ ok: false, error: code, message }, { status }); }

function checkedUrl(raw) {
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.username || url.password || !ALLOWED_PROXY_HOSTS.has(url.hostname)) throw new Error('host-not-allowed');
  return url;
}

// Streams the body and stops at the cap, so a hostile or broken upstream cannot fill memory.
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
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) { await reader.cancel().catch(() => {}); throw new Error('too-large'); }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

async function fetchText(rawUrl, fetchFn, limits, extraHeaders = {}) {
  const url = checkedUrl(rawUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), limits.timeoutMs);
  try {
    const response = await fetchFn(url.href, { redirect: 'manual', signal: controller.signal, headers: { accept: 'application/json, application/xml;q=0.9, text/xml;q=0.9', 'user-agent': 'LiveMapLiveDesk/1.0 (public data reader)', ...extraHeaders } });
    if (response.status >= 300 && response.status < 400) throw new Error('redirect-refused');
    if (!response.ok) throw new Error(`upstream-${response.status}`);
    return await readCapped(response, limits.maxBytes);
  } finally { clearTimeout(timer); }
}

async function headLastModified(rawUrl, fetchFn, limits) {
  const url = new URL(rawUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), limits.headTimeoutMs);
  try {
    const response = await fetchFn(url.href, { method: 'HEAD', redirect: 'manual', signal: controller.signal });
    if (!response.ok) return null;
    const stamp = Date.parse(response.headers.get('last-modified') || '');
    return Number.isFinite(stamp) ? new Date(stamp).toISOString() : null;
  } catch { return null; } finally { clearTimeout(timer); }
}

// A source with a large list may name a higher byte cap, never lower than the default and never above 4 MB.
function sourceLimits(limits, source) {
  return source.maxBytes ? { ...limits, maxBytes: Math.min(4_000_000, Math.max(limits.maxBytes, source.maxBytes)) } : limits;
}

function remember(key, value) {
  cache.set(key, value);
  while (cache.size > LIVE_DESK_LIMITS.cacheEntries) cache.delete(cache.keys().next().value);
}

async function cached(key, ttl, now, produce) {
  const hit = cache.get(key);
  if (hit && now - hit.at < ttl) return { ...hit.value, cached: true };
  try {
    const value = await produce();
    remember(key, { at: now, value });
    return { ...value, cached: false };
  } catch (error) {
    // The last good copy is served, marked stale, so a short upstream failure does not blank the desk.
    if (hit && now - hit.at < LIVE_DESK_LIMITS.staleIfErrorMs) return { ...hit.value, cached: true, stale: true, staleReason: error.message };
    throw error;
  }
}

function describeFailure(error) {
  const message = String(error?.message || '');
  if (error?.name === 'AbortError') return failure(504, 'upstream-timeout', 'The source did not answer in time.');
  if (message === 'too-large') return failure(502, 'upstream-too-large', 'The source answer was larger than the allowed size.');
  if (message === 'redirect-refused') return failure(502, 'upstream-redirect', 'The source redirected, which is not followed.');
  if (message.startsWith('upstream-')) return failure(502, message, 'The source answered with an error.');
  return failure(502, 'upstream-failed', 'The source could not be read.');
}

export async function createLiveDeskResponse(request, { fetchFn = globalThis.fetch, now = Date.now(), limits = LIVE_DESK_LIMITS } = {}) {
  if (request.method !== 'GET') return failure(405, 'method-not-allowed', 'Use GET.');
  const params = new URL(request.url).searchParams;
  const kind = allowedValue(params.get('kind'), ['incidents', 'cameras', 'cameratimes', 'environment'], '');
  if (!kind) return failure(400, 'bad-kind', 'kind must be incidents, cameras, cameratimes or environment.');
  const lim = { ...LIVE_DESK_LIMITS, ...limits };

  try {
    if (kind === 'incidents') {
      const feedId = allowedValue(params.get('feed'), INCIDENT_FEEDS.map((feed) => feed.id), '');
      const feed = feedById(feedId);
      if (!feed) return failure(400, 'bad-feed', 'Unknown incident feed.');
      const body = await cached(`i:${feedId}`, TTL_MS.incidents, now, async () => {
        const text = await fetchText(feed.url(now), fetchFn, lim);
        const raw = usesXml(feed) ? text : JSON.parse(text);
        const result = normaliseIncidents(feedId, raw, { now });
        return { ok: true, kind, feedId, fetchedAt: new Date(now).toISOString(), ...result };
      });
      return json(body, { maxAge: 60 });
    }

    if (kind === 'environment') {
      const envId = allowedValue(params.get('source'), ENVIRONMENT_SOURCES.map((entry) => entry.id), '');
      const env = environmentSourceById(envId);
      if (!env) return failure(400, 'bad-source', 'Unknown environment source.');
      const body = await cached(`e:${envId}`, TTL_MS.environment, now, async () => {
        const texts = await Promise.all(env.urls.map((url) => fetchText(url, fetchFn, lim)));
        const result = envId === 'tsunami' ? normaliseTsunami(texts) : normaliseBuoys(texts[0], texts[1]);
        return { ok: true, kind, sourceId: envId, fetchedAt: new Date(now).toISOString(), ...result };
      });
      return json(body, { maxAge: 300 });
    }

    const sourceId = allowedValue(params.get('source'), CAMERA_SOURCES.map((source) => source.id), '');
    const source = cameraSourceById(sourceId);
    if (!source) return failure(400, 'bad-source', 'Unknown camera source.');

    const listCameras = () => cached(`c:${sourceId}`, TTL_MS.cameras, now, async () => {
      let raw = null;
      if (source.url) {
        const text = await fetchText(source.url(), fetchFn, sourceLimits(lim, source), source.headers);
        raw = usesXml(source) ? text : JSON.parse(text);
      }
      return { ok: true, kind: 'cameras', sourceId, fetchedAt: new Date(now).toISOString(), ...normaliseCameras(sourceId, raw) };
    });

    if (kind === 'cameras') return json(await listCameras(), { maxAge: 300 });

    // cameratimes: only for ids that are on the source's own list and whose image host is on its allowlist.
    const wanted = sanitizeText(params.get('ids'), { maxLength: 600 }).split(',').map((id) => id.trim()).filter(Boolean).slice(0, lim.maxTimeIds);
    if (!wanted.length) return failure(400, 'bad-ids', 'ids is required.');
    const listing = await listCameras();
    const known = new Map(listing.items.map((item) => [item.id, item]));
    const times = {};
    await Promise.all([...new Set(wanted)].map(async (id) => {
      const camera = known.get(id);
      if (!camera) return;
      const key = `${sourceId}:${id}`;
      let hit = cameraTimes.get(key);
      if (!hit || now - hit.at >= TTL_MS.cameratimes) {
        // The pending read is stored, so requests that arrive together share it.
        hit = { at: now, time: headLastModified(camera.imageUrl, fetchFn, lim) };
        cameraTimes.delete(key);
        cameraTimes.set(key, hit);
        while (cameraTimes.size > CAMERA_TIME_ENTRIES) cameraTimes.delete(cameraTimes.keys().next().value);
      }
      times[id] = await hit.time;
    }));
    return json({ ok: true, kind, sourceId, fetchedAt: new Date(now).toISOString(), times }, { maxAge: 60 });
  } catch (error) {
    return describeFailure(error);
  }
}
