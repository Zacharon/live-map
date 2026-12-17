import { escapeHtml } from "../events/event-normalizer.js";
import { sparkline } from "./closing-prices.js";

const decimals = (value) => (value.toFixed(8).replace(/0+$/, "").split(".")[1] || "").length;

/** One row per series. A change needs an earlier observation; otherwise it stays null. */
export function watchlistRows(series) {
  return [...series].map(([key, points]) => {
    const [symbol, venue, currency] = key.split(" · ");
    const last = points.at(-1);
    const previous = points.at(-2) ?? null;
    const change = previous ? Number((last.close - previous.close).toFixed(8)) : null;
    return {
      key, symbol, venue, currency,
      date: last.date,
      close: last.close,
      text: last.text ?? String(last.close),
      previousDate: previous?.date ?? null,
      change,
      percent: previous ? (change / previous.close) * 100 : null,
      places: previous ? Math.max(decimals(last.close), decimals(previous.close)) : 0,
    };
  });
}

/** Unknown values sort last in both directions. */
export function sortRows(rows, { by = "symbol", direction = 1 } = {}) {
  return [...rows].sort((a, b) => {
    const x = a[by], y = b[by];
    if (x === null || y === null) return (x === null) - (y === null) || a.key.localeCompare(b.key);
    return direction * (typeof x === "number" ? x - y : x.localeCompare(y)) || a.key.localeCompare(b.key);
  });
}

export const changeDirection = (change) => change === null ? "unknown" : change > 0 ? "up" : change < 0 ? "down" : "flat";

function changeCell(row) {
  if (row.change === null) return "Unknown";
  const sign = row.change > 0 ? "+" : "";
  return '<span class="mkt-abs">' + sign + row.change.toFixed(row.places) + '</span><br><span class="mkt-pct">' + sign + row.percent.toFixed(2) +
    '%</span><br><small>vs ' + escapeHtml(row.previousDate) + "</small>";
}

export function renderWatchlist(series, { sort = {}, selected = "", removable = false, caption, valueLabel = "Close" }) {
  const by = sort.by || "symbol";
  const head = [["symbol", "Symbol"], ["date", "Date"], ["close", valueLabel], ["percent", "Change"]].map(([id, label]) =>
    '<th scope="col" class="mkt-c-' + id + '"' + (by === id ? ' aria-sort="' + ((sort.direction || 1) > 0 ? "ascending" : "descending") + '"' : "") +
    '><button type="button" style="white-space:nowrap" data-mkt-sort="' + id + '">' + label + (by === id ? ((sort.direction || 1) > 0 ? " ↑" : " ↓") : "") + "</button></th>").join("") +
    '<th scope="col" class="mkt-c-trend">Trend</th>';
  const body = sortRows(watchlistRows(series), sort).map((row) => {
    const key = escapeHtml(row.key);
    const trend = sparkline(series.get(row.key));
    return '<tr data-dir="' + changeDirection(row.change) + '"><th scope="row" class="mkt-c-symbol"><span style="white-space:nowrap"><button type="button" data-mkt-open="' + key + '" aria-pressed="' + (row.key === selected) +
      '" aria-label="Chart ' + key + '">' + escapeHtml(row.symbol) + "</button>" +
      (removable ? ' <button type="button" data-mkt-remove="' + key + '" aria-label="Remove ' + key + '">×</button>' : "") +
      "</span><br><small>" + escapeHtml(row.venue + " · " + row.currency) + '</small></th><td class="mkt-c-date" style="white-space:nowrap;padding-right:10px">' + escapeHtml(row.date) +
      '</td><td class="mkt-c-close">' + escapeHtml(row.text) + '</td><td class="mkt-c-percent">' + changeCell(row) + '</td><td class="mkt-c-trend">' +
      (trend || '<small>One value</small>') + "</td></tr>";
  }).join("");
  // Inline overflow keeps a narrow dialog from scrolling sideways before any stylesheet rule exists.
  return '<div class="mkt-scroll" style="overflow-x:auto"><table class="mkt-table" aria-label="' + escapeHtml(caption) + '"><thead><tr>' +
    head + "</tr></thead><tbody>" + body + "</tbody></table></div>";
}

/** Next sort state after a header click: flip the same column, else start ascending for text. */
export function nextSort(sort, by) {
  if ((sort.by || "symbol") === by) return { by, direction: -(sort.direction || 1) };
  return { by, direction: by === "symbol" ? 1 : -1 };
}
