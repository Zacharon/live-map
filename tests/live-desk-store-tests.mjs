import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createPoller } from '../src/live/poller.js';
import { createDeskStore, STALE_AFTER_MS } from '../src/live/desk-store.js';
import { normaliseIncidents } from '../src/live/incident-adapters.js';
import { createIncidentPanel } from '../src/live/incident-panel.js';
import { toWatchEvents } from '../src/live/index.js';
import { FakeNode } from './alerts-fake-dom.mjs';

const json = (name) => JSON.parse(readFileSync(new URL(`./fixtures/live-desk/${name}`, import.meta.url), 'utf8'));
const NOW = Date.parse('2026-12-16T20:05:00Z');

function fakeTimers() {
  let nextId = 1;
  const pending = new Map();
  return {
    setTimeout(fn, ms) { const id = nextId++; pending.set(id, { fn, ms }); return id; },
    clearTimeout(id) { pending.delete(id); },
    get pending() { return pending.size; },
    async fire() { const [id, entry] = [...pending][0] || []; if (!id) return false; pending.delete(id); await entry.fn(); await new Promise((r) => setImmediate(r)); return true; },
    nextDelay() { return [...pending.values()][0]?.ms; },
  };
}
const flush = () => new Promise((resolve) => setImmediate(resolve));

test('poller runs now, then waits after each run; stop() clears the timer and aborts the run in flight', async () => {
  const timers = fakeTimers();
  let runs = 0;
  let signal = null;
  let release;
  const poller = createPoller({ intervalMs: 1000, timers, doc: null, run: (s) => { runs += 1; signal = s; return new Promise((resolve) => { release = resolve; }); } });
  poller.start();
  await flush();
  assert.equal(runs, 1);
  assert.equal(poller.running, true);
  poller.stop();
  assert.equal(signal.aborted, true, 'the request in flight is aborted');
  release();
  await flush();
  assert.equal(timers.pending, 0, 'no timer is left behind');
  assert.equal(runs, 1, 'nothing runs after stop');
  poller.start();
  await flush();
  assert.equal(runs, 2, 'it can be started again');
  poller.stop();
});

test('poller backs off after failures and does not run while inactive', async () => {
  const timers = fakeTimers();
  let active = false;
  let runs = 0;
  const poller = createPoller({ intervalMs: 1000, maxBackoffMs: 4000, timers, doc: null, isActive: () => active, run: async () => { runs += 1; throw new Error('down'); } });
  poller.start();
  await flush();
  assert.equal(runs, 0, 'a hidden page is not polled');
  assert.equal(timers.pending, 1, 'it still checks again later');
  active = true;
  await timers.fire();
  assert.equal(runs, 1);
  assert.equal(timers.nextDelay(), 2000);
  await timers.fire();
  assert.equal(timers.nextDelay(), 4000);
  await timers.fire();
  assert.equal(timers.nextDelay(), 4000, 'capped');
  poller.stop();
  assert.equal(timers.pending, 0);
});

test('poller resumes when the page becomes visible', async () => {
  const timers = fakeTimers();
  const listeners = {};
  const doc = { hidden: true, addEventListener: (type, fn) => { listeners[type] = fn; }, removeEventListener: (type) => { delete listeners[type]; } };
  let runs = 0;
  const poller = createPoller({ intervalMs: 60000, timers, doc, isActive: () => !doc.hidden, run: async () => { runs += 1; } });
  poller.start();
  await flush();
  assert.equal(runs, 0);
  doc.hidden = false;
  listeners.visibilitychange();
  await flush();
  assert.equal(runs, 1);
  poller.stop();
  assert.equal(listeners.visibilitychange, undefined, 'the listener is removed');
});

function makeStore({ fail = false, clock = { now: NOW } } = {}) {
  const timers = fakeTimers();
  const requests = [];
  let changes = 0;
  const fetchJson = async (url) => {
    requests.push(url);
    if (fail) throw new Error('HTTP 502');
    const feed = new URL(url, 'https://x.test').searchParams.get('feed');
    if (feed) return { ok: true, ...normaliseIncidents(feed, json(`${feed}.json`), { now: clock.now }) };
    return { ok: true, items: [], count: 0 };
  };
  const store = createDeskStore({ fetchJson, now: () => clock.now, onChange: () => { changes += 1; }, intervalMs: 1000, timers, doc: null });
  return { store, timers, requests, changes: () => changes, clock };
}

test('only switched-on feeds are fetched, and only after polling starts', async () => {
  const { store, requests } = makeStore();
  store.setActiveFeeds(['seattle-fire']);
  await flush();
  assert.equal(requests.length, 0, 'choosing a feed alone fetches nothing');
  store.startPolling();
  await flush();
  assert.equal(requests.length, 1);
  assert.match(requests[0], /feed=seattle-fire/);
  const seattle = store.feeds().find((entry) => entry.feed.id === 'seattle-fire');
  assert.equal(seattle.state, 'ok');
  assert.ok(seattle.items.length > 0 && seattle.newestAt);
  assert.equal(store.feeds().find((entry) => entry.feed.id === 'sf-police').state, 'idle');
  store.destroy();
});

test('teardown: destroy() stops polling, aborts requests and ignores late answers', async () => {
  const { store, timers, requests, changes } = makeStore();
  store.setActiveFeeds(['seattle-fire', 'austin-traffic']);
  store.startPolling();
  await flush();
  const before = requests.length;
  assert.equal(timers.pending, 1);
  store.destroy();
  assert.equal(timers.pending, 0);
  const seen = changes();
  await timers.fire();
  store.startPolling();
  await flush();
  assert.equal(requests.length, before, 'no request after destroy');
  assert.equal(changes(), seen, 'no change events after destroy');
});

test('a failed feed with nothing to show is failed; one with older rows is stale, and both say why', async () => {
  const bad = makeStore({ fail: true });
  bad.store.setActiveFeeds(['austin-traffic']);
  bad.store.startPolling();
  await flush();
  const failed = bad.store.feeds().find((entry) => entry.feed.id === 'austin-traffic');
  assert.equal(failed.state, 'failed');
  assert.match(failed.error, /502/);
  bad.store.destroy();

  const ctx = makeStore();
  ctx.store.setActiveFeeds(['austin-traffic']);
  ctx.store.startPolling();
  await flush();
  assert.equal(ctx.store.feeds().find((entry) => entry.feed.id === 'austin-traffic').state, 'ok');
  ctx.clock.now += STALE_AFTER_MS + 1000;
  assert.equal(ctx.store.feeds().find((entry) => entry.feed.id === 'austin-traffic').state, 'stale', 'a feed that stops updating is shown stale by age');
  ctx.store.destroy();
});

test('proxy-marked stale copies stay visible as stale', async () => {
  const timers = fakeTimers();
  const store = createDeskStore({ timers, doc: null, now: () => NOW, fetchJson: async () => ({ ok: true, stale: true, staleReason: 'upstream-500', ...normaliseIncidents('austin-traffic', json('austin-traffic.json'), { now: NOW }) }) });
  await store.loadOnce(['austin-traffic']);
  const entry = store.feeds().find((row) => row.feed.id === 'austin-traffic');
  assert.equal(entry.state, 'stale');
  assert.match(entry.error, /last good copy/);
  store.destroy();
});

test('near queries use only placed rows and sort by time; watch events carry id, title, lat and lon', async () => {
  const { store } = makeStore();
  await store.loadOnce(['austin-traffic', 'dallas-police-active']);
  const austin = store.allIncidents().find((row) => row.feedId === 'austin-traffic');
  const near = store.incidentsNear({ lat: austin.lat, lon: austin.lon }, { radiusKm: 30 });
  assert.ok(near.length > 0 && near.every((row) => row.placed && row.distanceKm <= 30));
  assert.ok(near.every((row, index) => index === 0 || Date.parse(near[index - 1].time) >= Date.parse(row.time)));
  assert.ok(store.allIncidents().some((row) => !row.placed), 'unplaced rows exist in the list');
  const events = toWatchEvents(store.allIncidents());
  assert.ok(events.length > 0 && events.every((event) => event.id && event.title && Number.isFinite(event.lat) && Number.isFinite(event.lon)));
  assert.ok(events.every((event) => !event.title.toLowerCase().includes('confirmed')));
  store.destroy();
});

test('a city ticked while a round is still loading is fetched at once', async () => {
  const requests = [];
  const answers = [];
  const store = createDeskStore({ timers: fakeTimers(), doc: null, now: () => NOW, fetchJson: (url) => { requests.push(url); return new Promise((resolve) => { answers.push(resolve); }); } });
  store.setActiveFeeds(['seattle-fire']);
  store.startPolling();
  await flush();
  store.setActiveFeeds(['seattle-fire', 'austin-traffic']);
  await flush();
  assert.equal(requests.length, 2, 'the slow first city does not hold up the second');
  assert.match(requests[1], /feed=austin-traffic/);
  answers[1]({ ok: true, ...normaliseIncidents('austin-traffic', json('austin-traffic.json'), { now: NOW }) });
  await flush();
  assert.equal(store.feeds().find((entry) => entry.feed.id === 'austin-traffic').state, 'ok');
  store.destroy();
});

test('unticking a city takes its calls off the list and the map', async () => {
  const { store } = makeStore();
  store.setActiveFeeds(['seattle-fire', 'austin-traffic']);
  await store.loadOnce(['seattle-fire', 'austin-traffic']);
  const world = { south: -90, west: -180, north: 90, east: 180 };
  const onMap = () => [...new Set(store.incidentsInBounds(world).map((row) => row.feedId))].sort();
  assert.deepEqual(onMap(), ['austin-traffic', 'seattle-fire']);

  const before = globalThis.document;
  FakeNode.prototype.nodeType = 1;
  globalThis.document = { createElement: (tag) => new FakeNode(tag, null), createTextNode: (text) => Object.assign(new FakeNode('span', null), { textContent: text }) };
  try {
    const panel = createIncidentPanel({ store, getView: () => world, flyTo() {}, now: () => NOW });
    const cities = () => [...new Set(panel.root.querySelectorAll('.ld-incident-list')[0].children.map((row) => (/Austin/.test(row.textContent) ? 'Austin' : 'Seattle')))].sort();
    const chip = (id) => panel.root.querySelectorAll('.ld-feed').find((row) => row.querySelector(`#ld-feed-${id}`)).querySelector('.ld-chip').textContent;
    panel.show();
    assert.deepEqual(cities(), ['Austin', 'Seattle']);
    assert.match(chip('austin-traffic'), /rows$/);
    store.setActiveFeeds(['seattle-fire']);
    panel.update();
    assert.deepEqual(cities(), ['Seattle']);
    assert.equal(chip('austin-traffic'), 'Off');
  } finally {
    delete FakeNode.prototype.nodeType;
    globalThis.document = before;
  }
  assert.deepEqual(onMap(), ['seattle-fire']);
  store.destroy();
});
