import test from 'node:test';
import assert from 'node:assert/strict';
import { createCommands } from '../src/agent/commands.js';
import { mountPalette, open as openPalette, RECENT_KEY } from '../src/palette/index.js';
import { press, withDom } from './alerts-fake-dom.mjs';

const memory = () => { const data = new Map(); return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); return true; }, data }; };

function setup(dom, extra = {}) {
  const commands = createCommands();
  const ran = [];
  const views = [];
  commands.register({ name: 'map.go', title: 'Move the map', description: 'Center the map on a latitude and longitude.', effect: 'view',
    input: { type: 'object', required: ['lat', 'lon'], properties: { lat: { type: 'number', minimum: -85, maximum: 85 }, lon: { type: 'number', minimum: -180, maximum: 180 } } },
    run: (input) => { ran.push(['map.go', input]); return input; } });
  commands.register({ name: 'notes.save', title: 'Save a note', description: 'Save a note in this browser.', effect: 'write',
    input: { type: 'object', properties: { text: { type: 'string', maxLength: 50 } } },
    run: (input) => { ran.push(['notes.save', input]); return { saved: true }; } });
  commands.register({ name: 'sources.status', title: 'Source status', description: 'Which sources answered.', effect: 'read', run: () => { ran.push(['sources.status']); return { ok: 3 }; } });
  commands.register({ name: 'tools.open', title: 'Open a tool', description: 'Open a tool panel.', effect: 'view',
    input: { type: 'object', required: ['tool'], properties: { tool: { type: 'string', enum: ['layers', 'markets'] } } },
    run: ({ tool }) => { ran.push(['tools.open', tool]); return { tool }; } });
  const storage = memory();
  const state = { events: [{ id: 'q1', title: 'Magnitude 6.1 quake near Lima', place: 'Peru', sourceName: 'USGS', lat: -12, lon: -77, occurredAt: Date.now() - 600000 }, { id: 'n1', title: 'Report without position', lat: null, lon: null }], movingObjects: [{ id: 'aircraft:abc', displayName: 'KLM123', objectType: 'aircraft', latitude: 52, longitude: 4 }] };
  const map = { getZoom: () => 4, setView: (...args) => views.push(args) };
  const announced = [];
  const palette = mountPalette({ map, getState: () => state, host: dom.host, commands, announce: (t) => announced.push(t), storage, fetchJson: async () => [[2.35, 48.85, 'Paris', 'France']], ...extra });
  const dialog = dom.host.querySelector('dialog');
  const input = dom.host.querySelector('input[role=combobox]');
  const type = (text) => { input.value = text; input.dispatchEvent({ type: 'input' }); };
  const options = () => dom.host.querySelectorAll('li[role=option]');
  return { palette, commands, ran, views, storage, dialog, input, type, options, announced, state };
}

test('Alt+P opens it, Ctrl+Shift+P does not, and focus goes to the combobox', async () => {
  await withDom(async (dom) => {
    const { dialog, input } = setup(dom);
    dom.doc.dispatchEvent({ type: 'keydown', key: 'P', code: 'KeyP', ctrlKey: true, shiftKey: true });
    assert.equal(dialog.open, false);
    dom.doc.dispatchEvent({ type: 'keydown', key: 'p', code: 'KeyP', altKey: true });
    assert.equal(dialog.open, true);
    assert.ok(dom.doc.activeElement === input);
    assert.equal(input.getAttribute('role'), 'combobox');
    assert.equal(input.getAttribute('aria-controls'), dom.host.querySelector('ul[role=listbox]').getAttribute('id'));
  });
});

test('the exported open() and a [data-palette-open] button also open it', async () => {
  await withDom(async (dom) => {
    const { dialog, palette } = setup(dom);
    openPalette();
    assert.equal(dialog.open, true);
    palette.close();
    const button = dom.doc.createElement('button');
    button.setAttribute('data-palette-open', '');
    dom.doc.body.append(button);
    button.click();
    assert.equal(dialog.open, true);
  });
});

test('results cover commands, tools and views; the count is announced in a status region', async () => {
  await withDom(async (dom) => {
    const view = dom.doc.createElement('button');
    view.setAttribute('data-preset', 'weather');
    view.append('Weather');
    dom.doc.body.append(view);
    const tool = dom.doc.createElement('button');
    tool.setAttribute('data-tool', 'markets');
    tool.setAttribute('aria-controls', 'toolDesk');
    tool.append('Market widgets');
    dom.doc.body.append(tool);
    const { palette, type, options } = setup(dom);
    palette.open();
    const status = dom.host.querySelector('p[role=status]');
    assert.equal(status.getAttribute('aria-live'), 'polite');
    assert.match(status.textContent, /\d+ results/);
    type('market');
    assert.deepEqual(options().map((o) => o.textContent.replace(/\s+/g, ' ')).some((t) => /Open Market widgets/.test(t)), true);
    type('weath');
    assert.match(options()[0].textContent, /View: Weather/);
    type('zzzqqq');
    assert.equal(status.textContent, 'No results');
    assert.equal(options().length, 0);
    type('move');
    assert.match(status.textContent, /^\d+ results?/);
  });
});

test('loaded reports, contacts and places are searchable; unmapped reports do not move the map', async () => {
  await withDom(async (dom) => {
    const { palette, type, options, input, views } = setup(dom);
    palette.open();
    await new Promise((resolve) => setImmediate(resolve));
    type('lima');
    assert.match(options()[0].textContent, /Report.*Magnitude 6.1 quake near Lima/);
    press(input, 'Enter');
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(views[0][0], [-12, -77]);
    palette.open();
    type('klm');
    assert.match(options()[0].textContent, /Contact.*KLM123/);
    type('paris');
    assert.match(options()[0].textContent, /Place.*Paris/);
    type('without position');
    press(input, 'Enter');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(views.length, 1, 'no position, no move');
  });
});

test('report titles stay text, never markup', async () => {
  await withDom(async (dom) => {
    const { palette, type, options, state } = setup(dom);
    state.events.push({ id: 'x', title: '<img src=x onerror=alert(1)> flood', lat: 1, lon: 1 });
    palette.open();
    type('flood');
    assert.ok(options().some((o) => o.textContent.includes('<img src=x onerror=alert(1)>')));
    assert.equal(dom.host.querySelectorAll('img').length, 0);
  });
});

test('arrow keys move the highlight and update aria-activedescendant; Home and End jump', async () => {
  await withDom(async (dom) => {
    const { palette, input, options } = setup(dom);
    palette.open();
    const total = options().length;
    assert.ok(total > 3);
    assert.equal(input.getAttribute('aria-activedescendant'), options()[0].getAttribute('id'));
    assert.equal(options()[0].getAttribute('aria-selected'), 'true');
    const down = press(input, 'ArrowDown');
    assert.equal(down.defaultPrevented, true);
    assert.equal(input.getAttribute('aria-activedescendant'), options()[1].getAttribute('id'));
    assert.equal(options()[0].getAttribute('aria-selected'), 'false');
    press(input, 'ArrowUp');
    press(input, 'ArrowUp');
    assert.equal(input.getAttribute('aria-activedescendant'), options()[total - 1].getAttribute('id'), 'wraps to the last');
    press(input, 'Home');
    assert.equal(input.getAttribute('aria-activedescendant'), options()[0].getAttribute('id'));
    press(input, 'End');
    assert.equal(options()[total - 1].getAttribute('aria-selected'), 'true');
  });
});

test('a command with required input opens a form built from its schema; mistakes are shown and nothing runs', async () => {
  await withDom(async (dom) => {
    const { palette, type, input, ran, dialog } = setup(dom);
    palette.open();
    type('move the map');
    press(input, 'Enter');
    await new Promise((resolve) => setImmediate(resolve));
    const labels = dom.host.querySelectorAll('label').map((l) => l.textContent);
    assert.deepEqual(labels, ['Lat (required)', 'Lon (required)']);
    const form = dom.host.querySelector('form');
    form.dispatchEvent({ type: 'submit' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.match(dom.host.querySelector('.lm-pal-error').textContent, /Lat is required/);
    assert.equal(ran.length, 0);
    const [lat, lon] = form.querySelectorAll('input');
    lat.value = '95'; lon.value = '2';
    form.dispatchEvent({ type: 'submit' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.match(dom.host.querySelector('.lm-pal-error').textContent, /lat must be at most 85/);
    assert.equal(ran.length, 0);
    lat.value = '48.85';
    form.dispatchEvent({ type: 'submit' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(ran, [['map.go', { lat: 48.85, lon: 2 }]]);
    assert.equal(dialog.open, false, 'a view command closes the palette when it is done');
  });
});

test('a write command never runs from the list: it needs the Confirm and run button', async () => {
  await withDom(async (dom) => {
    const { palette, type, input, ran, commands } = setup(dom);
    palette.open();
    type('save a note');
    press(input, 'Enter');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(ran.length, 0, 'choosing it only shows the confirm step');
    assert.match(dom.host.textContent, /runs only when you press Confirm and run/);
    const submit = dom.host.querySelector('button[type=submit]');
    assert.equal(submit.textContent, 'Confirm and run');
    dom.host.querySelector('form').querySelector('input').value = 'hello';
    dom.host.querySelector('form').dispatchEvent({ type: 'submit' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(ran, [['notes.save', { text: 'hello' }]]);
    assert.match(dom.host.textContent, /Done\./);
    assert.equal((await commands.run('notes.save', {}, { actor: 'agent' })).needsApproval, true, 'agents still need approval');
  });
});

test('a read command with no input runs at once and shows its result', async () => {
  await withDom(async (dom) => {
    const { palette, type, input, ran } = setup(dom);
    palette.open();
    type('source status');
    press(input, 'Enter');
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(ran, [['sources.status']]);
    assert.match(dom.host.querySelector('pre').textContent, /"ok": 3/);
  });
});

test('recent commands come first next time and are saved', async () => {
  await withDom(async (dom) => {
    const { palette, type, input, options, storage } = setup(dom);
    palette.open();
    type('source status');
    press(input, 'Enter');
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(JSON.parse(storage.getItem(RECENT_KEY)), ['cmd:sources.status']);
    palette.close();
    palette.open();
    assert.match(options()[0].textContent, /Source status/);
    assert.match(options()[0].textContent, /Recent/);
  });
});

test('Escape goes back from a form, then closes, and focus returns to where it was', async () => {
  await withDom(async (dom) => {
    const { palette, type, input, dialog } = setup(dom);
    const trigger = dom.doc.createElement('button');
    dom.doc.body.append(trigger);
    trigger.focus();
    palette.open();
    type('move the map');
    press(input, 'Enter');
    await new Promise((resolve) => setImmediate(resolve));
    assert.ok(dom.host.querySelector('form'));
    press(dom.host.querySelector('input'), 'Escape');
    assert.equal(dialog.open, true, 'first Escape only goes back');
    assert.equal(dom.host.querySelector('.lm-pal-search').hidden, false);
    assert.ok(dom.doc.activeElement === input, 'focus returns to the search box');
    press(input, 'Escape');
    assert.equal(dialog.open, false);
    assert.ok(dom.doc.activeElement === trigger, 'focus is restored');
  });
});

test('Tab wraps inside the dialog in both directions', async () => {
  await withDom(async (dom) => {
    const { palette, dialog } = setup(dom);
    palette.open();
    const focusable = dialog.querySelectorAll('button:not([disabled]), input:not([disabled])').filter((node) => !node.closest('[hidden]'));
    const last = focusable[focusable.length - 1];
    last.focus();
    const forward = press(last, 'Tab');
    assert.equal(forward.defaultPrevented, true);
    assert.ok(dom.doc.activeElement === focusable[0], 'focus wraps to the first control');
    const backward = press(focusable[0], 'Tab', { shiftKey: true });
    assert.equal(backward.defaultPrevented, true);
    assert.ok(dom.doc.activeElement === last, 'focus wraps to the last control');
  });
});

test('typing ? shows the keyboard shortcuts, which list the palette key and the existing search keys', async () => {
  await withDom(async (dom) => {
    const { palette, type } = setup(dom);
    palette.open();
    type('?');
    const text = dom.host.querySelector('.lm-pal-panel').textContent;
    assert.match(text, /Alt\+P/);
    assert.match(text, /Ctrl\+K or Cmd\+K, or \//);
    assert.match(text, /Escape/);
  });
});

test('it registers palette.open as a view command and destroy removes everything', async () => {
  await withDom(async (dom) => {
    const { palette, commands, dialog } = setup(dom);
    const spec = commands.list().find((c) => c.name === 'palette.open');
    assert.equal(spec.effect, 'view');
    assert.equal((await commands.run('palette.open', {})).ok, true);
    assert.equal(dialog.open, true);
    palette.destroy();
    assert.equal(commands.list().some((c) => c.name === 'palette.open'), false);
    assert.equal(dom.host.querySelector('dialog'), null);
    dom.doc.dispatchEvent({ type: 'keydown', key: 'p', code: 'KeyP', altKey: true });
    assert.equal(dialog.open, false);
  });
});

test('tool titles exclude [data-alerts-badge] text', async () => {
  await withDom(async (dom) => {
    const tool = dom.doc.createElement('button');
    tool.setAttribute('data-tool', 'alerts');
    tool.setAttribute('aria-controls', 'toolDesk');
    const badge = dom.doc.createElement('span');
    badge.setAttribute('data-alerts-badge', '');
    badge.append('0 unread alerts');
    tool.append('Alerts', badge);
    dom.doc.body.append(tool);
    const commands = createCommands();
    commands.register({ name: 'tools.open', title: 'Open a tool', description: 'Open a tool panel.', effect: 'view',
      input: { type: 'object', required: ['tool'], properties: { tool: { type: 'string', enum: ['alerts'] } } },
      run: ({ tool: name }) => ({ tool: name }) });
    const palette = mountPalette({ map: null, getState: () => ({ events: [] }), host: dom.host, commands, storage: memory() });
    palette.open();
    const titles = dom.host.querySelectorAll('.lm-pal-title').map((el) => el.textContent);
    assert.ok(titles.includes('Open Alerts'));
    assert.equal(titles.some((t) => /unread/i.test(t)), false);
    palette.destroy();
  });
});
