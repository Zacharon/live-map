// Small SVG line graph for saved history. Null points break the line, so a
// period without reports is never drawn as if it had values.

const NS = 'http://www.w3.org/2000/svg';

function el(name, attrs = {}) {
  const node = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}

/** Path data with M at every break; exported for tests. */
export function linePath(series, {width, height, pad = 4}) {
  const pts = series.points;
  if (!pts.length || series.min == null) return '';
  const t0 = pts[0].t, t1 = pts.at(-1).t;
  const span = t1 - t0 || 1;
  const range = series.max - series.min || 1;
  let d = '';
  let pen = false;
  for (const p of pts) {
    if (p.v == null) { pen = false; continue; }
    const x = pad + ((p.t - t0) / span) * (width - 2 * pad);
    const y = height - pad - ((p.v - series.min) / range) * (height - 2 * pad);
    d += `${pen ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
    pen = true;
  }
  return d;
}

export function renderGraph(series, {title, unit, width = 300, height = 80}) {
  const figure = document.createElement('figure');
  figure.className = 'lm-motion-graph';
  const caption = document.createElement('figcaption');
  caption.textContent = series.known
    ? `${title}: ${Math.round(series.min)}–${Math.round(series.max)} ${unit} over ${series.known} reports`
    : `${title}: not reported`;
  const svg = el('svg', {viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': caption.textContent, preserveAspectRatio: 'none'});
  svg.append(el('rect', {x: 0, y: 0, width, height, class: 'lm-motion-graph-bg'}));
  const d = linePath(series, {width, height});
  if (d) svg.append(el('path', {d, class: 'lm-motion-graph-line', fill: 'none'}));
  figure.append(svg, caption);
  return figure;
}
