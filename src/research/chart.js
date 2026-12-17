// Multi-line dated chart for studies, comparisons and macro series, in the look of the Markets
// terminal chart (src/dashboards/closing-prices.js): same grid, axis and cursor model, same keys.
// The plot is a slider over observations; arrow keys and the pointer move one crosshair across every
// panel, and the readout names the date and each line's value. A data table carries the same numbers.
// Lines differ by dash pattern as well as colour, so colour is never the only cue.
import { cursorFromKey, cursorFromPointer, plotScale } from "../dashboards/closing-prices.js";
import { esc } from "../markets/widget-kit.js";

const W = 1000;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const f5 = (x) => Number(x.toFixed(5));

/** Formats a value for a readout: compact for large numbers, fixed places otherwise. Null is "Unknown". */
export function valueText(v, places = 2) {
  if (!isNum(v)) return "Unknown";
  const a = Math.abs(v);
  if (a >= 1e12) return (v / 1e12).toFixed(2) + "T";
  if (a >= 1e9) return (v / 1e9).toFixed(2) + "B";
  if (a >= 1e6) return (v / 1e6).toFixed(2) + "M";
  return v.toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places });
}

/** SVG path for a line; a null value lifts the pen, so a gap is drawn as a gap. */
export function linePath(values, fy, height) {
  const n = values.length;
  let d = "", pen = false;
  values.forEach((v, i) => {
    if (!isNum(v)) { pen = false; return; }
    const x = n === 1 ? W / 2 : (i * W) / (n - 1);
    d += (pen ? "L" : "M") + x.toFixed(1) + " " + (fy(v) * height).toFixed(1) + " ";
    pen = true;
  });
  return d.trim();
}

function panelMarkup(panel, dates, index) {
  const values = panel.lines.flatMap((l) => l.values.filter(isNum)).concat(panel.guides || []);
  if (!values.length) return '<div class="rs-panel rs-empty" style="--ph:' + panel.height + '"><p>' + esc(panel.title || "") + ": not enough data for this study.</p></div>";
  const scale = plotScale(values.map((v) => ({ close: v })));
  const H = panel.height * 2.5;
  const n = dates.length;
  const grid = scale.ticks.map((t) => '<line class="mkt-grid" x1="0" x2="' + W + '" y1="' + (scale.fy(t) * H).toFixed(1) + '" y2="' + (scale.fy(t) * H).toFixed(1) + '" vector-effect="non-scaling-stroke"/>').join("");
  const guides = (panel.guides || []).map((g) => '<line class="rs-guide" x1="0" x2="' + W + '" y1="' + (scale.fy(g) * H).toFixed(1) + '" y2="' + (scale.fy(g) * H).toFixed(1) + '" vector-effect="non-scaling-stroke"/>').join("");
  const zero = scale.lo < 0 && scale.hi > 0 ? scale.fy(0) * H : null;
  const body = panel.lines.map((l, k) => {
    const cls = "rs-s" + (l.style ?? k);
    if (l.bars) {
      const base = zero ?? H;
      const bw = Math.max(1, W / Math.max(1, n) * 0.7);
      return l.values.map((v, i) => (isNum(v) ? '<rect class="rs-bar" data-dir="' + (v >= 0 ? "up" : "down") + '" x="' + ((n === 1 ? W / 2 : (i * W) / (n - 1)) - bw / 2).toFixed(1) + '" y="' + Math.min(base, scale.fy(v) * H).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.abs(scale.fy(v) * H - base).toFixed(1) + '"/>' : "")).join("");
    }
    return '<path class="rs-line ' + cls + '" d="' + linePath(l.values, scale.fy, H) + '" vector-effect="non-scaling-stroke"/>';
  }).join("");
  const x = n === 1 ? 0.5 : index / (n - 1);
  const yl = scale.ticks.map((t) => '<span class="mkt-yl" style="--f:' + f5(scale.fy(t)) + '">' + esc(valueText(t, scale.places)) + "</span>").join("");
  return '<div class="rs-panel" style="--ph:' + panel.height + '"><div class="rs-area"><svg viewBox="0 0 ' + W + " " + H + '" preserveAspectRatio="none" aria-hidden="true" focusable="false">' + grid + guides + body +
    '<line class="mkt-cross" data-rs-cross x1="' + (x * W).toFixed(1) + '" x2="' + (x * W).toFixed(1) + '" y1="0" y2="' + H + '" vector-effect="non-scaling-stroke"/></svg>' +
    (panel.title ? '<span class="rs-ptitle">' + esc(panel.title) + "</span>" : "") + '</div><div class="mkt-yaxis rs-yaxis" aria-hidden="true">' + yl + "</div></div>";
}

/** Readout for one index: the date and every line's value. */
export function readout(model, index) {
  const parts = [model.dates[index]];
  for (const p of model.panels) for (const l of p.lines) parts.push(l.name + " " + valueText(l.values[index], l.places ?? model.places ?? 2));
  return parts.join(" · ");
}

/**
 * model: { label, dates: string[], places?, panels: [{ title?, height (px), guides?: number[], lines: [{ name, values, style?, bars?, places? }] }] }
 */
export function chartMarkup(model, { tableRows = 250 } = {}) {
  const n = model.dates.length;
  if (n < 2) return '<p class="mkt-one">' + (n ? "One observation available: " + esc(model.dates[0]) : "No observations to chart.") + "</p>";
  const index = n - 1;
  const legend = '<ul class="rs-legend">' + model.panels.flatMap((p) => p.lines.map((l, k) => '<li><span class="rs-swatch rs-s' + (l.style ?? k) + (l.bars ? " is-bar" : "") + '"></span>' + esc(l.name) + "</li>")).join("") + "</ul>";
  const xl = [0, Math.round((n - 1) / 2), n - 1].map((i, k) => '<span class="mkt-xl" data-edge="' + ["start", "mid", "end"][k] + '" style="--f:' + f5(i / (n - 1)) + '">' + esc(model.dates[i]) + "</span>").join("");
  const lines = model.panels.flatMap((p) => p.lines);
  const shown = Math.min(n, tableRows);
  const table = '<details class="rs-table"><summary>Data table (' + (shown < n ? "latest " + shown + " of " + n : n) + " rows)</summary><div class=\"mw-scroll\"><table class=\"mw-table\"><caption class=\"mw-sr\">" + esc(model.label) + "</caption><thead><tr><th scope=\"col\">Date</th>" +
    lines.map((l) => '<th scope="col">' + esc(l.name) + "</th>").join("") + "</tr></thead><tbody>" +
    model.dates.slice(-shown).map((d, j) => { const i = n - shown + j; return "<tr><th scope=\"row\">" + esc(d) + "</th>" + lines.map((l) => "<td>" + esc(valueText(l.values[i], l.places ?? model.places ?? 2)) + "</td>").join("") + "</tr>"; }).reverse().join("") +
    "</tbody></table></div></details>";
  return legend + '<div class="rs-chart" data-rs-chart role="slider" tabindex="0" aria-label="' + esc(model.label) + ": " + n + " observations, " + esc(model.dates[0]) + " to " + esc(model.dates[n - 1]) + '. Arrow keys read each observation." aria-valuemin="1" aria-valuemax="' + n + '" aria-valuenow="' + n + '" aria-valuetext="' + esc(readout(model, index)) + '">' +
    model.panels.map((p) => panelMarkup(p, model.dates, index)).join("") + '<div class="mkt-xaxis rs-xaxis" aria-hidden="true">' + xl + "</div></div>" +
    '<p class="mw-readout rs-readout" data-rs-readout aria-live="off">' + esc(readout(model, index)) + "</p>" + table;
}

/** Moves the crosshair of a rendered chart to an index. */
export function moveChartCursor(chart, model, index) {
  const n = model.dates.length;
  if (!chart || index < 0 || index >= n) return;
  const x = (n === 1 ? 0.5 : index / (n - 1)) * W;
  chart.querySelectorAll("[data-rs-cross]").forEach((line) => { line.setAttribute("x1", x.toFixed(1)); line.setAttribute("x2", x.toFixed(1)); });
  const text = readout(model, index);
  chart.setAttribute("aria-valuenow", String(index + 1));
  chart.setAttribute("aria-valuetext", text);
  const out = chart.parentElement?.querySelector("[data-rs-readout]");
  if (out) out.textContent = text;
}

/** Wires keys and pointer for a chart rendered inside `root`. Returns the current-index getter. */
export function bindChart(root, model) {
  const chart = root.querySelector("[data-rs-chart]");
  if (!chart) return () => null;
  let index = model.dates.length - 1;
  chart.addEventListener("keydown", (e) => { const next = cursorFromKey(e.key, index, model.dates.length); if (next !== null) { e.preventDefault(); index = next; moveChartCursor(chart, model, index); } });
  chart.addEventListener("pointermove", (e) => { const area = chart.querySelector(".rs-area"); if (!area) return; index = cursorFromPointer(e.clientX, area.getBoundingClientRect(), model.dates.length); moveChartCursor(chart, model, index); });
  return () => index;
}

/** Small bar chart for a few values (company statements). Unknown values draw no bar and say so. */
export function miniBars(items, { label }) {
  const known = items.filter((i) => isNum(i.value));
  if (!known.length) return "";
  const hi = Math.max(0, ...known.map((i) => i.value)), lo = Math.min(0, ...known.map((i) => i.value));
  const span = hi - lo || 1, zero = (hi / span) * 60;
  const bw = 100 / items.length;
  return '<svg class="rs-mini" viewBox="0 0 100 72" preserveAspectRatio="none" role="img" aria-label="' + esc(label + ": " + items.map((i) => i.label + " " + valueText(i.value)).join(", ")) + '">' +
    items.map((i, k) => (isNum(i.value) ? '<rect data-dir="' + (i.value >= 0 ? "up" : "down") + '" x="' + (k * bw + bw * 0.15).toFixed(2) + '" width="' + (bw * 0.7).toFixed(2) + '" y="' + (i.value >= 0 ? zero - (i.value / span) * 60 : zero).toFixed(2) + '" height="' + Math.max(0.5, (Math.abs(i.value) / span) * 60).toFixed(2) + '"/>' : '<text x="' + (k * bw + bw / 2).toFixed(2) + '" y="' + zero.toFixed(2) + '" text-anchor="middle">?</text>')).join("") +
    '<line x1="0" x2="100" y1="' + zero.toFixed(2) + '" y2="' + zero.toFixed(2) + '" vector-effect="non-scaling-stroke"/></svg>';
}
