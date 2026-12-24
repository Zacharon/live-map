// What a country, an organisation, a person in office or a report is linked to, and why. Pure: no DOM,
// no network. The link map on the profile pages and the MCP server both read it.
// Every link comes from the country pack or from a report's position, and carries its reason.
import { forceLayout } from '../investigate/layout.js';
import { distanceText, sortReports } from '../ui/near-model.js';
import { AROUND_KM, around, countByCountry } from './profile-model.js';

/** What one step adds, so a picture stays readable, and what a picture holds in all. */
export const STEP = 12;
export const MOST = 60;
const REPORTS = 5;
const ROLES = { state: 'Head of state', government: 'Head of government' };

const split = (id) => { const at = id.indexOf(':'); return [id.slice(0, at), id.slice(at + 1)]; };

/** A name for a node, or null when nothing here has that id. */
export function nodeOf(id, { pack, rows }) {
  const [type, key] = split(id);
  if (type === 'country' && Object.hasOwn(pack.countries, key)) return { id, type, label: pack.countries[key].name };
  if (type === 'org' && Object.hasOwn(pack.organisations, key)) return { id, type, label: pack.organisations[key].name };
  if (type === 'person' && Object.hasOwn(pack.people, key)) return { id, type, label: pack.people[key].name };
  const row = type === 'event' && rows.find((one) => one.id === key);
  return row ? { id, type, label: row.short, row } : null;
}

/** Everything linked to `id`, most useful first: [{ to, reason }]. */
export function linksOf(id, { pack, rows }) {
  const [type, key] = split(id);
  const name = (code) => pack.countries[code]?.name || code;
  const out = [];
  if (type === 'country') {
    const country = Object.hasOwn(pack.countries, key) ? pack.countries[key] : null;
    if (!country) return [];
    for (const office of country.offices) out.push({ to: `person:${office.person}`, reason: `${ROLES[office.role]} of ${country.name}` });
    for (const row of sortReports(rows.filter((one) => one.country === key)).slice(0, REPORTS)) out.push({ to: `event:${row.id}`, reason: `Reported in ${country.name}` });
    const counts = countByCountry(rows);
    for (const code of [...country.neighbours].sort((a, b) => (counts.get(b) || 0) - (counts.get(a) || 0))) out.push({ to: `country:${code}`, reason: `${country.name} and ${name(code)} share a border` });
    for (const org of country.organisations) out.push({ to: `org:${org}`, reason: `${country.name} is a member` });
  } else if (type === 'org') {
    const counts = countByCountry(rows);
    for (const code of [...(pack.organisations[key]?.members || [])].sort((a, b) => (counts.get(b) || 0) - (counts.get(a) || 0) || name(a).localeCompare(name(b)))) out.push({ to: `country:${code}`, reason: `${name(code)} is a member` });
  } else if (type === 'person') {
    for (const office of pack.people[key]?.offices || []) out.push({ to: `country:${office.country}`, reason: `${ROLES[office.role]} of ${name(office.country)}` });
  } else if (type === 'event') {
    const row = rows.find((one) => one.id === key);
    if (!row) return [];
    if (row.country) out.push({ to: `country:${row.country}`, reason: `Reported in ${name(row.country)}` });
    if (Number.isFinite(row.lat)) for (const other of around(rows, row).slice(0, REPORTS)) out.push({ to: `event:${other.id}`, reason: `${distanceText(other.distanceKm)} apart. Close is not cause` });
  }
  const seen = new Set();
  return out.filter((link) => !seen.has(link.to) && seen.add(link.to) && nodeOf(link.to, { pack, rows }));
}

/** A picture with one thing in it. */
export const startGraph = (id, data) => { const node = nodeOf(id, data); return { nodes: node ? [node] : [], links: [], open: [], left: 0 }; };

/**
 * The same picture with the links of `id` added, up to STEP new things. `left` says how many more there are,
 * so opening the same thing again brings the next ones. Links between things already shown are drawn too.
 */
export function expand(graph, id, data) {
  const nodes = [...graph.nodes];
  const shown = new Set(nodes.map((node) => node.id));
  const missing = linksOf(id, data).filter((link) => !shown.has(link.to));
  const room = Math.max(0, Math.min(STEP, MOST - nodes.length));
  for (const link of missing.slice(0, room)) { nodes.push({ ...nodeOf(link.to, data), from: id }); shown.add(link.to); }
  const links = new Map();
  for (const node of nodes) {
    for (const link of linksOf(node.id, data)) {
      const pair = [node.id, link.to].sort().join('|');
      if (shown.has(link.to) && !links.has(pair)) links.set(pair, { id: pair, source: node.id, target: link.to, reason: link.reason });
    }
  }
  return { nodes, links: [...links.values()], open: [...new Set([...graph.open, id])], left: Math.max(0, missing.length - room), full: nodes.length >= MOST };
}

/**
 * Where each thing goes in a box of this size. Only the line that brought a thing in pulls on it, so what
 * was opened from one place stays together, and the picture is then stretched to use the box.
 */
export function place(graph, { width, height, start = null }) {
  const tree = graph.nodes.filter((node) => node.from).map((node) => ({ source: node.from, target: node.id }));
  const at = forceLayout({ nodes: graph.nodes, links: tree }, { width, height, spread: Math.min(110, Math.sqrt((width * height) / Math.max(4, graph.nodes.length)) * 0.8), start });
  const fit = (axis, from, to) => {
    const all = [...at.values()].map((point) => point[axis]);
    const [low, high] = [Math.min(...all), Math.max(...all)];
    const scale = high > low ? Math.min(1.8, (to - from) / (high - low)) : 1;
    return (value) => Math.round((from + to) / 2 + (value - (low + high) / 2) * scale);
  };
  const [x, y] = [fit('x', 64, width - 64), fit('y', 60, height - 40)];
  return new Map([...at].map(([id, point]) => [id, { x: x(point.x), y: y(point.y) }]));
}

/** The names that fit without covering each other. `order` lists ids, most important first. */
export function namesThatFit(order, at, widthOf) {
  const taken = [];
  const fits = new Set();
  for (const id of order) {
    const { x, y } = at.get(id);
    const half = widthOf(id) / 2;
    const box = [x - half - 3, y + 11, x + half + 3, y + 29];
    const hits = ([a, b, c, d]) => box[0] < c && box[2] > a && box[1] < d && box[3] > b;
    const marks = [...at].some(([other, point]) => other !== id && hits([point.x - 9, point.y - 9, point.x + 9, point.y + 9]));
    if (taken.some(hits) || (marks && taken.length)) continue;
    taken.push(box);
    fits.add(id);
  }
  return fits;
}

/** AROUND_KM is how far two reports may be apart to be linked. */
export const LINK_RULES = `Links come from the country pack (borders, memberships, offices) and from position: a report inside a border, and reports within ${distanceText(AROUND_KM)} of each other. Being linked does not mean one caused the other.`;
