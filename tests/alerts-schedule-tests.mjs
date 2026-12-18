import test from 'node:test';
import assert from 'node:assert/strict';
import { createBatcher, isQuietHours, localMinutes, normalizeQuiet, notificationFor, parseClock, validTimeZone } from '../src/alerts/schedule.js';

const at = (iso) => Date.parse(iso);
const night = { enabled: true, start: '22:00', end: '07:00', timeZone: 'UTC' };

test('clock text parses to minutes and rejects nonsense', () => {
  assert.equal(parseClock('00:00'), 0);
  assert.equal(parseClock('7:05'), 425);
  assert.equal(parseClock('23:59'), 1439);
  for (const bad of ['24:00', '12:60', 'noon', '', null]) assert.equal(parseClock(bad), null, String(bad));
});

test('quiet hours that cross midnight cover both sides of midnight', () => {
  assert.equal(isQuietHours(at('2026-12-17T21:59:00Z'), night), false);
  assert.equal(isQuietHours(at('2026-12-17T22:00:00Z'), night), true, 'start is inclusive');
  assert.equal(isQuietHours(at('2026-12-17T23:59:00Z'), night), true);
  assert.equal(isQuietHours(at('2026-12-18T00:00:00Z'), night), true);
  assert.equal(isQuietHours(at('2026-12-18T06:59:00Z'), night), true);
  assert.equal(isQuietHours(at('2026-12-18T07:00:00Z'), night), false, 'end is exclusive');
  assert.equal(isQuietHours(at('2026-12-18T12:00:00Z'), night), false);
});

test('a same-day window, a disabled window and an empty window', () => {
  const day = { enabled: true, start: '09:00', end: '17:00', timeZone: 'UTC' };
  assert.equal(isQuietHours(at('2026-12-17T09:00:00Z'), day), true);
  assert.equal(isQuietHours(at('2026-12-17T17:00:00Z'), day), false);
  assert.equal(isQuietHours(at('2026-12-17T03:00:00Z'), day), false);
  assert.equal(isQuietHours(at('2026-12-18T00:00:00Z'), { ...night, enabled: false }), false);
  assert.equal(isQuietHours(at('2026-12-18T00:00:00Z'), { ...night, start: '08:00', end: '08:00' }), false);
  assert.equal(isQuietHours(at('2026-12-18T00:00:00Z'), { ...night, start: 'x' }), false);
});

test('the same instant is quiet or not depending on the time zone', () => {
  const instant = at('2026-12-17T03:00:00Z');
  assert.equal(isQuietHours(instant, { ...night, timeZone: 'America/New_York' }), true, '22:00 in New York');
  assert.equal(isQuietHours(instant, { ...night, timeZone: 'Asia/Tokyo' }), false, '12:00 in Tokyo');
  assert.equal(isQuietHours(instant, { ...night, timeZone: 'Europe/Paris' }), true, '04:00 in Paris');
  assert.equal(localMinutes(instant, 'Asia/Kolkata'), 8 * 60 + 30, 'a half-hour offset');
  assert.equal(localMinutes(instant, 'America/New_York'), 22 * 60);
});

test('daylight saving time moves the window with the zone', () => {
  const summer = at('2026-07-01T02:30:00Z');
  assert.equal(localMinutes(summer, 'America/New_York'), 22 * 60 + 30, 'EDT is UTC-4');
  assert.equal(isQuietHours(summer, { ...night, timeZone: 'America/New_York' }), true);
  assert.equal(isQuietHours(at('2026-07-01T11:00:00Z'), { ...night, timeZone: 'America/New_York' }), false, '07:00 EDT is the end');
});

test('an unknown zone name falls back to the device zone instead of throwing', () => {
  assert.equal(validTimeZone('Mars/Olympus'), false);
  assert.equal(validTimeZone('Europe/Paris'), true);
  assert.doesNotThrow(() => isQuietHours(Date.now(), { ...night, timeZone: 'Mars/Olympus' }));
  assert.equal(normalizeQuiet({ enabled: true, start: '9:00', timeZone: 'Mars/Olympus' }).timeZone, '');
  assert.equal(normalizeQuiet({ enabled: true, start: '9:00' }).start, '09:00');
  assert.equal(normalizeQuiet('junk').enabled, false);
});

function fakeTimers() {
  const timers = [];
  return { timers, setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimer: (id) => { timers[id - 1].cleared = true; } };
}

test('a burst of alerts gives one flush', () => {
  const clock = fakeTimers();
  const flushes = [];
  const batcher = createBatcher({ delayMs: 4000, flush: (items) => flushes.push(items), setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  for (const id of ['a', 'b', 'c', 'd', 'e']) batcher.add({ id });
  assert.equal(clock.timers.length, 1, 'one timer for the whole burst');
  assert.equal(clock.timers[0].ms, 4000);
  assert.equal(flushes.length, 0);
  clock.timers[0].fn();
  assert.equal(flushes.length, 1);
  assert.deepEqual(flushes[0].map((item) => item.id), ['a', 'b', 'c', 'd', 'e']);
  batcher.add({ id: 'f' });
  assert.equal(clock.timers.length, 2, 'a later alert starts a new batch');
});

test('flushNow and cancel', () => {
  const clock = fakeTimers();
  const flushes = [];
  const batcher = createBatcher({ flush: (items) => flushes.push(items.length), setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  batcher.add({ id: 'a' });
  batcher.flushNow();
  assert.deepEqual(flushes, [1]);
  assert.equal(clock.timers[0].cleared, true);
  batcher.add({ id: 'b' });
  batcher.cancel();
  assert.equal(batcher.size(), 0);
  batcher.flushNow();
  assert.deepEqual(flushes, [1], 'nothing left to send');
});

test('one notification text covers a batch', () => {
  assert.deepEqual(notificationFor([{ id: 'a', title: 'Flood', body: 'Near you' }]), { title: 'Flood', body: 'Near you', tag: 'alert:a' });
  const many = notificationFor(['A', 'B', 'C', 'D', 'E'].map((title) => ({ id: title, title })));
  assert.equal(many.title, '5 new alerts in Live Map');
  assert.match(many.body, /A; B; C; and 2 more/);
  assert.equal(many.tag, 'alerts-batch');
});
