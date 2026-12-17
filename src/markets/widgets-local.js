// Widgets that work on what the person gives the page: an imported closes file, typed holdings and
// notes. Nothing here is fetched except the public universe the heatmap and movers also rank.
import { plotMarkup, readCloses, sparkline } from "../dashboards/closing-prices.js";
import { changeDirection, watchlistRows } from "../dashboards/finance-watchlist.js";
import { ASSUMPTIONS, STRATEGIES, runBacktest } from "./backtest.js";
import { cleanHolding, loadHoldings, MAX_HOLDINGS, valuePortfolio } from "./portfolio.js";
import { buildUniverse, heatStep, rankMovers } from "./universe.js";
import { dirOf, esc, fmt, fmtSigned, messageHtml } from "./widget-kit.js";

export const PORTFOLIO_KEY = "live-map.markets.portfolio.v1";
export const NOTES_KEY = "live-map.markets.notes.v1";
const NOTES_MAX = 20000;
const FILE_MAX = 1_000_000;

export const watchlistWidget = {
  type: "watchlist", title: "Watchlist (your file)", w: 6, h: 6, minW: 3, minH: 3,
  mount(api) {
    const draw = (error = "") => {
      const closes = api.session.get("closes");
      const rows = closes?.size ? watchlistRows(closes) : [];
      api.body.innerHTML = '<div class="mw-form"><label>Closes file (CSV: <code>date,symbol,venue,currency,close</code>)<input type="file" accept=".csv,text/csv,text/plain" data-file></label>' +
        (rows.length ? '<button type="button" data-clear>Remove prices</button>' : "") + "</div>" +
        (error ? '<p class="mw-warn" role="alert">' + esc(error) + "</p>" : "") +
        (rows.length ? '<div class="mw-scroll"><table class="mw-table"><thead><tr><th scope="col">Symbol</th><th scope="col">Close</th><th scope="col">Date</th><th scope="col">Change</th><th scope="col">%</th><th scope="col"><span class="mw-sr">Trend</span></th></tr></thead><tbody>' +
          rows.map((r) => { const dir = changeDirection(r.change);
            return '<tr><th scope="row"><button type="button" data-symbol="' + esc(r.key) + '" aria-pressed="' + (api.session.get("symbol") === r.key) + '">' + esc(r.symbol) + "</button><small> " + esc(r.venue + " " + r.currency) + "</small></th><td>" + esc(r.text) +
              "</td><td>" + esc(r.date) + '</td><td data-dir="' + dir + '">' + (r.change === null ? "Unknown" : fmtSigned(r.change, r.places)) + '</td><td data-dir="' + dir + '">' + fmtSigned(r.percent, 2, "%") + "</td><td>" + sparkline(closes.get(r.key)) + "</td></tr>"; }).join("") +
          "</tbody></table></div>" : messageHtml("empty", "No file loaded. Choose a CSV of daily closes. It stays in this tab, is never uploaded, and is labelled your file, unverified."));
      api.status({ state: rows.length ? "local" : "empty", source: { name: "Your file, unverified" }, asOf: rows.length ? rows.map((r) => r.date).sort().at(-1) : undefined });
      if (rows.length) providerLine(rows);
    };
    // Provider quotes for the file's symbols, when the operator has set a key and this is the owner.
    const providerLine = async (rows) => {
      const symbols = [...new Set(rows.map((r) => r.symbol))].filter((x) => /^[A-Z][A-Z0-9.-]{0,9}$/.test(x)).slice(0, 8);
      if (!symbols.length || !api.research) return;
      const r = await api.research.load("quotes", { symbols: symbols.join(",") });
      if (api.signal.aborted || !api.body.isConnected) return;
      const box = document.createElement("p");
      box.className = "mw-note";
      if (r.state === "ok" || r.state === "stale") box.textContent = "Provider quotes (" + r.data.source.name + ", owner only): " + r.data.quotes.map((q) => q.symbol + " " + (Number.isFinite(q.price) ? fmt(q.price) + " " + fmtSigned(q.percent, 2, "%") : "unavailable")).join(", ") + ".";
      else box.textContent = r.state === "needs-setup" ? (r.data?.reason === "owner-only" ? "Provider quotes are shown to the site owner only." : "Provider quotes are off. The operator can set " + (r.data?.needs || QUOTE_NAMES).join(", ") + " on the server.") : "Provider quotes did not load.";
      api.body.append(box);
    };
    api.body.addEventListener("change", async (event) => {
      const file = event.target.closest("[data-file]")?.files?.[0];
      if (!file) return;
      if (file.size > FILE_MAX) return draw("File is larger than 1 MB.");
      try { api.session.set("closes", readCloses(await file.text())); api.announce("Closes file loaded."); draw(); } catch (error) { draw(error.message); }
    });
    api.body.addEventListener("click", (event) => {
      if (event.target.closest("[data-clear]")) { api.session.set("closes", null); api.session.set("symbol", null); draw(); }
      const key = event.target.closest("[data-symbol]")?.dataset.symbol;
      if (key) { api.session.set("symbol", key); draw(); }
    });
    api.onDestroy(api.session.on("closes", () => draw()));
    draw();
    return { refresh: () => draw() };
  },
};

const QUOTE_NAMES = ["FINANCE_API_KEY", "FINANCE_QUOTES_PROVIDER", "FINANCE_QUOTES_TERMS_REVIEWED", "FINANCE_QUOTES_OWNER_IPS"];
/** Quote rows from /api/research?dataset=quotes, or an honest setup or owner-only message. */
export function quoteStateHtml(result) {
  if (result.state === "needs-setup") {
    const d = result.data || {};
    if (d.reason === "owner-only") return messageHtml("needs-setup", d.message || "Quotes are shown to the site owner only.");
    return messageHtml("needs-setup", d.message || "Stock quotes need server setup:", { names: d.needs?.length ? d.needs : QUOTE_NAMES });
  }
  if (result.state === "failed") return messageHtml("failed", "The quote provider did not answer: " + result.error + ". Nothing is shown rather than a guess.", { retry: true });
  return null;
}
export const quotesWidget = {
  type: "quotes", title: "Stock and index quotes", w: 5, h: 5, minW: 3, minH: 3,
  mount(api) {
    let symbols = String(api.options.symbols || "AAPL,MSFT,SPY");
    const form = () => '<form class="mw-form" data-quotes><label>Symbols (up to 8, comma separated)<input name="symbols" maxlength="80" value="' + esc(symbols) + '" autocomplete="off"></label><button type="submit">Show</button></form>';
    const run = async () => {
      api.status({ state: "loading" });
      const r = await api.research.load("quotes", { symbols }, { force: api.forceNext() });
      if (api.signal.aborted) return;
      const msg = quoteStateHtml(r);
      if (msg) {
        api.body.innerHTML = form() + msg + '<p class="mw-note">Free quote plans (Finnhub, Twelve Data) allow personal use only, so when they are set up the server shows quotes only to the owner\'s own addresses. Live Map does not scrape Yahoo, Google or similar pages. You can still chart your own closes in Watchlist and Chart studies.</p>';
        api.status({ state: r.state === "failed" ? "failed" : "needs-setup", source: r.data?.source || { name: "No quote provider configured" } });
        return;
      }
      const d = r.data;
      api.body.innerHTML = form() + '<div class="mw-scroll"><table class="mw-table"><thead><tr><th scope="col">Symbol</th><th scope="col">Last</th><th scope="col">Change</th><th scope="col">%</th><th scope="col">Time</th></tr></thead><tbody>' +
        d.quotes.map((q) => q.error || q.notFound ? '<tr><th scope="row">' + esc(q.symbol) + '</th><td colspan="4">' + (q.notFound ? "Provider has no such symbol" : "Unavailable") + "</td></tr>" :
          '<tr><th scope="row">' + esc(q.symbol) + (q.name ? "<small> " + esc(q.name) + "</small>" : "") + "</th><td>" + fmt(q.price) + (q.currency ? " <small>" + esc(q.currency) + "</small>" : "") + '</td><td data-dir="' + dirOf(q.change) + '">' + fmtSigned(q.change, 2) + '</td><td data-dir="' + dirOf(q.percent) + '">' + fmtSigned(q.percent, 2, "%") + "</td><td>" + esc(q.time ? q.time.slice(0, 16).replace("T", " ") + " UTC" : "Unknown") + "</td></tr>").join("") +
        '</tbody></table></div><p class="mw-note">' + esc(d.note) + " Shown to the site owner only under " + esc(d.source.name) + "'s personal-use terms.</p>";
      api.status({ state: r.state === "stale" ? "stale" : "ok", source: d.source, asOf: d.asOf, fetchedAt: r.fetchedAt });
    };
    api.body.addEventListener("submit", (e) => {
      if (!e.target.closest("[data-quotes]")) return;
      e.preventDefault();
      const list = String(new FormData(e.target).get("symbols")).toUpperCase().split(",").map((x) => x.trim()).filter(Boolean);
      if (!list.length || list.length > 8 || list.some((x) => !/^[A-Z][A-Z0-9.-]{0,9}$/.test(x))) { api.announce("Use up to 8 symbols such as AAPL, MSFT."); return; }
      symbols = list.join(","); api.setOption("symbols", symbols.slice(0, 40)); run();
    });
    api.body.addEventListener("click", (e) => { if (e.target.closest("[data-retry]")) api.refresh(); });
    run();
    return { refresh: run };
  },
};

async function loadUniverse(api) {
  const [fx, crypto] = await Promise.all([api.client.load("fx-latest"), api.client.load("crypto")]);
  const fxData = fx.state === "failed" ? null : fx.data, cryptoData = crypto.state === "failed" || crypto.state === "needs-setup" ? null : crypto.data;
  const items = buildUniverse({ fx: fxData, crypto: cryptoData, closes: api.session.get("closes") });
  const parts = [fxData ? "ECB reference currencies" : "currencies unavailable", cryptoData ? "crypto" : "crypto off", api.session.get("closes")?.size ? "your file" : "no file"];
  return { items, parts, asOf: fxData?.asOf, failed: !fxData };
}

export const heatmapWidget = {
  type: "heatmap", title: "Heatmap", w: 7, h: 5, minW: 3, minH: 3,
  mount(api) {
    const run = async () => {
      api.status({ state: "loading" });
      const { items, parts, asOf, failed } = await loadUniverse(api);
      if (api.signal.aborted) return;
      if (!items.length) { api.body.innerHTML = messageHtml("failed", "Nothing to rank: the currency source did not answer and no file is loaded.", { retry: true }); api.status({ state: "failed" }); return; }
      const groups = [...new Set(items.map((i) => i.group))];
      api.body.innerHTML = groups.map((g) => '<h4 class="mw-group">' + esc(g) + '</h4><div class="mw-heat">' + items.filter((i) => i.group === g).map((i) => {
        const step = heatStep(i.percent, g.startsWith("Crypto") ? 4 : g.startsWith("Currencies") ? 1 : 2);
        return '<div class="mw-tile" data-step="' + (step === null ? "unknown" : step) + '" title="' + esc(i.label + ": " + fmtSigned(i.percent, 2, "%")) + '"><b>' + esc(i.label) + "</b><span>" + fmtSigned(i.percent, 2, "%") + "</span></div>"; }).join("") + "</div>").join("") +
        '<p class="mw-note">Universe: ' + esc(parts.join(", ")) + ". Equal tiles, coloured by the latest change; grey means the change is unknown. There are no stock or index quotes and no market-cap weights, so this is not a market map.</p>";
      api.status({ state: failed ? "stale" : "ok", source: { name: "ECB reference rates via Frankfurter, public crypto, your file" }, asOf });
    };
    api.body.addEventListener("click", (e) => { if (e.target.closest("[data-retry]")) run(); });
    api.onDestroy(api.session.on("closes", run));
    run();
    return { refresh: run };
  },
};

export const moversWidget = {
  type: "movers", title: "Top movers", w: 6, h: 6, minW: 3, minH: 3,
  mount(api) {
    const list = (title, rows) => "<h4 class=\"mw-group\">" + title + "</h4>" + (rows.length ? '<table class="mw-table"><tbody>' + rows.map((r) => '<tr><th scope="row">' + esc(r.label) + "<small> " + esc(r.group) + '</small></th><td data-dir="' + dirOf(r.percent) + '">' + fmtSigned(r.percent, 2, "%") + "</td></tr>").join("") + "</tbody></table>" : "<p class=\"mw-note\">None.</p>");
    const run = async () => {
      api.status({ state: "loading" });
      const { items, parts, asOf, failed } = await loadUniverse(api);
      if (api.signal.aborted) return;
      const { gainers, losers, unknown, total } = rankMovers(items);
      if (!total) { api.body.innerHTML = messageHtml("failed", "Nothing to rank: the currency source did not answer and no file is loaded.", { retry: true }); api.status({ state: "failed" }); return; }
      api.body.innerHTML = list("Gainers", gainers) + list("Losers", losers) + '<p class="mw-note">Ranked among ' + total + " instruments (" + esc(parts.join(", ")) + ")" + (unknown ? "; " + unknown + " with no previous value are left out, not counted as zero" : "") + ". Currencies move against the euro. Stocks are not covered.</p>";
      api.status({ state: failed ? "stale" : "ok", source: { name: "ECB reference rates via Frankfurter, public crypto, your file" }, asOf });
    };
    api.body.addEventListener("click", (e) => { if (e.target.closest("[data-retry]")) run(); });
    api.onDestroy(api.session.on("closes", run));
    run();
    return { refresh: run };
  },
};

export function readSavedHoldings(storage) { return loadHoldings(storage?.getItem(PORTFOLIO_KEY)); }

export const portfolioWidget = {
  type: "portfolio", title: "Portfolio calculator", w: 6, h: 6, minW: 4, minH: 4,
  mount(api) {
    let holdings = readSavedHoldings(api.env.storage);
    let saved = true;
    const prices = () => { const map = new Map(); for (const [key, points] of api.session.get("closes") || []) { const symbol = key.split(" · ")[0]; const last = points.at(-1); if (!map.has(symbol)) map.set(symbol, { close: last.close, date: last.date }); } return map; };
    const persist = async () => { saved = (await api.commands.run("markets.portfolio.save", { holdings: holdings.map(({ cost, ...rest }) => (cost === null ? rest : { ...rest, cost })) }, { actor: "person" })).ok; };
    const draw = (error = "") => {
      const { lines, totals } = valuePortfolio(holdings, prices());
      api.body.innerHTML = '<form class="mw-form" data-add><label>Symbol<input name="symbol" required maxlength="15" autocomplete="off"></label><label>Quantity<input name="quantity" required inputmode="decimal"></label><label>Cost per unit (optional)<input name="cost" inputmode="decimal"></label><label>Currency<input name="currency" value="USD" maxlength="3"></label><button type="submit">Add</button></form>' +
        (error ? '<p class="mw-warn" role="alert">' + esc(error) + "</p>" : "") +
        (lines.length ? '<div class="mw-scroll"><table class="mw-table"><thead><tr><th scope="col">Symbol</th><th scope="col">Qty</th><th scope="col">Price</th><th scope="col">Value</th><th scope="col">Gain</th><th scope="col"><span class="mw-sr">Remove</span></th></tr></thead><tbody>' +
          lines.map((l, i) => "<tr><th scope=\"row\">" + esc(l.symbol) + " <small>" + l.currency + "</small></th><td>" + fmt(l.quantity, 4).replace(/\.?0+$/, "") + "</td><td>" + (l.price === null ? "No price in your file" : fmt(l.price, 2) + " <small>" + esc(l.priceDate) + "</small>") + "</td><td>" + fmt(l.value) + '</td><td data-dir="' + dirOf(l.gain) + '">' + fmtSigned(l.gain, 2) + '</td><td><button type="button" data-remove="' + i + '" aria-label="Remove ' + esc(l.symbol) + '">×</button></td></tr>').join("") +
          "</tbody></table></div>" + Object.entries(totals).map(([c, t]) => '<p class="mw-total">' + c + " total of " + t.known + " priced line" + (t.known === 1 ? "" : "s") + ": <strong>" + fmt(t.value) + "</strong>" + (t.unknown ? " <small>(" + t.unknown + " unknown, excluded)</small>" : "") + "</p>").join("") : messageHtml("empty", "No holdings. Add some above. Prices come only from the closes file in Watchlist."));
      api.status({ state: lines.length ? "local" : "empty", source: { name: "Your holdings and your file" }, note: saved ? "kept in this browser" : "could not save (storage blocked)" });
    };
    api.body.addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = new FormData(event.target);
      const holding = cleanHolding(Object.fromEntries(form));
      if (!holding) return draw("Check the symbol, a positive quantity and a non-negative cost.");
      if (holdings.length >= MAX_HOLDINGS) return draw("At most " + MAX_HOLDINGS + " holdings.");
      holdings = [...holdings, holding]; await persist(); draw();
    });
    api.body.addEventListener("click", async (event) => {
      const index = event.target.closest("[data-remove]")?.dataset.remove;
      if (index !== undefined) { holdings = holdings.filter((_, i) => i !== Number(index)); await persist(); draw(); }
    });
    api.onDestroy(api.session.on("closes", () => draw()));
    draw();
    return { refresh: () => draw() };
  },
};

export const backtestWidget = {
  type: "backtest", title: "Backtest", w: 6, h: 7, minW: 4, minH: 4,
  mount(api) {
    let settings = { strategy: "sma-cross", fast: 10, slow: 30, lookback: 20 };
    const draw = () => {
      const closes = api.session.get("closes");
      if (!closes?.size) { api.body.innerHTML = messageHtml("empty", "Backtests run on closes you import. Load a file in Watchlist first. No sample data is supplied.") + assumptionsHtml(); api.status({ state: "empty", source: { name: "Your file, unverified" } }); return; }
      const keys = [...closes.keys()];
      const key = keys.includes(api.session.get("symbol")) ? api.session.get("symbol") : keys[0];
      const def = STRATEGIES[settings.strategy];
      const result = runBacktest(closes.get(key), settings.strategy, Object.fromEntries(def.params.map((p) => [p.id, settings[p.id]])));
      api.body.innerHTML = '<form class="mw-form" data-bt><label>Series<select name="key">' + keys.map((k) => '<option value="' + esc(k) + '"' + (k === key ? " selected" : "") + ">" + esc(k.split(" · ")[0]) + "</option>").join("") + "</select></label>" +
        '<label>Strategy<select name="strategy">' + Object.entries(STRATEGIES).map(([id, s]) => '<option value="' + id + '"' + (id === settings.strategy ? " selected" : "") + ">" + esc(s.label) + "</option>").join("") + "</select></label>" +
        def.params.map((p) => '<label>' + esc(p.label) + '<input type="number" name="' + p.id + '" min="' + p.min + '" max="' + p.max + '" step="1" value="' + settings[p.id] + '"></label>').join("") + "</form>" +
        (result.error ? '<p class="mw-warn" role="alert">' + esc(result.error) + "</p>" : resultHtml(result)) + assumptionsHtml();
      api.status({ state: "local", source: { name: "Your file, unverified" }, asOf: closes.get(key).at(-1).date });
    };
    api.body.addEventListener("change", (event) => {
      const form = event.target.closest("[data-bt]");
      if (!form) return;
      const data = Object.fromEntries(new FormData(form));
      settings = { ...settings, strategy: data.strategy, ...Object.fromEntries(Object.entries(data).filter(([k]) => ["fast", "slow", "lookback"].includes(k)).map(([k, v]) => [k, Number(v)])) };
      api.session.set("symbol", data.key); draw();
    });
    api.onDestroy(api.session.on("closes", () => draw()));
    draw();
    return { refresh: () => draw() };
  },
};
const pctText = (v) => (v === null ? "Not enough history" : fmtSigned(v * 100, 2, "%"));
function resultHtml(r) {
  return '<table class="mw-table"><thead><tr><th scope="col"></th><th scope="col">Strategy</th><th scope="col">Buy and hold</th></tr></thead><tbody><tr><th scope="row">Total return</th><td data-dir="' + dirOf(r.totalReturn) + '">' + pctText(r.totalReturn) + '</td><td data-dir="' + dirOf(r.buyHoldReturn) + '">' + pctText(r.buyHoldReturn) + "</td></tr>" +
    "<tr><th scope=\"row\">Annualised</th><td>" + pctText(r.annualised) + "</td><td></td></tr><tr><th scope=\"row\">Max drawdown</th><td>" + pctText(r.maxDrawdown) + "</td><td></td></tr><tr><th scope=\"row\">Entries</th><td>" + r.trades + "</td><td></td></tr><tr><th scope=\"row\">Time invested</th><td>" + (r.exposure * 100).toFixed(0) + "%</td><td></td></tr></tbody></table>" +
    "<p class=\"mw-note\">" + esc(r.startDate) + " to " + esc(r.endDate) + ", " + r.bars + " closes. Equity curve starts at 1.</p>" + plotMarkup(r.curve.map((p) => ({ ...p, text: p.close.toFixed(4) })), { column: "Equity", label: "Strategy equity", noun: "points" });
}
const assumptionsHtml = () => '<details class="mw-assume" open><summary>Assumptions</summary><ul>' + ASSUMPTIONS.map((a) => "<li>" + esc(a) + "</li>").join("") + "</ul></details>";

export const notesWidget = {
  type: "notes", title: "Notes", w: 6, h: 5, minW: 3, minH: 3,
  mount(api) {
    const text = (api.env.storage?.getItem(NOTES_KEY) ?? "").slice(0, NOTES_MAX);
    api.body.innerHTML = '<label class="mw-sr" for="' + api.id + '-notes">Notes</label><textarea id="' + api.id + '-notes" class="mw-notes" maxlength="' + NOTES_MAX + '" placeholder="Notes stay in this browser only."></textarea><p class="mw-note" data-saved></p>';
    const area = api.body.querySelector("textarea"), saved = api.body.querySelector("[data-saved]");
    area.value = text;
    const flag = (ok) => { saved.textContent = ok ? "Saved in this browser only. Not synced, not sent anywhere." : "Could not save: browser storage is blocked."; };
    flag(true);
    let timer = null;
    area.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(async () => { flag((await api.commands.run("markets.notes.save", { text: area.value }, { actor: "person" })).ok); }, 400); });
    api.onDestroy(() => clearTimeout(timer));
    api.status({ state: "local", source: { name: "This browser" } });
    return { refresh() {} };
  },
};
