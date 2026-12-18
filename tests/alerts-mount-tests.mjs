import test from 'node:test';
import assert from 'node:assert/strict';
import { createCommands } from '../src/agent/commands.js';
import { mountAlerts, pushAlert, RULES_KEY, SETTINGS_KEY } from '../src/alerts/index.js';
import { withDom } from './alerts-fake-dom.mjs';

const memory = () => { const data = new Map(); return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); return true; }, data }; };
const flood = (id, extra = {}) => ({ id, title: `Flood ${id}`, category: 'flood', severity: 'high', lat: 48.9, lon: 2.4, occurredAt: Date.now() - 60000, sourceName: 'Agency', ...extra });

function setup(dom, { events = [], storage = memory() } = {}) {
  const state = { events, lastLoaded: 1 };
  const commands = createCommands();
  const views = [];
  const map = { getCenter: () => ({ lat: 48.85, lng: 2.35 }), getZoom: () => 5, setView: (...args) => views.push(args) };
  const notifications = { asked: 0, shown: [] };
  dom.win.Notification = class { static permission = 'default'; static async requestPermission() { notifications.asked += 1; return 'granted'; } constructor(title, options) { notifications.shown.push({ title, options }); } };
  const geolocation = { calls: 0, getCurrentPosition(ok) { geolocation.calls += 1; ok({ coords: { latitude: 48.9, longitude: 2.4 } }); } };
  dom.win.navigator = { geolocation };
  const announced = [];
  const badge = dom.doc.createElement('span');
  badge.setAttribute('data-alerts-badge', '');
  dom.doc.body.append(badge);
  const alerts = mountAlerts({ map, getState: () => state, host: dom.host, commands, announce: (text) => announced.push(text), storage });
  return { alerts, state, commands, storage, views, notifications, geolocation, announced, badge, dom };
}
const tick = (dom) => { for (const fn of dom.win.intervals.values()) fn(); };

test('mounting asks for nothing and polls nothing until a rule exists', async () => {
  await withDom(async (dom) => {
    const { notifications, geolocation } = setup(dom, { events: [flood('a')] });
    assert.equal(dom.win.intervals.size, 0, 'no timer without rules');
    assert.equal(notifications.asked, 0);
    assert.equal(geolocation.calls, 0);
  });
});

test('a rule alerts only for later reports; the badge counts them; the same report never twice', async () => {
  await withDom(async (dom) => {
    const ctx = setup(dom, { events: [flood('old')] });
    const added = await ctx.commands.run('alerts.rule-add', { type: 'reports', categories: ['flood'] }, { actor: 'person' });
    assert.equal(added.ok, true, added.error);
    assert.equal(ctx.alerts.check().length, 0);
    assert.equal(dom.win.intervals.size, 1, 'one light timer while a rule is watching');
    ctx.state.events = [flood('old'), flood('new')];
    ctx.state.lastLoaded = 2;
    tick(dom);
    const listed = (await ctx.commands.run('alerts.list', {})).result;
    assert.deepEqual(listed.alerts.map((item) => item.title), ['Flood new']);
    assert.equal(listed.unread, 1);
    assert.match(ctx.badge.textContent, /1 unread alert/);
    assert.equal(ctx.badge.hidden, false);
    tick(dom);
    ctx.state.lastLoaded = 3;
    tick(dom);
    assert.equal((await ctx.commands.run('alerts.list', {})).result.alerts.length, 1, 'no duplicate');
    assert.ok(ctx.announced.some((text) => /1 new alert/.test(text)));
  });
});

test('adding a rule is a write command: an agent needs approval, a person does not', async () => {
  await withDom(async (dom) => {
    const { commands, storage } = setup(dom);
    const spec = commands.list().find((command) => command.name === 'alerts.rule-add');
    assert.equal(spec.effect, 'write');
    const refused = await commands.run('alerts.rule-add', { type: 'quake', minMagnitude: 6 }, { actor: 'agent' });
    assert.equal(refused.needsApproval, true);
    assert.equal(storage.getItem(RULES_KEY), null, 'nothing saved without approval');
    assert.equal((await commands.run('alerts.rule-add', { type: 'quake', minMagnitude: 6 }, { actor: 'agent', approved: true })).ok, true);
    const invalid = await commands.run('alerts.rule-add', { type: 'reports' }, { actor: 'person' });
    assert.equal(invalid.ok, false);
    assert.match(invalid.error, /at least one filter/);
    assert.deepEqual(['alerts.list', 'alerts.nearby', 'alerts.open', 'alerts.rule-add'].filter((name) => commands.list().some((c) => c.name === name)).length, 4);
    assert.equal(commands.list().find((c) => c.name === 'alerts.list').effect, 'read');
  });
});

test('pushAlert from another tool is deduplicated by id and can be silent', async () => {
  await withDom(async (dom) => {
    const ctx = setup(dom);
    ctx.alerts.pushAlert({ id: 'x1', title: 'Contact entered fence', lat: 1, lon: 2, kind: 'geofence' });
    assert.equal(ctx.alerts.pushAlert({ id: 'x1', title: 'Again' }), null);
    dom.doc.dispatchEvent(new dom.win.CustomEvent('livemap:alert', { detail: { id: 'x2', title: 'By event', silent: true } }));
    dom.doc.dispatchEvent(new dom.win.CustomEvent('livemap:alert', { detail: { id: 'x2', title: 'By event again' } }));
    assert.deepEqual((await ctx.commands.run('alerts.list', {})).result.alerts.map((a) => a.id).sort(), ['x1', 'x2']);
    assert.equal(ctx.notifications.shown.length, 0, 'notifications are off by default');
    ctx.alerts.destroy();
    assert.equal(pushAlert({ id: 'x3', title: 'Early' }), null, 'before mount an alert waits');
    const later = setup(dom);
    assert.ok((await later.commands.run('alerts.list', {})).result.alerts.some((a) => a.id === 'x3'), 'the early alert arrives once mounted');
  });
});

test('system notification permission is asked on a click only', async () => {
  await withDom(async (dom) => {
    const ctx = setup(dom, { events: [flood('old')] });
    ctx.alerts.open();
    ctx.alerts.close();
    assert.equal(ctx.notifications.asked, 0);
    await ctx.commands.run('alerts.rule-add', { type: 'reports', categories: ['flood'] }, { actor: 'person' });
    ctx.alerts.open();
    const tabs = dom.host.querySelectorAll('button[role=tab]');
    tabs.find((tab) => tab.dataset.tab === 'settings').click();
    const checkbox = dom.host.querySelector('[data-focus-key="notify"]');
    assert.ok(checkbox, 'the notification switch is on the Settings tab');
    assert.equal(ctx.notifications.asked, 0, 'drawing the settings asks for nothing');
    dom.win.Notification.permission = 'default';
    checkbox.checked = true;
    checkbox.dispatchEvent({ type: 'change', target: checkbox });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(ctx.notifications.asked, 1, 'asked once, by the click');
  });
});

test('a device rule asks for the location only when the person presses the button, and keeps it in memory', async () => {
  await withDom(async (dom) => {
    const ctx = setup(dom, { events: [flood('old')] });
    const added = await ctx.commands.run('alerts.rule-add', { type: 'nearby', km: 50, where: 'device' }, { actor: 'person' });
    assert.equal(added.ok, true, added.error);
    assert.equal(ctx.geolocation.calls, 0, 'creating the rule does not ask');
    const listed = (await ctx.commands.run('alerts.list', {})).result;
    assert.match(listed.rules[0].waiting, /Needs your location/);
    ctx.alerts.open();
    dom.host.querySelectorAll('button[role=tab]').find((tab) => tab.dataset.tab === 'nearby').click();
    dom.host.querySelector('select[data-focus-key="nb-source"]').dispatchEvent({ type: 'change', target: Object.assign(dom.host.querySelector('select[data-focus-key="nb-source"]'), { value: 'device' }) });
    assert.equal(ctx.geolocation.calls, 0, 'choosing "My location" still does not ask');
    dom.host.querySelector('[data-focus-key="locate"]').click();
    assert.equal(ctx.geolocation.calls, 1);
    assert.equal(JSON.stringify([...ctx.storage.data.values()]).includes('48.9'), false, 'the position is never saved');
    assert.equal((await ctx.commands.run('alerts.list', {})).result.rules[0].waiting, null);
  });
});

test('the nearby command lists loaded reports around the map centre and says absence is not safety', async () => {
  await withDom(async (dom) => {
    const { commands } = setup(dom, { events: [flood('a'), flood('far', { lat: 40, lon: -100 }), flood('nopos', { lat: null, lon: null })] });
    const { result } = await commands.run('alerts.nearby', { km: 100 });
    assert.deepEqual(result.reports.map((r) => r.id), ['a']);
    assert.match(result.note, /not a sign that it is safe/);
  });
});

test('show on map moves the map, marks the alert read, and the inbox escapes feed text', async () => {
  await withDom(async (dom) => {
    const ctx = setup(dom);
    ctx.alerts.pushAlert({ id: 'x1', title: '<img src=x onerror=alert(1)>', body: '<b>bold</b>', lat: 10, lon: 20 });
    ctx.alerts.open();
    const text = dom.host.textContent;
    assert.ok(text.includes('<img src=x onerror=alert(1)>'), 'shown as text');
    assert.equal(dom.host.querySelectorAll('img').length, 0);
    assert.equal(dom.host.querySelectorAll('b').length, 0);
    dom.host.querySelector('[data-focus-key="map-x1"]').click();
    assert.deepEqual(ctx.views[0][0], [10, 20]);
    assert.equal((await ctx.commands.run('alerts.list', {})).result.unread, 0);
    assert.match(dom.host.textContent, /not an emergency service/);
    assert.match(dom.host.textContent, /only while this page is open/);
  });
});

test('pause all stops evaluation, and destroy removes the timer and listeners', async () => {
  await withDom(async (dom) => {
    const ctx = setup(dom, { events: [flood('old')] });
    await ctx.commands.run('alerts.rule-add', { type: 'reports', categories: ['flood'] }, { actor: 'person' });
    ctx.alerts.open();
    dom.host.querySelectorAll('button[role=tab]').find((tab) => tab.dataset.tab === 'settings').click();
    const pause = dom.host.querySelector('[data-focus-key="paused"]');
    pause.checked = true;
    pause.dispatchEvent({ type: 'change', target: pause });
    assert.equal(dom.win.intervals.size, 0, 'no timer while paused');
    ctx.state.events = [flood('old'), flood('during')];
    ctx.state.lastLoaded = 2;
    ctx.alerts.check();
    assert.equal((await ctx.commands.run('alerts.list', {})).result.alerts.length, 0);
    ctx.alerts.destroy();
    assert.equal(dom.win.intervals.size, 0);
    assert.equal(dom.doc.listeners.get('livemap:alert')?.length || 0, 0);
    assert.equal(dom.win.timeouts.size, 0, 'no pending notification batch');
  });
});

test('with notifications on, a burst of alerts gives one notification', async () => {
  await withDom(async (dom) => {
    const storage = memory();
    storage.setItem(SETTINGS_KEY, JSON.stringify({ notify: true }));
    const shown = [];
    dom.win.Notification = class { static permission = 'granted'; constructor(title, options) { shown.push({ title, options }); } };
    const commands = createCommands();
    const alerts = mountAlerts({ map: null, getState: () => ({ events: [] }), host: dom.host, commands, storage });
    for (const id of ['a', 'b', 'c']) alerts.pushAlert({ id, title: `Alert ${id}` });
    assert.equal(shown.length, 0, 'held for the batch window');
    assert.equal(dom.win.timeouts.size, 1, 'one timer for the burst');
    for (const fn of dom.win.timeouts.values()) fn();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(shown.length, 1);
    assert.equal(shown[0].title, '3 new alerts in Live Map');
  });
});

test('quiet hours hold back the notification but not the inbox', async () => {
  await withDom(async (dom) => {
    const storage = memory();
    const hour = new Date().getUTCHours();
    const pad = (n) => String((n + 24) % 24).padStart(2, '0');
    storage.setItem(SETTINGS_KEY, JSON.stringify({ notify: true, quiet: { enabled: true, start: `${pad(hour - 1)}:00`, end: `${pad(hour + 2)}:00`, timeZone: 'UTC' } }));
    const shown = [];
    dom.win.Notification = class { static permission = 'granted'; constructor(title) { shown.push(title); } };
    const commands = createCommands();
    const alerts = mountAlerts({ map: null, getState: () => ({ events: [] }), host: dom.host, commands, storage });
    alerts.pushAlert({ id: 'a', title: 'Quiet one' });
    for (const fn of dom.win.timeouts.values()) fn();
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(shown, []);
    assert.equal((await commands.run('alerts.list', {})).result.alerts.length, 1);
  });
});

test('snoozing the only rule schedules a wake at the end; reports from the snooze stay silent, later ones alert', async () => {
  await withDom(async (dom) => {
    const storage = memory();
    const events = [flood('old')];
    const first = setup(dom, { events, storage });
    await first.commands.run('alerts.rule-add', { type: 'reports', categories: ['flood'] }, { actor: 'person' });
    first.alerts.destroy();
    storage.setItem(RULES_KEY, JSON.stringify(JSON.parse(storage.getItem(RULES_KEY)).map((rule) => ({ ...rule, snoozedUntil: Date.now() + 60 }))));
    const ctx = setup(dom, { events, storage });
    assert.equal(dom.win.timeouts.size, 1, 'a wake is scheduled for the end of the snooze');
    ctx.state.events = [flood('old'), flood('during')];
    ctx.state.lastLoaded = 2;
    tick(dom);
    await new Promise((resolve) => setTimeout(resolve, 80));
    const wake = [...dom.win.timeouts.values()][0];
    dom.win.timeouts.clear(); // the fake does not drop a timer once it has fired
    wake();
    assert.equal(dom.win.timeouts.size, 0, 'the wake is spent');
    assert.equal(dom.win.intervals.size, 1, 'the rule is watching again');
    ctx.state.events = [flood('old'), flood('during'), flood('after')];
    ctx.state.lastLoaded = 3;
    tick(dom);
    assert.deepEqual((await ctx.commands.run('alerts.list', {})).result.alerts.map((item) => item.title), ['Flood after']);
    ctx.alerts.destroy();
    assert.equal(dom.win.timeouts.size, 0);
  });
});

test('the Nearby panel counts every report in range and says when only the first 50 are listed', async () => {
  await withDom(async (dom) => {
    const events = Array.from({ length: 60 }, (_, i) => flood(`n${i}`, { lat: 48.85 + i * 0.001 }));
    const ctx = setup(dom, { events });
    ctx.alerts.open();
    dom.host.querySelectorAll('button[role=tab]').find((tab) => tab.dataset.tab === 'nearby').click();
    assert.match(dom.host.textContent, /60 loaded reports within 100 km\. Only the first 50 are listed\./);
    assert.equal(dom.host.querySelectorAll('li').length, 50);
  });
});

test('missing or out-of-range alert timestamps stay null in alerts.list and render "time not reported"', async () => {
  await withDom(async (dom) => {
    const ctx = setup(dom, { events: [flood('huge', { occurredAt: 1e20 })] });
    ctx.alerts.pushAlert({ id: 'u1', title: 'No timestamp' });
    ctx.alerts.pushAlert({ id: 'u2', title: 'Out of range', at: 1e20 });
    ctx.alerts.open();
    assert.match(dom.host.textContent, /time not reported/);
    const listed = (await ctx.commands.run('alerts.list', {})).result;
    assert.equal(listed.alerts.find((a) => a.id === 'u1').at, null);
    assert.equal(listed.alerts.find((a) => a.id === 'u2').at, null);
    const nearby = (await ctx.commands.run('alerts.nearby', { km: 100 })).result;
    assert.equal(nearby.reports[0].at, null);
  });
});

test('map centre longitude wraps cleanly below -540 degrees', async () => {
  await withDom(async (dom) => {
    const commands = createCommands();
    const map = { getCenter: () => ({ lat: 48.85, lng: -717.65 }), getZoom: () => 5, setView() {} };
    mountAlerts({ map, getState: () => ({ events: [flood('a')] }), host: dom.host, commands, storage: memory() });
    const { result } = await commands.run('alerts.nearby', { km: 100 });
    assert.ok(Math.abs(result.origin.lon - 2.35) < 1e-9);
    assert.deepEqual(result.reports.map((r) => r.id), ['a']);
  });
});

test('rule form fallback without commands catches validation errors cleanly', async () => {
  await withDom(async (dom) => {
    const alerts = mountAlerts({ map: null, getState: () => ({ events: [] }), host: dom.host, storage: memory() });
    alerts.open();
    dom.host.querySelectorAll('button[role=tab]').find((tab) => tab.dataset.tab === 'rules').click();
    const form = dom.host.querySelector('form');
    form.querySelector('select[name=type]').value = 'reports';
    form.dispatchEvent({ type: 'submit' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.match(dom.host.querySelector('.lm-alerts-error').textContent, /at least one filter/);
  });
});
