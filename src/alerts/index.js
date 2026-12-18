// Alerts tool: one inbox for rules you create, alerts other tools push in, and a nearby view.
// Everything runs in this page. Rules, settings and the inbox are saved in this browser only.
// Alerts work only while the page is open and are not an emergency service.
// Importing this file has no side effects. Nothing is evaluated until a rule exists.
import { CATEGORIES } from '../config.js';
import { fenceFromFeature } from '../annotate/geofence.js';
import { loadBoards } from '../annotate/model.js';
import { h, uid } from './dom.js';
import { createEngine } from './engine.js';
import { createInbox } from './inbox.js';
import { formatAge, formatDistance, NEARBY_NOTE, NEARBY_RADII_KM, nearbyReports } from './nearby.js';
import { loadPlaceWatches } from './place-watch.js';
import { describeRule, normalizeRules, RULE_LIMIT, ruleNeeds, ruleTypeLabel, validateRule } from './rules.js';
import { createBatcher, isQuietHours, normalizeQuiet, notificationFor, parseClock, SNOOZE_CHOICES, validTimeZone } from './schedule.js';

export const RULES_KEY = 'liveMapAlertRulesV2';
export const SETTINGS_KEY = 'liveMapAlertSettings';
export const NOT_EMERGENCY = 'Alerts work only while this page is open, in this browser. They can be late or missed, and they are not an emergency service. Do not rely on them for your safety.';
const CHECK_MS = 15000;
const PENDING_LIMIT = 50;
const NEARBY_LIST_LIMIT = 50;
const MAX_TIMEOUT_MS = 2 ** 31 - 1; // setTimeout fires at once for a longer delay (about 24.8 days)

// ---- pushAlert: the way other tools add to the inbox ----
// pushAlert({ id, title, body, at, sourceUrl, lat, lon, kind, severity }, { silent })
//   id and title are required. A second alert with the same id is ignored. `silent: true` adds to the
//   inbox without a system notification or sound, for tools that notify on their own.
// The same thing is reachable without importing this file: document.dispatchEvent(new CustomEvent(
//   'livemap:alert', { detail: alert })).
let active = null;
const pending = [];
export function pushAlert(alert, options = {}) {
  if (active) return active.pushAlert(alert, options);
  if (pending.length < PENDING_LIMIT) pending.push([alert, options]);
  return null;
}

const SEVERITY_LABELS = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low', unknown: 'Severity not reported' };
const MAX_DATE_MS = 8.64e15;
const isoOrNull = (ms) => (Number.isFinite(ms) && Math.abs(ms) <= MAX_DATE_MS ? new Date(ms).toISOString() : null);

function loadJson(storage, key) {
  try { return JSON.parse(storage?.getItem?.(key) || 'null'); } catch { return null; }
}

export function mountAlerts({ map, L, getState = () => ({}), host, commands, announce = () => {}, storage } = {}) {
  if (!host) throw new Error('mountAlerts needs host');
  const doc = host.ownerDocument || document;
  const win = doc.defaultView || globalThis;
  const inbox = createInbox({ storage });
  const engine = createEngine();
  let rules = normalizeRules(loadJson(storage, RULES_KEY));
  const savedSettings = loadJson(storage, SETTINGS_KEY) || {};
  const settings = { paused: savedSettings.paused === true, notify: savedSettings.notify === true, sound: savedSettings.sound === true, quiet: normalizeQuiet(savedSettings.quiet) };
  let device = null;            // { lat, lon } from a click on "Use my location". Memory only, never saved or sent.
  let tab = 'inbox';
  const nearbyPrefs = { source: 'centre', km: 100, sort: 'distance' };
  let timer = null;
  let wake = null;              // ends a snooze: evaluates again when the earliest one runs out
  let lastSignature = '';
  let marker = null;
  let lastList = null;
  let audio = null;
  const cleanups = [];
  const disposers = [];

  const ids = { title: uid('lm-alerts-title') };
  const root = h('section', { class: 'lm-alerts', 'aria-labelledby': ids.title });
  const live = h('p', { class: 'lm-alerts-status', role: 'status' });
  host.append(root);

  const saveRules = () => { storage?.setItem?.(RULES_KEY, JSON.stringify(rules)); };
  const saveSettings = () => { storage?.setItem?.(SETTINGS_KEY, JSON.stringify(settings)); };
  const permission = () => (typeof win.Notification === 'function' ? win.Notification.permission : 'unsupported');
  const say = (text) => { live.textContent = text; announce(text); };

  // ---- reading what is loaded ----
  const events = () => { const state = getState() || {}; return Array.isArray(state.events) ? state.events : []; };
  function fences() {
    const found = new Map();
    const store = loadBoards(storage);
    const board = store.boards.find((item) => item.id === store.activeId) || store.boards[0];
    for (const feature of board?.features || []) {
      const fence = fenceFromFeature(feature);
      if (fence) found.set(fence.id, fence);
    }
    return found;
  }
  const centre = () => { const c = map?.getCenter?.(); return c ? { lat: c.lat, lon: ((((c.lng + 180) % 360) + 360) % 360) - 180 } : null; };
  const context = () => ({ device, fences: fences() });

  // ---- notifications and sound, batched so a burst gives one of each ----
  const batcher = createBatcher({ flush: (items) => deliver(items), setTimer: (fn, ms) => win.setTimeout(fn, ms), clearTimer: (id) => win.clearTimeout(id) });
  function playSound() {
    try {
      const Context = win.AudioContext || win.webkitAudioContext;
      if (!Context) return;
      audio = audio || new Context();
      if (audio.state === 'suspended') audio.resume?.();
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.frequency.value = 660;
      gain.gain.setValueAtTime(0.0001, audio.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.15, audio.currentTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.35);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.start();
      oscillator.stop(audio.currentTime + 0.4);
    } catch { /* A blocked audio context only means no sound. */ }
  }
  async function showSystemNotification(note) {
    const options = { body: note.body, tag: note.tag };
    try {
      const registration = await win.navigator?.serviceWorker?.getRegistration?.();
      if (typeof registration?.showNotification === 'function') { await registration.showNotification(note.title, options); return; }
    } catch { /* Fall through to the page constructor. */ }
    try {
      const shown = new win.Notification(note.title, options);
      shown.onclick = () => { win.focus?.(); api.open(); shown.close?.(); };
    } catch { /* The inbox already holds the alert. */ }
  }
  function deliver(items) {
    if (isQuietHours(Date.now(), settings.quiet)) return;
    if (settings.notify && permission() === 'granted') void showSystemNotification(notificationFor(items));
    if (settings.sound) playSound();
  }

  // ---- the unread badge. Any element with data-alerts-badge shows the count. ----
  function updateBadge() {
    const count = inbox.unread();
    tabButtons.get('inbox').textContent = count ? `Inbox (${count})` : 'Inbox';
    for (const badge of doc.querySelectorAll('[data-alerts-badge]')) {
      badge.hidden = count === 0;
      badge.replaceChildren(h('span', { 'aria-hidden': 'true', text: count > 99 ? '99+' : String(count) }), h('span', { class: 'lm-alerts-sr', text: ` unread alert${count === 1 ? '' : 's'}` }));
    }
    doc.dispatchEvent(new win.CustomEvent('livemap:alerts-unread', { detail: { count } }));
  }

  // ---- adding alerts ----
  function addToInbox(raw, { silent = false } = {}) {
    const item = inbox.add(raw);
    if (item && !silent) batcher.add(item);
    return item;
  }
  function receiveAlert(alert, options = {}) {
    const item = addToInbox(alert, { silent: options.silent === true });
    if (item) say(`New alert: ${item.title}`);
    return item ? { id: item.id } : null;
  }

  // ---- evaluating rules against loaded reports ----
  function check({ force = false } = {}) {
    const list = events();
    const state = getState() || {};
    const signature = `${list.length}:${state.lastLoaded ?? ''}:${rules.map((rule) => `${rule.id}${rule.enabled}${rule.snoozedUntil}`).join()}:${settings.paused}:${device ? 'd' : ''}`;
    if (!force && signature === lastSignature && list === lastList) return [];
    lastSignature = signature;
    lastList = list;
    const found = engine.check(rules, list, context(), { paused: settings.paused });
    let added = 0;
    for (const { alert } of found) if (addToInbox(alert)) added += 1;
    if (added) say(`${added} new alert${added === 1 ? '' : 's'}`);
    return found;
  }

  function syncTimer() {
    // A snoozed rule keeps looking (silently), so reports that arrive during the snooze are seen, not announced after it.
    const wanted = !settings.paused && rules.some((rule) => rule.enabled);
    if (wanted && timer === null) timer = win.setInterval(() => check(), CHECK_MS);
    else if (!wanted && timer !== null) { win.clearInterval(timer); timer = null; }
    if (wake !== null) { win.clearTimeout(wake); wake = null; }
    const now = Date.now();
    const ends = settings.paused ? [] : rules.filter((rule) => rule.enabled && rule.snoozedUntil > now).map((rule) => rule.snoozedUntil);
    if (ends.length) wake = win.setTimeout(() => { wake = null; check({ force: true }); syncTimer(); render(); }, Math.min(Math.min(...ends) - now + 1, MAX_TIMEOUT_MS));
  }

  // ---- rules ----
  function addRule(input) {
    if (rules.length >= RULE_LIMIT) return { error: `You can keep up to ${RULE_LIMIT} rules. Remove one first.` };
    const raw = { ...input };
    if (input.type === 'nearby') {
      if (input.where === 'device') raw.anchor = { kind: 'device' };
      else if (Number.isFinite(input.lat) && Number.isFinite(input.lon)) raw.anchor = { kind: 'fixed', lat: input.lat, lon: input.lon, label: input.placeName || '' };
      else {
        const here = centre();
        if (here) raw.anchor = { kind: 'fixed', lat: here.lat, lon: here.lon, label: `the map centre when added (${here.lat.toFixed(1)}, ${here.lon.toFixed(1)})` };
      }
    }
    if (input.type === 'geofence' && input.fenceId) raw.fenceName = fences().get(input.fenceId)?.name || '';
    const { valid, errors, rule } = validateRule(raw);
    if (!valid) return { error: errors.join(' ') };
    rules = [...rules, rule];
    saveRules();
    // Priming happens now, so reports already loaded never alert for the new rule.
    check({ force: true });
    syncTimer();
    render();
    return { rule };
  }
  function updateRule(id, patch) {
    rules = rules.map((rule) => (rule.id === id ? { ...rule, ...patch } : rule));
    saveRules();
    check({ force: true });
    syncTimer();
    render();
  }
  function removeRule(id) {
    rules = rules.filter((rule) => rule.id !== id);
    engine.forget(id);
    saveRules();
    syncTimer();
    render();
  }

  // ---- show on the map ----
  function showOnMap(item) {
    if (item.lat === null || item.lon === null || !map) return;
    map.setView([item.lat, item.lon], Math.max(map.getZoom?.() ?? 6, 8), { animate: false });
    marker?.remove?.();
    marker = L?.circleMarker ? L.circleMarker([item.lat, item.lon], { radius: 12, color: '#f2d04b', weight: 3, fill: false, interactive: false }).addTo(map) : null;
    if (item.read === false) inbox.markRead(item.id);
    say(`Showing ${item.title} on the map`);
  }

  // ---- rendering ----
  const TABS = [['inbox', 'Inbox'], ['nearby', 'Nearby'], ['rules', 'Rules'], ['settings', 'Settings']];
  const tabButtons = new Map();
  const tabList = h('div', { class: 'lm-alerts-tabs', role: 'tablist', 'aria-label': 'Alerts sections' });
  const panel = h('div', { class: 'lm-alerts-panel', role: 'tabpanel', tabindex: '-1' });
  for (const [id, label] of TABS) {
    const button = h('button', { type: 'button', role: 'tab', id: `${ids.title}-${id}`, 'data-tab': id, onclick: () => selectTab(id) }, label);
    tabButtons.set(id, button);
    tabList.append(button);
  }
  tabList.addEventListener('keydown', (event) => {
    const order = TABS.map(([id]) => id);
    const index = order.indexOf(tab);
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: order.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    selectTab(order[(next + order.length) % order.length]);
    tabButtons.get(tab).focus();
  });
  root.append(
    h('h3', { id: ids.title, class: 'lm-alerts-title', tabindex: '-1', text: 'Alerts' }),
    h('p', { class: 'lm-alerts-warning', text: NOT_EMERGENCY }),
    tabList, live, panel);

  function selectTab(id) { tab = id; render(); }

  function rememberFocus() {
    const focused = doc.activeElement;
    return focused && root.contains(focused) ? focused.dataset.focusKey || null : null;
  }

  function render() {
    const key = rememberFocus();
    for (const [id, button] of tabButtons) {
      button.setAttribute('aria-selected', String(id === tab));
      button.tabIndex = id === tab ? 0 : -1;
    }
    panel.setAttribute('aria-labelledby', `${ids.title}-${tab}`);
    panel.replaceChildren(...({ inbox: renderInbox, nearby: renderNearby, rules: renderRules, settings: renderSettings }[tab])());
    if (key) panel.querySelector(`[data-focus-key="${CSS.escape(key)}"]`)?.focus();
    updateBadge();
  }

  function renderInbox() {
    const items = inbox.list();
    const unread = inbox.unread();
    const bar = h('div', { class: 'lm-alerts-bar' },
      h('strong', { text: items.length ? `${unread} unread of ${items.length}` : 'No alerts yet' }),
      h('button', { type: 'button', 'data-focus-key': 'read-all', disabled: unread === 0, onclick: () => { inbox.markAllRead(); say('All alerts marked read'); render(); } }, 'Mark all read'),
      h('button', { type: 'button', 'data-focus-key': 'clear', disabled: !items.length, onclick: () => { inbox.clear(); say('Inbox cleared'); render(); } }, 'Clear'));
    if (!items.length) {
      return [bar, h('p', { class: 'lm-alerts-empty', text: settings.paused ? 'All alerts are paused.' : rules.length ? 'Nothing new since your rules were set. Reports already loaded do not alert.' : 'Add a rule and new matching reports will appear here. Other tools can add alerts too.' })];
    }
    const list = h('ul', { class: 'lm-alerts-list' });
    for (const item of items) {
      const mapButton = item.lat !== null ? h('button', { type: 'button', 'data-focus-key': `map-${item.id}`, onclick: () => showOnMap(item) }, 'Show on map') : null;
      const link = item.sourceUrl ? h('a', { href: item.sourceUrl, target: '_blank', rel: 'noopener noreferrer', text: 'Source' }) : null;
      list.append(h('li', { class: `lm-alerts-item${item.read ? '' : ' unread'}`, 'data-severity': item.severity },
        h('div', { class: 'lm-alerts-item-head' },
          item.read ? null : h('span', { class: 'lm-alerts-dot', role: 'img', 'aria-label': 'Unread' }),
          h('strong', { text: item.title })),
        item.body ? h('p', { class: 'lm-alerts-body', text: item.body }) : null,
        h('p', { class: 'lm-alerts-meta', text: `${item.kind} · ${SEVERITY_LABELS[item.severity]} · ${formatAge(item.at === null ? null : Date.now() - item.at)}` }),
        h('div', { class: 'lm-alerts-actions' }, mapButton, link,
          h('button', { type: 'button', 'data-focus-key': `read-${item.id}`, onclick: () => { inbox.markRead(item.id, !item.read); render(); } }, item.read ? 'Mark unread' : 'Mark read'),
          h('button', { type: 'button', 'data-focus-key': `del-${item.id}`, onclick: () => { inbox.remove(item.id); render(); } }, 'Remove'))));
    }
    return [bar, list];
  }

  function nearbyOrigin() {
    if (nearbyPrefs.source === 'device') return device;
    return centre();
  }

  function renderNearby() {
    const origin = nearbyOrigin();
    const controls = h('div', { class: 'lm-alerts-form' },
      h('label', {}, 'Around ', h('select', { 'data-focus-key': 'nb-source', onchange: (event) => { nearbyPrefs.source = event.target.value; render(); } },
        h('option', { value: 'centre', selected: nearbyPrefs.source === 'centre', text: 'The map centre' }),
        h('option', { value: 'device', selected: nearbyPrefs.source === 'device', text: 'My location' }))),
      h('label', {}, 'Within ', h('select', { 'data-focus-key': 'nb-km', onchange: (event) => { nearbyPrefs.km = Number(event.target.value); render(); } },
        NEARBY_RADII_KM.map((km) => h('option', { value: km, selected: nearbyPrefs.km === km, text: `${km} km` })))),
      h('label', {}, 'Sort by ', h('select', { 'data-focus-key': 'nb-sort', onchange: (event) => { nearbyPrefs.sort = event.target.value; render(); } },
        h('option', { value: 'distance', selected: nearbyPrefs.sort === 'distance', text: 'Distance, then newest' }),
        h('option', { value: 'newest', selected: nearbyPrefs.sort === 'newest', text: 'Newest, then distance' }))));
    const out = [controls];
    if (nearbyPrefs.source === 'device' && !device) {
      out.push(locationButton(), h('p', { class: 'lm-alerts-empty', text: 'Press the button to use your location. It stays in this page and is not sent anywhere.' }));
      return out;
    }
    if (nearbyPrefs.source === 'device') out.push(h('p', { class: 'lm-alerts-fine' }, 'Using your location, kept in memory only. ', h('button', { type: 'button', 'data-focus-key': 'forget', onclick: () => { device = null; render(); } }, 'Forget it')));
    const found = nearbyReports(events(), origin, { km: nearbyPrefs.km, sort: nearbyPrefs.sort, limit: Infinity });
    const rows = found.slice(0, NEARBY_LIST_LIMIT);
    out.push(h('p', { class: 'lm-alerts-fine', role: 'status', text: `${found.length} loaded report${found.length === 1 ? '' : 's'} within ${nearbyPrefs.km} km.${found.length > rows.length ? ` Only the first ${rows.length} are listed.` : ''}` }));
    const list = h('ul', { class: 'lm-alerts-list' });
    for (const row of rows) {
      list.append(h('li', { class: 'lm-alerts-item', 'data-severity': row.severity },
        h('strong', { text: row.title }),
        h('p', { class: 'lm-alerts-meta', text: `${formatDistance(row.distanceKm)} away · ${formatAge(row.ageMs)} · ${row.source} · ${SEVERITY_LABELS[row.severity] || row.severity}` }),
        h('div', { class: 'lm-alerts-actions' },
          h('button', { type: 'button', 'data-focus-key': `nbmap-${row.id}-${row.lat}`, onclick: () => showOnMap({ ...row, read: true }) }, 'Show on map'),
          row.sourceUrl ? h('a', { href: row.sourceUrl, target: '_blank', rel: 'noopener noreferrer', text: 'Source' }) : null)));
    }
    out.push(list, h('p', { class: 'lm-alerts-fine', text: NEARBY_NOTE }));
    return out;
  }

  function locationButton() {
    return h('button', { type: 'button', 'data-focus-key': 'locate', onclick: () => {
      const geolocation = win.navigator?.geolocation;
      if (!geolocation) { say('This browser cannot give a location.'); return; }
      geolocation.getCurrentPosition(
        (position) => { device = { lat: position.coords.latitude, lon: position.coords.longitude }; say('Location set for this page only'); check({ force: true }); render(); },
        (error) => say(error?.code === 1 ? 'Location was not allowed. You can still use the map centre.' : 'Your location could not be found.'),
        { maximumAge: 300000, timeout: 15000 });
    } }, 'Use my location');
  }

  function renderRules() {
    const out = [];
    const list = h('ul', { class: 'lm-alerts-list' });
    for (const rule of rules) {
      const now = Date.now();
      const need = ruleNeeds(rule, context());
      const snoozed = rule.snoozedUntil > now;
      list.append(h('li', { class: 'lm-alerts-item' },
        h('strong', { text: rule.name }),
        h('p', { class: 'lm-alerts-meta', text: `${ruleTypeLabel(rule.type)} · ${describeRule(rule)}` }),
        h('p', { class: 'lm-alerts-meta', text: need || (!rule.enabled ? 'Off' : snoozed ? `Snoozed until ${new Date(rule.snoozedUntil).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : settings.paused ? 'Paused (all alerts)' : 'Watching loaded reports') }),
        h('div', { class: 'lm-alerts-actions' },
          h('button', { type: 'button', 'aria-pressed': String(rule.enabled), 'data-focus-key': `on-${rule.id}`, onclick: () => updateRule(rule.id, { enabled: !rule.enabled, snoozedUntil: 0 }) }, rule.enabled ? 'On' : 'Off'),
          snoozed
            ? h('button', { type: 'button', 'data-focus-key': `unsnooze-${rule.id}`, onclick: () => updateRule(rule.id, { snoozedUntil: 0 }) }, 'End snooze')
            : h('select', { 'aria-label': `Snooze ${rule.name}`, 'data-focus-key': `snooze-${rule.id}`, onchange: (event) => { const choice = SNOOZE_CHOICES.find((item) => item.id === event.target.value); if (choice) updateRule(rule.id, { snoozedUntil: Date.now() + choice.ms }); } },
              h('option', { value: '', text: 'Snooze…' }), SNOOZE_CHOICES.map((choice) => h('option', { value: choice.id, text: choice.label }))),
          h('button', { type: 'button', 'data-focus-key': `rm-${rule.id}`, onclick: () => removeRule(rule.id) }, 'Remove'))));
    }
    out.push(rules.length ? list : h('p', { class: 'lm-alerts-empty', text: 'No rules yet. A rule alerts only for reports that arrive after you add it.' }));
    out.push(ruleForm());
    return out;
  }

  function ruleForm() {
    const fenceList = [...fences().values()];
    const places = loadPlaceWatches(storage);
    const field = (label, control) => h('label', { class: 'lm-alerts-field' }, h('span', { text: label }), control);
    const type = h('select', { name: 'type', 'data-focus-key': 'f-type' }, ['reports', 'nearby', 'geofence', 'quake'].map((value) => h('option', { value, text: { reports: 'Reports by category, severity, keyword or source', nearby: 'Reports within a distance of a place', geofence: 'Reports inside a saved geofence', quake: 'New earthquake of a magnitude or more' }[value] })));
    const name = h('input', { type: 'text', name: 'name', maxlength: 60, placeholder: 'Optional name' });
    const category = h('select', { name: 'category' }, h('option', { value: '', text: 'Any category' }), Object.entries(CATEGORIES).map(([id, item]) => h('option', { value: id, text: item.label })));
    const severity = h('select', { name: 'minSeverity' }, h('option', { value: '', text: 'Any severity' }), ['low', 'medium', 'high', 'critical'].map((id) => h('option', { value: id, text: `${SEVERITY_LABELS[id]} or higher` })));
    const keyword = h('input', { type: 'text', name: 'keyword', maxlength: 80, placeholder: 'For example flood bridge' });
    const source = h('input', { type: 'text', name: 'source', maxlength: 80, placeholder: 'Part of a source name' });
    const where = h('select', { name: 'where' },
      h('option', { value: 'map-centre', text: 'The map centre now' }), h('option', { value: 'device', text: 'My location (asks on a click)' }),
      places.map((place) => h('option', { value: `place:${place.id}`, text: `Saved place: ${place.name}` })));
    const km = h('input', { type: 'number', name: 'km', min: 1, max: 5000, value: 100, inputmode: 'numeric' });
    const fence = h('select', { name: 'fenceId' }, fenceList.length ? fenceList.map((item) => h('option', { value: item.id, text: item.name })) : h('option', { value: '', text: 'No geofences on the active board' }));
    const magnitude = h('input', { type: 'number', name: 'minMagnitude', min: 0, max: 10, step: 0.1, value: 5, inputmode: 'decimal' });
    const sections = {
      common: [field('Category', category), field('Severity', severity), field('Keyword', keyword), field('Source', source)],
      nearby: [field('Around', where), field('Distance in km', km)],
      geofence: [field('Geofence', fence)],
      quake: [field('Magnitude at or above', magnitude)],
    };
    const groups = Object.fromEntries(Object.entries(sections).map(([id, nodes]) => [id, h('div', { class: 'lm-alerts-group', 'data-for': id }, nodes)]));
    const errorNote = h('p', { class: 'lm-alerts-error', role: 'alert' });
    const sync = () => {
      groups.nearby.hidden = type.value !== 'nearby';
      groups.geofence.hidden = type.value !== 'geofence';
      groups.quake.hidden = type.value !== 'quake';
    };
    type.addEventListener('change', sync);
    sync();
    const form = h('form', { class: 'lm-alerts-form', onsubmit: async (event) => {
      event.preventDefault();
      const input = { type: type.value, name: name.value };
      if (category.value) input.categories = [category.value];
      if (severity.value) input.minSeverity = severity.value;
      if (keyword.value.trim()) input.keyword = keyword.value.trim();
      if (source.value.trim()) input.source = source.value.trim();
      if (input.type === 'nearby') {
        input.km = Number(km.value);
        if (where.value.startsWith('place:')) {
          const place = places.find((item) => `place:${item.id}` === where.value);
          if (place) Object.assign(input, { lat: place.lat, lon: place.lon, placeName: place.name });
        } else input.where = where.value;
      }
      if (input.type === 'geofence') input.fenceId = fence.value;
      if (input.type === 'quake') input.minMagnitude = Number(magnitude.value);
      let outcome;
      if (commands?.run) {
        outcome = await commands.run('alerts.rule-add', input, { actor: 'person' });
      } else {
        try { outcome = { ok: true, result: addRuleResult(addRule(input)) }; } catch (error) { outcome = { ok: false, error: error.message }; }
      }
      if (!outcome.ok) { errorNote.textContent = outcome.error; return; }
      errorNote.textContent = '';
      say(`Rule added: ${outcome.result?.name || ''}. Only reports that arrive from now on will alert.`);
    } },
      h('h4', { text: 'Add a rule' }),
      field('Kind', type), field('Name', name), groups.common, groups.nearby, groups.geofence, groups.quake, errorNote,
      h('button', { type: 'submit', class: 'lm-alerts-primary', 'data-focus-key': 'f-submit', disabled: rules.length >= RULE_LIMIT }, 'Add rule'),
      h('p', { class: 'lm-alerts-fine', text: 'A new rule ignores everything already loaded. A rule that needs your location waits until you press "Use my location" once.' }));
    return form;
  }
  function addRuleResult(outcome) {
    if (outcome.error) throw new Error(outcome.error);
    return { id: outcome.rule.id, name: outcome.rule.name, description: describeRule(outcome.rule) };
  }

  function renderSettings() {
    const out = [];
    const toggle = (label, checked, onchange, key, hint) => h('div', { class: 'lm-alerts-setting' },
      h('label', {}, h('input', { type: 'checkbox', checked, 'data-focus-key': key, onchange }), ' ', label), hint ? h('p', { class: 'lm-alerts-fine', text: hint }) : null);
    out.push(toggle('Pause all alerts', settings.paused, (event) => { settings.paused = event.target.checked; saveSettings(); check({ force: true }); syncTimer(); say(settings.paused ? 'All alerts paused' : 'Alerts resumed. Reports that arrived while paused will not alert.'); render(); }, 'paused',
      'While paused nothing is checked. Reports that arrive meanwhile are not announced when you resume.'));
    const notifyHint = permission() === 'unsupported' ? 'This browser has no system notifications.' : permission() === 'denied' ? 'Notifications are blocked for this site in your browser settings.' : 'Off by default. Your browser asks for permission when you turn this on. A burst of alerts gives one notification.';
    out.push(toggle('System notification', settings.notify && permission() === 'granted', async (event) => {
      if (!event.target.checked) { settings.notify = false; saveSettings(); render(); return; }
      let result = permission();
      if (result === 'default') { try { result = await win.Notification.requestPermission(); } catch { result = 'denied'; } }
      settings.notify = result === 'granted';
      saveSettings();
      say(settings.notify ? 'System notifications on' : 'System notifications stay off. Permission was not given.');
      render();
    }, 'notify', notifyHint));
    out.push(toggle('Short sound', settings.sound, (event) => { settings.sound = event.target.checked; saveSettings(); if (settings.sound) playSound(); render(); }, 'sound', 'Off by default. One short tone per batch of alerts.'));
    const quiet = settings.quiet;
    const updateQuiet = (patch) => { settings.quiet = normalizeQuiet({ ...settings.quiet, ...patch }); saveSettings(); render(); };
    out.push(h('fieldset', { class: 'lm-alerts-quiet' }, h('legend', { text: 'Quiet hours' }),
      toggle('Hold back notifications and sound', quiet.enabled, (event) => updateQuiet({ enabled: event.target.checked }), 'quiet-on', 'Alerts still reach the inbox. The window may cross midnight.'),
      h('label', {}, 'From ', h('input', { type: 'time', value: quiet.start, 'data-focus-key': 'quiet-start', onchange: (event) => { if (parseClock(event.target.value) !== null) updateQuiet({ start: event.target.value }); } })),
      h('label', {}, ' to ', h('input', { type: 'time', value: quiet.end, 'data-focus-key': 'quiet-end', onchange: (event) => { if (parseClock(event.target.value) !== null) updateQuiet({ end: event.target.value }); } })),
      h('label', {}, ' Time zone ', h('input', { type: 'text', value: quiet.timeZone, placeholder: 'This device, or e.g. Europe/Paris', spellcheck: 'false', 'data-focus-key': 'quiet-tz', onchange: (event) => {
        const value = event.target.value.trim();
        if (value && !validTimeZone(value)) { say('That time zone name was not recognised.'); event.target.value = quiet.timeZone; return; }
        updateQuiet({ timeZone: value });
      } }))));
    out.push(h('p', { class: 'lm-alerts-fine', text: 'Place watches keep their own alerts and notifications in the Watch a place panel.' }), h('p', { class: 'lm-alerts-fine', text: NOT_EMERGENCY }));
    return out;
  }

  // ---- commands, so buttons and the map agent share one path ----
  const register = (spec) => {
    if (!commands?.register) return;
    try { disposers.push(commands.register(spec)); } catch (error) { if (!/already registered/.test(error.message)) throw error; }
  };
  const RULE_INPUT = {
    type: 'object',
    required: ['type'],
    properties: {
      type: { type: 'string', enum: ['reports', 'nearby', 'geofence', 'quake'] },
      name: { type: 'string', maxLength: 60 },
      categories: { type: 'array', items: { type: 'string', enum: Object.keys(CATEGORIES) }, maxItems: 5 },
      minSeverity: { type: 'string', enum: ['low', 'medium', 'high', 'critical'] },
      keyword: { type: 'string', maxLength: 80 },
      source: { type: 'string', maxLength: 80 },
      where: { type: 'string', enum: ['map-centre', 'device'] },
      lat: { type: 'number', minimum: -90, maximum: 90 },
      lon: { type: 'number', minimum: -180, maximum: 180 },
      placeName: { type: 'string', maxLength: 60 },
      km: { type: 'number', minimum: 1, maximum: 5000 },
      fenceId: { type: 'string', maxLength: 80 },
      minMagnitude: { type: 'number', minimum: 0, maximum: 10 },
    },
  };
  register({ name: 'alerts.open', title: 'Open alerts', effect: 'view', input: { type: 'object', properties: {} },
    description: 'Open the alert inbox with rules, nearby reports and settings.',
    run: async () => {
      const toolsOpen = commands.list?.().find((command) => command.name === 'tools.open');
      if (toolsOpen?.input?.properties?.tool?.enum?.includes('alerts')) await commands.run('tools.open', { tool: 'alerts' }, { actor: 'person' });
      else api.open();
      return { open: true, unread: inbox.unread() };
    } });
  register({ name: 'alerts.rule-add', title: 'Add an alert rule', effect: 'write', input: RULE_INPUT,
    description: 'Add a rule that alerts on new loaded reports: by category, severity, keyword or source (type reports), within km of the map centre or a point (nearby), inside a saved geofence (geofence), or an earthquake of a magnitude or more (quake). Reports already loaded never alert.',
    run: (input) => addRuleResult(addRule(input)) });
  register({ name: 'alerts.list', title: 'List alerts and rules', effect: 'read', input: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 50 } } },
    description: 'Unread count, whether alerts are paused, the rules, and the latest alerts from the inbox. Alerts exist only while this page is open.',
    run: ({ limit = 10 } = {}) => ({
      unread: inbox.unread(), paused: settings.paused,
      rules: rules.map((rule) => ({ id: rule.id, name: rule.name, enabled: rule.enabled, description: describeRule(rule), waiting: ruleNeeds(rule, context()) })),
      alerts: inbox.list().slice(0, limit).map((item) => ({ id: item.id, title: item.title, body: item.body, at: isoOrNull(item.at), kind: item.kind, severity: item.severity, read: item.read, lat: item.lat, lon: item.lon, sourceUrl: item.sourceUrl })),
    }) });
  register({ name: 'alerts.nearby', title: 'Reports near the map centre', effect: 'read',
    input: { type: 'object', properties: { km: { type: 'number', minimum: 1, maximum: 1000 }, sort: { type: 'string', enum: ['distance', 'newest'] }, limit: { type: 'integer', minimum: 1, maximum: 50 } } },
    description: 'Loaded reports with coordinates near the map centre, sorted by distance or time. No report nearby does not mean it is safe.',
    run: ({ km = 100, sort = 'distance', limit = 10 } = {}) => {
      const origin = centre();
      const rows = nearbyReports(events(), origin, { km, sort, limit: Infinity });
      return { origin, note: NEARBY_NOTE, count: rows.length, reports: rows.slice(0, limit).map(({ id, title, distanceKm, at, source, severity, sourceUrl }) => ({ id, title, distanceKm: Math.round(distanceKm * 10) / 10, at: isoOrNull(at), source, severity, sourceUrl })) };
    } });

  // ---- hooks: other tools and the page ----
  const onPushed = (event) => { if (event.detail && typeof event.detail === 'object') receiveAlert(event.detail, { silent: event.detail.silent === true }); };
  doc.addEventListener('livemap:alert', onPushed);
  // The integrator can dispatch this after each successful load. It is only a nudge: polling covers it.
  const onLoaded = () => check();
  doc.addEventListener('livemap:events-loaded', onLoaded);
  const unsubscribe = inbox.subscribe(() => { updateBadge(); if (tab === 'inbox') render(); });
  cleanups.push(() => doc.removeEventListener('livemap:alert', onPushed), () => doc.removeEventListener('livemap:events-loaded', onLoaded), unsubscribe);

  const api = {
    open() { root.hidden = false; render(); check({ force: true }); },
    close() { root.hidden = true; marker?.remove?.(); marker = null; },
    check,
    pushAlert: receiveAlert,
    destroy() {
      if (timer !== null) win.clearInterval(timer);
      timer = null;
      if (wake !== null) win.clearTimeout(wake);
      wake = null;
      batcher.cancel();
      marker?.remove?.();
      for (const fn of cleanups.splice(0)) fn();
      for (const fn of disposers.splice(0)) fn();
      audio?.close?.();
      if (active === api) active = null;
      root.remove();
    },
  };
  active = api;
  for (const [alert, options] of pending.splice(0)) receiveAlert(alert, options);
  render();
  syncTimer();
  if (rules.length) check({ force: true });
  return api;
}
