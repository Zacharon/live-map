// Globe renderer for the same definitions. Areas, lines and points live in one PrimitiveCollection,
// added in that order so they stack as on the 2D map; tile layers go into the imagery stack above the
// basemap. Points are grouped in screen space after each camera move with the same grid as the map.
import { escapeHtml } from '../events/event-normalizer.js';
import { cellSizeFor, createFan, gridCluster } from './cluster.js';
import { glyphSprite } from './sprites.js';
import { STATUS } from './store.js';
import { drawable } from './leaflet-renderer.js';

const MAX_GLOBE_POLYGONS = 3000;
const MAX_GLOBE_LINE_PARTS = 6000;
const PICK_LIST_LIMIT = 40;
export const PICK_PREFIX = 'overlay:';

export function createCesiumRenderer({ globe, store, styleOf, onPick, announce = () => {}, onDrawn = () => {} }) {
  const { viewer, Cesium } = globe;
  const scene = viewer.scene;
  const root = scene.primitives.add(new Cesium.PrimitiveCollection());
  const areaRoot = root.add(new Cesium.PrimitiveCollection());
  const lineRoot = root.add(new Cesium.PrimitiveCollection());
  const pointRoot = root.add(new Cesium.BillboardCollection({ scene }));
  const vectors = new Map(); // id -> { data, opacity, primitive }
  const imagery = new Map(); // id -> { layer, loaded, failed }
  const credits = new Map();
  const positions = new WeakMap();
  let glyphs = new Map(); // pick id -> glyph
  let alive = true;
  let frame = null;
  const scratch = new Cesium.Cartesian3();
  const toWindow = Cesium.SceneTransforms.worldToWindowCoordinates || Cesium.SceneTransforms.wgs84ToWindowCoordinates;

  const live = () => alive && !viewer.isDestroyed?.();
  const color = (css, alpha) => Cesium.Color.fromCssColorString(css).withAlpha(alpha);

  const glyphImage = (shape, css, count) => glyphSprite(shape, css, count, 2);

  function cartesians(record) {
    let cached = positions.get(record.data);
    if (!cached) {
      const { points } = record.data;
      cached = Array.from({ length: points.count });
      for (let i = 0; i < points.count; i += 1) cached[i] = Cesium.Cartesian3.fromDegrees(points.lon[i], points.lat[i], 0);
      positions.set(record.data, cached);
    }
    return cached;
  }

  function drawPoints() {
    if (!live()) return;
    pointRoot.removeAll();
    glyphs = new Map();
    const canvas = scene.canvas;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const occluder = new Cesium.EllipsoidalOccluder(scene.globe.ellipsoid, viewer.camera.positionWC);
    const records = store.active().filter((record) => record.definition.kind === 'point' && drawable(record));
    const visible = [];
    let total = 0;
    for (const record of records) {
      const list = cartesians(record);
      const xs = []; const ys = []; const members = [];
      for (let i = 0; i < list.length; i += 1) {
        if (!occluder.isPointVisible(list[i])) continue;
        const win = toWindow(scene, list[i], scratch);
        if (!win || win.x < -20 || win.y < -20 || win.x > width + 20 || win.y > height + 20) continue;
        xs.push(win.x); ys.push(win.y); members.push(i);
      }
      total += members.length;
      visible.push({ record, xs, ys, members });
    }
    const cell = cellSizeFor(total, width, height, visible.filter((item) => item.members.length).length);
    const place = createFan(cell);
    for (const { record, xs, ys, members } of visible) {
      const style = styleOf(record.definition.id);
      const list = cartesians(record);
      let grouped = 0;
      gridCluster(xs, ys, members, cell).forEach((glyph, index) => {
        const count = glyph.members.length;
        if (count > 1) grouped += count;
        const image = glyphImage(style.shape, style.color, count);
        const pickId = `${PICK_PREFIX}${record.definition.id}:${index}`;
        const at = place(glyph);
        glyphs.set(pickId, { id: record.definition.id, members: glyph.members });
        // Anchor on the first point in the cell; shift by pixels to the cell's centre and its fan slot.
        const billboard = pointRoot.add({
          id: pickId,
          position: list[members[glyph.seed]],
          width: image.size,
          height: image.size,
          color: Cesium.Color.WHITE.withAlpha(record.opacity),
          pixelOffset: new Cesium.Cartesian2(at.x - xs[glyph.seed], at.y - ys[glyph.seed]),
          disableDepthTestDistance: 0,
        });
        // A stable image id lets the texture atlas reuse each sprite instead of adding it again.
        billboard.setImage(`ovl-${image.key}`, image.canvas);
      });
      store.setViewCounts(record.definition.id, { shown: members.length, grouped });
    }
    scene.requestRender();
    onDrawn();
  }

  function lineGeometry(record, style) {
    const collection = new Cesium.PolylineCollection();
    let parts = 0;
    record.data.features.forEach((feature, index) => {
      const lines = feature.geometry.type === 'LineString' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
      for (const line of lines) {
        if (parts >= MAX_GLOBE_LINE_PARTS) break;
        parts += 1;
        collection.add({
          id: `${PICK_PREFIX}${record.definition.id}:f${index}`,
          positions: Cesium.Cartesian3.fromDegreesArray(line.flatMap(([lon, lat]) => [lon, lat])),
          width: 2,
          material: Cesium.Material.fromType('Color', { color: color(style.color, record.opacity) }),
        });
      }
    });
    return collection;
  }

  function areaGeometry(record, style) {
    const instances = [];
    const outlines = new Cesium.PolylineCollection();
    record.data.features.forEach((feature, index) => {
      const polygons = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
      for (const rings of polygons) {
        if (instances.length >= MAX_GLOBE_POLYGONS) return;
        const [outer, ...holes] = rings.map((ring) => Cesium.Cartesian3.fromDegreesArray(ring.flatMap(([lon, lat]) => [lon, lat])));
        const hierarchy = new Cesium.PolygonHierarchy(outer, holes.map((hole) => new Cesium.PolygonHierarchy(hole)));
        const geometry = new Cesium.PolygonGeometry({ polygonHierarchy: hierarchy, vertexFormat: Cesium.PerInstanceColorAppearance.FLAT_VERTEX_FORMAT });
        // A polygon Cesium cannot triangulate would stop the whole globe rendering; check it first.
        try { if (!Cesium.PolygonGeometry.createGeometry(geometry)) continue; } catch { continue; }
        const pickId = `${PICK_PREFIX}${record.definition.id}:f${index}`;
        instances.push(new Cesium.GeometryInstance({ geometry, id: pickId, attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(color(style.color, 0.28 * record.opacity)) } }));
        outlines.add({ id: pickId, positions: outer, width: 1.5, material: Cesium.Material.fromType('Color', { color: color(style.color, record.opacity) }) });
      }
    });
    const collection = new Cesium.PrimitiveCollection();
    if (instances.length) {
      collection.add(new Cesium.Primitive({
        geometryInstances: instances,
        appearance: new Cesium.PerInstanceColorAppearance({ flat: true, translucent: true }),
        asynchronous: false,
      }));
    }
    collection.add(outlines);
    return collection;
  }

  function syncVectors() {
    const wanted = new Set();
    for (const id of store.order) {
      const record = store.get(id);
      const kind = record.definition.kind;
      if ((kind !== 'line' && kind !== 'area') || !drawable(record)) continue;
      wanted.add(id);
      const entry = vectors.get(id);
      if (entry && entry.data === record.data && entry.opacity === record.opacity) continue;
      const parent = kind === 'line' ? lineRoot : areaRoot;
      if (entry) parent.remove(entry.primitive);
      const style = styleOf(id);
      const primitive = parent.add(kind === 'line' ? lineGeometry(record, style) : areaGeometry(record, style));
      vectors.set(id, { data: record.data, opacity: record.opacity, primitive, parent });
    }
    for (const [id, entry] of vectors) {
      if (!wanted.has(id)) { entry.parent.remove(entry.primitive); vectors.delete(id); }
    }
  }

  function syncImagery() {
    const wanted = new Set();
    for (const id of store.order) {
      const record = store.get(id);
      const { definition } = record;
      if (definition.kind !== 'raster' || !record.on || record.status === STATUS.zoom) continue;
      wanted.add(id);
      let entry = imagery.get(id);
      if (!entry) {
        const provider = new Cesium.UrlTemplateImageryProvider({
          url: definition.tiles.url.replace('{r}', ''),
          subdomains: definition.tiles.subdomains,
          maximumLevel: definition.tiles.maxNativeZoom,
          tileWidth: definition.tiles.tileSize,
          tileHeight: definition.tiles.tileSize,
          credit: escapeHtml(definition.source.attribution || definition.source.name),
        });
        entry = { layer: viewer.imageryLayers.addImageryProvider(provider), failed: 0 };
        provider.errorEvent?.addEventListener(() => {
          entry.failed += 1;
          if (entry.failed >= 6) store.setRasterStatus(id, STATUS.failed, 'Map tiles from this source are not loading.');
        });
        imagery.set(id, entry);
      }
      entry.layer.alpha = record.opacity;
    }
    for (const [id, entry] of imagery) {
      if (!wanted.has(id)) { viewer.imageryLayers.remove(entry.layer, true); imagery.delete(id); }
    }
  }

  function syncCredits() {
    const display = viewer.creditDisplay;
    if (!display?.addStaticCredit) return;
    const wanted = new Set();
    for (const record of store.active()) {
      if (record.definition.kind !== 'raster') wanted.add(record.definition.source.attribution || record.definition.source.name);
    }
    for (const [text, credit] of credits) if (!wanted.has(text)) { display.removeStaticCredit(credit); credits.delete(text); }
    for (const text of wanted) {
      if (credits.has(text)) continue;
      const credit = new Cesium.Credit(escapeHtml(text), false);
      display.addStaticCredit(credit);
      credits.set(text, credit);
    }
  }

  function schedule() {
    if (frame != null || !live()) return;
    frame = requestAnimationFrame(() => { frame = null; drawPoints(); });
  }
  viewer.camera.moveEnd.addEventListener(schedule);

  function featurePick(id, index, cartesian) {
    const record = store.get(id);
    const feature = record?.data?.features[index];
    if (!feature) return null;
    const carto = cartesian ? Cesium.Cartographic.fromCartesian(cartesian) : null;
    return {
      definition: record.definition, feature,
      lat: carto ? Cesium.Math.toDegrees(carto.latitude) : NaN,
      lon: carto ? Cesium.Math.toDegrees(carto.longitude) : NaN,
      approximate: true,
    };
  }

  const handler = new Cesium.ScreenSpaceEventHandler(scene.canvas);
  handler.setInputAction((click) => {
    if (!live()) return;
    const list = scene.drillPick(click.position, 24);
    const ids = list.map((picked) => (typeof picked?.id === 'string' ? picked.id : '')).filter(Boolean);
    // The app's own reports and contacts keep their click when they are on top.
    if (!ids.length || !ids[0].startsWith(PICK_PREFIX)) return;
    const ground = viewer.camera.pickEllipsoid(click.position, scene.globe.ellipsoid);
    const picks = [];
    const seen = new Set();
    let grouped = 0;
    for (const pickId of ids) {
      if (!pickId.startsWith(PICK_PREFIX) || seen.has(pickId)) continue;
      seen.add(pickId);
      const glyph = glyphs.get(pickId);
      if (glyph) {
        const record = store.get(glyph.id);
        if (!record?.data?.points) continue;
        grouped += glyph.members.length;
        for (const member of glyph.members) {
          picks.push({ definition: record.definition, feature: record.data.features[record.data.points.owner[member]],
            lat: record.data.points.lat[member], lon: record.data.points.lon[member], approximate: false });
        }
        continue;
      }
      const match = /^overlay:(.+):f(\d+)$/.exec(pickId);
      if (match) {
        const pick = featurePick(match[1], Number(match[2]), ground);
        if (pick) picks.push(pick);
      }
    }
    if (grouped > PICK_LIST_LIMIT && ground) {
      const height = viewer.camera.positionCartographic.height;
      const carto = Cesium.Cartographic.fromCartesian(ground);
      viewer.camera.flyTo({ destination: Cesium.Cartesian3.fromRadians(carto.longitude, carto.latitude, Math.max(2000, height / 4)), duration: 0.8 });
      announce(`Zooming in on ${grouped} grouped features.`);
      return;
    }
    const unique = [];
    const keys = new Set();
    for (const pick of picks) {
      const key = `${pick.definition.id}:${pick.feature.key}`;
      if (!keys.has(key)) { keys.add(key); unique.push(pick); }
    }
    if (unique.length) onPick(unique);
  }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

  function sync() {
    if (!live()) return;
    syncImagery();
    syncVectors();
    syncCredits();
    schedule();
  }

  return {
    viewer,
    sync,
    redraw: schedule,
    drawNow: drawPoints,
    drawnCount: () => pointRoot.length,
    destroy() {
      if (!alive) return;
      alive = false;
      if (frame != null) cancelAnimationFrame(frame);
      if (viewer.isDestroyed?.()) return;
      viewer.camera.moveEnd.removeEventListener(schedule);
      handler.destroy();
      for (const entry of imagery.values()) viewer.imageryLayers.remove(entry.layer, true);
      imagery.clear();
      for (const credit of credits.values()) viewer.creditDisplay?.removeStaticCredit?.(credit);
      credits.clear();
      scene.primitives.remove(root);
      scene.requestRender();
    },
  };
}
