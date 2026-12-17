import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDocument, addKeyframe, moveKeyframe, removeKeyframe, updateKeyframe, sampleDocument, totalDuration, exportDocument, importDocument,
  presetDocument, introDocument, interpolatePose, ease, PRESETS, DIRECTOR_LIMITS,
} from '../src/motion/director.js';
import {zoomFromAltitude, altitudeFromZoom} from '../src/motion/camera-host.js';

const pose = (lat, lon, extra = {}) => ({lat, lon, alt: 100000, heading: 0, pitch: -45, ...extra});

test('record, reorder, retime and delete keyframes', () => {
  let doc = createDocument('Test');
  doc = addKeyframe(doc, pose(0, 0));
  doc = addKeyframe(doc, pose(10, 10, {duration: 2}));
  doc = addKeyframe(doc, pose(20, 20));
  const [a, b, c] = doc.keyframes.map((k) => k.id);
  doc = moveKeyframe(doc, c, -2);
  assert.deepEqual(doc.keyframes.map((k) => k.id), [c, a, b]);
  assert.equal(moveKeyframe(doc, c, -1), doc, 'moving past the start does nothing');
  doc = updateKeyframe(doc, a, {duration: 6, easing: 'linear'});
  assert.equal(totalDuration(doc), 4 + 6 + 2);
  assert.throws(() => updateKeyframe(doc, a, {duration: 999}), /duration/);
  doc = removeKeyframe(doc, b);
  assert.equal(doc.keyframes.length, 2);
});

test('sampling holds the first shot, then flies with easing', () => {
  const doc = createDocument('T', [pose(0, 0, {duration: 2}), pose(0, 10, {duration: 4, easing: 'linear'})]);
  assert.deepEqual(sampleDocument(doc, 1).pose.lon, 0);
  const mid = sampleDocument(doc, 4);
  assert.equal(mid.index, 1);
  assert.ok(Math.abs(mid.pose.lon - 5) < 1e-9);
  assert.ok(Math.abs(mid.pose.alt - 100000) < 1e-6, 'equal heights stay equal in log space');
  assert.equal(sampleDocument(doc, 99).done, true);
  assert.equal(ease('ease-in-out', 0.5), 0.5);
  assert.equal(ease('ease-in', 0), 0);
});

test('poses take the short way across the antimeridian and through north', () => {
  const p = interpolatePose(pose(0, 179, {heading: 350}), pose(0, -179, {heading: 10}), 0.5, 'linear');
  assert.ok(Math.abs(Math.abs(p.lon) - 180) < 1e-9, `got ${p.lon}`);
  assert.ok(p.heading < 1 || p.heading > 359);
  const preset = presetDocument('dateline');
  const across = sampleDocument(preset, preset.keyframes[0].duration + preset.keyframes[1].duration / 2).pose;
  assert.ok(Math.abs(across.lon) > 170, 'dateline preset does not fly the long way round');
});

test('poles: a preset can start and end at the poles', () => {
  const doc = presetDocument('pole-to-pole');
  for (let t = 0; t <= totalDuration(doc); t += 0.25) {
    const {pose: p} = sampleDocument(doc, t);
    assert.ok(Number.isFinite(p.lat) && p.lat >= -90 && p.lat <= 90);
  }
});

test('export and import round-trip; import refuses bad files', () => {
  const doc = presetDocument('straits');
  const back = importDocument(exportDocument(doc));
  assert.deepEqual(back.keyframes.map((k) => k.label), doc.keyframes.map((k) => k.label));
  assert.throws(() => importDocument('{'), /not valid JSON/);
  assert.throws(() => importDocument('{"schema":"other","keyframes":[]}'), /Not a Live Map/);
  assert.throws(() => importDocument(JSON.stringify({schema: 'live-map-director/1', keyframes: [{lat: 91, lon: 0, alt: 1000}]})), /latitude/);
  assert.throws(() => importDocument(JSON.stringify({schema: 'live-map-director/1', keyframes: [pose(0, 0, {easing: 'bounce'})]})), /easing/);
  assert.throws(() => importDocument(JSON.stringify({schema: 'live-map-director/1', keyframes: Array(DIRECTOR_LIMITS.keyframes + 1).fill(pose(0, 0))})), /At most/);
  assert.throws(() => importDocument(' '.repeat(DIRECTOR_LIMITS.bytes + 1)), /64 KB/);
  const odd = importDocument(JSON.stringify({schema: 'live-map-director/1', keyframes: [{...pose(0, 0), label: '<b>x</b>\u0007', id: '../../x'}]}));
  assert.equal(odd.keyframes[0].label, 'bx/b');
  assert.notEqual(odd.keyframes[0].id, '../../x');
});

test('presets and intro are valid and the intro is short', () => {
  for (const p of PRESETS) assert.ok(presetDocument(p.id).keyframes.length >= 2);
  const intro = introDocument(pose(48, 2));
  assert.ok(totalDuration(intro) <= 5);
  assert.equal(intro.keyframes.at(-1).lat, 48);
});

test('zoom and altitude conversions are inverse within range', () => {
  for (const z of [2, 6, 12]) assert.ok(Math.abs(zoomFromAltitude(altitudeFromZoom(z)) - z) < 1e-9);
});
