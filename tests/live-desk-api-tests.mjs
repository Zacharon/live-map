import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beforeEach, test } from 'node:test';
import { clearLiveDeskCache, createLiveDeskResponse, LIVE_DESK_LIMITS } from '../src/api/live-desk-response.js';

const sample = (name) => readFileSync(new URL(`./fixtures/live-desk/${name}`, import.meta.url), 'utf8');
const NOW = Date.parse('2026-12-16T20:05:00Z');
const get = (query) => new Request(`https://map.test/api/live-desk?${query}`);
const okFetch = (body, calls = []) => async (url, init = {}) => {
  calls.push({ url, init });
  return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
};

beforeEach(() => clearLiveDeskCache());

test('incident route fetches a fixed host once, normalises and caches', async () => {
  const calls = [];
  const response = await createLiveDeskResponse(get('kind=incidents&feed=austin-traffic'), { fetchFn: okFetch(sample('austin-traffic.json'), calls), now: NOW });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.ok(body.count > 0);
  assert.equal(new URL(calls[0].url).hostname, 'data.austintexas.gov');
  assert.equal(calls[0].init.redirect, 'manual');
  assert.ok(calls[0].init.signal);
  assert.match(response.headers.get('cache-control'), /max-age=60/);
  await createLiveDeskResponse(get('kind=incidents&feed=austin-traffic'), { fetchFn: okFetch('[]', calls), now: NOW + 10_000 });
  assert.equal(calls.length, 1, 'second request inside the cache window does not hit the source');
});

test('unknown kind, feed, source and method are refused before any fetch', async () => {
  const calls = [];
  const fetchFn = okFetch('[]', calls);
  for (const query of ['kind=other', 'kind=incidents&feed=../../etc', 'kind=incidents&feed=http://evil.example', 'kind=cameras&source=nope', 'kind=incidents']) {
    const response = await createLiveDeskResponse(get(query), { fetchFn, now: NOW });
    assert.equal(response.status, 400, query);
  }
  const post = await createLiveDeskResponse(new Request('https://map.test/api/live-desk?kind=incidents&feed=austin-traffic', { method: 'POST' }), { fetchFn, now: NOW });
  assert.equal(post.status, 405);
  assert.equal(calls.length, 0);
});

test('redirects, errors and oversized bodies fail visibly and are not cached as good', async () => {
  const redirect = await createLiveDeskResponse(get('kind=incidents&feed=seattle-fire'), { fetchFn: async () => new Response('', { status: 302, headers: { location: 'https://evil.example/' } }), now: NOW });
  assert.equal(redirect.status, 502);
  assert.equal((await redirect.json()).error, 'upstream-redirect');
  const down = await createLiveDeskResponse(get('kind=incidents&feed=seattle-fire'), { fetchFn: async () => new Response('x', { status: 503 }), now: NOW });
  assert.equal((await down.json()).error, 'upstream-503');
  const big = await createLiveDeskResponse(get('kind=incidents&feed=seattle-fire'), { fetchFn: okFetch('x'.repeat(2000)), now: NOW, limits: { maxBytes: 1000 } });
  assert.equal(big.status, 502);
  assert.equal((await big.json()).error, 'upstream-too-large');
  const streamed = new Response(new ReadableStream({ start(controller) { for (let i = 0; i < 5; i += 1) controller.enqueue(new TextEncoder().encode('y'.repeat(400))); controller.close(); } }));
  const capped = await createLiveDeskResponse(get('kind=incidents&feed=seattle-fire'), { fetchFn: async () => streamed, now: NOW, limits: { maxBytes: 1000 } });
  assert.equal((await capped.json()).error, 'upstream-too-large', 'the cap applies while streaming, with no content-length');
  const junk = await createLiveDeskResponse(get('kind=incidents&feed=seattle-fire'), { fetchFn: okFetch('<html>not json</html>'), now: NOW });
  assert.equal(junk.status, 502);
  assert.ok(!JSON.stringify(await junk.json()).includes('Unexpected'), 'no parser internals in the answer');
});

test('a slow source is timed out', async () => {
  const slow = (url, { signal }) => new Promise((resolve, reject) => { signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))); });
  const response = await createLiveDeskResponse(get('kind=incidents&feed=seattle-fire'), { fetchFn: slow, now: NOW, limits: { timeoutMs: 20 } });
  assert.equal(response.status, 504);
});

test('a failing source falls back to the last good copy, marked stale, for a bounded time', async () => {
  await createLiveDeskResponse(get('kind=incidents&feed=austin-traffic'), { fetchFn: okFetch(sample('austin-traffic.json')), now: NOW });
  const down = async () => new Response('', { status: 500 });
  const later = await createLiveDeskResponse(get('kind=incidents&feed=austin-traffic'), { fetchFn: down, now: NOW + 5 * 60_000 });
  const body = await later.json();
  assert.equal(later.status, 200);
  assert.equal(body.stale, true);
  assert.match(body.staleReason, /upstream-500/);
  assert.ok(body.count > 0);
  const tooOld = await createLiveDeskResponse(get('kind=incidents&feed=austin-traffic'), { fetchFn: down, now: NOW + LIVE_DESK_LIMITS.staleIfErrorMs + 60_000 });
  assert.equal(tooOld.status, 502);
});

test('camera list and image times use only the operator\u2019s own hosts', async () => {
  const calls = [];
  const fetchFn = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET' });
    if (init.method === 'HEAD') return new Response(null, { status: 200, headers: { 'last-modified': 'Wed, 16 Dec 2026 19:40:27 GMT' } });
    return new Response(null, { status: 404 });
  };
  const listed = await createLiveDeskResponse(get('kind=cameras&source=usgs-hvo'), { fetchFn, now: NOW });
  const list = await listed.json();
  assert.equal(list.count, 10);
  const id = list.items[0].id;
  const times = await createLiveDeskResponse(get(`kind=cameratimes&source=usgs-hvo&ids=${encodeURIComponent(id)},not-a-camera`), { fetchFn, now: NOW });
  const body = await times.json();
  assert.equal(body.times[id], '2026-12-16T19:40:27.000Z');
  assert.ok(!('not-a-camera' in body.times), 'ids not on the operator list are never requested');
  assert.deepEqual(calls.map((call) => new URL(call.url).hostname), ['volcanoes.usgs.gov']);
  assert.equal((await createLiveDeskResponse(get('kind=cameratimes&source=usgs-hvo'), { fetchFn, now: NOW })).status, 400);
});

test('asking for the same cameras in another order reads nothing new', async () => {
  clearLiveDeskCache();
  let heads = 0;
  const fetchFn = async () => { heads += 1; return new Response(null, { status: 200, headers: { 'last-modified': 'Wed, 16 Dec 2026 19:40:27 GMT' } }); };
  const listing = await (await createLiveDeskResponse(get('kind=cameras&source=usgs-hvo'), { fetchFn, now: NOW })).json();
  const [a, b] = listing.items.map((item) => encodeURIComponent(item.id));
  heads = 0;
  for (const ids of [`${a},${b}`, `${b},${a}`, `${a},${a}`]) await createLiveDeskResponse(get(`kind=cameratimes&source=usgs-hvo&ids=${ids}`), { fetchFn, now: NOW });
  assert.equal(heads, 2);
});

const CAPTURED = JSON.parse(sample('captured.json'));

test('XML feeds and XML camera lists are read as text from their fixed hosts', async () => {
  const calls = [];
  const fire = await createLiveDeskResponse(get('kind=incidents&feed=toronto-fire'), { fetchFn: okFetch(sample('toronto-fire.xml'), calls), now: Date.parse(CAPTURED['toronto-fire']) });
  const body = await fire.json();
  assert.equal(body.ok, true);
  assert.equal(body.count, 1);
  assert.deepEqual(calls.map((call) => new URL(call.url).hostname), ['www.toronto.ca']);
  const cameras = await createLiveDeskResponse(get('kind=cameras&source=hk-td'), { fetchFn: okFetch(sample('hk-td-cameras.xml'), calls), now: NOW });
  assert.equal((await cameras.json()).count, 16);
  assert.equal(new URL(calls.at(-1).url).hostname, 'static.data.gov.hk');
});

test('every new feed and camera host is on the proxy list and nothing else is added', async () => {
  const { ALLOWED_PROXY_HOSTS } = await import('../src/live/feeds.js');
  assert.deepEqual([...ALLOWED_PROXY_HOSTS].sort(), [
    'api.tfl.gov.uk', 'data.austintexas.gov', 'data.calgary.ca', 'data.montgomerycountymd.gov',
    'data.nola.gov', 'data.seattle.gov', 'data.sfgov.org', 'emergency.vic.gov.au',
    'media.chp.ca.gov', 'static.data.gov.hk', 'tie.digitraffic.fi', 'web.seattle.gov',
    'webcams.nyctmc.org', 'www.dallasopendata.com', 'www.livetraffic.com', 'www.ndbc.noaa.gov',
    'www.toronto.ca', 'www.tsunami.gov', 'www1.cityoforlando.net',
  ]);
});

test('Digitraffic gets its client header, and a source with a large list may raise the byte cap but never past 4 MB', async () => {
  const calls = [];
  const fetchFn = async (url, init = {}) => { calls.push({ url, init }); return new Response(sample('digitraffic-weathercams-cameras.json'), { status: 200 }); };
  await createLiveDeskResponse(get('kind=cameras&source=digitraffic-weathercams'), { fetchFn, now: NOW });
  assert.equal(calls[0].init.headers['digitraffic-user'], 'LiveMap/live-desk');
  // 1.6 MB is over the default cap and under the TfL cap.
  const big = JSON.stringify(Array.from({ length: 1 }, () => ({ id: 'JamCams_00001.00001', commonName: 'x'.repeat(1_600_000), additionalProperties: [] })));
  const tfl = await createLiveDeskResponse(get('kind=cameras&source=tfl-jamcams'), { fetchFn: okFetch(big), now: NOW });
  assert.equal(tfl.status, 200, 'the TfL list is allowed more than 1.5 MB');
  clearLiveDeskCache();
  const tooBig = await createLiveDeskResponse(get('kind=cameras&source=tfl-jamcams'), { fetchFn: okFetch('x'.repeat(4_100_000)), now: NOW });
  assert.equal(tooBig.status, 502);
});
