import {segments} from '../moving-objects/contact-history.js';
import {
  MAX_CATALOG_BYTES, MAX_IMPORT_BYTES, MAX_IMPORT_OBJECTS, SOURCE, CELESTRAK, coverageSummary, elementAge, epochMs, isoMinute,
  searchCatalog, validateCatalog,
} from './orbit-catalog.js';

const DEMO = 'demo';
const DEMO_LABEL = 'ISS · historical example · June 2019';
const CATALOG_URL = new URL('../../data/orbits/civil-catalog.json', import.meta.url);
const ESTIMATE_NOTE = 'Estimated from mean orbital elements with SGP4, ±45 minutes around the orbital time. Not live telemetry.';

function el(tag, props = {}, children = []) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function link(href, text) {
  return el('a', {href, textContent: text, target: '_blank', rel: 'noopener noreferrer'});
}

function optionLabel(row) {
  return `${row.OBJECT_NAME || 'Unnamed'} · #${row.NORAD_CAT_ID}`.slice(0, 60);
}

// Builds the desk's extra controls inside #orbitDesk around the existing markup.
function buildControls(pick, slider, status) {
  const search = el('input', {type: 'search', placeholder: 'Search name, NORAD or COSPAR ID', autocomplete: 'off', maxLength: 60});
  search.setAttribute('aria-label', 'Search satellites');
  search.dataset.orbitSearch = '';
  const epoch = el('button', {type: 'button', textContent: 'Epoch'});
  epoch.dataset.orbitEpoch = '';
  const now = el('button', {type: 'button', textContent: 'Now'});
  now.dataset.orbitNow = '';
  const time = el('input', {type: 'datetime-local', step: 60});
  time.setAttribute('aria-label', 'Orbital time in UTC');
  time.dataset.orbitTime = '';
  const timeRow = el('div', {role: 'group'}, [el('span', {textContent: 'Orbital time (UTC) '}), epoch, now, time]);
  timeRow.setAttribute('aria-label', 'Orbital time');
  const elements = el('p');
  elements.dataset.orbitElements = '';
  elements.setAttribute('aria-live', 'polite');
  const coverage = el('p');
  coverage.dataset.orbitCoverage = '';
  pick.before(search);
  slider.before(timeRow);
  status.after(elements, coverage);
  return {search, epoch, now, time, elements, coverage};
}

export function createOrbitDesk(map, getGlobe) {
  const panel = document.querySelector('#orbitDesk');
  const slider = panel.querySelector('input[type=range]');
  const file = panel.querySelector('input[type=file]');
  const pick = panel.querySelector('select');
  const status = panel.querySelector('output');
  const intro = panel.querySelector('p');
  if (intro) intro.textContent = ESTIMATE_NOTE;
  file.accept = '.json,.csv,application/json,text/csv';
  const ui = buildControls(pick, slider, status);
  const layer = L.layerGroup();
  let catalog = null, catalogState = 'idle';
  let imported = [];
  let selected = DEMO;
  let centerMs = null; // null: centred on the element epoch
  let track, enabled, point, orbit;
  let revision = 0;

  function entry(key = selected) {
    if (key.startsWith('cat:') && catalog) {
      const row = catalog.objects.find((o) => `cat:${o.NORAD_CAT_ID}` === key);
      if (row) {
        const request = catalog.requests.find((r) => r.group === row.GROUP);
        return {key, row, name: row.OBJECT_NAME, provenance: [`${CELESTRAK.groups[row.GROUP].label} group · `, link(SOURCE.url, SOURCE.name), ` · retrieved ${isoMinute(Date.parse(request.retrievedAt))}`]};
      }
    }
    if (key.startsWith('file:')) {
      const row = imported[Number(key.slice(5))];
      if (row) return {key, row, name: row.OBJECT_NAME || `#${row.NORAD_CAT_ID}`, provenance: ['Your local file · not checked against any source']};
    }
    return {key: DEMO, row: null, name: 'ISS (historical example)', provenance: ['Example elements from the ', link('https://github.com/shashwatak/satellite-js', 'satellite.js documentation')]};
  }

  function renderOptions() {
    const query = ui.search.value;
    pick.replaceChildren(new Option(DEMO_LABEL, DEMO));
    const groups = [];
    if (catalog) groups.push(['cat:', `Civil catalog`, catalog.objects]);
    if (imported.length) groups.push(['file:', 'Your file', imported.map((row, index) => ({...row, FILE_INDEX: index}))]);
    for (const [prefix, label, rows] of groups) {
      const matches = searchCatalog(rows, query, 80);
      const keyOf = (row) => prefix === 'cat:' ? `cat:${row.NORAD_CAT_ID}` : `file:${row.FILE_INDEX}`;
      const current = rows.find((row) => keyOf(row) === selected);
      // Keep the active selection separate from new matches so Enter can change it.
      if (current && !matches.includes(current)) pick.append(new Option(optionLabel(current),selected));
      const group = el('optgroup', {label: `${label} · ${matches.length} of ${rows.length}`});
      for (const row of matches) group.append(new Option(optionLabel(row), keyOf(row)));
      if (matches.length) pick.append(group);
    }
    pick.value = selected;
    if (pick.value !== selected) { selected = DEMO; pick.value = DEMO; }
  }

  function renderCoverage() {
    const lines = [];
    if (catalogState === 'ready') {
      lines.push(coverageSummary(catalog, Date.now()), '. ', SOURCE.attribution, ' · ', link(SOURCE.url, 'CelesTrak'), ' · ', link(SOURCE.policyUrl, 'usage policy'));
    } else if (catalogState === 'failed') {
      lines.push('Civil catalog unavailable. The ISS example and local files still work.');
    } else if (catalogState === 'loading') {
      lines.push('Loading the civil satellite catalog…');
    }
    ui.coverage.replaceChildren(...lines);
  }

  function renderTime(epoch) {
    const center = centerMs ?? epoch;
    ui.time.value = Number.isFinite(center) ? new Date(center).toISOString().slice(0, 16) : '';
    ui.epoch.setAttribute('aria-pressed', String(centerMs === null));
  }

  function draw() {
    const index = Number(slider.value);
    const fix = track?.[index];
    if (!fix || !enabled) return;
    point.setLatLng([fix.latitude, fix.longitude]);
    slider.setAttribute('aria-valuetext',isoMinute(fix.observedAt));
    status.textContent = new Date(fix.observedAt).toISOString().slice(0, 19).replace('T', ' ') +
      ' UTC · estimate · ' + Math.round(fix.altitude / 1000) + ' km · ' + fix.latitude.toFixed(2) + '°, ' + fix.longitude.toFixed(2) + '°';
    getGlobe()?.setOrbit?.(track, index);
  }
  function clear() {
    track = null;
    layer.clearLayers();
    getGlobe()?.setOrbit?.(null);
    slider.disabled = true;
  }

  async function loadCatalog() {
    if (catalogState !== 'idle') return;
    catalogState = 'loading';
    renderCoverage();
    try {
      const response = await fetch(CATALOG_URL, {credentials: 'same-origin'});
      if (!response.ok) throw new Error('Catalog unavailable');
      const text = await response.text();
      if (text.length > MAX_CATALOG_BYTES) throw new Error('Catalog too large');
      catalog = validateCatalog(JSON.parse(text));
      catalogState = 'ready';
    } catch {
      catalog = null;
      catalogState = 'failed';
    }
    renderOptions();
    renderCoverage();
  }

  async function solve() {
    const request = ++revision;
    clear();
    status.textContent = 'Computing ground track…';
    try {
      orbit ??= await import('./orbit.js');
      if (request !== revision || !enabled) return;
      const current = entry();
      const epoch = current.row ? epochMs(current.row.EPOCH) : orbit.satEpochMs(orbit.historicalStation());
      const center = centerMs ?? epoch;
      const age = elementAge(new Date(epoch).toISOString(), center);
      renderTime(epoch);
      const badge = el('strong', {textContent: !current.row && centerMs===null ? 'Historical example at epoch' : age.label});
      badge.dataset.orbitAge = age.state;
      ui.elements.replaceChildren(
        `${current.name}${current.row ? ` · NORAD ${current.row.NORAD_CAT_ID}` : ''} · elements epoch ${isoMinute(epoch)} · `,
        badge, el('br'), ...current.provenance,
      );
      if (age.state === 'refused') {
        status.textContent = 'No track drawn. Estimates this far from the element epoch are unreliable. Choose Epoch, or load newer elements.';
        return;
      }
      track = orbit.solveTrack(current.row, center);
      const style = age.state === 'fresh' ? {dashArray: '6 5', opacity: 1} : {dashArray: '2 7', opacity: 0.7};
      for (const arc of segments(track)) {
        L.polyline(arc.map((p) => [p.latitude, p.longitude]), {color: '#62e7dc', weight: 2, interactive: false, ...style}).addTo(layer);
      }
      point = L.circleMarker([0, 0], {radius: 6, weight: 2, color: '#fff', fillColor: '#0b948c', fillOpacity: 1})
        .bindTooltip(`${current.name.replace(/[^a-zA-Z0-9 .#()-]/g, '')} · estimate`, {permanent: true, direction: 'top'}).addTo(layer);
      slider.value = '45';
      slider.disabled = false;
      draw();
    } catch {
      if (request !== revision) return;
      clear();
      status.textContent = 'Could not calculate a track. Check the orbital elements.';
    }
  }

  function choose(key) {
    selected = key;
    renderOptions();
    solve();
  }

  pick.addEventListener('change', () => choose(pick.value));
  slider.addEventListener('input', draw);
  ui.search.addEventListener('input', renderOptions);
  ui.search.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const first = pick.querySelector('optgroup option');
    if (first) choose(first.value);
  });
  ui.epoch.addEventListener('click', () => { centerMs = null; solve(); });
  ui.now.addEventListener('click', () => { centerMs = Math.floor(Date.now() / 60000) * 60000; solve(); });
  ui.time.addEventListener('change', () => {
    const value = Date.parse(ui.time.value + ':00Z');
    if (!Number.isFinite(value)) return;
    centerMs = value;
    solve();
  });
  file.addEventListener('change', async () => {
    const chosen = file.files[0];
    if (!chosen) return;
    file.value = '';
    const request = ++revision;
    clear();
    try {
      if (chosen.size > MAX_IMPORT_BYTES) throw new Error('Too large');
      orbit ??= await import('./orbit.js');
      const data = orbit.importElements(await chosen.text());
      if (request !== revision || !enabled) return;
      imported = data;
      ui.search.value = '';
      choose('file:0');
    } catch {
      if (request === revision) status.textContent = `Choose a valid OMM JSON or CSV file with up to ${MAX_IMPORT_OBJECTS} objects and 500 KB.`;
    }
  });

  return (active) => {
    if (enabled !== active) {
      enabled = active;
      panel.hidden = !active;
      if (active) {
        layer.addTo(map);
        solve();
        loadCatalog();
      } else { revision++; layer.remove(); clear(); }
    }
    if (active && track) getGlobe()?.setOrbit?.(track, Number(slider.value));
  };
}
