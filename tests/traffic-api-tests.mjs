import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {beforeEach, test} from 'node:test';
import {createTrafficResponse, clearTrafficCache, TRAFFIC_LIMITS} from '../src/api/traffic-response.js';

const fixture = (name) => readFileSync(new URL(`./fixtures/traffic/${name}`, import.meta.url), 'utf8');
const METAR = fixture('metar-sample.json');
const TAF = fixture('taf-sample.json');
const NAS = fixture('nas-status-sample.xml');
const NOW = Date.parse('2026-12-17T08:40:00Z');
const get = (query, method = 'GET') => new Request(`https://map.test/api/traffic?${query}`, {method});

// Answers like the real hosts, from the captured fixtures. Records every call.
function upstream(calls = [], overrides = {}) {
  return async (url, init = {}) => {
    calls.push({url, init});
    const {hostname, pathname} = new URL(url);
    const custom = overrides[pathname];
    if (custom) return custom(url, init);
    if (hostname === 'aviationweather.gov' && pathname === '/api/data/metar') return new Response(METAR, {status: 200, headers: {'content-type': 'application/json'}});
    if (hostname === 'aviationweather.gov' && pathname === '/api/data/taf') return new Response(TAF, {status: 200, headers: {'content-type': 'application/json'}});
    if (hostname === 'nasstatus.faa.gov') return new Response(NAS, {status: 200, headers: {'content-type': 'application/xml'}});
    return new Response('no', {status: 404});
  };
}

beforeEach(() => clearTrafficCache());

test('airport route reads METAR, TAF and FAA status from fixed hosts, without redirects, and caches', async () => {
  const calls = [];
  const response = await createTrafficResponse(get('kind=airport&icao=kjfk&faa=JFK'), {fetchFn: upstream(calls), now: NOW});
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /max-age=60/);
  const body = await response.json();
  assert.equal(body.icao, 'KJFK');
  assert.equal(body.metar.status, 'ok');
  assert.equal(body.metar.data.observedAt, '2026-12-17T07:51:00.000Z');
  assert.equal(body.metar.data.rawOb.startsWith('METAR KJFK'), true);
  assert.equal(body.taf.data.validFrom, '2026-12-17T09:00:00.000Z');
  assert.equal(body.faa.status, 'ok');
  assert.deepEqual(body.faa.data.items, [], 'no FAA items for JFK in the capture');
  assert.equal(body.faa.data.updatedAt, '2026-12-17T08:39:34.000Z');
  assert.deepEqual(body.sources.map((s) => s.name), ['NOAA Aviation Weather Center', 'FAA NAS Status']);
  assert.deepEqual(calls.map((c) => new URL(c.url).hostname).sort(), ['aviationweather.gov', 'aviationweather.gov', 'nasstatus.faa.gov']);
  for (const call of calls) {
    assert.equal(call.init.redirect, 'manual');
    assert.ok(call.init.signal);
    assert.match(call.init.headers['user-agent'], /^LiveMapTraffic\//);
  }
  assert.equal(new URL(calls.find((c) => c.url.includes('/metar')).url).search, '?ids=KJFK&format=json');
  await createTrafficResponse(get('kind=airport&icao=KJFK&faa=JFK'), {fetchFn: upstream(calls), now: NOW + 30_000});
  assert.equal(calls.length, 3, 'inside the cache windows nothing is fetched again');
});

test('FAA items are filtered to the asked airport, and the national list has a coverage note', async () => {
  const sna = await (await createTrafficResponse(get('kind=airport&icao=KSNA&faa=SNA'), {fetchFn: upstream(), now: NOW})).json();
  assert.deepEqual(sna.faa.data.items.map((i) => i.airport), ['SNA']);
  assert.equal(sna.metar.status, 'none', 'KSNA is not in the METAR capture, so nothing is shown');
  const nas = await (await createTrafficResponse(get('kind=nas'), {fetchFn: upstream(), now: NOW})).json();
  assert.equal(nas.coverage, 'US airports only');
  assert.ok(nas.data.items.length >= 5);
  const foreign = await (await createTrafficResponse(get('kind=airport&icao=EGLL'), {fetchFn: upstream(), now: NOW})).json();
  assert.equal(foreign.faa, null);
});

test('bad input is refused before any fetch', async () => {
  const calls = [];
  const fetchFn = upstream(calls);
  for (const query of ['kind=other', 'kind=airport', 'kind=airport&icao=KJFK1', 'kind=airport&icao=K%2FJ', 'kind=airport&icao=../x', 'kind=airport&icao=KJFK&faa=https://evil.example']) {
    assert.equal((await createTrafficResponse(get(query), {fetchFn, now: NOW})).status, 400, query);
  }
  assert.equal((await createTrafficResponse(get('kind=nas', 'POST'), {fetchFn, now: NOW})).status, 405);
  assert.equal(calls.length, 0);
});

test('a station with no report (204) is "none", not an error', async () => {
  const fetchFn = upstream([], {'/api/data/metar': () => new Response(null, {status: 204}), '/api/data/taf': () => new Response('[]', {status: 200})});
  const body = await (await createTrafficResponse(get('kind=airport&icao=ZZZZ'), {fetchFn, now: NOW})).json();
  assert.equal(body.metar.status, 'none');
  assert.equal(body.taf.status, 'none');
});

test('redirects, oversized answers and errors fail one part without failing the others', async () => {
  const fetchFn = upstream([], {
    '/api/data/metar': () => new Response('', {status: 302, headers: {location: 'https://evil.example/'}}),
    '/api/data/taf': () => new Response('x'.repeat(TRAFFIC_LIMITS.tafBytes + 10), {status: 200}),
    '/api/airport-status-information': () => new Response('down', {status: 503}),
  });
  const response = await createTrafficResponse(get('kind=airport&icao=KJFK&faa=JFK'), {fetchFn, now: NOW});
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual([body.metar.status, body.metar.error], ['unavailable', 'redirect-refused']);
  assert.deepEqual([body.taf.status, body.taf.error], ['unavailable', 'too-large']);
  assert.deepEqual([body.faa.status, body.faa.error], ['unavailable', 'upstream-503']);
  assert.doesNotMatch(JSON.stringify(body), /down|evil/);
  const nas = await createTrafficResponse(get('kind=nas'), {fetchFn, now: NOW + 120_000});
  assert.equal(nas.status, 502);
  assert.equal(nas.headers.get('cache-control'), 'no-store');
});

test('after a failure the last good copy is served and marked stale', async () => {
  await createTrafficResponse(get('kind=airport&icao=KJFK'), {fetchFn: upstream(), now: NOW});
  const failing = async () => { throw new Error('network down'); };
  const body = await (await createTrafficResponse(get('kind=airport&icao=KJFK'), {fetchFn: failing, now: NOW + 15 * 60_000})).json();
  assert.equal(body.metar.status, 'ok');
  assert.equal(body.metar.stale, true);
  assert.equal(body.metar.staleReason, 'upstream-failed');
  assert.equal(body.metar.fetchedAt, new Date(NOW).toISOString());
});

test('a per-instance budget keeps upstream calls under the AWC rate limit', async () => {
  const calls = [];
  const fetchFn = upstream(calls);
  const codes = Array.from({length: 30}, (_, i) => `K${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}A`);
  const bodies = [];
  for (const code of codes) bodies.push(await (await createTrafficResponse(get(`kind=airport&icao=${code}`), {fetchFn, now: NOW, limits: {upstreamPerMinute: 10}})).json());
  assert.equal(calls.length, 10);
  assert.equal(bodies.at(-1).metar.error, 'budget');
  await createTrafficResponse(get('kind=airport&icao=KJFK'), {fetchFn, now: NOW + 61_000, limits: {upstreamPerMinute: 10}});
  assert.equal(calls.length, 12, 'a new minute opens a new budget');
});

test('upstream text is trimmed and stripped of markup', async () => {
  const hostile = JSON.stringify([{icaoId: 'KJFK', obsTime: 1797493860, rawOb: 'METAR <script>alert(1)</script> KJFK', name: '<img src=x>', wdir: 'VRB', wspd: 'lots', clouds: Array.from({length: 20}, () => ({cover: 'BKN', base: 1000})), fltCat: 'EVIL', extra: 'drop me'}]);
  const fetchFn = upstream([], {'/api/data/metar': () => new Response(hostile, {status: 200})});
  const body = await (await createTrafficResponse(get('kind=airport&icao=KJFK'), {fetchFn, now: NOW})).json();
  const m = body.metar.data;
  assert.equal(m.rawOb, 'METAR scriptalert(1)/script KJFK');
  assert.equal(m.name, 'img src=x');
  assert.equal(m.wspd, null);
  assert.equal(m.wdir, 'VRB');
  assert.equal(m.clouds.length, 8);
  assert.equal(m.fltCat, null);
  assert.equal('extra' in m, false);
});
