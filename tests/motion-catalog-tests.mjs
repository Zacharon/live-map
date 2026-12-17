import test from 'node:test';
import assert from 'node:assert/strict';
import {createOrbitCatalogResponse, ORBIT_CATALOG_LIMITS, ORBIT_CATALOG_GROUPS, orbitCatalogUpstreamUrl} from '../src/api/orbit-catalog-response.js';
import {decodeGroup, filterObjects, orbitClass, buildSatrecs, propagateSlice, geodeticEstimate} from '../src/motion/catalog.js';

const NOW = Date.UTC(2026, 11, 16, 12, 0);
const HEADER = 'OBJECT_NAME,OBJECT_ID,EPOCH,MEAN_MOTION,ECCENTRICITY,INCLINATION,RA_OF_ASC_NODE,ARG_OF_PERICENTER,MEAN_ANOMALY,EPHEMERIS_TYPE,CLASSIFICATION_TYPE,NORAD_CAT_ID,ELEMENT_SET_NO,REV_AT_EPOCH,BSTAR,MEAN_MOTION_DOT,MEAN_MOTION_DDOT';
// Synthetic elements (not downloaded data): an ISS-like orbit, a GEO and a Molniya-like orbit.
const row = (name, id, epoch, n = 15.5, e = 0.0005, i = 51.6) => `${name},2000-001A,${epoch},${n},${e},${i},10,20,30,0,U,${id},999,1000,0.0001,0.00001,0`;
const EPOCH = '2026-12-15T12:00:00.000000';
const CSV = [HEADER,
  row('SYNTH STATION', 90001, EPOCH),
  row('SYNTH GEO', 90002, EPOCH, 1.0027, 0.0002, 0.05),
  row('SYNTH MOLNIYA', 90003, EPOCH, 2.006, 0.72, 63.4),
  row('USA 999', 90004, EPOCH),
  row('COSMOS 9999', 90005, EPOCH),
  row('SYNTH BAD', 90006, EPOCH, -1),
].join('\n');

function upstream(body = CSV, init = {}) {
  const calls = [];
  const impl = async (url, options) => {
    calls.push({url, options});
    if (init.hang) return new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), {name: 'AbortError'}))));
    return new Response(body, {status: init.status || 200, headers: {date: new Date(NOW).toUTCString(), ...init.headers}});
  };
  return {impl, calls};
}
const req = (group = 'stations') => new Request(`https://example.test/api/orbit-catalog?group=${group}`);
const fresh = () => ({cache: new Map(), failures: new Map()});

test('fixed groups only; military groups are not offered', async () => {
  const res = await createOrbitCatalogResponse(req('military'), {state: fresh()});
  assert.equal(res.status, 400);
  assert.ok(!Object.hasOwn(ORBIT_CATALOG_GROUPS, 'gps-ops'));
  assert.throws(() => orbitCatalogUpstreamUrl('../x'));
  assert.equal(orbitCatalogUpstreamUrl('stations'), 'https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=CSV');
});

test('one upstream request per group per two hours; cache headers cover the window', async () => {
  const state = fresh();
  const {impl, calls} = upstream();
  const first = await createOrbitCatalogResponse(req(), {fetchImpl: impl, now: NOW, state});
  assert.equal(first.status, 200);
  assert.match(first.headers.get('cache-control'), /s-maxage=7200/);
  const body = await first.json();
  assert.equal(body.count, 3);
  assert.equal(body.excludedMilitary, 2);
  assert.equal(body.rejected, 1);
  assert.match(body.source.attribution, /CelesTrak/);
  assert.equal(calls[0].options.redirect, 'manual');
  const second = await createOrbitCatalogResponse(req(), {fetchImpl: impl, now: NOW + ORBIT_CATALOG_LIMITS.minIntervalMs - 1000, state});
  assert.equal(second.status, 200);
  assert.equal(calls.length, 1, 'served from cache inside two hours');
  await createOrbitCatalogResponse(req(), {fetchImpl: impl, now: NOW + ORBIT_CATALOG_LIMITS.minIntervalMs + 1, state});
  assert.equal(calls.length, 2, 'refetched after two hours');
});

test('403 is not retried for two hours; stale cache is served with a warning', async () => {
  const state = fresh();
  const ok = upstream();
  await createOrbitCatalogResponse(req(), {fetchImpl: ok.impl, now: NOW, state});
  const denied = upstream('Forbidden', {status: 403});
  const later = NOW + ORBIT_CATALOG_LIMITS.minIntervalMs + 1;
  const res = await createOrbitCatalogResponse(req(), {fetchImpl: denied.impl, now: later, state});
  assert.equal(res.status, 200);
  assert.match((await res.json()).warnings[0], /403/);
  await createOrbitCatalogResponse(req(), {fetchImpl: denied.impl, now: later + 60 * 60000, state});
  assert.equal(denied.calls.length, 1, 'no repeat request inside the 2-hour wait');
});

test('failure without cache is a visible 503 with a back-off, no positions', async () => {
  const state = fresh();
  const broken = upstream('oops', {status: 503});
  const res = await createOrbitCatalogResponse(req(), {fetchImpl: broken.impl, now: NOW, state});
  assert.equal(res.status, 503);
  const body = await res.json();
  assert.equal(body.error, 'provider-unavailable');
  assert.equal(body.retryAfterSeconds, 15 * 60);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  await createOrbitCatalogResponse(req(), {fetchImpl: broken.impl, now: NOW + 5 * 60000, state});
  assert.equal(broken.calls.length, 1);
  await createOrbitCatalogResponse(req(), {fetchImpl: broken.impl, now: NOW + 16 * 60000, state});
  assert.equal(broken.calls.length, 2, 'retried after 15 minutes');
});

test('timeout, byte cap and redirects fail closed', async () => {
  const hang = upstream('', {hang: true});
  const timed = await createOrbitCatalogResponse(req(), {fetchImpl: hang.impl, now: NOW, state: fresh(), timeoutMs: 20});
  assert.equal(timed.status, 503);
  assert.equal((await timed.json()).status, 'timeout');
  const huge = upstream('x', {headers: {'content-length': String(ORBIT_CATALOG_LIMITS.maxBytes + 1)}});
  const big = await createOrbitCatalogResponse(req(), {fetchImpl: huge.impl, now: NOW, state: fresh()});
  assert.equal((await big.json()).status, 'too-large');
  const streamed = upstream(new ReadableStream({start(c) { c.enqueue(new Uint8Array(ORBIT_CATALOG_LIMITS.maxBytes + 10)); c.close(); }}));
  assert.equal((await (await createOrbitCatalogResponse(req(), {fetchImpl: streamed.impl, now: NOW, state: fresh()})).json()).status, 'too-large');
  const moved = upstream('', {status: 301, headers: {location: 'https://elsewhere.test/'}});
  const redirect = await createOrbitCatalogResponse(req(), {fetchImpl: moved.impl, now: NOW, state: fresh()});
  assert.equal(redirect.status, 503);
  assert.equal(moved.calls.length, 1);
});

test('client refuses old elements, classifies orbits and filters', async () => {
  const res = await createOrbitCatalogResponse(req(), {fetchImpl: upstream().impl, now: NOW, state: fresh()});
  const payload = await res.json();
  const group = decodeGroup(payload, NOW);
  assert.deepEqual(group.objects.map((o) => o.orbitClass), ['LEO', 'GEO', 'HEO']);
  assert.equal(group.objects[0].ageState, 'fresh');
  const old = decodeGroup(payload, NOW + 40 * 86400000);
  assert.equal(old.objects.length, 0);
  assert.equal(old.refused, 3);
  assert.equal(filterObjects([group, group], {classes: ['LEO', 'GEO']}).length, 2, 'duplicates across groups collapse');
  assert.equal(filterObjects([group], {query: '90003'}).length, 1);
  assert.throws(() => decodeGroup({fields: ['X'], rows: []}), /missing/);
  assert.equal(orbitClass(0, 0), null);
});

test('propagation gives Earth-fixed positions at the right radius, failures hidden', async () => {
  const payload = await (await createOrbitCatalogResponse(req(), {fetchImpl: upstream().impl, now: NOW, state: fresh()})).json();
  const objects = decodeGroup(payload, NOW).objects;
  const recs = buildSatrecs([...objects.map((o) => o.omm), {broken: true}]);
  const out = new Float64Array(recs.length * 3);
  propagateSlice(recs, NOW, 0, recs.length, out);
  const radiusKm = (i) => Math.hypot(out[i * 3], out[i * 3 + 1], out[i * 3 + 2]) / 1000;
  assert.ok(radiusKm(0) > 6600 && radiusKm(0) < 6900, `LEO radius ${radiusKm(0)}`);
  assert.ok(Math.abs(radiusKm(1) - 42164) < 200, `GEO radius ${radiusKm(1)}`);
  assert.ok(Number.isNaN(out[9]), 'a failed record is hidden, not guessed');
  const g = geodeticEstimate(recs[0], NOW);
  assert.ok(g.altitude > 200000 && g.altitude < 600000);
  assert.ok(Math.abs(g.latitude) <= 51.7);
});
