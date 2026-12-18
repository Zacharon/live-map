// Command palette: one fast way to reach every command, tool, view, loaded report, place and contact.
// Opens with Alt+P, a [data-palette-open] button, the palette.open command or the exported open().
// Commands that need input get a form built from their JSON Schema. A `write` command runs only
// after a separate, explicit confirm. Importing this file has no side effects.
import { checkInput } from '../agent/commands.js';
import { loadBoards } from '../annotate/model.js';
import { fenceFromFeature } from '../annotate/geofence.js';
import { eventCoordinates, loadPlaceWatches } from '../alerts/place-watch.js';
import { eventTime, cleanText } from '../alerts/rules.js';
import { formatAge } from '../alerts/nearby.js';
import { h, uid } from '../alerts/dom.js';
import { fieldsFromSchema, readForm } from './form.js';
import { rankItems, pushRecent } from './fuzzy.js';
import { isOpenShortcut, nextIndex, SHORTCUTS, trapTab } from './keys.js';

export const RECENT_KEY = 'liveMapPaletteRecent';
const RESULT_LIMIT = 40;
const KIND_LABELS = { command: 'Command', tool: 'Tool', view: 'View', layer: 'Map layer', report: 'Report', place: 'Place', contact: 'Contact', help: 'Help' };
const EFFECT_LABELS = { read: 'Reads data', view: 'Changes the view', write: 'Saves or changes data' };
const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

let active = null;
/** Opens the palette. Does nothing until mountPalette has run. */
function openActive() { active?.open(); }
export { openActive as open };

export function mountPalette({ map, getState = () => ({}), host, commands, announce = () => {}, fetchJson, storage, getOverlays = () => null } = {}) {
  if (!host || !commands) throw new Error('mountPalette needs host and commands');
  const doc = host.ownerDocument || document;
  const win = doc.defaultView || globalThis;
  const cleanups = [];
  const disposers = [];
  let recents = [];
  try { const saved = JSON.parse(storage?.getItem?.(RECENT_KEY) || '[]'); if (Array.isArray(saved)) recents = saved.filter((id) => typeof id === 'string').slice(0, 8); } catch { recents = []; }
  let cities = null;            // Natural Earth place rows, loaded once on first open
  let citiesRequested = false;
  let results = [];
  let activeIndex = -1;
  let view = 'search';
  let opener = null;

  const ids = { title: uid('lm-pal-title'), list: uid('lm-pal-list'), count: uid('lm-pal-count') };
  const input = h('input', { type: 'text', class: 'lm-pal-input', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': ids.list, 'aria-autocomplete': 'list', 'aria-describedby': ids.count, 'aria-label': 'Search commands, tools, views, map layers, reports, places and contacts', placeholder: 'Type a command, tool, place or report', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'go' });
  const list = h('ul', { class: 'lm-pal-list', id: ids.list, role: 'listbox', 'aria-label': 'Results' });
  const count = h('p', { class: 'lm-pal-count', id: ids.count, role: 'status', 'aria-live': 'polite' });
  const hints = h('p', { class: 'lm-pal-hints', text: 'Up and Down to choose, Enter to open, Escape to close, ? for shortcuts' });
  const searchView = h('div', { class: 'lm-pal-search' }, input, list, count, hints);
  const panelView = h('div', { class: 'lm-pal-panel', hidden: true });
  const dialog = h('dialog', { class: 'lm-palette', 'aria-labelledby': ids.title },
    h('div', { class: 'lm-pal-box' },
      h('div', { class: 'lm-pal-head' }, h('h2', { id: ids.title, text: 'Command palette' }), h('button', { type: 'button', class: 'lm-pal-close', 'aria-label': 'Close palette', onclick: () => close() }, '×')),
      searchView, panelView));
  host.append(dialog);

  // ---- what can be found ----
  function buttonLabel(button) {
    if (typeof button.cloneNode === 'function') {
      const copy = button.cloneNode(true);
      for (const badge of copy.querySelectorAll('[data-alerts-badge]')) badge.remove();
      return copy.textContent.trim();
    }
    const read = (node) => {
      if (node.getAttribute?.('data-alerts-badge') !== null && node.getAttribute?.('data-alerts-badge') !== undefined) return '';
      const kids = node.childNodes || node.children || [];
      return kids.length ? [...kids].map(read).join('') : (node.textContent ?? '');
    };
    return read(button).trim();
  }
  function toolTitles() {
    const titles = new Map();
    for (const button of doc.querySelectorAll('button[data-tool][aria-controls=toolDesk]')) titles.set(button.dataset.tool, buttonLabel(button));
    return titles;
  }
  function baseItems() {
    const catalogue = commands.list();
    const items = catalogue.filter((command) => command.name !== 'palette.open').map((command) => ({ id: `cmd:${command.name}`, kind: 'command', title: command.title, subtitle: `${command.name} · ${EFFECT_LABELS[command.effect]}`, keywords: `${command.name} ${command.description}`, command }));
    const toolOpener = catalogue.find((command) => command.name === 'tools.open');
    const titles = toolTitles();
    for (const tool of toolOpener?.input?.properties?.tool?.enum || []) items.push({ id: `tool:${tool}`, kind: 'tool', title: `Open ${titles.get(tool) || tool}`, subtitle: 'Tool panel', keywords: tool, tool });
    const presets = new Set();
    for (const button of doc.querySelectorAll('button[data-preset]')) {
      if (presets.has(button.dataset.preset)) continue; // the phone sheet repeats the same views
      presets.add(button.dataset.preset);
      items.push({ id: `view:${button.dataset.preset}`, kind: 'view', title: `View: ${button.textContent.trim()}`, subtitle: 'Preset view', keywords: button.dataset.preset, button });
    }
    items.push({ id: 'help:shortcuts', kind: 'help', title: 'Keyboard shortcuts', subtitle: 'Help', keywords: 'keys keyboard help ?' });
    return items;
  }
  function layerItems() {
    return (getOverlays()?.store?.records() || []).map(({ definition, on }) => ({ id: `layer:${definition.id}`, kind: 'layer', title: definition.name, subtitle: on ? 'On. Choose to turn off' : 'Off. Choose to turn on', keywords: `layer ${definition.group || ''} ${definition.source?.name || ''}`, layerId: definition.id, on }));
  }
  function placeItems() {
    const items = [];
    for (const place of loadPlaceWatches(storage)) items.push({ id: `place:watch:${place.id}`, kind: 'place', title: place.name, subtitle: 'Watched place', lat: place.lat, lon: place.lon });
    const store = loadBoards(storage);
    const board = store.boards.find((entry) => entry.id === store.activeId) || store.boards[0];
    for (const feature of board?.features || []) {
      const fence = fenceFromFeature(feature);
      if (!fence) continue;
      const point = fence.kind === 'circle' ? fence.center : fence.rings[0][0];
      items.push({ id: `place:fence:${fence.id}`, kind: 'place', title: fence.name, subtitle: 'Geofence', lat: point[1], lon: point[0] });
    }
    for (const row of cities || []) items.push({ id: `place:city:${row[0]},${row[1]}`, kind: 'place', title: cleanText(row[2], 80), subtitle: `City · ${cleanText(row[3], 60)}`, lat: row[1], lon: row[0] });
    return items;
  }
  function reportItems(now) {
    const state = getState() || {};
    const items = [];
    for (const event of Array.isArray(state.events) ? state.events : []) {
      const point = eventCoordinates(event);
      const when = eventTime(event);
      items.push({ id: `report:${event.id}`, kind: 'report', title: cleanText(event.title || 'Untitled report', 120),
        subtitle: [cleanText(event.place || '', 50), cleanText(event.sourceName || event.source || '', 40), formatAge(when !== null && when <= now ? now - when : null)].filter(Boolean).join(' · '),
        lat: point?.lat ?? null, lon: point?.lon ?? null, eventId: String(event.id) });
    }
    for (const contact of Array.isArray(state.movingObjects) ? state.movingObjects : []) {
      if (!Number.isFinite(contact.latitude) || !Number.isFinite(contact.longitude)) continue;
      items.push({ id: `contact:${contact.id}`, kind: 'contact', title: cleanText(contact.displayName || contact.id, 80), subtitle: `${cleanText(contact.objectType || 'Contact', 20)} · last reported position`, lat: contact.latitude, lon: contact.longitude });
    }
    return items;
  }

  // ---- results ----
  function compute() {
    const query = input.value.trim();
    const items = baseItems();
    if (query.length >= 2) items.push(...layerItems(), ...placeItems(), ...reportItems(Date.now()));
    else items.push(...placeItems().filter((item) => item.id.startsWith('place:watch:') || item.id.startsWith('place:fence:')));
    return rankItems(items, query, { recents, limit: RESULT_LIMIT });
  }

  function paintOptions() {
    list.replaceChildren();
    results.forEach((entry, index) => {
      const { item } = entry;
      const title = h('span', { class: 'lm-pal-title' });
      let last = 0;
      for (const at of entry.indices) {
        if (at < last || at >= item.title.length) continue;
        title.append(item.title.slice(last, at), h('mark', { text: item.title[at] }));
        last = at + 1;
      }
      title.append(item.title.slice(last));
      list.append(h('li', { id: `${ids.list}-${index}`, role: 'option', class: 'lm-pal-option', 'aria-selected': 'false', 'data-index': index, onclick: () => choose(index), onmousemove: () => { if (activeIndex !== index) setActive(index, false); } },
        h('span', { class: 'lm-pal-kind', text: KIND_LABELS[item.kind] }), title,
        entry.recent ? h('span', { class: 'lm-pal-recent', text: 'Recent' }) : null,
        item.subtitle ? h('span', { class: 'lm-pal-sub', text: item.subtitle }) : null));
    });
  }

  function setActive(index, scroll = true) {
    const previous = list.children[activeIndex];
    previous?.setAttribute('aria-selected', 'false');
    activeIndex = index;
    const option = list.children[index];
    if (!option) { input.removeAttribute('aria-activedescendant'); return; }
    option.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', option.getAttribute('id'));
    if (scroll) option.scrollIntoView?.({ block: 'nearest' });
  }

  function refresh() {
    results = compute();
    paintOptions();
    const query = input.value.trim();
    count.textContent = results.length ? `${results.length} result${results.length === 1 ? '' : 's'}${results.length === RESULT_LIMIT ? ' shown, type more to narrow' : ''}` : (query ? 'No results' : 'Nothing to show');
    setActive(results.length ? 0 : -1, false);
  }

  // ---- showing the other views ----
  function showView(next) {
    view = next;
    searchView.hidden = next !== 'search';
    panelView.hidden = next === 'search';
  }
  function backToSearch() {
    showView('search');
    input.focus();
  }
  function panel(...children) {
    panelView.replaceChildren(...children);
    showView('panel');
  }
  const backButton = () => h('button', { type: 'button', class: 'lm-pal-back', onclick: backToSearch }, '← Back to search');

  function showHelp() {
    panel(backButton(), h('h3', { text: 'Keyboard shortcuts' }),
      h('dl', { class: 'lm-pal-keys' }, SHORTCUTS.flatMap((row) => [h('dt', {}, h('kbd', { text: row.keys })), h('dd', { text: row.text })])));
    panelView.querySelector('button')?.focus();
  }

  function showResult(command, outcome) {
    const text = outcome.ok ? JSON.stringify(outcome.result ?? null, null, 2) : outcome.error;
    announce(outcome.ok ? `${command.title} done` : `${command.title} failed`);
    panel(backButton(), h('h3', { text: command.title }),
      h('p', { class: outcome.ok ? 'lm-pal-ok' : 'lm-pal-error', role: outcome.ok ? 'status' : 'alert', text: outcome.ok ? 'Done.' : outcome.error }),
      outcome.ok ? h('pre', { class: 'lm-pal-result', tabindex: '0', 'aria-label': 'Result', text: text.length > 2000 ? `${text.slice(0, 1999)}…` : text }) : null);
    panelView.querySelector('button')?.focus();
  }

  async function runCommand(command, args) {
    const outcome = await commands.run(command.name, args, { actor: 'person' });
    recents = pushRecent(recents, `cmd:${command.name}`);
    storage?.setItem?.(RECENT_KEY, JSON.stringify(recents));
    if (outcome.ok && command.effect === 'view') { close(); announce(`${command.title} done`); return; }
    showResult(command, outcome);
  }

  function showForm(command) {
    const fields = fieldsFromSchema(command.input);
    const errorNote = h('p', { class: 'lm-pal-error', role: 'alert' });
    const controls = new Map();
    const rows = fields.map((field) => {
      const id = uid('lm-pal-field');
      let control;
      if (field.kind === 'enum') control = h('select', { id }, field.required ? null : h('option', { value: '', text: 'Not set' }), field.options.map((option) => h('option', { value: String(option), text: String(option) })));
      else if (field.kind === 'boolean') control = h('input', { id, type: 'checkbox' });
      else if (field.kind === 'json') control = h('textarea', { id, rows: 3, spellcheck: 'false' });
      else control = h('input', { id, type: field.kind === 'string' ? 'text' : 'number', min: field.min, max: field.max, maxlength: field.maxLength, step: field.kind === 'integer' ? 1 : 'any', inputmode: field.kind === 'string' ? null : 'decimal', 'aria-required': field.required ? 'true' : null });
      controls.set(field.name, control);
      const hintId = `${id}-hint`;
      if (field.hint) control.setAttribute('aria-describedby', hintId);
      return h('div', { class: 'lm-pal-field' }, h('label', { for: id, text: field.label + (field.required ? ' (required)' : '') }), control, field.hint ? h('small', { id: hintId, text: field.hint }) : null);
    });
    const isWrite = command.effect === 'write';
    const form = h('form', { class: 'lm-pal-form', novalidate: true, onsubmit: async (event) => {
      event.preventDefault();
      const raw = {};
      for (const [name, control] of controls) raw[name] = control.type === 'checkbox' ? control.checked : control.value;
      const { input: args, errors } = readForm(fields, raw);
      const problems = [...Object.values(errors), ...(Object.keys(errors).length ? [] : checkInput(command.input, args))];
      if (problems.length) { errorNote.textContent = problems.join(' '); return; }
      errorNote.textContent = '';
      run.disabled = true;
      await runCommand(command, args);
    } });
    const run = h('button', { type: 'submit', class: 'lm-pal-primary' }, isWrite ? 'Confirm and run' : 'Run');
    form.append(...rows, errorNote, h('div', { class: 'lm-pal-actions' }, run, h('button', { type: 'button', onclick: backToSearch }, 'Cancel')));
    panel(backButton(), h('h3', { text: command.title }), h('p', { class: 'lm-pal-desc', text: command.description }),
      h('p', { class: `lm-pal-effect lm-pal-effect-${command.effect}`, text: isWrite ? 'This saves or changes data in this browser. It runs only when you press Confirm and run.' : EFFECT_LABELS[command.effect] }),
      form);
    (form.querySelector('input,select,textarea') || run).focus();
  }

  function moveMap(item) {
    if (!map || !Number.isFinite(item.lat) || !Number.isFinite(item.lon)) return false;
    map.setView([item.lat, item.lon], Math.max(map.getZoom?.() ?? 4, item.kind === 'place' ? 8 : 9), { animate: false });
    return true;
  }

  async function choose(index) {
    const entry = results[index];
    if (!entry) return;
    const { item } = entry;
    if (item.kind === 'help') { showHelp(); return; }
    if (item.kind === 'command') {
      const needsForm = item.command.effect === 'write' || Object.keys(item.command.input?.properties || {}).length > 0;
      if (needsForm) showForm(item.command); else await runCommand(item.command, {});
      return;
    }
    if (item.kind === 'tool') {
      recents = pushRecent(recents, item.id);
      storage?.setItem?.(RECENT_KEY, JSON.stringify(recents));
      close();
      const outcome = await commands.run('tools.open', { tool: item.tool }, { actor: 'person' });
      announce(outcome.ok ? `${item.title} done` : outcome.error);
      return;
    }
    if (item.kind === 'layer') {
      close();
      const outcome = await commands.run('layers.set', { id: item.layerId, on: !item.on }, { actor: 'person' });
      announce(outcome.ok ? `${item.title} turned ${item.on ? 'off' : 'on'}` : outcome.error);
      return;
    }
    if (item.kind === 'view') {
      recents = pushRecent(recents, item.id);
      storage?.setItem?.(RECENT_KEY, JSON.stringify(recents));
      close();
      if (item.button.isConnected) item.button.click();
      return;
    }
    close();
    if (item.kind === 'report') {
      moveMap(item);
      doc.dispatchEvent(new win.CustomEvent('livemap:open-event', { detail: { id: item.eventId } }));
      announce(`Showing ${item.title}`);
      return;
    }
    announce(moveMap(item) ? `Moved the map to ${item.title}` : `${item.title} has no position`);
  }

  // ---- opening and closing ----
  async function loadCities() {
    if (citiesRequested || typeof fetchJson !== 'function') return;
    citiesRequested = true;
    try {
      const rows = await fetchJson('./vendor/natural-earth/places.json', { maxBytes: 1024 * 1024 });
      cities = Array.isArray(rows) ? rows.filter((row) => Array.isArray(row) && Number.isFinite(row[0]) && Number.isFinite(row[1]) && typeof row[2] === 'string') : [];
      if (dialog.open && view === 'search') refresh();
    } catch { cities = []; }
  }

  function open() {
    if (dialog.open) { input.focus(); return; }
    opener = doc.activeElement;
    input.value = '';
    showView('search');
    refresh();
    if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
    input.focus();
    void loadCities();
  }
  function close() {
    if (!dialog.open) return;
    if (typeof dialog.close === 'function') dialog.close(); else dialog.removeAttribute('open');
    if (opener?.isConnected && opener !== doc.body) opener.focus?.({ preventScroll: true });
    opener = null;
  }
  const toggle = () => { if (dialog.open) close(); else open(); };

  // ---- keyboard ----
  input.addEventListener('input', () => {
    if (input.value === '?') { input.value = ''; showHelp(); return; }
    refresh();
  });
  input.addEventListener('keydown', (event) => {
    const next = nextIndex(event.key, activeIndex, results.length);
    if (next !== null) { event.preventDefault(); setActive(next); return; }
    if (event.key === 'Enter') { event.preventDefault(); if (!event.isComposing) void choose(activeIndex); }
  });
  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'Tab') {
      const focusable = [...dialog.querySelectorAll(FOCUSABLE)].filter((node) => !node.closest('[hidden]'));
      const target = trapTab(event.shiftKey, focusable.indexOf(doc.activeElement), focusable.length);
      if (target !== null) { event.preventDefault(); focusable[target]?.focus(); }
      return;
    }
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (view === 'search') close(); else backToSearch(); }
  });
  // Escape also reaches here as the dialog's own cancel event in some browsers.
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); if (view === 'search') close(); else backToSearch(); });
  dialog.addEventListener('click', (event) => { if (event.target === dialog) close(); });

  const onKey = (event) => { if (!event.defaultPrevented && isOpenShortcut(event)) { event.preventDefault(); toggle(); } };
  const onClick = (event) => { if (event.target.closest?.('[data-palette-open]')) open(); };
  doc.addEventListener('keydown', onKey);
  doc.addEventListener('click', onClick);
  cleanups.push(() => doc.removeEventListener('keydown', onKey), () => doc.removeEventListener('click', onClick));

  try {
    disposers.push(commands.register({ name: 'palette.open', title: 'Open the command palette', effect: 'view', input: { type: 'object', properties: {} },
      description: 'Open the command palette (Alt+P) to search every command, tool, view, report, place and contact.',
      run: () => { open(); return { open: true }; } }));
  } catch (error) { if (!/already registered/.test(error.message)) throw error; }

  const api = {
    open, close,
    destroy() {
      close();
      for (const fn of cleanups.splice(0)) fn();
      for (const fn of disposers.splice(0)) fn();
      if (active === api) active = null;
      dialog.remove();
    },
  };
  active = api;
  return api;
}
