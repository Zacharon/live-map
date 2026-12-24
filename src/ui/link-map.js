// The link map on a profile page: the thing the page is about, and what it is linked to. Pressing
// something adds its own links. The same links are in a list under the picture.
import { kindOf } from '../map/report-symbols.js';
import { LINK_RULES, expand, linksOf, namesThatFit, nodeOf, place, startGraph } from '../profiles/links.js';
import { make } from './report-list.js';

const NS = 'http://www.w3.org/2000/svg';
const shape = (tag, attributes, ...children) => {
  const node = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  node.append(...children);
  return node;
};
const TYPES = { country: 'Country or territory', org: 'Organisation', person: 'Holds public office', event: 'Report' };
const short = (text) => (text.length > 30 ? `${text.slice(0, 29)}…` : text);

function mark(node) {
  if (node.type === 'org') return shape('rect', { x: -8, y: -8, width: 16, height: 16 });
  if (node.type === 'person') return shape('path', { d: 'M0-10 10 0 0 10-10 0z' });
  if (node.type === 'country') return shape('circle', { r: 9 });
  const kind = kindOf(node.row.kind);
  return shape('path', { d: kind.path, transform: 'translate(-10 -10) scale(1.25)', class: kind.line ? 'is-line' : '', 'data-severity': node.row.severity });
}

/** @param {{box:HTMLElement, href:(id:string)=>string}} options `href` gives the page of a thing */
export function createLinkMap({ box, href }) {
  const picture = shape('svg', { class: 'link-picture', role: 'group', 'aria-label': 'Links. Press something to add its own links. The same links are in the list below.' });
  const about = make('div', { className: 'link-about', role: 'status' });
  const list = make('ul', { className: 'link-list' });
  const again = make('button', { type: 'button', text: 'Start again' });
  box.replaceChildren(picture, make('div', { className: 'link-side' }, about, make('details', {}, make('summary', { text: 'Links as a list' }), list), make('p', { className: 'near-small', text: `Lines show how each thing was added, and every link of the one you pressed. The list has them all. ${LINK_RULES}` }), again));
  let root = '', data = null, graph = startGraph('', { pack: { countries: {}, organisations: {}, people: {} }, rows: [] }), at = new Map(), picked = '';

  function layout() {
    const { clientWidth: width, clientHeight: height } = picture;
    if (!width || !height) return;
    picture.setAttribute('viewBox', `0 0 ${width} ${height}`);
    at = place(graph, { width, height, start: at });
  }

  function describe() {
    const node = graph.nodes.find((one) => one.id === picked);
    if (!node) { about.replaceChildren(); return; }
    const mine = graph.links.filter((link) => link.source === picked || link.target === picked);
    const total = linksOf(picked, data).length;
    const left = total - linksOf(picked, data).filter((link) => graph.nodes.some((one) => one.id === link.to)).length;
    about.replaceChildren(
      make('p', { className: 'profile-kind', text: TYPES[node.type] }), make('strong', { text: node.label }),
      make('p', { text: `${mine.length} ${mine.length === 1 ? 'link' : 'links'} shown.${left ? graph.full ? ' The picture is full. Start again from one of these to go on.' : ` ${left} more: press it again.` : ''}` }),
      ...(picked === root ? [] : [make('a', { href: href(picked), text: 'Open its page' })]));
  }

  function draw() {
    const names = new Map(graph.nodes.map((node) => [node.id, node.label]));
    const cameFrom = new Set(graph.nodes.map((node) => [node.id, node.from].sort().join('|')));
    const touches = (link) => link.source === picked || link.target === picked;
    const linked = new Set(graph.links.filter(touches).flatMap((link) => [link.source, link.target]));
    const weight = (id) => (id === picked ? 0 : id === root ? 1 : graph.open.includes(id) ? 2 : linked.has(id) ? 3 : 4);
    const order = [...names.keys()].filter((id) => at.has(id)).sort((a, b) => weight(a) - weight(b));
    const named = namesThatFit(order, at, (id) => short(names.get(id)).length * 7.2);
    // Every link between everything shown is a tangle. The list has them all.
    const lines = graph.links.filter((link) => touches(link) || cameFrom.has(link.id)).map((link) => {
      const [a, b] = [at.get(link.source), at.get(link.target)];
      const line = shape('line', { x1: a?.x ?? 0, y1: a?.y ?? 0, x2: b?.x ?? 0, y2: b?.y ?? 0, class: touches(link) ? 'is-near' : '' });
      const title = shape('title', {});
      title.textContent = link.reason;
      line.append(title);
      return line;
    });
    const nodes = graph.nodes.map((node) => {
      const { x, y } = at.get(node.id) || { x: 0, y: 0 };
      const label = shape('text', { y: 24, 'text-anchor': 'middle' });
      label.textContent = short(node.label);
      const group = shape('g', { class: `link-node is-${node.type}${node.id === picked ? ' is-picked' : ''}${graph.open.includes(node.id) ? ' is-open' : ''}${named.has(node.id) ? '' : ' is-unnamed'}`, transform: `translate(${x} ${y})`, tabindex: 0, role: 'button', 'data-id': node.id, 'aria-label': `${node.label}, ${TYPES[node.type].toLowerCase()}. Add its links` },
        shape('circle', { r: 20, class: 'link-hit' }), mark(node), label);
      group.addEventListener('click', () => press(node.id));
      group.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); press(node.id); } });
      return group;
    });
    picture.replaceChildren(...lines, ...nodes);
    list.replaceChildren(...graph.links.map((link) => make('li', {}, make('a', { href: href(link.source), text: names.get(link.source) }), ' and ', make('a', { href: href(link.target), text: names.get(link.target) }), make('span', { text: link.reason }))));
    again.hidden = graph.open.length < 2;
    describe();
  }

  function press(id) {
    const focused = picture.contains(document.activeElement);
    picked = id;
    graph = expand(graph, id, data);
    layout();
    draw();
    if (focused) [...picture.querySelectorAll('.link-node')].find((node) => node.dataset.id === id)?.focus();
  }

  function restart() { graph = startGraph(root, data); at = new Map(); press(root); }
  again.addEventListener('click', restart);
  new ResizeObserver(() => { if (data && graph.nodes.length) { layout(); draw(); } }).observe(picture);

  return {
    /** Shows `id`. New facts or reports for the same thing keep what was opened. */
    show(id, next) {
      const opened = id === root ? graph.open : [];
      data = next;
      root = id;
      if (!nodeOf(id, data)) return false;
      graph = startGraph(id, data);
      for (const one of opened.length ? opened : [id]) if (nodeOf(one, data)) graph = expand(graph, one, data);
      if (!graph.nodes.some((node) => node.id === picked)) picked = id;
      layout();
      draw();
      return true;
    },
  };
}
