import { RAD, wrap } from "./geography.js";
import { polygons } from "./index.js";

// Use the same camera transform for picking, rendering and filtering. Positions are
// in CSS pixels, independent of canvas resolution or power mode.
export function projectPoint([x, y], { w, h, r, lon, lat, flat }) {
  if (flat) return [w / 2 + (wrap(x - lon / RAD) * r) / 90, h / 2 - ((y - lat / RAD) * r) / 90];
  const dx = x * RAD - lon,
    a = y * RAD,
    b = Math.cos(a) * Math.cos(dx);
  if (Math.sin(a) * Math.sin(lat) + b * Math.cos(lat) < 0) return null;
  return [
    w / 2 + r * Math.cos(a) * Math.sin(dx),
    h / 2 - r * (Math.sin(a) * Math.cos(lat) - b * Math.sin(lat)),
  ];
}
function inside(p, view) {
  return p && p[0] >= 0 && p[0] <= (view.right ?? view.w) && p[1] >= 0 && p[1] <= view.bottom;
}
function segment(a, b, view) {
  let start = 0,
    end = 1;
  for (const [i, limit] of [
    [0, view.right ?? view.w],
    [1, view.bottom],
  ]) {
    const delta = b[i] - a[i];
    if (!delta) {
      if (a[i] < 0 || a[i] > limit) return false;
      continue;
    }
    const t1 = -a[i] / delta,
      t2 = (limit - a[i]) / delta;
    start = Math.max(start, Math.min(t1, t2));
    end = Math.min(end, Math.max(t1, t2));
    if (start > end) return false;
  }
  return true;
}
function polygonVisible(polygon, view) {
  // A warning may surround the entire viewport without a vertex on screen.
  const x = (view.right ?? view.w) / 2,
    y = view.bottom / 2;
  let filled = false;
  for (const ring of polygon) {
    let last = null,
      contains = false,
      whole = true;
    for (const p of ring) {
      const xy = projectPoint(p, view);
      if (inside(xy, view)) return true;
      if (!xy) whole = false;
      if (last && xy) {
        if (view.flat && Math.abs(xy[0] - last[0]) > 2 * view.r) whole = false;
        else {
          if (segment(last, xy, view)) return true;
          if (
            last[1] > y !== xy[1] > y &&
            x < ((xy[0] - last[0]) * (y - last[1])) / (xy[1] - last[1]) + last[0]
          )
            contains = !contains;
        }
      }
      last = xy;
    }
    if (whole && contains) filled = !filled;
  }
  return filled;
}
export function inView(event, view) {
  if (!event.point || !view?.w || !view.h || view.bottom <= 0) return false;
  return Boolean(
    inside(projectPoint(event.point, view), view) ||
    polygons(event.geometry).some((p) => polygonVisible(p, view)),
  );
}

// Camera coordinates never leave the browser by default. Only a user action
// can request a rounded public tracking cell.
export function trackingBox([lon, lat], kind) {
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90)
    throw Error("Invalid center");
  const y = Math.round(lat * 2) / 2,
    x = Math.round(lon * 2) / 2;
  const dy = kind === "vessel" ? 1.45 : 2.8;
  const dx = Math.min(8, dy / Math.cos(Math.max(0, Math.abs(y) - dy) * RAD));
  return [Math.max(-90, y - dy), wrap(x - dx), Math.min(90, y + dy), wrap(x + dx)].map((n) =>
    Number(n.toFixed(2)),
  );
}
