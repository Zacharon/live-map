// Investigation items, selection, counts, timeline brush and the country brief. Pure functions only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { conflictItem, contactItem, featureItem, inBbox, itemsFromOverlays, itemsFromState, normalizeBbox, plain, reportItem, selectInBbox, wrapLongitudes } from '../src/investigate/items.js';
import { applyFilters, deathTotals, facetCounts, facetValue, formatTime, inRange, NOT_RATED, sortItems, timeBins, timeExtent } from '../src/investigate/analysis.js';
import { buildBrief, briefText, knownCountries } from '../src/investigate/brief.js';
import { nudgeRange } from '../src/investigate/timeline.js';

const T0 = Date.parse('2026-12-10T00:00:00Z');
const H = 3600e3;
const report = (id, extra = {}) => ({ id, title: `Report ${id}`, lat: 10, lon: 20, severity: 'high', source: 'Feed A', sourceUrl: `https://example.org/${id}`, occurredAt: T0, countryName: 'Chad', typeLabel: 'Flood', domain: 'natural-disaster', ...extra });
const conflict = (id, extra = {}) => ({ id, lon: 20.01, lat: 10.01, place: 'Town', type: 'state-based', date: '2026-10-01', dateEnd: '2026-10-01', datePrec: 1, wherePrec: 1, low: 1, best: 2, high: 5, dyad: 'Government of X - Group Y', sideA: 'Government of X', sideB: 'Group Y', publishers: ['Wire'], status: 'Clear', country: 'Chad', admin1: 'Province', sourceCount: 1, ...extra });

test('report items keep what the source gave and drop what it did not', () => {
  const item = reportItem(report('a', { countryName: 'Multiple/unknown', severity: 'weird', sourceUrl: 'javascript:alert(1)' }));
  assert.equal(item.uid, 'report:a');
  assert.equal(item.country, '');
  assert.equal(item.severity, 'unknown');
  assert.equal(item.sourceUrl, '');
  const unmapped = reportItem(report('b', { geographic: false }));
  assert.equal(unmapped.lat, null);
  assert.equal(inBbox(unmapped, { west: -180, south: -90, east: 180, north: 90 }), false);
});

test('contacts never carry owner or operator names', () => {
  const item = contactItem({ id: 'aircraft:abc', latitude: 1, longitude: 2, observedAt: T0, objectType: 'aircraft', displayName: 'CALL1', owner: 'Private Person', operator: 'Somebody', identifiers: { callsign: 'CALL1' }, providerMetadata: { owner: 'X' } });
  assert.equal(item.title, 'CALL1');
  assert.doesNotMatch(JSON.stringify(item), /Private Person|Somebody/);
  assert.deepEqual(item.entities, []);
  assert.equal(contactItem({ id: 'x', latitude: 'nope', longitude: 2 }), null);
});

test('plain text strips control characters and caps length', () => {
  assert.equal(plain('a\u0000b\nc  d'), 'a b c d');
  assert.equal(plain('x'.repeat(400)).length, 300);
  assert.equal(plain({}), '');
});

test('conflict items keep precision, parties as published and fatality estimates', () => {
  const exact = conflictItem(conflict('ucdp-1'));
  assert.equal(exact.precision.approximate, false);
  assert.deepEqual(exact.entities.map((e) => e.name), ['Government of X', 'Group Y']);
  assert.equal(exact.severity, null, 'conflict events are not given an invented severity');
  const near = conflictItem(conflict('ucdp-2', { wherePrec: 2 }));
  assert.equal(near.precision.radiusKm, 25);
  const province = conflictItem(conflict('ucdp-3', { wherePrec: 4 }));
  assert.equal(province.precision.approximate, true);
  assert.match(province.precision.label, /province only/);
  assert.equal(facetValue(exact, 'severity'), NOT_RATED);
});

test('overlay features come from layers that are on, never from conflict layers twice', () => {
  const store = { records: () => [
    { on: true, definition: { id: 'refineries', name: 'Refineries', source: { name: 'Wikidata' } }, data: { features: [{ key: 'refineries:0', props: { id: 'Q1', name: 'Refinery', type: 'refinery', operator: 'Co', country: 'Chad' }, geometry: { type: 'Point', coordinates: [20, 10] } }] } },
    { on: false, definition: { id: 'dams', name: 'Dams', source: { name: 'Wikidata' } }, data: { features: [{ key: 'dams:0', props: { id: 'Q2', name: 'Dam' }, geometry: { type: 'Point', coordinates: [20, 10] } }] } },
    { on: true, definition: { id: 'conflict-ucdp-located', name: 'C', source: { name: 'UCDP' } }, data: { features: [{ key: 'c:0', props: { id: 'ucdp-1' }, geometry: { type: 'Point', coordinates: [20, 10] } }] } },
    { on: true, definition: { id: 'countries', name: 'Countries', source: { name: 'NE' } }, data: { features: [{ key: 'countries:0', props: { id: 'TD', name: 'Chad' }, geometry: { type: 'Polygon', coordinates: [[[19, 9], [21, 9], [21, 11], [19, 9]]] } }] } },
  ] };
  const items = itemsFromOverlays(store);
  assert.deepEqual(items.map((i) => i.uid), ['feature:refineries:Q1', 'feature:countries:TD']);
  assert.deepEqual(items[0].entities, [{ name: 'Co', role: 'operator as published' }]);
  assert.equal(items[1].precision.approximate, true, 'a shape is marked at its middle, not exactly');
  assert.equal(featureItem({ props: {}, geometry: { type: 'Point', coordinates: [500, 1] } }, { id: 'x', source: {} }), null);
});

test('box selection handles the antimeridian and refuses bad boxes', () => {
  const items = [reportItem(report('east', { lon: 179 })), reportItem(report('west', { lon: -179 })), reportItem(report('mid', { lon: 0 }))];
  const across = selectInBbox(items, { west: 170, south: 0, east: -170, north: 20 });
  assert.deepEqual(across.map((i) => i.id), ['east', 'west']);
  assert.equal(normalizeBbox({ west: 0, south: 10, east: 1, north: 5 }), null);
  assert.equal(normalizeBbox({ west: 'a', south: 0, east: 1, north: 5 }), null);
  assert.deepEqual(selectInBbox(items, { west: -10, south: 0, east: 10, north: 20 }, ['contact']), []);
});

test('facet counts, filters and the time brush agree with each other', () => {
  const items = [
    reportItem(report('1', { occurredAt: T0 })),
    reportItem(report('2', { occurredAt: T0 + 5 * H, source: 'Feed B', severity: 'low' })),
    reportItem(report('3', { occurredAt: null })),
    conflictItem(conflict('ucdp-9', { date: '2026-12-10', dateEnd: '2026-12-12' })),
  ];
  assert.deepEqual(facetCounts(items, 'source').map((r) => [r.value, r.count]), [['Feed A', 2], ['Feed B', 1], ['UCDP Candidate', 1]]);
  const range = { from: T0 + 4 * H, to: T0 + 6 * H };
  const inside = applyFilters(items, { range });
  assert.deepEqual(inside.map((i) => i.uid), ['report:2', 'conflict:ucdp-9'], 'a multi-day event overlaps the brush');
  assert.equal(inRange(items[2], range), false, 'an item without a time never matches a brush');
  const filtered = applyFilters(items, { facets: { severity: new Set(['high']) } });
  assert.deepEqual(filtered.map((i) => i.uid), ['report:1', 'report:3']);
  const bins = timeBins(items);
  assert.equal(bins.undated, 1);
  assert.equal(bins.bins.reduce((sum, b) => sum + b.total, 0), 3);
  assert.ok(timeExtent(items).to >= Date.parse('2026-12-12'));
  const many = facetCounts(Array.from({ length: 20 }, (_, i) => reportItem(report(String(i), { source: `S${i}` }))), 'source', 5);
  assert.equal(many.length, 5);
  assert.equal(many[4].other, true);
  assert.equal(many.reduce((s, r) => s + r.count, 0), 20);
});

test('fatality totals sum published estimates and count missing ones apart', () => {
  const totals = deathTotals([conflictItem(conflict('a')), conflictItem(conflict('b', { low: null, best: null, high: null })), reportItem(report('r'))]);
  assert.deepEqual(totals, { events: 2, low: 1, best: 2, high: 5, missing: 1 });
});

test('sorting is stable and puts unknown times last when newest first', () => {
  const items = [reportItem(report('a', { occurredAt: null })), reportItem(report('b', { occurredAt: T0 })), reportItem(report('c', { occurredAt: T0 + H }))];
  assert.deepEqual(sortItems(items, 'time', 'desc').map((i) => i.id), ['c', 'b', 'a']);
});

test('the brush moves and grows by whole steps inside the extent', () => {
  const extent = { from: 0, to: 100 };
  assert.deepEqual(nudgeRange(null, extent, 10, { move: 1 }), { from: 10, to: 20 });
  assert.deepEqual(nudgeRange({ from: 90, to: 100 }, extent, 10, { move: 1 }), { from: 90, to: 100 });
  assert.deepEqual(nudgeRange({ from: 10, to: 20 }, extent, 10, { grow: 1 }), { from: 10, to: 30 });
  assert.deepEqual(nudgeRange({ from: 10, to: 20 }, extent, 10, { grow: -1 }), { from: 10, to: 20 });
});

test('the country brief counts loaded data only and always states coverage', () => {
  const state = { hours: 168, events: [report('1'), report('2', { domain: 'conflict-security', typeLabel: 'Clash' }), report('3', { countryName: 'Sudan' })] };
  const items = [...itemsFromState(state), conflictItem(conflict('ucdp-1')), conflictItem(conflict('ucdp-2', { wherePrec: 6, status: 'Check deaths' }))];
  assert.deepEqual(knownCountries(items), ['Chad', 'Sudan']);
  const brief = buildBrief(items, { country: 'chad' }, { hours: 168, conflictLoaded: true, activeLayers: [] });
  assert.equal(brief.reports.count, 2);
  assert.equal(brief.hazards.count, 1);
  assert.equal(brief.conflict.count, 2);
  assert.equal(brief.conflict.approximate, 1);
  assert.equal(brief.conflict.flagged, 1);
  assert.equal(brief.conflict.deaths.best, 4);
  assert.ok(brief.coverage.length >= 4);
  assert.match(brief.coverage.join(' '), /168 hours/);
  assert.match(brief.coverage.join(' '), /not live/);
  assert.match(brief.coverage.join(' '), /no map layer is on/);
  const text = briefText(brief);
  assert.doesNotMatch(text, /score|index|risk level/i);
  const unloaded = buildBrief(items, { country: 'Sudan' }, { hours: 24, conflictLoaded: false });
  assert.match(unloaded.coverage[1], /not loaded/);
  assert.match(briefText(unloaded), /none in the loaded data/);
});

test('timeBins stays bounded for extreme times', () => {
  const items = [reportItem(report('1', { occurredAt: 0 })), reportItem(report('2', { occurredAt: 8.64e15 }))];
  const { bins } = timeBins(items);
  assert.ok(bins.length > 0 && bins.length <= 100, `${bins.length} bins`);
  assert.equal(bins.reduce((sum, b) => sum + b.total, 0), 2);
});

test('a box drawn on a world copy wraps to -180..180 and still selects across the dateline', () => {
  const west = reportItem(report('w', { lon: -170 }));
  const east = reportItem(report('e', { lon: 175 }));
  const out = reportItem(report('o', { lon: 0 }));
  const box = { ...wrapLongitudes(170, 200), south: -90, north: 90 };
  assert.deepEqual(box, { west: 170, east: -160, south: -90, north: 90 });
  assert.deepEqual(selectInBbox([west, east, out], box).map((i) => i.id), ['w', 'e']);
  assert.deepEqual(wrapLongitudes(-540, -200), { west: -180, east: 160 });
  assert.deepEqual(wrapLongitudes(-10, 350), { west: -180, east: 180 }, 'a full turn or more is the whole world');
});

test('missing, blank or boolean coordinates are rejected instead of becoming (0, 0)', () => {
  for (const bad of [null, undefined, '', '   ', false, true]) {
    const rep = reportItem(report('bad', { lat: bad, lon: bad }));
    assert.equal(rep.lat, null);
    assert.equal(rep.lon, null);
    assert.equal(contactItem({ id: 'c', latitude: bad, longitude: 10 }), null);
    assert.equal(normalizeBbox({ west: bad, south: 0, east: 10, north: 10 }), null);
  }
  const notMapped = reportItem(report('nm', { lat: 0, lon: 0, mapDisplayStatus: 'not-mapped' }));
  assert.equal(notMapped.lat, null);
  assert.equal(notMapped.lon, null);
  const zero = reportItem(report('z', { lat: 0, lon: 0 }));
  assert.equal(zero.lat, 0);
  assert.equal(zero.lon, 0);
});

test('formatTime returns a placeholder for out-of-range finite timestamps', () => {
  assert.equal(formatTime(1e20), 'Time not given');
  assert.equal(formatTime(-1e20), 'Time not given');
  assert.equal(formatTime(T0), '2026-12-10 00:00 UTC');
  assert.notEqual(formatTime(8.64e15), 'Time not given');
});
