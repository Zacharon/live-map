// Annotation model, boards, undo/redo and GeoJSON exchange. Pure data logic.
// An annotation is a GeoJSON Feature whose properties hold only the fields
// listed in PROPS. Circles are a Point with radiusM. Entities (a company, a
// person-free organisation, a port authority...) have no geometry and exist
// only to be linked.

import {plainText} from '../motion/text.js';

export const ANNOTATE_SCHEMA = 'live-map-annotate/1';
export const KINDS = Object.freeze(['point', 'line', 'polygon', 'circle', 'text', 'entity']);
export const LIMITS = Object.freeze({
  boards: 20, featuresPerBoard: 500, linksPerBoard: 800, positionsPerFeature: 5000, positionsPerBoard: 50000,
  importBytes: 1024 * 1024, storeBytes: 1024 * 1024, name: 120, note: 1000, history: 50, maxRadiusM: 5000000,
});
const COLOR = /^#[0-9a-f]{6}$/i;
const ID = /^[\w-]{1,48}$/;

let seq = 0;
export function newId(prefix = 'a') {
  seq = (seq + 1) % 1e6;
  return `${prefix}-${Date.now().toString(36)}-${seq.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

const cleanText = (value, max) => plainText(value, max, {keepLines: max > 200});

function position(p, path) {
  if (!Array.isArray(p) || p.length < 2 || p.length > 3) throw new Error(`${path}: a position needs longitude and latitude`);
  const [lon, lat] = p;
  if (typeof lon !== 'number' || typeof lat !== 'number' || !Number.isFinite(lon) || !Number.isFinite(lat)) throw new Error(`${path}: coordinates must be numbers`);
  if (Math.abs(lon) > 180 || Math.abs(lat) > 90) throw new Error(`${path}: coordinates out of range`);
  return [lon, lat];
}

function positions(list, path, min) {
  if (!Array.isArray(list) || list.length < min) throw new Error(`${path}: needs at least ${min} positions`);
  if (list.length > LIMITS.positionsPerFeature) throw new Error(`${path}: more than ${LIMITS.positionsPerFeature} positions`);
  return list.map((p, i) => position(p, `${path}[${i}]`));
}

/** Validates a geometry and returns a clean copy (null for entities). */
export function cleanGeometry(geometry, path = 'geometry') {
  if (geometry == null) return null;
  if (typeof geometry !== 'object' || Array.isArray(geometry)) throw new Error(`${path} must be an object`);
  switch (geometry.type) {
    case 'Point': return {type: 'Point', coordinates: position(geometry.coordinates, path)};
    case 'LineString': return {type: 'LineString', coordinates: positions(geometry.coordinates, path, 2)};
    case 'Polygon': {
      if (!Array.isArray(geometry.coordinates) || !geometry.coordinates.length || geometry.coordinates.length > 50) throw new Error(`${path}: a polygon needs 1–50 rings`);
      const rings = geometry.coordinates.map((ring, i) => {
        const clean = positions(ring, `${path} ring ${i + 1}`, 3);
        const [a, b] = [clean[0], clean.at(-1)];
        if (a[0] !== b[0] || a[1] !== b[1]) clean.push([...a]);
        if (clean.length < 4) throw new Error(`${path} ring ${i + 1}: needs at least 3 distinct positions`);
        return clean;
      });
      return {type: 'Polygon', coordinates: rings};
    }
    default: throw new Error(`${path}: ${String(geometry.type).slice(0, 30)} geometry is not supported (use Point, LineString or Polygon)`);
  }
}

export function countPositions(geometry) {
  if (!geometry) return 0;
  if (geometry.type === 'Point') return 1;
  if (geometry.type === 'LineString') return geometry.coordinates.length;
  return geometry.coordinates.reduce((n, ring) => n + ring.length, 0);
}

function kindFor(geometry, props) {
  if (!geometry) return 'entity';
  if (geometry.type === 'Point') {
    if (Number.isFinite(props.radiusM)) return 'circle';
    return props.kind === 'text' ? 'text' : 'point';
  }
  return geometry.type === 'LineString' ? 'line' : 'polygon';
}

/** Validates one feature into the annotation shape. Unknown properties are dropped. */
export function cleanFeature(raw, path = 'feature') {
  if (!raw || typeof raw !== 'object' || raw.type !== 'Feature') throw new Error(`${path} must be a GeoJSON Feature`);
  const geometry = cleanGeometry(raw.geometry, `${path}.geometry`);
  const props = raw.properties && typeof raw.properties === 'object' && !Array.isArray(raw.properties) ? raw.properties : {};
  const radius = props.radiusM;
  if (radius != null && (typeof radius !== 'number' || !(radius > 0) || radius > LIMITS.maxRadiusM)) throw new Error(`${path}: radiusM must be 0–${LIMITS.maxRadiusM} m`);
  if (radius != null && geometry?.type !== 'Point') throw new Error(`${path}: radiusM only applies to a Point`);
  const kind = kindFor(geometry, props);
  const name = cleanText(props.name ?? props.title, LIMITS.name);
  if (kind === 'entity' && !name) throw new Error(`${path}: an entity without geometry needs a name`);
  const id = typeof raw.id === 'string' && ID.test(raw.id) ? raw.id : typeof props.id === 'string' && ID.test(props.id) ? props.id : newId();
  const properties = {kind, name, note: cleanText(props.note ?? props.description, LIMITS.note), color: COLOR.test(props.color || '') ? props.color : '#ffb347'};
  if (kind === 'circle') properties.radiusM = radius;
  if (props.geofence === true && (kind === 'polygon' || kind === 'circle')) properties.geofence = true;
  return {type: 'Feature', id, geometry, properties};
}

function cleanLink(raw, ids, path) {
  if (!raw || typeof raw !== 'object') throw new Error(`${path} must be an object`);
  if (!ids.has(raw.fromId) || !ids.has(raw.toId) || raw.fromId === raw.toId) throw new Error(`${path}: must join two different annotations on the board`);
  return {id: typeof raw.id === 'string' && ID.test(raw.id) ? raw.id : newId('l'), fromId: raw.fromId, toId: raw.toId, label: cleanText(raw.label, 60) || 'linked to'};
}

/** Validates a whole board; throws on the first problem. */
export function cleanBoard(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('Board must be an object');
  const features = Array.isArray(raw.features) ? raw.features : [];
  if (features.length > LIMITS.featuresPerBoard) throw new Error(`A board holds at most ${LIMITS.featuresPerBoard} annotations`);
  const clean = features.map((f, i) => cleanFeature(f, `annotation ${i + 1}`));
  const total = clean.reduce((n, f) => n + countPositions(f.geometry), 0);
  if (total > LIMITS.positionsPerBoard) throw new Error(`A board holds at most ${LIMITS.positionsPerBoard} positions`);
  const ids = new Set();
  for (const f of clean) { while (ids.has(f.id)) f.id = newId(); ids.add(f.id); }
  const links = (Array.isArray(raw.links) ? raw.links : []).slice(0, LIMITS.linksPerBoard).map((l, i) => cleanLink(l, ids, `link ${i + 1}`));
  return {id: typeof raw.id === 'string' && ID.test(raw.id) ? raw.id : newId('b'), name: cleanText(raw.name, 60) || 'Board', features: clean, links, updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now()};
}

/** Parses GeoJSON text (FeatureCollection, Feature or bare geometry) with size limits. */
export function importGeoJson(text) {
  const body = String(text ?? '');
  if (new TextEncoder().encode(body).length > LIMITS.importBytes) throw new Error('File is larger than 1 MB');
  let raw;
  try { raw = JSON.parse(body); } catch { throw new Error('File is not valid JSON'); }
  let features;
  if (raw?.type === 'FeatureCollection') features = raw.features;
  else if (raw?.type === 'Feature') features = [raw];
  else if (['Point', 'LineString', 'Polygon'].includes(raw?.type)) features = [{type: 'Feature', geometry: raw, properties: {}}];
  else throw new Error('Expected a GeoJSON FeatureCollection, Feature or geometry');
  if (!Array.isArray(features) || !features.length) throw new Error('No features in the file');
  if (features.length > LIMITS.featuresPerBoard) throw new Error(`At most ${LIMITS.featuresPerBoard} features per import`);
  const clean = features.map((f, i) => cleanFeature(f, `feature ${i + 1}`));
  const total = clean.reduce((n, f) => n + countPositions(f.geometry), 0);
  if (total > LIMITS.positionsPerBoard) throw new Error(`At most ${LIMITS.positionsPerBoard} positions per import`);
  const links = Array.isArray(raw?.links) ? raw.links : [];
  return {features: clean, links};
}

export function exportGeoJson(board) {
  return JSON.stringify({
    type: 'FeatureCollection',
    name: board.name,
    note: 'Drawn in Live Map. Circles are Points with radiusM in metres. Entities have null geometry.',
    features: board.features,
    links: board.links,
  }, null, 1);
}

// ---------- Boards in storage ----------
export const BOARDS_KEY = 'liveMapAnnotateBoards';

export function emptyStore() {
  const board = {id: newId('b'), name: 'Board 1', features: [], links: [], updatedAt: Date.now()};
  return {schema: ANNOTATE_SCHEMA, activeId: board.id, boards: [board]};
}

export function loadBoards(storage) {
  try {
    const raw = JSON.parse(storage?.getItem(BOARDS_KEY) || 'null');
    if (!raw || raw.schema !== ANNOTATE_SCHEMA || !Array.isArray(raw.boards) || !raw.boards.length) return emptyStore();
    const boards = [];
    for (const b of raw.boards.slice(0, LIMITS.boards)) {
      try { boards.push(cleanBoard(b)); } catch { /* A damaged board is left out rather than loaded half-valid. */ }
    }
    if (!boards.length) return emptyStore();
    return {schema: ANNOTATE_SCHEMA, activeId: boards.some((b) => b.id === raw.activeId) ? raw.activeId : boards[0].id, boards};
  } catch {
    return emptyStore();
  }
}

/** Saves all boards; refuses (returns an error string) past the byte limit. */
export function saveBoards(storage, store) {
  const text = JSON.stringify(store);
  if (new TextEncoder().encode(text).length > LIMITS.storeBytes) return 'Boards are over 1 MB. Delete or export some annotations.';
  return storage?.setItem(BOARDS_KEY, text) === false ? 'This browser refused to save the boards.' : null;
}

/** Undo/redo over immutable board snapshots. */
export function createHistory(initial) {
  let past = [];
  let future = [];
  let present = initial;
  return {
    get: () => present,
    push(next) {
      past = [...past, present].slice(-LIMITS.history);
      future = [];
      present = next;
      return present;
    },
    undo() { if (!past.length) return null; future = [present, ...future]; present = past.at(-1); past = past.slice(0, -1); return present; },
    redo() { if (!future.length) return null; past = [...past, present]; present = future[0]; future = future.slice(1); return present; },
    reset(next) { past = []; future = []; present = next; },
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
  };
}
