import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mountTraffic} from '../src/traffic/index.js';
import {FakeNode, withDom} from './alerts-fake-dom.mjs';

const NOW = Date.parse('2026-12-17T09:00:00Z');
const SNAPSHOT = {schema: 'live-map-overlay-snapshot/1', rows: [[-73.78, 40.64, 'k1', 'John F Kennedy Intl', 'large', 'US', 'JFK', 'KJFK', 4]]};
const ship = {id: 'vessel:230123456', objectType: 'vessel', displayName: 'MV Test', identifiers: {mmsi: '230123456'}, latitude: 1, longitude: 2, observedAt: NOW - 1000, observedTrack: []};

// The fake DOM has no Node, firstChild, classList or text nodes; the h() helper and the panel need them.
function patch(dom) {
  globalThis.Node = FakeNode;
  dom.doc.createTextNode = (text) => { const node = new FakeNode('#text', dom.doc); node._text = text; node.isText = true; return node; };
  FakeNode.prototype.prepend ??= function (...nodes) { const rest = this.children.slice(); for (const n of rest) n.parentNode = null; this.children = []; this.append(...nodes, ...rest); };
  if (!Object.getOwnPropertyDescriptor(FakeNode.prototype, 'style')) Object.defineProperty(FakeNode.prototype, 'style', {get() { return (this._style ??= {}); }});
  if (!Object.getOwnPropertyDescriptor(FakeNode.prototype, 'classList')) Object.defineProperty(FakeNode.prototype, 'classList', {get() {
    const node = this;
    return {add: (c) => { node.className = [...new Set([...node.className.split(/\s+/).filter(Boolean), c])].join(' '); }, remove: (c) => { node.className = node.className.split(/\s+/).filter((x) => x && x !== c).join(' '); }};
  }});
  if (!Object.getOwnPropertyDescriptor(FakeNode.prototype, 'firstChild')) Object.defineProperty(FakeNode.prototype, 'firstChild', {get() { return this.children[0] ?? null; }});
}
const mount = (dom, extra = {}) => {
  patch(dom);
  globalThis.CustomEvent ??= class { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } };
  globalThis.dispatchEvent ??= () => true;
  const specs = new Map();
  const commands = {
    register: (spec) => { specs.set(spec.name, spec); return () => specs.delete(spec.name); },
    run: async (name, args) => { try { return {ok: true, data: await specs.get(name).run(args || {})}; } catch (error) { return {ok: false, error: error.message}; } },
  };
  const state = {movingObjects: [ship]};
  const view = mountTraffic({map: null, getState: () => state, host: dom.host, commands, fetchJson: async () => ({}), storage: null, now: () => NOW, timers: dom.win, ...extra});
  return {view, state, commands};
};

test('the search box is not rewritten while it has focus, so a trailing space can be typed', async () => {
  await withDom(async (dom) => {
    mount(dom);
    const search = dom.host.querySelector('input[type="search"]');
    search.focus();
    search.value = 'bar ';
    search.dispatchEvent({type: 'input'});
    assert.equal(search.value, 'bar ');
  });
});

test('a saved vessel type that is not loaded stays a visible option', async () => {
  await withDom(async (dom) => {
    const storage = {getItem: () => JSON.stringify({vesselType: 'Tug'}), setItem: () => true};
    const {view} = mount(dom, {storage});
    view.open?.();
    const select = dom.host.querySelectorAll('select').find((s) => s.getAttribute('aria-label') === 'Vessel type');
    assert.ok(select.querySelectorAll('option').some((o) => o.value === 'Tug'));
    assert.equal(select.value, 'Tug');
  });
});

test('the 5 s refresh keeps the chosen export format and the focused button', async () => {
  await withDom(async (dom) => {
    const {view, commands} = mount(dom);
    view.open();
    await commands.run('traffic.select', {id: ship.id});
    const format = () => dom.host.querySelectorAll('select').find((s) => s.getAttribute('aria-label') === 'Export format');
    format().value = 'kml';
    format().dispatchEvent({type: 'change'});
    const exportButton = () => dom.host.querySelectorAll('button').find((b) => b.textContent === 'Export track');
    exportButton().focus();
    for (const fn of dom.win.intervals.values()) fn();
    assert.equal(format().value, 'kml');
    assert.equal(dom.doc.activeElement, exportButton());
  });
});

test('a failed airport lookup shows an error with Retry; an aborted one leaves newer content alone', async () => {
  await withDom(async (dom) => {
    let fail = true;
    const pending = [];
    const fetchJson = async (url, options = {}) => {
      if (!url.includes('/api/traffic')) return SNAPSHOT;
      if (fail) throw new Error('Network down');
      return new Promise((resolve, reject) => { options.signal.addEventListener('abort', () => reject(new Error('aborted'))); pending.push(resolve); });
    };
    const {commands} = mount(dom, {fetchJson});
    const briefing = () => dom.host.querySelector('.lm-traffic-briefing');
    const failed = await commands.run('traffic.airport', {query: 'KJFK'});
    assert.equal(failed.ok, false);
    assert.match(briefing().textContent, /did not load: Network down/);
    assert.doesNotMatch(briefing().textContent, /Loading/);
    const retry = briefing().querySelectorAll('button').find((b) => b.textContent === 'Retry');
    assert.ok(retry);
    fail = false;
    const first = commands.run('traffic.airport', {query: 'KJFK'});
    await new Promise((r) => setTimeout(r, 0));
    const second = commands.run('traffic.airport', {query: 'KJFK'});
    assert.equal((await first).ok, true, 'an abort by a newer request is not an error');
    assert.match(briefing().textContent, /Loading/);
    assert.doesNotMatch(briefing().textContent, /did not load/);
    pending.at(-1)({metar: {status: 'ok', data: {rawOb: 'KJFK 170851Z', metarType: 'METAR'}}});
    const done = await second;
    assert.equal(done.data.metar.observedAt, null, 'no 1970 date');
  });
});
