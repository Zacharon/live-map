// Screen-space grouping shared by the 2D map and the globe. Points that land in the same grid cell
// become one glyph carrying a count, so 35,000 points draw as at most one glyph per cell per layer.
// Glyphs from different layers that land in the same cell are fanned out around it instead of
// stacking, and a click lists everything under the pointer.

export const CELL = 28;
const FAN_RADIUS = 14;

// xs/ys: screen positions (CSS px) of the visible points; members: their indexes in the layer.
// Returns glyphs { x, y, seed, members[] } in first-seen order (seed: index of the first point), which keeps cell seeds stable while panning.
export function gridCluster(xs, ys, members, cell = CELL) {
  const cells = new Map();
  const glyphs = [];
  for (let i = 0; i < members.length; i += 1) {
    const cx = Math.floor(xs[i] / cell);
    const cy = Math.floor(ys[i] / cell);
    // Pack two small integers into one Map key; screens are far below 2^20 px.
    const key = (cx + 524288) * 1048576 + (cy + 524288);
    let glyph = cells.get(key);
    if (!glyph) {
      glyph = { x: 0, y: 0, sx: 0, sy: 0, seed: i, members: [], cellKey: key };
      cells.set(key, glyph);
      glyphs.push(glyph);
    }
    glyph.sx += xs[i];
    glyph.sy += ys[i];
    glyph.members.push(members[i]);
  }
  for (const glyph of glyphs) {
    glyph.x = glyph.sx / glyph.members.length;
    glyph.y = glyph.sy / glyph.members.length;
  }
  return glyphs;
}

// Pick a coarser cell when the view would otherwise need too many glyphs. Each layer can fill at most
// one glyph per cell, so the worst case is layers × cells.
export function cellSizeFor(visibleCount, width, height, layers = 1, budget = 900) {
  if (visibleCount <= budget) return CELL;
  const area = Math.max(1, width * height);
  const needed = Math.sqrt((area * Math.max(1, layers)) / budget);
  return Math.max(CELL, Math.min(128, Math.ceil(needed)));
}

// Second and later glyphs in a shared cell move onto a small ring, in a fixed order, so a power plant
// and a port at the same harbour both stay visible and clickable.
export function createFan(cell = CELL) {
  const occupied = new Map();
  return function place(glyph) {
    const key = Math.floor(glyph.x / cell) * 100003 + Math.floor(glyph.y / cell);
    const taken = occupied.get(key) || 0;
    occupied.set(key, taken + 1);
    if (!taken) return { x: glyph.x, y: glyph.y };
    const angle = -Math.PI / 2 + ((taken - 1) * Math.PI) / 3;
    const ring = FAN_RADIUS * (1 + Math.floor((taken - 1) / 6) * 0.9);
    return { x: glyph.x + Math.cos(angle) * ring, y: glyph.y + Math.sin(angle) * ring };
  };
}

// Everything drawn within `slop` px of the pointer, nearest first, across layers.
export function hitTest(drawn, x, y, slop = 4) {
  const hits = [];
  for (const item of drawn) {
    const dx = item.x - x;
    const dy = item.y - y;
    const reach = item.r + slop;
    const distance = dx * dx + dy * dy;
    if (distance <= reach * reach) hits.push({ item, distance });
  }
  return hits.sort((a, b) => a.distance - b.distance || a.item.order - b.item.order).map(({ item }) => item);
}

export function glyphRadius(count) {
  if (count <= 1) return 6;
  return Math.min(16, 8 + Math.log10(count) * 3);
}
