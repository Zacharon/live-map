// Reads the data files CAIRN publishes on this repository's GitHub releases, and keeps the last good copy.
// New facts, news and history reach the site this way with no deploy and no cost.
const RELEASES = 'https://github.com/Zacharon/live-map/releases/download';
// GitHub sends a release file from another host.
const HOSTS = new Set(['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']);
const TIMEOUT_MS = 6000;

export const releaseUrl = (path) => `${RELEASES}/${path}`;

/** A response as text, counted while it arrives: its length header can be missing or wrong. Stops early once `enough` says so. */
export async function readCapped(response, maxBytes, enough = () => false) {
  if (Number(response.headers.get('content-length')) > maxBytes) throw new Error('too large');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0, text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    total += value.byteLength;
    if (total > maxBytes) { await reader.cancel().catch(() => {}); throw new Error('too large'); }
    text += decoder.decode(value, { stream: true });
    if (enough(text)) { await reader.cancel().catch(() => {}); return text; }
  }
}

/** The text of one published file, or null when GitHub says there is none. */
export async function releaseText(address, maxBytes, fetchImpl, enough) {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let url = new URL(address);
  for (let hop = 0; hop < 4; hop += 1) {
    const response = await fetchImpl(url.href, { headers: { accept: 'application/json' }, redirect: 'manual', signal });
    if (response.status >= 300 && response.status < 400) {
      url = new URL(response.headers.get('location') || '', url);
      if (url.protocol !== 'https:' || !HOSTS.has(url.hostname)) throw new Error('redirected to an unknown host');
      continue;
    }
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return readCapped(response, maxBytes, enough);
  }
  throw new Error('too many redirects');
}

/**
 * One published file. `read` turns its JSON into a clean copy, or null when it is not one.
 * `get` answers { value, published }: `published` is false only when GitHub says there is no such file,
 * so a caller can tell "not there yet" from "did not answer".
 */
export function publishedFile({ path, maxBytes, read, freshMs, retryMs = 15 * 60000 }) {
  let value = null, published = true, nextTry = 0, reading = null;
  return {
    async get({ fetchImpl = fetch, now = Date.now() } = {}) {
      if (now >= nextTry) {
        // Visitors who arrive together share one read.
        reading ||= releaseText(releaseUrl(path), maxBytes, fetchImpl)
          .then((text) => ({ published: text !== null, value: text === null ? null : read(JSON.parse(text)) }))
          .catch(() => ({ published: true, value: null }))
          .then((answer) => {
            value = answer.value || value;
            published = answer.published || Boolean(value);
            nextTry = now + (answer.value ? freshMs : retryMs);
            reading = null;
          });
        await reading;
      }
      return { value, published };
    },
    clear() { value = null; published = true; nextTry = 0; reading = null; },
  };
}

export const wrongMethod = (request) => (request.method === 'GET' || request.method === 'HEAD' ? null : new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } }));

export function publicJson(body, seconds, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': `public, max-age=${Math.min(seconds, 3600)}, s-maxage=${seconds}`, 'access-control-allow-origin': '*' } });
}
