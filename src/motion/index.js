// Motion: cockpit camera, director mode, the full satellite catalog and
// durable track history. mountMotion() builds its panel inside `host`; nothing
// loads, polls or touches storage until a feature is opened or switched on
// (track history resumes recording at mount only when the person switched it
// on earlier).

import {h, clear, download, readFileText, prefersReducedMotion, fmtTime, tabs} from './dom.js';
import {createCameraHost} from './camera-host.js';
import {createCockpit} from './cockpit.js';
import {
  createDocument, addKeyframe, moveKeyframe, updateKeyframe, removeKeyframe, sampleDocument, totalDuration,
  exportDocument, importDocument, presetDocument, introDocument, PRESETS, EASINGS, DIRECTOR_LIMITS,
} from './director.js';
import {decodeGroup, filterObjects, ageSummary, fetchGroup, ORBIT_CLASSES} from './catalog.js';
import {createCatalogLayer} from './catalog-layer.js';
import {ORBIT_CATALOG_GROUPS} from '../api/orbit-catalog-response.js';
import {createTrackStore, indexedDbBackend, readSettings, writeSettings, RETENTION_DAYS} from './track-store.js';
import {dwellSegments, graphSeries, headingText} from './track-math.js';
import {renderGraph} from './graph.js';
import {contactDetailRows, DETAIL_SOURCES} from './detail.js';
import {SOURCE as CELESTRAK_SOURCE} from '../map/orbit-catalog.js';

const DIRECTOR_KEY = 'liveMapDirector';
const DIRECTOR_INTRO_KEY = 'liveMapDirectorIntro';
const RECORD_MS = 20000;
const DEFAULT_GROUPS = ['stations', 'visual', 'weather'];

const fmtNum = (v, digits = 0, unit = '') => (v == null || !Number.isFinite(v) ? 'Unknown' : `${v.toFixed(digits)}${unit}`);

export function mountMotion({map, getGlobe, host, getState = () => ({}), commands, announce = () => {}, fetchJson, storage}) {
  if (!host) throw new Error('mountMotion needs a host element');
  const camera = createCameraHost({getGlobe, map});
  const disposers = [];
  let destroyed = false;

  host.classList.add('lm-motion');
  host.id ||= 'lmMotion';
  const sections = {
    cockpit: h('section', {class: 'lm-motion-section', 'aria-label': 'Cockpit'}),
    director: h('section', {class: 'lm-motion-section', 'aria-label': 'Director', hidden: true}),
    satellites: h('section', {class: 'lm-motion-section', 'aria-label': 'Satellite catalog', hidden: true}),
    history: h('section', {class: 'lm-motion-section', 'aria-label': 'Track history', hidden: true}),
  };
  host.append(...Object.values(sections));
  const tabStrip = tabs(host, [
    {id: 'cockpit', label: 'Cockpit'}, {id: 'director', label: 'Director'},
    {id: 'satellites', label: 'Satellites'}, {id: 'history', label: 'History'},
  ], (id) => {
    for (const [key, node] of Object.entries(sections)) node.hidden = key !== id;
    if (id === 'cockpit') refreshContacts();
    if (id === 'history') renderHistory();
    if (id === 'director') maybeIntro();
  });

  // ---------- Cockpit ----------
  const contactSelect = h('select', {'aria-label': 'Contact to ride with'});
  const readoutList = h('dl', {class: 'lm-motion-readout'});
  const readoutNote = h('p', {class: 'lm-motion-note'});
  const exitButton = h('button', {type: 'button', disabled: true, onclick: () => commands.run('camera.cockpit', {exit: true})}, 'Exit cockpit');
  const cockpit = createCockpit({
    camera, getState,
    onReadout: (r) => renderReadout(r),
    onExit: () => {
      exitButton.disabled = true;
      host.classList.remove('lm-motion-riding');
      clear(readoutList);
      readoutNote.textContent = 'Cockpit closed. The previous view is back.';
    },
  });
  sections.cockpit.append(
    h('p', {class: 'lm-motion-note'}, 'Rides with a contact using its reported positions. Between two reports the camera is interpolated along the great circle; after the last report it holds. Nothing is predicted.'),
    h('div', {class: 'lm-row'}, contactSelect,
      h('button', {type: 'button', onclick: () => refreshContacts()}, 'Refresh'),
      h('button', {type: 'button', class: 'lm-primary', onclick: () => commands.run('camera.cockpit', contactSelect.value ? {id: contactSelect.value} : {})}, 'Ride'),
      exitButton),
    readoutNote, readoutList,
  );

  function refreshContacts() {
    const state = getState() || {};
    const objects = (state.movingObjects || []).slice(0, 300);
    clear(contactSelect);
    if (!objects.length) contactSelect.append(h('option', {value: ''}, 'No aircraft or vessels in view'));
    for (const o of objects) {
      contactSelect.append(h('option', {value: o.id, selected: o.id === state.selectedMovingObjectId}, `${o.objectType === 'vessel' ? 'Vessel' : 'Aircraft'} · ${o.displayName || o.id}`));
    }
  }

  function renderReadout(r) {
    host.classList.add('lm-motion-riding');
    const rows = [
      ['Riding', `${r.name || r.id}${r.kind === 'satellite' ? ' (estimate)' : ''}`],
      ['Position', r.latitude == null ? 'Unknown' : `${r.latitude.toFixed(4)}, ${r.longitude.toFixed(4)}`],
      ['Altitude', r.altitudeM == null ? 'Unknown' : `${Math.round(r.altitudeM).toLocaleString('en')} m · ${Math.round(r.altitudeM / 0.3048).toLocaleString('en')} ft`],
      ['Ground speed', r.kind === 'satellite' ? 'Not shown for estimates' : fmtNum(r.speedKnots, 0, ' kn')],
      ['Heading', `${headingText(r.heading)}${r.heading == null ? '' : ` (${r.headingBasis})`}`],
      ['Latest report', r.latestReportAgeS == null ? (r.kind === 'satellite' ? 'None: computed' : 'Unknown') : `${r.latestReportAgeS} s ago`],
    ];
    if (r.behindLatestS) rows.push(['Replay lag', `${r.behindLatestS} s behind the latest report`]);
    clear(readoutList);
    for (const [k, v] of rows) readoutList.append(h('dt', {}, k), h('dd', {}, v));
    readoutNote.textContent = [r.label, ...r.notes].join('. ');
    readoutNote.dataset.state = r.state;
  }

  // ---------- Director ----------
  let doc = loadDirector();
  let playback = null;
  const nameInput = h('input', {type: 'text', maxlength: 80, 'aria-label': 'Sequence name', value: doc.name, onchange: () => { doc = {...doc, name: nameInput.value.slice(0, 80)}; saveDirector(); }});
  const frameList = h('ol', {class: 'lm-motion-frames'});
  const presetSelect = h('select', {'aria-label': 'Preset'}, PRESETS.map((p) => h('option', {value: p.id}, p.name)));
  const importInput = h('input', {type: 'file', accept: 'application/json,.json', hidden: true, onchange: async () => {
    try {
      doc = importDocument(await readFileText(importInput.files[0], DIRECTOR_LIMITS.bytes));
      saveDirector(); renderFrames(); announce(`Imported ${doc.keyframes.length} keyframes`);
    } catch (error) { directorStatus.textContent = error.message; }
    importInput.value = '';
  }});
  const directorStatus = h('p', {class: 'lm-motion-note', role: 'status'});
  const introToggle = h('input', {type: 'checkbox', checked: storage?.getItem(DIRECTOR_INTRO_KEY) === 'on', onchange: () => storage?.setItem(DIRECTOR_INTRO_KEY, introToggle.checked ? 'on' : 'off')});
  const playButton = h('button', {type: 'button', class: 'lm-primary', onclick: () => commands.run('camera.director.play', {})}, 'Play');
  sections.director.append(
    h('div', {class: 'lm-row'}, nameInput),
    h('div', {class: 'lm-row'},
      h('button', {type: 'button', onclick: () => recordKeyframe()}, 'Record view'),
      playButton,
      h('button', {type: 'button', onclick: () => commands.run('camera.director.play', {stop: true})}, 'Stop'),
    ),
    frameList,
    h('div', {class: 'lm-row'}, presetSelect, h('button', {type: 'button', onclick: () => { doc = presetDocument(presetSelect.value); saveDirector(); renderFrames(); }}, 'Load preset')),
    h('div', {class: 'lm-row'},
      h('button', {type: 'button', onclick: () => download(`${doc.name.replace(/[^\w-]+/g, '-').slice(0, 40) || 'sequence'}.json`, exportDocument(doc), 'application/json')}, 'Export JSON'),
      h('button', {type: 'button', onclick: () => importInput.click()}, 'Import JSON'), importInput,
      h('button', {type: 'button', onclick: () => { doc = createDocument(); saveDirector(); renderFrames(); }}, 'Clear')),
    h('label', {class: 'lm-check'}, introToggle, ' Play a short intro when Director opens (skipped when reduced motion is on; Escape skips)'),
    directorStatus,
  );

  function loadDirector() {
    try { return importDocument(storage?.getItem(DIRECTOR_KEY) || ''); } catch { return createDocument(); }
  }
  function saveDirector() { if (doc.keyframes.length) storage?.setItem(DIRECTOR_KEY, exportDocument(doc)); else storage?.setItem(DIRECTOR_KEY, ''); }

  function recordKeyframe() {
    const pose = camera.readPose();
    if (!pose) { directorStatus.textContent = 'No map or globe to record.'; return; }
    try {
      doc = addKeyframe(doc, {...pose, label: `Shot ${doc.keyframes.length + 1}`});
      saveDirector(); renderFrames();
      announce(`Recorded keyframe ${doc.keyframes.length}`);
    } catch (error) { directorStatus.textContent = error.message; }
  }

  function renderFrames() {
    nameInput.value = doc.name;
    clear(frameList);
    doc.keyframes.forEach((k, i) => {
      const set = (patch) => { try { doc = updateKeyframe(doc, k.id, patch); saveDirector(); } catch (error) { directorStatus.textContent = error.message; renderFrames(); } };
      frameList.append(h('li', {class: playback?.index === i ? 'lm-active' : null},
        h('input', {type: 'text', value: k.label, maxlength: DIRECTOR_LIMITS.label, 'aria-label': `Keyframe ${i + 1} label`, onchange: (e) => set({label: e.target.value})}),
        h('input', {type: 'number', min: DIRECTOR_LIMITS.minDuration, max: DIRECTOR_LIMITS.maxDuration, step: 0.5, value: k.duration, 'aria-label': `Keyframe ${i + 1} duration in seconds`, onchange: (e) => set({duration: Number(e.target.value)})}),
        h('select', {'aria-label': `Keyframe ${i + 1} easing`, onchange: (e) => set({easing: e.target.value})}, EASINGS.map((name) => h('option', {value: name, selected: name === k.easing}, name))),
        h('button', {type: 'button', 'aria-label': `Go to keyframe ${i + 1}`, onclick: () => camera.applyPose(k)}, 'Go'),
        h('button', {type: 'button', 'aria-label': `Move keyframe ${i + 1} up`, disabled: i === 0, onclick: () => { doc = moveKeyframe(doc, k.id, -1); saveDirector(); renderFrames(); }}, '↑'),
        h('button', {type: 'button', 'aria-label': `Move keyframe ${i + 1} down`, disabled: i === doc.keyframes.length - 1, onclick: () => { doc = moveKeyframe(doc, k.id, 1); saveDirector(); renderFrames(); }}, '↓'),
        h('button', {type: 'button', 'aria-label': `Delete keyframe ${i + 1}`, onclick: () => { doc = removeKeyframe(doc, k.id); saveDirector(); renderFrames(); }}, '✕'),
      ));
    });
    directorStatus.textContent = doc.keyframes.length ? `${doc.keyframes.length} keyframes · ${totalDuration(doc).toFixed(1)} s` : 'Record views or load a preset.';
  }

  function stopPlayback({restore = false} = {}) {
    if (!playback) return false;
    cancelAnimationFrame(playback.raf);
    globalThis.removeEventListener('keydown', playback.onKey);
    const saved = playback.saved;
    playback = null;
    host.classList.remove('lm-motion-playing');
    if (restore) camera.restoreView(saved);
    renderFrames();
    return true;
  }

  function play(sequence, {label = 'Sequence'} = {}) {
    if (!sequence.keyframes.length) throw new Error('Nothing to play: record a view or load a preset');
    cockpit.exit({restore: false});
    stopPlayback();
    const reduced = prefersReducedMotion();
    const total = totalDuration(sequence);
    const onKey = (event) => { if (event.key === 'Escape') { stopPlayback(); announce(`${label} skipped`); } };
    globalThis.addEventListener('keydown', onKey);
    playback = {raf: 0, start: performance.now(), index: -1, onKey, saved: camera.saveView()};
    host.classList.add('lm-motion-playing');
    camera.release();
    const step = (time) => {
      if (!playback) return;
      const elapsed = (time - playback.start) / 1000;
      const sample = sampleDocument(sequence, elapsed);
      // Reduced motion: cut to each keyframe instead of flying between them.
      const pose = reduced ? sequence.keyframes[sample.index] : sample.pose;
      camera.applyPose(pose);
      if (sample.index !== playback.index) {
        playback.index = sample.index;
        directorStatus.textContent = `Playing ${label}: ${sequence.keyframes[sample.index].label}`;
      }
      if (elapsed >= total) { stopPlayback(); directorStatus.textContent = `${label} finished`; return; }
      playback.raf = requestAnimationFrame(step);
    };
    playback.raf = requestAnimationFrame(step);
    return {keyframes: sequence.keyframes.length, seconds: total, reducedMotion: reduced};
  }

  let introShown = false;
  function maybeIntro() {
    if (introShown || !introToggle.checked || prefersReducedMotion()) return;
    introShown = true;
    const target = camera.readPose();
    if (target) play(introDocument(target), {label: 'Intro'});
  }

  // ---------- Satellites ----------
  const groupBoxes = Object.entries(ORBIT_CATALOG_GROUPS).map(([id, label]) => h('label', {class: 'lm-check'}, h('input', {type: 'checkbox', value: id, checked: DEFAULT_GROUPS.includes(id)}), ` ${label}`));
  const classBoxes = Object.entries(ORBIT_CLASSES).map(([id, label]) => h('label', {class: 'lm-check'}, h('input', {type: 'checkbox', value: id, checked: true, onchange: () => applyCatalogFilter()}), ` ${label}`));
  const satSearch = h('input', {type: 'search', placeholder: 'Name or NORAD number', 'aria-label': 'Filter satellites', oninput: () => applyCatalogFilter()});
  const satStatus = h('p', {class: 'lm-motion-note', role: 'status'});
  const satPicked = h('div', {class: 'lm-motion-picked'});
  const satAttribution = h('p', {class: 'lm-motion-source'});
  let catalogLayer = null;
  let catalogGroups = [];
  let catalogAbort = null;
  sections.satellites.append(
    h('p', {class: 'lm-motion-note'}, 'Positions are SGP4 estimates from published mean elements, recomputed every 2 s. They are not observations. Elements older than 30 days are refused. Needs the 3D globe.'),
    h('fieldset', {class: 'lm-motion-groups'}, h('legend', {}, 'Groups'), groupBoxes),
    h('fieldset', {}, h('legend', {}, 'Orbit class'), classBoxes),
    h('div', {class: 'lm-row'}, satSearch),
    h('div', {class: 'lm-row'},
      h('button', {type: 'button', class: 'lm-primary', onclick: () => commands.run('space.catalog.show', {groups: checkedValues(groupBoxes)})}, 'Show satellites'),
      h('button', {type: 'button', onclick: () => commands.run('space.catalog.hide', {})}, 'Hide')),
    satStatus, satPicked, satAttribution,
  );

  function checkedValues(labels) {
    return labels.map((l) => l.querySelector('input')).filter((i) => i.checked).map((i) => i.value);
  }

  function applyCatalogFilter() {
    if (!catalogLayer || !catalogGroups.length) return 0;
    const objects = filterObjects(catalogGroups, {classes: checkedValues(classBoxes), query: satSearch.value});
    catalogLayer.setObjects(objects);
    satStatus.textContent = `${objects.length.toLocaleString('en')} satellites shown · ${ageSummary(objects)}`;
    return objects.length;
  }

  async function showCatalog(groups) {
    if (!camera.hasGlobe()) throw new Error('The satellite catalog needs the 3D globe. Switch to the globe and try again.');
    catalogAbort?.abort();
    catalogAbort = new AbortController();
    const signal = catalogAbort.signal;
    satStatus.textContent = 'Loading orbital elements…';
    const loaded = [];
    const failures = [];
    for (const group of groups) {
      try {
        loaded.push(decodeGroup(await fetchGroup(fetchJson, group, {signal}), Date.now()));
      } catch (error) {
        if (signal.aborted) return null;
        failures.push(`${ORBIT_CATALOG_GROUPS[group]}: ${error.message || 'unavailable'}`);
      }
    }
    if (signal.aborted) return null;
    catalogGroups = loaded;
    catalogLayer ||= createCatalogLayer({getGlobe, onPick: (object) => pickSatellite(object), onStats: (s) => { host.dataset.catalogDrawn = String(s.drawn); host.dataset.catalogPropagateMs = String(s.propagateMs); }});
    const shown = loaded.length ? applyCatalogFilter() : 0;
    if (loaded.length) catalogLayer.start();
    const refused = loaded.reduce((n, g) => n + g.refused, 0);
    const excluded = loaded.reduce((n, g) => n + g.excludedMilitary, 0);
    const lines = loaded.map((g) => `${g.label}: ${g.objects.length} objects, elements retrieved ${fmtTime(Date.parse(g.retrievedAt))}${g.warnings.length ? ` (${g.warnings.join(' ')})` : ''}`);
    if (refused) lines.push(`${refused} objects refused: elements older than 30 days`);
    if (excluded) lines.push(`${excluded} military or armed-service objects left out by name`);
    lines.push(...failures.map((f) => `Not loaded: ${f}`));
    satAttribution.textContent = `${lines.join(' · ')} · ${CELESTRAK_SOURCE.attribution}. Not a complete catalog.`;
    if (!loaded.length) satStatus.textContent = 'No satellite data could be loaded. Nothing is shown.';
    announce(loaded.length ? `${shown} satellites shown` : 'Satellite catalog unavailable');
    return {shown, groups: loaded.map((g) => g.group), failures};
  }

  function hideCatalog() {
    catalogAbort?.abort();
    catalogLayer?.destroy();
    catalogLayer = null;
    catalogGroups = [];
    clear(satPicked);
    satStatus.textContent = 'Satellites hidden.';
    delete host.dataset.catalogDrawn;
    return true;
  }

  function pickSatellite(object) {
    clear(satPicked);
    if (!object) return;
    satPicked.append(
      h('p', {}, `${object.name} · NORAD ${object.id} · ${ORBIT_CLASSES[object.orbitClass] || 'Unclassified orbit'} · ${object.ageState} elements (${object.ageDays.toFixed(1)} days from now)`),
      h('button', {type: 'button', onclick: () => commands.run('camera.cockpit', {satellite: object.id})}, 'Ride with this satellite'),
    );
    tabStrip.select('satellites');
  }

  // ---------- History ----------
  const settings = readSettings(storage);
  const store = createTrackStore({backend: indexedDbBackend()});
  let recordTimer = null;
  const historyToggle = h('input', {type: 'checkbox', checked: settings.enabled, onchange: () => setHistory(historyToggle.checked)});
  const retentionSelect = h('select', {'aria-label': 'Keep history for', onchange: () => { settings.retentionDays = Number(retentionSelect.value); writeSettings(storage, settings); store.prune(settings).then(renderHistory); }},
    RETENTION_DAYS.map((d) => h('option', {value: d, selected: d === settings.retentionDays}, `${d} day${d === 1 ? '' : 's'}`)));
  const historyStatus = h('p', {class: 'lm-motion-note', role: 'status'});
  const historyList = h('ul', {class: 'lm-motion-history'});
  const historyDetail = h('div', {class: 'lm-motion-history-detail'});
  sections.history.append(
    h('label', {class: 'lm-check'}, historyToggle, ' Save observed tracks in this browser'),
    h('div', {class: 'lm-row'}, h('span', {}, 'Keep for'), retentionSelect),
    h('p', {class: 'lm-motion-note'}, 'Off by default. Only reported positions, times, altitude, speed and heading are saved, in this browser only, for the period you choose. Capped at about 6 MB. Lookups of owners or routes are off: ', DETAIL_SOURCES.map((s) => `${s.name} (${s.reason})`).join('; '), '.'),
    h('div', {class: 'lm-row'},
      h('button', {type: 'button', onclick: async () => download('live-map-track-history.json', await store.exportAll(), 'application/json')}, 'Export all'),
      h('button', {type: 'button', class: 'lm-danger', onclick: async () => { await store.clear(); announce('All saved tracks deleted'); renderHistory(); }}, 'Delete all')),
    historyStatus, historyList, historyDetail,
  );

  function setHistory(on) {
    settings.enabled = on;
    writeSettings(storage, settings);
    clearInterval(recordTimer);
    recordTimer = null;
    if (on) {
      const tick = () => store.record((getState() || {}).movingObjects || [], settings).catch((error) => { historyStatus.textContent = `History not saved: ${error.message}`; });
      recordTimer = setInterval(tick, RECORD_MS);
      tick();
    }
    historyStatus.textContent = on ? 'Saving observed tracks while this page is open.' : 'Not saving. Saved tracks stay until you delete them or they pass the retention limit.';
  }

  async function renderHistory() {
    try {
      const [rows, stats] = await Promise.all([store.list(), store.stats()]);
      clear(historyList);
      historyStatus.textContent = `${stats.contacts} contacts · ${stats.samples.toLocaleString('en')} reports · about ${Math.round(stats.approxBytes / 1024)} KB${settings.enabled ? ' · saving' : ' · not saving'}`;
      for (const r of rows.slice(0, 100)) {
        historyList.append(h('li', {},
          h('button', {type: 'button', onclick: () => commands.run('tracks.history', {id: r.id})}, `${r.displayName || r.id}`),
          ` ${r.samples} reports · ${fmtTime(r.last)} `,
          h('button', {type: 'button', class: 'lm-danger', 'aria-label': `Delete history for ${r.displayName || r.id}`, onclick: async () => { await store.remove(r.id); renderHistory(); }}, 'Delete')));
      }
    } catch (error) {
      historyStatus.textContent = `History unavailable: ${error.message}`;
    }
  }

  async function historyFor(id) {
    const record = await store.get(id);
    if (!record) return null;
    const dwell = dwellSegments(record.samples, {radiusM: record.objectType === 'vessel' ? 150 : 300});
    const speed = graphSeries(record.samples, 'speed');
    const altitude = graphSeries(record.samples, 'altitude');
    clear(historyDetail);
    historyDetail.append(
      h('h3', {}, record.displayName || record.id),
      renderGraph(altitude, {title: 'Altitude', unit: 'm'}),
      renderGraph(speed, {title: 'Speed', unit: 'kn'}),
      h('h4', {}, 'Stops and gaps'),
      h('ul', {}, dwell.length ? dwell.map((s) => h('li', {class: `lm-dwell-${s.kind}`}, s.kind === 'stationary'
        ? `Reported stationary ${fmtTime(s.start)} to ${fmtTime(s.end)} (${s.reports} reports)`
        : `No data ${fmtTime(s.start)} to ${fmtTime(s.end)}. Why reports stopped is not known.`)) : h('li', {}, 'No stops or gaps in the saved reports.')),
      h('dl', {}, contactDetailRows({...record, objectType: record.objectType}).flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
    );
    tabStrip.select('history');
    return {id: record.id, reports: record.samples.length, first: record.samples[0]?.observedAt, last: record.samples.at(-1)?.observedAt, segments: dwell};
  }

  // ---------- Commands ----------
  const reg = (spec) => { if (commands?.register) disposers.push(commands.register(spec)); };
  reg({
    name: 'camera.cockpit', title: 'Cockpit camera', effect: 'view',
    description: 'Ride with an aircraft or vessel in view (id), or a loaded catalog satellite (satellite: NORAD number). exit:true returns to the previous view.',
    input: {type: 'object', properties: {id: {type: 'string', maxLength: 100}, satellite: {type: 'string', maxLength: 12}, exit: {type: 'boolean'}}},
    run: (input) => {
      if (input.exit) return {exited: cockpit.exit()};
      stopPlayback();
      tabStrip.select('cockpit');
      if (input.satellite) {
        const object = catalogLayer?.objectById(input.satellite);
        if (!object) throw new Error('Load the satellite catalog and pick a satellite first');
        const result = cockpit.enter({kind: 'satellite', object});
        exitButton.disabled = false;
        announce(`Riding with ${result.name}, an estimate from orbital elements`);
        return result;
      }
      const id = input.id || getState()?.selectedMovingObjectId;
      if (!id) throw new Error('Select an aircraft or vessel first');
      return store.get(id).catch(() => null).then((saved) => {
        const result = cockpit.enter({kind: 'contact', id, history: saved?.samples || []});
        exitButton.disabled = false;
        announce(`Riding with ${result.name}. Escape or Exit cockpit returns the previous view`);
        return result;
      });
    },
  });
  reg({
    name: 'camera.director.play', title: 'Play director sequence', effect: 'view',
    description: 'Play the saved director sequence or a preset. stop:true stops playback.',
    input: {type: 'object', properties: {preset: {type: 'string', enum: PRESETS.map((p) => p.id)}, stop: {type: 'boolean'}}},
    run: (input) => {
      if (input.stop) return {stopped: stopPlayback()};
      tabStrip.select('director');
      return input.preset ? play(presetDocument(input.preset), {label: PRESETS.find((p) => p.id === input.preset).name}) : play(doc, {label: doc.name});
    },
  });
  reg({
    name: 'space.catalog.show', title: 'Show satellite catalog', effect: 'view',
    description: 'Show SGP4 estimates for CelesTrak groups on the globe. Not observations.',
    input: {type: 'object', properties: {groups: {type: 'array', maxItems: 8, items: {type: 'string', enum: Object.keys(ORBIT_CATALOG_GROUPS)}}}},
    run: (input) => {
      tabStrip.select('satellites');
      const groups = input.groups?.length ? [...new Set(input.groups)] : DEFAULT_GROUPS;
      for (const label of groupBoxes) label.querySelector('input').checked = groups.includes(label.querySelector('input').value);
      return showCatalog(groups);
    },
  });
  reg({name: 'space.catalog.hide', title: 'Hide satellite catalog', effect: 'view', description: 'Remove catalog satellites from the globe.', input: {type: 'object', properties: {}}, run: () => ({hidden: hideCatalog()})});
  reg({
    name: 'tracks.history', title: 'Saved track history', effect: 'read',
    description: 'List contacts with saved history, or show one (id) with stops, gaps and graphs.',
    input: {type: 'object', properties: {id: {type: 'string', maxLength: 100}}},
    run: async (input) => {
      if (input.id) {
        const result = await historyFor(input.id);
        if (!result) throw new Error('No saved history for that contact');
        return result;
      }
      tabStrip.select('history');
      await renderHistory();
      return {enabled: settings.enabled, retentionDays: settings.retentionDays, contacts: await store.list()};
    },
  });

  const onEscape = (event) => {
    if (event.key === 'Escape' && cockpit.active()) { cockpit.exit(); announce('Cockpit closed'); }
  };
  globalThis.addEventListener('keydown', onEscape);
  if (settings.enabled) setHistory(true);
  refreshContacts();
  renderFrames();

  return {
    open() { host.hidden = false; refreshContacts(); },
    close() { cockpit.exit(); stopPlayback(); host.hidden = true; },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      cockpit.exit();
      stopPlayback();
      hideCatalog();
      clearInterval(recordTimer);
      globalThis.removeEventListener('keydown', onEscape);
      for (const dispose of disposers) dispose();
      clear(host);
      host.classList.remove('lm-motion', 'lm-motion-riding', 'lm-motion-playing');
    },
  };
}
