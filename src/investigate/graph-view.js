// Link graph view: SVG with pan (drag) and zoom (wheel or buttons), keyboard moves between nodes
// with a roving focus, and a list of the same nodes and links for screen readers and small screens.
import { LINK_TYPES, neighbours } from './graph.js';
import { h, svg, clear } from './dom.js';

const WIDTH = 600;
const HEIGHT = 420;
const SHAPE = { report: 'circle', contact: 'diamond', feature: 'square', conflict: 'triangle', entity: 'hexagon', user: 'star' };

function marker(kind, x, y, r) {
  switch (SHAPE[kind]) {
    case 'square': return svg('rect', { x: x - r, y: y - r, width: 2 * r, height: 2 * r });
    case 'diamond': return svg('polygon', { points: `${x},${y - r * 1.2} ${x + r * 1.2},${y} ${x},${y + r * 1.2} ${x - r * 1.2},${y}` });
    case 'triangle': return svg('polygon', { points: `${x},${y - r * 1.2} ${x + r * 1.1},${y + r * 0.8} ${x - r * 1.1},${y + r * 0.8}` });
    case 'hexagon': return svg('polygon', { points: Array.from({ length: 6 }, (_, i) => `${x + r * 1.15 * Math.cos((i * Math.PI) / 3)},${y + r * 1.15 * Math.sin((i * Math.PI) / 3)}`).join(' ') });
    case 'star': return svg('polygon', { points: Array.from({ length: 10 }, (_, i) => { const rr = i % 2 ? r * 0.5 : r * 1.3; const a = -Math.PI / 2 + (i * Math.PI) / 5; return `${x + rr * Math.cos(a)},${y + rr * Math.sin(a)}`; }).join(' ') });
    default: return svg('circle', { cx: x, cy: y, r });
  }
}

export const KIND_NAMES = { report: 'Report', contact: 'Contact', feature: 'Map feature', conflict: 'Conflict event', entity: 'Name as published', user: 'Your note' };

export function createGraphView({ onSelect }) {
  let graph = { nodes: [], links: [] };
  let positions = new Map();
  let selected = null;
  let focusId = null;
  let view = { x: 0, y: 0, k: 1 };
  let drag = null;

  const canvas = svg('svg', { class: 'lm-inv-graph', viewBox: `0 0 ${WIDTH} ${HEIGHT}`, role: 'group', 'aria-label': 'Link graph. Tab to a node, then use the arrow keys; Enter selects.' });
  const world = svg('g');
  canvas.append(world);
  const zoomIn = h('button', { type: 'button', 'aria-label': 'Zoom in on the graph', onclick: () => zoom(1.25) }, '+');
  const zoomOut = h('button', { type: 'button', 'aria-label': 'Zoom out of the graph', onclick: () => zoom(0.8) }, '−');
  const reset = h('button', { type: 'button', onclick: () => { view = { x: 0, y: 0, k: 1 }; transform(); } }, 'Fit');
  const legend = h('p', { class: 'lm-inv-note' }, 'Shapes: circle report, diamond contact, square map feature, triangle conflict event, hexagon name as published, star your note. Dashed lines are your links; a faded node has an approximate place.');
  const list = h('ol', { class: 'lm-inv-graph-list' });
  const listBox = h('details', { class: 'lm-inv-graph-listbox' }, h('summary', {}, 'Graph as a list'), list);
  const element = h('div', { class: 'lm-inv-graphbox' }, h('div', { class: 'lm-inv-row' }, zoomIn, zoomOut, reset), canvas, legend, listBox);

  function transform() {
    world.setAttribute('transform', `translate(${view.x} ${view.y}) scale(${view.k})`);
  }
  function zoom(factor, cx = WIDTH / 2, cy = HEIGHT / 2) {
    const k = Math.min(6, Math.max(0.3, view.k * factor));
    view = { k, x: cx - ((cx - view.x) * k) / view.k, y: cy - ((cy - view.y) * k) / view.k };
    transform();
  }
  const local = (event) => {
    const box = canvas.getBoundingClientRect();
    return { x: ((event.clientX - box.left) / (box.width || 1)) * WIDTH, y: ((event.clientY - box.top) / (box.height || 1)) * HEIGHT };
  };
  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    const p = local(event);
    zoom(event.deltaY < 0 ? 1.15 : 0.87, p.x, p.y);
  }, { passive: false });
  canvas.addEventListener('pointerdown', (event) => {
    if (event.target.closest?.('.lm-inv-node')) return;
    drag = { start: local(event), view: { ...view } };
    canvas.setPointerCapture?.(event.pointerId);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const p = local(event);
    view = { ...drag.view, x: drag.view.x + p.x - drag.start.x, y: drag.view.y + p.y - drag.start.y };
    transform();
  });
  const stop = () => { drag = null; };
  canvas.addEventListener('pointerup', stop);
  canvas.addEventListener('pointercancel', stop);

  function nodeLabel(node) {
    const count = neighbours(graph, node.id).length;
    return `${KIND_NAMES[node.kind] || node.kind}: ${node.label}. ${count} link${count === 1 ? '' : 's'}${node.approximate ? '. Approximate place' : ''}.`;
  }

  function moveFocus(step) {
    if (!graph.nodes.length) return;
    const index = Math.max(0, graph.nodes.findIndex((node) => node.id === focusId));
    focusId = graph.nodes[(index + step + graph.nodes.length) % graph.nodes.length].id;
    draw();
    world.querySelector(`[data-id="${CSS.escape(focusId)}"]`)?.focus();
  }

  function draw() {
    clear(world);
    if (!focusId || !graph.nodes.some((node) => node.id === focusId)) focusId = selected && graph.nodes.some((n) => n.id === selected) ? selected : graph.nodes[0]?.id ?? null;
    const near = new Set(selected ? neighbours(graph, selected).map((entry) => entry.other) : []);
    for (const link of graph.links) {
      const a = positions.get(link.source);
      const b = positions.get(link.target);
      if (!a || !b) continue;
      const active = selected && (link.source === selected || link.target === selected);
      const line = svg('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: `lm-inv-link lm-inv-link-${link.type}${active ? ' is-active' : ''}` });
      line.append(svg('title', {}, link.reason));
      world.append(line);
    }
    for (const node of graph.nodes) {
      const p = positions.get(node.id);
      if (!p) continue;
      const g = svg('g', {
        class: `lm-inv-node lm-inv-kind-${node.kind}${node.id === selected ? ' is-selected' : ''}${near.has(node.id) ? ' is-near' : ''}${node.approximate ? ' is-approximate' : ''}`,
        tabindex: node.id === focusId ? '0' : '-1', role: 'button', 'data-id': node.id, 'aria-pressed': node.id === selected ? 'true' : 'false', 'aria-label': nodeLabel(node),
      });
      g.append(marker(node.kind, p.x, p.y, node.kind === 'entity' ? 7 : 6));
      // Labels only where they stay readable: the selection, its neighbours, names and small graphs.
      if (graph.nodes.length <= 40 || node.id === selected || near.has(node.id) || node.kind === 'entity' || node.kind === 'user') {
        const text = svg('text', { x: p.x + 9, y: p.y + 4 });
        text.textContent = node.label.length > 28 ? `${node.label.slice(0, 27)}…` : node.label;
        g.append(text);
      }
      g.addEventListener('click', () => onSelect(node.id));
      g.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect(node.id); }
        else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') { event.preventDefault(); moveFocus(1); }
        else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') { event.preventDefault(); moveFocus(-1); }
        else if (event.key === 'Home') { event.preventDefault(); focusId = graph.nodes[0]?.id; moveFocus(0); }
      });
      world.append(g);
    }
    drawList();
  }

  function drawList() {
    clear(list);
    const byId = new Map(graph.nodes.map((node) => [node.id, node]));
    for (const node of graph.nodes) {
      const links = neighbours(graph, node.id);
      const item = h('li', {},
        h('button', { type: 'button', class: 'lm-inv-linkbutton', 'aria-pressed': node.id === selected ? 'true' : 'false', onclick: () => onSelect(node.id) }, `${KIND_NAMES[node.kind] || node.kind}: ${node.label}`),
        links.length ? h('ul', {}, links.slice(0, 20).map(({ link, other }) => h('li', {}, `${LINK_TYPES[link.type]} → ${byId.get(other)?.label || other}. ${link.reason}`))) : h('span', { class: 'lm-inv-note' }, ' No links.'));
      list.append(item);
    }
  }

  return {
    element,
    render(next, nextPositions, selectedId) {
      graph = next;
      positions = nextPositions;
      selected = selectedId;
      draw();
    },
    select(id) {
      // Redrawing replaces the nodes; keep keyboard focus on the chosen one.
      const hadFocus = canvas.contains(globalThis.document?.activeElement);
      selected = id;
      focusId = id;
      draw();
      if (hadFocus) world.querySelector(`[data-id="${CSS.escape(id)}"]`)?.focus();
    },
  };
}
