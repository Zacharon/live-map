import test from 'node:test';
import assert from 'node:assert/strict';
import { createCommands } from '../src/agent/commands.js';
import { registerReadCommands, compactReport } from '../src/agent/read-commands.js';
import { runAgent } from '../src/agent/loop.js';
import { createBuiltinModel, parseRequest, fit } from '../src/agent/planner.js';
import { findPlace } from '../src/agent/places.js';
import { roleCommands } from '../src/agent/roles.js';

const NOW = Date.parse('2026-12-16T12:00:00Z');
const EVENTS = [
  { id: 'usgs-1', title: 'M5.4 earthquake near Hualien', occurredAt: NOW - 2 * 3600e3, lat: 23.9, lon: 121.6, severity: 'high', confidence: 0.9, verificationStatus: 'official', source: 'USGS', sourceUrl: 'https://earthquake.usgs.gov/earthquakes/eventpage/usgs-1', place: 'Hualien', country: 'Taiwan' },
  { id: 'gdacs-2', title: 'Flood alert', occurredAt: NOW - 30 * 3600e3, lat: 24.2, lon: 120.7, severity: 'medium', source: 'GDACS', sourceUrl: 'https://www.gdacs.org/report/2', place: 'Taichung' },
  { id: 'far-3', title: 'Storm far away', occurredAt: NOW - 1 * 3600e3, lat: -33, lon: 151, severity: 'critical', source: 'BoM', sourceUrl: 'https://www.bom.gov.au/x' },
  { id: 'nogeo-4', title: 'Advisory with no place', occurredAt: NOW - 5 * 3600e3, severity: 'low', source: 'CISA' },
];

function page({ withLayers = true, withMove = true } = {}) {
  let view = { lat: 0, lng: 0, zoom: 2 };
  const map = {
    getCenter: () => ({ lat: view.lat, lng: view.lng }), getZoom: () => view.zoom,
    getBounds: () => ({ getSouth: () => view.lat - 2, getNorth: () => view.lat + 2, getWest: () => view.lng - 2, getEast: () => view.lng + 2 }),
  };
  const commands = createCommands();
  const toggled = [];
  registerReadCommands(commands, { getState: () => ({ events: EVENTS, sourceStatus: { usgs: { ok: true, count: 1 }, gdelt: { ok: false, status: 'disabled' } }, lastLoaded: NOW, hours: 24 }), map, now: () => NOW });
  if (withMove) commands.register({ name: 'map.go', title: 'Go', description: 'Move', effect: 'view', input: { type: 'object', required: ['lat', 'lon'], properties: { lat: { type: 'number' }, lon: { type: 'number' }, zoom: { type: 'integer', minimum: 1, maximum: 18 } } }, run: ({ lat, lon, zoom }) => { view = { lat, lng: lon, zoom }; } });
  if (withLayers) {
    commands.register({ name: 'layers.list', title: 'Layers', description: 'List layers', effect: 'read', run: () => [{ id: 'telecom-cables', name: 'Submarine cables', group: 'Telecom', on: false }, { id: 'energy-nuclear', name: 'Nuclear power plants', group: 'Energy', on: false }] });
    commands.register({ name: 'layers.set', title: 'Toggle layer', description: 'Turn a layer on or off', effect: 'view', input: { type: 'object', required: ['id', 'on'], properties: { id: { type: 'string' }, on: { type: 'boolean' } } }, run: ({ id }) => { toggled.push(id); } });
  }
  return { commands, toggled, view: () => view };
}

const run = (commands, task, role = 'analyst') => runAgent({ model: createBuiltinModel(), commands, task, role, allow: roleCommands(role, commands.list()) });
const commandSteps = outcome => outcome.steps.filter(step => step.kind === 'command').map(step => step.name);

test('show cables and nuclear plants near Taiwan moves the map and turns both layers on', async () => {
  const { commands, toggled, view } = page();
  const outcome = await run(commands, 'show cables and nuclear plants near Taiwan');
  assert.equal(outcome.status, 'done');
  assert.deepEqual(commandSteps(outcome), ['map.go', 'layers.list', 'layers.set', 'layers.set']);
  assert.deepEqual(toggled, ['telecom-cables', 'energy-nuclear']);
  assert.equal(view().zoom, 7);
  assert.match(outcome.answer, /Moved the map to Taiwan/);
});

test('without layer or move commands it says so instead of pretending', async () => {
  const { commands } = page({ withLayers: false, withMove: false });
  const outcome = await run(commands, 'show cables near Taiwan');
  assert.match(outcome.answer, /No map-move command is registered/);
  assert.match(outcome.answer, /No layer command is registered/);
});

test('what changed in the last day here cites ids and links, keeps fields apart and attributes no cause', async () => {
  const { commands } = page();
  await run(commands, 'go to Taiwan');
  const outcome = await run(commands, 'what changed in the last day here');
  assert.deepEqual(commandSteps(outcome), ['reports.summary']);
  assert.match(outcome.answer, /\[usgs-1\]\(https:\/\/earthquake\.usgs\.gov\//);
  assert.doesNotMatch(outcome.answer, /gdacs-2|far-3/, 'older and out-of-view reports are left out');
  assert.match(outcome.answer, /Severity high; confidence 0\.9; updated 2 h ago/);
  assert.match(outcome.answer, /not say what caused/);
  assert.match(outcome.answer, /Coverage is partial/);
});

test('brief me on this area lists missing confidence and source links honestly', async () => {
  const { commands } = page();
  await run(commands, 'go to Taiwan');
  const outcome = await run(commands, 'brief me on this area');
  assert.match(outcome.answer, /\[gdacs-2\]\(https:\/\/www\.gdacs\.org\/report\/2\)/);
  assert.match(outcome.answer, /confidence not given/);
});

test('a report without a link is labelled, not given one', async () => {
  const { commands } = page();
  const outcome = await run(commands, 'open report nogeo-4');
  assert.match(outcome.answer, /nogeo-4 \(no source link loaded\)/);
});

test('the sceptic role tests the reports instead of moving the map', async () => {
  const { commands } = page();
  const outcome = await run(commands, 'brief me on Taiwan as sceptic', 'sceptic');
  assert.ok(!commandSteps(outcome).includes('map.go'));
  assert.match(outcome.answer, /Sceptic:/);
  assert.match(outcome.answer, /Not marked verified/);
});

test('sources, view and search requests use the matching read commands', async () => {
  const { commands } = page();
  assert.match((await run(commands, 'which sources are down')).answer, /gdelt \(disabled\)/);
  assert.match((await run(commands, 'what am I looking at')).answer, /On screen:/);
  const search = await run(commands, 'find reports about earthquake');
  assert.deepEqual(commandSteps(search), ['reports.search']);
  assert.match(search.answer, /usgs-1/);
});

test('a request it does not understand runs nothing and says so', async () => {
  const { commands } = page();
  const outcome = await run(commands, 'make me a sandwich');
  assert.equal(commandSteps(outcome).length, 0);
  assert.match(outcome.answer, /did not understand/);
});

test('parsing, place lookup and schema fitting', () => {
  assert.equal(parseRequest('as sceptic: brief me').role, 'sceptic');
  assert.deepEqual(parseRequest('what changed in the last 6 hours here').intents[0], { kind: 'changes', sinceHours: 6, inView: true });
  assert.equal(findPlace('ships near the strait of hormuz').name, 'Strait Of Hormuz');
  assert.equal(findPlace('news from japan').name, 'Japan');
  assert.equal(findPlace('nothing here'), null);
  assert.deepEqual(fit({ input: { properties: { lat: { type: 'number' }, zoom: { type: 'integer' } } } }, { lat: 1, zoom: 6.6, label: 'x' }), { lat: 1, zoom: 7 });
});

test('compact reports never invent values', () => {
  const report = compactReport({ id: 'a', title: 'T' }, NOW);
  assert.equal(report.confidence, null);
  assert.equal(report.ageHours, null);
  assert.equal(report.lat, null);
  assert.equal(report.sourceUrl, null);
  assert.equal(report.severity, 'unknown');
});

test('weather, satellites and hiding use their own commands, and a long layer list still reaches the planner', async () => {
  const { commands, toggled } = page({ withLayers: false });
  const calls = [];
  const names = Array.from({ length: 40 }, (_, index) => ({ id: `layer-number-${index}`, name: `A layer with a fairly long name ${index}`, group: 'Earth', on: false, status: 'off' }));
  commands.register({ name: 'layers.list', title: 'Layers', description: 'List', effect: 'read', run: () => [...names, { id: 'military-bases', name: 'Military bases', group: 'Security', on: false, status: 'off' }] });
  commands.register({ name: 'layers.set', title: 'Set', description: 'Set', effect: 'view', input: { type: 'object', properties: { id: { type: 'string' }, on: { type: 'boolean' } } }, run: input => { toggled.push([input.id, input.on]); } });
  for (const name of ['weather.show', 'weather.hide', 'layers.clear']) commands.register({ name, title: name, description: name, effect: 'view', input: { type: 'object', properties: { layers: { type: 'array', items: { type: 'string' } } } }, run: input => { calls.push([name, input.layers]); } });

  assert.match((await run(commands, 'show radar and military bases near Germany')).answer, /Turned on: Military bases .*weather radar/);
  assert.match((await run(commands, 'hide military bases')).answer, /Turned off: Military bases/);
  assert.deepEqual(toggled, [['military-bases', true], ['military-bases', false]]);
  assert.match((await run(commands, 'clear all layers')).answer, /every added layer off/);
  assert.deepEqual(calls, [['weather.show', ['radar']], ['layers.clear', undefined], ['weather.hide', undefined]]);
});
