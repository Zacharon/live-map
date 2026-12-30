// Offline tests for the Space desk: a civil catalog, element age,
// search, import bounds, the self-host refresh path and the desk itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile,unlink} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {solveTrack} from '../src/map/orbit.js';
import {
  CATALOG_PATH, CELESTRAK, ELEMENT_AGE, MAX_CATALOG_BYTES, MAX_IMPORT_OBJECTS, MILITARY_EXCLUSIONS, SOURCE,
  buildCatalog, celestrakUrl, coverageSummary, elementAge, epochMs, militaryReason, parseOmmCsv, readElementText,
  searchCatalog, validateCatalog, validateOmm,
} from '../src/map/orbit-catalog.js';
import {fetchGroup, readCurrentCatalog, refreshAllowed} from '../src/map/orbit-refresh.mjs';
import {createOrbitDesk} from '../src/map/orbit-desk.js';

const DAY = 86400000;
const CATALOG_FILE = new URL(`../${CATALOG_PATH}`, import.meta.url);
const ROW = {NORAD_CAT_ID: 123, OBJECT_NAME: 'TEST SAT', OBJECT_ID: '2025-001A', EPOCH: '2025-01-01T00:00:00Z', MEAN_MOTION: 15.5,
  ECCENTRICITY: .0008, INCLINATION: 51, RA_OF_ASC_NODE: 59, ARG_OF_PERICENTER: 16, MEAN_ANOMALY: 347, BSTAR: 0, MEAN_MOTION_DOT: 0, MEAN_MOTION_DDOT: 0};
const HEADER = 'OBJECT_NAME,OBJECT_ID,EPOCH,MEAN_MOTION,ECCENTRICITY,INCLINATION,RA_OF_ASC_NODE,ARG_OF_PERICENTER,MEAN_ANOMALY,EPHEMERIS_TYPE,CLASSIFICATION_TYPE,NORAD_CAT_ID,ELEMENT_SET_NO,REV_AT_EPOCH,BSTAR,MEAN_MOTION_DOT,MEAN_MOTION_DDOT';
const csvLine = (name, id, norad, epoch = '2026-12-12T05:12:51.619104') => `${name},${id},${epoch},15.32602695,.0001915,28.4744,302.1249,331.6827,28.3665,0,U,${norad},999,81589,.16999E-3,.5747E-4,0`;

// Deliberately synthetic orbital values for repeatable tests. No upstream snapshot required.
const retrievedAt='2026-12-12T13:00:00Z';
const element=(id,name,cospar)=>({...ROW,NORAD_CAT_ID:id,OBJECT_NAME:name,OBJECT_ID:cospar,EPOCH:'2026-12-12T05:00:00'});
const examples=Array.from({length:63},(_,i)=>element(80000+i,'TEST SAT '+i,'2026-001A'));
const RAW=buildCatalog([
  {group:'weather',retrievedAt,rows:[element(43013,'NOAA 20 (JPSS-1)','2017-073A'),element(28054,'Excluded','2003-048A'),element(41866,'GOES 16','2016-071A'),...examples.slice(0,31)]},
  {group:'science',retrievedAt,rows:[element(20580,'HST','1990-037B'),...examples.slice(31)]},
  {group:'iss',retrievedAt,rows:[element(25544,'ISS (ZARYA)','1998-067A')]},
]);
const CATALOG_TEXT=JSON.stringify(RAW);

test('a civil catalog is attributed, dated per request and free of military objects', () => {
  assert.ok(CATALOG_TEXT.length < MAX_CATALOG_BYTES);
  const catalog = validateCatalog(RAW);
  assert.ok(catalog.objects.length >= 50, 'a multi-satellite catalog, not one object');
  assert.equal(catalog.source.attribution, SOURCE.attribution);
  assert.match(catalog.source.attribution, /CelesTrak/);
  for (const request of catalog.requests) {
    assert.ok([celestrakUrl(request.group, 'csv'), celestrakUrl(request.group, 'json')].includes(request.url));
    assert.ok(Date.parse(request.retrievedAt) >= Date.parse(catalog.retrievedAt));
    assert.equal(catalog.objects.filter((o) => o.GROUP === request.group).length, request.count);
  }
  assert.ok(catalog.requests.some((r) => r.group === 'weather') && catalog.requests.some((r) => r.group === 'science'));
  const ids = new Set(catalog.objects.map((o) => o.NORAD_CAT_ID));
  for (const entry of MILITARY_EXCLUSIONS) assert.ok(!ids.has(entry.norad), `excluded ${entry.norad} is absent`);
  assert.ok(catalog.objects.every((o) => !militaryReason(o)));
  assert.ok(catalog.excluded.length > 0 && catalog.excluded.every((e) => e.reason.length > 5), 'exclusions are recorded with reasons');
  // Elements were current when retrieved: no epoch is further than the age limit from its download.
  for (const o of catalog.objects) {
    const retrieved = Date.parse(catalog.requests.find((r) => r.group === o.GROUP).retrievedAt);
    assert.ok(Math.abs(retrieved - epochMs(o.EPOCH)) <= ELEMENT_AGE.maxDays * DAY, o.OBJECT_NAME);
  }
});

test('every catalog object yields a finite one-minute track around its epoch', () => {
  for (const o of validateCatalog(RAW).objects) {
    const track = solveTrack(o);
    assert.equal(track.length, 91, o.OBJECT_NAME);
    assert.ok(Math.abs(track[45].observedAt - epochMs(o.EPOCH)) < 1000, o.OBJECT_NAME);
    assert.ok(track.every((p) => Math.abs(p.latitude) <= 90 && Math.abs(p.longitude) <= 180 && p.altitude > 0), o.OBJECT_NAME);
    assert.equal(track[1].observedAt - track[0].observedAt, 60000);
  }
});

test('ISS example stays historical and refuses orbital times past the age limit', () => {
  const points = solveTrack();
  assert.equal(new Date(points[45].observedAt).toISOString().slice(0, 10), '2019-06-05');
  assert.ok(points.every((p) => Math.abs(p.latitude) < 52 && p.altitude > 370000 && p.altitude < 440000));
  assert.throws(() => solveTrack(null, Date.UTC(2026, 11, 12)), /too old/);
  const centred = solveTrack(ROW, Date.UTC(2025, 0, 3, 6));
  assert.equal(centred[45].observedAt, Date.UTC(2025, 0, 3, 6));
  assert.throws(() => solveTrack(ROW, Date.UTC(2025, 2, 1)), /too old/);
});

test('element age separates fresh, dated, stale and refused, in both directions', () => {
  const epoch = '2026-12-12T12:00:00';
  const at = (days) => elementAge(epoch, epochMs(epoch) + days * DAY);
  assert.deepEqual([0, 2.9, -2.9].map((d) => at(d).state), ['fresh', 'fresh', 'fresh']);
  assert.equal(at(5).state, 'dated');
  assert.equal(at(-20).state, 'stale');
  assert.equal(at(31).state, 'refused');
  assert.match(at(0.25).label, /^Fresh elements · orbital time 6 h after epoch/);
  assert.match(at(-5).label, /5\.0 days before epoch/);
  assert.match(at(45).label, /beyond the 30-day limit/);
  assert.equal(elementAge('nonsense', Date.now()).state, 'refused');
});

test('search finds objects by name, NORAD ID, COSPAR ID and group, best matches first', () => {
  const objects = validateCatalog(RAW).objects;
  assert.equal(searchCatalog(objects, '').length, Math.min(60, objects.length));
  const noaa = searchCatalog(objects, 'noaa 20');
  assert.equal(noaa[0].NORAD_CAT_ID, 43013);
  assert.equal(searchCatalog(objects, '25544')[0].OBJECT_NAME, 'ISS (ZARYA)');
  assert.equal(searchCatalog(objects, '1990-037b')[0].OBJECT_NAME, 'HST');
  assert.ok(searchCatalog(objects, 'goes').every((o) => /GOES/.test(o.OBJECT_NAME)));
  assert.ok(searchCatalog(objects, 'science').length >= 30);
  assert.deepEqual(searchCatalog(objects, 'no such satellite'), []);
  assert.equal(searchCatalog(objects, 'a', 5).length, 5);
});

test('local import reads OMM JSON or quoted CSV and enforces bounds', () => {
  const [parsed] = readElementText(JSON.stringify(ROW));
  assert.equal(parsed.EPOCH, '2025-01-01T00:00:00');
  assert.equal(readElementText(JSON.stringify({...ROW, OBJECT_NAME: undefined, OBJECT_ID: undefined}))[0].NORAD_CAT_ID, 123, 'a row without a name or COSPAR ID');
  const csv = `${HEADER}\n${csvLine('"HINODE, (SOLAR-B)"', '2006-041A', 29479)}\r\n${csvLine('HST', '1990-037B', 20580)}\n`;
  const rows = readElementText(csv);
  assert.deepEqual(rows.map((r) => r.OBJECT_NAME), ['HINODE, (SOLAR-B)', 'HST']);
  assert.equal(rows[0].BSTAR, 0.00016999);
  assert.equal(validateOmm({...ROW, OBJECT_NAME: '<img src=x onerror=alert(1)>'}).OBJECT_NAME, 'img srcx onerroralert(1)');
  const bad = [[], Array(MAX_IMPORT_OBJECTS + 1).fill(ROW), {...ROW, INCLINATION: null}, {...ROW, ECCENTRICITY: 1},
    {...ROW, EPOCH: 'today'}, {...ROW, EPOCH: '1900-01-01T00:00:00'}, {...ROW, MEAN_ANOMALY: 400}, {...ROW, NORAD_CAT_ID: 0},
    {...ROW, MEAN_MOTION: 19}, {...ROW, BSTAR: 2}];
  for (const value of bad) assert.throws(() => readElementText(JSON.stringify(value)));
  assert.throws(() => parseOmmCsv('name,value\nx,1'), /OMM header/);
  assert.throws(() => parseOmmCsv(`${HEADER}\n"unclosed,1`), /Unclosed/);
  assert.throws(() => parseOmmCsv(`${HEADER}\nHST,1990-037B`), /wrong number/);
});

test('catalog building drops military objects, invalid rows and duplicates, and keeps provenance', () => {
  const rows = parseOmmCsv([HEADER, csvLine('HST', '1990-037B', 20580), csvLine('DMSP 5D-3 F16 (USA 172)', '2003-048A', 28054),
    csvLine('NEW SAT (USA 999)', '2026-001A', 99001), csvLine('BROKEN', 'x', 'abc'), csvLine('HST', '1990-037B', 20580)].join('\n'));
  const catalog = buildCatalog([
    {group: 'science', retrievedAt: '2026-12-12T22:20:55Z', rows},
    {group: 'iss', retrievedAt: '2026-12-12T22:21:05Z', format: 'json', rows: [{...ROW, NORAD_CAT_ID: 25544, OBJECT_NAME: 'ISS (ZARYA)', EPOCH: '2026-12-12T10:05:20'}]},
  ]);
  assert.deepEqual(catalog.objects.map((o) => o.NORAD_CAT_ID).sort(), [20580, 25544]);
  assert.deepEqual(catalog.excluded.map((e) => e.NORAD_CAT_ID), [28054, 99001]);
  assert.match(catalog.excluded[1].reason, /military designation/);
  assert.equal(catalog.rejected, 1);
  assert.equal(catalog.retrievedAt, '2026-12-12T22:20:55Z');
  assert.equal(catalog.requests[1].url, 'https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=json');
  assert.throws(() => buildCatalog([{group: 'active', retrievedAt: '2026-12-12T22:20:55Z', rows}]), /Unknown orbit group/);
  assert.throws(() => buildCatalog([{group: 'science', retrievedAt: 'yesterday', rows}]), /ISO/);
  assert.throws(() => buildCatalog([{group: 'science', retrievedAt: '2026-12-12T22:20:55Z', rows: []}]), /No usable/);
});

test('catalog validation refuses tampered provenance, excluded objects and duplicates', () => {
  const copy = () => structuredClone(RAW);
  const tampered = [
    (c) => { c.schema = 'other'; },
    (c) => { delete c.retrievedAt; },
    (c) => { c.requests[0].url = 'https://example.com/elements.json'; },
    (c) => { c.requests = []; },
    (c) => { c.requests[0].count++; },
    (c) => { c.requests.pop(); },
    (c) => { c.objects.push({...c.objects[0]}); },
    (c) => { c.objects[0] = {...c.objects[0], NORAD_CAT_ID: 28054, OBJECT_NAME: 'DMSP 5D-3 F16 (USA 172)'}; },
    (c) => { c.objects[0] = {...c.objects[0], GROUP: 'starlink'}; },
    (c) => { c.objects[0] = {...c.objects[0], ECCENTRICITY: 1.2}; },
  ];
  for (const change of tampered) {
    const c = copy();
    change(c);
    assert.throws(() => validateCatalog(c));
  }
});

test('coverage states counts, retrieval time, exclusions and incompleteness', () => {
  const catalog = validateCatalog(RAW);
  const text = coverageSummary(catalog, Date.parse(catalog.retrievedAt) + 3 * DAY);
  assert.match(text, new RegExp(`^${catalog.objects.length} civil objects \\(weather \\d+, science \\d+`));
  assert.match(text, /retrieved \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC, 3 days ago/);
  assert.match(text, /military-operated objects left out/);
  assert.match(text, /not a complete catalog$/);
});

test('refresh is gated to the CelesTrak update interval and uses fixed CSV queries', async (t) => {
  const file=join(tmpdir(),'live-map-test-catalog-'+randomUUID()+'.json');
  await writeFile(file,CATALOG_TEXT,{flag:'wx'});
  t.after(()=>unlink(file));
  const catalog = await readCurrentCatalog(file);
  const newest = Math.max(...catalog.requests.map((r) => Date.parse(r.retrievedAt)));
  assert.equal(refreshAllowed(catalog, newest + 60000).ok, false);
  assert.equal(refreshAllowed(catalog, newest + CELESTRAK.minIntervalMs).ok, true);
  assert.equal(refreshAllowed(null, 0).ok, true);
  assert.deepEqual(Object.keys(CELESTRAK.groups), ['weather', 'science', 'iss']);
  assert.equal(celestrakUrl('weather'), 'https://celestrak.org/NORAD/elements/gp.php?GROUP=weather&FORMAT=csv');
  assert.throws(() => celestrakUrl('__proto__'));
  assert.throws(() => celestrakUrl('weather', 'tle'));
});

test('refresh fetch stops on the first non-200, never follows redirects and caps the body', async () => {
  const calls = [];
  const fake = (response) => async (url, init) => { calls.push({url, init}); return response; };
  for (const status of [301, 403, 404, 503]) {
    calls.length = 0;
    await assert.rejects(fetchGroup('science', fake(new Response('blocked', {status, headers: status === 301 ? {location: 'https://celestrak.org/'} : {}}))), new RegExp(`HTTP ${status}.*without retry`));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].init.redirect, 'manual');
  }
  const big = new Response('x'.repeat(1048577), {status: 200});
  await assert.rejects(fetchGroup('science', fake(big)), /too large/);
  const ok = new Response(`${HEADER}\n${csvLine('HST', '1990-037B', 20580)}\n`, {status: 200, headers: {date: 'Sat, 12 Dec 2026 22:16:05 GMT'}});
  const result = await fetchGroup('science', fake(ok));
  assert.equal(calls.at(-1).url, 'https://celestrak.org/NORAD/elements/gp.php?GROUP=science&FORMAT=csv');
  assert.equal(result.retrievedAt, '2026-12-12T22:16:05Z');
  assert.equal(result.rows[0].NORAD_CAT_ID, '20580');
});

// A minimal DOM, enough to drive the real desk module without a browser.
class FakeNode {
  constructor(tag, text = '') {
    Object.assign(this, {tagName: tag.toUpperCase(), children: [], parent: null, dataset: {}, attributes: {}, style: {}, listeners: {}, hidden: false, disabled: false, ownText: text, value: ''});
  }
  set textContent(value) { this.children = []; this.ownText = String(value); }
  get textContent() { return this.ownText + this.children.map((c) => c.textContent).join(''); }
  append(...nodes) {
    for (const item of nodes) {
      const node = typeof item === 'string' ? new FakeNode('#text', item) : item;
      node.parent = this;
      this.children.push(node);
    }
  }
  replaceChildren(...nodes) { this.ownText = ''; this.children = []; this.append(...nodes); }
  insertSibling(offset, nodes) {
    const list = this.parent.children;
    const nodesIn = nodes.map((n) => Object.assign(n, {parent: this.parent}));
    list.splice(list.indexOf(this) + offset, 0, ...nodesIn);
  }
  before(...nodes) { this.insertSibling(0, nodes); }
  after(...nodes) { this.insertSibling(1, nodes); }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  fire(type, extra = {}) { for (const fn of this.listeners[type] || []) fn({preventDefault() {}, ...extra}); }
  all() { return this.children.flatMap((c) => [c, ...c.all()]); }
  matches(part) {
    const [, tag, attr, val] = /^(\w+)(?:\[(\w+)=(\w+)\])?$/.exec(part);
    return this.tagName === tag.toUpperCase() && (!attr || this[attr] === val);
  }
  querySelectorAll(selector) {
    const parts = selector.split(' ');
    let scope = [this];
    for (const part of parts) scope = scope.flatMap((n) => n.all()).filter((n) => n.matches(part));
    return [...new Set(scope)];
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}
class FakeSelect extends FakeNode {
  constructor() { super('select'); this.selected = null; }
  options() { return this.querySelectorAll('option'); }
  add(option) { this.append(option); }
  get value() { return (this.selected && this.options().includes(this.selected) ? this.selected : this.options()[0])?.value ?? ''; }
  set value(v) { this.selected = this.options().find((o) => o.value === v) || null; }
}

function makeDesk({fetchImpl}) {
  const panel = new FakeNode('section');
  const select = new FakeSelect();
  const slider = Object.assign(new FakeNode('input'), {type: 'range', value: '45'});
  const file = Object.assign(new FakeNode('input'), {type: 'file'});
  const details = new FakeNode('details');
  details.append(file);
  panel.append(new FakeNode('strong', 'Satellite ground track'), new FakeNode('p', 'old intro'), select, slider, new FakeNode('output'), details);
  globalThis.document = {
    querySelector: (s) => (s === '#orbitDesk' ? panel : null),
    createElement: (tag) => (tag === 'select' ? new FakeSelect() : new FakeNode(tag)),
  };
  globalThis.Option = class extends FakeNode { constructor(text, value) { super('option', text); this.value = value ?? text; } };
  const layerItems = [];
  globalThis.L = {
    layerGroup: () => ({addTo() { return this; }, remove() {}, clearLayers() { layerItems.length = 0; }}),
    polyline: (points, options) => ({addTo() { layerItems.push({points, options}); return this; }}),
    circleMarker: () => ({bindTooltip(text) { this.tip = text; return this; }, addTo() { layerItems.push(this); return this; }, setLatLng(ll) { this.ll = ll; }}),
  };
  const fetches = [];
  globalThis.fetch = async (url, init) => { fetches.push(String(url)); return fetchImpl(url, init); };
  const orbits = [];
  const toggle = createOrbitDesk({}, () => ({setOrbit: (track, index) => orbits.push(track ? {length: track.length, index} : null)}));
  const q = (selector) => panel.querySelector(selector);
  const byData = (key) => panel.all().find((n) => key in n.dataset);
  return {toggle, panel, select, slider, file, orbits, fetches, layerItems, q, byData};
}
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)); };
const localCatalog = async (url) => {
  assert.equal(String(url), CATALOG_FILE.href, 'the desk reads only the same-origin catalog file');
  return {ok: true, text: async () => CATALOG_TEXT};
};
const toInput = (ms) => new Date(ms).toISOString().slice(0, 16);

test('the desk opens on the ISS example, then searches, selects and dates a catalog satellite', async () => {
  const desk = makeDesk({fetchImpl: localCatalog});
  desk.toggle(true);
  await settle();
  const status = desk.q('output');
  assert.equal(desk.panel.hidden, false);
  assert.match(status.textContent, /^2019-06-05 .* UTC · estimate · \d+ km/);
  assert.match(desk.panel.querySelector('p').textContent, /Not live telemetry/);
  assert.equal(desk.fetches.length, 1);
  const coverage = desk.byData('orbitCoverage').textContent;
  assert.match(coverage, /civil objects .* not a complete catalog/);
  assert.match(coverage, /CelesTrak/);
  assert.ok(desk.select.querySelectorAll('optgroup').length === 1);

  const search = desk.byData('orbitSearch');
  search.value = 'noaa 20';
  search.fire('input');
  assert.ok(desk.select.options().some((o) => o.textContent.startsWith('NOAA 20 (JPSS-1)')));
  search.fire('keydown', {key: 'Enter'});
  await settle();
  const elements = desk.byData('orbitElements').textContent;
  assert.match(elements, /NOAA 20 \(JPSS-1\) · NORAD 43013 · elements epoch 2026-\d\d-\d\d/);
  assert.match(elements, /Fresh elements · orbital time 0 h after epoch/);
  assert.match(elements, /Weather group · CelesTrak GP data · retrieved/);
  assert.equal(desk.orbits.at(-1).length, 91);
  assert.equal(desk.slider.disabled, false);

  const epoch = epochMs(RAW.objects.find((o) => o.NORAD_CAT_ID === 43013).EPOCH);
  const time = desk.byData('orbitTime');
  time.value = toInput(epoch + 8 * DAY);
  time.fire('change');
  await settle();
  assert.match(desk.byData('orbitElements').textContent, /Dated elements · orbital time 8\.0 days after epoch/);
  assert.ok(desk.layerItems.some((item) => item.options?.dashArray === '2 7'), 'dated tracks are drawn differently');

  time.value = toInput(epoch + 40 * DAY);
  time.fire('change');
  await settle();
  assert.match(status.textContent, /^No track drawn/);
  assert.equal(desk.orbits.at(-1), null);
  assert.equal(desk.slider.disabled, true);

  desk.byData('orbitEpoch').fire('click');
  await settle();
  assert.match(desk.byData('orbitElements').textContent, /Fresh elements/);
  desk.toggle(false);
  assert.equal(desk.panel.hidden, true);
});

test('the desk keeps working when the catalog is missing, and imports a local file', async () => {
  const desk = makeDesk({fetchImpl: async () => ({ok: false, text: async () => ''})});
  desk.toggle(true);
  await settle();
  assert.match(desk.byData('orbitCoverage').textContent, /Civil catalog unavailable\. The ISS example and local files still work\./);
  assert.match(desk.q('output').textContent, /^2019-06-05/);
  desk.file.files = [{size: 300, text: async () => `${HEADER}\n${csvLine('HST', '1990-037B', 20580)}\n`}];
  desk.file.fire('change');
  await settle();
  assert.deepEqual(desk.select.querySelectorAll('optgroup').map((g) => g.label), ['Your file · 1 of 1']);
  assert.equal(desk.select.value, 'file:0');
  assert.match(desk.byData('orbitElements').textContent, /HST · NORAD 20580 .*Your local file · not checked against any source/);
  desk.file.files = [{size: 600000, text: async () => ''}];
  desk.file.fire('change');
  await settle();
  assert.match(desk.q('output').textContent, /valid OMM JSON or CSV file/);
  desk.toggle(false);
});

test('Enter uses a new search match even after another satellite was selected', async () => {
  const desk = makeDesk({fetchImpl: localCatalog});
  desk.toggle(true);
  await settle();
  const search = desk.byData('orbitSearch');
  for (const id of ['43013', '20580', '25544']) {
    search.value=id;
    search.fire('input');
    search.fire('keydown',{key:'Enter'});
    await settle();
    assert.equal(desk.select.value,'cat:'+id);
  }
  search.value='no such satellite';
  search.fire('input');
  search.fire('keydown',{key:'Enter'});
  assert.equal(desk.select.value,'cat:25544');
  desk.toggle(false);
});
