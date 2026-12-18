import test from 'node:test';
import assert from 'node:assert/strict';
import { fuzzyMatch, pushRecent, rankItems } from '../src/palette/fuzzy.js';
import { fieldsFromSchema, readForm } from '../src/palette/form.js';
import { isOpenShortcut, nextIndex, SHORTCUTS, trapTab } from '../src/palette/keys.js';
import { checkInput } from '../src/agent/commands.js';

test('letters in order match, and every word of the query must match', () => {
  assert.ok(fuzzyMatch('mrk', 'Open Market widgets'));
  assert.equal(fuzzyMatch('mkr', 'Markets'), null, 'the letters must be in order');
  assert.equal(fuzzyMatch('xyz', 'Markets'), null);
  assert.ok(fuzzyMatch('open mark', 'Open Market widgets'));
  assert.equal(fuzzyMatch('open zzz', 'Open Market widgets'), null);
  assert.ok(fuzzyMatch('MARKET', 'market'), 'case does not matter');
  assert.deepEqual(fuzzyMatch('', 'anything'), { score: 0, indices: [] });
});

test('whole words and word starts beat scattered letters, and indices mark the match', () => {
  const exact = fuzzyMatch('map', 'Move the map');
  const scattered = fuzzyMatch('map', 'Make a perfect plan');
  assert.ok(exact.score > scattered.score);
  assert.deepEqual(exact.indices, [9, 10, 11]);
});

const items = [
  { id: 'cmd:map.go', kind: 'command', title: 'Move the map', subtitle: 'map.go', keywords: 'center latitude longitude' },
  { id: 'cmd:alerts.list', kind: 'command', title: 'List alerts and rules', subtitle: 'alerts.list', keywords: 'inbox unread' },
  { id: 'tool:markets', kind: 'tool', title: 'Open Market widgets', subtitle: 'Tool panel', keywords: 'markets' },
  { id: 'report:1', kind: 'report', title: 'Flood and the map', subtitle: 'Agency' },
];

test('ranking puts title matches first, then matches in the details', () => {
  const ranked = rankItems(items, 'map');
  assert.equal(ranked[0].item.id, 'cmd:map.go', 'a command beats a report with the same title strength');
  assert.deepEqual(rankItems(items, 'inbox').map((row) => row.item.id), ['cmd:alerts.list'], 'found through its keywords');
  assert.deepEqual(rankItems(items, 'zzzz'), []);
});

test('with no query, recent commands come first, newest first', () => {
  const ranked = rankItems(items, '', { recents: ['tool:markets', 'cmd:map.go'] });
  assert.deepEqual(ranked.map((row) => row.item.id).slice(0, 2), ['tool:markets', 'cmd:map.go']);
  assert.equal(ranked[0].recent, true);
  assert.equal(ranked[2].recent, false);
  assert.equal(rankItems(items, '', { limit: 2 }).length, 2);
});

test('a recent command is lifted among equal matches; the list is capped without repeats', () => {
  const plain = rankItems(items, 'o').map((row) => row.item.id);
  const lifted = rankItems(items, 'o', { recents: ['cmd:alerts.list'] }).map((row) => row.item.id);
  assert.ok(lifted.indexOf('cmd:alerts.list') <= plain.indexOf('cmd:alerts.list'));
  let list = [];
  for (let i = 0; i < 12; i += 1) list = pushRecent(list, `c${i}`);
  list = pushRecent(list, 'c5');
  assert.equal(list.length, 8);
  assert.equal(list[0], 'c5');
  assert.equal(new Set(list).size, 8);
});

const GO = { type: 'object', required: ['lat', 'lon'], properties: { lat: { type: 'number', minimum: -85, maximum: 85 }, lon: { type: 'number', minimum: -180, maximum: 180 }, zoom: { type: 'number', minimum: 1, maximum: 18 } } };

test('a form is built from the JSON Schema, required fields first', () => {
  const fields = fieldsFromSchema({ type: 'object', required: ['tool'], properties: { note: { type: 'string', maxLength: 20 }, tool: { type: 'string', enum: ['layers', 'weather'] }, on: { type: 'boolean' }, ids: { type: 'array', items: { type: 'integer' } }, n: { type: 'integer', minimum: 1 } } });
  assert.deepEqual(fields.map((field) => [field.name, field.kind, field.required]), [['tool', 'enum', true], ['note', 'string', false], ['on', 'boolean', false], ['ids', 'json', false], ['n', 'integer', false]]);
  assert.deepEqual(fields[0].options, ['layers', 'weather']);
  assert.equal(fields[1].maxLength, 20);
  assert.equal(fields[0].label, 'Tool');
  assert.deepEqual(fieldsFromSchema({ type: 'object' }), []);
});

test('form values become command input; mistakes are named per field', () => {
  const fields = fieldsFromSchema(GO);
  assert.deepEqual(readForm(fields, { lat: '48.85', lon: '2.35', zoom: '' }), { input: { lat: 48.85, lon: 2.35 }, errors: {} });
  const bad = readForm(fields, { lat: '', lon: 'east' });
  assert.deepEqual(Object.keys(bad.errors).sort(), ['lat', 'lon']);
  assert.match(bad.errors.lat, /required/);
  assert.match(bad.errors.lon, /number/);
  const typed = fieldsFromSchema({ type: 'object', properties: { ids: { type: 'array', items: { type: 'integer' } }, mode: { type: 'string', enum: ['a', 'b'] }, flag: { type: 'boolean' }, count: { type: 'integer' } } });
  assert.deepEqual(readForm(typed, { ids: '[1,2]', mode: 'b', flag: true, count: '3' }).input, { ids: [1, 2], mode: 'b', flag: true, count: 3 });
  assert.match(readForm(typed, { ids: '[1,' }).errors.ids, /JSON/);
  assert.match(readForm(typed, { mode: 'z' }).errors.mode, /one of a, b/);
  assert.match(readForm(typed, { count: '2.5' }).errors.count, /whole/);
  assert.deepEqual(readForm(typed, { flag: false }).input, {}, 'an unticked optional box is left out');
});

test('the generated input passes the same check the registry uses', () => {
  const fields = fieldsFromSchema(GO);
  const { input } = readForm(fields, { lat: '48.85', lon: '2.35', zoom: '99' });
  assert.deepEqual(checkInput(GO, input), ['input.zoom must be at most 18']);
});

test('list keys move and wrap; other keys are ignored', () => {
  assert.equal(nextIndex('ArrowDown', -1, 3), 0);
  assert.equal(nextIndex('ArrowDown', 2, 3), 0, 'wraps to the top');
  assert.equal(nextIndex('ArrowUp', 0, 3), 2, 'wraps to the bottom');
  assert.equal(nextIndex('ArrowUp', -1, 3), 2);
  assert.equal(nextIndex('Home', 2, 3), 0);
  assert.equal(nextIndex('End', 0, 3), 2);
  assert.equal(nextIndex('PageDown', 0, 20), 5);
  assert.equal(nextIndex('PageDown', 18, 20), 19);
  assert.equal(nextIndex('PageUp', 2, 20), 0);
  assert.equal(nextIndex('a', 0, 3), null);
  assert.equal(nextIndex('ArrowDown', 0, 0), null, 'nothing to move through');
});

test('Tab stays inside the dialog', () => {
  assert.equal(trapTab(false, 4, 5), 0, 'last control forward goes to the first');
  assert.equal(trapTab(true, 0, 5), 4, 'first control backward goes to the last');
  assert.equal(trapTab(false, 1, 5), null, 'in the middle the browser moves focus');
  assert.equal(trapTab(false, -1, 5), 0, 'focus outside the dialog is pulled in');
  assert.equal(trapTab(true, -1, 5), 4);
});

test('the shortcut is Alt+P, not the browser-owned Ctrl/Cmd+Shift+P', () => {
  assert.equal(isOpenShortcut({ altKey: true, code: 'KeyP' }), true);
  assert.equal(isOpenShortcut({ altKey: true, ctrlKey: true, code: 'KeyP' }), false);
  assert.equal(isOpenShortcut({ ctrlKey: true, shiftKey: true, code: 'KeyP' }), false);
  assert.equal(isOpenShortcut({ metaKey: true, shiftKey: true, code: 'KeyP' }), false);
  assert.equal(isOpenShortcut({ altKey: true, code: 'KeyA' }), false);
  assert.ok(SHORTCUTS.some((row) => row.keys === 'Alt+P'));
  assert.ok(SHORTCUTS.some((row) => /Ctrl\+K/.test(row.keys)), 'lists the existing search shortcut');
});

test('scattered letters match titles only, and only when close together', () => {
  const rows = [
    { id: 'layer:conflict', kind: 'layer', title: 'Conflict events', subtitle: 'Off. Choose to turn on' },
    { id: 'cmd:geofences', kind: 'command', title: 'List geofences', subtitle: 'alerts.fences', keywords: 'circle or polygon areas of interest, fences listed by distance from a point, lists of their centres' },
  ];
  assert.deepEqual(rankItems(rows, 'conflict').map((row) => row.item.id), ['layer:conflict']);
  assert.deepEqual(rankItems(items, 'mrk').map((row) => row.item.id), ['tool:markets'], 'a close abbreviation still works');
  assert.equal(fuzzyMatch('map', 'Make a perfect plan', { scatter: 'tight' }), null);
});
