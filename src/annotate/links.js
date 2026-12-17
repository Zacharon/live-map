// Links between annotations (ship → port → company) as a small graph.
// Neighbourhood selection reuses neighborhood() from
// src/intelligence/knowledge-graph.js, so the same hop and size budgets apply.
// Links are the person's own assertions, not evidence; the view says so.

import {neighborhood, isGeographicNode} from '../intelligence/knowledge-graph.js';

export function anchorOf(feature) {
  const g = feature?.geometry;
  if (!g) return null;
  if (g.type === 'Point') return g.coordinates;
  const coords = g.type === 'LineString' ? g.coordinates : g.coordinates[0].slice(0, -1);
  if (!coords.length) return null;
  // Mean of unit vectors, so a shape across the antimeridian anchors on it.
  let x = 0, y = 0, z = 0;
  for (const [lon, lat] of coords) {
    const p = lat * Math.PI / 180, l = lon * Math.PI / 180;
    x += Math.cos(p) * Math.cos(l); y += Math.cos(p) * Math.sin(l); z += Math.sin(p);
  }
  return [Math.atan2(y, x) * 180 / Math.PI, Math.atan2(z, Math.hypot(x, y)) * 180 / Math.PI];
}

export function graphNodes(board) {
  return board.features.map((f) => {
    const anchor = anchorOf(f);
    const node = {id: f.id, title: f.properties.name || f.properties.kind, kind: f.properties.kind, lat: anchor?.[1], lon: anchor?.[0]};
    return {...node, geographic: isGeographicNode(node)};
  });
}

export function graphEdges(board) {
  return board.links.map((l) => ({id: l.id, fromId: l.fromId, toId: l.toId, label: l.label}));
}

/** Bounded neighbourhood around one annotation, or everything (bounded) without a selection. */
export function linkNeighborhood(board, selectedId) {
  const nodes = graphNodes(board);
  const edges = graphEdges(board);
  if (selectedId && nodes.some((n) => n.id === selectedId)) {
    const n = neighborhood({selectedId, nodes, edges});
    return {nodes: [...n.nodes, ...n.abstractNodes], edges: n.edges, truncated: n.truncated, selectedId};
  }
  const linked = new Set(edges.flatMap((e) => [e.fromId, e.toId]));
  const list = nodes.filter((n) => linked.has(n.id)).slice(0, 48);
  const ids = new Set(list.map((n) => n.id));
  return {nodes: list, edges: edges.filter((e) => ids.has(e.fromId) && ids.has(e.toId)).slice(0, 80), truncated: list.length < linked.size, selectedId: null};
}

/** Radial layout: selection in the centre, others on a ring. Pure, for tests and SVG. */
export function layout(graph, size = 260) {
  const c = size / 2;
  const others = graph.nodes.filter((n) => n.id !== graph.selectedId);
  const r = size * 0.38;
  const points = new Map();
  if (graph.selectedId) points.set(graph.selectedId, [c, c]);
  others.forEach((n, i) => {
    const a = (i / Math.max(1, others.length)) * 2 * Math.PI - Math.PI / 2;
    points.set(n.id, [c + r * Math.cos(a), c + r * Math.sin(a)]);
  });
  return points;
}

const NS = 'http://www.w3.org/2000/svg';
function svgEl(name, attrs) {
  const node = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

export function renderLinkGraph(graph, {size = 260, onSelect} = {}) {
  const svg = svgEl('svg', {viewBox: `0 0 ${size} ${size}`, class: 'lm-annotate-graph', role: 'group', 'aria-label': `Link graph, ${graph.nodes.length} annotations and ${graph.edges.length} links`});
  const pts = layout(graph, size);
  for (const e of graph.edges) {
    const a = pts.get(e.fromId), b = pts.get(e.toId);
    if (!a || !b) continue;
    svg.append(svgEl('line', {x1: a[0], y1: a[1], x2: b[0], y2: b[1], class: 'lm-annotate-graph-edge'}));
    const label = svgEl('text', {x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 - 3, class: 'lm-annotate-graph-edge-label', 'text-anchor': 'middle'});
    label.textContent = e.label;
    svg.append(label);
  }
  for (const n of graph.nodes) {
    const [x, y] = pts.get(n.id);
    const g = svgEl('g', {class: `lm-annotate-graph-node${n.id === graph.selectedId ? ' lm-active' : ''}`, tabindex: 0, role: 'button', 'aria-label': `${n.title} (${n.kind})`});
    g.append(svgEl(n.kind === 'entity' ? 'rect' : 'circle', n.kind === 'entity' ? {x: x - 6, y: y - 6, width: 12, height: 12} : {cx: x, cy: y, r: 6}));
    const t = svgEl('text', {x, y: y + 18, 'text-anchor': 'middle'});
    t.textContent = String(n.title).slice(0, 24);
    g.append(t);
    g.addEventListener('click', () => onSelect?.(n.id));
    g.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); onSelect?.(n.id); } });
    svg.append(g);
  }
  return svg;
}
