import { coordinate, polygons, HOUR } from "./index.js";
import { wrap, RAD } from "./geography.js";
export const palette = { one: "#18acae", several: "#46e8d2", many: "#ddff97", stale: "#eba951" };
export function recent(e, time, hours) {
  return (
    e.scope === "public" &&
    Number.isFinite(e.timestamp) &&
    e.timestamp <= time &&
    e.timestamp >= time - hours * HOUR &&
    (!e.expires || e.expires > time) &&
    !e.resolved
  );
}
export const delayed = (e) =>
  e.stale || ["unavailable", "degraded", "rate-limited", "stale"].includes(e.sourceStatus);
const gridKey = ([x, y], step) =>
  Math.floor((wrap(x) + 180) / step) + Math.min(180 / step - 1, Math.floor((90 - y) / step)) * (360 / step);
export const cellAt = (grid, p) => (coordinate(p) ? grid.cells.get(gridKey(p, grid.step)) : undefined);
export function coverageGrid(rows, time, hours, step) {
  const cells = new Map(),
    areas = [];
  let total = 0,
    stale = 0;
  for (const e of rows) {
    if (!recent(e, time, hours) || !coordinate(e.point) || ["satellite", "passage"].includes(e.category))
      continue;
    if (polygons(e.geometry).length) {
      areas.push(e);
      continue;
    }
    const k = gridKey(e.point, step);
    if (!cells.has(k))
      cells.set(k, {
        west: (k % (360 / step)) * step - 180,
        north: 90 - Math.floor(k / (360 / step)) * step,
        rows: [],
        current: 0,
      });
    const c = cells.get(k);
    c.rows.push(e);
    total++;
    if (!delayed(e)) c.current++;
    else stale++;
    c.tone = !c.current ? "stale" : c.current >= 6 ? "many" : c.current >= 2 ? "several" : "one";
  }
  return { cells, areas, total, stale, step };
}
// Inverse of projectPoint, in CSS pixels. Reject clicks outside the sphere.
export function unproject([x, y], { w, h, r, lon, lat, flat }) {
  const a = (x - w / 2) / r,
    b = (h / 2 - y) / r;
  if (flat) {
    const p = [wrap(lon / RAD + a * 90), lat / RAD + b * 90];
    return coordinate(p) ? p : null;
  }
  if (a * a + b * b > 1) return null;
  const z = Math.sqrt(Math.max(0, 1 - a * a - b * b));
  return [
    wrap((lon + Math.atan2(a, z * Math.cos(lat) - b * Math.sin(lat))) / RAD),
    Math.asin(Math.min(1, Math.max(-1, b * Math.cos(lat) + z * Math.sin(lat)))) / RAD,
  ];
}
// One longitude/latitude texture, sampled by the globe and the flat fallback.
// Repeat crossing rings at the date line. Even-odd filling preserves holes.
export function paintGrid(canvas, grid) {
  const ctx = canvas.getContext("2d"),
    scale = canvas.width / 360;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (const e of grid.areas) {
    ctx.fillStyle = delayed(e) ? palette.stale : "#a18aff";
    ctx.globalAlpha = 0.65;
    for (const polygon of polygons(e.geometry)) {
      const anchor = polygon[0][0][0];
      for (const shift of [-360, 0, 360]) {
        ctx.beginPath();
        for (const ring of polygon) {
          let lon = anchor;
          for (const [i, [x, y]] of ring.entries()) {
            lon += wrap(x - lon);
            ctx[i ? "lineTo" : "moveTo"]((180 + lon + shift) * scale, (90 - y) * scale);
          }
          ctx.closePath();
        }
        ctx.fill("evenodd");
      }
    }
  }
  ctx.globalAlpha = 0.88;
  const size = grid.step * scale;
  for (const cell of grid.cells.values()) {
    ctx.fillStyle = palette[cell.tone];
    ctx.fillRect((cell.west + 180) * scale, (90 - cell.north) * scale, size, size);
  }
  ctx.globalAlpha = 1;
}
