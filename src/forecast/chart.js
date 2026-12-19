// Compact multi-day chart for a point forecast, as SVG. Four stacked panels share one time axis:
// temperature, precipitation with cloud cover behind it, wind and gust, and sea-level pressure.
// A table with the same numbers goes with it for keyboard and screen-reader use.

import { formatValue, unitFor } from "./variables.js";

const NS = "http://www.w3.org/2000/svg";
const WIDTH = 360;
const LEFT = 34;
const RIGHT = 8;
const PANELS = [
  { key: "temp", title: "Temperature", height: 58 },
  { key: "precip", title: "Precipitation and cloud", height: 44 },
  { key: "wind", title: "Wind and gust", height: 48 },
  { key: "pressure", title: "Pressure", height: 40 },
];
const GAP = 16;

function svg(tag, attrs = {}, text) {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) if (value != null) node.setAttribute(key, String(value));
  if (text != null) node.textContent = text;
  return node;
}

function niceRange(values, minSpan) {
  const finite = values.filter(Number.isFinite);
  if (!finite.length) return [0, 1];
  let lo = Math.min(...finite);
  let hi = Math.max(...finite);
  if (hi - lo < minSpan) {
    const mid = (hi + lo) / 2;
    lo = mid - minSpan / 2;
    hi = mid + minSpan / 2;
  }
  return [lo, hi];
}

function path(points) {
  let d = "";
  let pen = false;
  for (const p of points) {
    if (!p) {
      pen = false;
      continue;
    }
    d += `${pen ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`;
    pen = true;
  }
  return d;
}

const MAX_TIME_MS = 8.64e15;
const MAX_HOUR_STEPS = 500;

function validMs(value) {
  const ms = typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(ms) && Math.abs(ms) <= MAX_TIME_MS ? ms : null;
}

/**
 * @param {object} series the /api/forecast?product=point body
 * @param {object} options { units: 'metric'|'us', locale, timeZone }
 */
export function buildPointChart(series, { units = "metric", locale, timeZone } = {}) {
  const steps = (series.steps || []).filter((s) => validMs(s.validTime) != null);
  const totalHeight = PANELS.reduce((sum, p) => sum + p.height + GAP, 0) + 14;
  const root = svg("svg", { viewBox: `0 0 ${WIDTH} ${totalHeight}`, class: "forecast-chart", role: "img", "aria-label": `Forecast chart for ${series.lat}, ${series.lon}: temperature, precipitation, cloud, wind, gust and pressure. The same values are in the table below.` });
  if (!steps.length) return root;
  const t0 = validMs(steps[0].validTime);
  const t1 = validMs(steps.at(-1).validTime);
  const span = Math.max(1, t1 - t0);
  const plotW = WIDTH - LEFT - RIGHT;
  const xAt = (ms) => LEFT + ((ms - t0) / span) * plotW;
  const convert = (base, v) => (v == null ? null : unitFor(base, units).to(v));

  // Day lines at local midnight, labelled with the weekday.
  const dayFmt = new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", timeZone });
  const hourFmt = new Intl.DateTimeFormat(locale, { hour: "numeric", hourCycle: "h23", timeZone });
  const days = [];
  for (let ms = t0, count = 0; ms <= t1 && count < MAX_HOUR_STEPS; ms += 3_600_000, count += 1) {
    if (Number(hourFmt.format(ms)) === 0) days.push(ms);
  }

  let top = 4;
  for (const panel of PANELS) {
    const g = svg("g", { class: `forecast-chart-panel forecast-chart-${panel.key}` });
    const h = panel.height;
    const yAt = (lo, hi) => (v) => top + h - ((v - lo) / (hi - lo)) * h;
    g.append(svg("rect", { x: LEFT, y: top, width: plotW, height: h, class: "forecast-chart-frame" }));
    for (const ms of days) g.append(svg("line", { x1: xAt(ms), x2: xAt(ms), y1: top, y2: top + h, class: "forecast-chart-day" }));
    const label = (text, y) => g.append(svg("text", { x: LEFT - 3, y, class: "forecast-chart-tick", "text-anchor": "end" }, text));
    if (panel.key === "temp") {
      const values = steps.map((s) => convert("C", s.temp));
      const [lo, hi] = niceRange(values, units === "us" ? 9 : 5);
      const y = yAt(lo, hi);
      g.append(svg("path", { d: path(steps.map((s, i) => (values[i] == null ? null : [xAt(Date.parse(s.validTime)), y(values[i])]))), class: "forecast-chart-temp" }));
      label(`${Math.round(hi)}°`, top + 8);
      label(`${Math.round(lo)}°`, top + h);
    } else if (panel.key === "precip") {
      const yc = yAt(0, 100);
      // Cloud cover as a shaded area behind the bars.
      const cloud = steps.map((s) => (s.cloud == null ? null : [xAt(Date.parse(s.validTime)), yc(s.cloud)]));
      const firstX = xAt(Date.parse(steps[0].validTime));
      const lastX = xAt(Date.parse(steps.at(-1).validTime));
      if (cloud.every(Boolean)) g.append(svg("path", { d: `${path(cloud)}L${lastX.toFixed(1)},${top + h}L${firstX.toFixed(1)},${top + h}Z`, class: "forecast-chart-cloud" }));
      const amounts = steps.map((s) => convert("mm", s.precip));
      const maxAmount = Math.max(units === "us" ? 0.2 : 5, ...amounts.filter(Number.isFinite));
      const yp = yAt(0, maxAmount);
      steps.forEach((s, i) => {
        if (!(amounts[i] > 0) || !s.precipHours) return;
        const x1 = xAt(Date.parse(s.validTime));
        const x0 = xAt(Date.parse(s.validTime) - s.precipHours * 3_600_000);
        g.append(svg("rect", { x: x0 + 0.5, y: yp(amounts[i]), width: Math.max(1, x1 - x0 - 1), height: top + h - yp(amounts[i]), class: "forecast-chart-precip" }));
      });
      label(units === "us" ? `${maxAmount.toFixed(1)}"` : `${Math.round(maxAmount)}mm`, top + 8);
      label("0", top + h);
    } else if (panel.key === "wind") {
      const wind = steps.map((s) => convert("ms", s.wind));
      const gust = steps.map((s) => convert("ms", s.gust));
      const [, hi] = niceRange([0, ...wind, ...gust], 10);
      const y = yAt(0, hi);
      g.append(svg("path", { d: path(steps.map((s, i) => (gust[i] == null ? null : [xAt(Date.parse(s.validTime)), y(gust[i])]))), class: "forecast-chart-gust" }));
      g.append(svg("path", { d: path(steps.map((s, i) => (wind[i] == null ? null : [xAt(Date.parse(s.validTime)), y(wind[i])]))), class: "forecast-chart-wind" }));
      label(String(Math.round(hi)), top + 8);
      label("0", top + h);
    } else {
      const values = steps.map((s) => convert("hPa", s.pressure));
      const [lo, hi] = niceRange(values, units === "us" ? 0.3 : 10);
      const y = yAt(lo, hi);
      g.append(svg("path", { d: path(steps.map((s, i) => (values[i] == null ? null : [xAt(Date.parse(s.validTime)), y(values[i])]))), class: "forecast-chart-pressure" }));
      const digits = units === "us" ? 2 : 0;
      label(hi.toFixed(digits), top + 8);
      label(lo.toFixed(digits), top + h);
    }
    const unit = panel.key === "temp" ? unitFor("C", units).label : panel.key === "precip" ? `${unitFor("mm", units).label} per step, cloud %` : panel.key === "wind" ? `${unitFor("ms", units).label}, gust dashed` : unitFor("hPa", units).label;
    g.append(svg("text", { x: LEFT, y: top - 3, class: "forecast-chart-title" }, `${panel.title} (${unit})`));
    root.append(g);
    top += h + GAP;
  }
  for (const ms of days) root.append(svg("text", { x: xAt(ms) + 2, y: top - 4, class: "forecast-chart-tick" }, dayFmt.format(ms)));
  return root;
}

/** The chart's numbers as a table, one row per step. */
export function buildPointTable(series, { units = "metric", locale, timeZone } = {}) {
  const fmt = new Intl.DateTimeFormat(locale, { weekday: "short", hour: "numeric", minute: "2-digit", timeZone });
  const table = document.createElement("table");
  table.className = "forecast-table";
  const head = document.createElement("tr");
  for (const name of ["Time", "Temp", "Wind", "Gust", "Precip", "Cloud", "Pressure"]) {
    const th = document.createElement("th");
    th.scope = "col";
    th.textContent = name;
    head.append(th);
  }
  const thead = document.createElement("thead");
  thead.append(head);
  const tbody = document.createElement("tbody");
  for (const s of series.steps || []) {
    const row = document.createElement("tr");
    const ms = validMs(s.validTime);
    const cells = [
      ms == null ? "invalid time" : fmt.format(ms),
      formatValue(s.temp, "C", units),
      s.wind == null ? "no value" : `${formatValue(s.wind, "ms", units)}${s.windFrom == null ? "" : ` from ${s.windFrom}°`}`,
      formatValue(s.gust, "ms", units),
      s.precip == null ? "no value" : `${formatValue(s.precip, "mm", units)} in ${s.precipHours} h`,
      formatValue(s.cloud, "pct", units),
      formatValue(s.pressure, "hPa", units),
    ];
    cells.forEach((text, i) => {
      const cell = document.createElement(i === 0 ? "th" : "td");
      if (i === 0) cell.scope = "row";
      cell.textContent = text;
      row.append(cell);
    });
    tbody.append(row);
  }
  table.append(thead, tbody);
  return table;
}
