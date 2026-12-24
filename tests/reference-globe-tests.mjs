// Reference globe: atlas labels, estimated orbit display, playback, follow and
// the 2D fallback. Offline; uses the real SGP4 ISS example, never a live feed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {catalogPositions, solveTrack, TRACK_STEPS} from '../src/map/orbit.js';
import {
  GEO_CITIES, GEO_WATER, GEO_LABEL_CREDIT, GEO_LABEL_RANGES, declutter, labelMaxHeight, labelsForHeight, waterLabelText,
} from '../src/map/celestial-geography.js';
import {
  DEFAULT_PLAYBACK_SPEED, FOLLOW_OFFSET_M, ORBIT_FOLLOW_EVENT, PLAYBACK_SPEEDS, advanceCursor, ageStyle, bearingDeg, clampCursor,
  frameOrbitView, inertialSpeedKmS, interpolateFix, orbitFacts, spacecraftLabel, splitTrack, trackBounds,
} from '../src/map/celestial-orbit.js';
import {createCelestialScene} from '../src/map/celestial-scene.js';
import {createOrbitDesk} from '../src/map/orbit-desk.js';

const ISS = solveTrack(null);

// ---------- Geography ----------
test('atlas labels are bounded, valid and thin out with altitude', () => {
  assert.ok(GEO_CITIES.length >= 60 && GEO_CITIES.length <= 120, 'a curated set, not a gazetteer');
  for (const label of [...GEO_CITIES, ...GEO_WATER]) {
    assert.ok(Math.abs(label.lat) <= 90 && Math.abs(label.lon) <= 180, label.name);
    assert.ok([1, 2, 3].includes(label.tier), label.name);
    assert.ok(labelMaxHeight(label) > 0, label.name);
  }
  assert.equal(new Set(GEO_CITIES.map((c) => c.name)).size, GEO_CITIES.length, 'no duplicate cities');
  assert.ok(GEO_LABEL_RANGES.city[1] > GEO_LABEL_RANGES.city[2] && GEO_LABEL_RANGES.city[2] > GEO_LABEL_RANGES.city[3]);
  const whole = labelsForHeight(20_000_000).filter((l) => l.kind === 'city');
  const regional = labelsForHeight(3_000_000).filter((l) => l.kind === 'city');
  assert.ok(whole.length > 10 && whole.length <= 25, `whole-Earth view keeps it readable (${whole.length})`);
  assert.equal(regional.length, GEO_CITIES.length);
  assert.ok(labelsForHeight(60_000_000).length === 0, 'far out in space nothing is labelled');
  assert.deepEqual(labelsForHeight(Number.NaN), [], 'a missing camera height shows nothing rather than guessing');
  assert.match(GEO_LABEL_CREDIT, /Natural Earth \(public domain\)/);
  assert.equal(waterLabelText('Red Sea'), 'R E D   S E A');
});

test('declutter keeps the more important label when two collide', () => {
  const shown = declutter([
    {id: 'minor', tier: 3, x: 100, y: 100, w: 60, h: 16},
    {id: 'major', tier: 1, x: 110, y: 104, w: 60, h: 16},
    {id: 'apart', tier: 3, x: 400, y: 300, w: 60, h: 16},
  ]);
  assert.deepEqual([...shown].sort(), ['apart', 'major']);
});

// ---------- Orbit display math ----------
test('ISS estimate: altitude and inertial speed match published orbit figures', () => {
  assert.equal(ISS.length, TRACK_STEPS);
  const facts = orbitFacts(ISS, 45, {name: 'ISS (ZARYA)', norad: 25544, ageState: 'fresh'});
  assert.ok(facts.altitudeKm > 380 && facts.altitudeKm < 440, `altitude ${facts.altitudeKm}`);
  assert.ok(facts.speedKmS > 7.55 && facts.speedKmS < 7.75, `speed ${facts.speedKmS}`);
  assert.equal(facts.norad, 25544);
  assert.match(spacecraftLabel(facts), /^ISS \(ZARYA\) · \d{3} km · estimate$/);
  assert.equal(orbitFacts(ISS, 45, {name: '<img src=x>'}).name, 'img srcx', 'names are reduced to plain text');
});

test('missing or broken samples stay unknown instead of being invented', () => {
  assert.equal(interpolateFix([], 3), null);
  assert.equal(orbitFacts(null, 0), null);
  assert.equal(spacecraftLabel(null), '');
  assert.equal(inertialSpeedKmS([ISS[0]], 0), null, 'one sample has no speed');
  const broken = [ISS[0], {...ISS[1], altitude: Number.NaN}];
  assert.equal(inertialSpeedKmS(broken, 0), null);
  assert.equal(orbitFacts(broken, 0).speedKmS, null);
  assert.equal(inertialSpeedKmS([ISS[0], {...ISS[1], observedAt: ISS[0].observedAt}], 0), null, 'no time step, no speed');
  assert.equal(frameOrbitView([]), null);
  assert.equal(trackBounds([{latitude: Number.NaN}]), null);
});

test('interpolation stays inside the computed window and crosses the antimeridian the short way', () => {
  const mid = interpolateFix(ISS, 10.5);
  assert.ok(mid.observedAt > ISS[10].observedAt && mid.observedAt < ISS[11].observedAt);
  assert.deepEqual(interpolateFix(ISS, 999), {...ISS.at(-1)}, 'never extrapolates past the last sample');
  assert.deepEqual(interpolateFix(ISS, -5), {...ISS[0]});
  const wrap = [{latitude: 0, longitude: 179, altitude: 4e5, observedAt: 0}, {latitude: 0, longitude: -179, altitude: 4e5, observedAt: 60000}];
  assert.ok(Math.abs(Math.abs(interpolateFix(wrap, 0.5).longitude) - 180) < 1e-9);
  const {past, future, fix} = splitTrack(ISS, 20.25);
  assert.deepEqual(past.at(-1), fix);
  assert.deepEqual(future[0], fix);
  assert.equal(past.length + future.length, ISS.length + 2);
  assert.equal(clampCursor(ISS, 'x'), 0);
  const heading = bearingDeg(ISS[44], ISS[45]);
  assert.ok(heading >= 0 && heading < 360);
});

test('playback advances in orbital minutes and stops at the end of the estimate', () => {
  assert.ok(PLAYBACK_SPEEDS.includes(DEFAULT_PLAYBACK_SPEED));
  assert.deepEqual(advanceCursor(10, 1000, 60, 91), {cursor: 11, ended: false});
  assert.deepEqual(advanceCursor(10, 1000, 1, 91).cursor.toFixed(4), (10 + 1 / 60).toFixed(4));
  assert.deepEqual(advanceCursor(89.9, 5000, 300, 91), {cursor: 90, ended: true});
  assert.deepEqual(advanceCursor(5, 0, 60, 91), {cursor: 5, ended: false});
  assert.deepEqual(advanceCursor(5, 1000, 0, 91), {cursor: 5, ended: false});
});

test('element age keeps the 2D line grammar on the globe', () => {
  assert.equal(ageStyle('fresh').dashed, false);
  for (const state of ['dated', 'stale', 'unknown']) {
    assert.equal(ageStyle(state).dashed, true, state);
    assert.ok(ageStyle(state).alpha < 1, state);
  }
  const view = frameOrbitView(ISS);
  assert.ok(view.height >= 17_000_000 && Math.abs(view.lat) <= 90);
  const [[south, west], [north, east]] = trackBounds(ISS);
  assert.ok(south < north && west < east && north <= 52 && south >= -52, 'ISS inclination bounds the track');
  assert.ok(FOLLOW_OFFSET_M > 1_000_000);
});

// ---------- Fake Cesium for the scene layer ----------
function fakeCesium() {
  const R = 6378137;
  class Cartesian3 {
    constructor(x = 0, y = 0, z = 0) { Object.assign(this, {x, y, z}); }
    static fromDegrees(lon, lat, h = 0) {
      const φ = lat * Math.PI / 180, λ = lon * Math.PI / 180, r = R + h;
      return Object.assign(new Cartesian3(r * Math.cos(φ) * Math.cos(λ), r * Math.cos(φ) * Math.sin(λ), r * Math.sin(φ)), {lon, lat, h});
    }
    static normalize(a, out) { const m = Math.hypot(a.x, a.y, a.z); return Object.assign(out, {x: a.x / m, y: a.y / m, z: a.z / m}); }
    static subtract(a, b, out) { return Object.assign(out, {x: a.x - b.x, y: a.y - b.y, z: a.z - b.z}); }
    static dot(a, b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
  }
  class Collection {
    constructor() { this.items = []; }
    add(spec) { const item = {...spec}; this.items.push(item); return item; }
    removeAll() { this.items.length = 0; }
    get length() { return this.items.length; }
  }
  const handlers = [];
  const camera = {
    positionWC: Cartesian3.fromDegrees(10, 40, 20_000_000), positionCartographic: {height: 20_000_000}, center: {lon: 10, lat: 40},
    views: [], flights: [], cancelled: 0,
    setView(view) { this.views.push(view); this.positionWC = view.destination; this.positionCartographic = {height: view.destination.h}; this.center = view.destination; },
    flyTo(flight) { this.flights.push(flight); },
    cancelFlight() { this.cancelled += 1; },
  };
  const primitives = {list: [], add(p) { this.list.push(p); return p; }, remove(p) { this.list = this.list.filter((x) => x !== p); }};
  const scene = {
    primitives, canvas: {}, renders: 0, requestRender() { this.renders += 1; },
    skyBox: {show: false}, skyAtmosphere: {brightnessShift: -0.08, saturationShift: -0.1},
  };
  const credits = [];
  const viewer = {
    scene, camera, canvas: {clientWidth: 1000, clientHeight: 800},
    clock: {currentTime: {iso: 'start'}},
    creditDisplay: {addStaticCredit: (c) => credits.push(c)},
  };
  const Cesium = {
    Cartesian3, Cartesian2: class { constructor(x, y) { Object.assign(this, {x, y}); } },
    Color: {fromCssColorString: (css) => ({css, withAlpha(a) { return {css, a}; }})},
    Material: {fromType: (type, uniforms) => ({type, uniforms})},
    LabelStyle: {FILL_AND_OUTLINE: 2}, HorizontalOrigin: {LEFT: 1, CENTER: 0}, VerticalOrigin: {CENTER: 0, BOTTOM: 1},
    PointPrimitiveCollection: Collection, LabelCollection: Collection, BillboardCollection: Collection, PolylineCollection: Collection,
    Credit: class { constructor(text) { this.text = text; } },
    JulianDate: {fromDate: (date) => ({iso: date.toISOString()}), now: () => ({iso: 'now'})},
    Math: {toRadians: (d) => d * Math.PI / 180},
    SceneTransforms: {worldToWindowCoordinates: (_scene, p) => ({x: 500 + (p.lon - camera.center.lon) * 6, y: 400 - (p.lat - camera.center.lat) * 6})},
    ScreenSpaceEventType: {LEFT_DOWN: 'LEFT_DOWN', RIGHT_DOWN: 'RIGHT_DOWN', MIDDLE_DOWN: 'MIDDLE_DOWN', WHEEL: 'WHEEL', PINCH_START: 'PINCH_START'},
    ScreenSpaceEventHandler: class {
      constructor() { this.actions = {}; this.destroyed = false; handlers.push(this); }
      setInputAction(fn, type) { this.actions[type] = fn; }
      destroy() { this.destroyed = true; }
    },
  };
  return {Cesium, viewer, scene, camera, handlers, credits, primitives};
}

function fakeCanvasDocument() {
  const context = new Proxy({}, {get: (target, key) => (key in target ? target[key] : () => {}), set: (target, key, value) => { target[key] = value; return true; }});
  globalThis.document = {createElement: () => ({getContext: () => context, width: 0, height: 0})};
}

function sceneHarness() {
  fakeCanvasDocument();
  const fake = fakeCesium();
  const events = [];
  const container = {dataset: {}, dispatchEvent: (event) => events.push(event)};
  let viewChanges = 0;
  const celestial = createCelestialScene(fake.Cesium, fake.viewer, container, {onFollowEnd: () => { viewChanges += 1; }});
  return {...fake, container, events, celestial, viewChanges: () => viewChanges};
}

test('globe labels follow altitude and the horizon, with credit', () => {
  const h = sceneHarness();
  h.celestial.updateGeoLabels();
  const whole = Number(h.container.dataset.globeGeoLabels);
  assert.ok(whole > 3 && whole <= 25, `whole-Earth labels ${whole}`);
  assert.ok(h.credits.some((c) => /Natural Earth/.test(c.text)));
  const [, text] = h.primitives.list;
  const visible = text.items.filter((l) => l.show).map((l) => l.text);
  assert.ok(visible.includes('Rome') === false, 'tier-3 cities wait for a closer camera');
  assert.ok(!visible.includes('Sydney'), 'the far side of the globe is not labelled');
  h.camera.setView({destination: h.Cesium.Cartesian3.fromDegrees(12, 42, 2_500_000)});
  h.celestial.updateGeoLabels();
  const close = text.items.filter((l) => l.show).map((l) => l.text);
  assert.ok(close.includes('Rome'), 'regional view names nearby cities');
  h.celestial.setLabels(false);
  assert.equal(h.container.dataset.globeGeoLabels, '0');
  assert.equal(h.container.dataset.globeGeoLabelsOn, 'off');
});

test('orbit arc, spacecraft, orbital-time sunlight and space view', () => {
  const h = sceneHarness();
  const meta = {key: 'demo|1', name: 'ISS (ZARYA)', norad: 25544, ageState: 'fresh'};
  h.celestial.setOrbit(ISS, 45.5, meta);
  assert.equal(h.container.dataset.globeOrbitPoints, '91');
  assert.equal(h.container.dataset.globeOrbitAge, 'fresh');
  assert.equal(h.container.dataset.globeSpaceView, 'on');
  assert.equal(h.scene.skyBox.show, true, 'local star box in space view');
  const fix = interpolateFix(ISS, 45.5);
  assert.equal(h.viewer.clock.currentTime.iso, new Date(fix.observedAt).toISOString(), 'sunlight follows orbital time');
  const [, , lines, , glyphs, text] = h.primitives.list;
  assert.equal(lines.length, 4, 'ground track, past, ahead and drop line');
  assert.equal(lines.items[2].material.type, 'PolylineGlow', 'fresh elements glow');
  assert.equal(glyphs.length, 2, 'spacecraft glyph and highlight reticle');
  assert.match(text.items[0].text, /^ISS \(ZARYA\) · \d{3} km · estimate$/);
  assert.ok(h.celestial.isSpacecraft({id: glyphs.items[0].id}));
  assert.ok(!h.celestial.isSpacecraft({id: 'event:1'}));

  h.celestial.setOrbit(ISS, 45.5, {...meta, ageState: 'stale'});
  assert.equal(lines.items[2].material.type, 'PolylineDash', 'stale elements are dashed');

  h.celestial.setOrbit(null);
  assert.equal(lines.length, 0);
  assert.equal(h.container.dataset.globeOrbitPoints, undefined);
  assert.equal(h.scene.skyBox.show, false, 'event view keeps its original look');
  assert.equal(h.scene.skyAtmosphere.brightnessShift, -0.08);
  assert.equal(h.viewer.clock.currentTime.iso, 'now');
});

test('follow keeps the spacecraft centred until the user takes the camera', () => {
  const h = sceneHarness();
  assert.equal(h.celestial.setFollow(true), false, 'nothing to follow without a track');
  h.celestial.setOrbit(ISS, 10, {key: 'a', name: 'ISS', ageState: 'fresh'});
  assert.equal(h.celestial.setFollow(true, 'control'), true);
  assert.equal(h.container.dataset.globeOrbitFollow, 'on');
  assert.equal(h.events.at(-1).type, ORBIT_FOLLOW_EVENT);
  h.celestial.setOrbit(ISS, 20, {key: 'a', name: 'ISS', ageState: 'fresh'});
  const last = h.camera.views.at(-1).destination;
  assert.ok(Math.abs(last.lat - ISS[20].latitude) < 1e-6 && Math.abs(last.lon - ISS[20].longitude) < 1e-6);
  assert.ok(Math.abs(last.h - (ISS[20].altitude + FOLLOW_OFFSET_M)) < 1);
  h.handlers[0].actions.LEFT_DOWN();
  assert.equal(h.celestial.isFollowing(), false, 'a drag ends follow');
  assert.deepEqual(h.events.at(-1).detail, {following: false, reason: 'camera'});
  assert.equal(h.viewChanges(), 1, 'the app learns the new view once');
  const views = h.camera.views.length;
  h.celestial.setOrbit(ISS, 30, {key: 'a', name: 'ISS', ageState: 'fresh'});
  assert.equal(h.camera.views.length, views, 'camera stays where the user left it');
  h.celestial.setFollow(true);
  h.celestial.setFollow(false, 'view');
  assert.equal(h.viewChanges(), 1, 'programmed views report themselves');
  assert.equal(h.celestial.frameOrbit(), true);
  assert.ok(h.camera.flights.at(-1).destination.h >= 17_000_000);
  h.celestial.destroy();
  assert.ok(h.handlers[0].destroyed);
  assert.equal(h.primitives.list.length, 0);
});

// ---------- Desk: time controls, camera actions, 2D fallback ----------
class FakeNode {
  constructor(tag, text = '') {
    Object.assign(this, {tagName: tag.toUpperCase(), children: [], parent: null, dataset: {}, attributes: {}, listeners: {}, hidden: false, disabled: false, ownText: text, value: ''});
  }
  set textContent(value) { this.children = []; this.ownText = String(value); }
  get textContent() { return this.ownText + this.children.map((c) => c.textContent).join(''); }
  append(...nodes) { for (const item of nodes) { const node = typeof item === 'string' ? new FakeNode('#text', item) : item; node.parent = this; this.children.push(node); } }
  replaceChildren(...nodes) { this.ownText = ''; this.children = []; this.append(...nodes); }
  insertSibling(offset, nodes) { const list = this.parent.children; for (const n of nodes) n.parent = this.parent; list.splice(list.indexOf(this) + offset, 0, ...nodes); }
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
    let scope = [this];
    for (const part of selector.split(' ')) scope = scope.flatMap((n) => n.all()).filter((n) => n.matches(part));
    return [...new Set(scope)];
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}
class FakeSelect extends FakeNode {
  constructor() { super('select'); this.selected = null; }
  options() { return this.querySelectorAll('option'); }
  get value() { return (this.selected && this.options().includes(this.selected) ? this.selected : this.options()[0])?.value ?? ''; }
  set value(v) { this.selected = this.options().find((o) => o.value === v) || null; }
}

function makeDesk() {
  const panel = new FakeNode('section');
  const select = new FakeSelect();
  const slider = Object.assign(new FakeNode('input'), {type: 'range', value: '45'});
  const file = Object.assign(new FakeNode('input'), {type: 'file'});
  const details = new FakeNode('details');
  details.append(file);
  panel.append(new FakeNode('strong'), new FakeNode('p'), select, slider, new FakeNode('output'), details);
  const docListeners = {};
  globalThis.document = {
    querySelector: (s) => (s === '#orbitDesk' ? panel : null),
    createElement: (tag) => (tag === 'select' ? new FakeSelect() : new FakeNode(tag)),
    addEventListener: (type, fn) => { (docListeners[type] ??= []).push(fn); },
  };
  globalThis.Option = class extends FakeNode { constructor(text, value) { super('option', text); this.value = value ?? text; } };
  globalThis.L = {
    layerGroup: () => ({addTo() { return this; }, remove() {}, clearLayers() {}}),
    polyline: () => ({addTo() { return this; }}),
    circleMarker: () => ({bindTooltip() { return this; }, addTo() { return this; }, setLatLng(ll) { this.ll = ll; }}),
  };
  globalThis.fetch = async () => ({ok: false, text: async () => ''});
  const frames = [];
  globalThis.requestAnimationFrame = (fn) => { frames.push(fn); return frames.length; };
  globalThis.cancelAnimationFrame = (id) => { frames[id - 1] = null; };
  const calls = {orbit: [], follow: [], frame: 0, labels: [], pans: [], fits: []};
  const globe = {
    following: false,
    setOrbit: (track, cursor, meta) => calls.orbit.push(track ? {length: track.length, cursor, meta} : null),
    setOrbitFollow(on) { this.following = on; calls.follow.push(on); },
    orbitFollowing() { return this.following; },
    frameOrbit: () => { calls.frame += 1; return true; },
    setGeoLabels: (on) => calls.labels.push(on),
  };
  const map = {panTo: (ll) => calls.pans.push(ll), fitBounds: (b) => calls.fits.push(b)};
  const toggle = createOrbitDesk(map, () => globe);
  const byData = (key) => panel.all().find((n) => key in n.dataset);
  const runFrame = (t) => { const fn = frames.splice(0).filter(Boolean).at(-1); fn?.(t); };
  const emit = (detail) => { for (const fn of docListeners[ORBIT_FOLLOW_EVENT] || []) fn({detail}); };
  return {toggle, panel, slider, calls, byData, runFrame, emit, frames, status: () => panel.querySelector('output'), globe};
}
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)); };

test('desk controls live inside #orbitDesk and play the estimate in orbital minutes', async () => {
  const desk = makeDesk();
  desk.toggle(true);
  await settle();
  for (const key of ['orbitPlay', 'orbitStepBack', 'orbitStepForward', 'orbitSpeed', 'orbitFollow', 'orbitFrame', 'orbitLabels', 'orbitFacts']) {
    assert.ok(desk.byData(key), `${key} is inside the desk`);
  }
  assert.equal(desk.panel.querySelector('p'), desk.panel.children[1], 'the intro paragraph stays first');
  const facts = desk.byData('orbitFacts').textContent;
  assert.match(facts, /Altitude\d{3} km/);
  assert.match(facts, /Speed7\.\d\d km\/s inertial/);
  assert.match(facts, /NORADNot catalogued/, 'the demo has no catalog row, so no number is invented');
  const first = desk.calls.orbit.at(-1);
  assert.equal(first.length, 91);
  assert.equal(first.cursor, 45);
  assert.equal(first.meta.ageState, 'fresh');

  const play = desk.byData('orbitPlay');
  play.fire('click');
  assert.equal(play.attributes['aria-pressed'], 'true');
  assert.equal(play.textContent, 'Pause');
  assert.equal(desk.status().attributes['aria-live'], 'off', 'playback does not flood screen readers');
  desk.runFrame(1000);
  desk.runFrame(1500);
  assert.equal(desk.calls.orbit.at(-1).cursor, 45.5, 'half a second at 60× is half a minute');
  desk.byData('orbitSpeed').value = '300';
  desk.byData('orbitSpeed').fire('change');
  desk.runFrame(2500);
  assert.equal(desk.calls.orbit.at(-1).cursor, 50.5);
  assert.equal(desk.slider.value, '51');
  desk.runFrame(60_000);
  assert.equal(desk.calls.orbit.at(-1).cursor, 90, 'stops at the last computed sample');
  assert.equal(play.attributes['aria-pressed'], 'false');
  assert.equal(desk.frames.filter(Boolean).length, 0, 'no animation frame left running');
  assert.equal(desk.status().attributes['aria-live'], 'polite');
  play.fire('click');
  assert.equal(desk.calls.orbit.at(-1).cursor, 0, 'play at the end restarts from the window start');
  play.fire('click');

  desk.byData('orbitStepForward').fire('click');
  assert.equal(desk.calls.orbit.at(-1).cursor, 1);
  desk.byData('orbitStepBack').fire('click');
  desk.byData('orbitStepBack').fire('click');
  assert.equal(desk.calls.orbit.at(-1).cursor, 0, 'stepping never leaves the window');
  desk.toggle(false);
});

test('follow, frame and labels act on the globe and fall back to the 2D map', async () => {
  const desk = makeDesk();
  desk.toggle(true);
  await settle();
  const follow = desk.byData('orbitFollow');
  follow.fire('click');
  assert.deepEqual(desk.calls.follow, [true]);
  assert.equal(follow.attributes['aria-pressed'], 'true');
  assert.ok(desk.calls.pans.length > 0, '2D map follows too');
  desk.emit({following: false, reason: 'camera'});
  assert.equal(follow.attributes['aria-pressed'], 'false', 'globe drag releases the button');
  desk.emit({following: false, reason: 'cleared'});
  follow.fire('click');
  desk.byData('orbitFrame').fire('click');
  assert.equal(desk.calls.frame, 1);
  assert.equal(desk.calls.fits.length, 1);
  assert.equal(follow.attributes['aria-pressed'], 'false', 'framing ends follow');
  const labels = desk.byData('orbitLabels');
  labels.fire('click');
  assert.equal(desk.calls.labels.at(-1), false);
  assert.equal(labels.attributes['aria-pressed'], 'false');
  desk.toggle(true);
  assert.equal(desk.calls.labels.at(-1), false, 'rerenders keep the label choice');
  desk.toggle(false);
  assert.equal(desk.calls.orbit.at(-1), null);
  assert.equal(desk.byData('orbitPlay').disabled, true, 'no track, no playback');
});

test('refused orbital times draw nothing and disable the transport', async () => {
  const desk = makeDesk();
  desk.toggle(true);
  await settle();
  const time = desk.byData('orbitTime');
  time.value = new Date(ISS[45].observedAt + 40 * 86400000).toISOString().slice(0, 16);
  time.fire('change');
  await settle();
  assert.match(desk.status().textContent, /^No track drawn/);
  assert.equal(desk.calls.orbit.at(-1), null);
  for (const key of ['orbitPlay', 'orbitFollow', 'orbitFrame']) assert.equal(desk.byData(key).disabled, true, key);
  assert.equal(desk.byData('orbitFacts').textContent, '');
  desk.toggle(false);
});

// ---------- Static guarantees ----------
test('globe sources stay local and the orbit stylesheet stays inside #orbitDesk', () => {
  for (const file of ['src/map/celestial-scene.js', 'src/map/celestial-orbit.js', 'src/map/celestial-geography.js', 'src/map/cesium-adapter.js']) {
    const source = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(source, /fetch\(\s*["'`]https?:/, file);
    assert.doesNotMatch(source, /IonImageryProvider|createWorldTerrain|BingMaps|Ion\.defaultAccessToken = "[^"]/, file);
  }
  const adapter = fs.readFileSync('src/map/cesium-adapter.js', 'utf8');
  assert.match(adapter, /createCelestialScene/);
  assert.match(adapter, /celestial\.isFollowing\(\)/, 'follow does not spam view changes');
  const css = fs.readFileSync('orbit-view.css', 'utf8');
  for (const colour of ['#101214', '#eef0f0', '#ff5aa8']) assert.ok(css.includes(colour), colour);
  assert.match(css, /html\.light #orbitDesk/);
  const topLevel = (selector) => {
    const parts = [''];
    let depth = 0;
    for (const ch of selector) {
      if (ch === '(') depth += 1;
      if (ch === ')') depth -= 1;
      if (ch === ',' && depth === 0) parts.push(''); else parts[parts.length - 1] += ch;
    }
    return parts.map((part) => part.trim());
  };
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '').match(/(^|[{}])\s*([^{}@]+)\{/g) || [];
  assert.ok(rules.length > 10);
  for (const rule of rules) {
    const selector = rule.replace(/^[{}]?\s*/, '').replace(/\{$/, '').trim();
    for (const part of topLevel(selector)) assert.match(part, /^(html\.light )?#orbitDesk\b/, `scoped: ${part}`);
  }
  const docs = fs.readFileSync('docs/SPACE_EXPLORER.md', 'utf8');
  assert.match(docs, /reference-globe-tests/);
  assert.match(docs, /Follow orbit/);
});

test('civil estimates share one time, exclude the selection and refuse expired rows',()=>{
  const row = {NORAD_CAT_ID: 123, OBJECT_NAME: 'TEST SAT', OBJECT_ID: '2025-001A', EPOCH: '2025-01-01T00:00:00Z', MEAN_MOTION: 15.5,
  ECCENTRICITY: .0008, INCLINATION: 51, RA_OF_ASC_NODE: 59, ARG_OF_PERICENTER: 16, MEAN_ANOMALY: 347, BSTAR: 0, MEAN_MOTION_DOT: 0, MEAN_MOTION_DDOT: 0};
  const time = Date.parse(row.EPOCH);
  const peers = catalogPositions([row,{...row,NORAD_CAT_ID:456},{...row,EPOCH:'2020-01-01T00:00:00Z'}], time,456);
  assert.equal(peers.length,1);
  assert.equal(peers[0].observedAt,time);
  assert.equal(peers[0].altitude,solveTrack(row,time)[45].altitude);
  let picked = null;
  const h = sceneHarness();
  h.celestial.setOrbit(ISS,45,{peers,selectPeer:id=>{picked=id;}});
  assert.equal(h.container.dataset.globeCivilCount,'1');
  assert.equal(h.celestial.selectPeer({id:'civil:789'}),false);
  assert.equal(h.celestial.selectPeer({id:'civil:123'}),true);
  assert.equal(picked,'123');
  h.celestial.setOrbit(null);
  assert.equal(h.celestial.selectPeer({id:'civil:123'}),false);
  h.celestial.destroy();
});
