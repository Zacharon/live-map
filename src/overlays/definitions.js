// Overlay definitions come from data packs. They are checked once here, so the panel and the renderers
// can trust their shape. A bad definition is reported and left out; it never breaks the other layers.
import { safeSourceUrl } from '../sources/source-url.js';
import { isLonLat, mercatorX, mercatorY, wrapLon } from './geo.js';

export const KINDS = Object.freeze(['raster', 'area', 'line', 'point']);
// Fixed draw order, bottom to top. Every renderer stacks by kind first, so kinds never clash.
export const KIND_ORDER = Object.freeze({ raster: 0, area: 1, line: 2, point: 3 });
export const ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
export const MAX_FEATURES_PER_LAYER = 60000;
const TEXT_LIMIT = 200;
const COLOR = /^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i;
const FEATURE_KEYS = ['id', 'name', 'type', 'operator', 'country', 'status', 'observedAt'];
const GEOMETRY_FOR_KIND = {
  point: ['Point', 'MultiPoint'],
  line: ['LineString', 'MultiLineString'],
  area: ['Polygon', 'MultiPolygon'],
};

export const SENSITIVE_NOTE = 'Off until you turn it on. It maps places some people consider sensitive, at the source\'s own precision only.';

export function text(value, limit = TEXT_LIMIT) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return '';
  // Control characters never reach the page.
  let clean = '';
  for (const char of value) clean += char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 ? ' ' : char;
  clean = clean.replace(/\s+/g, ' ').trim();
  return clean.length > limit ? clean.slice(0, limit - 1) + '…' : clean;
}

// Tile URL templates keep their {z}/{x}/{y} braces, which URL parsing would encode; check a filled copy.
export function safeTileTemplate(value) {
  if (typeof value !== 'string' || !/^https:\/\//i.test(value.trim())) return null;
  const template = value.trim();
  if (/[\s"'<>\\`]/.test(template)) return null;
  const filled = template.replace(/\{[a-z]+\}/gi, '0');
  const url = safeSourceUrl(filled);
  return url && url.startsWith('https:') ? template : null;
}

export function validateDefinition(raw) {
  const errors = [];
  if (!raw || typeof raw !== 'object') return { ok: false, errors: ['definition is not an object'] };
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!ID_PATTERN.test(id)) errors.push('id must be 1-64 letters, digits, dot, dash or underscore');
  if (!KINDS.includes(raw.kind)) errors.push(`kind must be one of ${KINDS.join(', ')}`);
  const name = text(raw.name, 80);
  if (!name) errors.push('name is required');
  const group = text(raw.group, 60) || 'Other';
  const raster = raw.kind === 'raster' ? safeTileTemplate(raw.tiles?.url) : null;
  if (raw.kind === 'raster' && !raster) errors.push('raster layers need an https tiles.url template');
  if (raw.kind !== 'raster' && typeof raw.load !== 'function') errors.push('load() is required');
  const source = raw.source && typeof raw.source === 'object' ? raw.source : {};
  const sourceName = text(source.name, 120);
  if (!sourceName) errors.push('source.name is required');
  if (errors.length) return { ok: false, id: id || null, errors };
  const minZoom = Number.isFinite(raw.minZoom) ? Math.max(0, Math.min(22, raw.minZoom)) : 0;
  return {
    ok: true,
    definition: Object.freeze({
      id,
      group,
      name,
      kind: raw.kind,
      color: COLOR.test(raw.color || '') ? raw.color : null,
      icon: text(raw.icon, 40).toLowerCase() || null,
      minZoom,
      coverage: text(raw.coverage, 240),
      asOf: text(raw.asOf, 40),
      sensitivity: raw.sensitivity === 'sensitive' ? 'sensitive' : 'normal',
      sensitiveNote: text(raw.sensitiveNote, 200),
      description: text(raw.description, 240),
      static: raw.static === true,
      source: Object.freeze({
        name: sourceName,
        url: safeSourceUrl(source.url),
        license: text(source.license, 80),
        licenseUrl: safeSourceUrl(source.licenseUrl),
        attribution: text(source.attribution, 200),
      }),
      tiles: raster ? Object.freeze({
        url: raster,
        maxNativeZoom: Number.isFinite(raw.tiles.maxNativeZoom) ? raw.tiles.maxNativeZoom : 18,
        minNativeZoom: Number.isFinite(raw.tiles.minNativeZoom) ? raw.tiles.minNativeZoom : 0,
        tileSize: raw.tiles.tileSize === 512 ? 512 : 256,
        subdomains: typeof raw.tiles.subdomains === 'string' && /^[a-z0-9]{1,8}$/i.test(raw.tiles.subdomains) ? raw.tiles.subdomains : 'abc',
      }) : null,
      load: raw.kind !== 'raster' && typeof raw.load === 'function' ? raw.load : null,
    }),
  };
}

// Packs arrive as arrays of definitions. Later duplicates of an id are refused, not merged.
export function collectDefinitions(packs = []) {
  const definitions = [];
  const rejected = [];
  const seen = new Set();
  const lists = Array.isArray(packs) ? packs : [];
  for (const pack of lists) {
    for (const raw of Array.isArray(pack) ? pack : []) {
      const result = validateDefinition(raw);
      if (!result.ok) { rejected.push({ id: result.id || null, errors: result.errors }); continue; }
      if (seen.has(result.definition.id)) { rejected.push({ id: result.definition.id, errors: ['duplicate id'] }); continue; }
      seen.add(result.definition.id);
      definitions.push(result.definition);
    }
  }
  return { definitions, rejected };
}

// Group order follows first appearance; layers keep pack order inside a group.
export function groupDefinitions(definitions) {
  const groups = new Map();
  for (const definition of definitions) {
    if (!groups.has(definition.group)) groups.set(definition.group, []);
    groups.get(definition.group).push(definition);
  }
  return [...groups].map(([name, layers]) => ({ name, layers }));
}

// Stable rank used to stack layers of the same kind: kind first, then catalogue order.
export function stackOrder(definitions) {
  return [...definitions].map((definition, index) => ({ definition, index }))
    .sort((a, b) => KIND_ORDER[a.definition.kind] - KIND_ORDER[b.definition.kind] || a.index - b.index)
    .map(({ definition }) => definition.id);
}

export function matchesQuery(definition, query) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const haystack = [definition.name, definition.group, definition.kind, definition.source.name, definition.description, definition.coverage]
    .join(' ').toLowerCase();
  return words.every((word) => haystack.includes(word));
}

function featureProps(properties) {
  const props = {};
  const source = properties && typeof properties === 'object' ? properties : {};
  for (const key of FEATURE_KEYS) {
    const value = text(source[key]);
    if (value) props[key] = value;
  }
  const url = safeSourceUrl(source.sourceUrl);
  if (url) props.sourceUrl = url;
  return props;
}

function validRing(ring) {
  return Array.isArray(ring) && ring.length >= 4 && ring.every(isLonLat);
}

function cleanGeometry(geometry, kind) {
  if (!geometry || !GEOMETRY_FOR_KIND[kind]?.includes(geometry.type)) return null;
  const c = geometry.coordinates;
  switch (geometry.type) {
    case 'Point': return isLonLat(c) ? { type: 'Point', coordinates: [wrapLon(c[0]), c[1]] } : null;
    case 'MultiPoint': {
      const points = Array.isArray(c) ? c.filter(isLonLat).map((p) => [wrapLon(p[0]), p[1]]) : [];
      return points.length ? { type: 'MultiPoint', coordinates: points } : null;
    }
    case 'LineString': return Array.isArray(c) && c.length >= 2 && c.every(isLonLat) ? { type: 'LineString', coordinates: c } : null;
    case 'MultiLineString': {
      const lines = Array.isArray(c) ? c.filter((line) => Array.isArray(line) && line.length >= 2 && line.every(isLonLat)) : [];
      return lines.length ? { type: 'MultiLineString', coordinates: lines } : null;
    }
    case 'Polygon': return Array.isArray(c) && c.length && c.every(validRing) ? { type: 'Polygon', coordinates: c } : null;
    case 'MultiPolygon': {
      const polygons = Array.isArray(c) ? c.filter((polygon) => Array.isArray(polygon) && polygon.length && polygon.every(validRing)) : [];
      return polygons.length ? { type: 'MultiPolygon', coordinates: polygons } : null;
    }
    default: return null;
  }
}

// Checks a loader's FeatureCollection against the layer's kind. Points are also packed into typed
// arrays so 35,000 of them can be culled and projected without touching the objects again.
export function normalizeCollection(collection, definition, limit = MAX_FEATURES_PER_LAYER) {
  const input = collection && collection.type === 'FeatureCollection' && Array.isArray(collection.features) ? collection.features : null;
  if (!input) throw new Error('The source did not return a feature collection');
  const features = [];
  let invalid = 0;
  let truncated = 0;
  for (let index = 0; index < input.length; index += 1) {
    const raw = input[index];
    const geometry = cleanGeometry(raw?.geometry, definition.kind);
    if (!geometry) { invalid += 1; continue; }
    if (features.length >= limit) { truncated += 1; continue; }
    const props = featureProps(raw.properties);
    // A feature without an id keeps none; the engine's own key is never shown as the source's id.
    if (!props.id && (typeof raw.id === 'string' || typeof raw.id === 'number')) props.id = text(raw.id);
    features.push({ key: `${definition.id}:${features.length}`, props, geometry });
  }
  const asOf = text(collection.asOf || collection.metadata?.asOf, 40);
  const result = { features, invalid, truncated, asOf, points: null };
  if (definition.kind === 'point') result.points = packPoints(features);
  return result;
}

export function packPoints(features) {
  let count = 0;
  for (const feature of features) count += feature.geometry.type === 'Point' ? 1 : feature.geometry.coordinates.length;
  const lon = new Float64Array(count);
  const lat = new Float64Array(count);
  const mx = new Float64Array(count);
  const my = new Float64Array(count);
  const owner = new Uint32Array(count);
  let cursor = 0;
  features.forEach((feature, index) => {
    const list = feature.geometry.type === 'Point' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
    for (const [x, y] of list) {
      lon[cursor] = x;
      lat[cursor] = y;
      mx[cursor] = mercatorX(x);
      my[cursor] = mercatorY(y);
      owner[cursor] = index;
      cursor += 1;
    }
  });
  return { count, lon, lat, mx, my, owner };
}
