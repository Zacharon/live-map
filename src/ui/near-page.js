// The first screen: a week of reports on a globe, and what happened near one place.
// See near-model.js for every sentence, light-globe.js for the globe and time-strip.js for the week.
//
// Requests: one brief event feed and the bundled Earth picture; the town list when someone starts
// typing; one weather question for a US place; the street map and its tiles once a place is chosen.
import { formatAge } from '../alerts/nearby.js';
import { eventTime } from '../alerts/rules.js';
import { createGlobe, markerSize } from '../map/light-globe.js';
import { createCanvasTiles } from '../map/canvas-tiles.js';
import { addOfflineDarkLayer } from '../map/offline-basemap.js';
import { KINDS, kindOf, symbolNode } from '../map/report-symbols.js';
import { safeSourceUrl } from '../sources/source-url.js';
import { createTimeStrip, momentText } from './time-strip.js';
import { askedWeek, dayOf, getJson, loadPast, loadWeek, setWeek } from '../feeds/load.js';
import { FIRST_WEEK } from '../feeds/live-feeds.js';
import { ageText, calm, globeColours, make, outLink, reportRow } from './report-list.js';
import { workspaceStorage } from './workspace-storage.js';
import { LEVELS, matches as fitsSearch } from '../searches/search.js';
import { createSavedSearches } from './saved-searches.js';
import { profileUrl } from '../profiles/profile-model.js';
import {
  DEFAULT_KM, RADII_KM, areaMissed, checkedAt, checkedSources, countryLabel, distanceText, drawable, findPlaces, headline, inUnitedStates,
  kindAnswered, missingText, nearSummary, nearestPlace, pointAlerts, readPlaces, savedPlace, sortReports,
  uncheckedCore, weekWords, worldMissing, worldReports,
} from './near-model.js';

const PLACE_KEY = 'liveMap.nearPlace';
const RADIUS_KEY = 'liveMap.nearKm';
// A phone reads the list, the kinds and the gaps in one column, so the list starts short there.
const PAGE_ROWS = matchMedia('(max-width: 900px)').matches ? 12 : 40;
const NAMED = 5;
const STALE_MS = 10 * 60000;

const page = document.getElementById('nearPage');
const el = (id) => document.getElementById(id);

const state = {
  place: savedPlace(workspaceStorage.getItem(PLACE_KEY)),
  km: RADII_KM.includes(Number(workspaceStorage.getItem(RADIUS_KEY))) ? Number(workspaceStorage.getItem(RADIUS_KEY)) : DEFAULT_KM,
  brief: null,
  /** The last moment of a past week, or null for the week up to now. */
  past: askedWeek(),
  failed: false,
  loadedAt: 0,
  alerts: [],
  alertState: 'pending',
  /** Every report in scope: the world, or inside the radius. Kinds and time are applied on top. */
  rows: [],
  summary: null,
  further: [],
  hiddenKinds: new Set(),
  words: '',
  min: 0,
  /** What was new in the saved search that was opened last. */
  fresh: new Set(),
  order: null,
  limit: PAGE_ROWS,
  picked: null,
};

let placesPromise = null;
function loadPlaces() {
  placesPromise ||= getJson('vendor/natural-earth/places.json').then(readPlaces);
  placesPromise.catch(() => { placesPromise = null; });
  return placesPromise;
}

// ---- Globe, map and time ----

const globe = createGlobe(el('nearGlobe'), {
  onPick: (id) => pick(id, { scroll: true }),
  colours: globeColours(page),
});

let listTimer = 0;
const strip = createTimeStrip(el('nearStrip'), {
  onMove(ms, settled) {
    globe.setTime(ms);
    ground?.setTime(!state.past && strip.atEnd() ? null : ms);
    clearTimeout(listTimer);
    if (settled) renderReports();
    else listTimer = setTimeout(renderReports, 120);
  },
  onWeek: openWeek,
  first: FIRST_WEEK,
});

const endOfWeek = () => state.past || Date.now();
const weekDay = () => (state.past ? dayOf(state.past) : '');

const order = () => state.order || (state.place ? 'newest' : 'serious');
const filter = () => ({ words: state.words, min: state.min, kinds: [], place: null });
const fits = (row) => !state.hiddenKinds.has(row.kind) && fitsSearch(filter(), row);
const inTime = () => state.rows.filter((row) => row.at !== null && row.at <= strip.moment());
// A quiet place still gets something to compare with: the nearest few reports outside the circle.
const furtherOut = () => (state.place ? state.further.filter((row) => row.at !== null && row.at <= strip.moment() && fits(row)) : []);
const visible = () => sortReports(inTime().filter(fits), order());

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
  // Without the tile server the bundled coastlines still say where things are. They cover the tiles, so they
  // go again once tiles load.
  let coastlines = null;
  ground = createCanvasTiles(L, {
    onFail: () => { coastlines ??= addOfflineDarkLayer(map, L); },
    onLoad: () => { if (coastlines) { map.removeLayer(coastlines); coastlines = null; } },
  }).addTo(map);
  marks = L.layerGroup().addTo(map);
}

/** Moves the map out far enough to show the place and a report beyond the circle. */
function showBoth(row) {
  if (!map) return;
  const { place } = state;
  const lon = row.lon + Math.round((place.lon - row.lon) / 360) * 360;
  map.fitBounds([[place.lat, place.lon], [row.lat, lon]], { padding: [60, 60], animate: !calm() });
}

function pinNode(row, ring = row.kind === 'earthquake', glyph = true) {
  const node = make('span', { className: `near-pin${ring ? ' is-ring' : ''}${row.id === state.picked ? ' is-picked' : ''}`, 'data-severity': row.severity });
  if (!ring && glyph) node.append(symbolNode(row.kind));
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
  marks.addLayer(L.circle([place.lat, place.lon], { radius: km * 1000, color: getComputedStyle(page).getPropertyValue('--chart-ink-soft').trim(), weight: 1, dashArray: '3 5', fill: false, interactive: false }));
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

// The key describes one visible report. It shares the map and list's selection, including
// records outside a town's radius and country-only headlines with no point to draw.
const stamp = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'UTC',
});

// A brief's start field can be an epicentre time, the latest position of a
// tracked hazard, a satellite observation or the first headline in a group.
const startLabels = new Map([
  ['usgs', 'Occurred'], ['eonet', 'Last update'], ['nasa-firms', 'Observed'], ['news', 'First headline seen'],
]);

function reportClock(row) {
  const record = state.brief.events.find((event) => event.id === row.id);
  // An update can keep a record in the week without establishing its start.
  const hasStart = eventTime({ startedAt: record?.startedAt }) !== null;
  const label = hasStart ? startLabels.get(record.provider) || 'Reported for' : 'Start unknown. Updated';
  return { label, when: (at) => `${stamp.format(at)} UTC` };
}

let lastReading;
function renderReading(row, hint, clock) {
  const reading = el('atlasReading');
  // A moving time slider or a re-sort need not replace a focused link or repeat a live announcement.
  if (lastReading === (row || hint)) return;
  lastReading = row || hint;
  if (!row) {
    reading.replaceChildren(make('p', { text: hint }));
    return;
  }
  const time = make('time', { datetime: new Date(row.at).toISOString(), text: clock.when(row.at) });
  const located = Number.isFinite(row.lat) && Number.isFinite(row.lon);
  const ring = row.kind === 'earthquake' && (Boolean(state.place) || markerSize(row) > 4);
  const mark = make('span', { className: 'atlas-mark', 'aria-hidden': 'true' });
  if (located) mark.append(pinNode(row, ring, Boolean(state.place) || markerSize(row) >= 6));
  else mark.append(symbolNode(row.kind));
  const kind = row.magnitude === null ? kindOf(row.kind).one : row.title;
  const rating = row.severity === 'unknown' ? 'Not rated' : `${row.severity} severity`;
  const notes = [kind, rating];
  if (state.place && row.distanceKm > state.km) notes.push(`Beyond ${distanceText(state.km)}`);
  if (!located) notes.push('No point on the map.');
  else if (row.news?.level === 'region') notes.push('The mark shows the middle of the region.');
  else if (row.ongoing) notes.push(row.text + '.');
  const url = safeSourceUrl(row.sourceUrl);
  const source = outLink(url, row.source || 'Unknown source');
  const name = make('strong', { text: row.where || (row.magnitude === null ? row.title : 'Place not supplied') });
  const details = make('div', { className: 'atlas-caption' }, name,
    make('p', { text: notes.join(' · ') }),
    make('div', { className: 'atlas-byline' }, make('span', {}, clock.label + ' ', time), source));
  if (!url) source.append(' (link unavailable)');
  reading.replaceChildren(mark, details);
}

// ---- The list ----

function rowActions(row) {
  const url = safeSourceUrl(row.sourceUrl);
  const actions = [outLink(url, url ? `Open at ${row.source || 'unknown source'}` : 'Source link unavailable'), make('a', { href: profileUrl('event', row.id, weekDay()), text: 'Report page' })];
  if (row.news?.level === 'country') actions.push(make('a', { href: profileUrl('country', row.country, weekDay()), text: `${row.where} page` }));
  if (state.place || !Number.isFinite(row.lat)) return actions;
  const near = make('button', { type: 'button', text: 'What else happened near here' });
  near.addEventListener('click', async () => {
    try {
      const town = nearestPlace(await loadPlaces(), row);
      if (town && town.distanceKm <= 500) choose(town);
      else near.replaceWith(make('span', { text: 'No town on our list within 500 km.' }));
    } catch { near.replaceWith(make('span', { text: 'The town list did not load.' })); }
  });
  return [near, ...actions];
}

function rowItem(row, clock) {
  const picked = row.id === state.picked;
  return reportRow(row, { picked, clock, isNew: state.fresh.has(row.id), actions: picked ? rowActions(row) : [], onPick: (id) => pick(id), onHover: (id) => { if (!state.place) globe.hover(id); } });
}

const rowNode = (id) => [...el('nearList').querySelectorAll('.near-row')].find((node) => node.dataset.id === id);

function pick(id, { scroll = false } = {}) {
  const previous = state.picked;
  state.picked = id;
  const rows = visible();
  const at = rows.findIndex((row) => row.id === id);
  if (at >= state.limit) state.limit = at + PAGE_ROWS;
  renderList(rows);
  globe.select(state.picked);
  if (state.place) {
    drawMap(rows);
    const outside = state.further.find((row) => row.id === id);
    if (outside) showBoth(outside);
  }
  else if (at >= 0 && Number.isFinite(rows[at].lat)) globe.flyTo(rows[at]);
  const node = rowNode(id || previous);
  if (!scroll) node?.querySelector('button').focus({ preventScroll: true });
  else if (id && node) {
    // On narrow screens keep the point in view instead of jumping past the time strip.
    const target = matchMedia('(max-width: 900px)').matches ? el('atlasReading') : node;
    target.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' });
  }
}

function renderList(rows) {
  const further = furtherOut();
  const selected = rows.find((row) => row.id === state.picked) || further.find((row) => row.id === state.picked);
  if (state.picked && !selected) {
    state.picked = null;
    globe.select(null);
  }
  const incomplete = state.brief && !rows.length && !state.rows.length && uncheckedCore(state.brief).length > 0;
  const live = strip.atEnd();
  el('nearFeedTitle').textContent = !state.brief || incomplete ? (state.past ? 'Reports' : 'Reports this week') : `${rows.length.toLocaleString()} ${rows.length === 1 ? 'report' : 'reports'} ${live ? weekWords(state.brief) : `up to ${momentText(strip.moment())}`}`;
  page.querySelectorAll('[data-order]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.order === order())));
  const list = el('nearList');
  if (!rows.length && !further.length) {
    let text = 'Loading reports.';
    if (state.failed && !state.brief) text = state.past ? 'We have no archive for this week, or it did not load. Pick another week, or go back to now.' : 'The reports did not load. This is a problem on our side or with your connection, not a sign that nothing happened.';
    else if (state.brief && (state.rows.length || state.further.length)) text = 'Nothing matches. Change the filter, turn a kind of report back on, or move the time forward.';
    else if (incomplete) text = 'Some sources did not answer. See “What is missing” for gaps in coverage.';
    else if (state.brief) text = state.place ? 'No report inside this distance. Try a wider one.' : 'The sources that answered returned no reports.';
    renderReading(null, text);
    list.replaceChildren(make('p', { className: 'near-empty', text }));
    return;
  }
  const clock = selected && reportClock(selected);
  const item = (row) => rowItem(row, clock);
  const hint = rows.length ? 'Select a point or a report to see its place, time and source.' : 'The nearest reports are outside the radius. Select one from the list.';
  renderReading(selected, hint, clock);
  const parts = [rows.length ? make('ol', {}, ...rows.slice(0, state.limit).map(item)) : make('p', { className: 'near-empty', text: 'No report inside this distance.' })];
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
  if (further.length) parts.push(make('h3', { className: 'near-further', text: `Nearest beyond ${distanceText(state.km)}` }), make('ol', {}, ...further.map(item)));
  list.replaceChildren(...parts);
}

const off = (kind) => ['attack', 'protest'].includes(kind) && state.brief.sourceStatus?.news?.status === 'configuration-required';

function renderKinds() {
  const counts = new Map();
  for (const row of inTime()) if (fitsSearch(filter(), row)) counts.set(row.kind, (counts.get(row.kind) || 0) + 1);
  // Near a place, weather warnings are asked for by position and shown with the answer instead.
  const kinds = state.place || state.past ? KINDS.filter((kind) => kind.id !== 'warning') : KINDS;
  el('nearKinds').replaceChildren(...kinds.map((kind) => {
    const n = counts.get(kind.id) || 0;
    const lost = Boolean(state.brief) && !n && !kindAnswered(state.brief, kind.id);
    const unavailable = lost && off(kind.id) ? (state.past ? 'not kept' : 'not connected') : 'no answer';
    const text = !state.brief ? '' : lost ? unavailable : n.toLocaleString();
    const value = !state.brief ? (state.failed ? 'unavailable' : 'loading') : lost ? unavailable : String(n);
    const button = make('button', { type: 'button', 'data-kind': kind.id, className: n ? '' : 'is-empty', 'aria-pressed': String(!state.hiddenKinds.has(kind.id)) },
      symbolNode(kind.id), make('span', { text: kind.label }), make('data', { value, className: lost ? 'is-lost' : '', text }));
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
  globe.setReports(sortReports(drawable(rows), 'serious').map((row) => {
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
  const country = countryLabel(place.country);
  el('nearName').replaceChildren(place.name, ...(country ? [', ', make('a', { href: profileUrl('country', place.country, weekDay()), text: country })] : []));
  el('nearRadius').value = String(km);
  el('nearWarnings').replaceChildren(...state.alerts.map(alertItem));
  const title = el('nearTitle');
  const detail = el('nearDetail');
  if (!brief) {
    title.textContent = state.failed ? 'The reports did not load' : `Checking what happened near ${place.name}`;
    detail.textContent = state.failed ? 'This is a problem on our side or with your connection. It says nothing about the place.' : '';
    return;
  }
  const answer = headline(summary, brief, place, { km, now: endOfWeek(), alerts: state.alerts });
  title.textContent = answer.title;
  detail.textContent = answer.detail;
  if (summary.countryNews) detail.append(` ${summary.countryNews} news ${summary.countryNews === 1 ? 'story names' : 'stories name'} ${country} and no town. `, make('a', { href: profileUrl('country', place.country, weekDay()), text: summary.countryNews === 1 ? 'Read it' : 'Read them' }), '.');
  if (summary.warningsAround) {
    const n = summary.warningsAround;
    detail.append(` At least ${n} other US weather ${n === 1 ? 'warning is' : 'warnings are'} in force ${inUnitedStates(place) ? `for areas around ${place.name}, not for the town itself` : 'across the border'}.`);
  }
}

function renderNotes() {
  const { place, brief } = state;
  const missing = el('nearMissing');
  const alertState = state.past ? 'past' : place ? state.alertState : !brief ? 'pending' : kindAnswered(brief, 'warning') ? 'ok' : 'failed';
  if (!brief) missing.textContent = state.failed ? (state.past ? 'This whole week.' : 'Everything. No report could be loaded.') : 'Loading.';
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
  if (state.failed) checked.textContent = state.brief ? `Could not refresh. Showing reports from ${formatAge(Date.now() - checkedAt(state.brief))}.` : 'The reports did not load.';
  else if (state.brief && state.past) checked.textContent = `Archive, built ${formatAge(Date.now() - state.loadedAt)}`;
  else if (state.brief) checked.textContent = `Checked ${formatAge(Date.now() - checkedAt(state.brief))}`;
}

/** Works out which reports are in scope, then draws everything. */
function render({ orient = false } = {}) {
  const { place, brief, km } = state;
  const now = endOfWeek();
  state.summary = place && brief ? nearSummary(brief, place, { km, now, alertIds: state.alerts.map((alert) => alert.id) }) : null;
  state.rows = place ? state.summary?.rows || [] : worldReports(brief, { now });
  state.further = state.summary?.further || [];
  el('nearPick').hidden = el('nearExamples').hidden = Boolean(place);
  el('nearAnswer').hidden = !place;
  el('nearGlobe').hidden = el('nearZoom').hidden = Boolean(place);
  el('nearMap').hidden = !place;
  el('nearCaption').textContent = place
    ? 'The dot marks the town. The dashed line shows the radius.'
    : 'Bigger ring, stronger quake. Dark is night. City lights: NASA 2016, not live.';
  document.title = place ? `Near ${place.name} | Live Map` : 'Live Map | What happened near a place you care about';
  strip.setReports(state.rows, now, Boolean(state.past));
  if (orient) {
    // The opening view already turns to the first placed report. Caption that same
    // point and leave subsequent rotation, filtering and selection to the reader.
    const first = drawable(visible())[0];
    if (first) {
      state.picked = first.id;
      globe.select(first.id);
      if (!place) globe.flyTo(first);
    }
  }
  renderAnswer();
  renderReports();
  renderNotes();
  renderChecked();
  saved.render();
}

// ---- Saved searches ----

const saved = createSavedSearches({ box: el('nearSaved'), list: el('nearSavedList'), note: el('nearSavedNote') }, {
  rows: () => (state.brief && !state.past ? worldReports(state.brief) : null),
  onOpen(asked, fresh) {
    const { place, km } = asked;
    if (state.past) openWeek('');
    state.hiddenKinds = new Set(asked.kinds.length ? KINDS.map((kind) => kind.id).filter((id) => !asked.kinds.includes(id)) : []);
    if (km) state.km = km;
    setFilter(asked.words, asked.min);
    show(place);
    state.fresh = new Set(fresh);
    if (fresh.length) state.order = 'newest';
    renderReports();
    el('nearList').scrollTop = 0;
  },
});

function setFilter(words, min) {
  Object.assign(state, { words, min, limit: PAGE_ROWS, fresh: new Set() });
  if (el('nearWords').value !== words) el('nearWords').value = words;
  el('nearMin').value = String(min);
}

function saveSearch() {
  // The kinds a place page never lists do not belong to its search.
  const kinds = state.hiddenKinds.size ? KINDS.map((kind) => kind.id).filter((id) => !state.hiddenKinds.has(id) && !(state.place && id === 'warning')) : [];
  saved.add({ words: state.words, min: state.min, kinds, place: state.place, km: state.place ? state.km : null });
}

// ---- Loading ----

let feedToken = 0;
let toured = false;
async function loadFeed() {
  const token = ++feedToken;
  el('nearAgain').disabled = true;
  try {
    const brief = await (state.past ? loadPast(state.past) : loadWeek());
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
  render({ orient: !toured && Boolean(state.brief) });
  if (state.brief) toured = true;
}

let alertToken = 0;
async function loadAlerts() {
  const token = ++alertToken;
  const { place } = state;
  if (!place || state.past) return;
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

function openWeek(day) { setWeek(day); readWeek(); }

function readWeek() {
  const past = askedWeek();
  if (past === state.past) return;
  Object.assign(state, { past, brief: null, failed: false, alerts: [], alertState: 'pending', picked: null, limit: PAGE_ROWS });
  globe.select(null);
  globe.setTime(endOfWeek());
  ground?.setTime(past);
  render();
  refresh();
}

function show(place) {
  Object.assign(state, { place, alerts: [], alertState: 'pending', order: null, limit: PAGE_ROWS, picked: null });
  globe.select(null);
  loadAlerts();
  render({ orient: Boolean(place) });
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
  el('nearForm').addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' && event.target === input && !el('nearMatches').hidden) {
      event.preventDefault();
      el('nearMatches').querySelector('button')?.focus();
    }
    if (event.key === 'Escape' && !el('nearMatches').hidden) {
      input.value = '';
      search();
      input.focus();
    }
  });
  el('nearForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const query = input.value;
    await search();
    if (input.value !== query) return;
    if (input.value.trim().length < 2) {
      help.textContent = 'Type at least two letters of a town or city.';
      input.focus();
      return;
    }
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
  el('nearMin').replaceChildren(...LEVELS.map((level) => make('option', { value: String(level.min), text: level.label })));
  const refilter = () => { setFilter(el('nearWords').value, Number(el('nearMin').value)); renderReports(); };
  el('nearWords').addEventListener('input', refilter);
  el('nearMin').addEventListener('change', refilter);
  el('nearSave').addEventListener('click', saveSearch);
  el('nearAgain').addEventListener('click', refresh);
  setInterval(() => {
    page.querySelectorAll('time[data-at]').forEach((node) => { node.textContent = ageText(Number(node.dataset.at)); });
    renderChecked();
  }, 60000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !state.past && Date.now() - state.loadedAt > STALE_MS) refresh();
  });
  addEventListener('popstate', readWeek);
  if (state.past) globe.setTime(state.past);
  render();
  refresh();
  document.body.dataset.liveMapReady = '1';
}

start();
