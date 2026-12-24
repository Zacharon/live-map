// Link graph for a selection. Automatic links come only from facts in the data, and each carries
// the reason it exists:
//   same-record  two items point at the same source record (same URL or provider id)
//   entity       an item names a party or operator, exactly as published; the name is its own node
//   near         two items are within X km and Y hours, both placed within about 25 km
// People add their own nodes and links; those are marked origin 'user' and are not evidence.
// layout.js decides where the nodes go.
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

/** Links touching one node, for the list view and the detail of a selection. */
export function neighbours(graph, id) {
  return graph.links.filter((link) => link.source === id || link.target === id)
    .map((link) => ({ link, other: link.source === id ? link.target : link.source }));
}
