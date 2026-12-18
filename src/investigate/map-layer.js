// The tool's own marks on the 2D map: the selected items, the focused item and the box being drawn.
// Everything lives in one layer group the tool adds and removes; shared map code is not touched.
// Drawing a box: tap or click two opposite corners. Escape cancels. "Use current view" is the
// keyboard way to select.

import { wrapLongitudes } from './items.js';

const MAX_MARKS = 600;

function tooltipContent(text) {
  if (globalThis.document?.createElement) {
    const span = globalThis.document.createElement('span');
    span.textContent = text;
    return span;
  }
  return String(text ?? '').replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
}

export function createMapLayer({ map, L }) {
  if (!map || !L) {
    return { show() {}, focus() {}, startBox() { return false; }, cancelBox() {}, clear() {}, destroy() {}, available: false };
  }
  const group = L.layerGroup();
  let added = false;
  let box = null;
  let draw = null;

  const ensure = () => { if (!added) { group.addTo(map); added = true; } };

  function show(items, { onPick, focusUid } = {}) {
    group.clearLayers();
    if (box) group.addLayer(box);
    ensure();
    for (const item of items.slice(0, MAX_MARKS)) {
      if (item.lat == null) continue;
      const approximate = Boolean(item.precision?.approximate);
      const mark = L.circleMarker([item.lat, item.lon], {
        radius: item.uid === focusUid ? 9 : 6,
        className: `lm-inv-mark lm-inv-kind-${item.kind}${approximate ? ' is-approximate' : ''}${item.uid === focusUid ? ' is-focus' : ''}`,
        weight: approximate ? 1.5 : 2,
        dashArray: approximate ? '3 3' : null,
        fillOpacity: approximate ? 0.08 : 0.35,
        bubblingMouseEvents: false,
        keyboard: false,
      });
      mark.bindTooltip(tooltipContent(`${item.title}${approximate ? ' (approximate place)' : ''}`), { direction: 'top', sticky: false });
      mark.on('click', () => onPick?.(item.uid));
      group.addLayer(mark);
      if (item.uid === focusUid && item.precision?.radiusKm) {
        // UCDP precision 2 means within about 25 km; the circle shows that published radius only.
        group.addLayer(L.circle([item.lat, item.lon], { radius: item.precision.radiusKm * 1000, className: 'lm-inv-radius', weight: 1, dashArray: '4 4', fillOpacity: 0.05, interactive: false }));
      }
    }
  }

  function setBox(bbox) {
    if (box) group.removeLayer(box);
    // A box across the antimeridian is drawn east of 180 so Leaflet draws it the short way round.
    box = bbox ? L.rectangle([[bbox.south, bbox.west], [bbox.north, bbox.east + (bbox.west > bbox.east ? 360 : 0)]], { className: 'lm-inv-box', weight: 1.5, dashArray: '6 4', fill: false, interactive: false }) : null;
    if (box) { ensure(); group.addLayer(box); }
  }

  function cancelBox() {
    if (!draw) return;
    map.off('click', draw.onClick);
    map.off('mousemove', draw.onMove);
    globalThis.document?.removeEventListener('keydown', draw.onKey, true);
    map.getContainer().classList.remove('lm-inv-drawing');
    if (draw.preview) group.removeLayer(draw.preview);
    if (map.doubleClickZoom && draw.dbl) map.doubleClickZoom.enable();
    draw = null;
  }

  /** Waits for two corner clicks. onDone(bbox) or onCancel(). Returns false when the map is not usable. */
  function startBox({ onDone, onCancel, onFirst }) {
    cancelBox();
    ensure();
    const state = { first: null, preview: null, dbl: Boolean(map.doubleClickZoom?.enabled?.()) };
    if (state.dbl) map.doubleClickZoom.disable();
    state.onClick = (event) => {
      if (!state.first) {
        state.first = event.latlng;
        onFirst?.();
        return;
      }
      const a = state.first;
      const b = event.latlng;
      const bbox = { ...wrapLongitudes(a.lng, b.lng), south: Math.min(a.lat, b.lat), north: Math.max(a.lat, b.lat) };
      cancelBox();
      setBox(bbox);
      onDone(bbox);
    };
    state.onMove = (event) => {
      if (!state.first) return;
      const bounds = L.latLngBounds(state.first, event.latlng);
      if (!state.preview) { state.preview = L.rectangle(bounds, { className: 'lm-inv-box', weight: 1, dashArray: '4 4', fill: false, interactive: false }); group.addLayer(state.preview); }
      else state.preview.setBounds(bounds);
    };
    state.onKey = (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      cancelBox();
      onCancel?.();
    };
    draw = state;
    map.on('click', state.onClick);
    map.on('mousemove', state.onMove);
    globalThis.document?.addEventListener('keydown', state.onKey, true);
    map.getContainer().classList.add('lm-inv-drawing');
    return true;
  }

  return {
    available: true,
    show,
    setBox,
    startBox,
    cancelBox,
    focus(item) {
      if (item?.lat != null) map.panTo([item.lat, item.lon], { animate: !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches });
    },
    clear() {
      cancelBox();
      group.clearLayers();
      box = null;
      if (added) { group.remove(); added = false; }
    },
    destroy() {
      cancelBox();
      group.clearLayers();
      if (added) group.remove();
      added = false;
    },
  };
}
