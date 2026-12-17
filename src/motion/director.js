// Director mode: camera keyframes, timing, easing, sampling and JSON exchange.
// Pure data logic. Applying a pose to Cesium or Leaflet lives in camera-host.js.
//
// The pose interpolation (shortest-arc longitude and heading, cubic in-out ease)
// is adapted from God's Eye View `src/director/timeline.js` cameraAtProgress and
// `src/director/camera.js` sampleCameraMove (MIT, rev
// e4f7698012d547885ca7a2f344e150b1a652bcae, see vendor/gods-eye-view/LICENSE).

import {shortestTurn, wrapLongitude} from './track-math.js';
import {plainText} from './text.js';

export const DIRECTOR_SCHEMA = 'live-map-director/1';
export const DIRECTOR_LIMITS = Object.freeze({keyframes: 40, bytes: 64 * 1024, minDuration: 0.5, maxDuration: 60, label: 60});
export const EASINGS = Object.freeze(['ease-in-out', 'linear', 'ease-in', 'ease-out']);
const MIN_ALT = 50;
const MAX_ALT = 40000000;

const EASE = {
  linear: (t) => t,
  'ease-in': (t) => t ** 3,
  'ease-out': (t) => 1 - (1 - t) ** 3,
  'ease-in-out': (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2),
};

export function ease(name, t) {
  const clamped = Math.max(0, Math.min(1, Number(t) || 0));
  return (EASE[name] || EASE['ease-in-out'])(clamped);
}

let counter = 0;
function newId() {
  counter = (counter + 1) % 1e6;
  return `kf-${Date.now().toString(36)}-${counter.toString(36)}`;
}

const num = (value, min, max) => (typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max);

/** Validates and normalizes one keyframe; throws with a readable reason. */
export function normalizeKeyframe(raw, index = 0) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`Keyframe ${index + 1} is not an object`);
  if (!num(raw.lat, -90, 90)) throw new Error(`Keyframe ${index + 1}: latitude must be -90 to 90`);
  if (!num(raw.lon, -180, 180)) throw new Error(`Keyframe ${index + 1}: longitude must be -180 to 180`);
  if (!num(raw.alt, MIN_ALT, MAX_ALT)) throw new Error(`Keyframe ${index + 1}: height must be ${MIN_ALT} m to ${MAX_ALT / 1000} km`);
  const heading = raw.heading ?? 0, pitch = raw.pitch ?? -60, roll = raw.roll ?? 0;
  if (!num(heading, -360, 720) || !num(pitch, -90, 0) || !num(roll, -180, 180)) throw new Error(`Keyframe ${index + 1}: heading, pitch or roll out of range`);
  const duration = raw.duration ?? 4;
  if (!num(duration, DIRECTOR_LIMITS.minDuration, DIRECTOR_LIMITS.maxDuration)) throw new Error(`Keyframe ${index + 1}: duration must be ${DIRECTOR_LIMITS.minDuration}–${DIRECTOR_LIMITS.maxDuration} s`);
  const easing = raw.easing ?? 'ease-in-out';
  if (!EASINGS.includes(easing)) throw new Error(`Keyframe ${index + 1}: unknown easing`);
  const label = plainText(raw.label ?? `Shot ${index + 1}`, DIRECTOR_LIMITS.label) || `Shot ${index + 1}`;
  const id = typeof raw.id === 'string' && /^[\w-]{1,40}$/.test(raw.id) ? raw.id : newId();
  return {id, label, lat: raw.lat, lon: raw.lon, alt: raw.alt, heading: ((heading % 360) + 360) % 360, pitch, roll, duration, easing};
}

export function createDocument(name = 'Untitled sequence', keyframes = []) {
  return {schema: DIRECTOR_SCHEMA, name: String(name).slice(0, 80), keyframes: keyframes.map(normalizeKeyframe)};
}

export function addKeyframe(doc, pose) {
  if (doc.keyframes.length >= DIRECTOR_LIMITS.keyframes) throw new Error(`At most ${DIRECTOR_LIMITS.keyframes} keyframes`);
  return {...doc, keyframes: [...doc.keyframes, normalizeKeyframe({...pose, id: undefined}, doc.keyframes.length)]};
}

export function moveKeyframe(doc, id, delta) {
  const list = [...doc.keyframes];
  const from = list.findIndex((k) => k.id === id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= list.length) return doc;
  const [item] = list.splice(from, 1);
  list.splice(to, 0, item);
  return {...doc, keyframes: list};
}

export function updateKeyframe(doc, id, patch) {
  return {...doc, keyframes: doc.keyframes.map((k, i) => (k.id === id ? normalizeKeyframe({...k, ...patch}, i) : k))};
}

export function removeKeyframe(doc, id) {
  return {...doc, keyframes: doc.keyframes.filter((k) => k.id !== id)};
}

/**
 * Total length. The first keyframe is the opening shot: the camera cuts to
 * it and holds for its duration. Each later keyframe's duration is the flight
 * into it from the previous one.
 */
export function totalDuration(doc) {
  return doc.keyframes.reduce((sum, k) => sum + k.duration, 0);
}

export function interpolatePose(from, to, t, easing = 'ease-in-out') {
  const e = ease(easing, t);
  const lerp = (a, b) => a + (b - a) * e;
  const turn = (a, b) => a + shortestTurn(a, b) * e;
  return {
    lat: lerp(from.lat, to.lat),
    lon: t >= 1 ? to.lon : wrapLongitude(turn(from.lon, to.lon)),
    // Height eases in log space so a flight from orbit to a street does not
    // spend most of its time far above the target.
    alt: Math.exp(lerp(Math.log(from.alt), Math.log(to.alt))),
    heading: ((turn(from.heading, to.heading) % 360) + 360) % 360,
    pitch: lerp(from.pitch, to.pitch),
    roll: turn(from.roll, to.roll),
  };
}

/** Pose at `elapsed` seconds, with the active keyframe index. */
export function sampleDocument(doc, elapsed) {
  const frames = doc.keyframes;
  if (!frames.length) return null;
  const total = totalDuration(doc);
  const time = Math.max(0, Math.min(total, Number(elapsed) || 0));
  if (time < frames[0].duration || frames.length === 1) return {pose: {...frames[0]}, index: 0, done: time >= total};
  let start = frames[0].duration;
  for (let i = 1; i < frames.length; i++) {
    const end = start + frames[i].duration;
    if (time <= end || i === frames.length - 1) {
      const t = (time - start) / frames[i].duration;
      return {pose: interpolatePose(frames[i - 1], frames[i], t, frames[i].easing), index: i, done: time >= total};
    }
    start = end;
  }
  return {pose: {...frames.at(-1)}, index: frames.length - 1, done: true};
}

export function exportDocument(doc) {
  return JSON.stringify({schema: DIRECTOR_SCHEMA, name: doc.name, keyframes: doc.keyframes.map(({id, label, lat, lon, alt, heading, pitch, roll, duration, easing}) => ({id, label, lat, lon, alt, heading, pitch, roll, duration, easing}))}, null, 2);
}

/** Parses an exported sequence. Bounded in bytes and keyframes; throws on anything else. */
export function importDocument(text) {
  const body = String(text ?? '');
  if (new TextEncoder().encode(body).length > DIRECTOR_LIMITS.bytes) throw new Error('Sequence file is larger than 64 KB');
  let raw;
  try { raw = JSON.parse(body); } catch { throw new Error('Sequence file is not valid JSON'); }
  if (!raw || raw.schema !== DIRECTOR_SCHEMA) throw new Error('Not a Live Map director sequence');
  if (!Array.isArray(raw.keyframes) || !raw.keyframes.length) throw new Error('Sequence has no keyframes');
  if (raw.keyframes.length > DIRECTOR_LIMITS.keyframes) throw new Error(`At most ${DIRECTOR_LIMITS.keyframes} keyframes`);
  return createDocument(typeof raw.name === 'string' ? raw.name : 'Imported sequence', raw.keyframes);
}

// Original presets written for Live Map. Places are public geography only.
export const PRESETS = Object.freeze([
  {id: 'straits', name: 'Three straits', keyframes: [
    {label: 'Gibraltar', lat: 35.95, lon: -5.6, alt: 220000, heading: 90, pitch: -50, duration: 3},
    {label: 'Suez', lat: 30.2, lon: 32.4, alt: 300000, heading: 160, pitch: -55, duration: 6},
    {label: 'Hormuz', lat: 26.5, lon: 56.3, alt: 260000, heading: 120, pitch: -50, duration: 6},
    {label: 'Malacca', lat: 2.5, lon: 101.3, alt: 400000, heading: 135, pitch: -55, duration: 7},
  ]},
  {id: 'pole-to-pole', name: 'Pole to pole', keyframes: [
    {label: 'North pole', lat: 89, lon: 0, alt: 6000000, heading: 180, pitch: -90, duration: 3},
    {label: 'Equator, Atlantic', lat: 0, lon: -25, alt: 9000000, heading: 180, pitch: -80, duration: 6},
    {label: 'South pole', lat: -89, lon: 0, alt: 6000000, heading: 180, pitch: -90, duration: 6},
  ]},
  {id: 'dateline', name: 'Across the date line', keyframes: [
    {label: 'Fiji', lat: -17.8, lon: 178, alt: 900000, heading: 90, pitch: -45, duration: 3},
    {label: 'Samoa', lat: -13.8, lon: -172, alt: 900000, heading: 90, pitch: -45, duration: 6, easing: 'linear'},
  ]},
]);

export function presetDocument(id) {
  const preset = PRESETS.find((p) => p.id === id);
  if (!preset) throw new Error('Unknown preset');
  return createDocument(preset.name, preset.keyframes);
}

/** Short intro: from a whole-Earth view down to `target`. Callers skip it under reduced motion. */
export function introDocument(target) {
  const to = normalizeKeyframe({...target, duration: 4, easing: 'ease-in-out', label: 'Your view'});
  return createDocument('Intro', [{label: 'Earth', lat: to.lat, lon: wrapLongitude(to.lon - 60), alt: 22000000, heading: 0, pitch: -90, duration: 0.5}, to]);
}
