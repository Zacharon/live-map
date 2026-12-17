import test from 'node:test';
import assert from 'node:assert/strict';
import {positionAt, positionLabel, slerpPosition, dwellSegments, graphSeries, cleanSamples, haversineM, headingText, GAP_MS} from '../src/motion/track-math.js';
import {linePath} from '../src/motion/graph.js';

const t0 = Date.UTC(2026, 11, 16, 12, 0);
const s = (minute, latitude, longitude, extra = {}) => ({observedAt: t0 + minute * 60000, latitude, longitude, ...extra});

test('interpolates only between two real reports, along the great circle', () => {
  const track = [s(0, 10, 20, {altitude: 1000, speed: 200, heading: 90}), s(2, 10, 22, {altitude: 3000, speed: 220, heading: 100})];
  const mid = positionAt(track, t0 + 60000);
  assert.equal(mid.state, 'interpolated');
  assert.ok(Math.abs(mid.longitude - 21) < 0.01);
  assert.ok(mid.latitude > 10, 'great circle bows towards the pole');
  assert.equal(mid.altitude, 2000);
  assert.equal(mid.speed, 210);
  assert.equal(mid.heading, 95);
  assert.match(positionLabel(mid), /interpolated/);
});

test('before the first report there is no position, after the last it holds and never extrapolates', () => {
  const track = [s(0, 1, 1, {speed: 300, heading: 45}), s(1, 1.1, 1.1, {speed: 300, heading: 45})];
  assert.equal(positionAt(track, t0 - 1).state, 'none');
  const later = positionAt(track, t0 + 10 * 60000);
  assert.equal(later.state, 'hold');
  assert.equal(later.latitude, 1.1);
  assert.equal(later.longitude, 1.1);
  assert.equal(later.sinceReportMs, 9 * 60000);
  assert.match(positionLabel(later), /Not extrapolated/);
  assert.equal(positionAt([], t0).state, 'none');
});

test('a gap is held at the earlier report, not bridged', () => {
  const track = [s(0, 0, 0), s(30, 5, 5)];
  const fix = positionAt(track, t0 + 15 * 60000);
  assert.equal(fix.state, 'gap');
  assert.equal(fix.latitude, 0);
  assert.equal(fix.gapMs, 30 * 60000);
  assert.match(positionLabel(fix), /not interpolated/);
  assert.equal(positionAt(track, t0 + 15 * 60000, {gapMs: 3600000}).state, 'interpolated');
});

test('unknown altitude, speed or heading stays unknown', () => {
  const track = [s(0, 0, 0, {altitude: null, heading: 10}), s(1, 0, 0.1, {altitude: 500, heading: null, speed: ''})];
  const mid = positionAt(track, t0 + 30000);
  assert.equal(mid.altitude, null);
  assert.equal(mid.heading, null);
  assert.equal(mid.speed, null);
  assert.equal(headingText(null), 'Unknown');
  assert.equal(headingText(359.6), '000°');
});

test('antimeridian: interpolation takes the short way and stays in range', () => {
  const track = [s(0, -17, 179.5, {heading: 350}), s(1, -17, -179.5, {heading: 10})];
  const mid = positionAt(track, t0 + 30000);
  assert.ok(Math.abs(Math.abs(mid.longitude) - 180) < 0.01, `got ${mid.longitude}`);
  assert.ok(mid.longitude >= -180 && mid.longitude <= 180);
  assert.equal(Math.round(mid.heading), 0, 'heading turns through north');
  assert.ok(haversineM(track[0], track[1]) < 120000);
});

test('poles: interpolation over the pole is finite and passes near it', () => {
  const p = slerpPosition({latitude: 89, longitude: 0}, {latitude: 89, longitude: 180}, 0.5);
  assert.ok(p.latitude > 89.99, `got ${p.latitude}`);
  assert.ok(Number.isFinite(p.longitude));
  const exact = slerpPosition({latitude: 90, longitude: 10}, {latitude: 90, longitude: 10}, 0.3);
  assert.equal(exact.latitude, 90);
});

test('bad reports are dropped, duplicates collapse, order is by time', () => {
  const list = cleanSamples([s(2, 1, 1), {latitude: null, longitude: 1, observedAt: t0}, s(1, 91, 0), s(0, 0, 0), s(0, 0.5, 0.5)]);
  assert.deepEqual(list.map((p) => p.observedAt), [t0, t0 + 120000]);
});

test('dwell: reported stationary is separated from no data', () => {
  const track = [];
  for (let m = 0; m <= 20; m += 2) track.push(s(m, 60, 25 + m * 0.000001, {speed: 0}));
  track.push(s(80, 60, 25, {speed: 0}));   // after a 60-minute silence, same place
  track.push(s(82, 60.5, 25.5));            // moving again
  const out = dwellSegments(track, {radiusM: 150, minMs: 10 * 60000});
  assert.equal(out[0].kind, 'stationary');
  assert.equal(out[0].start, t0);
  assert.equal(out[0].end, t0 + 20 * 60000);
  const gap = out.find((x) => x.kind === 'no-data');
  assert.deepEqual([gap.start, gap.end], [t0 + 20 * 60000, t0 + 80 * 60000]);
  assert.equal(out.filter((x) => x.kind === 'stationary').length, 1, 'a silence at the same place is not counted as stationary');
});

test('dwell: two reports either side of a gap are not a stop', () => {
  const out = dwellSegments([s(0, 0, 0), s(120, 0, 0)], {minMs: 60000});
  assert.deepEqual(out.map((x) => x.kind), ['no-data']);
});

test('graph series breaks at gaps and keeps unknown values null', () => {
  const series = graphSeries([s(0, 0, 0, {altitude: 100}), s(1, 0, 0, {altitude: null}), s(40, 0, 0, {altitude: 300})], 'altitude', {gapMs: GAP_MS});
  assert.deepEqual(series.points.map((p) => p.v), [100, null, null, 300]);
  assert.equal(series.known, 2);
  const d = linePath(series, {width: 100, height: 50});
  assert.equal((d.match(/M/g) || []).length, 2, 'the line restarts after the gap');
  assert.ok(!d.includes('L'), 'no segment is drawn across the gap');
});
