import test from 'node:test';
import assert from 'node:assert/strict';
import {createFenceMonitor, fenceFromFeature, fenceProblem, contains, alertMessage, FENCE_MAX_AGE_MS} from '../src/annotate/geofence.js';
import {cleanFeature} from '../src/annotate/model.js';

const now = Date.UTC(2026, 11, 16, 12, 0);
const square = fenceFromFeature(cleanFeature({type: 'Feature', id: 'harbour', geometry: {type: 'Polygon', coordinates: [[[4, 51], [5, 51], [5, 52], [4, 52]]]}, properties: {name: 'Harbour', geofence: true}}));
const ship = (latitude, longitude, at = now, extra = {}) => ({id: 'vessel:1', displayName: 'SHIP 1', objectType: 'vessel', latitude, longitude, observedAt: at, ...extra});

test('first check primes silently; enter and exit follow observed positions', () => {
  const m = createFenceMonitor();
  assert.deepEqual(m.checkContacts([square], [ship(51.5, 4.5)], now), [], 'already inside at priming: no alert');
  assert.equal(m.insideCount('harbour'), 1);
  const exit = m.checkContacts([square], [ship(50, 4.5, now + 60000)], now + 60000);
  assert.deepEqual(exit.map((a) => a.type), ['exit']);
  const enter = m.checkContacts([square], [ship(51.2, 4.2, now + 120000)], now + 120000);
  assert.deepEqual(enter.map((a) => a.type), ['enter']);
  assert.equal(m.checkContacts([square], [ship(51.3, 4.3, now + 180000)], now + 180000).length, 0, 'moving inside is not a new alert');
  assert.match(alertMessage(enter[0]), /SHIP 1 reported inside Harbour/);
});

test('a contact that stops reporting is not an exit and no reason is given', () => {
  const m = createFenceMonitor();
  m.checkContacts([square], [ship(51.5, 4.5)], now);
  const silent = m.checkContacts([square], [], now + 60000);
  assert.deepEqual(silent.map((a) => a.type), ['no-longer-reported']);
  assert.match(alertMessage(silent[0]), /no longer reported.*Why is not known/);
  assert.equal(m.checkContacts([square], [], now + 120000).length, 0, 'said once');
  assert.equal(m.insideCount('harbour'), 1, 'still counted as last seen inside');
  const stale = m.checkContacts([square], [ship(50, 4.5, now + 120000 - FENCE_MAX_AGE_MS - 1)], now + 120000);
  assert.equal(stale.length, 0, 'an old position cannot trigger an exit');
  assert.deepEqual(m.checkContacts([square], [ship(50, 4.5, now + 200000)], now + 200000).map((a) => a.type), ['exit']);
});

test('replayed positions never trigger alerts', () => {
  const m = createFenceMonitor();
  m.checkContacts([square], [], now);
  assert.equal(m.checkContacts([square], [ship(51.5, 4.5, now, {replay: true})], now).length, 0);
});

test('reports: new mapped reports inside a fence alert once; unmapped never match', () => {
  const m = createFenceMonitor();
  const old = {id: 'e1', title: 'Old', lat: 51.5, lon: 4.5};
  assert.equal(m.checkReports([square], []).length, 0, 'nothing loaded: not primed');
  assert.equal(m.checkReports([square], [old]).length, 0, 'priming');
  const next = m.checkReports([square], [old, {id: 'e2', title: 'Fire at quay', lat: 51.6, lon: 4.6}, {id: 'e3', title: 'Cyber', geographic: false, lat: 51.6, lon: 4.6}, {id: 'e4', title: 'Far', lat: 10, lon: 10}]);
  assert.deepEqual(next.map((a) => a.event.id), ['e2']);
  assert.match(alertMessage(next[0]), /Check the source/);
  assert.equal(m.checkReports([square], [{id: 'e2', lat: 51.6, lon: 4.6}]).length, 0);
});

test('circle fences and antimeridian polygons', () => {
  const circle = fenceFromFeature(cleanFeature({type: 'Feature', id: 'c', geometry: {type: 'Point', coordinates: [179.9, 0]}, properties: {name: 'Dateline', radiusM: 50000, geofence: true}}));
  assert.ok(contains(circle, -179.9, 0));
  assert.ok(!contains(circle, 178, 0));
  const across = fenceFromFeature(cleanFeature({type: 'Feature', id: 'p', geometry: {type: 'Polygon', coordinates: [[[179, -1], [-179, -1], [-179, 1], [179, 1]]]}, properties: {geofence: true}}));
  const m = createFenceMonitor();
  m.checkContacts([across], [ship(0, 178)], now);
  assert.deepEqual(m.checkContacts([across], [ship(0, -179.5, now + 1000)], now + 1000).map((a) => a.type), ['enter']);
});

test('only polygons and circles can be fences; polar polygons are refused', () => {
  const line = cleanFeature({type: 'Feature', geometry: {type: 'LineString', coordinates: [[0, 0], [1, 1]]}, properties: {geofence: true}});
  assert.equal(line.properties.geofence, undefined);
  assert.match(fenceProblem(line), /Only polygons and circles/);
  const polar = cleanFeature({type: 'Feature', geometry: {type: 'Polygon', coordinates: [[[0, 80], [90, 80], [180, 80], [-90, 80]]]}, properties: {geofence: true}});
  assert.match(fenceProblem(polar), /pole/);
  assert.equal(fenceFromFeature(polar), null);
  const polarCircle = fenceFromFeature(cleanFeature({type: 'Feature', geometry: {type: 'Point', coordinates: [0, 90]}, properties: {radiusM: 300000, geofence: true}}));
  assert.ok(contains(polarCircle, 140, 88));
});
