// Point layers are told apart by shape as well as colour. Each shape is a list of path steps in a
// unit box (-1..1), so the same geometry draws on a canvas, in an SVG legend swatch and on the globe.

const polygon = (sides, rotation = -Math.PI / 2, radius = 1) => Array.from({ length: sides }, (_, i) => {
  const angle = rotation + (i * 2 * Math.PI) / sides;
  return [Math.cos(angle) * radius, Math.sin(angle) * radius];
});

const star = (points, inner) => Array.from({ length: points * 2 }, (_, i) => {
  const angle = -Math.PI / 2 + (i * Math.PI) / points;
  const radius = i % 2 ? inner : 1;
  return [Math.cos(angle) * radius, Math.sin(angle) * radius];
});

// Outlines in drawing order. 'circle' is special-cased so it stays round at every size.
export const SHAPES = Object.freeze({
  circle: null,
  square: [[-0.82, -0.82], [0.82, -0.82], [0.82, 0.82], [-0.82, 0.82]],
  triangle: polygon(3, -Math.PI / 2, 1.1).map(([x, y]) => [x, y + 0.15]),
  diamond: [[0, -1.05], [1, 0], [0, 1.05], [-1, 0]],
  pentagon: polygon(5),
  hexagon: polygon(6, 0),
  star: star(5, 0.48),
  cross: [[-0.34, -1], [0.34, -1], [0.34, -0.34], [1, -0.34], [1, 0.34], [0.34, 0.34], [0.34, 1], [-0.34, 1], [-0.34, 0.34], [-1, 0.34], [-1, -0.34], [-0.34, -0.34]],
  'triangle-down': polygon(3, Math.PI / 2, 1.1).map(([x, y]) => [x, y - 0.15]),
  octagon: polygon(8, Math.PI / 8),
  bowtie: [[-1, -0.85], [0, -0.2], [1, -0.85], [1, 0.85], [0, 0.2], [-1, 0.85]],
  chevron: [[-1, -0.3], [0, -1], [1, -0.3], [1, 0.4], [0, -0.3], [-1, 0.4]],
});

export const SHAPE_NAMES = Object.freeze(Object.keys(SHAPES));

// Words a pack may put in `icon` that mean a shape. Anything else falls back to catalogue order.
const ALIASES = {
  dot: 'circle', point: 'circle', box: 'square', building: 'square', 'data-center': 'square', datacenter: 'square',
  warning: 'triangle', hazard: 'triangle', mountain: 'triangle', volcano: 'triangle', gem: 'diamond', mine: 'diamond',
  port: 'pentagon', harbor: 'pentagon', harbour: 'pentagon', plant: 'hexagon', power: 'hexagon', energy: 'hexagon',
  nuclear: 'star', reactor: 'star', base: 'cross', military: 'cross', hospital: 'cross', airport: 'triangle-down',
  airfield: 'triangle-down', camera: 'octagon', satellite: 'bowtie', station: 'bowtie', launch: 'chevron', rocket: 'chevron',
};

export function shapeFor(icon, index = 0) {
  if (icon && Object.hasOwn(SHAPES, icon)) return icon;
  if (icon && Object.hasOwn(ALIASES, icon)) return ALIASES[icon];
  return SHAPE_NAMES[Math.abs(index) % SHAPE_NAMES.length];
}

// Colour-blind-safe defaults (Okabe-Ito plus two), used when a definition gives no colour.
export const PALETTE = Object.freeze(['#e69f00', '#56b4e9', '#009e73', '#f0e442', '#0072b2', '#d55e00', '#cc79a7', '#a6d8ff', '#ffb3c6', '#b5e48c']);
export function colorFor(color, index = 0) {
  return color || PALETTE[Math.abs(index) % PALETTE.length];
}

// Trace a shape on any CanvasRenderingContext2D-like object, centred on (x, y) with radius r.
export function traceShape(ctx, shape, x, y, r) {
  ctx.beginPath();
  const outline = SHAPES[shape];
  if (!outline) {
    ctx.arc(x, y, r, 0, Math.PI * 2);
    return;
  }
  outline.forEach(([px, py], i) => {
    if (i === 0) ctx.moveTo(x + px * r, y + py * r);
    else ctx.lineTo(x + px * r, y + py * r);
  });
  ctx.closePath();
}

export function drawGlyph(ctx, { shape, color, x, y, r, halo = 'rgba(5,12,20,.9)', count = 0 }) {
  traceShape(ctx, shape, x, y, r);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = count > 1 ? 2 : 1.5;
  ctx.strokeStyle = halo;
  ctx.stroke();
  if (count > 1) {
    // A cluster carries its count in the layer's own shape; the inner ring marks it as a group.
    traceShape(ctx, shape, x, y, r + 3);
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = color;
    ctx.stroke();
    const label = compactCount(count);
    ctx.font = `700 ${label.length > 3 ? 9 : 10}px "Overpass Mono", Consolas, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3;
    ctx.strokeStyle = halo;
    ctx.strokeText(label, x, y + 0.5);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(label, x, y + 0.5);
  }
}

export function compactCount(count) {
  if (count < 1000) return String(count);
  if (count < 10000) return (Math.floor(count / 100) / 10).toFixed(1).replace(/\.0$/, '') + 'k';
  if (count < 1e6) return Math.floor(count / 1000) + 'k';
  return (Math.floor(count / 1e5) / 10).toFixed(1).replace(/\.0$/, '') + 'M';
}

const round = (value) => Math.round(value * 100) / 100;

// SVG swatch for the panel and legend. Shape and colour are both validated, so the markup is safe.
export function shapeSvg(shape, color, kind = 'point', size = 16) {
  const fill = /^#[0-9a-f]{3,6}$/i.test(color) ? color : '#cccccc';
  const box = `viewBox="-1.3 -1.3 2.6 2.6" width="${size}" height="${size}" aria-hidden="true" focusable="false"`;
  if (kind === 'line') return `<svg ${box}><path d="M-1.1 0.7 L-0.2 -0.5 L0.4 0.3 L1.1 -0.7" fill="none" stroke="${fill}" stroke-width="0.45" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  if (kind === 'area') return `<svg ${box}><rect x="-1" y="-0.9" width="2" height="1.8" rx="0.2" fill="${fill}" fill-opacity="0.35" stroke="${fill}" stroke-width="0.25"/></svg>`;
  if (kind === 'raster') return `<svg ${box}><rect x="-1" y="-1" width="1" height="1" fill="${fill}"/><rect x="0" y="0" width="1" height="1" fill="${fill}"/><rect x="-1" y="-1" width="2" height="2" fill="none" stroke="${fill}" stroke-width="0.2"/></svg>`;
  const outline = SHAPES[shape];
  const path = outline
    ? `<path d="M${outline.map(([x, y]) => `${round(x)} ${round(y)}`).join(' L')} Z"`
    : '<circle r="1"';
  return `<svg ${box}>${path} fill="${fill}" stroke="#08121c" stroke-width="0.22"/></svg>`;
}
