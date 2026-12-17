// 2D renderer. Each kind draws on its own canvas in its own pane, at a fixed height in the map's pane
// stack: raster 355, areas 362, lines 378, points 436. Every pane sits under the app's report markers
// (450) and above countries (350). The canvases take no pointer events; clicks are hit-tested here,
// so overlays never block the app's own layers.
import { escapeHtml } from '../events/event-normalizer.js';
import { cellSizeFor, createFan, glyphRadius, gridCluster, hitTest } from './cluster.js';
import { wrapLon } from './geo.js';
import { hitPaths, preparePaths } from './paths.js';
import { glyphSprite } from './sprites.js';
import { STATUS } from './store.js';

export const PANES = Object.freeze({ raster: ['ovl-raster', 355], area: ['ovl-area', 362], line: ['ovl-line', 378], point: ['ovl-point', 436] });
const PAD = 24;
const PICK_LIST_LIMIT = 40;

export function drawable(record) {
  return record.on && record.data && record.status !== STATUS.zoom && record.status !== STATUS.off;
}

const preparedPaths = new WeakMap();
export function pathsFor(record) {
  let prepared = preparedPaths.get(record.data);
  if (!prepared) {
    prepared = preparePaths(record.data.features, record.definition.kind);
    preparedPaths.set(record.data, prepared);
  }
  return prepared;
}

export function createLeafletRenderer({ map, L, store, styleOf, onPick, announce = () => {}, onDrawn = () => {} }) {
  for (const [name, zIndex] of Object.values(PANES)) {
    const pane = map.getPane(name) || map.createPane(name);
    pane.style.zIndex = String(zIndex);
    pane.style.pointerEvents = 'none';
    pane.classList.add('ovl-pane');
  }
  const container = map.getContainer();
  let drawn = [];
  let frame = null;
  let alive = true;
  const tiles = new Map();
  const attributions = new Map();

  const CanvasLayer = L.Layer.extend({
    initialize(kind) { this.kind = kind; },
    onAdd() {
      this.canvas = L.DomUtil.create('canvas', `ovl-canvas ovl-canvas-${this.kind}`);
      this.canvas.setAttribute('aria-hidden', 'true');
      map.getPane(PANES[this.kind][0]).appendChild(this.canvas);
      this.ctx = this.canvas.getContext('2d');
    },
    onRemove() {
      this.canvas?.remove();
      this.canvas = null;
      this.ctx = null;
    },
    prepare() {
      if (!this.canvas) return null;
      const size = map.getSize();
      const ratio = globalThis.devicePixelRatio || 1;
      const width = Math.round(size.x * ratio);
      const height = Math.round(size.y * ratio);
      if (this.canvas.width !== width || this.canvas.height !== height) {
        this.canvas.width = width;
        this.canvas.height = height;
        this.canvas.style.width = `${size.x}px`;
        this.canvas.style.height = `${size.y}px`;
      }
      L.DomUtil.setPosition(this.canvas, map.containerPointToLayerPoint([0, 0]));
      this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      this.ctx.clearRect(0, 0, size.x, size.y);
      this.canvas.style.visibility = '';
      return { ctx: this.ctx, width: size.x, height: size.y };
    },
  });
  const canvases = { area: new CanvasLayer('area'), line: new CanvasLayer('line'), point: new CanvasLayer('point') };
  for (const layer of Object.values(canvases)) layer.addTo(map);

  // Absolute pixel of the container's top-left corner and the world's width in pixels.
  function frameOf() {
    const zoom = map.getZoom();
    const world = 256 * 2 ** zoom;
    const origin = map.containerPointToLayerPoint([0, 0]).add(map.getPixelOrigin());
    return { world, ox: origin.x, oy: origin.y, zoom };
  }

  function drawPaths(kind) {
    const target = canvases[kind].prepare();
    if (!target) return;
    const { ctx, width, height } = target;
    const { world, ox, oy } = frameOf();
    const records = store.active().filter((record) => record.definition.kind === kind && drawable(record));
    for (const record of records) {
      const style = styleOf(record.definition.id);
      ctx.globalAlpha = record.opacity;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.setLineDash(style.dash || []);
      const fill = kind === 'area';
      let shown = 0;
      if (!fill) ctx.beginPath();
      for (const path of pathsFor(record)) {
        const firstShift = Math.ceil((-PAD - path.maxX * world + ox) / world);
        let drewThis = false;
        for (let shift = firstShift; (path.minX + shift) * world - ox <= width + PAD; shift += 1) {
          if (path.maxY * world - oy < -PAD || path.minY * world - oy > height + PAD) break;
          drewThis = true;
          for (const rings of path.parts) {
            if (fill) ctx.beginPath();
            for (const { mx, my } of rings) {
              let lastX = NaN; let lastY = NaN;
              for (let i = 0; i < mx.length; i += 1) {
                const x = (mx[i] + shift) * world - ox;
                const y = my[i] * world - oy;
                if (i === 0) ctx.moveTo(x, y);
                else if (Math.abs(x - lastX) + Math.abs(y - lastY) >= 0.8 || i === mx.length - 1) ctx.lineTo(x, y);
                else continue;
                lastX = x; lastY = y;
              }
              if (fill) ctx.closePath();
            }
            if (fill) {
              ctx.fillStyle = style.color;
              ctx.globalAlpha = record.opacity * 0.28;
              ctx.fill('evenodd');
              ctx.globalAlpha = record.opacity;
              ctx.lineWidth = 1.4;
              ctx.strokeStyle = style.color;
              ctx.stroke();
            }
          }
        }
        if (drewThis) shown += 1;
      }
      if (!fill) {
        ctx.lineWidth = 4;
        ctx.strokeStyle = 'rgba(5,12,20,.55)';
        ctx.setLineDash([]);
        ctx.stroke();
        ctx.setLineDash(style.dash || []);
        ctx.lineWidth = 2;
        ctx.strokeStyle = style.color;
        ctx.stroke();
      }
      ctx.setLineDash([]);
      store.setViewCounts(record.definition.id, { shown, grouped: 0 });
    }
    ctx.globalAlpha = 1;
  }

  function drawPoints() {
    const target = canvases.point.prepare();
    drawn = [];
    if (!target) return;
    const { ctx, width, height } = target;
    const ratio = globalThis.devicePixelRatio || 1;
    const { world, ox, oy } = frameOf();
    const records = store.active().filter((record) => record.definition.kind === 'point' && drawable(record));
    const visible = [];
    let total = 0;
    for (const record of records) {
      const points = record.data.points;
      const xs = []; const ys = []; const members = [];
      for (let i = 0; i < points.count; i += 1) {
        const y = points.my[i] * world - oy;
        if (y < -PAD || y > height + PAD) continue;
        const base = points.mx[i] * world - ox;
        // Draw every world copy that is on screen.
        for (let x = base + Math.ceil((-PAD - base) / world) * world; x <= width + PAD; x += world) {
          xs.push(x); ys.push(y); members.push(i);
        }
      }
      total += members.length;
      visible.push({ record, xs, ys, members });
    }
    const cell = cellSizeFor(total, width, height, visible.filter((item) => item.members.length).length);
    const place = createFan(cell);
    let order = 0;
    for (const { record, xs, ys, members } of visible) {
      const style = styleOf(record.definition.id);
      const glyphs = gridCluster(xs, ys, members, cell);
      ctx.globalAlpha = record.opacity;
      let grouped = 0;
      for (const glyph of glyphs) {
        const count = glyph.members.length;
        if (count > 1) grouped += count;
        const { x, y } = place(glyph);
        const r = glyphRadius(count);
        const sprite = glyphSprite(style.shape, style.color, count, ratio);
        ctx.drawImage(sprite.canvas, x - sprite.size / 2, y - sprite.size / 2, sprite.size, sprite.size);
        drawn.push({ x, y, r, id: record.definition.id, members: glyph.members, order: order += 1 });
      }
      store.setViewCounts(record.definition.id, { shown: members.length, grouped });
    }
    ctx.globalAlpha = 1;
  }

  function draw() {
    frame = null;
    if (!alive) return;
    drawPaths('area');
    drawPaths('line');
    drawPoints();
    onDrawn();
  }

  function schedule() {
    if (frame != null || !alive) return;
    frame = (globalThis.requestAnimationFrame || ((fn) => setTimeout(fn, 16)))(draw);
  }

  // Leaflet moves panes during a pan but does not scale them while zooming, so hide until redrawn.
  const hide = () => { for (const layer of Object.values(canvases)) if (layer.canvas) layer.canvas.style.visibility = 'hidden'; };
  map.on('zoomstart', hide);
  map.on('moveend zoomend resize viewreset', schedule);

  function pointPicks(glyphs) {
    const picks = [];
    const seen = new Set();
    for (const glyph of glyphs) {
      const record = store.get(glyph.id);
      if (!record?.data?.points) continue;
      const { points, features } = record.data;
      for (const member of glyph.members) {
        const index = points.owner[member];
        const key = `${glyph.id}:${index}`;
        if (seen.has(key)) continue;
        seen.add(key);
        picks.push({ definition: record.definition, feature: features[index], lat: points.lat[member], lon: points.lon[member], approximate: false });
      }
    }
    return picks;
  }

  function pathPicks(containerPoint, latlng) {
    const { world, ox, oy } = frameOf();
    let mx = (containerPoint.x + ox) / world;
    mx -= Math.floor(mx);
    const my = (containerPoint.y + oy) / world;
    const picks = [];
    const records = store.active().filter((record) => (record.definition.kind === 'line' || record.definition.kind === 'area') && drawable(record));
    // Lines are drawn over areas, so they are listed first.
    records.sort((a, b) => (a.definition.kind === b.definition.kind ? 0 : a.definition.kind === 'line' ? -1 : 1));
    for (const record of records) {
      for (const index of hitPaths(pathsFor(record), mx, my, 5 / world)) {
        picks.push({ definition: record.definition, feature: record.data.features[index], lat: latlng.lat, lon: wrapLon(latlng.lng), approximate: true });
      }
    }
    return picks;
  }

  function onClick(event) {
    const target = event.originalEvent?.target;
    // A click on one of the app's own markers belongs to the app.
    if (target?.closest?.('.leaflet-marker-icon, .leaflet-interactive, .marker-cluster')) return;
    const hits = hitTest(drawn, event.containerPoint.x, event.containerPoint.y);
    const memberCount = hits.reduce((sum, glyph) => sum + glyph.members.length, 0);
    if (hits.length && memberCount > PICK_LIST_LIMIT && map.getZoom() < map.getMaxZoom()) {
      const glyph = hits[0];
      map.setView(map.containerPointToLatLng([glyph.x, glyph.y]), Math.min(map.getMaxZoom(), map.getZoom() + 2));
      announce(`Zooming in on ${memberCount} grouped features.`);
      return;
    }
    const picks = [...pointPicks(hits), ...pathPicks(event.containerPoint, event.latlng)];
    if (picks.length) onPick(picks);
  }
  map.on('click', onClick);

  let hoverFrame = null;
  function onMove(event) {
    if (hoverFrame != null) return;
    const point = event.containerPoint;
    hoverFrame = (globalThis.requestAnimationFrame || ((fn) => setTimeout(fn, 16)))(() => {
      hoverFrame = null;
      container.classList.toggle('ovl-hover', hitTest(drawn, point.x, point.y).length > 0);
    });
  }
  map.on('mousemove', onMove);

  function syncTiles() {
    const wanted = new Set();
    for (const record of store.active()) {
      const { definition } = record;
      if (definition.kind !== 'raster' || record.status === STATUS.zoom) continue;
      wanted.add(definition.id);
      let entry = tiles.get(definition.id);
      if (!entry) {
        const layer = L.tileLayer(definition.tiles.url, {
          pane: PANES.raster[0],
          opacity: record.opacity,
          maxNativeZoom: definition.tiles.maxNativeZoom,
          minNativeZoom: definition.tiles.minNativeZoom,
          tileSize: definition.tiles.tileSize,
          zoomOffset: definition.tiles.tileSize === 512 ? -1 : 0,
          subdomains: definition.tiles.subdomains,
          attribution: escapeHtml(definition.source.attribution || definition.source.name),
          crossOrigin: true,
        });
        entry = { layer, loaded: 0, failed: 0 };
        layer.on('tileload', () => { entry.loaded += 1; store.setRasterStatus(definition.id, STATUS.ready); });
        layer.on('tileerror', () => {
          entry.failed += 1;
          if (!entry.loaded && entry.failed >= 3) store.setRasterStatus(definition.id, STATUS.failed, 'Map tiles from this source are not loading.');
        });
        tiles.set(definition.id, entry);
        layer.addTo(map);
      }
      entry.layer.setOpacity(record.opacity);
    }
    for (const [id, entry] of tiles) {
      if (!wanted.has(id)) { entry.layer.remove(); tiles.delete(id); }
    }
    // Stack tile layers in catalogue order.
    for (const id of store.order) tiles.get(id)?.layer.bringToFront();
  }

  function syncAttributions() {
    const control = map.attributionControl;
    if (!control) return;
    const wanted = new Map();
    for (const record of store.active()) {
      if (record.definition.kind === 'raster') continue;
      const text = escapeHtml(record.definition.source.attribution || record.definition.source.name);
      wanted.set(text, (wanted.get(text) || 0) + 1);
    }
    for (const text of attributions.keys()) if (!wanted.has(text)) { control.removeAttribution(text); attributions.delete(text); }
    for (const text of wanted.keys()) if (!attributions.has(text)) { control.addAttribution(text); attributions.set(text, true); }
  }

  return {
    sync(change) {
      if (change?.type === 'retry' && tiles.has(change.id)) {
        tiles.get(change.id).layer.remove();
        tiles.delete(change.id);
      }
      syncTiles();
      syncAttributions();
      schedule();
    },
    redraw: schedule,
    drawNow: draw,
    drawnCount: () => drawn.length,
    destroy() {
      alive = false;
      map.off('zoomstart', hide);
      map.off('moveend zoomend resize viewreset', schedule);
      map.off('click', onClick);
      map.off('mousemove', onMove);
      container.classList.remove('ovl-hover');
      for (const layer of Object.values(canvases)) layer.remove();
      for (const entry of tiles.values()) entry.layer.remove();
      tiles.clear();
      for (const text of attributions.keys()) map.attributionControl?.removeAttribution(text);
      attributions.clear();
    },
  };
}
