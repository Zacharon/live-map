import assert from 'node:assert/strict';
import {test} from 'node:test';
import {
  loadFollow, saveFollow, addFollow, removeFollow, followIdFrom, cleanFollow, createFollowMonitor, inBounds, emptyFollow, FOLLOW_KEY, FOLLOW_LIMIT,
} from '../src/traffic/follow.js';
import {onAlert, emitAlert, alertListenerCount} from '../src/traffic/alert-bus.js';

const NOW = Date.parse('2026-12-17T09:00:00Z');
const memoryStorage = () => {
  const map = new Map();
  return {getItem: (k) => map.get(k) ?? null, setItem: (k, v) => { map.set(k, v); return true; }, raw: map};
};
const plane = (over = {}) => ({id: 'aircraft:abc123', objectType: 'aircraft', latitude: 10, longitude: 10, observedAt: NOW, displayName: 'TEST1', ...over});
const box = {south: 0, west: 0, north: 20, east: 20};

test('follow list is cleaned on load and save, capped and deduplicated', () => {
  const storage = memoryStorage();
  assert.deepEqual(loadFollow(storage), emptyFollow());
  storage.setItem(FOLLOW_KEY, '{not json');
  assert.deepEqual(loadFollow(storage), emptyFollow());
  let follow = addFollow(emptyFollow(), {id: 'aircraft:abc123', label: '<b>BAW12</b>'}, NOW);
  follow = addFollow(follow, {id: 'aircraft:abc123', label: 'again'}, NOW);
  assert.equal(follow.items.length, 1);
  assert.equal(follow.items[0].label, 'bBAW12/b');
  assert.throws(() => addFollow(follow, {id: 'javascript:alert(1)'}), /not a contact id/);
  assert.equal(saveFollow(storage, follow), null);
  assert.deepEqual(loadFollow(storage).items.map((i) => i.id), ['aircraft:abc123']);
  const many = {schema: 'live-map-traffic-follow/1', quietMinutes: 7, items: Array.from({length: 80}, (_, i) => ({id: `vessel:${100000000 + i}`}))};
  const cleaned = cleanFollow(many);
  assert.equal(cleaned.items.length, FOLLOW_LIMIT);
  assert.equal(cleaned.quietMinutes, 10, 'an unsupported quiet time falls back to 10 minutes');
  assert.equal(removeFollow(follow, 'aircraft:abc123').items.length, 0);
  assert.equal(saveFollow({setItem: () => false}, follow), 'This browser refused to save the follow list.');
});

test('typed hex codes and MMSIs become contact ids', () => {
  assert.equal(followIdFrom('ABC123'), 'aircraft:abc123');
  assert.equal(followIdFrom(' 230123456 '), 'vessel:230123456');
  assert.equal(followIdFrom('aircraft:abc123'), 'aircraft:abc123');
  assert.equal(followIdFrom('BAW12'), null);
});

test('bounds work across the antimeridian', () => {
  assert.equal(inBounds({south: -10, west: 170, north: 10, east: -170}, 0, 179), true);
  assert.equal(inBounds({south: -10, west: 170, north: 10, east: -170}, 0, -175), true);
  assert.equal(inBounds({south: -10, west: 170, north: 10, east: -170}, 0, 0), false);
  assert.equal(inBounds(null, 0, 0), null);
});

test('first check primes; later checks alert on appear, area exit and reappear', () => {
  const monitor = createFollowMonitor();
  const follow = addFollow(emptyFollow(), {id: 'aircraft:abc123', label: 'TEST1'}, NOW);
  assert.deepEqual(monitor.check({objects: [], follow, bounds: box, now: NOW}), [], 'nothing loaded yet, nothing to say');
  const appeared = monitor.check({objects: [plane()], follow, bounds: box, now: NOW + 15_000});
  assert.deepEqual(appeared.map((a) => a.type), ['appeared']);
  assert.match(appeared[0].message, /TEST1 appears in the loaded contacts/);
  const exit = monitor.check({objects: [plane({latitude: 30, observedAt: NOW + 20_000})], follow, bounds: box, now: NOW + 30_000});
  assert.deepEqual(exit.map((a) => a.type), ['area-exit']);
  const enter = monitor.check({objects: [plane({latitude: 5, observedAt: NOW + 40_000})], follow, bounds: box, now: NOW + 45_000});
  assert.deepEqual(enter.map((a) => a.type), ['area-enter']);
  monitor.check({objects: [], follow, bounds: box, now: NOW + 60_000});
  const back = monitor.check({objects: [plane({observedAt: NOW + 70_000})], follow, bounds: box, now: NOW + 75_000});
  assert.deepEqual(back.map((a) => a.type), ['reappeared']);
  assert.equal(back[0].source, 'traffic');
  assert.equal(back[0].contactId, 'aircraft:abc123');
});

test('a contact already loaded at the first check does not alert', () => {
  const monitor = createFollowMonitor();
  const follow = addFollow(emptyFollow(), {id: 'aircraft:abc123', label: 'TEST1'}, NOW);
  assert.deepEqual(monitor.check({objects: [plane()], follow, bounds: box, now: NOW}), []);
});

test('emergency squawk alerts once, even on the first check, and says only what was reported', () => {
  const monitor = createFollowMonitor();
  const follow = addFollow(emptyFollow(), {id: 'aircraft:abc123', label: 'TEST1'}, NOW);
  const squawking = plane({providerMetadata: {squawk: '7700'}});
  const first = monitor.check({objects: [squawking], follow, now: NOW});
  assert.deepEqual(first.map((a) => a.type), ['squawk']);
  assert.match(first[0].message, /squawk 7700 reported/);
  assert.doesNotMatch(first[0].message, /hijack|crash|distress/i);
  assert.deepEqual(monitor.check({objects: [squawking], follow, now: NOW + 15_000}), []);
  monitor.check({objects: [plane({providerMetadata: {squawk: '1200'}})], follow, now: NOW + 30_000});
  assert.equal(monitor.check({objects: [squawking], follow, now: NOW + 45_000})[0].code, '7700');
});

test('no report for N minutes alerts once and never guesses why', () => {
  const monitor = createFollowMonitor();
  const follow = {...addFollow(emptyFollow(), {id: 'aircraft:abc123', label: 'TEST1'}, NOW), quietMinutes: 5};
  monitor.check({objects: [plane()], follow, now: NOW});
  assert.deepEqual(monitor.check({objects: [plane()], follow, now: NOW + 4 * 60_000}), []);
  const quiet = monitor.check({objects: [], follow, now: NOW + 5 * 60_000});
  assert.deepEqual(quiet.map((a) => a.type), ['quiet']);
  assert.match(quiet[0].message, /No report from TEST1 for 5 minutes\. Why is not known/);
  assert.doesNotMatch(quiet[0].message, /crash|stopp|shut|lost/i);
  assert.deepEqual(monitor.check({objects: [], follow, now: NOW + 9 * 60_000}), []);
  assert.equal(monitor.status('aircraft:abc123', NOW + 9 * 60_000).ageS, 540);
});

test('saved geofences alert on enter and exit of followed contacts only', () => {
  const monitor = createFollowMonitor();
  const follow = addFollow(emptyFollow(), {id: 'aircraft:abc123', label: 'TEST1'}, NOW);
  const fence = {id: 'f1', name: 'Harbour', kind: 'circle', center: [10, 10], radiusM: 50_000};
  const other = plane({id: 'aircraft:zzz999', latitude: 40});
  monitor.check({objects: [plane({latitude: 40}), other], follow, fences: [fence], now: NOW});
  const inside = monitor.check({objects: [plane({observedAt: NOW + 10_000}), {...other, latitude: 10, observedAt: NOW + 10_000}], follow, fences: [fence], now: NOW + 15_000});
  assert.deepEqual(inside.map((a) => a.type), ['fence-enter']);
  assert.equal(inside[0].contactId, 'aircraft:abc123');
  assert.match(inside[0].message, /TEST1 reported inside Harbour/);
});

test('alert bus delivers frozen copies and survives a throwing listener', () => {
  const got = [];
  const offBad = onAlert(() => { throw new Error('boom'); });
  const off = onAlert((alert) => got.push(alert));
  emitAlert({type: 'quiet', message: 'x'});
  assert.equal(got.length, 1);
  assert.equal(Object.isFrozen(got[0]), true);
  off();
  offBad();
  emitAlert({type: 'quiet'});
  assert.equal(got.length, 1);
  assert.equal(alertListenerCount(), 0);
  assert.throws(() => onAlert('nope'), TypeError);
});

test('traffic alerts map onto the alerts inbox shape', async () => {
  const {toInboxAlert} = await import('../src/traffic/alert-bus.js');
  const {normalizeAlert} = await import('../src/alerts/inbox.js');
  const monitor = createFollowMonitor();
  const follow = addFollow(emptyFollow(), {id: 'aircraft:abc123', label: 'TEST1'}, NOW);
  const [alert] = monitor.check({objects: [plane({providerMetadata: {squawk: '7600'}})], follow, now: NOW});
  const inbox = toInboxAlert(alert);
  assert.equal(inbox.kind, 'traffic');
  assert.equal(inbox.severity, 'unknown');
  assert.equal(inbox.title, 'Emergency squawk reported: TEST1');
  const item = normalizeAlert(inbox, NOW + 1000);
  assert.equal(item.id, alert.id);
  assert.equal(item.at, NOW);
  assert.deepEqual([item.lat, item.lon], [10, 10]);
});

test('ADSB.lol ids with a leading ~ (non-ICAO addresses) can be followed', () => {
  assert.equal(addFollow(emptyFollow(), {id: 'aircraft:~1a2b3c'}, NOW).items[0].id, 'aircraft:~1a2b3c');
  assert.equal(followIdFrom('aircraft:~1A2B3C'), 'aircraft:~1a2b3c');
  assert.throws(() => addFollow(emptyFollow(), {id: 'aircraft:~'}, NOW), /not a contact id/);
});
