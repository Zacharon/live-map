// The first screen: a week of reports on a globe, and what happened near one place.
// See near-model.js for every sentence, light-globe.js for the globe and time-strip.js for the week.
//
// Requests: one brief event feed and the bundled Earth picture; the town list when someone starts
// typing; one weather question for a US place; the street map and its tiles once a place is chosen.
import { formatAge } from '../alerts/nearby.js';
import { createGlobe, markerSize } from '../map/light-globe.js';
import { createCanvasTiles } from '../map/canvas-tiles.js';
import { addOfflineDarkLayer } from '../map/offline-basemap.js';
import { KINDS, kindOf, symbolNode } from '../map/report-symbols.js';
import { createTimeStrip, momentText } from './time-strip.js';
import { workspaceStorage } from './workspace-storage.js';
import {
  DEFAULT_KM, RADII_KM, areaMissed, checkedSources, countryLabel, distanceText, findPlaces, headline, inUnitedStates,
  kindAnswered, missingText, nearSummary, nearestPlace, pointAlerts, readPlaces, savedPlace, sortReports,
  worldMissing, worldReports,
} from './near-model.js';

const PLACE_KEY = 'liveMap.nearPlace';
const RADIUS_KEY = 'liveMap.nearKm';
// A phone reads the list, the kinds and the gaps in one column, so the list starts short there.
const PAGE_ROWS = matchMedia('(max-width: 900px)').matches ? 12 : 40;
const NAMED = 5;
const STALE_MS = 10 * 60000;
const FEED_URL = '/api/events?hours=168&fields=brief';

const page = document.getElementById('nearPage');
const el = (id) => document.getElementById(id);

const state = {
  place: savedPlace(workspaceStorage.getItem(PLACE_KEY)),
  km: RADII_KM.includes(Number(workspaceStorage.getItem(RADIUS_KEY))) ? Number(workspaceStorage.getItem(RADIUS_KEY)) : DEFAULT_KM,
  brief: null,
  failed: false,
  loadedAt: 0,
  alerts: [],
  alertState: 'pending',
  /** Every report in scope: the world, or inside the radius. Kinds and time are applied on top. */
  rows: [],
  summary: null,
  further: [],
  hiddenKinds: new Set(),
  order: null,
  limit: PAGE_ROWS,
  picked: null,
};

/** Builds an element. Text always goes in as text, never as markup. */
function make(tag, { text = '', className = '', ...attributes } = {}, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

const age = (at) => make('time', { text: formatAge(Date.now() - at), datetime: new Date(at).toISOString(), 'data-at': String(at), title: new Date(at).toLocaleString() });
const outLink = (href, text) => (href ? make('a', { href, target: '_blank', rel: 'noopener noreferrer', text }) : make('span', { text }));
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

async function getJson(url, timeoutMs = 20000) {
  const response = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

let placesPromise = null;
function loadPlaces() {
  placesPromise ||= getJson('vendor/natural-earth/places.json').then(readPlaces);
  placesPromise.catch(() => { placesPromise = null; });
  return placesPromise;
}

// ---- Globe, map and time ----

const css = getComputedStyle(page);
const colour = (name) => css.getPropertyValue(name).trim();
const globe = createGlobe(el('nearGlobe'), {
  onPick: (id) => pick(id, { scroll: true }),
  colours: {
    critical: colour('--critical'), high: colour('--high'), medium: colour('--medium'), low: colour('--low'), unknown: colour('--unknown'),
    ground: colour('--chart-paper'), ink: colour('--chart-ink'), picked: colour('--chart-overprint'), plain: colour('--chart-sheet'), line: colour('--chart-rule-strong'),
    font: colour('--font-display'),
  },
});

let listTimer = 0;
const strip = createTimeStrip(el('nearStrip'), {
  onMove(ms, settled) {
    globe.setTime(ms);
    ground?.setTime(ms > Date.now() - 60000 ? null : ms);
    clearTimeout(listTimer);
    if (settled) renderReports();
    else listTimer = setTimeout(renderReports, 120);
  },
});

const order = () => state.order || (state.place ? 'newest' : 'serious');
const inTime = () => state.rows.filter((row) => row.at !== null && row.at <= strip.moment());
// A quiet place still gets something to compare with: the nearest few reports outside the circle.
const furtherOut = () => (state.place ? state.further.filter((row) => row.at !== null && row.at <= strip.moment() && !state.hiddenKinds.has(row.kind)) : []);
const visible = () => sortReports(inTime().filter((row) => !state.hiddenKinds.has(row.kind)), order());

let leaflet = null;
let map = null;
let marks = null;
let ground = null;
let framed = '';

function loadLeaflet() {
  leaflet ||= new Promise((done, fail) => {
    document.head.append(make('link', { rel: 'stylesheet', href: 'vendor/leaflet/leaflet.css' }));
    const script = make('script', { src: 'vendor/leaflet/leaflet.js' });
    script.onload = () => done(window.L);
    script.onerror = () => fail(new Error('map code did not load'));
    document.head.append(script);
  });
  return leaflet;
}

function startMap(L) {
  map = L.map('nearMap', { zoomSnap: 0.5, worldCopyJump: true, zoomControl: false });
  map.attributionControl.setPrefix(false);
  L.control.zoom({ position: 'topright' }).addTo(map);
  // Without the tile server the bundled coastlines still say where things are.
  ground = createCanvasTiles(L, { onFail: () => { addOfflineDarkLayer(map, L); } }).addTo(map);
  marks = L.layerGroup().addTo(map);
}

/** Moves the map out far enough to show the place and a report beyond the circle. */
function showBoth(row) {
  if (!map) return;
  const { place } = state;
  const lon = row.lon + Math.round((place.lon - row.lon) / 360) * 360;
  map.fitBounds([[place.lat, place.lon], [row.lat, lon]], { padding: [60, 60], animate: !calm() });
}

function pinNode(row) {
  const ring = row.kind === 'earthquake';
  const node = make('span', { className: `near-pin${ring ? ' is-ring' : ''}${row.id === state.picked ? ' is-picked' : ''}`, 'data-severity': row.severity });
  if (!ring) node.append(symbolNode(row.kind));
  node.style.width = node.style.height = '100%';
  return node;
}

async function drawMap(rows) {
  const { place, km } = state;
  let L;
  try { L = await loadLeaflet(); } catch { el('nearMap').textContent = 'The street map did not load. The list still has every report.'; return; }
  if (place !== state.place || km !== state.km) return;
  if (!map) startMap(L);
  const frame = `${place.lat},${place.lon},${km}`;
  if (frame !== framed) {
    map.invalidateSize();
    map.fitBounds(L.latLng(place.lat, place.lon).toBounds(km * 2000), { padding: [16, 16], animate: false });
    framed = frame;
  }
  marks.clearLayers();
  marks.addLayer(L.circle([place.lat, place.lon], { radius: km * 1000, color: colour('--chart-ink-soft'), weight: 1, dashArray: '3 5', fill: false, interactive: false }));
  // Least serious first, so nothing small hides something large.
  sortReports([...rows, ...furtherOut()], 'serious').reverse().forEach((row, index) => {
    // Keep a pin on the same side of the date line as the place.
    const lon = row.lon + Math.round((place.lon - row.lon) / 360) * 360;
    const size = Math.max(10, markerSize(row) * 2.4);
    const pin = L.marker([row.lat, lon], { icon: L.divIcon({ className: '', html: pinNode(row), iconSize: [size, size] }), title: row.title, keyboard: false, zIndexOffset: index * 10 });
    pin.on('click', () => pick(row.id, { scroll: true }));
    marks.addLayer(pin);
  });
  marks.addLayer(L.marker([place.lat, place.lon], { icon: L.divIcon({ className: 'near-pin is-home', iconSize: [14, 14] }), interactive: false, keyboard: false, zIndexOffset: -1000 }));
}

// ---- The list ----

// How sure, then who. The full wording is in the opened row.
const SURE_WORDS = { checked: 'Checked by', early: 'Automatic, from', listed: 'Listed by' };

function facts(row) {
  const actions = make('div', { className: 'near-actions' }, outLink(row.sourceUrl, `Open at ${row.source}`));
  if (!state.place) {
    const near = make('button', { type: 'button', text: 'What else happened near here' });
    near.addEventListener('click', async () => {
      try {
        const town = nearestPlace(await loadPlaces(), row);
        if (town && town.distanceKm <= 500) choose(town);
        else near.replaceWith(make('span', { text: 'No town on our list within 500 km.' }));
      } catch { near.replaceWith(make('span', { text: 'The town list did not load.' })); }
    });
    actions.prepend(near);
  }
  return make('div', { className: 'near-more-facts' },
    make('p', { text: `${row.magnitude === null ? '' : `${row.title}. `}${row.text}.` }),
    ...(row.felt ? [make('p', { text: `${row.felt}.` })] : []),
    make('p', { text: `${row.ongoing ? 'Still going. Last update' : 'Reported for'} ${new Date(row.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}. ${row.severity === 'unknown' ? 'Not rated.' : `Rated ${row.severity}.`}` }),
    actions);
}

function rowItem(row) {
  const quake = row.magnitude !== null;
  const picked = row.id === state.picked;
  const mark = make('span', { className: 'near-mark', 'data-severity': row.severity, 'aria-hidden': 'true' }, quake ? row.magnitude.toFixed(1) : symbolNode(row.kind));
  // An earthquake is known by where it was. Everything else has a name, and a warning's name can carry its area.
  const title = quake ? row.where || row.title : row.where ? row.title.replace(/: .*$/, '') : row.title;
  const pair = (left, right) => make('span', { className: 'near-pair' }, left, ...(right ? [right] : []));
  const source = make('span', { className: 'near-line', text: `${SURE_WORDS[row.sure]} ${row.source}` });
  const button = make('button', { type: 'button', 'aria-expanded': String(picked) }, mark,
    make('span', { className: 'near-body' },
      pair(make('strong', { text: title }), row.distanceKm === null ? null : make('span', { className: 'near-far', text: distanceText(row.distanceKm) })),
      ...(quake ? [] : [make('span', { className: 'near-line', text: row.where || kindOf(row.kind).one })]),
      pair(source, age(row.at))));
  button.addEventListener('click', () => pick(picked ? null : row.id));
  button.addEventListener('pointerenter', () => { if (!state.place) globe.hover(row.id); });
  button.addEventListener('pointerleave', () => { if (!state.place) globe.hover(null); });
  return make('li', { className: `near-row${picked ? ' is-picked' : ''}`, 'data-id': row.id }, button, ...(picked ? [facts(row)] : []));
}

const rowNode = (id) => [...el('nearList').querySelectorAll('.near-row')].find((node) => node.dataset.id === id);

function pick(id, { scroll = false } = {}) {
  state.picked = id;
  const rows = visible();
  const at = rows.findIndex((row) => row.id === id);
  if (at >= state.limit) state.limit = at + PAGE_ROWS;
  renderList(rows);
  globe.select(id);
  if (state.place) {
    drawMap(rows);
    const outside = state.further.find((row) => row.id === id);
    if (outside) showBoth(outside);
  }
  else if (at >= 0) globe.flyTo(rows[at]);
  const node = id && rowNode(id);
  if (!node) return;
  if (scroll) node.scrollIntoView({ block: 'center', behavior: calm() ? 'auto' : 'smooth' });
  else node.querySelector('button').focus({ preventScroll: true });
}

function renderList(rows) {
  const further = furtherOut();
  const live = strip.moment() >= Date.now() - 3600000;
  el('nearFeedTitle').textContent = !state.brief ? 'Reports this week' : `${rows.length.toLocaleString()} ${rows.length === 1 ? 'report' : 'reports'} ${live ? 'this week' : `up to ${momentText(strip.moment())}`}`;
  page.querySelectorAll('[data-order]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.order === order())));
  const list = el('nearList');
  if (!rows.length && !further.length) {
    let text = 'Loading reports.';
    if (state.failed && !state.brief) text = 'The reports did not load. This is a problem on our side or with your connection, not a sign that nothing happened.';
    else if (state.brief && state.rows.length) text = 'Nothing matches. Turn a kind of report back on, or move the time forward.';
    else if (state.brief) text = state.place ? 'No report inside this distance. Try a wider one.' : 'No source answered with a report.';
    list.replaceChildren(make('p', { className: 'near-empty', text }));
    return;
  }
  const parts = [rows.length ? make('ol', {}, ...rows.slice(0, state.limit).map(rowItem)) : make('p', { className: 'near-empty', text: 'No report inside this distance.' })];
  if (rows.length > state.limit) {
    const more = make('button', { type: 'button', className: 'near-more', text: `Show ${Math.min(PAGE_ROWS, rows.length - state.limit)} more` });
    more.addEventListener('click', () => {
      const next = rows[state.limit].id;
      state.limit += PAGE_ROWS;
      const top = list.scrollTop;
      renderList(rows);
      list.scrollTop = top;
      rowNode(next)?.querySelector('button').focus({ preventScroll: true });
    });
    parts.push(more);
  }
  if (further.length) parts.push(make('h3', { className: 'near-further', text: `Nearest beyond ${distanceText(state.km)}` }), make('ol', {}, ...further.map(rowItem)));
  list.replaceChildren(...parts);
}

function renderKinds() {
  const counts = new Map();
  for (const row of inTime()) counts.set(row.kind, (counts.get(row.kind) || 0) + 1);
  // Near a place, weather warnings are asked for by position and shown with the answer instead.
  const kinds = state.place ? KINDS.filter((kind) => kind.id !== 'warning') : KINDS;
  el('nearKinds').replaceChildren(...kinds.map((kind) => {
    const n = counts.get(kind.id) || 0;
    const lost = Boolean(state.brief) && !n && !kindAnswered(state.brief, kind.id);
    const button = make('button', { type: 'button', 'data-kind': kind.id, className: n ? '' : 'is-empty', 'aria-pressed': String(!state.hiddenKinds.has(kind.id)) },
      symbolNode(kind.id), make('span', { text: kind.label }), make('data', { value: String(n), className: lost ? 'is-lost' : '', text: !state.brief ? '' : lost ? 'no answer' : n.toLocaleString() }));
    button.addEventListener('click', () => {
      if (state.hiddenKinds.has(kind.id)) state.hiddenKinds.delete(kind.id); else state.hiddenKinds.add(kind.id);
      state.limit = PAGE_ROWS;
      renderReports();
      el('nearKinds').querySelector(`[data-kind="${kind.id}"]`)?.focus();
    });
    return make('li', {}, button);
  }));
}

/** Everything that depends on the chosen time, the kinds switched on or the order. */
function renderReports() {
  const rows = visible();
  renderKinds();
  renderList(rows);
  if (state.place) { drawMap(rows); return; }
  let named = 0;
  const places = [];
  globe.setReports(sortReports(rows, 'serious').map((row) => {
    // One name per spot: a big earthquake and its aftershocks would all say the same thing.
    const fresh = named < NAMED && !places.some(([lat, lon]) => Math.abs(lat - row.lat) < 6 && Math.abs(lon - row.lon) < 8);
    if (fresh) { named += 1; places.push([row.lat, row.lon]); }
    return { ...row, named: fresh };
  }));
}

// ---- The answer ----

function clockTime(ms) {
  return new Date(ms).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
}

function alertItem(alert) {
  const now = Date.now();
  const from = alert.from !== null && alert.from > now ? `Starts ${clockTime(alert.from)}. ` : 'In force now. ';
  return make('li', {}, make('strong', { text: alert.title }),
    make('span', { text: `${from}${alert.until ? `Until ${clockTime(alert.until)}. ` : ''}` }), outLink(alert.sourceUrl, alert.office));
}

function renderAnswer() {
  const { place, brief, km, summary } = state;
  if (!place) return;
  el('nearName').textContent = [place.name, countryLabel(place.country)].filter(Boolean).join(', ');
  el('nearRadius').value = String(km);
  el('nearWarnings').replaceChildren(...state.alerts.map(alertItem));
  const title = el('nearTitle');
  const detail = el('nearDetail');
  if (!brief) {
    title.textContent = state.failed ? 'The reports did not load' : `Checking what happened near ${place.name}`;
    detail.textContent = state.failed ? 'This is a problem on our side or with your connection. It says nothing about the place.' : '';
    return;
  }
  const answer = headline(summary, brief, place, { km, now: Date.now(), alerts: state.alerts });
  title.textContent = answer.title;
  detail.textContent = answer.detail;
  if (summary.warningsAround) {
    const n = summary.warningsAround;
    detail.append(` At least ${n} other US weather ${n === 1 ? 'warning is' : 'warnings are'} in force ${inUnitedStates(place) ? `for areas around ${place.name}, not for the town itself` : 'across the border'}.`);
  }
}

function renderNotes() {
  const { place, brief } = state;
  const missing = el('nearMissing');
  const alertState = place ? state.alertState : !brief ? 'pending' : kindAnswered(brief, 'warning') ? 'ok' : 'failed';
  if (!brief) missing.textContent = state.failed ? 'Everything. No report could be loaded.' : 'Loading.';
  else missing.textContent = place ? missingText(brief, place, alertState) : worldMissing(brief);
  el('nearChecked').hidden = !brief;
  if (!brief) return;
  const sources = checkedSources(brief, alertState, place ? state.alerts.length : Number(brief.sourceStatus?.['nws-alerts']?.count) || 0, place ? 'for this place' : 'right now');
  el('nearSources').replaceChildren(...sources.map((source) => make('li', {},
    make('span', { text: source.what }), make('span', {}, outLink(source.url, source.who)),
    make('span', { className: 'near-sure', 'data-sure': { ok: 'checked', off: 'listed', down: 'down' }[source.state], text: source.text }))));
}

function renderChecked() {
  const checked = el('nearCheckedAt');
  el('nearAgain').hidden = !state.brief && !state.failed;
  if (state.failed) checked.textContent = state.brief ? `Could not refresh. Showing reports from ${formatAge(Date.now() - state.loadedAt)}.` : 'The reports did not load.';
  else if (state.brief) checked.textContent = `Checked ${formatAge(Date.now() - state.loadedAt)}`;
}

/** Works out which reports are in scope, then draws everything. */
function render() {
  const { place, brief, km } = state;
  const now = Date.now();
  state.summary = place && brief ? nearSummary(brief, place, { km, now, alertIds: state.alerts.map((alert) => alert.id) }) : null;
  state.rows = place ? state.summary?.rows || [] : worldReports(brief, { now });
  state.further = state.summary?.further || [];
  el('nearPick').hidden = Boolean(place);
  el('nearAnswer').hidden = !place;
  el('nearGlobe').hidden = el('nearZoom').hidden = Boolean(place);
  el('nearMap').hidden = !place;
  el('nearKey').hidden = Boolean(place);
  document.title = place ? `Near ${place.name} | Live Map` : 'Live Map | What happened near a place you care about';
  strip.setReports(state.rows, now);
  renderAnswer();
  renderReports();
  renderNotes();
  renderChecked();
}

// ---- Loading ----

let feedToken = 0;
let toured = false;
async function loadFeed() {
  const token = ++feedToken;
  el('nearAgain').disabled = true;
  try {
    const brief = await getJson(FEED_URL);
    if (!Array.isArray(brief?.events)) throw new Error('unexpected answer');
    if (token !== feedToken) return;
    state.brief = brief;
    state.failed = false;
    // The feed can come from a shared cache, so count from when it was made.
    state.loadedAt = Math.min(Date.now(), Number(brief.generatedAt) || Date.now());
  } catch {
    if (token !== feedToken) return;
    state.failed = true;
  }
  el('nearAgain').disabled = false;
  render();
  // Once per visit, turn to the most serious report of the week. After that the globe is the reader's.
  if (!toured && !state.place && state.rows.length) {
    toured = true;
    globe.flyTo(sortReports(state.rows)[0]);
  }
}

let alertToken = 0;
async function loadAlerts() {
  const token = ++alertToken;
  const { place } = state;
  if (!place) return;
  if (!inUnitedStates(place)) { state.alertState = 'outside'; return; }
  let alerts = [];
  let result = 'failed';
  try {
    alerts = pointAlerts(await getJson(`https://api.weather.gov/alerts/active?point=${place.lat.toFixed(2)},${place.lon.toFixed(2)}`, 12000), place);
    result = 'ok';
  } catch { /* the screen says warnings could not be checked */ }
  if (token !== alertToken) return;
  state.alerts = alerts;
  state.alertState = result;
  render();
}

const refresh = () => { loadFeed(); loadAlerts(); };

function show(place) {
  Object.assign(state, { place, alerts: [], alertState: 'pending', order: null, limit: PAGE_ROWS, picked: null });
  globe.select(null);
  loadAlerts();
  render();
  scrollTo(0, 0);
}

function choose(place) {
  show(savedPlace(place));
  workspaceStorage.setItem(PLACE_KEY, JSON.stringify(state.place));
  input.value = '';
  search();
  el('nearTitle').focus();
}

// ---- Search ----

const input = el('nearInput');
const help = el('nearHelp');
let searchToken = 0;
let found = [];

function matchButton(place) {
  const where = [countryLabel(place.country), place.near ? `near ${place.near}` : ''].filter(Boolean).join(', ');
  const button = make('button', { type: 'button' }, make('strong', { text: place.name }), make('small', { text: where }));
  button.addEventListener('click', () => choose(place));
  return make('li', {}, button);
}

async function search() {
  const token = ++searchToken;
  const query = input.value.trim();
  const matches = el('nearMatches');
  const clear = (message) => { found = []; matches.hidden = true; matches.replaceChildren(); help.textContent = message; };
  if (query.length < 2) { clear(''); return; }
  let places;
  try { places = await loadPlaces(); } catch {
    if (token === searchToken) clear('The town list did not load. Check your connection and type again.');
    return;
  }
  if (token !== searchToken) return;
  found = findPlaces(places, query);
  if (!found.length) { clear(`No town called "${query}" on our list of ${places.length.toLocaleString()}. Try the nearest larger town.`); return; }
  matches.hidden = false;
  matches.replaceChildren(...found.map(matchButton));
  help.textContent = areaMissed(found[0], query)
    ? 'Our list has countries, not states or regions. Pick one above only if it is the right town.'
    : `${found.length} ${found.length === 1 ? 'match' : 'matches'}`;
}

function useLocation() {
  if (!navigator.geolocation) { help.textContent = 'This browser cannot share a location. Type a town instead.'; return; }
  help.textContent = 'Asking your browser for your location.';
  navigator.geolocation.getCurrentPosition(async ({ coords }) => {
    try {
      const town = nearestPlace(await loadPlaces(), { lat: coords.latitude, lon: coords.longitude });
      if (!town) throw new Error('empty list');
      choose(town);
    } catch { help.textContent = 'The town list did not load. Type a town instead.'; }
  }, () => { help.textContent = 'Your browser did not share a location. Type a town instead.'; }, { maximumAge: 600000, timeout: 15000 });
}

function start() {
  input.addEventListener('focus', () => { loadPlaces().catch(() => {}); });
  input.addEventListener('input', search);
  el('nearForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    await search();
    if (!found.length) return;
    if (areaMissed(found[0], input.value)) el('nearMatches').querySelector('button')?.focus();
    else choose(found[0]);
  });
  el('nearLocate').addEventListener('click', useLocation);
  page.querySelectorAll('[data-near-place]').forEach((button) => button.addEventListener('click', () => choose(savedPlace(button.dataset.nearPlace))));
  page.querySelectorAll('[data-order]').forEach((button) => button.addEventListener('click', () => { state.order = button.dataset.order; state.limit = PAGE_ROWS; renderList(visible()); el('nearList').scrollTop = 0; }));
  page.querySelectorAll('[data-zoom]').forEach((button) => button.addEventListener('click', () => globe.zoomBy(Number(button.dataset.zoom))));
  el('nearChange').addEventListener('click', () => {
    const { lat, lon } = state.place;
    workspaceStorage.setItem(PLACE_KEY, '');
    show(null);
    globe.flyTo({ lat, lon }, 1);
    input.focus({ preventScroll: true });
  });
  el('nearRadius').replaceChildren(...RADII_KM.map((km) => make('option', { value: String(km), text: distanceText(km) })));
  el('nearRadius').addEventListener('change', (event) => {
    state.km = Number(event.target.value);
    state.limit = PAGE_ROWS;
    workspaceStorage.setItem(RADIUS_KEY, String(state.km));
    render();
  });
  el('nearAgain').addEventListener('click', refresh);
  setInterval(() => {
    page.querySelectorAll('time[data-at]').forEach((node) => { node.textContent = formatAge(Date.now() - Number(node.dataset.at)); });
    renderChecked();
  }, 60000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - state.loadedAt > STALE_MS) refresh();
  });
  render();
  refresh();
  document.body.dataset.liveMapReady = '1';
}

start();
