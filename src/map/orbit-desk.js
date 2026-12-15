import {segments} from '../moving-objects/contact-history.js';
import {
  MAX_CATALOG_BYTES, MAX_IMPORT_BYTES, MAX_IMPORT_OBJECTS, SOURCE, CELESTRAK, coverageSummary, elementAge, epochMs, isoMinute,
  searchCatalog, validateCatalog,
} from './orbit-catalog.js';
import {
  DEFAULT_PLAYBACK_SPEED, ORBIT_FOLLOW_EVENT, PLAYBACK_SPEEDS, advanceCursor, clampCursor, interpolateFix, orbitFacts, trackBounds,
} from './celestial-orbit.js';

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

function button(text, key, label) {
  const node = el('button', {type: 'button', textContent: text});
  node.dataset[key] = '';
  if (label) node.setAttribute('aria-label', label);
  return node;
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
  // Playback runs only through the computed ±45 minute window; it never extrapolates.
  const back = button('−1 min', 'orbitStepBack', 'Back one minute');
  const play = button('Play', 'orbitPlay');
  play.setAttribute('aria-pressed', 'false');
  const forward = button('+1 min', 'orbitStepForward', 'Forward one minute');
  const speed = el('select');
  speed.dataset.orbitSpeed = '';
  speed.setAttribute('aria-label', 'Playback speed');
  for (const value of PLAYBACK_SPEEDS) speed.append(new Option(`${value}×`, String(value)));
  speed.value = String(DEFAULT_PLAYBACK_SPEED);
  const transport = el('div', {role: 'group', className: 'orbit-transport'}, [back, play, forward, speed]);
  transport.setAttribute('aria-label', 'Orbit playback');
  const follow = button('Follow orbit', 'orbitFollow');
  follow.setAttribute('aria-pressed', 'false');
  const frame = button('Frame orbit', 'orbitFrame');
  const labels = button('Place labels', 'orbitLabels');
  labels.setAttribute('aria-pressed', 'true');
  const camera = el('div', {role: 'group', className: 'orbit-camera'}, [follow, frame, labels]);
  camera.setAttribute('aria-label', 'Globe camera');
  const facts = el('dl', {className: 'orbit-facts'});
  facts.dataset.orbitFacts = '';
  pick.before(search);
  slider.before(timeRow);
  slider.after(transport, camera);
  status.after(facts, elements, coverage);
  return {search, epoch, now, time, elements, coverage, back, play, forward, speed, follow, frame, labels, facts};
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
  ui.facts.setAttribute('aria-label', 'Estimated position facts');
  const layer = L.layerGroup();
  const showCatalog = button('Show civil catalog at epoch', 'orbitPeers');
  const summary = el('small');
  showCatalog.hidden = true;
  showCatalog.setAttribute('aria-pressed','false');
  const comparison = el('div',{className:'orbit-camera'},[showCatalog,summary]);
  pick.before(comparison);
  let companions = null;
  let showPeers = false;
  let catalog = null, catalogState = 'idle';
  let imported = [];
  let selected = DEMO;
  let centerMs = null; // null: centred on the element epoch
  let track, enabled, point, orbit;
  let revision = 0;
  let cursor = 45;
  let trackMeta = {};
  let playing = false, speed = DEFAULT_PLAYBACK_SPEED, timer = null, lastTick = 0;
  let follow = false, labels = true;
  let lastStatusIndex = null;
  const frameLater = globalThis.requestAnimationFrame
    ? (fn) => globalThis.requestAnimationFrame(fn)
    : (fn) => setTimeout(() => fn(Date.now()), 50);
  const cancelFrame = (id) => (globalThis.cancelAnimationFrame ? globalThis.cancelAnimationFrame(id) : clearTimeout(id));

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

  function renderFacts(facts) {
    if (!facts) { ui.facts.replaceChildren(); return; }
    const rows = [
      ['Altitude', `${facts.altitudeKm.toLocaleString('en-US')} km`],
      ['Speed', facts.speedKmS == null ? 'Unknown' : `${facts.speedKmS.toFixed(2)} km/s inertial`],
      ['Sub-point', `${facts.latitude.toFixed(2)}°, ${facts.longitude.toFixed(2)}°`],
      ['NORAD', facts.norad == null ? 'Not catalogued' : String(facts.norad)],
    ];
    ui.facts.replaceChildren(...rows.flatMap(([term, value]) => [el('dt', {textContent: term}), el('dd', {textContent: value})]));
  }

  function selectPeer(id) {
    if (!showPeers || !catalog?.objects.some(row=>String(row.NORAD_CAT_ID)===id)) return;
    centerMs = trackMeta.peerTime;
    ui.search.value = '';
    choose('cat:'+id);
  }

  function drawPeers(instant) {
    if (!showPeers || !catalog || !track || trackMeta.peerTime === instant) return;
    const fixes = orbit.catalogPositions(catalog.objects,instant,trackMeta.norad);
    trackMeta.peerTime = instant;
    trackMeta.peers = fixes;
    trackMeta.selectPeer = selectPeer;
    companions ??= L.layerGroup().addTo(layer);
    companions.clearLayers();
    for (const fix of fixes) {
      const label = el('span',{textContent:fix.name+' · '+fix.age+' estimate'});
      const marker = L.circleMarker([fix.latitude,fix.longitude],{
        radius:4,weight:1,color:'#052034',fillColor:fix.age==='fresh'?'#8ce4ff':'#ded2aa',fillOpacity:.9,
      });
      marker.bindTooltip(label).on('click',()=>selectPeer(fix.id)).addTo(companions);
    }
    summary.textContent = fixes.length
      ? fixes.length+' other estimates · nearest minute. Blue dots use fresh elements, tan dots use older ones. Select a dot for details.'
      : 'No other civil estimates available at this time.';
  }

  showCatalog.addEventListener('click',()=>{
    showPeers = !showPeers;
    showCatalog.setAttribute('aria-pressed',String(showPeers));
    showCatalog.textContent = showPeers ? 'Hide other satellites' : 'Show civil catalog at epoch';
    if (showPeers && catalog) {
      const first = catalog.objects.find(row=>Number(row.NORAD_CAT_ID)===25544) || catalog.objects[0];
      centerMs = null;
      ui.search.value = '';
      choose(selected.startsWith('cat:') ? selected : 'cat:'+first.NORAD_CAT_ID);
    } else {
      summary.textContent = '';
      companions?.clearLayers();
      delete trackMeta.peers;
      delete trackMeta.peerTime;
      draw();
    }
  });

  function draw(fromSlider = false) {
    if (!track || !enabled) return;
    if (fromSlider) cursor = Number(slider.value);
    cursor = clampCursor(track, cursor);
    const fix = interpolateFix(track, cursor);
    if (!fix) return;
    point.setLatLng([fix.latitude, fix.longitude]);
    const index = Math.round(cursor);
    if (!fromSlider) slider.value = String(index);
    // Text changes once per sample, not every animation frame.
    if (index !== lastStatusIndex || !playing) {
      lastStatusIndex = index;
      const sample = track[index];
      drawPeers(sample.observedAt);
      slider.setAttribute('aria-valuetext', isoMinute(sample.observedAt));
      status.textContent = new Date(sample.observedAt).toISOString().slice(0, 19).replace('T', ' ') +
        ' UTC · estimate · ' + Math.round(sample.altitude / 1000) + ' km · ' + sample.latitude.toFixed(2) + '°, ' + sample.longitude.toFixed(2) + '°';
      renderFacts(orbitFacts(track, index, trackMeta));
    }
    getGlobe()?.setOrbit?.(track, cursor, trackMeta);
    // 2D fallback for Follow: keep the estimate centred on the flat map.
    if (follow) map.panTo?.([fix.latitude, fix.longitude], {animate: false});
  }

  function syncButtons() {
    ui.play.textContent = playing ? 'Pause' : 'Play';
    ui.play.setAttribute('aria-pressed', String(playing));
    ui.follow.setAttribute('aria-pressed', String(follow));
    ui.labels.setAttribute('aria-pressed', String(labels));
    for (const control of [ui.play, ui.back, ui.forward, ui.follow, ui.frame]) control.disabled = !track;
  }

  function tick(now) {
    timer = null;
    if (!playing || !track) return;
    const t = Number.isFinite(now) ? now : Date.now();
    const step = advanceCursor(cursor, lastTick ? t - lastTick : 0, speed, track.length);
    lastTick = t;
    cursor = step.cursor;
    draw();
    if (step.ended) { setPlaying(false); return; }
    timer = frameLater(tick);
  }

  function setPlaying(on) {
    const next = Boolean(on) && Boolean(track) && enabled;
    if (next && cursor >= track.length - 1) cursor = 0;
    playing = next;
    if (timer != null) { cancelFrame(timer); timer = null; }
    // The status line would otherwise announce every sample to screen readers.
    status.setAttribute('aria-live', playing ? 'off' : 'polite');
    if (playing) { lastTick = 0; timer = frameLater(tick); }
    if (track) draw();
    syncButtons();
  }

  function setFollow(on) {
    follow = Boolean(on) && Boolean(track);
    getGlobe()?.setOrbitFollow?.(follow);
    syncButtons();
    if (follow) draw();
  }

  function clear() {
    if (playing) setPlaying(false);
    track = null;
    lastStatusIndex = null;
    layer.clearLayers();
    companions = null;
    summary.textContent = '';
    getGlobe()?.setOrbit?.(null);
    slider.disabled = true;
    renderFacts(null);
    syncButtons();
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
      showCatalog.hidden = false;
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
      trackMeta = {key: `${current.key}|${center}`, name: current.name, norad: current.row?.NORAD_CAT_ID, ageState: age.state};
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
      cursor = 45;
      slider.disabled = false;
      syncButtons();
      draw();
      if (follow) getGlobe()?.setOrbitFollow?.(true);
    } catch {
      if (request !== revision) return;
      clear();
      status.textContent = 'Could not calculate a track. Check the orbital elements.';
    }
  }

  function choose(key) {
    if (key === DEMO && showPeers) centerMs = null;
    selected = key;
    renderOptions();
    solve();
  }

  pick.addEventListener('change', () => choose(pick.value));
  slider.addEventListener('input', () => draw(true));
  ui.play.addEventListener('click', () => setPlaying(!playing));
  const stepBy = (delta) => { cursor = clampCursor(track, Math.round(cursor) + delta); draw(); };
  ui.back.addEventListener('click', () => stepBy(-1));
  ui.forward.addEventListener('click', () => stepBy(1));
  ui.speed.addEventListener('change', () => {
    const value = Number(ui.speed.value);
    speed = PLAYBACK_SPEEDS.includes(value) ? value : DEFAULT_PLAYBACK_SPEED;
  });
  ui.follow.addEventListener('click', () => setFollow(!follow));
  ui.frame.addEventListener('click', () => {
    if (!track) return;
    if (follow) setFollow(false);
    getGlobe()?.frameOrbit?.();
    const bounds = trackBounds(track);
    if (bounds) map.fitBounds?.(bounds, {padding: [24, 24], animate: false});
  });
  ui.labels.addEventListener('click', () => {
    labels = !labels;
    getGlobe()?.setGeoLabels?.(labels);
    syncButtons();
  });
  // The globe ends Follow when the user takes the camera; keep the button honest.
  document.addEventListener?.(ORBIT_FOLLOW_EVENT, (event) => {
    if (event.detail?.reason === 'cleared') return;
    follow = Boolean(event.detail?.following);
    syncButtons();
  });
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
    if (active && track) {
      const globe = getGlobe();
      globe?.setOrbit?.(track, cursor, trackMeta);
      globe?.setGeoLabels?.(labels);
      if (follow && !globe?.orbitFollowing?.()) globe?.setOrbitFollow?.(true);
    }
  };
}
