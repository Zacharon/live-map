import test from 'node:test';
import assert from 'node:assert/strict';
import { formatAge, formatDistance, NEARBY_NOTE, nearbyReports } from '../src/alerts/nearby.js';

const now = Date.UTC(2026, 11, 17, 12, 0);
const here = { lat: 48.85, lon: 2.35 };
const at = (id, lat, lon, minutesAgo, extra = {}) => ({ id, title: `Report ${id}`, lat, lon, occurredAt: now - minutesAgo * 60000, severity: 'medium', sourceName: 'Agency', ...extra });

test('only loaded reports with real coordinates inside the radius are listed', () => {
  const events = [at('near', 48.9, 2.4, 10), at('far', 51.5, -0.1, 5), at('nocoords', null, null, 1), at('hidden', 48.86, 2.36, 1, { geographic: false })];
  const rows = nearbyReports(events, here, { km: 100, now });
  assert.deepEqual(rows.map((row) => row.id), ['near']);
  assert.equal(nearbyReports(events, null, { now }).length, 0);
});

test('sorted by distance then newest, or newest then distance', () => {
  const events = [at('b', 48.95, 2.35, 30), at('a', 48.9, 2.35, 120), at('c', 48.9, 2.35, 5)];
  assert.deepEqual(nearbyReports(events, here, { km: 50, now }).map((row) => row.id), ['c', 'a', 'b'], 'a and c are equally close; c is newer');
  assert.deepEqual(nearbyReports(events, here, { km: 50, now, sort: 'newest' }).map((row) => row.id), ['c', 'b', 'a']);
});

test('rows carry source, age and distance; unknown times sort last and say so', () => {
  const rows = nearbyReports([at('t', 48.9, 2.35, 90), at('u', 48.9, 2.35, 0, { occurredAt: null })], here, { km: 50, now, sort: 'newest' });
  assert.equal(rows[0].source, 'Agency');
  assert.equal(formatAge(rows[0].ageMs), '1 h ago');
  assert.equal(rows[1].ageMs, null);
  assert.equal(formatAge(null), 'time not reported');
  assert.equal(formatAge(30000), 'just now');
  assert.equal(formatAge(5 * 60000), '5 min ago');
  assert.equal(formatAge(72 * 3600000), '3 days ago');
});

test('feed text is cleaned and links are checked', () => {
  const [row] = nearbyReports([at('x', 48.9, 2.35, 1, { title: 'Hi\u202E\u0000 there', sourceUrl: 'javascript:alert(1)' })], here, { km: 50, now });
  assert.equal(row.title, 'Hi there');
  assert.equal(row.sourceUrl, null);
});

test('distance text and the absence note', () => {
  assert.equal(formatDistance(0.4), '400 m');
  assert.equal(formatDistance(4.26), '4.3 km');
  assert.equal(formatDistance(120.4), '120 km');
  assert.match(NEARBY_NOTE, /not a sign that it is safe/);
});
