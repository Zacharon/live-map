// Research commands for people and the map agent. Read-only; each result is kept short so it fits
// the agent's 6,000 character tool-result cap (src/agent/untrusted.js), with room for its wrapper.
import { lastKnown } from "./macro.js";
import { SCREEN_SORTS } from "./sec-xbrl.js";
import { STUDY_DEFS, runStudy } from "./studies.js";

export const RESULT_CAP = 5000;
const round = (v, places = 4) => (typeof v === "number" && Number.isFinite(v) ? Number(v.toFixed(places)) : null);

/** Trims arrays in a result until its JSON fits the cap; says that it did. */
export function fitResult(result, cap = RESULT_CAP) {
  let out = result;
  for (let pass = 0; JSON.stringify(out).length > cap && pass < 8; pass++) {
    out = JSON.parse(JSON.stringify(out), (key, value) => (Array.isArray(value) && value.length > 2 ? value.slice(0, Math.ceil(value.length / 2)) : value));
    out.trimmed = true;
  }
  if (JSON.stringify(out).length > cap) return { error: "Result too large to return", trimmed: true };
  return out;
}

function failure(r, what) {
  if (r.state === "needs-setup") return { available: false, reason: "needs-setup", needs: r.data?.needs || [], message: r.data?.message };
  return { available: false, reason: "source failed", detail: String(r.error || "").slice(0, 160), what };
}

/**
 * @param {{ register: (command: object) => void, research: { load: Function }, client: { load: Function }, session: { get: Function } }} deps
 */
export function registerResearchCommands({ register, research, client, session }) {
  async function resolve(query) {
    const q = String(query).trim();
    if (/^\d{1,10}$/.test(q)) return { cik: Number(q) };
    const r = await research.load("company-search", { q });
    if (r.state !== "ok" && r.state !== "stale") return { fail: failure(r, "company search") };
    const hit = r.data.results[0];
    return hit ? { cik: hit.cik, ticker: hit.ticker, name: hit.name, others: r.data.results.slice(1, 4).map((x) => x.ticker + " " + x.name) } : { fail: { available: false, reason: "not found", message: "No SEC filer matches " + q } };
  }

  register({ name: "markets.company", title: "Company financials", effect: "read",
    description: "Financial statements and ratios for a US SEC filer from its XBRL filings: give a ticker, name or CIK. Returns the latest periods' key lines with the tag used, ratios with formulas, and restatement counts.",
    input: { type: "object", required: ["query"], properties: { query: { type: "string", maxLength: 40 }, period: { type: "string", enum: ["annual", "quarterly"] } } },
    async run({ query, period = "annual" }) {
      const who = await resolve(query);
      if (who.fail) return who.fail;
      const r = await research.load("company", { cik: who.cik, span: period });
      if (r.state !== "ok" && r.state !== "stale") return failure(r, "company financials");
      const d = r.data, f = d.financials;
      const base = { company: d.company.name, cik: d.company.cik, tickers: d.company.tickers, source: "SEC EDGAR XBRL", state: r.state, otherMatches: who.others };
      if (!f || !f.periods.length) return { ...base, available: false, reason: "no XBRL financial data" };
      const take = Math.min(3, f.periods.length);
      const lines = {};
      for (const s of f.statements) for (const l of s.lines) lines[l.label] = { unit: l.unit, tag: l.tagsUsed.join(" then ") || null, values: l.cells.slice(0, take).map((c) => (c ? c.v : null)) };
      return fitResult({ ...base, available: true, periods: f.periods.slice(0, take).map((p) => p.label + " (" + p.end + ")"), lines,
        ratios: Object.fromEntries(f.ratios.map((x) => [x.label, { formula: x.formula, values: x.values.slice(0, take).map((v) => round(v, 2)) }])),
        restatements: f.restatements.length, latestFiling: d.filings[0] ? d.filings[0].form + " " + d.filings[0].filed + " " + d.filings[0].indexUrl : null, notes: "Null means unknown, not zero." });
    } });

  register({ name: "markets.screen", title: "Screen US filers", effect: "read",
    description: "Screen US SEC filers on one calendar year's XBRL frames: sort by " + SCREEN_SORTS.join(", ") + "; optional minimum revenue (USD), minimum revenue growth and net margin (percent), maximum debt to equity.",
    input: { type: "object", properties: { year: { type: "integer", minimum: 2010, maximum: 2100 }, sort: { type: "string", enum: SCREEN_SORTS }, order: { type: "string", enum: ["asc", "desc"] }, minRevenue: { type: "number", minimum: 0 }, minGrowth: { type: "number" }, minNetMargin: { type: "number" }, maxDebtToEquity: { type: "number" }, limit: { type: "integer", minimum: 1, maximum: 20 } } },
    async run({ year, sort = "revenue", order = "desc", minRevenue, minGrowth, minNetMargin, maxDebtToEquity, limit = 10 }) {
      const r = await research.load("screen", { year, sort, order, minRevenue, minGrowth, minNetMargin, maxDebtToEquity, limit });
      if (r.state !== "ok" && r.state !== "stale") return failure(r, "screener");
      const d = r.data;
      return fitResult({ period: d.period, sort: d.sort, order: d.order, passing: d.total, universe: d.universe, source: "SEC EDGAR XBRL frames", state: r.state,
        rows: d.rows.slice(0, limit).map((x) => ({ name: x.name, cik: x.cik, revenue: x.revenue, revenueGrowthPct: round(x.revenueGrowth, 1), netIncome: x.netIncome, netMarginPct: round(x.netMargin, 1), debtToEquity: round(x.debtToEquity, 2) })),
        notes: "Unknown values are null and sort last. Fiscal years are placed in the calendar year they overlap most." });
    } });

  register({ name: "markets.insiders", title: "Insider filings", effect: "read",
    description: "Latest Form 4 transactions for one US company (ticker, name or CIK), with the SEC's transaction code meanings. Reports filings only, not intent.",
    input: { type: "object", required: ["query"], properties: { query: { type: "string", maxLength: 40 } } },
    async run({ query }) {
      const who = await resolve(query);
      if (who.fail) return who.fail;
      const r = await research.load("insiders", { cik: who.cik, limit: 8 });
      if (r.state !== "ok" && r.state !== "stale") return failure(r, "insider filings");
      return fitResult({ company: r.data.company.name, source: "SEC EDGAR Form 4", state: r.state,
        filings: r.data.filings.map((f) => ({ filed: f.filed, link: f.indexUrl, owners: f.document?.owners.map((o) => o.name + (o.roles.length ? " (" + o.roles.join(", ") + ")" : "")) ?? null,
          transactions: f.document?.transactions.slice(0, 4).map((t) => ({ date: t.date, code: t.code, meaning: t.codeMeaning, acquiredDisposed: t.acquiredDisposed, shares: t.shares, price: t.price })) ?? "unreadable" })),
        notes: "Filings say what was traded, not why." });
    } });

  register({ name: "markets.macro", title: "Macro series", effect: "read",
    description: "Latest values of an official macro series. source worldbank (any WDI indicator code, ISO3 countries), eurostat (une_rt_m or prc_hicp_minr, Eurostat country codes) or bls (US series such as LNS14000000).",
    input: { type: "object", properties: { source: { type: "string", enum: ["worldbank", "eurostat", "bls"] }, series: { type: "string", maxLength: 40 }, countries: { type: "string", maxLength: 60 } } },
    async run({ source = "worldbank", series, countries }) {
      const r = await research.load("macro", { source, series, countries: source === "bls" ? undefined : countries });
      if (r.state !== "ok" && r.state !== "stale") return failure(r, "macro series");
      const d = r.data;
      return fitResult({ source: d.source.name, license: d.source.terms, updated: d.asOf, state: r.state, ...(d.snapshot ? { savedCopy: true, note: d.staleReason } : {}),
        series: d.series.map((x) => { const last = lastKnown(x); const before = x.points.filter((p) => p.value !== null).slice(-4, -1); return { label: x.label, country: x.countryName, unit: x.unit, latest: last ? { date: last.date, value: round(last.value) } : null, earlier: before.map((p) => [p.date, round(p.value)]) }; }) });
    } });

  register({ name: "markets.study", title: "Chart study", effect: "read",
    description: "Compute a chart study (" + Object.keys(STUDY_DEFS).join(", ") + ") on a series the workspace has: an ECB rate (source fx, symbol such as USD), a crypto pair when enabled (source crypto, symbol BTC-USD) or a symbol from the imported closes file (source file).",
    input: { type: "object", required: ["symbol", "study"], properties: { source: { type: "string", enum: ["fx", "crypto", "file"] }, symbol: { type: "string", maxLength: 30 }, study: { type: "string", enum: Object.keys(STUDY_DEFS) }, period: { type: "integer", minimum: 1, maximum: 400 } } },
    async run({ source = "fx", symbol, study, period }) {
      const sym = symbol.trim().toUpperCase().replace(/^EUR\//, "");
      let points = null, from = null, series;
      if (source === "file") {
        for (const [key, pts] of session.get("closes") || []) if (key.split(" · ")[0] === sym) { points = pts; series = key; break; }
        from = "your file, unverified";
        if (!points) return { available: false, reason: "not in the imported file" };
      } else if (source === "crypto") {
        const r = await client.load("crypto-candles", { product: sym });
        if (r.state !== "ok" && r.state !== "stale") return failure(r, "crypto candles");
        points = r.data.points; from = r.data.source.name;
      } else {
        const r = await client.load("fx-series", { symbols: sym, days: 730 });
        if (r.state !== "ok" && r.state !== "stale") return failure(r, "ECB rates");
        points = r.data.series?.[sym] || []; from = r.data.source.name;
      }
      if (points.length < 2) return { available: false, reason: "fewer than two observations" };
      const def = STUDY_DEFS[study];
      const params = period && def.params[0] ? { [def.params[0].id]: period } : {};
      let out;
      try {
        out = runStudy(study, points.map((p) => p.close), params);
      } catch (error) {
        return { ok: false, error: error.message };
      }
      const tail = Math.min(5, points.length);
      return fitResult({ symbol: sym, ...(series ? { series } : {}), source: from, study: out.label, formula: out.formula, params: out.params, lastDate: points.at(-1).date, lastClose: points.at(-1).close,
        recent: points.slice(-tail).map((p, i) => ({ date: p.date, close: p.close, ...Object.fromEntries(out.lines.map((l) => [l.name, round(l.values[points.length - tail + i])])) })),
        notes: "Null means not enough history. A description of past prices, not a signal." });
    } });
}
