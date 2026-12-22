// The first screen: pick a place, read what happened near it. See near-model.js for every sentence.
//
// Requests: one brief event feed; the town list when someone starts typing; one weather
// question for a US place; the map code and its tiles once a place is chosen.
import { formatAge } from '../alerts/nearby.js';
import { workspaceStorage } from './workspace-storage.js';
import {
  DEFAULT_KM, RADII_KM, areaMissed, checkedSources, countryLabel, distanceText, findPlaces, headline, inUnitedStates,
  missingText, nearSummary, nearestPlace, pointAlerts, readPlaces, savedPlace, strongestQuakes, uncheckedCore,
} from './near-model.js';

const PLACE_KEY = 'liveMap.nearPlace';
const RADIUS_KEY = 'liveMap.nearKm';
const FIRST_ROWS = 5;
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
  showAll: false,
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

const age = (at) => make('time', at === null ? { text: formatAge(null) } : { text: formatAge(Date.now() - at), datetime: new Date(at).toISOString(), 'data-at': String(at), title: new Date(at).toLocaleString() });
const outLink = (href, text) => (href ? make('a', { href, target: '_blank', rel: 'noopener noreferrer', text }) : make('span', { text }));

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

// ---- The answer ----

const whoSays = (row) => make('span', { className: 'near-who' }, make('span', { className: 'near-sure', 'data-sure': row.sure, text: row.text }), outLink(row.sourceUrl, row.source));

function rowItem(row, number) {
  const facts = make('span', { text: `${distanceText(row.distanceKm)} away, ${row.ongoing ? 'last update ' : ''}` }, age(row.at));
  return make('li', { className: 'near-row', id: `near-${number}` },
    make('span', { className: 'near-number', text: String(number) }),
    make('div', {},
      make('strong', { text: row.title }), facts,
      ...(row.where || row.felt ? [make('span', { className: 'near-soft', text: [row.where, row.felt].filter(Boolean).join('. ') })] : []),
      whoSays(row)));
}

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
  const { place, brief, km } = state;
  if (!place) return;
  el('nearName').textContent = [place.name, countryLabel(place.country)].filter(Boolean).join(', ');
  const title = el('nearTitle');
  const missing = el('nearMissing');
  const list = el('nearList');
  if (!brief) {
    title.textContent = state.failed ? 'The reports did not load' : `Checking what happened near ${place.name}`;
    el('nearDetail').textContent = state.failed ? 'This is a problem on our side or with your connection. It says nothing about the place.' : '';
    missing.hidden = true;
    el('nearWarnings').replaceChildren(...state.alerts.map(alertItem));
    list.replaceChildren();
    el('nearChecked').hidden = true;
    return;
  }
  const now = Date.now();
  const summary = nearSummary(brief, place, { km, now, alertIds: state.alerts.map((alert) => alert.id) });
  const answer = headline(summary, brief, place, { km, now, alerts: state.alerts });
  title.textContent = answer.title;
  el('nearDetail').textContent = answer.detail;
  el('nearWarnings').replaceChildren(...state.alerts.map(alertItem));
  missing.hidden = false;
  missing.textContent = missingText(brief, place, state.alertState);
  missing.classList.toggle('is-warn', uncheckedCore(brief).length > 0 || state.alertState === 'failed');

  const shown = state.showAll ? summary.rows : summary.rows.slice(0, FIRST_ROWS);
  const parts = [];
  for (const [label, rows] of [['Last 24 hours', shown.filter((row) => row.recent)], ['Earlier this week', shown.filter((row) => !row.recent)]]) {
    if (!rows.length) continue;
    parts.push(make('h3', { text: label }), make('ol', {}, ...rows.map((row) => rowItem(row, shown.indexOf(row) + 1))));
  }
  if (shown.length < summary.rows.length) {
    const more = make('button', { type: 'button', className: 'near-more', text: `Show all ${summary.rows.length}` });
    more.addEventListener('click', () => {
      state.showAll = true;
      renderAnswer();
      const next = el(`near-${FIRST_ROWS + 1}`);
      next?.setAttribute('tabindex', '-1');
      next?.focus();
    });
    parts.push(more);
  }
  if (summary.warningsAround) {
    const n = summary.warningsAround;
    parts.push(make('p', { className: 'near-help', text: `At least ${n} other US weather ${n === 1 ? 'warning is' : 'warnings are'} in force ${inUnitedStates(place) ? `for areas around ${place.name}, not for the town itself` : 'across the border'}. ` },
      make('a', { href: '/?view=explore', text: 'See them on the full map' })));
  }
  list.replaceChildren(...parts);

  el('nearChecked').hidden = false;
  el('nearSources').replaceChildren(...checkedSources(brief, state.alertState, state.alerts.length).map((source) => make('li', {},
    make('span', {}, make('span', { text: source.what }), outLink(source.url, source.who)),
    make('span', { className: 'near-sure', 'data-sure': { ok: 'checked', off: 'listed', down: 'down' }[source.state], text: source.text }))));
  drawMap(shown);
}

function renderWorld() {
  const quakes = state.brief ? strongestQuakes(state.brief) : [];
  el('nearWorld').hidden = Boolean(state.place) || !quakes.length;
  el('nearWorldList').replaceChildren(...quakes.map((quake) => make('li', { className: 'near-world-row' },
    make('strong', { text: quake.title }), make('span', { text: `${quake.where}, ` }, age(quake.at)), whoSays(quake))));
}

function render() {
  const { place } = state;
  el('nearPick').hidden = Boolean(place);
  el('nearAnswer').hidden = !place;
  el('nearFresh').hidden = !place && !state.failed;
  document.title = place ? `Near ${place.name} | Live Map` : 'Live Map | What happened near a place you care about';
  el('nearRadius').value = String(state.km);
  renderWorld();
  renderAnswer();
  renderChecked();
}

function renderChecked() {
  const checked = el('nearCheckedAt');
  if (state.failed) checked.textContent = 'Could not refresh.';
  else if (state.brief) checked.textContent = `Checked ${formatAge(Date.now() - state.loadedAt)}.`;
  else checked.textContent = '';
}

// ---- Map ----

let leaflet = null;
let map = null;
let marks = null;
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

async function drawMap(rows) {
  const { place, km } = state;
  let L;
  try { L = await loadLeaflet(); } catch { el('nearSide').hidden = true; return; }
  if (place !== state.place || km !== state.km) return;
  if (!map) {
    map = L.map('nearMap', { scrollWheelZoom: false, zoomSnap: 0.5, worldCopyJump: true });
    map.attributionControl.setPrefix(false);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors' }).addTo(map);
    marks = L.layerGroup().addTo(map);
  }
  const ink = getComputedStyle(document.documentElement).getPropertyValue('--chart-ink').trim();
  const ring = L.circle([place.lat, place.lon], { radius: km * 1000, color: ink, weight: 1.5, dashArray: '4 5', fill: false, interactive: false });
  const frame = `${place.lat},${place.lon},${km}`;
  if (frame !== framed) {
    map.invalidateSize();
    map.fitBounds(L.latLng(place.lat, place.lon).toBounds(km * 2000), { padding: [6, 6], animate: false });
    framed = frame;
  }
  marks.clearLayers();
  marks.addLayer(ring);
  // Oldest first, so the newest report ends up on top where reports overlap.
  [...rows].reverse().forEach((row, index) => {
    const number = rows.length - index;
    // Keep a pin on the same side of the date line as the place.
    const lon = row.lon + Math.round((place.lon - row.lon) / 360) * 360;
    const pin = L.marker([row.lat, lon], { icon: L.divIcon({ className: 'near-pin', html: String(number), iconSize: [26, 26] }), title: `${number}. ${row.title}`, keyboard: false, zIndexOffset: index });
    pin.on('click', () => {
      const item = el(`near-${number}`);
      document.querySelectorAll('.near-row.is-picked').forEach((node) => node.classList.remove('is-picked'));
      item?.classList.add('is-picked');
      item?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    });
    marks.addLayer(pin);
  });
  marks.addLayer(L.marker([place.lat, place.lon], { icon: L.divIcon({ className: 'near-pin is-home', iconSize: [16, 16] }), interactive: false, keyboard: false, zIndexOffset: 1000 }));
  el('nearCaption').textContent = rows.length
    ? `Pink dot: ${place.name}. Numbers match the list. The ring is ${distanceText(km)} out.`
    : `Pink dot: ${place.name}. The ring is ${distanceText(km)} out.`;
}

// ---- Loading ----

let feedToken = 0;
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
  renderAnswer();
}

const refresh = () => { loadFeed(); loadAlerts(); };

function choose(place) {
  state.place = savedPlace(place);
  state.alerts = [];
  state.alertState = 'pending';
  state.showAll = false;
  workspaceStorage.setItem(PLACE_KEY, JSON.stringify(state.place));
  loadAlerts();
  render();
  scrollTo(0, 0);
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
  el('nearChange').addEventListener('click', () => {
    state.place = null;
    input.value = '';
    search();
    render();
    input.focus();
  });
  el('nearRadius').replaceChildren(...RADII_KM.map((km) => make('option', { value: String(km), text: distanceText(km) })));
  el('nearRadius').addEventListener('change', (event) => {
    state.km = Number(event.target.value);
    state.showAll = false;
    workspaceStorage.setItem(RADIUS_KEY, String(state.km));
    renderAnswer();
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
