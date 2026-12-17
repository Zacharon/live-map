import test from 'node:test';
import assert from 'node:assert/strict';
import {createTrackStore, memoryBackend, readSettings, writeSettings, enforceLimits, samplesOf, HISTORY_LIMITS, HISTORY_SCHEMA} from '../src/motion/track-store.js';
import {contactDetailRows, DETAIL_SOURCES} from '../src/motion/detail.js';

const DAY = 86400000;
const t0 = Date.UTC(2026, 11, 16, 12, 0);
function memStorage() {
  const map = new Map();
  return {getItem: (k) => map.get(k) ?? null, setItem: (k, v) => { map.set(k, v); return true; }};
}
const aircraft = (id, observedAt, extra = {}) => ({id, objectType: 'aircraft', providerId: 'opensky', displayName: 'TEST1', latitude: 50, longitude: 8, observedAt, altitude: 3000, speed: 100, heading: 90, providerMetadata: {speedUnit: 'm/s'}, ...extra});

test('history is off until switched on, and settings are validated', () => {
  const storage = memStorage();
  assert.deepEqual(readSettings(storage), {enabled: false, retentionDays: 7});
  writeSettings(storage, {enabled: true, retentionDays: 30});
  assert.deepEqual(readSettings(storage), {enabled: true, retentionDays: 30});
  storage.setItem('liveMapTrackHistory', '{"enabled":"yes","retentionDays":9999}');
  assert.deepEqual(readSettings(storage), {enabled: false, retentionDays: 7});
  storage.setItem('liveMapTrackHistory', 'not json');
  assert.equal(readSettings(storage).enabled, false);
});

test('stores observed fields only, with speed converted to knots once', async () => {
  let now = t0;
  const store = createTrackStore({backend: memoryBackend(), now: () => now});
  await store.record([aircraft('aircraft:abc', t0, {registeredOwner: 'Somebody', identifiers: {icao24: 'abc'}})], {retentionDays: 7});
  const saved = await store.get('aircraft:abc');
  assert.deepEqual(Object.keys(saved).sort(), ['displayName', 'id', 'objectType', 'providerId', 'samples', 'sourceName', 'updatedAt']);
  assert.ok(Math.abs(saved.samples[0].speed - 194.38) < 0.01);
  assert.equal(JSON.stringify(saved).includes('Somebody'), false);
  // An unstated unit gives an unknown speed, not a guess.
  assert.equal(samplesOf({...aircraft('x', t0), providerId: 'other', providerMetadata: {}})[0].speed, null);
  now = t0 + 60000;
  assert.equal(await store.record([aircraft('aircraft:abc', t0)], {retentionDays: 7}), 0, 'nothing new is not rewritten');
});

test('retention drops old reports and empty contacts', async () => {
  let now = t0;
  const store = createTrackStore({backend: memoryBackend(), now: () => now});
  await store.record([aircraft('a', t0), aircraft('b', t0 - 0.5 * DAY)], {retentionDays: 3});
  now = t0 + 2.75 * DAY;
  await store.prune({retentionDays: 3});
  assert.deepEqual((await store.list()).map((r) => r.id), ['a']);
  now = t0 + 3.1 * DAY;
  await store.prune({retentionDays: 3});
  assert.equal((await store.list()).length, 0);
});

test('size cap trims the oldest reports across contacts', () => {
  const many = (id, start, n) => ({id, samples: Array.from({length: n}, (_, i) => ({latitude: 0, longitude: 0, observedAt: start + i * 1000}))});
  const big = HISTORY_LIMITS.totalSamples;
  const {kept, removed} = enforceLimits([many('old', t0, big), many('new', t0 + big * 1000, 2000)], {now: t0 + big * 3000, retentionDays: 30});
  const total = kept.reduce((n, r) => n + r.samples.length, 0);
  assert.ok(total <= big);
  assert.equal(kept.find((r) => r.id === 'new').samples.length, 2000, 'newest reports kept');
  assert.equal(removed.length, 0);
  assert.ok(kept.find((r) => r.id === 'old').samples[0].observedAt > t0, 'oldest reports dropped first');
});

test('per-contact delete, delete all and export', async () => {
  const store = createTrackStore({backend: memoryBackend(), now: () => t0});
  await store.record([aircraft('a', t0), aircraft('b', t0)], {retentionDays: 7});
  await store.remove('a');
  assert.deepEqual((await store.list()).map((r) => r.id), ['b']);
  const exported = JSON.parse(await store.exportAll());
  assert.equal(exported.schema, HISTORY_SCHEMA);
  assert.equal(exported.contacts.length, 1);
  await store.clear();
  assert.equal((await store.stats()).contacts, 0);
});

test('detail rows never show owner or operator fields; third-party lookups stay off', () => {
  const rows = contactDetailRows({objectType: 'aircraft', identifiers: {icao24: 'abc123', callsign: 'TEST1'}, status: 'position reported', registeredOwner: 'X', operator: 'Y', providerMetadata: {public: {licenseId: 'ODbL-1.0'}}});
  assert.deepEqual(rows.map(([k]) => k), ['Type', 'Callsign', 'ICAO 24-bit address', 'Status', 'Licence']);
  assert.ok(DETAIL_SOURCES.every((s) => s.status === 'off' && s.reason));
});
