// Flights and ships: a contact table with filters, a follow list with alerts, an airport panel and track
// export. mountTraffic(context) follows the lane contract. Importing this file does nothing. Mounting makes
// no request: the table reads contacts the map already loaded, and the follow check (when the person follows
// something) reads the same list every 15 s. The airport panel calls /api/traffic only when an airport is
// picked. No new position provider, no global polling, no owner names.
import {h, clear, download, fmtTime, tabs} from '../motion/dom.js';
import {safeSourceUrl} from '../sources/source-url.js';
import {tableModel, cleanFilter, DEFAULT_FILTER, contactRow, AGE_LIMITS_MIN, ageText} from './contacts.js';
import {createContactTable, altitudeCell} from './table.js';
import {SELECT_CONTACT_EVENT, setTrafficMapFilter} from './map-filter.js';
import {emitAlert} from './alert-bus.js';
import {loadFollow, saveFollow, addFollow, removeFollow, followIdFrom, createFollowMonitor, QUIET_MINUTES, FOLLOW_LIMIT} from './follow.js';
import {exportTrack, EXPORT_FORMATS} from './export.js';
import {AIRPORTS_URL, airportsFromSnapshot, searchAirports} from './airports.js';
import {decodeMetar, decodeTaf} from './metar.js';
import {NAS_TYPE_WORDS, nasItemWords} from './nas-status.js';
import {loadBoards} from '../annotate/model.js';
import {fenceFromFeature, FENCE_LIMIT} from '../annotate/geofence.js';

export {onAlert, toInboxAlert} from './alert-bus.js';
export {trafficMapPredicate, TRAFFIC_FILTER_EVENT} from './map-filter.js';
export {contactPredicate} from './contacts.js';

/** Window event the map listens for to select a contact; the listener calls preventDefault() when it did. */
export const FILTER_KEY = 'liveMapTrafficFilter';
const REFRESH_MS = 5000;
const FOLLOW_CHECK_MS = 15000;
const ALERT_LIMIT = 100;
const API = '/api/traffic';
const TABS = [{id: 'contacts', label: 'Contacts'}, {id: 'follow', label: 'Follow & alerts'}, {id: 'airport', label: 'Airports'}];

const wrapLon = (lon) => ((((lon + 180) % 360) + 360) % 360) - 180;

function loadFilter(storage) {
  try { return cleanFilter({...DEFAULT_FILTER, ...JSON.parse(storage?.getItem(FILTER_KEY) || '{}')}); } catch { return cleanFilter(DEFAULT_FILTER); }
}

export function mountTraffic({map, getState = () => ({}), host, commands, announce = () => {}, fetchJson, storage, now = () => Date.now(), timers = globalThis}) {
  if (!host) throw new Error('mountTraffic needs a host element');
  const disposers = [];
  let destroyed = false;
  let opened = false;
  let section = 'contacts';
  let refreshTimer = null;
  let followTimer = null;
  let filter = loadFilter(storage);
  let sortKey = 'ageS';
  let sortDir = 'asc';
  let activeId = null;
  let exportFormat = Object.keys(EXPORT_FORMATS)[0];
  let hideOnMap = false;
  let lastModel = null;
  let trackStore = null;
  let follow = loadFollow(storage);

  host.classList.add('lm-traffic');
  host.id ||= 'lmTraffic';
  const sections = {
    contacts: h('section', {class: 'lm-traffic-section', 'aria-label': 'Contacts'}),
    follow: h('section', {class: 'lm-traffic-section', 'aria-label': 'Follow and alerts', hidden: true}),
    airport: h('section', {class: 'lm-traffic-section', 'aria-label': 'Airports', hidden: true}),
  };
  host.append(...Object.values(sections));
  const tabStrip = tabs(host, TABS, (id) => {
    section = id;
    for (const [key, node] of Object.entries(sections)) node.hidden = key !== id;
    if (id === 'contacts') refreshContacts();
    if (id === 'follow') renderFollow();
  });

  const objects = () => {
    const list = (getState() || {}).movingObjects;
    return Array.isArray(list) ? list : [];
  };
  const findObject = (id) => objects().find((o) => String(o.id) === String(id)) || null;

  // ---------- Contacts ----------
  const summary = h('p', {class: 'lm-traffic-summary'});
  const search = h('input', {type: 'search', placeholder: 'Callsign, hex, MMSI or name', 'aria-label': 'Search contacts', maxlength: 60, value: filter.text,
    oninput: () => setFilter({...filter, text: search.value})});
  const kindBoxes = ['aircraft', 'vessel'].map((kind) => h('input', {type: 'checkbox', value: kind, checked: filter.kinds.includes(kind), onchange: () => setFilter({...filter, kinds: kindBoxes.filter((b) => b.checked).map((b) => b.value)})}));
  const numberInput = (key, label, step) => h('input', {type: 'number', step, inputmode: 'numeric', 'aria-label': label, value: filter[key] ?? '',
    onchange: (event) => setFilter({...filter, [key]: event.target.value === '' ? null : Number(event.target.value)})});
  const altMin = numberInput('altMinFt', 'Lowest altitude in feet', 500);
  const altMax = numberInput('altMaxFt', 'Highest altitude in feet', 500);
  const spdMin = numberInput('speedMinKn', 'Lowest speed in knots', 5);
  const spdMax = numberInput('speedMaxKn', 'Highest speed in knots', 5);
  const select = (key, label, options) => h('select', {'aria-label': label, onchange: (event) => setFilter({...filter, [key]: event.target.value})},
    options.map(([value, text]) => h('option', {value, selected: String(filter[key] ?? '') === value}, text)));
  const groundSelect = select('ground', 'Aircraft on ground or airborne', [['any', 'Aircraft: any'], ['air', 'Airborne (as reported)'], ['ground', 'On ground (as reported)']]);
  const navSelect = select('nav', 'Vessel navigation status', [['any', 'Vessels: any'], ['underway', 'Under way (status reported)'], ['stopped', 'At anchor, moored or aground']]);
  const typeSelect = h('select', {'aria-label': 'Vessel type', onchange: () => setFilter({...filter, vesselType: typeSelect.value})});
  const ageSelect = h('select', {'aria-label': 'Last report within', onchange: () => setFilter({...filter, maxAgeMin: ageSelect.value === '' ? null : Number(ageSelect.value)})},
    h('option', {value: ''}, 'Any report age'), AGE_LIMITS_MIN.map((m) => h('option', {value: m, selected: filter.maxAgeMin === m}, `Reported in the last ${m} min`)));
  const emergencyBox = h('input', {type: 'checkbox', checked: filter.emergencyOnly, onchange: () => setFilter({...filter, emergencyOnly: emergencyBox.checked})});
  const hideBox = h('input', {type: 'checkbox', onchange: () => commands.run('traffic.filter', {hideOnMap: hideBox.checked})});
  const filtersBox = h('details', {class: 'lm-traffic-filters'},
    h('summary', {}, 'Filters'),
    h('div', {class: 'lm-row'}, ...kindBoxes.map((box) => h('label', {class: 'lm-check'}, box, box.value === 'aircraft' ? ' Aircraft' : ' Vessels'))),
    h('fieldset', {}, h('legend', {}, 'Altitude, feet (aircraft)'), h('div', {class: 'lm-row'}, altMin, h('span', {}, 'to'), altMax)),
    h('fieldset', {}, h('legend', {}, 'Speed, knots'), h('div', {class: 'lm-row'}, spdMin, h('span', {}, 'to'), spdMax)),
    h('div', {class: 'lm-row'}, groundSelect, navSelect, typeSelect, ageSelect),
    h('label', {class: 'lm-check'}, emergencyBox, ' Only aircraft reporting squawk 7500, 7600 or 7700'),
    h('p', {class: 'lm-traffic-note'}, 'A contact whose value is unknown does not pass a range or status filter. Squawk is shown only when the feed carries it.'),
    h('button', {type: 'button', onclick: () => commands.run('traffic.filter', {reset: true})}, 'Reset filters'),
  );
  const table = createContactTable({
    onActivate: (row) => commands.run('traffic.select', {id: row.id}).then((result) => { if (!result.ok) announce(result.error); }),
    onSort: (key) => {
      sortDir = key === sortKey && sortDir === 'asc' ? 'desc' : 'asc';
      sortKey = key;
      table.setSort(sortKey, sortDir);
      refreshContacts();
    },
  });
  table.setSort(sortKey, sortDir);
  const detail = h('div', {class: 'lm-traffic-detail', 'aria-live': 'off'});
  const coverage = h('p', {class: 'lm-traffic-note'}, 'Lists only aircraft and vessels the map has loaded for the current view, from its existing sources. Coverage is incomplete; a missing contact is not evidence of no traffic.');
  sections.contacts.append(summary, h('div', {class: 'lm-row'}, search), filtersBox,
    h('label', {class: 'lm-check'}, hideBox, ' Hide contacts that do not match on the map'), table.element, detail, coverage);

  function syncFilterInputs() {
    if (document.activeElement !== search && search.value !== filter.text) search.value = filter.text;
    for (const box of kindBoxes) box.checked = filter.kinds.includes(box.value);
    for (const [input, key] of [[altMin, 'altMinFt'], [altMax, 'altMaxFt'], [spdMin, 'speedMinKn'], [spdMax, 'speedMaxKn']]) {
      if (document.activeElement !== input) input.value = filter[key] ?? '';
    }
    groundSelect.value = filter.ground;
    navSelect.value = filter.nav;
    ageSelect.value = filter.maxAgeMin == null ? '' : String(filter.maxAgeMin);
    emergencyBox.checked = filter.emergencyOnly;
    hideBox.checked = hideOnMap;
  }

  function setFilter(next, {save = true} = {}) {
    filter = cleanFilter(next);
    if (save) storage?.setItem(FILTER_KEY, JSON.stringify(filter));
    if (hideOnMap) setTrafficMapFilter(filter, {now});
    syncFilterInputs();
    refreshContacts();
    return filter;
  }

  function countsText(c) {
    const parts = [`${c.aircraft.toLocaleString('en')} aircraft`, `${c.vessels.toLocaleString('en')} vessels`];
    if (c.aircraft) parts.push(`${c.airborne} airborne, ${c.onGround} on ground${c.groundUnknown ? `, ${c.groundUnknown} unknown` : ''}`);
    if (c.vessels) parts.push(`${c.underway} under way, ${c.stopped} stopped${c.navUnknown ? `, ${c.navUnknown} status not in feed` : ''}`);
    if (c.stale) parts.push(`${c.stale} with a report older than 10 min`);
    if (c.emergency) parts.push(`${c.emergency} reporting an emergency squawk`);
    return parts.join(' · ');
  }

  function refreshContacts() {
    if (destroyed) return null;
    const model = tableModel(objects(), {filter, sortKey, sortDir, now: now()});
    lastModel = model;
    summary.textContent = model.all.total
      ? `${model.filterActive ? `${model.shown.total.toLocaleString('en')} of ${model.all.total.toLocaleString('en')} match. ` : ''}${countsText(model.filterActive ? model.shown : model.all)}${hideOnMap ? '. Non-matching contacts are hidden on the map.' : ''}`
      : 'No aircraft or vessels loaded. Turn on aircraft or vessels on the map and zoom to a local area.';
    const types = model.vesselTypes;
    if (typeSelect.dataset.types !== types.join('|')) {
      clear(typeSelect);
      typeSelect.append(h('option', {value: ''}, types.length ? 'Any vessel type' : 'Vessel type not in feed'), ...types.map((t) => h('option', {value: t}, t)));
      typeSelect.dataset.types = types.join('|');
    }
    // A saved type the feed does not carry now keeps its own option, so the select shows what still filters.
    if (filter.vesselType && !types.includes(filter.vesselType) && ![...typeSelect.querySelectorAll('option')].some((o) => o.value === filter.vesselType)) typeSelect.append(h('option', {value: filter.vesselType}, `${filter.vesselType} (not in loaded data)`));
    typeSelect.value = filter.vesselType || '';
    table.setRows(model.rows, {active: activeId, emptyText: model.all.total ? 'No loaded contacts match the filters.' : 'Nothing loaded yet.'});
    renderDetail();
    return model;
  }

  function renderDetail() {
    // The 5 s refresh rebuilds this pane: keep a focused control focused.
    const focusIndex = detail.contains(document.activeElement) ? [...detail.querySelectorAll('button, select')].indexOf(document.activeElement) : -1;
    clear(detail);
    if (!activeId) return;
    const object = findObject(activeId);
    if (!object) {
      detail.append(h('p', {class: 'lm-traffic-note'}, 'The selected contact is not in the loaded data now. Why is not known.'));
      return;
    }
    const row = contactRow(object, now());
    const followed = follow.items.some((item) => item.id === row.id);
    const facts = [
      ['Identity', [row.callsign && `Callsign ${row.callsign}`, row.hex && `Hex ${row.hex}`, row.mmsi && `MMSI ${row.mmsi}`, row.imo && `IMO ${row.imo}`].filter(Boolean).join(' · ') || 'Not in feed'],
      [row.kind === 'vessel' ? 'Navigation status' : 'Altitude', row.kind === 'vessel' ? (row.navStatus || 'Not in feed') : `${altitudeCell(row)}${row.altitudeFt != null && row.onGround !== true ? ' ft' : ''}`],
      ['Speed', row.speedKn == null ? 'Unknown' : `${row.speedKn.toFixed(1)} kn`],
      ['Last report', row.observedAt == null ? 'Unknown' : `${fmtTime(row.observedAt)} (${ageText(row.ageS)} ago)`],
    ];
    if (row.vesselType) facts.push(['Vessel type', `${row.vesselType} (as the feed gives it)`]);
    if (row.operator) facts.push(['Operator', `${row.operator} (as the feed gives it)`]);
    if (row.squawk) facts.push(['Squawk', `${row.squawk}${row.emergency ? ` reported: ${row.emergency}` : ''}`]);
    facts.push(['Source', row.source || 'Not supplied']);
    const format = h('select', {'aria-label': 'Export format', onchange: () => { exportFormat = format.value; }}, Object.keys(EXPORT_FORMATS).map((f) => h('option', {value: f, selected: f === exportFormat}, f.toUpperCase())));
    format.value = exportFormat;
    detail.append(
      h('h3', {}, row.name),
      h('dl', {class: 'lm-traffic-facts'}, facts.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
      h('div', {class: 'lm-row'},
        h('button', {type: 'button', onclick: () => commands.run('traffic.select', {id: row.id})}, 'Show on map'),
        h('button', {type: 'button', 'aria-pressed': followed ? 'true' : 'false', onclick: () => commands.run('traffic.follow', followed ? {id: row.id, remove: true} : {id: row.id}).then(report)}, followed ? 'Following' : 'Follow'),
      ),
      h('div', {class: 'lm-row'}, format,
        h('button', {type: 'button', onclick: () => commands.run('traffic.export', {id: row.id, format: format.value}).then(report)}, 'Export track')),
      h('p', {class: 'lm-traffic-note'}, 'Exports hold reported positions only, with source and times. Saved history from Cockpit & space is included when you switched it on.'),
    );
    if (focusIndex >= 0) detail.querySelectorAll('button, select')[focusIndex]?.focus();
  }

  function report(result) {
    if (result && !result.ok && result.error) announce(result.error);
    return result;
  }

  function selectContact(id) {
    const object = findObject(id);
    if (!object) throw new Error('That contact is not in the loaded data');
    activeId = object.id;
    const event = new CustomEvent(SELECT_CONTACT_EVENT, {detail: {id: object.id}, cancelable: true});
    const handled = !globalThis.dispatchEvent(event);
    if (!handled && map?.setView && Number.isFinite(object.latitude) && Number.isFinite(object.longitude)) {
      map.setView([object.latitude, object.longitude], Math.max(map.getZoom?.() || 0, 8), {animate: false});
    }
    refreshContacts();
    announce(`${contactRow(object, now()).name} selected`);
    return {id: object.id, selectedOnMap: handled, centered: !handled};
  }

  // ---------- Follow ----------
  const monitor = createFollowMonitor();
  const alertLog = [];
  const followInput = h('input', {type: 'text', maxlength: 60, placeholder: 'Hex code or MMSI', 'aria-label': 'Hex code, MMSI or contact id to follow',
    onkeydown: (event) => { if (event.key === 'Enter') followButton.click(); }});
  const followButton = h('button', {type: 'button', class: 'lm-primary', onclick: () => commands.run('traffic.follow', {query: followInput.value}).then((r) => { if (r.ok) followInput.value = ''; report(r); })}, 'Follow');
  const quietSelect = h('select', {'aria-label': 'Alert when a followed contact has no report for', onchange: () => commands.run('traffic.follow', {quietMinutes: Number(quietSelect.value)}).then(report)},
    QUIET_MINUTES.map((m) => h('option', {value: m, selected: follow.quietMinutes === m}, `${m} min`)));
  const followStatus = h('p', {class: 'lm-traffic-note', role: 'status'});
  const followList = h('ul', {class: 'lm-traffic-follow'});
  const alertList = h('ol', {class: 'lm-traffic-alerts', 'aria-label': 'Traffic alerts, newest first'});
  sections.follow.append(
    h('p', {class: 'lm-traffic-note'}, 'Alerts run in this browser while this page is open, and nothing is sent anywhere. They use only contacts the map has already loaded, so a followed contact outside the loaded area is not tracked.'),
    h('div', {class: 'lm-row'}, followInput, followButton),
    h('div', {class: 'lm-row'}, h('span', {}, 'Alert after no report for'), quietSelect),
    followStatus, followList,
    h('div', {class: 'lm-row lm-traffic-alerts-head'}, h('h3', {}, 'Alerts'), h('button', {type: 'button', onclick: () => { alertLog.length = 0; renderAlerts(); }}, 'Clear')),
    alertList,
    h('p', {class: 'lm-traffic-note'}, 'Alert types: appears in the loaded contacts; enters or leaves the current map area or a geofence on the active drawing board; squawk 7500, 7600 or 7700 reported (only where the feed carries squawk); no report for the chosen time.'),
  );

  function fences() {
    try {
      const store = loadBoards(storage);
      const board = store.boards.find((b) => b.id === store.activeId) || store.boards[0];
      return (board?.features || []).map(fenceFromFeature).filter(Boolean).slice(0, FENCE_LIMIT);
    } catch { return []; }
  }

  function viewBounds() {
    const b = map?.getBounds?.();
    if (!b) return null;
    const west = b.getWest();
    const east = b.getEast();
    if (east - west >= 360) return {south: b.getSouth(), west: -180, north: b.getNorth(), east: 180};
    return {south: b.getSouth(), west: wrapLon(west), north: b.getNorth(), east: wrapLon(east)};
  }

  function checkFollow() {
    if (destroyed || !follow.items.length) return [];
    const alerts = monitor.check({objects: objects(), follow, bounds: viewBounds(), fences: fences(), now: now()});
    for (const alert of alerts) {
      alertLog.unshift(alert);
      emitAlert(alert);
    }
    if (alertLog.length > ALERT_LIMIT) alertLog.length = ALERT_LIMIT;
    if (alerts.length) announce(alerts.length === 1 ? alerts[0].message : `${alerts.length} traffic alerts. ${alerts[0].message}`);
    if (section === 'follow' && opened) renderFollow();
    else if (alerts.length) renderAlerts();
    return alerts;
  }

  function syncFollowTimer() {
    timers.clearInterval(followTimer);
    followTimer = null;
    if (follow.items.length && !destroyed) {
      followTimer = timers.setInterval(checkFollow, FOLLOW_CHECK_MS);
      checkFollow();
    }
  }

  function setFollow(next) {
    follow = next;
    const problem = saveFollow(storage, follow);
    syncFollowTimer();
    renderFollow();
    refreshContacts();
    if (problem) throw new Error(problem);
  }

  function renderFollow() {
    clear(followList);
    followStatus.textContent = follow.items.length ? `Following ${follow.items.length} of at most ${FOLLOW_LIMIT}. Checked every 15 s.` : 'Not following anything. Pick a contact in the table, or type a hex code or MMSI.';
    for (const item of follow.items) {
      const s = monitor.status(item.id, now());
      const state = s.lastObservedAt == null ? 'Not seen in the loaded data yet'
        : `${s.present ? 'Loaded' : 'Not in the loaded data'} · last report ${ageText(s.ageS)} ago${s.inArea === true ? ' · in map area' : s.inArea === false ? ' · outside map area' : ''}${s.squawk ? ` · squawk ${s.squawk} reported` : ''}`;
      followList.append(h('li', {},
        h('span', {class: 'lm-traffic-follow-name'}, item.label), h('span', {class: 'lm-traffic-note'}, state),
        h('span', {class: 'lm-row'},
          h('button', {type: 'button', disabled: !s.present, 'aria-label': `Show ${item.label} on the map`, onclick: () => commands.run('traffic.select', {id: item.id}).then(report)}, 'Show'),
          h('button', {type: 'button', class: 'lm-danger', 'aria-label': `Stop following ${item.label}`, onclick: () => commands.run('traffic.follow', {id: item.id, remove: true}).then(report)}, 'Unfollow'))));
    }
    renderAlerts();
  }

  function renderAlerts() {
    clear(alertList);
    if (!alertLog.length) { alertList.append(h('li', {class: 'lm-traffic-note'}, 'No alerts yet.')); return; }
    for (const alert of alertLog) {
      alertList.append(h('li', {class: alert.type === 'squawk' ? 'lm-traffic-alert' : null}, h('time', {datetime: new Date(alert.at).toISOString()}, fmtTime(alert.at).slice(11)), ' ', alert.message));
    }
  }

  // ---------- Airports ----------
  let airports = null;
  let airportsLoading = null;
  let airportAbort = null;
  let nasAbort = null;
  let nasSeq = 0;
  let currentAirport = null;
  const airportSearch = h('input', {type: 'search', placeholder: 'ICAO, IATA or name', 'aria-label': 'Search airports', maxlength: 60,
    onfocus: () => { ensureAirports().catch(() => {}); }, oninput: () => renderAirportResults()});
  const airportResults = h('ul', {class: 'lm-traffic-results', 'aria-label': 'Airport matches'});
  const airportStatus = h('p', {class: 'lm-traffic-note', role: 'status'});
  const briefing = h('div', {class: 'lm-traffic-briefing'});
  const nasBox = h('div', {class: 'lm-traffic-nas'});
  sections.airport.append(
    h('div', {class: 'lm-row'}, airportSearch),
    airportResults, airportStatus, briefing,
    h('div', {class: 'lm-row'}, h('button', {type: 'button', onclick: () => loadNational().catch((error) => { if (!destroyed && error?.name !== 'AbortError') nasBox.textContent = error.message; })}, 'US delays and closures now')),
    nasBox,
    h('p', {class: 'lm-traffic-note'}, 'Weather: NOAA Aviation Weather Center (public domain). FAA status: FAA NAS Status, US airports only. Airport list: OurAirports (public domain). Not for flight planning.'),
  );

  function ensureAirports() {
    if (airports) return Promise.resolve(airports);
    if (!airportsLoading) {
      airportStatus.textContent = 'Loading the airport list…';
      airportsLoading = fetchJson(AIRPORTS_URL, {maxBytes: 3 * 1024 * 1024}).then((snapshot) => {
        if (destroyed) return null;
        airports = airportsFromSnapshot(snapshot);
        airportStatus.textContent = `${airports.airports.length.toLocaleString('en')} airports (${airports.attribution}, as of ${airports.asOf || 'unknown date'}).`;
        renderAirportResults();
        return airports;
      }, (error) => {
        airportsLoading = null;
        if (destroyed) return null;
        airportStatus.textContent = `Airport list unavailable: ${error.message}`;
        throw error;
      });
    }
    return airportsLoading;
  }

  function renderAirportResults() {
    clear(airportResults);
    if (!airports) return;
    for (const airport of searchAirports(airports.airports, airportSearch.value)) {
      airportResults.append(h('li', {}, h('button', {type: 'button', onclick: () => commands.run('traffic.airport', {query: airport.icao}).then(report)},
        `${airport.icao}${airport.iata ? ` / ${airport.iata}` : ''} · ${airport.name} · ${airport.country}`)));
    }
  }

  function partNote(part, label) {
    if (!part) return null;
    if (part.status === 'unavailable') return h('p', {class: 'lm-traffic-warn'}, `${label} unavailable (${part.error}). Nothing is shown in its place.`);
    if (part.stale) return h('p', {class: 'lm-traffic-warn'}, `${label}: showing the copy fetched ${fmtTime(Date.parse(part.fetchedAt))}; the source did not answer just now.`);
    return null;
  }

  function renderBriefing(airport, body) {
    clear(briefing);
    const at = now();
    briefing.append(h('h3', {}, `${airport.name} (${airport.icao}${airport.iata ? ` / ${airport.iata}` : ''})`),
      h('div', {class: 'lm-row'}, h('button', {type: 'button', onclick: () => commands.run('map.go', {lat: Math.max(-85, Math.min(85, airport.lat)), lon: airport.lon, zoom: 11}).then(report)}, 'Show on map'),
        h('button', {type: 'button', onclick: () => commands.run('traffic.airport', {query: airport.icao}).then(report)}, 'Refresh')));
    const metar = decodeMetar(body.metar?.data, at);
    briefing.append(h('h4', {}, metar?.special ? 'Latest observation (special report, METAR SPECI)' : 'Latest observation (METAR)'));
    const metarNote = partNote(body.metar, 'METAR');
    if (metarNote) briefing.append(metarNote);
    if (metar) {
      briefing.append(h('dl', {class: 'lm-traffic-facts'}, metar.rows.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
        h('p', {class: 'lm-traffic-raw-label'}, 'Raw report'), h('pre', {class: 'lm-traffic-raw'}, metar.raw));
      if (metar.ageMin != null && metar.ageMin > 90) briefing.append(h('p', {class: 'lm-traffic-warn'}, `This observation is ${metar.ageMin} minutes old.`));
    } else if (body.metar?.status === 'none') briefing.append(h('p', {class: 'lm-traffic-note'}, 'No METAR from this station in the last hours. Many small airports have none.'));
    const taf = decodeTaf(body.taf?.data);
    briefing.append(h('h4', {}, 'Forecast (TAF)'));
    const tafNote = partNote(body.taf, 'TAF');
    if (tafNote) briefing.append(tafNote);
    if (taf) {
      briefing.append(h('p', {class: 'lm-traffic-note'}, `${taf.heading}. A forecast from the issuing office, not an observation.`),
        h('ul', {class: 'lm-traffic-periods'}, taf.periods.map((p) => h('li', {}, h('strong', {}, p.when), `: ${p.words}`))),
        h('p', {class: 'lm-traffic-raw-label'}, 'Raw forecast'), h('pre', {class: 'lm-traffic-raw'}, taf.raw));
    } else if (body.taf?.status === 'none') briefing.append(h('p', {class: 'lm-traffic-note'}, 'No TAF for this station. Only some airports issue one.'));
    briefing.append(h('h4', {}, 'FAA status'));
    if (!airport.faa) briefing.append(h('p', {class: 'lm-traffic-note'}, 'The FAA status covers US airports only.'));
    else {
      const faaNote = partNote(body.faa, 'FAA status');
      if (faaNote) briefing.append(faaNote);
      const data = body.faa?.data;
      if (data) {
        const when = data.updatedAt ? fmtTime(Date.parse(data.updatedAt)) : data.updatedText || 'an unknown time';
        if (!data.items.length) briefing.append(h('p', {}, `No delays, ground stops or closures listed for ${airport.faa} in the FAA status updated ${when}.`));
        else briefing.append(h('p', {class: 'lm-traffic-note'}, `FAA status updated ${when}:`), h('ul', {class: 'lm-traffic-nas-list'}, data.items.map((item) => h('li', {}, h('strong', {}, NAS_TYPE_WORDS[item.type] || item.typeName), `. ${nasItemWords(item)}`))));
      }
    }
    briefing.append(h('p', {class: 'lm-traffic-source'}, 'Sources: ', ...(body.sources || []).flatMap((s, i) => {
      const url = safeSourceUrl(s?.url);
      return [i ? ', ' : '', url ? h('a', {href: url, target: '_blank', rel: 'noopener noreferrer'}, s.name) : String(s?.name || '')];
    }), '. Not for flight planning.'));
  }

  async function loadAirport(query) {
    const list = await ensureAirports();
    if (!list || destroyed) return null;
    const airport = searchAirports(list.airports, query, 1)[0];
    if (!airport) throw new Error(`No airport matches "${String(query).slice(0, 40)}"`);
    if (!/^[A-Z0-9]{3,4}$/.test(airport.icao)) throw new Error(`${airport.name} has no station code that the weather service accepts`);
    currentAirport = airport;
    airportAbort?.abort();
    airportAbort = new AbortController();
    clear(briefing);
    briefing.append(h('p', {class: 'lm-traffic-note'}, `Loading weather${airport.faa ? ' and FAA status' : ''} for ${airport.icao}…`));
    const params = new URLSearchParams({kind: 'airport', icao: airport.icao});
    if (airport.faa) params.set('faa', airport.faa);
    const {signal} = airportAbort;
    let body;
    try {
      body = await fetchJson(`${API}?${params}`, {signal, maxBytes: 256 * 1024});
    } catch (error) {
      // A newer lookup or close() aborted this one: leave their content alone.
      if (signal.aborted || currentAirport !== airport) return null;
      clear(briefing);
      briefing.append(h('p', {class: 'lm-traffic-warn', role: 'alert'}, `Weather for ${airport.icao} did not load: ${error.message}`),
        h('button', {type: 'button', onclick: () => commands.run('traffic.airport', {query: airport.icao}).then(report)}, 'Retry'));
      throw error;
    }
    if (currentAirport !== airport || signal.aborted) return null;
    renderBriefing(airport, body);
    const metar = decodeMetar(body.metar?.data, now());
    announce(`${airport.icao} briefing loaded`);
    return {
      airport: {icao: airport.icao, iata: airport.iata, faa: airport.faa, name: airport.name, country: airport.country},
      metar: metar ? {observedAt: metar.observedAt == null ? null : new Date(metar.observedAt).toISOString(), raw: metar.raw, decoded: Object.fromEntries(metar.rows)} : {status: body.metar?.status},
      taf: body.taf?.data ? {raw: body.taf.data.rawTAF, issued: body.taf.data.issueTime, validFrom: body.taf.data.validFrom, validTo: body.taf.data.validTo} : {status: body.taf?.status},
      faa: airport.faa ? {status: body.faa?.status, updatedAt: body.faa?.data?.updatedAt ?? null, items: body.faa?.data?.items ?? []} : {status: 'not-covered', note: 'US airports only'},
      note: 'Not for flight planning.',
    };
  }

  async function loadNational() {
    if (destroyed) return null;
    const seq = ++nasSeq;
    nasAbort?.abort();
    nasAbort = new AbortController();
    const {signal} = nasAbort;
    clear(nasBox);
    nasBox.append(h('p', {class: 'lm-traffic-note'}, 'Loading FAA status…'));
    const body = await fetchJson(`${API}?kind=nas`, {signal, maxBytes: 512 * 1024});
    if (destroyed || signal.aborted || seq !== nasSeq) return null;
    clear(nasBox);
    const data = body.data;
    const when = data?.updatedAt ? fmtTime(Date.parse(data.updatedAt)) : data?.updatedText || 'unknown time';
    if (body.stale) nasBox.append(h('p', {class: 'lm-traffic-warn'}, 'The FAA did not answer just now; this is the last copy fetched.'));
    if (!data?.items?.length) { nasBox.append(h('p', {}, `No delays, ground stops or closures listed in the FAA status updated ${when}.`)); return data; }
    nasBox.append(h('p', {class: 'lm-traffic-note'}, `${data.items.length} items in the FAA status updated ${when}:`),
      h('ul', {class: 'lm-traffic-nas-list'}, data.items.map((item) => h('li', {}, h('strong', {}, `${item.airport || item.CTL_Element || 'Airspace'}: ${NAS_TYPE_WORDS[item.type] || item.typeName}`), `. ${nasItemWords(item)}`))));
    return data;
  }

  // ---------- Export ----------
  async function savedSamples(id) {
    try {
      if (!trackStore) {
        const {createTrackStore, indexedDbBackend} = await import('../motion/track-store.js');
        trackStore = createTrackStore({backend: indexedDbBackend()});
      }
      return await trackStore.get(id);
    } catch { return null; }
  }

  async function exportContact(id, format) {
    const object = findObject(id);
    const saved = await savedSamples(id);
    if (!object && !saved) throw new Error('That contact is not loaded and has no saved history');
    const subject = object || {id: saved.id, displayName: saved.displayName, objectType: saved.objectType, sourceName: saved.sourceName};
    const file = exportTrack(format, subject, saved?.samples || [], now());
    download(file.name, file.text, file.type);
    announce(`Exported ${file.points} reported positions as ${format.toUpperCase()}`);
    return {file: file.name, points: file.points, format};
  }

  // ---------- Commands ----------
  const reg = (spec) => { if (commands?.register) disposers.push(commands.register(spec)); };
  reg({
    name: 'traffic.open', title: 'Open flights and ships', effect: 'view',
    description: 'Open the flights and ships panel on the contacts, follow or airports tab.',
    input: {type: 'object', properties: {tab: {type: 'string', enum: TABS.map((t) => t.id)}}},
    run: async (input) => {
      if (commands?.run) await commands.run('tools.open', {tool: 'traffic'});
      tabStrip.select(input.tab || section);
      return {tab: section};
    },
  });
  reg({
    name: 'traffic.list', title: 'List loaded aircraft and vessels', effect: 'read',
    description: 'Counts and up to 100 loaded contacts that match the current traffic filter. Only what the map has loaded.',
    input: {type: 'object', properties: {limit: {type: 'integer', minimum: 1, maximum: 100}}},
    run: ({limit = 25}) => {
      const model = tableModel(objects(), {filter, sortKey, sortDir, now: now()});
      return {
        loaded: model.all, matching: model.shown, filter, filterActive: model.filterActive, hideOnMap,
        contacts: model.rows.slice(0, limit).map((r) => ({id: r.id, kind: r.kind, name: r.name, callsign: r.callsign, hex: r.hex, mmsi: r.mmsi, altitudeFt: r.altitudeFt, onGround: r.onGround, navStatus: r.navStatus, speedKn: r.speedKn == null ? null : Math.round(r.speedKn), lastReportAgeS: r.ageS, squawk: r.squawk})),
        note: 'Coverage is incomplete; only contacts loaded for the current map view are listed.',
      };
    },
  });
  reg({
    name: 'traffic.filter', title: 'Filter flights and ships', effect: 'write',
    description: 'Set the traffic filter (saved in this browser). hideOnMap hides non-matching contacts on the map. reset clears every filter.',
    input: {type: 'object', properties: {
      text: {type: 'string', maxLength: 60}, kinds: {type: 'array', maxItems: 2, items: {type: 'string', enum: ['aircraft', 'vessel']}},
      altMinFt: {type: 'number', minimum: -2000, maximum: 100000}, altMaxFt: {type: 'number', minimum: -2000, maximum: 100000},
      speedMinKn: {type: 'number', minimum: 0, maximum: 2000}, speedMaxKn: {type: 'number', minimum: 0, maximum: 2000},
      ground: {type: 'string', enum: ['any', 'ground', 'air']}, nav: {type: 'string', enum: ['any', 'underway', 'stopped']},
      vesselType: {type: 'string', maxLength: 60}, maxAgeMin: {type: 'integer', enum: [...AGE_LIMITS_MIN]}, emergencyOnly: {type: 'boolean'},
      hideOnMap: {type: 'boolean'}, reset: {type: 'boolean'},
    }},
    run: (input) => {
      const {hideOnMap: hide, reset, ...rest} = input;
      if (hide !== undefined) hideOnMap = hide;
      const next = setFilter(reset ? {...DEFAULT_FILTER} : {...filter, ...rest});
      setTrafficMapFilter(hideOnMap ? next : null, {now});
      syncFilterInputs();
      const model = refreshContacts();
      return {filter: next, hideOnMap, matching: model?.shown.total ?? 0, loaded: model?.all.total ?? 0};
    },
  });
  reg({
    name: 'traffic.select', title: 'Select a contact', effect: 'view',
    description: 'Select a loaded aircraft or vessel on the map by its id (for example aircraft:abc123 or vessel:230123456).',
    input: {type: 'object', required: ['id'], properties: {id: {type: 'string', maxLength: 60}}},
    run: ({id}) => selectContact(id),
  });
  reg({
    name: 'traffic.follow', title: 'Follow a contact', effect: 'write',
    description: 'Follow (id or query: hex code or MMSI) or unfollow (remove:true) a contact, or set quietMinutes. Saved in this browser; alerts run while the page is open.',
    input: {type: 'object', properties: {id: {type: 'string', maxLength: 60}, query: {type: 'string', maxLength: 60}, remove: {type: 'boolean'}, quietMinutes: {type: 'integer', enum: [...QUIET_MINUTES]}}},
    run: ({id, query, remove, quietMinutes}) => {
      if (quietMinutes != null) setFollow({...follow, quietMinutes});
      const target = id || (query ? followIdFrom(query) : null);
      if (query && !target) throw new Error('Type a 6-character hex code or a 9-digit MMSI.');
      if (target && remove) {
        setFollow(removeFollow(follow, target));
        announce(`Stopped following ${target}`);
      } else if (target) {
        const object = findObject(target);
        setFollow(addFollow(follow, {id: target, label: object ? contactRow(object, now()).name : target}, now()));
        announce(`Following ${object ? contactRow(object, now()).name : target}. Alerts run while this page is open.`);
      }
      return {following: follow.items.map((item) => ({id: item.id, label: item.label})), quietMinutes: follow.quietMinutes};
    },
  });
  reg({
    name: 'traffic.airport', title: 'Airport weather and status', effect: 'read',
    description: 'Look up an airport by ICAO, IATA or name: latest METAR and TAF in plain words with raw text, and FAA delays, ground stops and closures for US airports.',
    input: {type: 'object', required: ['query'], properties: {query: {type: 'string', maxLength: 60}}},
    run: ({query}) => {
      tabStrip.select('airport');
      return loadAirport(query);
    },
  });
  reg({
    name: 'traffic.export', title: 'Export a contact track', effect: 'write',
    description: 'Download a contact\'s reported positions as GPX, KML, CSV or GeoJSON, with source and times.',
    input: {type: 'object', required: ['id', 'format'], properties: {id: {type: 'string', maxLength: 100}, format: {type: 'string', enum: Object.keys(EXPORT_FORMATS)}}},
    run: ({id, format}) => exportContact(id, format),
  });

  syncFilterInputs();
  syncFollowTimer();

  return {
    open() {
      opened = true;
      host.hidden = false;
      refreshContacts();
      if (section === 'follow') renderFollow();
      timers.clearInterval(refreshTimer);
      refreshTimer = timers.setInterval(() => { if (section === 'contacts' && !globalThis.document?.hidden) refreshContacts(); }, REFRESH_MS);
    },
    close() {
      opened = false;
      host.hidden = true;
      timers.clearInterval(refreshTimer);
      refreshTimer = null;
      airportAbort?.abort();
      if (hideOnMap) announce('The map still hides contacts that do not match the traffic filter.');
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      timers.clearInterval(refreshTimer);
      timers.clearInterval(followTimer);
      airportAbort?.abort();
      nasAbort?.abort();
      if (hideOnMap) setTrafficMapFilter(null);
      for (const dispose of disposers) dispose();
      table.destroy();
      clear(host);
      host.classList.remove('lm-traffic');
    },
    /** For tests and the integrator: the last table model and a manual follow check. */
    model: () => lastModel,
    checkFollow,
  };
}
