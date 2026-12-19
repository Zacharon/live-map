import test from 'node:test';
import assert from 'node:assert/strict';
import { alertForMatch, describeRule, eventMagnitude, eventTime, matchEvent, normalizeRules, ruleNeeds, validateRule } from '../src/alerts/rules.js';
import { haversineKm } from '../src/alerts/place-watch.js';
import { cleanFeature } from '../src/annotate/model.js';
import { fenceFromFeature } from '../src/annotate/geofence.js';

const now = Date.UTC(2026, 11, 17, 12, 0);
const report = (extra = {}) => ({ id: 'e1', title: 'Flood near the bridge', category: 'flood', severity: 'high', sourceName: 'Example Agency', lat: 48.9, lon: 2.4, occurredAt: now - 3600000, ...extra });
const make = (raw) => { const { valid, errors, rule } = validateRule(raw, { now }); assert.ok(valid, errors.join(' ')); return rule; };

test('distance uses the great circle: Paris to London is about 344 km', () => {
  const km = haversineKm({ lat: 48.8566, lon: 2.3522 }, { lat: 51.5074, lon: -0.1278 });
  assert.ok(km > 340 && km < 348, String(km));
  assert.equal(haversineKm({ lat: 10, lon: 10 }, { lat: 10, lon: 10 }), 0);
  assert.ok(haversineKm({ lat: 0, lon: 179.9 }, { lat: 0, lon: -179.9 }) < 25, 'across the date line');
});

test('a reports rule needs a filter, and unknown values are refused', () => {
  assert.equal(validateRule({ type: 'reports' }).valid, false);
  assert.equal(validateRule({ type: 'reports', categories: ['nonsense'] }).valid, false);
  assert.equal(validateRule({ type: 'reports', minSeverity: 'extreme' }).valid, false);
  assert.equal(validateRule({ type: 'bogus' }).valid, false);
  assert.equal(validateRule({ type: 'reports', keyword: 'flood' }).valid, true);
});

test('other rule types check their own fields', () => {
  assert.equal(validateRule({ type: 'nearby', km: 0, anchor: { kind: 'device' } }).valid, false);
  assert.equal(validateRule({ type: 'nearby', km: 50 }).valid, false, 'needs an anchor');
  assert.equal(validateRule({ type: 'nearby', km: 50, anchor: { kind: 'fixed', lat: 91, lon: 0 } }).valid, false);
  assert.equal(validateRule({ type: 'nearby', km: 50, anchor: { kind: 'device' } }).valid, true);
  assert.equal(validateRule({ type: 'geofence' }).valid, false);
  assert.equal(validateRule({ type: 'quake', minMagnitude: 11 }).valid, false);
  assert.equal(validateRule({ type: 'quake', minMagnitude: 0 }).valid, true);
});

test('names are cleaned and defaulted; damaged stored rules are dropped', () => {
  const rule = make({ type: 'reports', keyword: 'flood', name: '  Bad\u202Ename\u0000 ' });
  assert.equal(rule.name, 'Bad name');
  assert.match(make({ type: 'quake', minMagnitude: 6 }).name, /magnitude 6/);
  const stored = normalizeRules([rule, null, { type: 'reports' }, 'x', { ...rule }]);
  assert.equal(stored.length, 1, 'invalid and duplicate ids are dropped');
  assert.deepEqual(normalizeRules('nope'), []);
});

test('category, severity, keyword and source filters combine', () => {
  const rule = make({ type: 'reports', categories: ['flood', 'storm'], minSeverity: 'high', keyword: 'bridge flood', source: 'agency' });
  assert.equal(matchEvent(rule, report()), true);
  assert.equal(matchEvent(rule, report({ category: 'wildfire' })), false);
  assert.equal(matchEvent(rule, report({ severity: 'medium' })), false);
  assert.equal(matchEvent(rule, report({ severity: 'critical' })), true);
  assert.equal(matchEvent(rule, report({ title: 'Flood' })), false, 'every keyword must appear');
  assert.equal(matchEvent(rule, report({ sourceName: 'Other' })), false);
});

test('an unknown severity never matches "at or above"', () => {
  const rule = make({ type: 'reports', minSeverity: 'low' });
  assert.equal(matchEvent(rule, report({ severity: 'unknown' })), false);
  assert.equal(matchEvent(rule, report({ severity: undefined })), false);
});

test('earthquake rules read the magnitude from the record', () => {
  const rule = make({ type: 'quake', minMagnitude: 5.5 });
  const quake = (magnitude, extra = {}) => ({ id: 'q', title: 'M quake', category: 'earthquake', severity: 'high', lat: 1, lon: 1, metadata: { magnitude }, ...extra });
  assert.equal(matchEvent(rule, quake(5.5)), true);
  assert.equal(matchEvent(rule, quake(5.4)), false);
  assert.equal(matchEvent(rule, quake(null)), false, 'no magnitude is not a match');
  assert.equal(matchEvent(rule, quake(7, { category: 'storm' })), false);
  assert.equal(eventMagnitude({ details: { Magnitude: '6.1' } }), 6.1);
  assert.equal(eventMagnitude({ details: { Magnitude: 'Not reported' } }), null);
});

test('a nearby rule uses real coordinates only', () => {
  const rule = make({ type: 'nearby', km: 50, anchor: { kind: 'fixed', lat: 48.85, lon: 2.35, label: 'Paris' } });
  assert.equal(matchEvent(rule, report()), true);
  assert.equal(matchEvent(rule, report({ lat: 51.5, lon: -0.12 })), false);
  assert.equal(matchEvent(rule, report({ lat: null, lon: null })), false);
  assert.equal(matchEvent(rule, report({ geographic: false })), false);
  assert.equal(matchEvent(rule, report({ lat: 0, lon: 0, mapDisplayStatus: 'not-mapped' })), false);
});

test('a device rule waits for the location and never stores it', () => {
  const rule = make({ type: 'nearby', km: 50, anchor: { kind: 'device' } });
  assert.deepEqual(rule.anchor, { kind: 'device', label: 'My location' }, 'no coordinates in the rule');
  assert.match(ruleNeeds(rule, {}), /Needs your location/);
  assert.equal(matchEvent(rule, report(), {}), false);
  assert.equal(ruleNeeds(rule, { device: { lat: 48.85, lon: 2.35 } }), null);
  assert.equal(matchEvent(rule, report(), { device: { lat: 48.85, lon: 2.35 } }), true);
  assert.equal(JSON.stringify(rule).includes('48.85'), false);
});

test('a geofence rule matches inside the saved fence only', () => {
  const fence = fenceFromFeature(cleanFeature({ type: 'Feature', id: 'harbour', geometry: { type: 'Polygon', coordinates: [[[2, 48], [3, 48], [3, 49], [2, 49]]] }, properties: { name: 'Harbour', geofence: true } }));
  const rule = make({ type: 'geofence', fenceId: 'harbour', fenceName: 'Harbour' });
  const context = { fences: new Map([['harbour', fence]]) };
  assert.equal(matchEvent(rule, report(), context), true);
  assert.equal(matchEvent(rule, report({ lat: 50, lon: 2.4 }), context), false);
  assert.equal(matchEvent(rule, report({ lat: null, lon: null }), context), false);
  assert.match(ruleNeeds(rule, { fences: new Map() }), /geofence/);
});

test('the alert text is cleaned, has a stable id and a safe link', () => {
  const rule = make({ type: 'reports', keyword: 'flood' });
  const alert = alertForMatch(rule, report({ title: 'Flood\u202E now', sourceUrl: 'javascript:alert(1)', providerUrl: 'https://example.org/p' }), 'e1', now);
  assert.equal(alert.id, `rule:${rule.id}:e1`);
  assert.equal(alert.title, 'Flood now');
  assert.equal(alert.sourceUrl, 'https://example.org/p');
  assert.equal(alert.lat, 48.9);
  assert.match(describeRule(rule), /mentioning "flood"/);
  const undated = alertForMatch(rule, report({ occurredAt: null, startedAt: null, time: null, updatedAt: null }), 'e2');
  assert.equal(undated.at, null, 'missing report timestamps are never fabricated');
  assert.equal(eventTime({ occurredAt: 1e20 }), null, 'out-of-range finite timestamps are rejected');
  assert.equal(eventTime({ occurredAt: -1e20 }), null);
});
