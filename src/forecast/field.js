// Decoding and sampling the 16-bit fields /api/forecast returns. No DOM.

/** Turn an API field body into { values: Float32Array, grid, ... }. Missing points become NaN. */
export function decodeField(body) {
  const grid = body?.grid;
  if (!grid || body.encoding !== "uint16le-base64" || typeof body.data !== "string") throw new Error("Forecast field has an unknown encoding");
  const { nLat, nLon } = grid;
  if (!(nLat > 1 && nLon > 1) || Math.abs(grid.dLon * nLon - 360) > 1e-6) throw new Error("Forecast field is not a global grid");
  const binary = atob(body.data);
  if (binary.length !== nLat * nLon * 2) throw new Error("Forecast field size does not match its grid");
  const values = new Float32Array(nLat * nLon);
  for (let i = 0; i < values.length; i += 1) {
    const q = binary.charCodeAt(i * 2) | (binary.charCodeAt(i * 2 + 1) << 8);
    values[i] = q === body.missing ? Number.NaN : body.offset + q * body.scale;
  }
  return { ...body, data: undefined, values, grid };
}

/**
 * Bilinear sampler with longitude wrap across the dateline. Where a neighbour has no value
 * (coast in a wave grid) it falls back to the nearest of the four points, or null.
 */
export function createSampler(field) {
  const { lat0, lon0, dLat, dLon, nLat, nLon } = field.grid;
  const values = field.values;
  return function sample(lat, lon) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const y = (lat - lat0) / dLat;
    if (!(y >= 0 && y <= nLat - 1)) return null;
    const x = ((((lon - lon0) % 360) + 360) % 360) / dLon;
    const j0 = Math.min(nLat - 2, Math.floor(y));
    const i0 = Math.floor(x) % nLon;
    const i1 = (i0 + 1) % nLon;
    const fy = y - j0;
    const fx = x - Math.floor(x);
    const a = values[j0 * nLon + i0];
    const b = values[j0 * nLon + i1];
    const c = values[(j0 + 1) * nLon + i0];
    const d = values[(j0 + 1) * nLon + i1];
    if (a === a && b === b && c === c && d === d) {
      const top = a + (b - a) * fx;
      return top + (c + (d - c) * fx - top) * fy;
    }
    const nearest = fy < 0.5 ? (fx < 0.5 ? a : b) : fx < 0.5 ? c : d;
    return nearest === nearest ? nearest : null;
  };
}

/**
 * Marching squares on a regular sample grid. `values` is row-major w x h; returns line segments
 * [x0, y0, x1, y1] in sample coordinates for each level. NaN cells are skipped.
 */
export function contourSegments(values, w, h, levels) {
  const out = new Map();
  for (const level of levels) out.set(level, []);
  const edge = (va, vb, level) => (level - va) / (vb - va);
  for (let y = 0; y < h - 1; y += 1) {
    for (let x = 0; x < w - 1; x += 1) {
      const tl = values[y * w + x];
      const tr = values[y * w + x + 1];
      const br = values[(y + 1) * w + x + 1];
      const bl = values[(y + 1) * w + x];
      if (!(tl === tl && tr === tr && br === br && bl === bl)) continue;
      const lo = Math.min(tl, tr, br, bl);
      const hi = Math.max(tl, tr, br, bl);
      for (const level of levels) {
        if (level <= lo || level > hi) continue;
        const pts = [];
        // Top, right, bottom, left edges, in order round the cell.
        if ((tl < level) !== (tr < level)) pts.push([x + edge(tl, tr, level), y]);
        if ((tr < level) !== (br < level)) pts.push([x + 1, y + edge(tr, br, level)]);
        if ((bl < level) !== (br < level)) pts.push([x + edge(bl, br, level), y + 1]);
        if ((tl < level) !== (bl < level)) pts.push([x, y + edge(tl, bl, level)]);
        const list = out.get(level);
        if (pts.length === 2) list.push([pts[0][0], pts[0][1], pts[1][0], pts[1][1]]);
        else if (pts.length === 4) {
          // Saddle: pair the edges by the cell-centre value.
          const centre = (tl + tr + br + bl) / 4;
          if ((centre < level) === (tl < level)) {
            list.push([pts[0][0], pts[0][1], pts[1][0], pts[1][1]], [pts[2][0], pts[2][1], pts[3][0], pts[3][1]]);
          } else {
            list.push([pts[0][0], pts[0][1], pts[3][0], pts[3][1]], [pts[1][0], pts[1][1], pts[2][0], pts[2][1]]);
          }
        }
      }
    }
  }
  return out;
}

/** Contour levels at a fixed interval that fall inside [min, max]. */
export function contourLevels(min, max, interval) {
  const levels = [];
  if (!(Number.isFinite(min) && Number.isFinite(max) && interval > 0)) return levels;
  for (let v = Math.ceil(min / interval) * interval; v <= max && levels.length < 200; v += interval) levels.push(v);
  return levels;
}
