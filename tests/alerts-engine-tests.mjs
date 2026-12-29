import test from 'node:test';
import assert from 'node:assert/strict';
import { createEngine, MAX_ALERT_AGE_MS } from '../src/alerts/engine.js';
import { validateRule } from '../src/alerts/rules.js';
import { normalizeGdacsFeature } from '../src/data/providers/gdacs.js';
import { toLegacyEvent } from '../src/events/normalized-event.js';

const now = Date.UTC(2026, 11, 17, 12, 0);
const make = (raw) => validateRule({ id: 'r1', ...raw }, { now }).rule;
const flood = (id, extra = {}) => ({ id, title: `Flood ${id}`, category: 'flood', severity: 'high', lat: 48.9, lon: 2.4, occurredAt: now - 60000, ...extra });
const wildfire = (id) => flood(id, { category: 'wildfire' });

test('the first look at the loaded reports primes the rule and alerts for none of them', () => {
  const engine = createEngine();
  const rule = make({ type: 'reports', categories: ['flood'] });
  assert.deepEqual(engine.check([rule], [flood('a'), flood('b')], {}, { now }), []);
  assert.equal(engine.isPrimed('r1'), true);
});

test('only reports that arrive later alert, and each only once', () => {
  const engine = createEngine();
  const rule = make({ type: 'reports', categories: ['flood'] });
  engine.check([rule], [flood('a')], {}, { now });
  const loaded = [flood('a'), flood('b'), wildfire('c')];
  const first = engine.check([rule], loaded, {}, { now });
  assert.deepEqual(first.map((item) => item.event.id), ['b'], 'the wildfire does not match');
  assert.deepEqual(engine.check([rule], loaded, {}, { now }), [], 'the same reports do not alert again');
  assert.deepEqual(engine.check([rule], [...loaded, flood('d')], {}, { now }).map((item) => item.alert.id), ['rule:r1:d']);
});

test('an empty load is not a baseline', () => {
  const engine = createEngine();
  const rule = make({ type: 'reports', categories: ['flood'] });
  assert.deepEqual(engine.check([rule], [], {}, { now }), []);
  assert.equal(engine.isPrimed('r1'), false);
  assert.deepEqual(engine.check([rule], [flood('a')], {}, { now }), [], 'the first real load primes');
});

test('a rule created later ignores everything already loaded', () => {
  const engine = createEngine();
  const early = make({ id: 'early', type: 'reports', categories: ['flood'] });
  const loaded = [flood('a'), flood('b')];
  engine.check([early], loaded, {}, { now });
  const late = make({ id: 'late', type: 'reports', categories: ['flood'] });
  const found = engine.check([early, late], [...loaded, flood('c')], {}, { now });
  assert.deepEqual(found.map((item) => [item.rule.id, item.event.id]), [['early', 'c']], 'the late rule only primed');
});

test('a device rule is not primed until the location is known', () => {
  const engine = createEngine();
  const rule = make({ type: 'nearby', km: 50, anchor: { kind: 'device' } });
  const loaded = [flood('a')];
  assert.deepEqual(engine.check([rule], loaded, {}, { now }), []);
  assert.equal(engine.isPrimed('r1'), false);
  const device = { lat: 48.9, lon: 2.4 };
  assert.deepEqual(engine.check([rule], loaded, { device }, { now }), [], 'reports present when the location arrives are not news');
  assert.deepEqual(engine.check([rule], [...loaded, flood('b')], { device }, { now }).map((item) => item.event.id), ['b']);
});

test('off, snoozed and paused rules forget, so nothing from the gap alerts on return', () => {
  const engine = createEngine();
  const rule = make({ type: 'reports', categories: ['flood'] });
  engine.check([rule], [flood('a')], {}, { now });
  assert.deepEqual(engine.check([rule], [flood('a'), flood('b')], {}, { now, paused: true }), []);
  assert.equal(engine.isPrimed('r1'), false);
  assert.deepEqual(engine.check([rule], [flood('a'), flood('b')], {}, { now }), [], 'b arrived while paused: not announced');
  const snoozed = { ...rule, snoozedUntil: now + 3600000 };
  assert.deepEqual(engine.check([snoozed], [flood('a'), flood('b'), flood('c')], {}, { now }), []);
  assert.deepEqual(engine.check([rule], [flood('a'), flood('b'), flood('c')], {}, { now: now + 4000000 }), [], 'c arrived while snoozed');
  assert.deepEqual(engine.check([{ ...rule, enabled: false }], [], {}, { now }), []);
  assert.equal(engine.isPrimed('r1'), false);
});

test('a report dated long ago is not news when it first appears', () => {
  const engine = createEngine();
  const rule = make({ type: 'reports', categories: ['flood'] });
  engine.check([rule], [flood('a')], {}, { now });
  const old = flood('old', { occurredAt: now - MAX_ALERT_AGE_MS - 1 });
  const undated = flood('undated', { occurredAt: undefined });
  assert.deepEqual(engine.check([rule], [flood('a'), old, undated], {}, { now }).map((item) => item.event.id), ['undated']);
});

test('removed rules are forgotten', () => {
  const engine = createEngine();
  const rule = make({ type: 'reports', categories: ['flood'] });
  engine.check([rule], [flood('a')], {}, { now });
  engine.check([], [flood('a')], {}, { now });
  assert.equal(engine.isPrimed('r1'), false);
});

test('a snoozed rule keeps seeing reports without alerting, so only later ones alert after the snooze', () => {
  const engine = createEngine();
  const rule = make({ type: 'reports', categories: ['flood'] });
  engine.check([rule], [flood('a')], {}, { now });
  const snoozed = { ...rule, snoozedUntil: now + 3600000 };
  assert.deepEqual(engine.check([snoozed], [flood('a'), flood('b')], {}, { now }), [], 'b arrives during the snooze: silent');
  assert.equal(engine.isPrimed('r1'), true, 'the snoozed rule remembers what it saw');
  const later = now + 4000000;
  assert.deepEqual(engine.check([rule], [flood('a'), flood('b')], {}, { now: later }), [], 'b is not announced after the snooze');
  assert.deepEqual(engine.check([rule], [flood('a'), flood('b'), flood('c')], {}, { now: later }).map((item) => item.event.id), ['c']);
});

test('a report that rises to the severity a rule asks for alerts once', () => {
  const engine = createEngine();
  const rule = make({ type: 'reports', minSeverity: 'high' });
  const look = (...events) => engine.check([rule], events, {}, { now }).map((item) => item.event.id);
  look(flood('there', { severity: 'low' }), flood('serious'));
  assert.deepEqual(look(flood('there', { severity: 'low' }), flood('serious'), flood('new', { severity: 'low' })), [], 'not serious enough yet');
  assert.deepEqual(look(flood('there', { severity: 'medium' }), flood('serious', { severity: 'critical' }), flood('new', { severity: 'critical' })), ['new'], 'one was serious from the start, one still is not');
  assert.deepEqual(look(flood('there'), flood('serious'), flood('new', { severity: 'low' })), ['there']);
  assert.deepEqual(look(flood('there'), flood('serious'), flood('new')), [], 'down and up again is not news');
});

test('a GDACS cyclone that goes from green to red alerts, though it keeps its id', () => {
  const cyclone = (episodeid, alertlevel) => toLegacyEvent(normalizeGdacsFeature({ geometry: { type: 'Point', coordinates: [120, 15] }, properties: { eventtype: 'TC', eventid: 77, episodeid, name: 'Cyclone', alertlevel, fromdate: new Date(now - 3600000).toISOString() } }, new Date(now)).event);
  const engine = createEngine();
  const rule = make({ type: 'reports', minSeverity: 'high' });
  engine.check([rule], [flood('a')], {}, { now });
  assert.equal(engine.check([rule], [flood('a'), cyclone(1, 'Green')], {}, { now }).length, 0);
  assert.equal(engine.check([rule], [flood('a'), cyclone(2, 'Red')], {}, { now }).length, 1);
  assert.equal(engine.check([rule], [flood('a'), cyclone(3, 'Red')], {}, { now }).length, 0, 'the next update of the same cyclone is not a new alert');
});
