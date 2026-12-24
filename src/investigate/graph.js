// Link graph for a selection. Automatic links come only from facts in the data, and each carries
// the reason it exists:
//   same-record  two items point at the same source record (same URL or provider id)
//   entity       an item names a party or operator, exactly as published; the name is its own node
//   near         two items are within X km and Y hours, both placed within about 25 km
// People add their own nodes and links; those are marked origin 'user' and are not evidence.
// The force layout is written here (no library) and is deterministic for a given graph.
import { isGenericName } from './items.js';

export const LINK_TYPES = Object.freeze({
  'same-record': 'Same source record',
  entity: 'Same name as published',
  near: 'Near in place and time',
  user: 'Your link',
});
export const LIMITS = Object.freeze({ nodes: 200, links: 600, nearPerNode: 4, userNodes: 100, userLinks: 300, label: 120 });
const EARTH_KM = 6371.0088;

export function distanceKm(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

const hoursApart = (a, b) => {
  const aEnd = a.timeEnd ?? a.time;
  const bEnd = b.timeEnd ?? b.time;
  if (aEnd >= b.time && bEnd >= a.time) return 0;
  return Math.min(Math.abs(a.time - bEnd), Math.abs(b.time - aEnd)) / 3600e3;
};
const round1 = (value) => Math.round(value * 10) / 10;
const entityId = (name) => `entity:${name.toLowerCase()}`;
const placedClosely = (item) => item.lat != null && item.time != null && !item.precision?.approximate;

/**
 * items: selected items (already filtered). user: { nodes: [{ id, label, note }], links: [{ id, from, to, label }] }.
 * Returns { nodes, links, truncated, skipped } with plain objects ready for layout and for a case file.
 */
export function buildGraph(items, { km = 25, hours = 24, user = { nodes: [], links: [] }, maxNodes = LIMITS.nodes } = {}) {
  const truncated = items.length > maxNodes;
  // When items alone would fill the graph, keep room for the names that tie them together.
  const chosen = items.slice(0, truncated ? maxNodes - Math.min(40, Math.floor(maxNodes / 5)) : maxNodes);
  const nodes = chosen.map((item) => ({ id: item.uid, label: item.title, kind: item.kind, origin: 'data', approximate: Boolean(item.precision?.approximate) }));
  const ids = new Set(nodes.map((node) => node.id));
  const links = [];
  const linkKeys = new Set();
  const addLink = (source, target, type, reason, origin = 'data') => {
    const key = [source, target].sort().join('|') + `|${type}`;
    if (source === target || linkKeys.has(key) || links.length >= LIMITS.links) return;
    linkKeys.add(key);
    links.push({ id: `l${links.length + 1}`, source, target, type, reason, origin });
  };

  // Same source record.
  const byRecord = new Map();
  for (const item of chosen) {
    if (!item.sourceKey) continue;
    if (!byRecord.has(item.sourceKey)) byRecord.set(item.sourceKey, []);
    byRecord.get(item.sourceKey).push(item);
  }
  for (const [key, group] of byRecord) {
    for (let i = 1; i < group.length; i += 1) addLink(group[0].uid, group[i].uid, 'same-record', `Both cite the same source record: ${key.slice(0, 100)}`);
  }

  // Named entities, as published. Only names that tie two or more items together become nodes.
  const byName = new Map();
  for (const item of chosen) {
    for (const entity of item.entities || []) {
      const name = String(entity.name || '').trim();
      if (!name || isGenericName(name)) continue;
      const key = name.toLowerCase();
      if (!byName.has(key)) byName.set(key, { name, roles: new Set(), items: [] });
      byName.get(key).roles.add(entity.role);
      byName.get(key).items.push(item);
    }
  }
  const shared = [...byName.values()].filter((entry) => new Set(entry.items.map((i) => i.uid)).size >= 2).sort((a, b) => b.items.length - a.items.length);
  for (const entry of shared) {
    if (nodes.length >= maxNodes) break;
    const id = entityId(entry.name);
    nodes.push({ id, label: entry.name, kind: 'entity', origin: 'data', approximate: false });
    ids.add(id);
    for (const item of entry.items) addLink(item.uid, id, 'entity', `${[...entry.roles].join(', ')}: "${entry.name}"`);
  }

  // Near in place and time. Approximate places are left out: their mark is not where the event was.
  const placed = chosen.filter(placedClosely);
  const skipped = chosen.filter((item) => item.lat != null && item.time != null && item.precision?.approximate).length;
  for (const item of placed) {
    const near = [];
    for (const other of placed) {
      if (other === item) continue;
      const h = hoursApart(item, other);
      if (h > hours) continue;
      const d = distanceKm(item, other);
      if (d <= km) near.push({ other, d, h });
    }
    near.sort((a, b) => a.d - b.d || a.h - b.h);
    for (const { other, d, h } of near.slice(0, LIMITS.nearPerNode)) {
      addLink(item.uid, other.uid, 'near', `${round1(d)} km and ${round1(h)} h apart (limits ${km} km, ${hours} h; both placed within 25 km)`);
    }
  }

  // The person's own nodes and links.
  for (const node of (user.nodes || []).slice(0, LIMITS.userNodes)) {
    if (ids.has(node.id)) continue;
    nodes.push({ id: node.id, label: String(node.label || 'Note').slice(0, LIMITS.label), kind: 'user', origin: 'user', note: node.note || '', approximate: false });
    ids.add(node.id);
  }
  for (const link of (user.links || []).slice(0, LIMITS.userLinks)) {
    if (!ids.has(link.from) || !ids.has(link.to) || link.from === link.to) continue;
    links.push({ id: link.id, source: link.from, target: link.to, type: 'user', reason: `Your link: ${String(link.label || 'related').slice(0, LIMITS.label)}`, origin: 'user' });
  }
  return { nodes, links, truncated, skipped, limitReached: links.length >= LIMITS.links };
}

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

/** Links touching one node, for the list view and the detail of a selection. */
export function neighbours(graph, id) {
  return graph.links.filter((link) => link.source === id || link.target === id)
    .map((link) => ({ link, other: link.source === id ? link.target : link.source }));
}
