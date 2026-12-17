// Lines and areas prepared once per load: Web Mercator coordinates in [0, 1] (x may run past 1 or below
// 0 where a line crosses the antimeridian, so it never draws back across the whole world), plus a
// bounding box per feature for culling and hit testing.
import { mercatorX, mercatorY } from './geo.js';

function unwrapPart(positions) {
  const count = positions.length;
  const mx = new Float64Array(count);
  const my = new Float64Array(count);
  let previous = null;
  let shift = 0;
  for (let i = 0; i < count; i += 1) {
    let lon = positions[i][0];
    if (previous !== null) {
      const step = lon + shift - previous;
      if (step > 180) shift -= 360;
      else if (step < -180) shift += 360;
    }
    lon += shift;
    previous = lon;
    mx[i] = mercatorX(lon);
    my[i] = mercatorY(positions[i][1]);
  }
  return { mx, my };
}

// Each feature becomes { index, rings: [[part...]] } where a ring list is one polygon (outer + holes)
// or one line part per entry.
export function preparePaths(features, kind) {
  return features.map((feature, index) => {
    const { type, coordinates } = feature.geometry;
    let groups;
    if (type === 'LineString') groups = [[coordinates]];
    else if (type === 'MultiLineString') groups = coordinates.map((line) => [line]);
    else if (type === 'Polygon') groups = [coordinates];
    else groups = coordinates; // MultiPolygon
    let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
    const parts = groups.map((group) => group.map((positions) => {
      const part = unwrapPart(positions);
      for (let i = 0; i < part.mx.length; i += 1) {
        if (part.mx[i] < minX) minX = part.mx[i];
        if (part.mx[i] > maxX) maxX = part.mx[i];
        if (part.my[i] < minY) minY = part.my[i];
        if (part.my[i] > maxY) maxY = part.my[i];
      }
      return { mx: part.mx, my: part.my };
    }));
    return { index, kind, parts, minX, minY, maxX, maxY };
  });
}

// Even-odd test across a polygon's rings, so holes stay holes.
export function pointInPolygon(x, y, rings) {
  let inside = false;
  for (const { mx, my } of rings) {
    for (let i = 0, j = mx.length - 1; i < mx.length; j = i, i += 1) {
      if ((my[i] > y) !== (my[j] > y) && x < ((mx[j] - mx[i]) * (y - my[i])) / (my[j] - my[i]) + mx[i]) inside = !inside;
    }
  }
  return inside;
}

export function distanceToPart(x, y, { mx, my }) {
  let best = Infinity;
  for (let i = 1; i < mx.length; i += 1) {
    const ax = mx[i - 1]; const ay = my[i - 1];
    const dx = mx[i] - ax; const dy = my[i] - ay;
    const length = dx * dx + dy * dy;
    const t = length ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length)) : 0;
    const px = ax + t * dx - x; const py = ay + t * dy - y;
    const distance = Math.sqrt(px * px + py * py);
    if (distance < best) best = distance;
  }
  return best;
}

// Hit test in Mercator units. `slop` is the click tolerance in the same units. World copies are tried
// at x-1, x and x+1 so a click on a wrapped copy still finds its feature.
export function hitPaths(prepared, x, y, slop) {
  const hits = [];
  for (const path of prepared) {
    for (const shift of [0, -1, 1]) {
      const px = x + shift;
      if (px < path.minX - slop || px > path.maxX + slop || y < path.minY - slop || y > path.maxY + slop) continue;
      let hit = false;
      if (path.kind === 'area') hit = path.parts.some((rings) => pointInPolygon(px, y, rings));
      if (!hit) hit = path.parts.some((rings) => rings.some((part) => distanceToPart(px, y, part) <= slop));
      if (hit) { hits.push(path.index); break; }
    }
  }
  return hits;
}
