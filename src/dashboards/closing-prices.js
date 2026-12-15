import { escapeHtml } from "../events/event-normalizer.js";

// Only a small, unquoted daily close format is accepted. Local file contents stay in memory.
export function readCloses(text) {
  const [header,...lines]=text.trim().split(/\r?\n/);
  if (header.toLowerCase()!=='date,symbol,venue,currency,close' || !lines.length || lines.length>5000) {
    throw new Error('Expected date,symbol,venue,currency,close and 1–5,000 daily rows.');
  }
  const groups=new Map();
  lines.forEach((line,i)=>{
    const fields=line.split(',');
    const [date,symbol,venue,currency,raw]=fields;
    const key=[symbol,venue,currency].join(' · ');
    const pointTime=Date.parse(date);
    if (fields.length!==5 || !/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(pointTime) ||
        new Date(pointTime).toISOString().slice(0,10)!==date || pointTime>Date.now() ||
        !/^[A-Z0-9][A-Z0-9.-]{0,14}$/.test(symbol) || !/^[A-Z0-9]{2,12}$/.test(venue) ||
        !/^[A-Z]{3}$/.test(currency) || !/^\d{1,12}(\.\d{1,8})?$/.test(raw) || Number(raw)<=0) throw new Error('Check row '+(i+2)+'. Use ISO dates and uppercase identifiers.');
    if(!groups.has(key)) groups.set(key,new Map());
    const days=groups.get(key);
    if(days.has(date)) throw new Error('Repeated date for '+key+' on row '+(i+2));
    days.set(date,{date,close:Number(raw)});
  });
  if(groups.size>50) throw new Error('Limit the import to 50 instruments.');
  return new Map([...groups].map(([key,days])=>[key,[...days.values()].sort((a,b)=>a.date.localeCompare(b.date))]));
}

export function priceChart(points,{noun='closes',column='Close'}={}) {
  const values=points.map(p=>p.close);
  const low=Math.min(...values),high=Math.max(...values);
  const last=points.at(-1);
  const coords=points.map((p,i)=>[5+510*i/Math.max(1,points.length-1),high===low?65:120-110*(p.close-low)/(high-low)].join(',')).join(' ');
  return '<h3>'+last.close+' <small>at '+last.date+'</small></h3>'+
    (points.length===1?'<p>One observation available.</p>':'<svg role="img" aria-label="Daily '+noun+' by observation, low '+low+', high '+high+'" viewBox="0 0 520 130"><polyline stroke="currentColor" fill="none" stroke-width="2" points="'+coords+'"/></svg><p>'+points[0].date+' to '+last.date+' · '+points.length+' '+noun+' · low '+low+' · high '+high+'</p>')+
    '<details><summary>View prices</summary><table><thead><tr><th>Date</th><th>'+column+'</th></tr></thead><tbody>'+[...points].reverse().map(p=>'<tr><td>'+p.date+'</td><td>'+p.close+'</td></tr>').join('')+'</tbody></table></details>';
}

// ---- Terminal chart: dated ranges, an interactive plot and list sparklines. ----
// Every value drawn or read out is an observation from the series passed in. Axis ticks are
// gridline positions only; readouts always show the observation's own text.

const DAY = 86400000;
const PLOT_W = 1000, PLOT_H = 400;
const isoDay = (time) => new Date(time).toISOString().slice(0, 10);
const textOf = (point) => point.text ?? String(point.close);

export const RANGES = [["1W", "1 week"], ["1M", "1 month"], ["3M", "3 months"], ["6M", "6 months"], ["1Y", "1 year"], ["All", "All loaded"]];

/** First date inside a range that ends on `lastDate`, or null for All. Month ends clamp (03-31 → 02-28). */
export function rangeStart(lastDate, id) {
  const time = Date.parse(lastDate + "T00:00:00Z");
  if (id === "1W") return isoDay(time - 7 * DAY);
  const months = { "1M": 1, "3M": 3, "6M": 6, "1Y": 12 }[id];
  if (!months) return null;
  const end = new Date(time);
  const year = end.getUTCFullYear(), month = end.getUTCMonth() - months;
  const lastOfMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return isoDay(Date.UTC(year, month, Math.min(end.getUTCDate(), lastOfMonth)));
}

/** A range is offered only when the series holds observations before it starts. */
export function rangeOptions(points) {
  const first = points[0]?.date, last = points.at(-1)?.date;
  return RANGES.map(([id, label]) => {
    const start = last ? rangeStart(last, id) : null;
    return { id, label, enabled: id === "All" || (start !== null && first < start) };
  });
}

export function effectiveRange(points, id) {
  return rangeOptions(points).find((option) => option.id === id)?.enabled ? id : "All";
}

export function rangePoints(points, id) {
  const used = effectiveRange(points, id);
  if (used === "All") return points;
  const start = rangeStart(points.at(-1).date, used);
  return points.filter((point) => point.date >= start);
}

const decimalsOf = (value) => (value.toFixed(8).replace(/0+$/, "").split(".")[1] || "").length;

/** Change from one observation to another, at the precision of the two published values. */
export function difference(from, to) {
  const places = Math.max(decimalsOf(from.close), decimalsOf(to.close));
  const change = Number((to.close - from.close).toFixed(8));
  const percent = (change / from.close) * 100;
  const sign = change > 0 ? "+" : "";
  return {
    change, percent, places,
    dir: change > 0 ? "up" : change < 0 ? "down" : "flat",
    text: sign + change.toFixed(places) + " (" + sign + percent.toFixed(2) + "%)",
  };
}

function niceStep(span, count) {
  const raw = span / count, magnitude = 10 ** Math.floor(Math.log10(raw)), norm = raw / magnitude;
  return (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * magnitude;
}

/** Value domain with a little headroom, plus gridline ticks inside it. */
export function plotScale(points) {
  const values = points.map((point) => point.close);
  const low = Math.min(...values), high = Math.max(...values);
  const pad = high === low ? Math.abs(high) * 0.01 || 1 : (high - low) * 0.08;
  const lo = low >= 0 ? Math.max(0, low - pad) : low - pad, hi = high + pad;
  const step = niceStep(hi - lo, 4);
  const places = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  const ticks = [];
  for (let value = Math.ceil(lo / step) * step; value <= hi + step * 1e-9; value += step) ticks.push(Number(value.toFixed(10)));
  return { low, high, lo, hi, ticks, places, fy: (value) => (hi - value) / (hi - lo) };
}

const fx = (index, count) => (count === 1 ? 0.5 : index / (count - 1));
const pct = (fraction) => Number(fraction.toFixed(5));

function dateTicks(count) {
  const picks = [...new Set([0, 1, 2, 3, 4].map((k) => Math.round((k * (count - 1)) / 4)))];
  return picks.map((index, k) => ({ index, minor: k % 2 === 1 }));
}

export function readoutText(points, index, column) {
  const point = points[index];
  const parts = [point.date, column + " " + textOf(point)];
  if (index > 0) parts.push(difference(points[0], point).text + " since " + points[0].date);
  return parts.join(" · ");
}

/**
 * Interactive dated plot. The plot is a slider over observations: arrow keys and the pointer
 * move a cursor, and its value text names the date and the published value.
 */
export function plotMarkup(points, { column = "Close", label = "Series", noun = "closes" } = {}) {
  if (points.length < 2) return '<p class="mkt-one">One observation available: ' + escapeHtml(points[0].date) + " · " + escapeHtml(textOf(points[0])) + "</p>";
  const n = points.length, scale = plotScale(points);
  const xy = (point, index) => (fx(index, n) * PLOT_W).toFixed(1) + " " + (scale.fy(point.close) * PLOT_H).toFixed(1);
  const line = "M" + points.map(xy).join(" L");
  const last = points.at(-1), dir = difference(points[0], last).dir;
  const grid = scale.ticks.map((tick) => {
    const y = (scale.fy(tick) * PLOT_H).toFixed(1);
    return '<line class="mkt-grid" x1="0" x2="' + PLOT_W + '" y1="' + y + '" y2="' + y + '" vector-effect="non-scaling-stroke"/>';
  }).join("");
  const dates = dateTicks(n);
  const vertical = dates.map(({ index }) => {
    const x = (fx(index, n) * PLOT_W).toFixed(1);
    return '<line class="mkt-grid" x1="' + x + '" x2="' + x + '" y1="0" y2="' + PLOT_H + '" vector-effect="non-scaling-stroke"/>';
  }).join("");
  const yLabels = scale.ticks.map((tick) => '<span class="mkt-yl" style="--f:' + pct(scale.fy(tick)) + '">' + tick.toFixed(scale.places) + "</span>").join("");
  const xLabels = dates.map(({ index, minor }) => '<span class="mkt-xl' + (minor ? " mkt-xl-minor" : "") + '" data-edge="' +
    (index === 0 ? "start" : index === n - 1 ? "end" : "mid") + '" style="--f:' + pct(fx(index, n)) + '">' + escapeHtml(points[index].date) + "</span>").join("");
  const lastY = pct(scale.fy(last.close));
  const value = readoutText(points, n - 1, column);
  return '<div class="mkt-plot" data-mkt-plot data-dir="' + dir + '" role="slider" tabindex="0" aria-label="' + escapeHtml(label) + ": " + n + " " + escapeHtml(noun) +
    ", " + points[0].date + " to " + last.date + '. Arrow keys read each observation." aria-valuemin="1" aria-valuemax="' + n + '" aria-valuenow="' + n +
    '" aria-valuetext="' + escapeHtml(value) + '">' +
    '<div class="mkt-plot-area"><svg viewBox="0 0 ' + PLOT_W + " " + PLOT_H + '" preserveAspectRatio="none" aria-hidden="true" focusable="false">' + grid + vertical +
    '<path class="mkt-area" d="' + line + " L" + PLOT_W + " " + PLOT_H + " L0 " + PLOT_H + ' Z"/>' +
    '<path class="mkt-line" d="' + line + '" vector-effect="non-scaling-stroke"/>' +
    '<line class="mkt-cross" data-mkt-cross x1="' + PLOT_W + '" x2="' + PLOT_W + '" y1="0" y2="' + PLOT_H + '" vector-effect="non-scaling-stroke"/></svg>' +
    '<span class="mkt-dot" data-mkt-dot style="--x:1;--y:' + lastY + '"></span>' +
    '<span class="mkt-tip" data-mkt-tip data-flip="true" style="--x:1">' + escapeHtml(last.date + " · " + textOf(last)) + "</span></div>" +
    '<div class="mkt-yaxis" aria-hidden="true">' + yLabels + '<span class="mkt-ytag" style="--f:' + lastY + '">' + escapeHtml(textOf(last)) + "</span></div>" +
    '<div class="mkt-xaxis" aria-hidden="true">' + xLabels + "</div></div>";
}

/** Cursor index after a key press, or null when the key does not move it. */
export function cursorFromKey(key, index, count) {
  const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -5, PageUp: 5 }[key];
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (step === undefined) return null;
  return Math.min(count - 1, Math.max(0, index + step));
}

/** Nearest observation to a pointer position over the plot area. */
export function cursorFromPointer(clientX, rect, count) {
  if (!rect.width || count < 2) return count - 1;
  const fraction = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  return Math.round(fraction * (count - 1));
}

/** Moves the plot cursor to one observation and updates its readout. */
export function moveCursor(plot, points, index, { column = "Close", readout } = {}) {
  const n = points.length, point = points[index];
  if (!point || n < 2) return;
  const x = fx(index, n), y = plotScale(points).fy(point.close);
  const cross = plot.querySelector("[data-mkt-cross]");
  cross?.setAttribute("x1", (x * PLOT_W).toFixed(1));
  cross?.setAttribute("x2", (x * PLOT_W).toFixed(1));
  plot.querySelector("[data-mkt-dot]")?.style.setProperty("--x", pct(x));
  plot.querySelector("[data-mkt-dot]")?.style.setProperty("--y", pct(y));
  const tip = plot.querySelector("[data-mkt-tip]");
  if (tip) {
    tip.textContent = point.date + " · " + textOf(point);
    tip.style.setProperty("--x", pct(x));
    tip.dataset.flip = String(x > 0.6);
  }
  const text = readoutText(points, index, column);
  plot.setAttribute("aria-valuenow", String(index + 1));
  plot.setAttribute("aria-valuetext", text);
  if (readout) readout.textContent = text;
}

/** Small trend line for a list row: the whole series, sampled to at most `count` points. */
export function sparkline(points, { count = 48 } = {}) {
  if (points.length < 2) return "";
  const n = points.length;
  const picks = n > count ? [...new Set(Array.from({ length: count }, (_, k) => Math.round((k * (n - 1)) / (count - 1))))].map((i) => points[i]) : points;
  const values = picks.map((point) => point.close);
  const low = Math.min(...values), high = Math.max(...values);
  const coords = picks.map((point, i) => (100 * i / (picks.length - 1)).toFixed(1) + "," +
    (high === low ? 14 : 26 - 24 * (point.close - low) / (high - low)).toFixed(1)).join(" ");
  return '<svg class="mkt-spark" data-dir="' + difference(points[0], points.at(-1)).dir + '" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true" focusable="false">' +
    '<polyline points="' + coords + '" vector-effect="non-scaling-stroke"/></svg>';
}
