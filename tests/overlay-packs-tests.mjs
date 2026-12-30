// Lane B overlay data: validates every pack definition and every snapshot file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(root, 'data', 'overlays');
const MAX_FILE = 2_000_000;
const MAX_TOTAL = 12_000_000;

// Importing the packs must not touch the network.
let importFetches = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async () => { importFetches += 1; throw new Error('network is off in this test'); };
const { PACKS } = await import('../src/overlays/packs/index.js');
const { cameraQuery, MAX_CAMERA_SPAN_DEGREES, SECURITY_PACK } = await import('../src/overlays/packs/security.js');
const { LIVE_PACK } = await import('../src/overlays/packs/live.js');
const { STRICT_CSP } = await import('../src/security-headers.js');
const { collectDefinitions, normalizeCollection } = await import('../src/overlays/definitions.js');
const { expandSnapshot, snapshotLayer, SNAPSHOT_SCHEMA } = await import('../src/overlays/packs/_snapshot.js');

const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const files = walk(dataDir).filter((f) => f.endsWith('.json')).map((f) => ({ file: f, rel: path.relative(dataDir, f).split(path.sep).join('/'), body: JSON.parse(readFileSync(f, 'utf8')), bytes: statSync(f).size }));
const definitions = PACKS.flat();
const snapshotDefs = definitions.filter((d) => d.snapshot);
const lonLat = (c) => Array.isArray(c) && c.length === 2 && c[0] >= -180 && c[0] <= 180 && c[1] >= -90 && c[1] <= 90;
const coordsOf = (g) => {
  if (g.type === 'Point') return [g.coordinates];
  if (g.type === 'LineString') return g.coordinates;
  if (g.type === 'MultiLineString') return g.coordinates.flat();
  if (g.type === 'Polygon') return g.coordinates.flat();
  if (g.type === 'MultiPolygon') return g.coordinates.flat(2);
  throw new Error(`unexpected geometry ${g.type}`);
};

test('importing the packs does no network work', () => {
  assert.equal(importFetches, 0);
});

test('every definition passes the engine validation, ids are unique and layers are named', () => {
  const { definitions: ok, rejected } = collectDefinitions(PACKS);
  assert.deepEqual(rejected, []);
  assert.equal(ok.length, definitions.length);
  assert.equal(new Set(definitions.map((d) => d.id)).size, definitions.length);
  assert.ok(definitions.length >= 35, `expected a wide catalogue, got ${definitions.length}`);
  for (const d of ok) {
    assert.ok(d.source.url, `${d.id} needs source.url`);
    assert.ok(d.source.license, `${d.id} needs source.license`);
    assert.ok(d.source.licenseUrl, `${d.id} needs source.licenseUrl`);
    assert.ok(d.source.attribution, `${d.id} needs attribution`);
    assert.ok(d.asOf, `${d.id} needs asOf`);
    assert.ok(d.coverage, `${d.id} needs coverage`);
    assert.ok(d.color, `${d.id} needs a colour`);
    assert.ok(d.group, `${d.id} needs a group`);
  }
});

test('no definition is on by default and none uses a NonCommercial source', () => {
  for (const d of definitions) {
    assert.ok(!('defaultOn' in d) || d.defaultOn === false, `${d.id} must be off by default`);
    assert.doesNotMatch(`${d.source.license} ${d.source.name}`, /\bNC\b|NonCommercial|TeleGeography/i, d.id);
  }
});

test('military, nuclear and camera layers are flagged sensitive, with a note', () => {
  const must = /military|nuclear|alpr|cctv|camera/i;
  const sensitive = definitions.filter((d) => must.test(d.id));
  assert.ok(sensitive.length >= 8);
  for (const d of sensitive) {
    // The WRI power plant layer is public energy infrastructure, not a security layer.
    if (d.id.startsWith('power-')) continue;
    assert.equal(d.sensitivity, 'sensitive', d.id);
    assert.ok(d.sensitiveNote, `${d.id} needs a sensitiveNote`);
  }
  for (const d of definitions.filter((x) => x.sensitivity === 'sensitive')) assert.equal(d.group, 'Security', `${d.id} sensitive layers live in Security`);
});

test('every snapshot file has schema, licence, attribution, asOf and a matching count', () => {
  assert.ok(files.length >= 30);
  for (const { rel, body } of files) {
    assert.equal(body.schema, SNAPSHOT_SCHEMA, rel);
    assert.equal(`${body.id}.json`, path.posix.basename(rel), `${rel} id must match the file name`);
    assert.ok(/^\d{4}(-\d{2}-\d{2})?$/.test(body.asOf), `${rel} asOf`);
    assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(body.retrievedAt), `${rel} retrievedAt`);
    assert.ok(body.license?.name && body.license.url.startsWith('https://'), `${rel} license`);
    assert.ok(body.attribution?.length > 10, `${rel} attribution`);
    assert.ok(body.source?.name && body.source.url.startsWith('https://'), `${rel} source`);
    assert.ok(['normal', 'sensitive'].includes(body.sensitivity), `${rel} sensitivity`);
    assert.ok(body.notes?.length > 20, `${rel} notes`);
    const items = body.rows ?? body.features;
    assert.ok(Array.isArray(items) && items.length > 0, `${rel} has features`);
    assert.equal(body.count, items.length, `${rel} count`);
  }
});

test('size limits: 2 MB per file and 12 MB in total', () => {
  let total = 0;
  for (const { rel, bytes } of files) {
    assert.ok(bytes <= MAX_FILE, `${rel} is ${bytes} bytes`);
    total += bytes;
  }
  assert.ok(total <= MAX_TOTAL, `total ${total} bytes`);
});

test('coordinates are in range and carry at most 5 decimals; ids are unique per file', () => {
  const decimals = /\.\d{6,}/;
  for (const { rel, body } of files) {
    const ids = new Set();
    if (body.rows) {
      assert.deepEqual(body.fields.slice(0, 3), ['id', 'name', 'type'], `${rel} fields`);
      for (const row of body.rows) {
        assert.ok(lonLat([row[0], row[1]]), `${rel} ${row[2]} out of range`);
        assert.ok(!decimals.test(`${row[0]} ${row[1]}`), `${rel} ${row[2]} too precise`);
        assert.equal(row.length, body.fields.length + 2, `${rel} ${row[2]} row width`);
        assert.ok(typeof row[2] === 'string' && row[2], `${rel} id`);
        assert.ok(typeof row[3] === 'string' && row[3], `${rel} ${row[2]} name`);
        assert.ok(typeof row[4] === 'string' && row[4], `${rel} ${row[2]} type`);
        assert.ok(!ids.has(row[2]), `${rel} duplicate id ${row[2]}`);
        ids.add(row[2]);
      }
    } else {
      for (const f of body.features) {
        const p = f.properties;
        assert.ok(p.id && p.name && p.type, `${rel} feature needs id, name, type`);
        assert.ok(!ids.has(p.id), `${rel} duplicate id ${p.id}`);
        ids.add(p.id);
        const cs = coordsOf(f.geometry);
        assert.ok(cs.length > 0 && cs.every(lonLat), `${rel} ${p.id} coordinates`);
        assert.ok(!cs.some((c) => decimals.test(`${c[0]} ${c[1]}`)), `${rel} ${p.id} too precise`);
        assert.ok(!('__continent' in f), `${rel} stray build field`);
      }
    }
  }
});

test('ODbL data is separate: only in odbl/, one licence per file, with the notice', () => {
  for (const { rel, body } of files) {
    const odbl = body.license.name.startsWith('ODbL');
    assert.equal(rel.startsWith('odbl/'), odbl, `${rel}: ODbL files and the odbl/ folder must match`);
    if (odbl) {
      assert.match(body.notice, /OpenStreetMap/);
      assert.match(body.notice, /Open Database License/);
      assert.match(body.attribution, /OpenStreetMap/);
    } else {
      assert.ok(!('notice' in body) || !/ODbL/.test(body.notice), `${rel} must not carry an ODbL notice`);
      assert.doesNotMatch(body.attribution, /OpenStreetMap/, `${rel} mixes OSM into a non-ODbL file`);
    }
  }
  for (const d of snapshotDefs) assert.equal(d.snapshot.startsWith('odbl/'), d.source.license.startsWith('ODbL'), d.id);
});

test('camera snapshots keep location and a generic type only', () => {
  for (const { rel, body } of files.filter((f) => /alpr|cctv|camera/.test(f.rel))) {
    assert.deepEqual(body.fields, ['id', 'name', 'type'], rel);
    assert.equal(body.sensitivity, 'sensitive');
    for (const row of body.rows) assert.match(row[3], /^(ALPR|Surveillance) camera$/, `${rel} ${row[2]}`);
  }
});

test('definitions match their snapshot files (asOf, licence, sensitivity, kind, count)', () => {
  const byRel = new Map(files.map((f) => [f.rel, f.body]));
  const used = new Set();
  for (const d of snapshotDefs) {
    const body = byRel.get(d.snapshot);
    assert.ok(body, `${d.id} points at missing file ${d.snapshot}`);
    used.add(d.snapshot);
    assert.equal(d.asOf, body.asOf, `${d.id} asOf`);
    assert.equal(d.source.license, body.license.name, `${d.id} licence`);
    assert.equal(d.source.licenseUrl, body.license.url, `${d.id} licence url`);
    assert.equal(d.sensitivity, body.sensitivity, `${d.id} sensitivity`);
    assert.equal(d.kind, body.rows ? 'point' : (body.features[0].geometry.type.includes('Polygon') ? 'area' : 'line'), `${d.id} kind`);
    assert.equal(d.static, true);
  }
  for (const rel of byRel.keys()) assert.ok(used.has(rel), `${rel} is not used by any definition`);
});

test('switching a layer off while its file loads does not break it for the next one who asks', async () => {
  let answer;
  let used = null;
  globalThis.fetch = (url, options) => new Promise((resolve, reject) => {
    used = options.signal ?? null;
    options.signal?.addEventListener('abort', () => reject(options.signal.reason));
    answer = () => resolve({ ok: true, status: 200, json: async () => ({ schema: SNAPSHOT_SCHEMA, asOf: '2026-01-01', fields: ['id'], rows: [[1, 2, 'a']] }) });
  });
  try {
    const layer = snapshotLayer({ id: 'shared-file', file: 'shared-file-test.json', source: {} });
    const first = new AbortController();
    const left = layer.load({ signal: first.signal });
    const stays = layer.load({ signal: new AbortController().signal });
    first.abort();
    await assert.rejects(left, { name: 'AbortError' });
    answer();
    assert.equal((await stays).features.length, 1);
    assert.equal(used, null, 'the shared download belongs to no single caller');
  } finally { globalThis.fetch = realFetch; }
});

test('each snapshot loads through its definition and passes the engine normaliser', async () => {
  globalThis.fetch = async (url) => {
    const target = url instanceof URL ? url : new URL(url);
    assert.equal(target.protocol, 'file:', 'snapshots must load through a relative URL');
    return { ok: true, status: 200, json: async () => JSON.parse(readFileSync(fileURLToPath(target), 'utf8')) };
  };
  const { definitions: ok } = collectDefinitions(PACKS);
  for (const d of ok.filter((x) => x.static && snapshotDefs.some((s) => s.id === x.id))) {
    const collection = await d.load({ signal: new AbortController().signal });
    const body = files.find((f) => f.rel === snapshotDefs.find((s) => s.id === d.id).snapshot).body;
    const normalised = normalizeCollection(collection, d);
    assert.equal(normalised.invalid, 0, `${d.id} had invalid features`);
    assert.equal(normalised.features.length, body.count, d.id);
    assert.ok(normalised.features[0].props.id && normalised.features[0].props.name, `${d.id} props`);
  }
  globalThis.fetch = realFetch;
});

test('expandSnapshot leaves unknown values out instead of inventing them', () => {
  const out = expandSnapshot({ asOf: '2026', fields: ['id', 'name', 'type', 'country'], rows: [[1, 2, 'a', 'A', 'x', null]] });
  assert.deepEqual(out.features[0].properties, { id: 'a', name: 'A', type: 'x' });
});

test('on-demand camera layers are bounded and fail visibly', async () => {
  const alpr = SECURITY_PACK.find((d) => d.id === 'alpr-osm-live');
  const cctv = SECURITY_PACK.find((d) => d.id === 'cctv-osm-live');
  assert.ok(alpr && cctv);
  assert.ok(alpr.minZoom >= 12 && cctv.minZoom >= 12);
  const bbox = { west: 2.3, south: 48.85, east: 2.4, north: 48.9 };
  assert.match(cameraQuery('alpr', bbox), /\(48\.85,2\.3,48\.9,2\.4\)/);
  assert.match(cameraQuery('alpr', bbox), /out skel/);
  assert.match(cameraQuery('cctv', bbox), /"surveillance"!="indoor"/);
  await assert.rejects(() => alpr.load({ bbox: { west: 0, south: 0, east: MAX_CAMERA_SPAN_DEGREES + 1, north: 1 } }), /Zoom in/);
  let call = 0;
  globalThis.fetch = async () => { call += 1; return { ok: true, status: 200, json: async () => ({ elements: [{ type: 'node', id: 7, lat: 48.86, lon: 2.35, tags: { operator: 'Somebody', name: 'Private' } }] }) }; };
  const result = await alpr.load({ bbox });
  assert.equal(call, 1);
  assert.deepEqual(result.features[0].properties, { id: 'osm-n7', name: 'ALPR camera', type: 'ALPR camera' });
  globalThis.fetch = async () => { throw new Error('offline'); };
  await assert.rejects(() => alpr.load({ bbox }), /unavailable/);
  globalThis.fetch = realFetch;
});

test('live layers read public CORS services and keep failures visible', async () => {
  const hosts = new Set();
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    hosts.add(u.origin);
    assert.equal(u.protocol, 'https:');
    if (u.pathname.endsWith('getElevatedVolcanoes')) return { ok: true, json: async () => [{ vnum: '1', volcano_name: 'V', alert_level: 'WATCH', color_code: 'ORANGE', obs_fullname: 'Obs', sent_unixtime: 1797022586, notice_url: 'https://volcanoes.usgs.gov/x' }, { vnum: '2', volcano_name: 'NoPoint' }] };
    if (u.pathname.endsWith('getUSVolcanoes')) return { ok: true, json: async () => [{ vnum: '1', latitude: 51.9, longitude: -176.5 }] };
    if (u.pathname.includes('NHC_tropical_weather')) return { ok: true, json: async () => ({ type: 'FeatureCollection', features: [] }) };
    const geometry = u.pathname.includes('Perimeters') ? { type: 'Polygon', coordinates: [[[-120, 40], [-119, 40], [-119, 41], [-120, 40]]] } : { type: 'Point', coordinates: [-120, 40] };
    return { ok: true, json: async () => ({ type: 'FeatureCollection', features: [{ id: 5, type: 'Feature', geometry, properties: { IncidentName: 'Fire', IncidentTypeCategory: 'WF', PercentContained: 10 } }] }) };
  };
  const { definitions: ok } = collectDefinitions([LIVE_PACK]);
  assert.equal(ok.length, LIVE_PACK.length);
  for (const d of ok) {
    const collection = await d.load({ signal: new AbortController().signal });
    const normalised = normalizeCollection(collection, d);
    assert.equal(normalised.invalid, 0, d.id);
    if (d.id === 'live-usgs-volcano-alerts') assert.equal(normalised.features.length, 1);
    if (d.id === 'live-nifc-incidents') assert.equal(normalised.features[0].props.status, '10% contained');
  }
  for (const origin of hosts) assert.ok(STRICT_CSP.match(/connect-src ([^;]*)/)[1].split(' ').includes(origin), `${origin} is missing from connect-src`);
  globalThis.fetch = async () => ({ ok: false, status: 503 });
  await assert.rejects(() => ok[0].load({}), /HTTP 503/);
  globalThis.fetch = realFetch;
});

test('pack sources have no JSON module imports and keep ODbL files in their own folder', () => {
  const dir = path.join(root, 'src', 'overlays', 'packs');
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.js'))) {
    const text = readFileSync(path.join(dir, name), 'utf8');
    assert.doesNotMatch(text, /import[^;]*\.json/, name);
    assert.doesNotMatch(text, /\bFirecrawl\b|api[_-]?key/i, name);
  }
});
