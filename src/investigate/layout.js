// Where the nodes of a link graph go: a force layout, written here (no library) and the same every time
// for a given graph. It imports nothing, so the profile pages and the Worker can load it alone.

/** Small seeded generator, so the same graph always gets the same layout. */
function seeded(seed) {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13; state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5; state >>>= 0;
    return state / 4294967296;
  };
}
function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * Force layout: repulsion between all pairs, springs on links, a pull to the centre, and cooling.
 * O(n²) per step, fine for 200 nodes. `spread` is the wanted distance between linked nodes. `start` holds
 * earlier positions: those nodes begin there and move little, and new ones begin beside the node they came
 * `from`. Returns Map(id -> { x, y }) inside [0, width] x [0, height].
 */
export function forceLayout(graph, { width = 600, height = 420, iterations = 220, spread = 48, start = null } = {}) {
  const { nodes, links } = graph;
  const positions = new Map();
  if (!nodes.length) return positions;
  const random = seeded(hash(nodes.map((n) => n.id).join(',')));
  const n = nodes.length;
  const index = new Map(nodes.map((node, i) => [node.id, i]));
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  const radius = Math.min(width, height) * 0.4;
  for (let i = 0; i < n; i += 1) {
    const angle = 2 * Math.PI * random();
    const r = radius * Math.sqrt(random());
    x[i] = width / 2 + r * Math.cos(angle);
    y[i] = height / 2 + r * Math.sin(angle);
    const known = start?.get(nodes[i].id);
    const beside = known ? null : start?.get(nodes[i].from);
    if (known) { x[i] = known.x; y[i] = known.y; }
    if (beside) { x[i] = beside.x + 40 * Math.cos(angle); y[i] = beside.y + 40 * Math.sin(angle); }
  }
  const edges = links.map((link) => [index.get(link.source), index.get(link.target)]).filter(([a, b]) => a !== undefined && b !== undefined);
  const k = Math.min(spread, Math.sqrt((width * height) / n) * 0.6);
  const far = (3 * k) ** 2;
  let temperature = Math.min(width, height) / (start?.size ? 24 : 8);
  const cool = temperature / (iterations + 1);
  const dx = new Float64Array(n);
  const dy = new Float64Array(n);
  for (let step = 0; step < iterations; step += 1) {
    dx.fill(0);
    dy.fill(0);
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        let ex = x[i] - x[j];
        let ey = y[i] - y[j];
        let d2 = ex * ex + ey * ey;
        if (d2 < 0.01) { ex = random() - 0.5; ey = random() - 0.5; d2 = 0.01; }
        // No push between far nodes, so separate clusters drift together instead of to the edges.
        if (d2 > far) continue;
        const force = (k * k) / d2;
        dx[i] += ex * force; dy[i] += ey * force;
        dx[j] -= ex * force; dy[j] -= ey * force;
      }
    }
    for (const [a, b] of edges) {
      const ex = x[a] - x[b];
      const ey = y[a] - y[b];
      const d = Math.sqrt(ex * ex + ey * ey) || 0.01;
      const force = d / k;
      dx[a] -= ex * force; dy[a] -= ey * force;
      dx[b] += ex * force; dy[b] += ey * force;
    }
    for (let i = 0; i < n; i += 1) {
      // Gravity keeps loose nodes off the edges, where their labels would be cut.
      dx[i] += (width / 2 - x[i]) * 0.08;
      dy[i] += (height / 2 - y[i]) * 0.08;
      const d = Math.sqrt(dx[i] * dx[i] + dy[i] * dy[i]) || 1;
      const move = Math.min(d, temperature);
      x[i] = Math.min(width - 90, Math.max(16, x[i] + (dx[i] / d) * move));
      y[i] = Math.min(height - 16, Math.max(16, y[i] + (dy[i] / d) * move));
    }
    temperature = Math.max(0.5, temperature - cool);
  }
  nodes.forEach((node, i) => positions.set(node.id, { x: Math.round(x[i] * 10) / 10, y: Math.round(y[i] * 10) / 10 }));
  return positions;
}
