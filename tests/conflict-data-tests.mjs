// UCDP conflict layer: the reduction script, the snapshot files, the pack definitions and wording.
// No network: the script reads a trimmed real fixture, the pack reads the committed files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let importFetches = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async () => { importFetches += 1; throw new Error('network is off in this test'); };
const { parseCsv } = await import('../scripts/overlays/lib.mjs');
const { reduceRows, SPLITS, WINDOW } = await import('../scripts/overlays/fetch-ucdp.mjs');
const pack = await import('../src/overlays/packs/conflict.js');
const { collectDefinitions, normalizeCollection } = await import('../src/overlays/definitions.js');
const { CONFLICT_PACK, CONFLICT_FILES, CONFLICT_AS_OF, CONFLICT_WINDOW, expandConflict, featureOf, isApproximate, loadConflictRecords } = pack;

const fixture = parseCsv(readFileSync(path.join(root, 'tests/fixtures/conflict/ucdp-candidate-26.0.10-sample.csv'), 'utf8'));
const files = Object.fromEntries(Object.entries(CONFLICT_FILES).map(([key, rel]) => {
  const file = path.join(root, 'data/overlays', rel);
  return [key, { rel, body: JSON.parse(readFileSync(file, 'utf8')), bytes: statSync(file).size }];
}));
const fileFetch = async (url) => {
  const target = url instanceof URL ? url : new URL(url);
  assert.equal(target.protocol, 'file:', 'conflict data loads through a relative URL');
  return { ok: true, status: 200, json: async () => JSON.parse(readFileSync(fileURLToPath(target), 'utf8')) };
};

test('importing the script and the pack does no network work', () => {
  assert.equal(importFetches, 0);
});

test('reduceRows keeps published values, splits by place precision and copies no article text', () => {
  const all = reduceRows(fixture, { from: '2026-01-01', to: '2026-12-31' });
  assert.equal(all.rows.length, fixture.length);
  const located = reduceRows(fixture, { ...WINDOW, keep: SPLITS[0].keep });
  const approximate = reduceRows(fixture, { ...WINDOW, keep: SPLITS[1].keep });
  assert.equal(located.rows.length + approximate.rows.length, fixture.length);
  for (const row of located.rows) assert.ok(row[8] <= 2, 'located rows have where_prec 1 or 2');
  for (const row of approximate.rows) assert.ok(row[8] >= 3, 'approximate rows have where_prec 3 to 7');
  const body = { fields: ['id', 'name', 'type', 'date', 'dateEnd', 'datePrec', 'wherePrec', 'low', 'best', 'high', 'dyad', 'publishers', 'status', 'country', 'admin1', 'sourceCount'], ...all };
  const records = expandConflict(body);
  const first = records.find((r) => r.id === 'ucdp-644785');
  const source = fixture.find((r) => r.id === '644785');
  assert.equal(first.type, 'one-sided');
  assert.equal(first.date, source.date_start.slice(0, 10));
  assert.equal(first.best, Number(source.best));
  assert.equal(first.low, Number(source.low));
  assert.equal(first.high, Number(source.high));
  assert.equal(first.sideA, source.side_a);
  assert.equal(first.sideB, source.side_b);
  assert.equal(first.country, source.country);
  assert.deepEqual(first.publishers, [...new Set(source.source_office.split(';'))]);
  const text = JSON.stringify(all);
  assert.doesNotMatch(text, /source_article|headline/i);
});

test('reduceRows leaves out rows it cannot place or date, and never invents a value', () => {
  const broken = [{ ...fixture[0], id: '1', latitude: '' }, { ...fixture[0], id: '2', type_of_violence: '9' }, { ...fixture[0], id: '3', best: '', low: '', high: '' }];
  const out = reduceRows(broken, WINDOW);
  assert.equal(out.skipped, 2);
  assert.equal(out.rows.length, 1);
  const record = expandConflict({ fields: ['id', 'name', 'type', 'date', 'dateEnd', 'datePrec', 'wherePrec', 'low', 'best', 'high', 'dyad', 'publishers', 'status', 'country', 'admin1', 'sourceCount'], ...out })[0];
  assert.equal(record.best, null);
  assert.equal(featureOf(record).properties.type.includes('deaths not given'), true);
});

test('snapshot files: dated window, licence, attribution, size and shared date', () => {
  let total = 0;
  for (const { rel, body, bytes } of Object.values(files)) {
    total += bytes;
    assert.ok(bytes <= 2_000_000, `${rel} is ${bytes} bytes`);
    assert.equal(body.license.name, 'CC BY 4.0');
    assert.match(body.attribution, /UCDP/);
    assert.match(body.attribution, /Hegre/);
    assert.match(body.notes, /[Pp]rovisional/);
    assert.match(body.notes, /not live/);
    assert.equal(body.asOf, CONFLICT_AS_OF, `${rel} asOf matches the pack`);
    assert.equal(body.dateFrom, CONFLICT_WINDOW.from);
    assert.equal(body.dateTo, CONFLICT_WINDOW.to);
    assert.equal(body.sensitivity, 'sensitive');
    assert.equal(body.count, body.rows.length);
    for (const row of body.rows) {
      assert.ok(row[5] >= CONFLICT_WINDOW.from && row[5] <= CONFLICT_WINDOW.to, `${row[2]} date in window`);
      assert.ok(!/\.\d{4,}/.test(`${row[0]} ${row[1]}`), `${row[2]} rounded to 3 decimals`);
    }
  }
  assert.ok(total <= 3_000_000, `conflict data is ${total} bytes`);
  assert.ok(files.located.body.rows.every((row) => row[8] <= 2));
  assert.ok(files.approximate.body.rows.every((row) => row[8] >= 3));
});

test('definitions pass the engine, start off, are sensitive and never say live', () => {
  const { definitions, rejected } = collectDefinitions([CONFLICT_PACK]);
  assert.deepEqual(rejected, []);
  assert.equal(definitions.length, 2);
  for (const d of definitions) {
    assert.equal(d.sensitivity, 'sensitive');
    assert.equal(d.group, 'Security');
    assert.ok(d.static);
    assert.match(d.name, /provisional/i);
    assert.match(`${d.coverage} ${d.sensitiveNote}`, /not live/i);
    assert.doesNotMatch(`${d.name} ${d.coverage} ${d.description}`, /\b(?:live feed|real[- ]time|updated live)\b/i);
    assert.equal(d.source.license, 'CC BY 4.0');
    assert.ok(d.source.url.startsWith('https://ucdp.uu.se/'));
  }
  assert.notEqual(CONFLICT_PACK[0].color, CONFLICT_PACK[1].color, 'approximate events look different');
  assert.notEqual(CONFLICT_PACK[0].icon, CONFLICT_PACK[1].icon);
  assert.match(CONFLICT_PACK[1].coverage, /not where the event happened/);
});

test('a failed load is visible and does not poison the next try', async () => {
  globalThis.fetch = async () => ({ ok: false, status: 503 });
  try {
    const { definitions } = collectDefinitions([CONFLICT_PACK]);
    await assert.rejects(() => definitions[0].load({}), /HTTP 503/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('each layer loads its whole file through the engine normaliser, with precision in the text', async () => {
  globalThis.fetch = fileFetch;
  try {
    const { definitions } = collectDefinitions([CONFLICT_PACK]);
    for (const d of definitions) {
      const raw = CONFLICT_PACK.find((x) => x.id === d.id);
      const body = Object.values(files).find((f) => f.rel === raw.snapshot).body;
      const out = normalizeCollection(await d.load({ signal: new AbortController().signal }), d);
      assert.equal(out.invalid, 0);
      assert.equal(out.features.length, body.count);
      const sample = out.features[0].props;
      assert.match(sample.status, /^Place: .+\. Date: .+\. Provisional/);
      assert.ok(sample.observedAt && sample.country && sample.type);
    }
    const records = await loadConflictRecords();
    assert.equal(records.length, files.located.body.count + files.approximate.body.count);
    const country = records.find((r) => r.wherePrec === 6);
    assert.ok(country, 'country-level events are kept');
    assert.equal(isApproximate(country.wherePrec), true);
    assert.match(featureOf(country).properties.status, /country only/);
    assert.equal(isApproximate(1), false);
    assert.equal(isApproximate(2), false);
  } finally {
    globalThis.fetch = realFetch;
  }
});


test('a placeholder code is never shown as a party name, and a day is never shown as a clock time', async () => {
  const { conflictItem, isGenericName } = await import('../src/investigate/items.js');
  const { formatItemTime } = await import('../src/investigate/analysis.js');
  const [record] = expandConflict({ fields: ['id', 'name', 'type', 'date', 'wherePrec', 'dyad'], dyads: [['XXX750 - XXX750', 'XXX750', 'XXX750']], rows: [[1, 2, 'A1', 'Sample place', 'nonstate', '2026-10-28', 1, 0]] });
  assert.equal(record.dyad, 'parties not named by UCDP');
  const item = conflictItem(record);
  assert.doesNotMatch(JSON.stringify(item), /XXX/);
  assert.ok(item.entities.every((entity) => isGenericName(entity.name)), 'unnamed parties never link two events');
  assert.equal(formatItemTime(item), '2026-10-28');
});

test('abortable lets one caller stop waiting without cancelling the shared promise', async () => {
  const { abortable } = await import('../src/overlays/packs/_snapshot.js');
  const shared = new Promise((resolve) => setTimeout(() => resolve('data'), 20));
  const controller = new AbortController();
  const waiting = abortable(shared, controller.signal);
  controller.abort();
  await assert.rejects(waiting, { name: 'AbortError' });
  assert.equal(await abortable(shared, new AbortController().signal), 'data');
  await assert.rejects(abortable(shared, AbortSignal.abort()), { name: 'AbortError' });
});
