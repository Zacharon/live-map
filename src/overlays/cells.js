// Turns the cells of a one-degree grid into the polygons that outline them.
// Outlines follow cell edges exactly; nothing is smoothed or interpolated. Pure functions, no DOM.

const inside = ([x, y], ring) => {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
};
const signedArea = (ring) => ring.reduce((sum, [x, y], i) => { const [nx, ny] = ring[(i + 1) % ring.length]; return sum + x * ny - nx * y; }, 0) / 2;

/**
 * cells: [[lon, lat], ...] integer cell centres, lon -180..179, lat -90..90.
 * Returns an array of polygons, each [outer, ...holes], closed rings in degrees.
 * Points stay one degree apart along an edge, so a long edge follows its parallel on a globe too.
 */
export function outlineCells(cells) {
  // The cell centred on -180 also covers 179.5 to 180, so it is repeated at 180 instead of wrapping around the world.
  const filled = new Set(cells.flatMap(([x, y]) => (x === -180 ? [[x, y], [180, y]] : [[x, y]])).map(([x, y]) => `${x},${y}`));
  const from = new Map(); // corner -> directed edges leaving it, with the cell on the left
  const edge = (x1, y1, x2, y2) => {
    const key = `${x1},${y1}`;
    if (!from.has(key)) from.set(key, []);
    from.get(key).push([x2, y2, x2 - x1, y2 - y1]);
  };
  // Corner (x, y) is the south-west corner of the cell centred on (x, y).
  for (const key of filled) {
    const [x, y] = key.split(',').map(Number);
    if (!filled.has(`${x},${y - 1}`)) edge(x, y, x + 1, y);
    if (!filled.has(`${x + 1},${y}`)) edge(x + 1, y, x + 1, y + 1);
    if (!filled.has(`${x},${y + 1}`)) edge(x + 1, y + 1, x, y + 1);
    if (!filled.has(`${x - 1},${y}`)) edge(x, y + 1, x, y);
  }
  const outers = [];
  const holes = [];
  for (const [start, edges] of from) {
    while (edges.length) {
      const ring = [start.split(',').map(Number)];
      let [x, y, dx, dy] = edges.pop();
      while (`${x},${y}` !== start) {
        ring.push([x, y]);
        const next = from.get(`${x},${y}`);
        // Where two cells touch only at a corner, the left turn stays with the same cell.
        const left = next.findIndex((item) => item[2] === -dy && item[3] === dx);
        [x, y, dx, dy] = next.splice(left === -1 ? 0 : left, 1)[0];
      }
      (signedArea(ring) > 0 ? outers : holes).push(ring);
    }
  }
  const degrees = (ring) => [...ring, ring[0]].map(([x, y]) => [Math.max(-180, Math.min(180, x - 0.5)), Math.max(-90, Math.min(90, y - 0.5))]);
  const polygons = outers.map((outer) => ({ outer, area: signedArea(outer), holes: [] }));
  for (const hole of holes) {
    const [x, y] = hole[0];
    // A point just beside the corner, so a shared corner cannot decide it.
    const owner = polygons.filter(({ outer }) => [[0.25, 0.25], [-0.25, 0.25], [0.25, -0.25], [-0.25, -0.25]].some(([a, b]) => inside([x + a, y + b], hole) && inside([x + a, y + b], outer)))
      .sort((a, b) => a.area - b.area)[0];
    owner?.holes.push(hole);
  }
  return polygons.map(({ outer, holes: inner }) => [degrees(outer), ...inner.map(degrees)]);
}
