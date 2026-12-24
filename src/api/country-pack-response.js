// /api/country-pack: the newest country pack, for the profile pages.
//
// CAIRN replaces one file on a GitHub release every week. This route reads it, keeps the known fields and
// caches the answer, so new facts reach the site with no deploy. Without a published pack, or when GitHub
// does not answer, it says so and the page uses the copy that ships with the site.
import { PACK_MAX_BYTES, readPack } from '../profiles/pack.js';

export const PACK_URL = 'https://github.com/Zacharon/live-map/releases/download/country-pack/country-pack.json';
// GitHub sends a release file from another host.
const HOSTS = new Set(['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']);
const FRESH_MS = 6 * 3600000;
const RETRY_MS = 15 * 60000;
const TIMEOUT_MS = 6000;

let kept = null;
let nextTry = 0;
let reading = null;
export function clearCountryPackCache() { kept = null; nextTry = 0; reading = null; }

function json(body, seconds) {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': `public, max-age=${Math.min(seconds, 3600)}, s-maxage=${seconds}`, 'access-control-allow-origin': '*' } });
}

async function readCapped(response) {
  if (Number(response.headers.get('content-length')) > PACK_MAX_BYTES) throw new Error('too large');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0, text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    total += value.byteLength;
    if (total > PACK_MAX_BYTES) { await reader.cancel().catch(() => {}); throw new Error('too large'); }
    text += decoder.decode(value, { stream: true });
  }
}

async function readPublished(fetchImpl) {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let url = new URL(PACK_URL);
  for (let hop = 0; hop < 4; hop += 1) {
    const response = await fetchImpl(url.href, { headers: { accept: 'application/json' }, redirect: 'manual', signal });
    if (response.status >= 300 && response.status < 400) {
      url = new URL(response.headers.get('location') || '', url);
      if (url.protocol !== 'https:' || !HOSTS.has(url.hostname)) throw new Error('redirected to an unknown host');
      continue;
    }
    return response.ok ? readPack(JSON.parse(await readCapped(response))) : null;
  }
  throw new Error('too many redirects');
}

export async function createCountryPackResponse(request, { fetchImpl = fetch, now = Date.now() } = {}) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } });
  if (now >= nextTry) {
    // Visitors who arrive together share one read.
    reading ||= readPublished(fetchImpl).catch(() => null).then((pack) => {
      kept = pack || kept;
      nextTry = now + (pack ? FRESH_MS : RETRY_MS);
      reading = null;
    });
    await reading;
  }
  return kept ? json({ available: true, pack: kept }, 6 * 3600) : json({ available: false }, 900);
}
