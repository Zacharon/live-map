// Annotate: draw points, lines, polygons, circles, text and entities on the
// Leaflet map; measure; edit, undo/redo and delete; named boards saved in
// this browser; GeoJSON import/export; links between annotations; and
// geofences with enter/exit alerts while the page is open. Shapes are also
// mirrored on the Cesium globe when it is live (drawing happens on the map).

import {h, clear, download, readFileText} from '../motion/dom.js';
import {
  KINDS, LIMITS, newId, cleanFeature, cleanBoard, importGeoJson, exportGeoJson, loadBoards, saveBoards, createHistory,
} from './model.js';
import {lengthM, polygonAreaM2, circleAreaM2, distanceM, formatDistance, formatArea, unwrapRing, circleRing} from './geometry.js';
import {fenceFromFeature, fenceProblem, createFenceMonitor, alertMessage, FENCE_LIMIT} from './geofence.js';
import {linkNeighborhood, renderLinkGraph} from './links.js';

const CHECK_MS = 15000;
const TOOLS = [
  ['select', 'Select'], ['point', 'Point'], ['line', 'Line'], ['polygon', 'Polygon'], ['circle', 'Circle'],
  ['text', 'Text'], ['measure', 'Measure'],
];
const wrapLon = (lon) => ((((lon + 180) % 360) + 360) % 360) - 180;

/** Length and area for a feature or a bare coordinate list. */
export function measureFeature(feature) {
  const g = feature?.geometry;
  const kind = feature?.properties?.kind;
  if (!g) return {text: 'No geometry'};
  if (kind === 'circle') {
    const r = feature.properties.radiusM;
    return {radiusM: r, perimeterM: 2 * Math.PI * r, areaM2: circleAreaM2(r), text: `Radius ${formatDistance(r)} · area ${formatArea(circleAreaM2(r))}`};
  }
  if (g.type === 'LineString') { const l = lengthM(g.coordinates); return {lengthM: l, text: `Length ${formatDistance(l)}`}; }
  if (g.type === 'Polygon') {
    const a = polygonAreaM2(g.coordinates), p = lengthM(g.coordinates[0]);
    return {areaM2: a, perimeterM: p, text: `Area ${formatArea(a)} · perimeter ${formatDistance(p)}`};
  }
  return {text: `Point ${g.coordinates[1].toFixed(5)}, ${g.coordinates[0].toFixed(5)}`};
}

export function mountAnnotate({map, L = globalThis.L, getGlobe, host, getState = () => ({}), commands, announce = () => {}, storage}) {
  if (!host) throw new Error('mountAnnotate needs a host element');
  const disposers = [];
  let store = loadBoards(storage);
  const board = () => store.boards.find((b) => b.id === store.activeId);
  const history = createHistory(board());
  const monitor = createFenceMonitor();
  const alerts = [];
  let tool = 'select';
  let draft = [];
  let selectedId = null;
  let editing = false;
  let opened = false;
  let layer = null;
  let draftLayer = null;
  let handles = null;
  let fenceTimer = null;
  let globeEntities = [];
  let restoreDblClick = false;

  host.classList.add('lm-annotate');
  const status = h('p', {class: 'lm-annotate-status', role: 'status'});
  const toolbar = h('div', {class: 'lm-annotate-toolbar', role: 'toolbar', 'aria-label': 'Drawing tools'});
  const toolButtons = TOOLS.map(([id, label]) => h('button', {type: 'button', 'aria-pressed': id === tool ? 'true' : 'false', 'data-tool': id, onclick: () => setTool(id)}, label));
  const finishButton = h('button', {type: 'button', class: 'lm-primary', hidden: true, onclick: () => finishDraft()}, 'Finish');
  const vertexButton = h('button', {type: 'button', hidden: true, onclick: () => addVertex(map.getCenter())}, 'Add at map centre');
  const undoVertexButton = h('button', {type: 'button', hidden: true, onclick: () => { draft.pop(); renderDraft(); }}, 'Remove last');
  const cancelButton = h('button', {type: 'button', hidden: true, onclick: () => cancelDraft()}, 'Cancel');
  const undoButton = h('button', {type: 'button', onclick: () => undo(), 'aria-label': 'Undo'}, 'Undo');
  const redoButton = h('button', {type: 'button', onclick: () => redo(), 'aria-label': 'Redo'}, 'Redo');
  toolbar.append(...toolButtons, vertexButton, undoVertexButton, finishButton, cancelButton, undoButton, redoButton);
  const nameInput = h('input', {type: 'text', maxlength: LIMITS.name, placeholder: 'Name or text for the next shape', 'aria-label': 'Name or text for the next shape'});

  const boardSelect = h('select', {'aria-label': 'Board', onchange: () => switchBoard(boardSelect.value)});
  const importInput = h('input', {type: 'file', accept: '.geojson,.json,application/geo+json,application/json', hidden: true, onchange: () => importFile()});
  const boardRow = h('div', {class: 'lm-row'}, boardSelect,
    h('button', {type: 'button', onclick: () => newBoard()}, 'New board'),
    h('button', {type: 'button', onclick: () => renameBoard()}, 'Rename'),
    h('button', {type: 'button', class: 'lm-danger', onclick: () => deleteBoard()}, 'Delete board'));
  const ioRow = h('div', {class: 'lm-row'},
    h('button', {type: 'button', onclick: () => download(`${board().name.replace(/[^\w-]+/g, '-').slice(0, 40) || 'board'}.geojson`, exportGeoJson(board()), 'application/geo+json')}, 'Export GeoJSON'),
    h('button', {type: 'button', onclick: () => importInput.click()}, 'Import GeoJSON'), importInput,
    h('button', {type: 'button', onclick: () => addEntity()}, 'Add entity'));
  const listEl = h('ul', {class: 'lm-annotate-list'});
  const detail = h('div', {class: 'lm-annotate-detail'});
  const graphBox = h('div', {class: 'lm-annotate-graphbox'});
  const fenceList = h('ul', {class: 'lm-annotate-fences'});
  const alertList = h('ol', {class: 'lm-annotate-alerts', 'aria-label': 'Geofence alerts'});
  host.append(
    toolbar, nameInput, status, boardRow, ioRow,
    h('h3', {}, 'Annotations'), listEl, detail,
    h('h3', {}, 'Links'), h('p', {class: 'lm-motion-note'}, 'Links are your own notes on how things relate. They are not evidence.'), graphBox,
    h('h3', {}, 'Geofences'), h('p', {class: 'lm-motion-note'}, 'Alerts come from reported positions and mapped reports while this page is open. A contact that stops reporting is shown as no longer reported; no reason is inferred.'), fenceList, alertList,
  );

  // ---------- persistence and history ----------
  function commit(nextBoard, message) {
    let clean;
    try { clean = cleanBoard({...nextBoard, updatedAt: Date.now()}); } catch (error) { status.textContent = error.message; return false; }
    const candidate = {...store, boards: store.boards.map((b) => (b.id === clean.id ? clean : b))};
    const problem = saveBoards(storage, candidate);
    if (problem) { status.textContent = problem; return false; }
    store = candidate;
    history.push(clean);
    if (message) { status.textContent = message; announce(message); }
    render();
    return true;
  }

  function applySnapshot(snapshot) {
    store = {...store, boards: store.boards.map((b) => (b.id === snapshot.id ? snapshot : b))};
    saveBoards(storage, store);
    render();
  }
  function undo() { const s = history.undo(); if (s) { applySnapshot(s); status.textContent = 'Undone'; } }
  function redo() { const s = history.redo(); if (s) { applySnapshot(s); status.textContent = 'Redone'; } }

  function addFeature(raw, message) {
    const b = board();
    if (b.features.length >= LIMITS.featuresPerBoard) throw new Error(`A board holds at most ${LIMITS.featuresPerBoard} annotations`);
    const feature = cleanFeature({type: 'Feature', id: newId(), ...raw});
    if (!commit({...b, features: [...b.features, feature]}, message || `Added ${feature.properties.kind}${feature.properties.name ? ` "${feature.properties.name}"` : ''}`)) throw new Error(status.textContent);
    selectedId = feature.id;
    render();
    return feature;
  }

  function updateFeature(id, patch) {
    const b = board();
    commit({...b, features: b.features.map((f) => (f.id === id ? {...f, ...patch, properties: {...f.properties, ...patch.properties}} : f))});
  }

  function deleteFeature(id) {
    const b = board();
    if (selectedId === id) selectedId = null;
    monitor.forget(id);
    commit({...b, features: b.features.filter((f) => f.id !== id), links: b.links.filter((l) => l.fromId !== id && l.toId !== id)}, 'Annotation deleted');
  }

  // ---------- boards ----------
  function switchBoard(id) {
    if (!store.boards.some((b) => b.id === id)) return;
    store = {...store, activeId: id};
    saveBoards(storage, store);
    history.reset(board());
    selectedId = null;
    monitor.reset();
    render();
  }
  function newBoard(name) {
    if (store.boards.length >= LIMITS.boards) { status.textContent = `At most ${LIMITS.boards} boards`; return null; }
    const b = {id: newId('b'), name: (name || `Board ${store.boards.length + 1}`).slice(0, 60), features: [], links: [], updatedAt: Date.now()};
    store = {...store, boards: [...store.boards, b], activeId: b.id};
    saveBoards(storage, store);
    history.reset(b);
    selectedId = null;
    render();
    return b;
  }
  function renameBoard() {
    const name = nameInput.value.trim();
    if (!name) { status.textContent = 'Type the new board name in the name box first.'; return; }
    commit({...board(), name}, `Board renamed to ${name.slice(0, 60)}`);
  }
  function deleteBoard() {
    const gone = board();
    const rest = store.boards.filter((b) => b.id !== gone.id);
    store = rest.length ? {...store, boards: rest, activeId: rest[0].id} : loadBoards(null);
    saveBoards(storage, store);
    history.reset(board());
    selectedId = null;
    monitor.reset();
    status.textContent = `Deleted board ${gone.name}`;
    render();
  }
  async function importFile() {
    try {
      const {features, links} = importGeoJson(await readFileText(importInput.files[0], LIMITS.importBytes));
      const b = board();
      if (b.features.length + features.length > LIMITS.featuresPerBoard) throw new Error(`The board would exceed ${LIMITS.featuresPerBoard} annotations`);
      const ids = new Set(b.features.map((f) => f.id));
      const renamed = new Map();
      for (const f of features) if (ids.has(f.id)) { const id = newId(); renamed.set(f.id, id); f.id = id; }
      const all = new Set([...ids, ...features.map((f) => f.id)]);
      const keptLinks = links.map((l) => ({...l, fromId: renamed.get(l.fromId) || l.fromId, toId: renamed.get(l.toId) || l.toId}))
        .filter((l) => all.has(l.fromId) && all.has(l.toId) && l.fromId !== l.toId);
      commit({...b, features: [...b.features, ...features], links: [...b.links, ...keptLinks]}, `Imported ${features.length} features`);
    } catch (error) {
      status.textContent = `Import refused: ${error.message}`;
    }
    importInput.value = '';
  }

  // ---------- drawing ----------
  function setTool(id) {
    cancelDraft();
    tool = id;
    for (const b of toolButtons) b.setAttribute('aria-pressed', b.dataset.tool === id ? 'true' : 'false');
    const drawing = id !== 'select';
    vertexButton.hidden = !drawing;
    host.classList.toggle('lm-annotate-drawing', drawing);
    if (map) {
      map.getContainer().classList.toggle('lm-annotate-crosshair', drawing);
      if (drawing && map.doubleClickZoom?.enabled()) { map.doubleClickZoom.disable(); restoreDblClick = true; }
      if (!drawing && restoreDblClick) { map.doubleClickZoom.enable(); restoreDblClick = false; }
    }
    status.textContent = {
      select: 'Select an annotation on the map or in the list.',
      point: 'Tap the map to place a point.',
      text: 'Type the text above, then tap the map to place it.',
      line: 'Tap to add vertices, then Finish. Double-tap also finishes.',
      polygon: 'Tap to add corners, then Finish. Double-tap also finishes.',
      circle: 'Tap the centre, then tap a point on the edge.',
      measure: 'Tap points to measure distance; three or more also give the enclosed area.',
    }[id];
  }

  function addVertex(latlng) {
    const point = [wrapLon(latlng.lng), Math.max(-90, Math.min(90, latlng.lat))];
    const name = nameInput.value.trim();
    try {
      if (tool === 'point' || tool === 'text') {
        if (tool === 'text' && !name) { status.textContent = 'Type the text first.'; return; }
        addFeature({geometry: {type: 'Point', coordinates: point}, properties: {kind: tool, name}});
        nameInput.value = '';
        return;
      }
      if (tool === 'circle') {
        draft.push(point);
        if (draft.length === 2) {
          const radiusM = Math.max(1, Math.min(LIMITS.maxRadiusM, distanceM(draft[0], draft[1])));
          const center = draft[0];
          draft = [];
          addFeature({geometry: {type: 'Point', coordinates: center}, properties: {kind: 'circle', name, radiusM}});
          nameInput.value = '';
        }
        renderDraft();
        return;
      }
      if (['line', 'polygon', 'measure'].includes(tool)) {
        if (draft.length >= LIMITS.positionsPerFeature) { status.textContent = 'Too many vertices'; return; }
        // The two clicks of a double-tap finish the shape; they are not vertices.
        const last = draft.at(-1);
        if (last && Math.abs(last[0] - point[0]) < 1e-7 && Math.abs(last[1] - point[1]) < 1e-7) return;
        draft.push(point);
        renderDraft();
      }
    } catch (error) {
      status.textContent = error.message;
    }
  }

  function draftMeasure() {
    if (draft.length < 2) return `${draft.length} point${draft.length === 1 ? '' : 's'}`;
    const parts = [`Length ${formatDistance(lengthM(draft))}`];
    if (draft.length >= 3 && tool !== 'line') parts.push(`area ${formatArea(polygonAreaM2([[...draft, draft[0]]]))}`);
    return parts.join(' · ');
  }

  function renderDraft() {
    draftLayer?.remove();
    draftLayer = null;
    const active = draft.length > 0;
    finishButton.hidden = !(['line', 'polygon'].includes(tool) && draft.length >= (tool === 'line' ? 2 : 3));
    undoVertexButton.hidden = !active;
    cancelButton.hidden = !active;
    if (!active || !map || !L) return;
    const pts = unwrapRing(draft).map(([lon, lat]) => [lat, lon]);
    draftLayer = L.layerGroup().addTo(map);
    if (pts.length > 1) (tool === 'polygon' ? L.polygon(pts, {color: '#ffb347', dashArray: '4 4', interactive: false}) : L.polyline(pts, {color: '#ffb347', dashArray: '4 4', interactive: false})).addTo(draftLayer);
    for (const p of pts) L.circleMarker(p, {radius: 4, color: '#ffb347', interactive: false}).addTo(draftLayer);
    status.textContent = tool === 'circle' ? 'Now tap a point on the circle edge.' : draftMeasure();
  }

  function finishDraft() {
    const name = nameInput.value.trim();
    try {
      if (tool === 'line' && draft.length >= 2) addFeature({geometry: {type: 'LineString', coordinates: draft}, properties: {kind: 'line', name}});
      else if (tool === 'polygon' && draft.length >= 3) addFeature({geometry: {type: 'Polygon', coordinates: [[...draft, draft[0]]]}, properties: {kind: 'polygon', name}});
      else return;
      nameInput.value = '';
    } catch (error) {
      status.textContent = error.message;
      return;
    }
    draft = [];
    renderDraft();
  }

  function cancelDraft() {
    draft = [];
    renderDraft();
  }

  function addEntity() {
    const name = nameInput.value.trim();
    if (!name) { status.textContent = 'Type the entity name first (for example a company or port authority).'; return; }
    try { addFeature({geometry: null, properties: {kind: 'entity', name}}); nameInput.value = ''; } catch (error) { status.textContent = error.message; }
  }

  const onMapClick = (event) => { if (tool !== 'select') addVertex(event.latlng); };
  const onMapDblClick = () => { if (tool === 'line' || tool === 'polygon') finishDraft(); };
  const onKey = (event) => {
    if (!opened) return;
    if (event.key === 'Escape' && draft.length) { cancelDraft(); return; }
    if (event.key === 'Enter' && draft.length && event.target === map?.getContainer()) { finishDraft(); return; }
    const mod = event.ctrlKey || event.metaKey;
    if (mod && !event.target.closest?.('input, textarea, select') && host.contains(event.target)) {
      if (event.key.toLowerCase() === 'z' && !event.shiftKey) { event.preventDefault(); undo(); }
      if (event.key.toLowerCase() === 'y' || (event.key.toLowerCase() === 'z' && event.shiftKey)) { event.preventDefault(); redo(); }
    }
  };

  // ---------- rendering ----------
  function labelEl(text) { return h('span', {class: 'lm-annotate-tip'}, text); }

  function layerFor(f) {
    const p = f.properties;
    const g = f.geometry;
    if (!g) return null;
    const style = {color: p.color, weight: f.id === selectedId ? 4 : 2, fillOpacity: p.geofence ? 0.12 : 0.06, dashArray: p.geofence ? '6 4' : null};
    let lyr;
    if (p.kind === 'point') lyr = L.circleMarker([g.coordinates[1], g.coordinates[0]], {...style, radius: 7, fillOpacity: 0.8});
    else if (p.kind === 'text') lyr = L.marker([g.coordinates[1], g.coordinates[0]], {icon: L.divIcon({className: 'lm-annotate-text', html: h('span', {}, p.name)}), keyboard: true, title: p.name});
    else if (p.kind === 'circle') lyr = L.circle([g.coordinates[1], g.coordinates[0]], {...style, radius: p.radiusM});
    else if (p.kind === 'line') lyr = L.polyline(unwrapRing(g.coordinates).map(([lon, lat]) => [lat, lon]), style);
    else lyr = L.polygon(g.coordinates.map((ring) => unwrapRing(ring).map(([lon, lat]) => [lat, lon])), style);
    if (p.name && p.kind !== 'text') lyr.bindTooltip(labelEl(p.name));
    lyr.on('click', (event) => { if (tool === 'select') { L.DomEvent.stop(event); select(f.id); } });
    return lyr;
  }

  function renderMap() {
    if (!map || !L || !opened) return;
    layer ||= L.layerGroup().addTo(map);
    layer.clearLayers();
    for (const f of board().features) { const l = layerFor(f); if (l) l.addTo(layer); }
    renderHandles();
  }

  function renderGlobe() {
    const globe = getGlobe?.();
    const viewer = globe?.ok ? globe.viewer : null;
    if (viewer && globeEntities.length) for (const e of globeEntities) viewer.entities.remove(e);
    globeEntities = [];
    if (!viewer || !opened) return;
    const {Cesium} = globe;
    for (const f of board().features) {
      const g = f.geometry; const p = f.properties;
      if (!g) continue;
      const color = Cesium.Color.fromCssColorString(p.color);
      let entity = null;
      if (g.type === 'Point' && p.kind !== 'circle') {
        entity = {position: Cesium.Cartesian3.fromDegrees(g.coordinates[0], g.coordinates[1]), point: {pixelSize: 8, color}, label: p.name ? {text: p.name, font: '13px sans-serif', pixelOffset: new Cesium.Cartesian2(0, -16), fillColor: color, showBackground: true} : undefined};
      } else {
        const coords = p.kind === 'circle' ? circleRing(g.coordinates, p.radiusM) : g.type === 'LineString' ? g.coordinates : g.coordinates[0];
        entity = {polyline: {positions: Cesium.Cartesian3.fromDegreesArray(coords.flat()), width: 2, material: color, arcType: Cesium.ArcType.GEODESIC, clampToGround: false}};
      }
      globeEntities.push(viewer.entities.add({id: `annot:${f.id}:${Math.random().toString(36).slice(2, 7)}`, name: p.name || p.kind, ...entity}));
    }
    viewer.scene.requestRender();
  }

  function renderHandles() {
    handles?.remove();
    handles = null;
    const f = board().features.find((x) => x.id === selectedId);
    if (!editing || !f?.geometry || !map || !L) return;
    handles = L.layerGroup().addTo(map);
    const g = f.geometry;
    const icon = L.divIcon({className: 'lm-annotate-handle', iconSize: [16, 16]});
    const coordsList = g.type === 'Point' ? [g.coordinates] : g.type === 'LineString' ? g.coordinates : g.coordinates[0].slice(0, -1);
    coordsList.forEach((c, i) => {
      const m = L.marker([c[1], c[0]], {draggable: true, icon, keyboard: true, title: `Vertex ${i + 1}`}).addTo(handles);
      m.on('dragend', () => {
        const ll = m.getLatLng();
        const pt = [wrapLon(ll.lng), Math.max(-90, Math.min(90, ll.lat))];
        let geometry;
        if (g.type === 'Point') geometry = {type: 'Point', coordinates: pt};
        else if (g.type === 'LineString') geometry = {type: 'LineString', coordinates: g.coordinates.map((x, j) => (j === i ? pt : x))};
        else {
          const ring = g.coordinates[0].slice(0, -1).map((x, j) => (j === i ? pt : x));
          geometry = {type: 'Polygon', coordinates: [[...ring, ring[0]], ...g.coordinates.slice(1)]};
        }
        updateFeature(f.id, {geometry});
      });
    });
    if (f.properties.kind === 'circle') {
      const edge = circleRing(g.coordinates, f.properties.radiusM, 4)[1];
      const m = L.marker([edge[1], edge[0]], {draggable: true, icon, title: 'Radius'}).addTo(handles);
      m.on('dragend', () => {
        const ll = m.getLatLng();
        updateFeature(f.id, {properties: {radiusM: Math.max(1, Math.min(LIMITS.maxRadiusM, distanceM(g.coordinates, [wrapLon(ll.lng), ll.lat])))}});
      });
    }
  }

  function select(id) {
    selectedId = id;
    editing = false;
    render();
  }

  function renderDetail() {
    clear(detail);
    const b = board();
    const f = b.features.find((x) => x.id === selectedId);
    if (!f) return;
    const p = f.properties;
    const others = b.features.filter((x) => x.id !== f.id);
    const linkTarget = h('select', {'aria-label': 'Link to'}, others.map((o) => h('option', {value: o.id}, `${o.properties.name || o.properties.kind}`)));
    const linkLabel = h('input', {type: 'text', maxlength: 60, placeholder: 'calls at, owned by…', 'aria-label': 'Link label'});
    const fenceToggle = h('input', {type: 'checkbox', checked: Boolean(p.geofence), disabled: Boolean(fenceProblem(f)), onchange: () => toggleFence(f.id, fenceToggle.checked)});
    detail.append(...[
      h('h4', {}, `${p.kind}: ${p.name || 'unnamed'}`),
      h('p', {}, measureFeature(f).text),
      h('label', {}, 'Name ', h('input', {type: 'text', maxlength: LIMITS.name, value: p.name, onchange: (e) => updateFeature(f.id, {properties: {name: e.target.value}})})),
      h('label', {}, 'Note ', h('textarea', {maxlength: LIMITS.note, rows: 2, onchange: (e) => updateFeature(f.id, {properties: {note: e.target.value}})}, p.note)),
      h('label', {}, 'Colour ', h('input', {type: 'color', value: p.color, onchange: (e) => updateFeature(f.id, {properties: {color: e.target.value}})})),
      fenceProblem(f) ? h('p', {class: 'lm-motion-note'}, fenceProblem(f)) : h('label', {class: 'lm-check'}, fenceToggle, ' Use as geofence'),
      h('div', {class: 'lm-row'},
        f.geometry ? h('button', {type: 'button', 'aria-pressed': editing ? 'true' : 'false', onclick: () => { editing = !editing; render(); }}, editing ? 'Done editing' : 'Edit vertices') : null,
        f.geometry ? h('button', {type: 'button', onclick: () => zoomTo(f)}, 'Zoom to') : null,
        h('button', {type: 'button', class: 'lm-danger', onclick: () => deleteFeature(f.id)}, 'Delete')),
      others.length ? h('div', {class: 'lm-row'}, linkTarget, linkLabel, h('button', {type: 'button', onclick: () => addLink(f.id, linkTarget.value, linkLabel.value)}, 'Link')) : null,
      h('ul', {}, b.links.filter((l) => l.fromId === f.id || l.toId === f.id).map((l) => {
        const other = b.features.find((x) => x.id === (l.fromId === f.id ? l.toId : l.fromId));
        return h('li', {}, `${l.fromId === f.id ? '→' : '←'} ${l.label} ${other?.properties.name || other?.properties.kind || ''} `,
          h('button', {type: 'button', 'aria-label': 'Remove link', onclick: () => commit({...board(), links: board().links.filter((x) => x.id !== l.id)}, 'Link removed')}, '✕'));
      })),
    ].filter(Boolean));
  }

  function zoomTo(f) {
    if (!map || !L || !f.geometry) return;
    const g = f.geometry;
    if (g.type === 'Point') map.setView([g.coordinates[1], g.coordinates[0]], Math.max(map.getZoom(), 8));
    else {
      const coords = g.type === 'LineString' ? g.coordinates : g.coordinates[0];
      map.fitBounds(unwrapRing(coords).map(([lon, lat]) => [lat, lon]), {padding: [24, 24]});
    }
  }

  function addLink(fromId, toId, label) {
    const b = board();
    if (!toId || fromId === toId) return;
    if (b.links.length >= LIMITS.linksPerBoard) { status.textContent = 'Too many links on this board'; return; }
    commit({...b, links: [...b.links, {id: newId('l'), fromId, toId, label: label || 'linked to'}]}, 'Link added');
  }

  function renderList() {
    clear(listEl);
    for (const f of board().features) {
      listEl.append(h('li', {class: f.id === selectedId ? 'lm-active' : null},
        h('button', {type: 'button', onclick: () => select(f.id), 'aria-current': f.id === selectedId ? 'true' : null},
          `${f.properties.kind}${f.properties.geofence ? ' · fence' : ''}: ${f.properties.name || 'unnamed'}`)));
    }
    if (!board().features.length) listEl.append(h('li', {}, 'Nothing drawn on this board yet.'));
  }

  function renderBoards() {
    clear(boardSelect);
    for (const b of store.boards) boardSelect.append(h('option', {value: b.id, selected: b.id === store.activeId}, b.name));
  }

  function renderGraph() {
    clear(graphBox);
    const graph = linkNeighborhood(board(), selectedId);
    if (!graph.edges.length) { graphBox.append(h('p', {}, 'No links yet. Select an annotation and link it to another.')); return; }
    graphBox.append(renderLinkGraph(graph, {onSelect: (id) => select(id)}));
    if (graph.truncated) graphBox.append(h('p', {class: 'lm-motion-note'}, 'Showing a bounded part of the graph.'));
  }

  function fences() {
    return board().features.map(fenceFromFeature).filter(Boolean).slice(0, FENCE_LIMIT);
  }

  function renderFences() {
    clear(fenceList);
    const list = fences();
    if (!list.length) fenceList.append(h('li', {}, 'No geofences. Select a polygon or circle and tick "Use as geofence".'));
    for (const fence of list) fenceList.append(h('li', {}, `${fence.name}: ${monitor.insideCount(fence.id)} reported inside`));
    clear(alertList);
    for (const a of alerts.slice(0, 20)) alertList.append(h('li', {}, `${new Date(a.at).toISOString().slice(11, 19)} UTC · ${alertMessage(a)}`));
  }

  function render() {
    renderBoards();
    renderList();
    renderDetail();
    renderGraph();
    renderFences();
    renderMap();
    renderGlobe();
    undoButton.disabled = !history.canUndo();
    redoButton.disabled = !history.canRedo();
    syncFenceTimer();
  }

  // ---------- geofences ----------
  function toggleFence(id, on) {
    const f = board().features.find((x) => x.id === id);
    const problem = fenceProblem(f);
    if (on && problem) { status.textContent = problem; return; }
    if (on && fences().length >= FENCE_LIMIT) { status.textContent = `At most ${FENCE_LIMIT} geofences`; return; }
    monitor.forget(id);
    updateFeature(id, {properties: {geofence: on}});
  }

  function checkFences() {
    const list = fences();
    if (!list.length) return [];
    const state = getState() || {};
    const found = [...monitor.checkContacts(list, state.movingObjects || []), ...monitor.checkReports(list, state.events || [])];
    for (const a of found) {
      alerts.unshift(a);
      announce(alertMessage(a));
    }
    alerts.length = Math.min(alerts.length, 50);
    renderFences();
    return found;
  }

  function syncFenceTimer() {
    const want = fences().length > 0;
    if (want && !fenceTimer) { fenceTimer = setInterval(checkFences, CHECK_MS); checkFences(); }
    if (!want && fenceTimer) { clearInterval(fenceTimer); fenceTimer = null; }
  }

  // ---------- commands ----------
  const coordList = {type: 'array', maxItems: LIMITS.positionsPerFeature, items: {type: 'array', maxItems: 2, items: {type: 'number'}}};
  const reg = (spec) => { if (commands?.register) disposers.push(commands.register(spec)); };
  // A command must not report a geofence that the monitor would leave out.
  const roomForFence = () => { if (fences().length >= FENCE_LIMIT) throw new Error(`At most ${FENCE_LIMIT} geofences`); };
  reg({
    name: 'annotate.add', title: 'Add annotation', effect: 'write',
    description: 'Add a point, line, polygon, circle, text or entity to the active board. coordinates are [lon, lat]; a circle needs one centre and radiusM.',
    input: {type: 'object', required: ['kind'], properties: {
      kind: {type: 'string', enum: KINDS}, name: {type: 'string', maxLength: LIMITS.name}, note: {type: 'string', maxLength: LIMITS.note},
      coordinates: coordList, radiusM: {type: 'number', minimum: 1, maximum: LIMITS.maxRadiusM}, geofence: {type: 'boolean'},
    }},
    run: (input) => {
      if (input.geofence === true) roomForFence();
      const c = input.coordinates || [];
      let geometry = null;
      if (input.kind === 'point' || input.kind === 'text' || input.kind === 'circle') geometry = {type: 'Point', coordinates: c[0]};
      else if (input.kind === 'line') geometry = {type: 'LineString', coordinates: c};
      else if (input.kind === 'polygon') geometry = {type: 'Polygon', coordinates: [c]};
      const f = addFeature({geometry, properties: {kind: input.kind, name: input.name, note: input.note, radiusM: input.kind === 'circle' ? input.radiusM : undefined, geofence: input.geofence === true}});
      return {id: f.id, kind: f.properties.kind, ...measureFeature(f)};
    },
  });
  reg({
    name: 'annotate.measure', title: 'Measure', effect: 'read',
    description: 'Measure an annotation (id) or a list of [lon, lat] coordinates (closed:true adds the enclosed area).',
    input: {type: 'object', properties: {id: {type: 'string', maxLength: 48}, coordinates: coordList, closed: {type: 'boolean'}}},
    run: (input) => {
      if (input.id) {
        const f = board().features.find((x) => x.id === input.id);
        if (!f) throw new Error('No annotation with that id on the active board');
        return measureFeature(f);
      }
      const c = (input.coordinates || []).map((p) => cleanFeature({type: 'Feature', geometry: {type: 'Point', coordinates: p}}).geometry.coordinates);
      if (c.length < 2) throw new Error('Give at least two coordinates');
      const out = {lengthM: lengthM(c)};
      if (input.closed && c.length >= 3) out.areaM2 = polygonAreaM2([[...c, c[0]]]);
      out.text = `Length ${formatDistance(out.lengthM)}${out.areaM2 != null ? ` · area ${formatArea(out.areaM2)}` : ''}`;
      return out;
    },
  });
  reg({
    name: 'geofence.add', title: 'Add geofence', effect: 'write',
    description: 'Make an existing polygon or circle (id) a geofence, or create one from coordinates (polygon ring, or a centre with radiusM).',
    input: {type: 'object', properties: {id: {type: 'string', maxLength: 48}, name: {type: 'string', maxLength: LIMITS.name}, coordinates: coordList, radiusM: {type: 'number', minimum: 1, maximum: LIMITS.maxRadiusM}}},
    run: (input) => {
      if (input.id) {
        const f = board().features.find((x) => x.id === input.id);
        if (!f) throw new Error('No annotation with that id on the active board');
        const problem = fenceProblem(f);
        if (problem) throw new Error(problem);
        if (!f.properties.geofence) roomForFence();
        toggleFence(f.id, true);
        return {id: f.id, geofence: true};
      }
      const c = input.coordinates || [];
      const raw = input.radiusM ? {geometry: {type: 'Point', coordinates: c[0]}, properties: {kind: 'circle', name: input.name, radiusM: input.radiusM, geofence: true}}
        : {geometry: {type: 'Polygon', coordinates: [c]}, properties: {kind: 'polygon', name: input.name, geofence: true}};
      const probe = cleanFeature({type: 'Feature', ...raw});
      const problem = fenceProblem(probe);
      if (problem) throw new Error(problem);
      roomForFence();
      const f = addFeature(raw, `Geofence ${input.name || ''} added`.trim());
      return {id: f.id, geofence: true};
    },
  });
  reg({
    name: 'geofence.list', title: 'List geofences', effect: 'read', description: 'Geofences on the active board with counts and recent alerts.',
    input: {type: 'object', properties: {}},
    run: () => ({fences: fences().map((f) => ({id: f.id, name: f.name, kind: f.kind, reportedInside: monitor.insideCount(f.id)})), alerts: alerts.slice(0, 20).map((a) => ({type: a.type, fence: a.fence.name, at: a.at, text: alertMessage(a)}))}),
  });

  globalThis.addEventListener('keydown', onKey);
  // Fences on the saved board are watched from mount, so alerts work while the
  // page is open even with the panel closed. No network use.
  syncFenceTimer();

  function close() {
    setTool('select');
    editing = false;
    opened = false;
    map?.off('click', onMapClick);
    map?.off('dblclick', onMapDblClick);
    layer?.remove(); layer = null;
    handles?.remove(); handles = null;
    renderGlobe();
    host.hidden = true;
  }

  return {
    open() {
      if (!opened) {
        opened = true;
        map?.on('click', onMapClick);
        map?.on('dblclick', onMapDblClick);
      }
      host.hidden = false;
      render();
    },
    close,
    check: () => checkFences(),
    destroy() {
      close();
      clearInterval(fenceTimer);
      fenceTimer = null;
      globalThis.removeEventListener('keydown', onKey);
      for (const dispose of disposers) dispose();
      clear(host);
      host.classList.remove('lm-annotate', 'lm-annotate-drawing');
    },
  };
}
