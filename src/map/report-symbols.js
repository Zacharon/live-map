// One symbol per kind of report, drawn from the same outline on the globe, the map and in the lists.
// Outlines sit in a 16 by 16 box, so a canvas can use them as Path2D and a page as inline SVG.
const BURST = 'M8 1l1.6 4.2L14 4l-2.6 3.8L15 11l-4.4-.2L8 15l-2.6-4.2L1 11l3.6-3.2L2 4l4.4 1.2z';

export const KINDS = Object.freeze([
  { id: 'earthquake', label: 'Earthquakes', one: 'Earthquake', path: 'M1 8h3l1.5-4 2.5 9 2.5-10L12 8h3', line: true },
  { id: 'storm', label: 'Storms', one: 'Storm', path: 'M8 5.2a2.8 2.8 0 1 1 0 5.6 2.8 2.8 0 0 1 0-5.6zM5.2 8C5.2 4.6 7.6 2 11.6 1.8M10.8 8c0 3.4-2.4 6-6.4 6.2', line: true },
  { id: 'wildfire', label: 'Fires', one: 'Fire', path: 'M8.6 1c.4 2.6 3.9 4.3 3.9 8.1A4.5 4.5 0 0 1 8 13.9a4.5 4.5 0 0 1-4.5-4.6c0-2 1-3.2 2-4.2.1 1.3.6 2 1.3 2.3C6.5 5 7.1 2.7 8.6 1z' },
  { id: 'volcano', label: 'Volcanoes', one: 'Volcano', path: 'M6 6h4l4.5 8h-13zM8 1v3M5 2l1 2M11 2l-1 2' },
  { id: 'flood', label: 'Floods', one: 'Flood', path: 'M1 6c2.3-2 4.7 2 7 0s4.7 2 7 0M1 11c2.3-2 4.7 2 7 0s4.7 2 7 0', line: true },
  { id: 'attack', label: 'Attacks and explosions', one: 'Attack or explosion', path: BURST },
  { id: 'protest', label: 'Protests and unrest', one: 'Protest or unrest', path: 'M2.5 1.5h11v7.5H9v6H7V9H2.5z' },
  { id: 'other', label: 'Icebergs and other', one: 'Report', path: 'M8 1.5 13 7l-1.5 7h-7L3 7z' },
  { id: 'warning', label: 'US weather warnings', one: 'Weather warning', path: 'M8 2 15 14H1z', line: true },
]);

// Kinds only the full tools screen carries. The first screen's sources do not report them.
const TOOL_KINDS = [
  { id: 'conflict', path: BURST },
  { id: 'infrastructure', path: 'M9 1 3 9h4l-1 6 7-9H9z' },
  { id: 'humanitarian', path: 'M6 2h4v4h4v4h-4v4H6v-4H2V6h4z' },
  { id: 'cyber', path: 'M5 3 1.5 8 5 13M11 3l3.5 5-3.5 5', line: true },
  { id: 'finance', path: 'M1.5 12 6 7l3 3 5.5-6.5', line: true },
];

const BY_ID = new Map([...KINDS, ...TOOL_KINDS].map((kind) => [kind.id, kind]));
export const kindOf = (id) => BY_ID.get(id) || BY_ID.get('other');

/** Which symbol a brief-feed event gets. US weather warnings are their own kind: they cover areas, not points. */
export function kindId(event) {
  if (event?.provider === 'nws-alerts') return 'warning';
  if (['wildfire', 'fire'].includes(event?.category)) return 'wildfire';
  return ['earthquake', 'storm', 'volcano', 'flood', 'attack', 'protest'].includes(event?.category) ? event.category : 'other';
}

/** The same choice for the tools screen, whose sources also report conflict, cyber, money and more. */
export const toolKindId = (event) => TOOL_KINDS.some((kind) => kind.id === event?.category) ? event.category : kindId(event);

/** The symbol for code that builds its markup as text. */
export function symbolMarkup(id) {
  const kind = kindOf(id);
  return `<svg viewBox="0 0 16 16" aria-hidden="true" class="symbol${kind.line ? ' is-line' : ''}"><path d="${kind.path}"/></svg>`;
}

const NS = 'http://www.w3.org/2000/svg';
/** The symbol as an inline picture. It is decoration: the words beside it say the kind. */
export function symbolNode(id) {
  const kind = kindOf(id);
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', `symbol${kind.line ? ' is-line' : ''}`);
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', kind.path);
  svg.append(path);
  return svg;
}
