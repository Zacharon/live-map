// Research widgets for the Markets workspace: company financials, screener, insider filings, macro
// explorer, chart studies and a portfolio scenario. Each one loads only after it is mounted, names
// its source and data time in the footer, and shows unknown values as Unknown.
import { ecbSeries } from "../dashboards/ecb-reference-rates.js";
import { loadHoldings } from "../markets/portfolio.js";
import { valuePortfolio } from "../markets/portfolio.js";
import { dirOf, esc, fmt, fmtSigned, link, loadInto, messageHtml } from "../markets/widget-kit.js";
import { bindChart, chartMarkup, miniBars, valueText } from "./chart.js";
import { TRANSACTION_CODES } from "./insiders.js";
import { MACRO_SERIES, MACRO_SOURCES, lastKnown } from "./macro.js";
import { SCENARIO_ASSUMPTIONS, allocation, correlation, portfolioVolatility, volatility } from "./scenario.js";
import { SCREEN_SORTS } from "./sec-xbrl.js";
import { STUDY_DEFS, alignSeries, formatStudyList, parseStudyList, rebase, runStudy } from "./studies.js";

const PORTFOLIO_KEY = "live-map.markets.portfolio.v1";
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const viaResearch = (api) => ({ ...api, client: api.research });
const pct = (v, places = 1) => (isNum(v) ? fmt(v, places) + "%" : "Unknown");
const money = (v) => (isNum(v) ? (v < 0 ? "-" : "") + "$" + valueText(Math.abs(v)) : "Unknown");
const cellText = (v, unit) => (!isNum(v) ? "Unknown" : unit === "USD" ? money(v) : unit === "USD/shares" ? "$" + fmt(v, 2) : valueText(v));
const retry = (api) => api.body.addEventListener("click", (e) => { if (e.target.closest("[data-retry]")) api.refresh(); });

/** Company picker shared by the company and insider widgets: search box plus results. */
function pickerHtml(id, results, query) {
  return '<form class="mw-form rs-search" data-search><label for="' + id + '-q">Ticker or company name</label><span class="rs-row"><input id="' + id + '-q" name="q" maxlength="40" autocomplete="off" value="' + esc(query || "") + '" placeholder="AAPL or Apple"><button type="submit">Search</button></span></form>' +
    (results ? (results.length ? '<ul class="rs-results">' + results.map((r) => '<li><button type="button" data-cik="' + r.cik + '" data-ticker="' + esc(r.ticker) + '" data-name="' + esc(r.name) + '"><b>' + esc(r.ticker) + "</b> " + esc(r.name) + "</button></li>").join("") + "</ul>" : '<p class="mw-note" role="status">No SEC filer matches that ticker or name.</p>') : "");
}
async function runSearch(api, q) {
  const r = await api.research.load("company-search", { q });
  if (r.state === "needs-setup") return { setup: r.data };
  if (r.state === "failed") return { error: r.error };
  return { results: r.data.results };
}
function wirePicker(api, onPick, getQuery, setResults) {
  api.body.addEventListener("submit", async (e) => {
    if (!e.target.closest("[data-search]")) return;
    e.preventDefault();
    const q = new FormData(e.target).get("q").trim();
    if (!q) return;
    getQuery(q);
    const out = await runSearch(api, q);
    if (api.signal.aborted) return;
    setResults(out);
  });
  api.body.addEventListener("click", (e) => {
    const b = e.target.closest("[data-cik]");
    if (b) onPick({ cik: Number(b.dataset.cik), ticker: b.dataset.ticker, name: b.dataset.name });
  });
}

// ---------------- Company financials ----------------
export const companyWidget = {
  type: "company", title: "Company financials (SEC)", w: 8, h: 8, minW: 4, minH: 5,
  mount(api) {
    let view = api.options.view || "income", span = api.options.span || "annual", query = "", results = null, setup = null, searchError = "";
    const current = () => api.session.get("company") || (api.options.cik ? { cik: api.options.cik, ticker: api.options.ticker || "", name: "" } : null);
    const paintPicker = () => {
      const c = current();
      const head = setup ? messageHtml("needs-setup", setup.message, { names: setup.needs }) : searchError ? '<p class="mw-warn" role="alert">Search failed: ' + esc(searchError) + "</p>" : "";
      return head + pickerHtml(api.id, results, query) + (c ? "" : messageHtml("empty", "Search for a US-listed company. Figures come from its own XBRL filings with the SEC."));
    };
    const run = async () => {
      const c = current();
      if (!c) { api.body.innerHTML = paintPicker(); api.status({ state: setup ? "needs-setup" : "empty", source: { name: "SEC EDGAR" } }); return; }
      const picker = paintPicker();
      await loadInto(viaResearch(api), {
        dataset: "company", params: { cik: c.cik, span },
        render: (d) => picker + companyHtml(d, view, span),
        after: () => api.announce?.("Financials loaded."),
      });
      if (!api.body.querySelector("[data-search]")) api.body.insertAdjacentHTML("afterbegin", picker);
    };
    api.body.addEventListener("click", (e) => {
      const v = e.target.closest("[data-view]")?.dataset.view;
      if (v) { view = v; api.setOption("view", v); run(); }
      const s = e.target.closest("[data-span]")?.dataset.span;
      if (s && s !== span) { span = s; api.setOption("span", s); run(); }
      if (e.target.closest("[data-retry]")) api.refresh();
    });
    wirePicker(api, (c) => { results = null; api.session.set("company", c); api.setOption("cik", c.cik); api.setOption("ticker", c.ticker); }, (q) => { query = q; }, (out) => {
      setup = out.setup || null; searchError = out.error || ""; results = out.results || null; run();
    });
    api.onDestroy(api.session.on("company", run));
    run();
    return { refresh: run };
  },
};

function companyHtml(d, view, span) {
  const c = d.company;
  const head = '<div class="rs-co"><h4>' + esc(c.name) + "</h4><p class=\"mw-note\">CIK " + c.cik + (c.tickers?.length ? " · " + esc(c.tickers.join(", ")) : "") + (c.sicDescription ? " · " + esc(c.sicDescription) : "") + (c.fiscalYearEnd ? " · fiscal year ends " + esc(c.fiscalYearEnd.slice(0, 2) + "-" + c.fiscalYearEnd.slice(2)) : "") + "</p></div>";
  if (d.noXbrl || !d.financials?.periods?.length) return head + messageHtml("empty", "This filer has no XBRL financial data at the SEC, or none in us-gaap. Nothing is estimated.") + filingsHtml(d.filings);
  const f = d.financials;
  const views = [["income", "Income"], ["balance", "Balance"], ["cash", "Cash flow"], ["ratios", "Ratios"]];
  const bar = '<div class="rs-toggles"><div class="mw-ranges" role="group" aria-label="Period">' + [["annual", "Annual"], ["quarterly", "Quarterly"]].map(([id, label]) => '<button type="button" data-span="' + id + '" aria-pressed="' + (span === id) + '">' + label + "</button>").join("") +
    '</div><div class="mw-ranges" role="group" aria-label="Statement">' + views.map(([id, label]) => '<button type="button" data-view="' + id + '" aria-pressed="' + (view === id) + '">' + label + "</button>").join("") + "</div></div>";
  const cols = f.periods;
  const thead = "<thead><tr><th scope=\"col\">" + (span === "annual" ? "Fiscal year" : "Quarter") + "</th>" + cols.map((p) => '<th scope="col" title="' + esc(p.start + " to " + p.end) + '">' + esc(p.label) + "<small> " + esc(p.end) + "</small></th>").join("") + "</tr></thead>";
  let table;
  if (view === "ratios") {
    table = '<table class="mw-table rs-fin">' + thead + "<tbody>" + f.ratios.map((r) => "<tr><th scope=\"row\">" + esc(r.label) + '<small class="rs-formula">' + esc(r.formula) + "</small></th>" +
      r.values.map((v) => "<td>" + (r.percent ? pct(v) : r.money ? money(v) : isNum(v) ? fmt(v, 2) : "Unknown") + "</td>").join("") + "</tr>").join("") + "</tbody></table>";
  } else {
    const st = f.statements.find((s) => s.id === view);
    table = '<table class="mw-table rs-fin">' + thead + "<tbody>" + st.lines.map((l) => "<tr><th scope=\"row\">" + esc(l.label) + '<small class="rs-formula">' + (l.tagsUsed.length ? "Tag: " + esc(l.tagsUsed.join(", then ")) : "No candidate tag filed") + "</small></th>" +
      l.cells.map((cell) => !cell ? '<td data-dir="unknown">Unknown</td>' : '<td title="' + esc(cell.tag + ", " + (cell.form || "form unknown") + " filed " + cell.filed + (cell.restated ? "; earlier filing (" + cell.restated.filed + ") said " + cellText(cell.restated.v, l.unit) : "")) + '">' +
        esc(cellText(cell.v, l.unit)) + (cell.restated ? '<sup class="rs-restated" aria-label="restated">r</sup>' : "") + "</td>").join("") + "</tr>").join("") + "</tbody></table>";
  }
  const rev = f.statements[0].lines.find((l) => l.id === "revenue"), ni = f.statements[0].lines.find((l) => l.id === "netIncome");
  const oldestFirst = (line) => [...line.cells].map((cell, i) => ({ label: cols[i].label, value: cell?.v ?? null })).reverse();
  const charts = '<div class="rs-minis"><figure><figcaption>Revenue</figcaption>' + miniBars(oldestFirst(rev), { label: "Revenue by period, oldest first" }) + '</figure><figure><figcaption>Net income</figcaption>' + miniBars(oldestFirst(ni), { label: "Net income by period, oldest first" }) + "</figure></div>";
  const restated = f.restatements.length ? '<details class="mw-assume"><summary>' + f.restatements.length + " restated value" + (f.restatements.length === 1 ? "" : "s") + " (marked r)</summary><ul>" + f.restatements.slice(0, 12).map((r) => "<li>" + esc(r.line + ", " + r.period + ": shown " + valueText(r.shown) + " (filed " + r.filed + "), earlier " + valueText(r.earlier) + " (filed " + r.earlierFiled + ")") + "</li>").join("") + "</ul></details>" : "";
  return head + bar + charts + '<div class="mw-scroll">' + table + "</div>" + restated + '<ul class="rs-notes">' + f.notes.map((n) => "<li>" + esc(n) + "</li>").join("") + "</ul>" + filingsHtml(d.filings);
}

function filingsHtml(filings = []) {
  if (!filings.length) return "";
  return '<details class="mw-assume"><summary>Recent filings</summary><ul class="mw-list">' + filings.map((f) => "<li><time>" + esc(f.filed || "") + "</time><span>" + link(f.indexUrl, f.form) + (f.documentUrl ? " · " + link(f.documentUrl, "document") : "") + (f.description ? " <small>" + esc(f.description) + "</small>" : "") + "</span></li>").join("") + "</ul></details>";
}

// ---------------- Screener ----------------
const SORT_LABELS = { revenue: "Revenue", revenueGrowth: "Revenue growth", netIncome: "Net income", netIncomeGrowth: "Net income growth", netMargin: "Net margin", operatingMargin: "Operating margin", assets: "Total assets", longTermDebt: "Long-term debt", debtToEquity: "Debt to equity", name: "Name" };
export const screenerWidget = {
  type: "screener", title: "Screener (SEC frames)", w: 8, h: 8, minW: 4, minH: 5,
  mount(api) {
    const o = api.options;
    let settings = { year: o.year || "", sort: o.sort || "revenue", order: o.order || "desc", minRevenue: o.minRevenue ?? "", minGrowth: o.minGrowth ?? "", minNetMargin: o.minNetMargin ?? "", maxDebtToEquity: o.maxDebtToEquity ?? "", q: "" };
    const thisYear = new Date(api.now()).getUTCFullYear();
    const form = () => '<form class="mw-form rs-screen" data-screen>' +
      '<label>Year<select name="year"><option value="">Latest full</option>' + Array.from({ length: 12 }, (_, i) => thisYear - 1 - i).map((y) => '<option value="' + y + '"' + (String(settings.year) === String(y) ? " selected" : "") + ">" + y + "</option>").join("") + "</select></label>" +
      '<label>Sort by<select name="sort">' + SCREEN_SORTS.map((s) => '<option value="' + s + '"' + (s === settings.sort ? " selected" : "") + ">" + SORT_LABELS[s] + "</option>").join("") + "</select></label>" +
      '<label>Order<select name="order"><option value="desc"' + (settings.order === "desc" ? " selected" : "") + '>High first</option><option value="asc"' + (settings.order === "asc" ? " selected" : "") + ">Low first</option></select></label>" +
      '<label>Min revenue, $bn<input name="minRevenue" inputmode="decimal" value="' + esc(settings.minRevenue) + '"></label>' +
      '<label>Min growth %<input name="minGrowth" inputmode="decimal" value="' + esc(settings.minGrowth) + '"></label>' +
      '<label>Min net margin %<input name="minNetMargin" inputmode="decimal" value="' + esc(settings.minNetMargin) + '"></label>' +
      '<label>Max debt/equity<input name="maxDebtToEquity" inputmode="decimal" value="' + esc(settings.maxDebtToEquity) + '"></label>' +
      '<label>Name contains<input name="q" maxlength="40" value="' + esc(settings.q) + '"></label><button type="submit">Screen</button></form>';
    const run = () => {
      const params = { year: settings.year, sort: settings.sort, order: settings.order, limit: 50, q: settings.q,
        minRevenue: settings.minRevenue === "" ? "" : Number(settings.minRevenue) * 1e9, minGrowth: settings.minGrowth, minNetMargin: settings.minNetMargin, maxDebtToEquity: settings.maxDebtToEquity };
      return loadInto(viaResearch(api), {
        dataset: "screen", params,
        isEmpty: (d) => !d.rows?.length, emptyText: "No company passes these filters. Unknown values fail a filter rather than pass it.",
        render: (d) => form() + '<p class="mw-note" role="status">' + d.total + " of " + d.universe + " filers in calendar " + d.year + " frames pass" + (d.total > d.rows.length ? "; showing the first " + d.rows.length : "") + ".</p>" +
          '<div class="mw-scroll"><table class="mw-table rs-fin"><thead><tr><th scope="col">Company</th><th scope="col">Revenue</th><th scope="col">Growth</th><th scope="col">Net income</th><th scope="col">Net margin</th><th scope="col">Op. margin</th><th scope="col">Assets</th><th scope="col">LT debt</th><th scope="col">D/E</th></tr></thead><tbody>' +
          d.rows.map((r) => '<tr><th scope="row"><button type="button" data-open="' + r.cik + '" data-name="' + esc(r.name) + '" title="Open in Company financials">' + esc(r.name) + "</button>" + (r.loc ? "<small> " + esc(r.loc) + "</small>" : "") + '</th><td title="' + esc(r.revenueTag || "no revenue tag") + '">' + money(r.revenue) + '</td><td data-dir="' + dirOf(r.revenueGrowth) + '">' + (isNum(r.revenueGrowth) ? fmtSigned(r.revenueGrowth, 1, "%") : "Unknown") + "</td><td>" + money(r.netIncome) + "</td><td>" + pct(r.netMargin) + "</td><td>" + pct(r.operatingMargin) + "</td><td>" + money(r.assets) + '</td><td title="' + esc(r.debtTag || "") + '">' + money(r.longTermDebt) + "</td><td>" + (isNum(r.debtToEquity) ? fmt(r.debtToEquity, 2) : "Unknown") + "</td></tr>").join("") +
          '</tbody></table></div><ul class="rs-notes">' + d.notes.map((n) => "<li>" + esc(n) + "</li>").join("") + "</ul>",
      }).then(() => { if (!api.body.querySelector("[data-screen]")) api.body.insertAdjacentHTML("afterbegin", form()); });
    };
    api.body.addEventListener("submit", (e) => {
      if (!e.target.closest("[data-screen]")) return;
      e.preventDefault();
      const data = Object.fromEntries(new FormData(e.target));
      for (const k of ["minRevenue", "minGrowth", "minNetMargin", "maxDebtToEquity"]) if (data[k] !== "" && !Number.isFinite(Number(data[k]))) { api.announce?.("Filters must be numbers."); return; }
      settings = { ...settings, ...data };
      for (const k of ["year", "sort", "order", "minRevenue", "minGrowth", "minNetMargin", "maxDebtToEquity"]) api.setOption(k, String(settings[k]));
      run();
    });
    api.body.addEventListener("click", (e) => {
      const b = e.target.closest("[data-open]");
      if (b) { api.session.set("company", { cik: Number(b.dataset.open), ticker: "", name: b.dataset.name }); api.announce?.(b.dataset.name + " sent to Company financials and Insider filings."); }
      if (e.target.closest("[data-retry]")) api.refresh();
    });
    run();
    return { refresh: run };
  },
};

// ---------------- Insider filings ----------------
export const insidersWidget = {
  type: "insiders", title: "Insider filings (Form 4)", w: 7, h: 7, minW: 4, minH: 4,
  mount(api) {
    let query = "", results = null, setup = null, searchError = "";
    const current = () => api.session.get("company") || (api.options.cik ? { cik: api.options.cik, ticker: api.options.ticker || "" } : null);
    const run = async () => {
      const c = current();
      const head = setup ? messageHtml("needs-setup", setup.message, { names: setup.needs }) : searchError ? '<p class="mw-warn" role="alert">Search failed: ' + esc(searchError) + "</p>" : "";
      const picker = head + pickerHtml(api.id + "-i", results, query);
      if (!c) { api.body.innerHTML = picker + messageHtml("empty", "Pick a company. Its latest Form 4 filings are read from the SEC."); api.status({ state: setup ? "needs-setup" : "empty", source: { name: "SEC EDGAR" } }); return; }
      await loadInto(viaResearch(api), {
        dataset: "insiders", params: { cik: c.cik, limit: 8 },
        isEmpty: (d) => !d.filings?.length, emptyText: "No Form 4 filings among this company's recent SEC filings.",
        render: (d) => picker + insidersHtml(d),
      });
      if (!api.body.querySelector("[data-search]")) api.body.insertAdjacentHTML("afterbegin", picker);
    };
    wirePicker(api, (c) => { results = null; api.session.set("company", c); api.setOption("cik", c.cik); api.setOption("ticker", c.ticker); }, (q) => { query = q; }, (out) => { setup = out.setup || null; searchError = out.error || ""; results = out.results || null; run(); });
    retry(api);
    api.onDestroy(api.session.on("company", run));
    run();
    return { refresh: run };
  },
};

function insidersHtml(d) {
  const codes = new Set();
  const rows = d.filings.map((f) => {
    if (f.unavailable || !f.document) return '<section class="rs-f4"><h5>' + esc(f.filed) + " · " + link(f.indexUrl, "Form " + f.form) + '</h5><p class="mw-note">This filing could not be read. Open it at the SEC.</p></section>';
    const doc = f.document;
    const owners = doc.owners.map((o) => esc(o.name || "Name not given") + (o.roles.length ? " <small>(" + esc(o.roles.join(", ")) + ")</small>" : "")).join("; ");
    const tx = doc.transactions.map((t) => {
      if (t.code) codes.add(t.code);
      return "<tr><td>" + esc(t.date || "Unknown") + '</td><td><abbr title="' + esc(t.codeMeaning) + '">' + esc(t.code || "?") + "</abbr></td><td>" + esc(t.security || "Unknown") + (t.derivative ? " <small>derivative</small>" : "") + "</td><td>" + (t.acquiredDisposed === "A" ? "Acquired" : t.acquiredDisposed === "D" ? "Disposed" : "Unknown") +
        "</td><td>" + (isNum(t.shares) ? fmt(t.shares, 0) : "Unknown") + "</td><td>" + (isNum(t.price) ? "$" + fmt(t.price, 2) : "Not reported") + "</td><td>" + (isNum(t.value) ? money(t.value) : "Unknown") + "</td><td>" + (isNum(t.ownedAfter) ? fmt(t.ownedAfter, 0) : "Unknown") + "</td><td>" + (t.ownership === "D" ? "Direct" : t.ownership === "I" ? "Indirect" : "Unknown") + "</td></tr>";
    }).join("");
    return '<section class="rs-f4"><h5>' + esc(f.filed) + " · " + link(f.indexUrl, "Form " + f.form) + " · " + owners + "</h5>" + (doc.rule10b51 ? '<p class="mw-note">The filer checked the box for a Rule 10b5-1 trading plan.</p>' : "") +
      (tx ? '<div class="mw-scroll"><table class="mw-table"><thead><tr><th scope="col">Date</th><th scope="col">Code</th><th scope="col">Security</th><th scope="col">A/D</th><th scope="col">Shares</th><th scope="col">Price</th><th scope="col">Shares x price</th><th scope="col">Owned after</th><th scope="col">Ownership</th></tr></thead><tbody>' + tx + "</tbody></table></div>" : '<p class="mw-note">No transactions in the tables of this filing (holdings only).</p>') + "</section>";
  }).join("");
  const legend = codes.size ? '<dl class="rs-codes">' + [...codes].sort().map((c) => "<dt>" + esc(c) + "</dt><dd>" + esc(TRANSACTION_CODES[c] || "Code not in the SEC list") + "</dd>").join("") + "</dl>" : "";
  return "<h4>" + esc(d.company.name) + "</h4>" + legend + rows +
    '<p class="mw-note">Codes are the SEC\'s (<a href="https://www.sec.gov/edgar/searchedgar/ownershipformcodes.html" target="_blank" rel="noopener noreferrer">list</a>). These rows repeat what was filed. They say nothing about why anyone traded or what they expect. Shares x price uses the reported price; it is not a market value.</p>';
}

// ---------------- Macro explorer ----------------
export const macroWidget = {
  type: "macro", title: "Macro explorer", w: 8, h: 8, minW: 4, minH: 5,
  mount(api) {
    const o = api.options;
    let s = { source: o.source || "worldbank", series: o.series || "NY.GDP.MKTP.KD.ZG", countries: o.countries || "USA,CHN,DEU,JPN,GBR", from: o.from || "" };
    const defaults = { worldbank: ["NY.GDP.MKTP.KD.ZG", "USA,CHN,DEU,JPN,GBR"], eurostat: ["une_rt_m", "EA20,DE,FR,IT,ES"], bls: ["LNS14000000", "USA"] };
    const form = () => '<form class="mw-form rs-macro" data-macro><label>Source<select name="source">' + Object.entries(MACRO_SOURCES).map(([id, m]) => '<option value="' + id + '"' + (id === s.source ? " selected" : "") + ">" + esc(m.name) + "</option>").join("") + "</select></label>" +
      '<label>Series<select name="series">' + MACRO_SERIES[s.source].map((m) => '<option value="' + m.id + '"' + (m.id === s.series ? " selected" : "") + ">" + esc(m.label) + "</option>").join("") +
      (s.source === "worldbank" && !MACRO_SERIES.worldbank.some((m) => m.id === s.series) ? '<option value="' + esc(s.series) + '" selected>' + esc(s.series) + "</option>" : "") + "</select></label>" +
      (s.source === "worldbank" ? '<label>Or indicator code<input name="code" maxlength="40" placeholder="e.g. NY.GDP.PCAP.KD"></label>' : "") +
      (s.source === "bls" ? "" : '<label>' + (s.source === "worldbank" ? "Countries (ISO3)" : "Countries (Eurostat codes)") + '<input name="countries" maxlength="60" value="' + esc(s.countries) + '"></label>') +
      '<label>From year<input name="from" inputmode="numeric" maxlength="4" value="' + esc(s.from) + '"></label><button type="submit">Draw</button></form>';
    const run = () => loadInto(viaResearch(api), {
      dataset: "macro", params: { source: s.source, series: s.series, countries: s.source === "bls" ? "" : s.countries, from: s.from },
      isEmpty: (d) => !d.series?.some((x) => x.points.some((p) => p.value !== null)), emptyText: "The source has no values for these countries and years.",
      render: (d) => {
        const { dates, columns } = alignSeries(d.series.map((x) => ({ points: x.points.map((p) => ({ date: p.date, close: p.value })) })));
        const first = d.series[0];
        const model = remember(api.body, { label: first.label + ", " + first.unit, dates, places: 2, panels: [{ height: 180, lines: d.series.map((x, i) => ({ name: x.countryName, values: columns[i] })) }] });
        const latest = d.series.map((x) => { const p = lastKnown(x); return "<tr><th scope=\"row\">" + esc(x.countryName) + "</th><td>" + (p ? esc(valueText(p.value)) + (p.flag ? " <small>flag " + esc(p.flag) + "</small>" : "") : "Unknown") + "</td><td>" + esc(p?.date || "None") + "</td></tr>"; }).join("");
        const saved = d.snapshot ? '<p class="mw-warn" role="status">The World Bank did not answer. This is the saved copy downloaded on ' + esc(d.asOf) + ' (World Bank data last updated ' + esc(String(d.lastUpdated || "unknown")) + '), not live data. <button type="button" data-retry>Retry</button></p>' : "";
        return form() + saved + "<h4>" + esc(first.label) + ' <small>' + esc(first.unit) + "</small></h4>" + chartMarkup(model) +
          '<table class="mw-table"><thead><tr><th scope="col">Country</th><th scope="col">Latest value</th><th scope="col">Period</th></tr></thead><tbody>' + latest + "</tbody></table>" +
          '<p class="mw-note">' + esc(MACRO_SOURCES[d.sourceId].attribution) + " " + link(MACRO_SOURCES[d.sourceId].licenseUrl, "Terms") + (d.snapshot ? ". Saved copy of " + esc(d.asOf) : d.asOf ? ". Source updated " + esc(String(d.asOf).slice(0, 10)) : "") + (d.sourceId === "eurostat" ? '. A flag "e" means estimated, "p" provisional, as Eurostat marks them' : "") + ". Gaps are gaps, not zeros.</p>";
      },
      after: () => bindChart(api.body, lastModel(api.body)),
    }).then(() => { if (!api.body.querySelector("[data-macro]")) api.body.insertAdjacentHTML("afterbegin", form()); });
    api.body.addEventListener("change", (e) => {
      if (e.target.name !== "source") return;
      s = { ...s, source: e.target.value, series: defaults[e.target.value][0], countries: defaults[e.target.value][1] };
      const f = api.body.querySelector("[data-macro]");
      if (f) f.outerHTML = form();
    });
    api.body.addEventListener("submit", (e) => {
      if (!e.target.closest("[data-macro]")) return;
      e.preventDefault();
      const data = Object.fromEntries(new FormData(e.target));
      const code = String(data.code || "").trim().toUpperCase();
      s = { source: data.source, series: code || data.series, countries: String(data.countries ?? s.countries).toUpperCase().replace(/\s+/g, ""), from: String(data.from || "").trim() };
      for (const k of ["source", "series", "countries", "from"]) api.setOption(k, s[k]);
      run();
    });
    retry(api);
    run();
    return { refresh: run };
  },
};
// The last chart model drawn in a widget body, so the crosshair can be bound after render.
const MODELS = new WeakMap();
function lastModel(root) { return MODELS.get(root) || { dates: [], panels: [] }; }
function remember(root, model) { MODELS.set(root, model); return model; }

// ---------------- Chart studies ----------------
export const studyWidget = {
  type: "study", title: "Chart studies", w: 8, h: 9, minW: 4, minH: 6,
  mount(api) {
    const o = api.options;
    let s = { source: o.source || "fx", symbol: o.symbol || "USD", studies: o.studies || "sma20,bollinger20-2,rsi14", compare: o.compare || "" };
    const sources = async () => {
      const list = [];
      list.push({ id: "fx", label: "ECB reference rates (EUR/xxx)", symbols: ["USD", "JPY", "GBP", "CHF", "CNY", "CAD", "AUD", "SEK", "NOK", "INR"] });
      const crypto = await api.client.load("crypto");
      if (crypto.state !== "needs-setup" && crypto.state !== "failed") list.push({ id: "crypto", label: "Crypto daily closes (server-enabled)", symbols: ["BTC-USD", "ETH-USD", "SOL-USD", "XRP-USD"] });
      const closes = api.session.get("closes");
      if (closes?.size) list.push({ id: "file", label: "Your file, unverified", symbols: [...closes.keys()] });
      return list;
    };
    const loadSeries = async (source, symbol) => {
      if (source === "file") { const pts = api.session.get("closes")?.get(symbol); return pts ? { points: pts, source: { name: "Your file, unverified" }, asOf: pts.at(-1)?.date } : null; }
      if (source === "crypto") {
        const r = await api.client.load("crypto-candles", { product: symbol });
        if (r.state === "failed" || r.state === "needs-setup") return { error: r.state === "needs-setup" ? "Crypto is off on this server." : r.error };
        return { points: r.data.points, source: r.data.source, asOf: r.data.asOf, stale: r.state === "stale" };
      }
      const r = await api.client.load("fx-series", { symbols: symbol, days: 730 });
      if (r.state === "failed") {
        const saved = ecbSeries().get("EUR/" + symbol + " · ECB · " + symbol);
        return saved ? { points: saved, source: { name: "ECB saved copy in Live Map" }, asOf: saved.at(-1).date, stale: true } : { error: r.error };
      }
      return { points: r.data.series?.[symbol] || [], source: r.data.source, asOf: r.data.asOf, stale: r.state === "stale" };
    };
    const run = async () => {
      api.status({ state: "loading" });
      api.body.innerHTML = '<p class="mw-loading" role="status">Loading</p>';
      const list = await sources();
      if (api.signal.aborted) return;
      if (!list.some((x) => x.id === s.source)) s = { ...s, source: "fx", symbol: "USD" };
      const src = list.find((x) => x.id === s.source);
      if (!src.symbols.includes(s.symbol)) s.symbol = src.symbols[0];
      const main = await loadSeries(s.source, s.symbol);
      if (api.signal.aborted) return;
      const studies = parseStudyList(s.studies);
      const formHtml = studyForm(api.id, list, s, studies);
      if (!main || main.error || main.points.length < 2) {
        api.body.innerHTML = formHtml + messageHtml("failed", "No series to chart: " + (main?.error || "fewer than two observations") + ".", { retry: true });
        api.status({ state: "failed", source: main?.source });
        return;
      }
      const compareKeys = s.compare.split("|").filter(Boolean).slice(0, 3);
      const others = [];
      for (const key of compareKeys) { const [cs, ...rest] = key.split(":"); const r = await loadSeries(cs, rest.join(":")); if (r && !r.error && r.points.length > 1) others.push({ name: rest.join(":"), ...r }); }
      if (api.signal.aborted) return;
      let model;
      const notes = [];
      if (others.length) {
        const { dates, columns } = alignSeries([{ points: main.points }, ...others.map((x) => ({ points: x.points }))]);
        model = { label: "Compare, rebased to 100 at each series' first date", dates, places: 2, panels: [{ height: 200, lines: [s.symbol, ...others.map((x) => x.name)].map((name, i) => ({ name: name + " (=100)", values: rebase(columns[i]) })) }] };
        notes.push("Comparison: each series is divided by its own first value and multiplied by 100. Dates are the union of all series; a missing date is a gap.");
      } else {
        const dates = main.points.map((p) => p.date), closes = main.points.map((p) => p.close);
        const priceLines = [{ name: s.symbol, values: closes, style: 0 }];
        const lower = [];
        let style = 1;
        for (const st of studies) {
          try {
            const out = runStudy(st.id, closes, st.params);
            notes.push(out.label + ": " + out.formula);
            if (out.panel === "price") for (const l of out.lines) priceLines.push({ name: l.name, values: l.values, style: style++ });
            else lower.push({ title: out.lines[0].name, height: 90, guides: st.id === "rsi" ? [30, 70] : st.id === "drawdown" || st.id === "change" || st.id === "macd" ? [0] : [], lines: out.lines.map((l, k) => ({ name: l.name, values: l.values, bars: l.bars, style: l.bars ? undefined : k + 1 })) });
          } catch (error) { notes.push(error.message); }
        }
        model = { label: s.symbol + " with studies", dates, places: closes.some((v) => v < 10) ? 4 : 2, panels: [{ height: 190, lines: priceLines }, ...lower] };
      }
      remember(api.body, model);
      api.body.innerHTML = formHtml + chartMarkup(model) + '<ul class="rs-notes">' + notes.map((n) => "<li>" + esc(n) + "</li>").join("") + "<li>Studies describe past prices. They are not signals or advice.</li></ul>";
      bindChart(api.body, model);
      api.status({ state: main.stale ? "stale" : s.source === "file" ? "local" : "ok", source: main.source, asOf: main.asOf });
    };
    api.body.addEventListener("submit", (e) => {
      if (!e.target.closest("[data-study]")) return;
      e.preventDefault();
      const f = new FormData(e.target);
      const chosen = Object.keys(STUDY_DEFS).filter((id) => f.get("on-" + id)).map((id) => ({ id, params: Object.fromEntries(STUDY_DEFS[id].params.map((q) => [q.id, Number(f.get(id + "-" + q.id)) || q.value])) }));
      const source = String(f.get("source")), symbol = String(f.get("symbol"));
      const cmp = f.getAll("compare").map(String).filter((k) => k !== source + ":" + symbol).slice(0, 3);
      s = { source, symbol, studies: formatStudyList(chosen), compare: cmp.join("|") };
      for (const k of ["source", "symbol", "studies", "compare"]) api.setOption(k, s[k].slice(0, 160));
      run();
    });
    api.body.addEventListener("change", (e) => {
      if (e.target.name !== "source") return;
      s = { ...s, source: e.target.value, symbol: "" };
      run();
    });
    retry(api);
    api.onDestroy(api.session.on("closes", run));
    run();
    return { refresh: run };
  },
};

function studyForm(id, sources, s, studies) {
  const src = sources.find((x) => x.id === s.source);
  const on = Object.fromEntries(studies.map((x) => [x.id, x.params]));
  const compareChoices = sources.flatMap((x) => x.symbols.map((sym) => [x.id + ":" + sym, (x.id === "file" ? sym.split(" · ")[0] : sym) + " · " + x.label.split(" (")[0]])).filter(([k]) => k !== s.source + ":" + s.symbol).slice(0, 24);
  const compared = new Set(s.compare.split("|").filter(Boolean));
  return '<form class="mw-form rs-study" data-study><label>Source<select name="source">' + sources.map((x) => '<option value="' + x.id + '"' + (x.id === s.source ? " selected" : "") + ">" + esc(x.label) + "</option>").join("") + "</select></label>" +
    '<label>Series<select name="symbol">' + src.symbols.map((sym) => '<option value="' + esc(sym) + '"' + (sym === s.symbol ? " selected" : "") + ">" + esc(s.source === "file" ? sym.split(" · ")[0] : s.source === "fx" ? "EUR/" + sym : sym) + "</option>").join("") + "</select></label>" +
    '<fieldset class="rs-studies"><legend>Studies</legend>' + Object.entries(STUDY_DEFS).map(([sid, def]) => '<span class="rs-study-opt"><label class="rs-check"><input type="checkbox" name="on-' + sid + '"' + (on[sid] ? " checked" : "") + "> " + esc(def.label) + "</label>" +
      def.params.map((q) => '<label class="rs-param">' + esc(q.label) + '<input type="number" name="' + sid + "-" + q.id + '" min="' + q.min + '" max="' + q.max + '" value="' + (on[sid]?.[q.id] ?? q.value) + '"></label>').join("") + "</span>").join("") + "</fieldset>" +
    '<details class="rs-compare"' + (compared.size ? " open" : "") + '><summary>Compare with (up to 3, rebased; hides studies)</summary>' + compareChoices.map(([k, label]) => '<label class="rs-check"><input type="checkbox" name="compare" value="' + esc(k) + '"' + (compared.has(k) ? " checked" : "") + "> " + esc(label) + "</label>").join("") + "</details>" +
    '<button type="submit">Draw</button></form>';
}

// ---------------- Portfolio scenario ----------------
export const scenarioWidget = {
  type: "scenario", title: "Portfolio scenario", w: 7, h: 7, minW: 4, minH: 4,
  mount(api) {
    const draw = () => {
      const holdings = loadHoldings(api.env.storage?.getItem(PORTFOLIO_KEY));
      const closes = api.session.get("closes");
      const bySymbol = new Map();
      for (const [key, points] of closes || []) { const sym = key.split(" · ")[0]; if (!bySymbol.has(sym)) bySymbol.set(sym, points); }
      if (!holdings.length || !bySymbol.size) {
        api.body.innerHTML = messageHtml("empty", !holdings.length ? "No holdings saved. Add them in Portfolio calculator." : "No closes loaded. Load a file in Watchlist; the scenario uses only your own closes.") + assumptions();
        api.status({ state: "empty", source: { name: "Your holdings and your file" } });
        return;
      }
      const prices = new Map([...bySymbol].map(([sym, pts]) => [sym, { close: pts.at(-1).close, date: pts.at(-1).date }]));
      const { lines } = valuePortfolio(holdings, prices);
      const groups = allocation(lines);
      const html = groups.map((g) => {
        const priced = g.rows.filter((r) => isNum(r.weight));
        const pv = portfolioVolatility(priced.map((r) => ({ symbol: r.symbol, weight: r.weight, points: bySymbol.get(r.symbol) })));
        const syms = priced.map((r) => r.symbol).slice(0, 6);
        const corr = syms.length > 1 ? '<div class="mw-scroll"><table class="mw-table"><caption>Correlation of daily returns (shared dates)</caption><thead><tr><th scope="col"></th>' + syms.map((x) => '<th scope="col">' + esc(x) + "</th>").join("") + "</tr></thead><tbody>" +
          syms.map((a) => '<tr><th scope="row">' + esc(a) + "</th>" + syms.map((b) => { if (a === b) return "<td>1.00</td>"; const c = correlation(bySymbol.get(a), bySymbol.get(b)); return '<td title="' + c.n + ' shared returns">' + (c.value === null ? "Too few" : fmt(c.value, 2)) + "</td>"; }).join("") + "</tr>").join("") + "</tbody></table></div>" : "";
        return '<h4 class="mw-group">' + esc(g.currency) + " holdings</h4>" +
          '<div class="mw-scroll"><table class="mw-table"><thead><tr><th scope="col">Symbol</th><th scope="col">Value</th><th scope="col">Weight</th><th scope="col">Volatility, annualised</th></tr></thead><tbody>' +
          g.rows.map((r) => { const v = bySymbol.get(r.symbol) ? volatility(bySymbol.get(r.symbol)) : { value: null, n: 0 }; return '<tr><th scope="row">' + esc(r.symbol) + "</th><td>" + (isNum(r.value) ? fmt(r.value) : "No price in your file") + "</td><td>" + (isNum(r.weight) ? pct(r.weight * 100) : "Unknown") + '</td><td title="' + v.n + ' daily returns">' + (v.value === null ? "Too little history" : pct(v.value * 100)) + "</td></tr>"; }).join("") +
          "</tbody></table></div>" +
          '<p class="mw-total">Largest weight ' + (isNum(g.largestWeight) ? pct(g.largestWeight * 100) : "Unknown") + " · Concentration (HHI) " + (isNum(g.hhi) ? fmt(g.hhi, 3) : "Unknown") + (isNum(g.effectiveHoldings) ? " ≈ " + fmt(g.effectiveHoldings, 1) + " equal holdings" : "") +
          " · Portfolio volatility " + (pv.value === null ? "Unknown (needs 20 shared returns)" : pct(pv.value * 100) + " over " + pv.n + " shared returns") + (g.unknown ? " · " + g.unknown + " holding(s) without a price left out" : "") + "</p>" + corr;
      }).join("");
      api.body.innerHTML = html + assumptions();
      api.status({ state: "local", source: { name: "Your holdings and your file" }, asOf: [...prices.values()].map((p) => p.date).sort().at(-1) });
    };
    const assumptions = () => '<details class="mw-assume"><summary>How this is worked out</summary><ul>' + SCENARIO_ASSUMPTIONS.map((a) => "<li>" + esc(a) + "</li>").join("") + "<li>HHI is the sum of squared weights: 1 means one holding, 1/n means n equal holdings.</li></ul></details>";
    api.onDestroy(api.session.on("closes", draw));
    draw();
    return { refresh: draw };
  },
};

export const RESEARCH_WIDGETS = [companyWidget, screenerWidget, insidersWidget, macroWidget, studyWidget, scenarioWidget];
export const RESEARCH_SOURCES_DEFAULT = {
  company: { name: "SEC EDGAR", url: "https://www.sec.gov/search-filings/edgar-application-programming-interfaces" },
  screener: { name: "SEC EDGAR XBRL frames", url: "https://www.sec.gov/search-filings/edgar-application-programming-interfaces" },
  insiders: { name: "SEC EDGAR Form 4", url: "https://www.sec.gov/edgar/searchedgar/ownershipformcodes.html" },
  macro: { name: "World Bank, Eurostat, BLS", url: "https://data.worldbank.org" },
};
