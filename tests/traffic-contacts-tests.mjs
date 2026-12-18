import assert from 'node:assert/strict';
import {test} from 'node:test';
import {
  contactRow, cleanFilter, rowMatches, contactPredicate, sortRows, summarize, tableModel, filterIsActive, reportedSquawk, DEFAULT_FILTER,
} from '../src/traffic/contacts.js';
import {setTrafficMapFilter, trafficMapPredicate} from '../src/traffic/map-filter.js';

const NOW = Date.parse('2026-12-17T09:00:00Z');

// Shapes copied from the provider normalizers: ADSB.lol (speed m/s), OpenSky (squawk in public metadata),
// Digitraffic AIS (speed in knots, navigation status).
const adsb = (over = {}) => ({id: 'aircraft:abc123', objectType: 'aircraft', providerId: 'adsb-lol', observedAt: NOW - 20_000, latitude: 51.5, longitude: -0.4,
  altitude: 3048, speed: 128.6, heading: 90, status: 'position reported', identifiers: {icao24: 'abc123', callsign: 'BAW12'}, displayName: 'BAW12',
  sourceName: 'ADSB.lol contributors', providerMetadata: {speedUnit: 'm/s'}, ...over});
const opensky = (over = {}) => ({id: 'aircraft:def456', objectType: 'aircraft', providerId: 'opensky', observedAt: NOW - 5_000, latitude: 51.4, longitude: -0.3,
  altitude: null, speed: 0, heading: null, status: 'on-ground', identifiers: {icao24: 'def456', callsign: ''}, displayName: 'def456', classification: 'category-3',
  providerMetadata: {originCountry: 'United Kingdom', squawk: '7700'}, ...over});
const vessel = (over = {}) => ({id: 'vessel:230123456', objectType: 'vessel', providerId: 'digitraffic-ais', observedAt: NOW - 700_000, latitude: 60.1, longitude: 24.9,
  speed: 12.3, heading: 45, status: 'AIS position reported', identifiers: {mmsi: '230123456'}, displayName: '230123456', classification: 'unknown',
  sourceName: 'Fintraffic / digitraffic.fi', providerMetadata: {sogUnit: 'knots', navigationStatus: 0}, ...over});

test('rows carry only feed values, converted once, with unknowns as null', () => {
  const a = contactRow(adsb(), NOW);
  assert.equal(a.kind, 'aircraft');
  assert.equal(a.hex, 'abc123');
  assert.equal(a.callsign, 'BAW12');
  assert.equal(a.altitudeFt, 10000);
  assert.equal(Math.round(a.speedKn), 250);
  assert.equal(a.onGround, false, 'ADSB.lol "position reported" is airborne as the feed reports it');
  assert.equal(a.squawk, null, 'ADSB.lol rows carry no squawk');
  assert.equal(a.ageS, 20);
  assert.equal(a.stale, false);

  const o = contactRow(opensky(), NOW);
  assert.equal(o.onGround, true);
  assert.equal(o.altitudeFt, null);
  assert.equal(o.squawk, '7700');
  assert.match(o.emergency, /general emergency/);

  const v = contactRow(vessel(), NOW);
  assert.equal(v.kind, 'vessel');
  assert.equal(v.mmsi, '230123456');
  assert.equal(v.hex, null);
  assert.equal(v.altitudeFt, null);
  assert.equal(v.navStatus, 'Under way using engine');
  assert.equal(v.underway, true);
  assert.equal(v.vesselType, null, '"unknown" classification is not a vessel type');
  assert.equal(v.stale, true, 'a report older than 10 minutes is marked old');
});

test('aircraft operators are never kept, vessel operators only as the feed names them', () => {
  const a = contactRow(adsb({operator: 'Private Owner Name', identifiers: {icao24: 'abc123', operator: 'Someone'}}), NOW);
  assert.equal(a.operator, null);
  assert.doesNotMatch(a.haystack, /owner|someone/i);
  const v = contactRow(vessel({operator: 'Example Shipping <b>'}), NOW);
  assert.equal(v.operator, 'Example Shipping b');
});

test('squawk is read only when it is four octal digits', () => {
  assert.equal(reportedSquawk({providerMetadata: {public: {squawk: '7600'}}}), '7600');
  assert.equal(reportedSquawk({providerMetadata: {squawk: '7800'}}), null);
  assert.equal(reportedSquawk({squawk: '12'}), null);
  assert.equal(reportedSquawk({}), null);
});

test('filters: text, kinds, ranges exclude unknowns, status filters and age', () => {
  const rows = [adsb(), opensky(), vessel(), vessel({id: 'vessel:2', identifiers: {mmsi: '2'}, displayName: '2', providerMetadata: {sogUnit: 'knots', navigationStatus: 5}, speed: 0, observedAt: NOW - 10_000})].map((o) => contactRow(o, NOW));
  const pick = (raw) => rows.filter((r) => rowMatches(r, cleanFilter(raw))).map((r) => r.id);
  assert.deepEqual(pick({text: 'baw'}), ['aircraft:abc123']);
  assert.deepEqual(pick({text: '230123'}), ['vessel:230123456']);
  assert.deepEqual(pick({text: 'DEF456'}), ['aircraft:def456']);
  assert.deepEqual(pick({kinds: ['vessel']}), ['vessel:230123456', 'vessel:2']);
  assert.deepEqual(pick({kinds: ['aircraft'], altMinFt: 5000}), ['aircraft:abc123'], 'unknown altitude does not pass a range');
  assert.deepEqual(pick({ground: 'ground', kinds: ['aircraft']}), ['aircraft:def456']);
  assert.deepEqual(pick({nav: 'stopped', kinds: ['vessel']}), ['vessel:2']);
  assert.deepEqual(pick({speedMinKn: 100}), ['aircraft:abc123']);
  assert.deepEqual(pick({maxAgeMin: 5}), ['aircraft:abc123', 'aircraft:def456', 'vessel:2']);
  assert.deepEqual(pick({emergencyOnly: true}), ['aircraft:def456']);
});

test('cleanFilter drops unknown keys and clamps values', () => {
  const f = cleanFilter({text: '<script>x', kinds: ['aircraft', 'boat', 'aircraft'], altMinFt: '1e9', ground: 'sky', maxAgeMin: 7, extra: 1});
  assert.equal(f.text, 'scriptx');
  assert.deepEqual(f.kinds, ['aircraft']);
  assert.equal(f.altMinFt, 100000);
  assert.equal(f.ground, 'any');
  assert.equal(f.maxAgeMin, null);
  assert.equal('extra' in f, false);
  assert.equal(filterIsActive(DEFAULT_FILTER), false);
  assert.equal(filterIsActive({...DEFAULT_FILTER, text: 'a'}), true);
});

test('sorting puts unknown values last in both directions', () => {
  const rows = [adsb(), opensky(), vessel()].map((o) => contactRow(o, NOW));
  assert.deepEqual(sortRows(rows, 'altitudeFt', 'asc').map((r) => r.id), ['aircraft:abc123', 'vessel:230123456', 'aircraft:def456'], 'unknowns last, then by name');
  assert.deepEqual(sortRows(rows, 'altitudeFt', 'desc').map((r) => r.id)[0], 'aircraft:abc123');
  assert.deepEqual(sortRows(rows, 'ageS', 'asc').map((r) => r.id), ['aircraft:def456', 'aircraft:abc123', 'vessel:230123456']);
  assert.deepEqual(sortRows(rows, 'nonsense').map((r) => r.id), sortRows(rows, 'ageS').map((r) => r.id));
});

test('summary counts unknowns separately', () => {
  const c = summarize([adsb(), opensky(), vessel(), vessel({id: 'vessel:x', providerMetadata: {}})].map((o) => contactRow(o, NOW)));
  assert.deepEqual({aircraft: c.aircraft, vessels: c.vessels, airborne: c.airborne, onGround: c.onGround, underway: c.underway, navUnknown: c.navUnknown, emergency: c.emergency},
    {aircraft: 2, vessels: 2, airborne: 1, onGround: 1, underway: 1, navUnknown: 1, emergency: 1});
});

test('the map predicate is pure and reads time on each call', () => {
  let now = NOW;
  const keep = contactPredicate({maxAgeMin: 1}, () => now);
  assert.equal(keep(adsb()), true);
  now = NOW + 120_000;
  assert.equal(keep(adsb()), false);
  assert.equal(setTrafficMapFilter({kinds: ['vessel']}, {target: null}), true);
  assert.equal(trafficMapPredicate()(adsb()), false);
  assert.equal(trafficMapPredicate()(vessel()), true);
  assert.equal(setTrafficMapFilter(null, {target: null}), false);
  assert.equal(trafficMapPredicate(), null);
});

test('the map filter announces changes through a window event', () => {
  const seen = [];
  const target = new EventTarget();
  target.addEventListener('live-map-traffic-filter', (event) => seen.push(event.detail.active));
  setTrafficMapFilter({text: 'x'}, {target});
  setTrafficMapFilter(null, {target});
  assert.deepEqual(seen, [true, false]);
});

test('table model stays fast at several thousand contacts', () => {
  const objects = [];
  for (let i = 0; i < 6000; i++) {
    objects.push(i % 3 ? adsb({id: `aircraft:${i.toString(16).padStart(6, '0')}`, identifiers: {icao24: i.toString(16).padStart(6, '0'), callsign: `T${i}`}, displayName: `T${i}`, altitude: (i % 400) * 30})
      : vessel({id: `vessel:${200000000 + i}`, identifiers: {mmsi: String(200000000 + i)}, displayName: String(200000000 + i)}));
  }
  const start = performance.now();
  const model = tableModel(objects, {filter: {text: 't1', altMinFt: 1000}, sortKey: 'altitudeFt', sortDir: 'desc', now: NOW});
  const ms = performance.now() - start;
  assert.equal(model.all.total, 6000);
  assert.ok(model.rows.length > 0 && model.rows.length < 6000);
  assert.ok(ms < 400, `table model took ${ms.toFixed(0)} ms`);
});
