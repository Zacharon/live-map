// Markets terminal views. Everything shown comes from the saved ECB copy, the visitor's own file
// or the loaded events response. Nothing here fetches, streams or invents a quote.
import { escapeHtml } from "../events/event-normalizer.js";
import { ECB_SNAPSHOT } from "./ecb-reference-rates.js";
import { cursorFromKey, cursorFromPointer, difference, effectiveRange, moveCursor, plotMarkup, rangeOptions, rangePoints, readoutText } from "./closing-prices.js";
import { renderSeriesObservations, renderSourceStatus } from "./finance-reports.js";
import { changeDirection, watchlistRows } from "./finance-watchlist.js";

const DAY = 86400000;
const STALE_AFTER_DAYS = 4;

// ECB names for the snapshot's currencies.
export const CURRENCY_NAMES = {
  USD: "US dollar", JPY: "Japanese yen", GBP: "Pound sterling", CHF: "Swiss franc",
  CAD: "Canadian dollar", AUD: "Australian dollar", CNY: "Chinese yuan renminbi",
};

export const rateKey = (currency) => "EUR/" + currency + " · ECB · " + currency;

/** The ECB pair for a currency code, or null when the saved copy does not hold it. */
export function rateKeyFor(currency, published) {
  const code = String(currency ?? "").trim().toUpperCase();
  return /^[A-Z]{3}$/.test(code) && published.has(rateKey(code)) ? rateKey(code) : null;
}

/** Whole days from an observation date to `now`; null when the date is unreadable or ahead. */
export function ageInDays(date, now = Date.now()) {
  const time = Date.parse(date + "T00:00:00Z");
  if (!Number.isFinite(time) || !Number.isFinite(now) || now < time) return null;
  return Math.floor((now - time) / DAY);
}

export function ageLabel(date, now, noun) {
  const days = ageInDays(date, now);
  if (days === null) return { state: "unknown", text: noun + " " + date + " · age unknown" };
  const when = days === 0 ? "today" : days === 1 ? "1 day ago" : days + " days ago";
  return { state: days > STALE_AFTER_DAYS ? "stale" : "recent", text: noun + " " + date + " · " + when };
}

const textOf = (point) => point.text ?? String(point.close);

function stat(label, value, extra = "") {
  return "<div><dt>" + label + "</dt><dd>" + value + (extra ? " <small>" + extra + "</small>" : "") + "</dd></div>";
}

function rangeButtons(points, range) {
  const used = effectiveRange(points, range);
  return '<div class="mkt-ranges" role="group" aria-label="Time range">' + rangeOptions(points).map((option) =>
    '<button type="button" data-mkt-range="' + option.id + '" aria-pressed="' + (option.id === used) + '" title="' +
    (option.enabled ? option.label : option.label + ": needs older observations") + '"' + (option.enabled ? "" : " disabled") + ">" + option.id + "</button>").join("") + "</div>";
}

/**
 * The selected instrument: identity, latest value, change, range statistics and the chart.
 * `source` is "ecb" for the saved reference rates and "file" for the visitor's import.
 */
export function instrumentView(key, points, { source = "file", range = "All", now = Date.now() } = {}) {
  const [symbol, venue = "", currency = ""] = key.split(" · ");
  const ecb = source === "ecb";
  const noun = ecb ? "reference rates" : "closes", column = ecb ? "Rate" : "Close";
  const shown = rangePoints(points, range);
  const row = watchlistRows(new Map([[key, points]]))[0];
  const first = shown[0], last = shown.at(-1);
  const high = shown.reduce((a, b) => (b.close > a.close ? b : a));
  const low = shown.reduce((a, b) => (b.close < a.close ? b : a));
  const age = ageLabel(last.date, now, ecb ? "Latest rate" : "Latest close");
  const sign = row.change > 0 ? "+" : "";
  const change = row.change === null ? '<span class="mkt-chg" data-dir="unknown">Change unknown · one observation</span>' :
    '<span class="mkt-chg" data-dir="' + changeDirection(row.change) + '">' + sign + row.change.toFixed(row.places) + " (" + sign + row.percent.toFixed(2) +
    "%)</span> <small>vs " + escapeHtml(row.previousDate) + "</small>";
  const id = ecb
    ? "<strong>" + escapeHtml(key) + "</strong> · Source: ECB statistics. " + escapeHtml(CURRENCY_NAMES[currency] || currency) + " per 1 euro"
    : "<strong>" + escapeHtml(key) + "</strong> · your file, unverified";
  const badge = ecb
    ? (age.state === "stale" ? "Saved copy · not updated · not live" : "Saved copy · not live")
    : "Your file · not live";
  const span = shown.length > 1 ? difference(first, last) : null;
  const stats = '<dl class="mkt-stats">' +
    stat("Range change", span ? '<span data-dir="' + span.dir + '">' + escapeHtml(span.text) + "</span>" : "Unknown", span ? "since " + escapeHtml(first.date) : "") +
    stat("High", escapeHtml(textOf(high)), escapeHtml(high.date)) +
    stat("Low", escapeHtml(textOf(low)), escapeHtml(low.date)) +
    stat("Observations", String(shown.length), escapeHtml(first.date) + " to " + escapeHtml(last.date)) +
    (ecb ? stat("Retrieved", escapeHtml(ECB_SNAPSHOT.retrievedOn), "saved copy") : stat("Venue", escapeHtml(venue), escapeHtml(currency))) + "</dl>";
  const table = '<details class="mkt-values"><summary>View ' + (ecb ? "rates" : "prices") + " (" + shown.length + ")</summary><table><thead><tr><th>Date</th><th>" +
    column + "</th></tr></thead><tbody>" + [...shown].reverse().map((point) => "<tr><td>" + escapeHtml(point.date) + "</td><td>" + escapeHtml(textOf(point)) + "</td></tr>").join("") +
    "</tbody></table></details>";
  const plot = plotMarkup(shown, { column, label: key, noun });
  return '<article class="mkt-inst" data-source="' + source + '"><header class="mkt-inst-head"><div class="mkt-inst-id"><h3 class="mkt-sym">' + escapeHtml(symbol) + "</h3><p>" + id +
    '</p></div><p class="mkt-badges"><span class="mkt-badge" data-kind="' + (ecb ? "snapshot" : "file") + '">' + badge + '</span><span class="mkt-badge" data-age="' + age.state + '">' +
    escapeHtml(age.text) + "</span></p></header>" +
    '<div class="mkt-quote"><data class="mkt-last" value="' + escapeHtml(row.text) + '">' + escapeHtml(row.text) + "</data> " + change + "</div>" + stats +
    '<div class="mkt-chart-bar">' + rangeButtons(points, range) + '<p class="mkt-readout" data-mkt-readout>' +
    escapeHtml(shown.length > 1 ? readoutText(shown, shown.length - 1, column) : "One observation in this range.") + "</p></div>" + plot +
    '<p class="mkt-caption">' + escapeHtml(first.date) + " to " + escapeHtml(last.date) + " · " + shown.length + " " + noun + " · low " + escapeHtml(textOf(low)) + " · high " +
    escapeHtml(textOf(high)) + (ecb ? " · changes calculated here" : "") + "</p>" + table + "</article>";
}

/** Compact tape of the saved ECB pairs, for quick selection. */
export function tapeMarkup(published, selected = "") {
  return watchlistRows(published).map((row) => {
    const dir = changeDirection(row.change);
    const pctText = row.change === null ? "—" : (row.change > 0 ? "+" : "") + row.percent.toFixed(2) + "%";
    return '<button type="button" class="mkt-tick" data-mkt-pick="' + escapeHtml(row.key) + '" aria-pressed="' + (row.key === selected) + '" aria-label="' +
      escapeHtml(row.symbol + " " + row.text + ", ECB reference rate at " + row.date) + '"><span>' + escapeHtml(row.symbol) + '</span><span class="mkt-num">' +
      escapeHtml(row.text) + '</span><span class="mkt-num" data-dir="' + dir + '">' + pctText + "</span></button>";
  }).join("");
}

/** Provider state: what each source is, how old it is and what is not connected. */
export function providerMarkup({ sourceStatus = {}, demo = false, observations = [], file = null, now = Date.now() } = {}) {
  const latest = ECB_SNAPSHOT.rows.at(-1)[0];
  const ecbAge = ageLabel(latest, now, "Latest rate");
  const link = (url, label) => '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + label + " ↗</a>";
  const fileLine = file
    ? escapeHtml(file.name) + " · " + file.count + (file.count === 1 ? " instrument" : " instruments") + " · unverified · stays in this tab"
    : "No file loaded. Import daily closes to chart them here.";
  return '<ul class="mkt-providers">' +
    '<li data-state="' + ecbAge.state + '"><strong>ECB reference rates</strong><span>Saved copy, not live · ' + escapeHtml(ecbAge.text) + " · retrieved " +
    escapeHtml(ECB_SNAPSHOT.retrievedOn) + "</span><span>For information only. " + link(ECB_SNAPSHOT.pageUrl, "Current rates") + " · " + link(ECB_SNAPSHOT.termsUrl, "Reuse terms") + "</span></li>" +
    '<li data-state="' + (file ? "file" : "none") + '"><strong>Your file</strong><span>' + fileLine + "</span></li>" +
    '<li data-state="off"><strong>Live quotes</strong><span>Not connected. Live Map has no exchange quote feed, so no prices stream here.</span></li></ul>' +
    renderSourceStatus(sourceStatus, demo) + (demo ? "" : renderSeriesObservations(observations));
}

/** Terminal frame added inside the existing dialog. The original controls are moved into it. */
export function terminalFrame() {
  const latest = ECB_SNAPSHOT.rows.at(-1)[0];
  return '<div class="mkt-term" data-mkt-term>' +
    '<header class="mkt-bar"><div class="mkt-brand" data-mkt-brand></div>' +
    '<p class="mkt-chips"><span class="mkt-chip" data-kind="snapshot">ECB saved copy · ' + latest + '</span><span class="mkt-chip" data-kind="off">No live quotes</span></p>' +
    '<div class="mkt-tape" data-mkt-tape role="group" aria-label="ECB reference rates, latest saved"></div><div class="mkt-close" data-mkt-close></div></header>' +
    '<aside class="mkt-rail" data-mkt-rail aria-label="Instruments">' +
    '<section class="mkt-panel" data-mkt-rates aria-labelledby="mktRatesTitle"><h3 class="mkt-h" id="mktRatesTitle">ECB reference rates <small>per 1 EUR</small></h3>' +
    '<p class="mkt-note">Euro foreign exchange reference rates, saved copy, not live: latest date ' + latest + ", retrieved " + ECB_SNAPSHOT.retrievedOn +
    ". For information only. Separate from your file. Changes are calculated here. Source: ECB statistics.</p><div data-published-list></div></section></aside>" +
    '<section class="mkt-stage" data-mkt-stage aria-label="Selected instrument"><div data-published-chart tabindex="-1"></div></section>' +
    '<div class="mkt-reports" data-mkt-reports></div>' +
    '<aside class="mkt-side" aria-labelledby="mktProvidersTitle"><section class="mkt-panel"><h3 class="mkt-h" id="mktProvidersTitle">Sources and status</h3>' +
    '<div data-provider-state></div></section></aside>' +
    '<p class="mkt-sr" aria-live="polite" data-mkt-announce></p></div>';
}

/**
 * Pointer and keyboard reading for the plot inside `box`. `current()` returns the points on
 * screen and their column name, or null when the box is empty.
 */
export function bindReading(box, current) {
  const read = (plot, index) => {
    const view = current();
    if (!view || view.points.length < 2) return;
    moveCursor(plot, view.points, index, { column: view.column, readout: box.querySelector?.("[data-mkt-readout]") });
  };
  const pointer = (event) => {
    const plot = event.target?.closest?.("[data-mkt-plot]");
    const area = plot?.querySelector(".mkt-plot-area");
    const view = current();
    if (!area || !view) return;
    read(plot, cursorFromPointer(event.clientX, area.getBoundingClientRect(), view.points.length));
  };
  box.addEventListener("pointermove", pointer);
  box.addEventListener("pointerdown", pointer);
  box.addEventListener("keydown", (event) => {
    const plot = event.target?.closest?.("[data-mkt-plot]");
    const view = current();
    if (!plot || !view) return;
    const next = cursorFromKey(event.key, Number(plot.getAttribute("aria-valuenow")) - 1, view.points.length);
    if (next === null) return;
    event.preventDefault();
    read(plot, next);
  });
}
