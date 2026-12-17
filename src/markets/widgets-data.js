// Widgets backed by public data through /api/market-data: currencies, yield curve, official rates,
// crypto and futures positioning. Each shows its source and data time in the footer.
import { ECB_SNAPSHOT, ecbSeries } from "../dashboards/ecb-reference-rates.js";
import { cursorFromKey, cursorFromPointer, difference, effectiveRange, moveCursor, plotMarkup, rangeOptions, rangePoints } from "../dashboards/closing-prices.js";
import { renderSeriesObservations } from "../dashboards/finance-reports.js";
import { dirOf, esc, fmt, fmtSigned, loadInto } from "./widget-kit.js";

const SRC = {
  frankfurter: { name: "Frankfurter / ECB reference rates", url: "https://frankfurter.dev" },
  ecbCopy: { name: "ECB saved copy in Live Map", url: ECB_SNAPSHOT.pageUrl },
};

function snapshotRows() {
  const last = ECB_SNAPSHOT.rows.at(-1), before = ECB_SNAPSHOT.rows.at(-2);
  return ECB_SNAPSHOT.currencies.map((currency, i) => ({ currency, rate: Number(last[i + 1]), previous: Number(before[i + 1]), text: last[i + 1] }));
}
const changeCells = (rate, previous, places) => {
  const change = typeof rate === "number" && typeof previous === "number" ? rate - previous : null;
  const percent = change !== null && previous !== 0 ? (change / previous) * 100 : null;
  return '<td data-dir="' + dirOf(change) + '">' + fmtSigned(change, places) + '</td><td data-dir="' + dirOf(percent) + '">' + fmtSigned(percent, 2, "%") + "</td>";
};
const fxTable = (rows, selected) => '<div class="mw-scroll"><table class="mw-table"><caption class="mw-sr">Units of each currency per 1 euro</caption><thead><tr><th scope="col">Per 1 EUR</th><th scope="col">Rate</th><th scope="col">Change</th><th scope="col">Change %</th></tr></thead><tbody>' +
  rows.map((r) => '<tr' + (r.currency === selected ? ' class="is-selected"' : "") + '><th scope="row"><button type="button" data-pair="' + esc(r.currency) + '" aria-pressed="' + (r.currency === selected) + '">EUR/' + esc(r.currency) + "</button></th><td>" +
    fmt(r.rate, r.rate >= 100 ? 2 : 4) + "</td>" + changeCells(r.rate, r.previous, r.rate >= 100 ? 2 : 4) + "</tr>").join("") + "</tbody></table></div>";

export const fxWidget = {
  type: "fx", title: "FX reference rates", w: 5, h: 6, minW: 3, minH: 3,
  mount(api) {
    const draw = () => api.body.querySelectorAll("[data-pair]").forEach((b) => { const on = b.dataset.pair === api.session.get("fxPair"); b.setAttribute("aria-pressed", String(on)); b.closest("tr").classList.toggle("is-selected", on); });
    api.body.addEventListener("click", (event) => {
      const pair = event.target.closest("[data-pair]")?.dataset.pair;
      if (pair) { api.session.set("fxPair", pair); draw(); }
      if (event.target.closest("[data-retry]")) api.refresh();
    });
    const off = api.session.on("fxPair", draw);
    api.onDestroy(off);
    const run = () => loadInto(api, {
      dataset: "fx-latest", staleDays: 5,
      isEmpty: (d) => !d.rates || !Object.keys(d.rates).length,
      render: (d) => fxTable(Object.entries(d.rates).filter(([, v]) => v !== null).map(([currency, rate]) => ({ currency, rate, previous: d.previous?.[currency]?.close ?? null })), api.session.get("fxPair")) +
        '<p class="mw-note">Euro foreign exchange reference rates, published by the ECB about 16:00 CET on working days. Change is against the previous publication day' + (d.previous ? "" : " (unavailable now)") + ". Informational, not for transactions.</p>",
      fallback: () => ({ html: fxTable(snapshotRows(), api.session.get("fxPair")), asOf: ECB_SNAPSHOT.rows.at(-1)[0], source: SRC.ecbCopy, note: "Showing the saved ECB copy for seven currencies, retrieved " + ECB_SNAPSHOT.retrievedOn + "." }),
    }).then(draw);
    run();
    return { refresh: run };
  },
};

export const fxChartWidget = {
  type: "fx-chart", title: "FX chart", w: 5, h: 6, minW: 3, minH: 4,
  mount(api) {
    let range = api.options.range || "3M";
    let points = [];
    const paint = () => {
      const pair = api.session.get("fxPair") || "USD";
            if (points.length < 2) return;
      const warn = api.body.querySelector(".mw-warn")?.outerHTML || "";
      const used = effectiveRange(points, range);
      const shown = rangePoints(points, used);
      const diff = shown.length > 1 ? difference(shown[0], shown.at(-1)) : null;
      api.body.innerHTML = warn + '<div class="mw-chart-head"><strong>EUR/' + esc(pair) + '</strong><span class="mw-readout" data-readout aria-live="off"></span></div>' +
        '<div class="mw-ranges" role="group" aria-label="Range">' + rangeOptions(points).map((o) => '<button type="button" data-range="' + o.id + '" aria-pressed="' + (o.id === used) + '"' + (o.enabled ? "" : " disabled") + ">" + o.id + "</button>").join("") + "</div>" +
        plotMarkup(shown, { column: "Rate", label: "EUR/" + pair, noun: "rates" }) + (diff ? '<p class="mw-note">Change over range: <span data-dir="' + diff.dir + '">' + esc(diff.text) + "</span></p>" : "");
      const plot = api.body.querySelector("[data-mkt-plot]");
      if (!plot) return;
      const readout = api.body.querySelector("[data-readout]");
      let index = shown.length - 1;
      plot.addEventListener("keydown", (e) => { const n = cursorFromKey(e.key, index, shown.length); if (n !== null) { e.preventDefault(); index = n; moveCursor(plot, shown, index, { column: "Rate", readout }); } });
      plot.addEventListener("pointermove", (e) => { index = cursorFromPointer(e.clientX, plot.querySelector(".mkt-plot-area").getBoundingClientRect(), shown.length); moveCursor(plot, shown, index, { column: "Rate", readout }); });
      moveCursor(plot, shown, index, { column: "Rate", readout });
    };
    api.body.addEventListener("click", (event) => {
      const id = event.target.closest("[data-range]")?.dataset.range;
      if (id) { range = id; api.setOption("range", id); paint(); }
      if (event.target.closest("[data-retry]")) api.refresh();
    });
    const run = () => {
      const pair = api.session.get("fxPair") || "USD";
      return loadInto(api, {
        dataset: "fx-series", params: { symbols: pair, days: 400 }, staleDays: 5,
        isEmpty: (d) => !(d.series?.[pair]?.length > 1),
        emptyText: "The source has no history for this currency.",
        render: (d) => { points = d.series[pair]; return null; },
        after: () => paint(),
        fallback: () => {
          const series = ecbSeries().get("EUR/" + pair + " · ECB · " + pair);
          if (!series) return null;
          points = series;
          return { html: "", asOf: series.at(-1).date, source: SRC.ecbCopy, note: "Showing the saved ECB copy (" + series.length + " business days)." };
        },
      });
    };
    api.onDestroy(api.session.on("fxPair", run));
    run();
    return { refresh: run };
  },
};

const TENOR_GAP = ["1M", "1.5M", "2M", "3M", "4M", "6M", "1Y", "2Y", "3Y", "5Y", "7Y", "10Y", "20Y", "30Y"];
function curveSvg(rows) {
  const latest = rows.at(-1), prev = rows.at(-2);
  const values = rows.flatMap((r) => Object.values(r.rates)).filter((v) => v !== null);
  const lo = Math.min(...values), hi = Math.max(...values), span = hi - lo || 1;
  const x = (i) => 20 + (i * 260) / (TENOR_GAP.length - 1), y = (v) => 10 + 90 * (1 - (v - lo) / span);
  const path = (row) => TENOR_GAP.map((t, i) => (row.rates[t] === null ? null : [i, row.rates[t]])).filter(Boolean).map(([i, v], k, all) => (k && all[k - 1][0] !== i - 1 ? "M" : k ? "L" : "M") + x(i).toFixed(1) + " " + y(v).toFixed(1)).join(" ");
  return '<svg class="mw-curve" viewBox="0 0 290 125" role="img" aria-label="Treasury par yield curve on ' + esc(latest.date) + ' against ' + esc(prev?.date || "no earlier day") + '. Maturities are evenly spaced.">' +
    (prev ? '<path d="' + path(prev) + '" class="mw-curve-prev" vector-effect="non-scaling-stroke"/>' : "") + '<path d="' + path(latest) + '" class="mw-curve-now" vector-effect="non-scaling-stroke"/>' +
    TENOR_GAP.filter((_, i) => i % 3 === 0 || i === TENOR_GAP.length - 1).map((t) => '<text x="' + x(TENOR_GAP.indexOf(t)) + '" y="118" text-anchor="middle">' + t + "</text>").join("") +
    '<text x="2" y="14">' + hi.toFixed(2) + '</text><text x="2" y="100">' + lo.toFixed(2) + "</text></svg>";
}
export const treasuryWidget = {
  type: "treasury", title: "US Treasury yield curve", w: 4, h: 6, minW: 3, minH: 4,
  mount(api) {
    api.body.addEventListener("click", (e) => { if (e.target.closest("[data-retry]")) api.refresh(); });
    const run = () => loadInto(api, {
      dataset: "treasury-yield", staleDays: 5,
      isEmpty: (d) => !d.rows?.length,
      render: (d) => {
        const latest = d.rows.at(-1), prev = d.rows.at(-2);
        const spread = latest.rates["10Y"] !== null && latest.rates["2Y"] !== null ? (latest.rates["10Y"] - latest.rates["2Y"]) * 100 : null;
        return curveSvg(d.rows) + '<p class="mw-legend"><span class="mw-key now"></span>' + esc(latest.date) + (prev ? ' <span class="mw-key prev"></span>' + esc(prev.date) : "") + "</p>" +
          '<div class="mw-scroll"><table class="mw-table"><thead><tr><th scope="col">Maturity</th><th scope="col">Yield %</th><th scope="col">Change, bp</th></tr></thead><tbody>' +
          TENOR_GAP.map((t) => { const now = latest.rates[t], was = prev?.rates[t] ?? null, bp = now !== null && was !== null ? (now - was) * 100 : null;
            return "<tr><th scope=\"row\">" + t + "</th><td>" + fmt(now) + '</td><td data-dir="' + dirOf(bp) + '">' + fmtSigned(bp, 0) + "</td></tr>"; }).join("") +
          '</tbody></table></div><p class="mw-note">10Y minus 2Y: ' + (spread === null ? "Unknown" : fmtSigned(spread, 0) + " bp") + ". Par yields, percent per year, as published after the close.</p>";
      },
    });
    run();
    return { refresh: run };
  },
};

export const officialRatesWidget = {
  type: "official-rates", title: "Official rates", w: 4, h: 5, minW: 3, minH: 3,
  mount(api) {
    api.body.addEventListener("click", (e) => { if (e.target.closest("[data-retry]")) api.refresh(); });
    const run = () => loadInto(api, {
      dataset: "ecb-rates",
      isEmpty: (d) => !d.rates?.some((r) => r.value !== null),
      after: (d) => { if (d?.partial) api.status({ state: "stale", source: d.source, asOf: d.asOf, note: "some series missing or saved" }); },
      render: (d) => {
        const loaded = (api.env.getState()?.events || []).filter((e) => e.seriesId);
        const fred = renderSeriesObservations(loaded);
        return '<div class="mw-scroll"><table class="mw-table"><thead><tr><th scope="col">ECB rate</th><th scope="col">Level %</th><th scope="col">Dated</th><th scope="col">Before that</th></tr></thead><tbody>' +
          d.rates.map((r) => r.error ? "<tr><th scope=\"row\">" + esc(r.name) + '</th><td colspan="3" data-dir="unknown">The ECB did not answer for this series (' + esc(r.error) + "). Not shown, not guessed.</td></tr>" :
            "<tr><th scope=\"row\">" + esc(r.name) + "</th><td>" + fmt(r.value, 3) + (r.stale ? ' <small title="' + esc(r.staleReason || "") + '">saved copy</small>' : "") + "</td><td>" + esc(r.date || "Unknown") + "</td><td>" + (r.previous ? fmt(r.previous.value, 3) + " to " + esc(r.previous.date) : "Not in the last 400 observations") + "</td></tr>").join("") +
          "</tbody></table></div>" + (d.partial ? '<p class="mw-warn" role="status">Some ECB series did not answer in time. ' + esc(d.rates.filter((r) => r.stale).map((r) => r.name + ": " + r.staleReason).join("; ")) + "</p>" : "") + (fred || '<p class="mw-note">Federal Reserve and other US rates need the FRED server key (' + '<code>FRED_API_KEY</code>). Not shown, not guessed.</p>');
      },
    });
    run();
    return { refresh: run };
  },
};

export const cryptoWidget = {
  type: "crypto", title: "Crypto prices", w: 5, h: 5, minW: 3, minH: 3,
  mount(api) {
    api.body.addEventListener("click", (e) => { if (e.target.closest("[data-retry]")) api.refresh(); });
    const run = () => loadInto(api, {
      dataset: "crypto", staleDays: 1,
      isEmpty: (d) => !d.products?.length,
      render: (d) => '<div class="mw-scroll"><table class="mw-table"><thead><tr><th scope="col">Pair</th><th scope="col">Last</th><th scope="col">24 h %</th><th scope="col">High</th><th scope="col">Low</th></tr></thead><tbody>' +
        d.products.map((p) => p.error ? "<tr><th scope=\"row\">" + esc(p.id) + '</th><td colspan="4">Unavailable</td></tr>' :
          "<tr><th scope=\"row\">" + esc(p.id) + "</th><td>" + fmt(p.last, p.last < 10 ? 4 : 2) + '</td><td data-dir="' + dirOf(p.percent) + '">' + fmtSigned(p.percent, 2, "%") + "</td><td>" + fmt(p.high, p.high < 10 ? 4 : 2) + "</td><td>" + fmt(p.low, p.low < 10 ? 4 : 2) + "</td></tr>").join("") +
        '</tbody></table></div><p class="mw-note">One exchange\'s last trade and rolling 24 hour range, not a market-wide price. The server caches for 15 seconds.</p>',
    });
    run();
    return { refresh: run };
  },
};

export const commoditiesWidget = {
  type: "commodities", title: "Commodities and energy", w: 7, h: 6, minW: 4, minH: 3,
  mount(api) {
    api.body.addEventListener("click", (e) => { if (e.target.closest("[data-retry]")) api.refresh(); });
    const run = () => loadInto(api, {
      dataset: "cftc-cot", staleDays: 10,
      isEmpty: (d) => !d.markets?.some((m) => m.latest),
      render: (d) => {
        const eia = renderSeriesObservations((api.env.getState()?.events || []).filter((e) => e.seriesId));
        return '<p class="mw-note">Spot and futures prices are not shown: no free source with display rights is connected. These are positioning figures from the CFTC weekly report (as of Tuesday).</p><div class="mw-scroll"><table class="mw-table"><thead><tr><th scope="col">Market</th><th scope="col">Report date</th><th scope="col">Speculator net</th><th scope="col">Week change</th><th scope="col">Open interest</th></tr></thead><tbody>' +
          d.markets.map((m) => { const l = m.latest, p = m.previous, c = l && p && l.nonCommercialNet !== null && p.nonCommercialNet !== null ? l.nonCommercialNet - p.nonCommercialNet : null;
            return "<tr><th scope=\"row\">" + esc(m.name) + "</th><td>" + esc(l?.date || "Unknown") + "</td><td>" + fmt(l?.nonCommercialNet ?? null, 0) + '</td><td data-dir="' + dirOf(c) + '">' + fmtSigned(c, 0) + "</td><td>" + fmt(l?.openInterest ?? null, 0) + "</td></tr>"; }).join("") +
          "</tbody></table></div><p class=\"mw-note\">Speculator net means non-commercial long minus short contracts. Contracts, not dollars." + (eia ? "" : " EIA and FRED energy series need <code>EIA_API_KEY</code> and <code>FRED_API_KEY</code> on the server.") + "</p>" + eia;
      },
    });
    run();
    return { refresh: run };
  },
};
