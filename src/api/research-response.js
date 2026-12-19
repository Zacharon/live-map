// GET /api/research?dataset=<id>: company financials, screener and insider filings from SEC EDGAR,
// macro series from official no-key sources, and stock quotes with the operator's own key.
// Datasets are fixed; the browser never names an upstream URL. Every fetch goes to an allowlisted
// HTTPS host with a timeout, a byte cap and no redirects. SEC requests share one pacing queue below
// the SEC's 10 requests a second and carry the User-Agent the SEC asks for, built from the existing
// SEC_CONTACT_EMAIL server variable. Results are reduced on the server and cached, so replies stay
// small. A failure is reported as a failure. See docs/RESEARCH.md.
import { compliantSecContact } from "../data/providers/sec-edgar.js";
import { form4Entries, form4XmlUrl, parseForm4 } from "../research/insiders.js";
import { MACRO_SERIES, MACRO_SOURCES, ES_GEO, WB_COUNTRY, WB_INDICATOR, eurostatUrl, parseBls, parseEurostat, parseWorldBank, worldBankUrl } from "../research/macro.js";
import { QUOTE_SYMBOL, quoteGate } from "../research/quotes.js";
import {
  SCREEN_FRAMES, SCREEN_SORTS, buildScreenRows, buildStatements, cik10, filingIndexUrl, framePeriod, recentFilings, reduceFrame, reduceTickers, screen, searchTickers,
} from "../research/sec-xbrl.js";

const HEADERS = { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*", "x-content-type-options": "nosniff" };
// Netlify ends a synchronous function at about 10 s with a raw gateway error, so every reply is sent
// within REPLY_DEADLINE_MS: each upstream wait is cut to the time left, and the whole job is raced
// against the deadline. A request that runs out of time gets the last good copy or a clear 502 "timeout".
export const REPLY_DEADLINE_MS = 8000;
const TIMEOUT_MS = REPLY_DEADLINE_MS;
const SEC_GAP_MS = 120; // at most about 8 requests a second, under the SEC's 10
export const SEC_ENV = "SEC_CONTACT_EMAIL";
export const RESEARCH_HOSTS = new Map([
  ["data.sec.gov", 30_000_000], ["www.sec.gov", 2_000_000], ["api.worldbank.org", 2_000_000], ["ec.europa.eu", 2_000_000],
  ["api.bls.gov", 1_000_000], ["finnhub.io", 100_000], ["api.twelvedata.com", 100_000],
]);
const SEC_HOSTS = new Set(["data.sec.gov", "www.sec.gov"]);
// The World Bank API took from under 1 s to over 40 s per query on 2026-12-17. It gets no longer wait than
// the others: when it is slow, the browser shows the dated snapshot (src/research/worldbank-snapshot.js).

export const RESEARCH_SOURCES = {
  sec: { name: "SEC EDGAR (XBRL financial data and filings)", url: "https://www.sec.gov/search-filings/edgar-application-programming-interfaces", terms: "U.S. government data, free to access; fair access policy of 10 requests a second with a declared User-Agent" },
  ...Object.fromEntries(Object.entries(MACRO_SOURCES).map(([id, s]) => [id, { name: s.name, url: s.url, terms: s.license, termsUrl: s.licenseUrl, attribution: s.attribution }])),
};

const TTL = { tickers: 24 * 3600e3, frames: 24 * 3600e3, submissions: 3600e3, facts: 6 * 3600e3, form4: 7 * 24 * 3600e3, screen: 6 * 3600e3, macro: 6 * 3600e3, bls: 12 * 3600e3, quote: 60e3 };
const memo = new Map();
const MEMO_ENTRIES = 300;
let secNext = 0;

class RequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
class NotFound extends Error {}

const abortError = () => Object.assign(new Error("Deadline reached"), { name: "AbortError" });

export function clearResearchCache() { memo.clear(); results.clear(); secNext = 0; }

function envelope(data, { status = 200, cache = "public", cacheSeconds = 60, sourceStatus = {}, warnings = [], errors = [] } = {}) {
  const generatedAt = Date.now();
  const cacheControl = status !== 200 || cache === "none" ? "private, no-store" : "public, max-age=" + cacheSeconds + ", s-maxage=" + cacheSeconds;
  return new Response(JSON.stringify({ data, generatedAt, sourceStatus, warnings, errors, requestId: "req-" + generatedAt + "-" + Math.random().toString(36).slice(2, 8) }),
    { status, headers: { ...HEADERS, "cache-control": cacheControl } });
}

async function readCapped(response, max) {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) throw new Error("Upstream response too large");
  const reader = response.body?.getReader?.();
  if (!reader) {
    const text = await response.text();
    if (text.length > max) throw new Error("Upstream response too large");
    return text;
  }
  const decoder = new TextDecoder();
  let total = 0;
  const parts = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) { await reader.cancel(); throw new Error("Upstream response too large"); }
    parts.push(decoder.decode(value, { stream: true }));
  }
  parts.push(decoder.decode());
  return parts.join("");
}

/**
 * Fetches an allowlisted URL. Headers may carry a provider key; neither the URL nor the headers are
 * ever logged, cached or returned, and errors carry only the HTTP status.
 */
export async function fetchResearch(url, { fetchImpl = globalThis.fetch, headers = {}, method = "GET", body, notFoundOk = false, deadline = Infinity, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const target = new URL(url);
  const max = RESEARCH_HOSTS.get(target.hostname);
  if (target.protocol !== "https:" || !max || target.username || target.password) throw new Error("Host is not allowlisted");
  if (SEC_HOSTS.has(target.hostname)) {
    const at = now(), wait = Math.max(0, secNext - at);
    // A request that could only be sent after the deadline is refused without taking a slot.
    if (at + wait >= deadline) throw abortError();
    secNext = Math.max(at, secNext) + SEC_GAP_MS;
    if (wait) await sleep(wait);
  }
  const left = Math.min(TIMEOUT_MS, deadline - now());
  if (left <= 0) throw abortError();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), left);
  try {
    const response = await fetchImpl(target, { method, body, signal: controller.signal, redirect: "error", headers: { accept: "application/json", ...headers } });
    if (response.status === 404 && notFoundOk) throw new NotFound("not found");
    if (!response.ok) throw new Error("Upstream returned HTTP " + response.status);
    return await readCapped(response, max);
  } finally { clearTimeout(timer); }
}

const RETRY_BUDGET_MS = 1500;

/** Cached, de-duplicated work. A failed job is not cached. */
async function remember(key, ttl, now, job, deadline = Infinity, retried = false) {
  const hit = memo.get(key);
  if (hit?.promise) {
    try {
      return await hit.promise;
    } catch (error) {
      if (!retried && error?.name === "AbortError" && deadline - now() >= RETRY_BUDGET_MS) {
        if (memo.get(key)?.promise === hit.promise) memo.delete(key);
        return remember(key, ttl, now, job, deadline, true);
      }
      throw error;
    }
  }
  if (hit && now() - hit.at < ttl) return hit.value;
  const promise = job();
  memo.set(key, { promise });
  try {
    const value = await promise;
    memo.delete(key);
    memo.set(key, { at: now(), value });
    while (memo.size > MEMO_ENTRIES) memo.delete(memo.keys().next().value);
    return value;
  } catch (error) {
    if (memo.get(key)?.promise === promise) {
      if (hit?.value !== undefined) memo.set(key, hit); else memo.delete(key);
    }
    throw error;
  }
}

// ---- parameters ----
const str = (params, name, pattern, fallback = null) => {
  const raw = params.get(name);
  if (raw === null || raw === "") return fallback;
  if (!pattern.test(raw)) throw new RequestError(400, "Invalid " + name);
  return raw;
};
const int = (params, name, min, max, fallback) => {
  const raw = params.get(name);
  if (raw === null || raw === "") return fallback;
  const v = Number(raw);
  if (!Number.isInteger(v) || v < min || v > max) throw new RequestError(400, "Invalid " + name);
  return v;
};
const real = (params, name) => {
  const raw = params.get(name);
  if (raw === null || raw === "") return null;
  const v = Number(raw);
  if (!Number.isFinite(v) || Math.abs(v) > 1e15) throw new RequestError(400, "Invalid " + name);
  return v;
};

// ---- SEC ----
function secContext(ctx) {
  const contact = String(ctx.env[SEC_ENV] || "").trim();
  if (!compliantSecContact(contact)) return null;
  // The SEC asks for a product name and an admin contact. The contact is sent to the SEC only.
  return { headers: { "user-agent": "LiveMap-Research/1.0 (" + contact + ")" } };
}
const secDisabled = (what) => ({ disabled: true, ttl: 60e3, source: RESEARCH_SOURCES.sec, asOf: null, needs: [SEC_ENV],
  message: what + " needs the SEC contact the SEC requires in every request's User-Agent. Set " + SEC_ENV + " on the server to an address the SEC can reach." });

async function secJson(ctx, sec, url, opts = {}) {
  return JSON.parse(await ctx.fetch(url, { headers: sec.headers, ...opts }));
}
const tickers = (ctx, sec) => remember("sec:tickers", TTL.tickers, ctx.now, async () => reduceTickers(await secJson(ctx, sec, "https://www.sec.gov/files/company_tickers.json")), ctx.deadline);
const submissions = (ctx, sec, cik) => remember("sec:sub:" + cik, TTL.submissions, ctx.now, async () => {
  const s = await secJson(ctx, sec, "https://data.sec.gov/submissions/CIK" + cik + ".json");
  return { cik: Number(s.cik), name: String(s.name || "").slice(0, 120), tickers: (s.tickers || []).slice(0, 6), exchanges: (s.exchanges || []).slice(0, 6), sic: s.sic || null, sicDescription: s.sicDescription || null,
    fiscalYearEnd: /^\d{4}$/.test(s.fiscalYearEnd || "") ? s.fiscalYearEnd : null, filings: { recent: trimRecent(s.filings?.recent) } };
}, ctx.deadline);
function trimRecent(r) {
  if (!r?.form) return {};
  const keep = [];
  for (let i = 0; i < r.form.length && keep.length < 400; i++) keep.push(i);
  const out = {};
  for (const k of ["accessionNumber", "filingDate", "reportDate", "form", "primaryDocument", "primaryDocDescription"]) out[k] = keep.map((i) => r[k]?.[i] ?? null);
  return out;
}

async function resolveCik(params, ctx, sec) {
  const cik = str(params, "cik", /^\d{1,10}$/);
  if (cik) return cik10(cik);
  const ticker = str(params, "ticker", /^[A-Za-z][A-Za-z0-9.-]{0,9}$/);
  if (!ticker) throw new RequestError(400, "Give cik or ticker");
  const hit = searchTickers(await tickers(ctx, sec), ticker, 1)[0];
  if (!hit || hit.ticker !== ticker.toUpperCase()) throw new RequestError(404, "No SEC filer has the ticker " + ticker.toUpperCase());
  return cik10(hit.cik);
}

function compactStatements(built) {
  return {
    span: built.span,
    periods: built.periods.map((p) => ({ key: p.key, label: p.label, start: p.start, end: p.end })),
    statements: built.statements.map((s) => ({ id: s.id, title: s.title, lines: s.lines.map((l) => ({ id: l.id, label: l.label, unit: l.unit, tagsUsed: l.tagsUsed,
      cells: l.cells.map((c) => (c ? { v: c.val, tag: c.tag, accn: c.accn, form: c.form, filed: c.filed, ...(c.restated ? { restated: { v: c.restated.val, filed: c.restated.filed, accn: c.restated.accn } } : {}) } : null)) })) })),
    ratios: built.ratios.map((r) => ({ id: r.id, label: r.label, formula: r.formula, percent: r.percent, money: r.money, values: r.values })),
    restatements: built.restatements.slice(0, 40),
    notes: built.notes,
  };
}

// ---- datasets ----
const DATASETS = {
  async status(params, ctx) {
    const gate = quoteGate(ctx.env, ctx.ip);
    return { ttl: 0, noCache: true, source: { name: "Live Map server" }, asOf: new Date(ctx.now()).toISOString(),
      sec: { configured: !!secContext(ctx), needs: secContext(ctx) ? [] : [SEC_ENV] },
      quotes: { configured: gate.enabled || gate.reason === "owner-only", ownerAccess: gate.enabled, reason: gate.enabled ? "enabled" : gate.reason, needs: gate.needs || [], provider: gate.provider ? { id: gate.provider.id, name: gate.provider.name, termsUrl: gate.provider.termsUrl } : null } };
  },

  async "company-search"(params, ctx) {
    const q = str(params, "q", /^[\w .,&'-]{1,40}$/);
    if (!q) throw new RequestError(400, "Give q");
    const sec = secContext(ctx);
    if (!sec) return secDisabled("Company search");
    const results = searchTickers(await tickers(ctx, sec), q, 10);
    return { ttl: TTL.tickers, source: RESEARCH_SOURCES.sec, asOf: null, query: q, results };
  },

  async company(params, ctx) {
    const span = str(params, "span", /^(annual|quarterly)$/, "annual");
    const sec = secContext(ctx);
    if (!sec) return secDisabled("Company financials");
    const cik = await resolveCik(params, ctx, sec);
    const [sub, built] = await Promise.all([
      submissions(ctx, sec, cik),
      remember("sec:facts:" + cik + ":" + span, TTL.facts, ctx.now, async () => {
        let facts;
        try { facts = await secJson(ctx, sec, "https://data.sec.gov/api/xbrl/companyfacts/CIK" + cik + ".json", { notFoundOk: true }); } catch (error) {
          if (error instanceof NotFound) return null;
          throw error;
        }
        return compactStatements(buildStatements(facts, { span }));
      }, ctx.deadline),
    ]);
    const filings = recentFilings(sub, { limit: 12 });
    const asOf = filings.find((f) => /^10-[KQ]/.test(f.form))?.filed ?? null;
    return { ttl: TTL.facts, source: RESEARCH_SOURCES.sec, asOf,
      company: { cik: Number(cik), name: sub.name, tickers: sub.tickers, exchanges: sub.exchanges, sic: sub.sic, sicDescription: sub.sicDescription, fiscalYearEnd: sub.fiscalYearEnd },
      financials: built, noXbrl: built === null, filings };
  },

  async insiders(params, ctx) {
    const limit = int(params, "limit", 1, 10, 8);
    const sec = secContext(ctx);
    if (!sec) return secDisabled("Insider filings");
    const cik = await resolveCik(params, ctx, sec);
    const sub = await submissions(ctx, sec, cik);
    const entries = form4Entries(sub, limit);
    const settled = await Promise.allSettled(entries.map((e) => remember("sec:f4:" + e.accn, TTL.form4, ctx.now, async () => {
      const url = form4XmlUrl(cik, e.accn, e.primaryDocument);
      if (!url) return null;
      const parsed = parseForm4(await ctx.fetch(url, { headers: { ...sec.headers, accept: "application/xml,text/xml" } }));
      return parsed && { ...parsed, transactions: parsed.transactions.slice(0, 30) };
    }, ctx.deadline)));
    const filings = entries.map((e, i) => ({ ...e, indexUrl: filingIndexUrl(cik, e.accn), ...(settled[i].status === "fulfilled" && settled[i].value ? { document: settled[i].value } : { unavailable: true }) }));
    if (entries.length && filings.every((f) => f.unavailable)) throw new Error("No Form 4 document could be read");
    return { ttl: TTL.submissions, source: RESEARCH_SOURCES.sec, asOf: entries[0]?.filed ?? null, company: { cik: Number(cik), name: sub.name, tickers: sub.tickers }, filings };
  },

  async screen(params, ctx) {
    const nowYear = new Date(ctx.now()).getUTCFullYear(), nowMonth = new Date(ctx.now()).getUTCMonth();
    // A calendar year's frames fill in as 10-Ks arrive; by May most December year ends have filed.
    const year = int(params, "year", 2010, nowYear - 1, nowMonth >= 4 ? nowYear - 1 : nowYear - 2);
    const sort = str(params, "sort", new RegExp("^(" + SCREEN_SORTS.join("|") + ")$"), "revenue");
    const order = str(params, "order", /^(asc|desc)$/, "desc");
    const limit = int(params, "limit", 1, 100, 50);
    const query = str(params, "q", /^[\w .,&'-]{1,40}$/, "");
    const usOnly = str(params, "us", /^[01]$/, "1") === "1";
    const min = { revenue: real(params, "minRevenue"), revenueGrowth: real(params, "minGrowth"), netMargin: real(params, "minNetMargin"), operatingMargin: real(params, "minOperatingMargin"), assets: real(params, "minAssets") };
    const max = { debtToEquity: real(params, "maxDebtToEquity") };
    const sec = secContext(ctx);
    if (!sec) return secDisabled("The screener");
    const rows = await remember("sec:screen:" + year, TTL.screen, ctx.now, async () => {
      const frames = {};
      const jobs = [];
      for (const [metric, def] of Object.entries(SCREEN_FRAMES)) {
        frames[metric] = {};
        for (const tag of def.tags) {
          // SalesRevenueNet left the taxonomy in 2018; asking for later years only returns 404.
          if (tag === "SalesRevenueNet" && year > 2018) continue;
          frames[metric][tag] = {};
          const needPrevious = metric === "revenue" || metric === "netIncome";
          for (const which of needPrevious ? ["current", "previous"] : ["current"]) {
            const period = framePeriod(which === "current" ? year : year - 1, def.kind);
            jobs.push(remember("sec:frame:" + tag + ":" + period, TTL.frames, ctx.now, async () => {
              try { return reduceFrame(await secJson(ctx, sec, "https://data.sec.gov/api/xbrl/frames/us-gaap/" + tag + "/USD/" + period + ".json", { notFoundOk: true })); } catch (error) {
                if (error instanceof NotFound) return new Map();
                throw error;
              }
            }, ctx.deadline).then((map) => { frames[metric][tag][which] = map; }));
          }
        }
      }
      await Promise.all(jobs);
      return buildScreenRows(frames);
    }, ctx.deadline);
    const result = screen(rows, { sort, order, min, max, query, usOnly, limit });
    return { ttl: TTL.screen, source: RESEARCH_SOURCES.sec, asOf: null, year, period: "CY" + year, sort, order, total: result.total, universe: rows.length, rows: result.rows,
      notes: ["Calendar-year frames: the SEC places each company's fiscal year in the calendar year it overlaps most, so a June or September year end is included as filed.",
        "Revenue uses the first of these tags a company filed: " + SCREEN_FRAMES.revenue.tags.join(", ") + ". Growth compares the same tag only.",
        "Debt is long-term debt as tagged (non-current first). Unknown values sort last and fail any filter on that column."] };
  },

  async macro(params, ctx) {
    const source = str(params, "source", /^(worldbank|eurostat|bls)$/, "worldbank");
    const nowYear = new Date(ctx.now()).getUTCFullYear();
    const from = int(params, "from", 1960, nowYear, source === "worldbank" ? nowYear - 25 : nowYear - 5);
    const meta = RESEARCH_SOURCES[source];
    if (source === "worldbank") {
      const id = str(params, "series", WB_INDICATOR, "NY.GDP.MKTP.KD.ZG");
      const countries = (params.get("countries") || "USA,CHN,DEU,JPN,GBR").split(",").map((c) => c.trim().toUpperCase()).filter(Boolean);
      if (!countries.length || countries.length > 8 || countries.some((c) => !WB_COUNTRY.test(c))) throw new RequestError(400, "Invalid countries");
      const curated = MACRO_SERIES.worldbank.find((s) => s.id === id) || null;
      const json = JSON.parse(await ctx.fetch(worldBankUrl(id, [...new Set(countries)].sort(), from, nowYear)));
      const parsed = parseWorldBank(json, curated);
      return { ttl: TTL.macro, source: meta, asOf: parsed.lastUpdated, sourceId: source, seriesId: id, curated: !!curated, series: parsed.series };
    }
    if (source === "eurostat") {
      const curated = MACRO_SERIES.eurostat.find((s) => s.id === str(params, "series", /^[a-z0-9_]{3,30}$/, "une_rt_m"));
      if (!curated) throw new RequestError(400, "Unknown Eurostat series");
      const geos = (params.get("countries") || "EA20,DE,FR,IT,ES").split(",").map((c) => c.trim().toUpperCase()).filter(Boolean);
      if (!geos.length || geos.length > 8 || geos.some((g) => !ES_GEO.test(g))) throw new RequestError(400, "Invalid countries");
      const json = JSON.parse(await ctx.fetch(eurostatUrl(curated.id, [...new Set(geos)].sort(), curated.query, from + "-01")));
      const parsed = parseEurostat(json, curated);
      return { ttl: TTL.macro, source: meta, asOf: parsed.lastUpdated, sourceId: source, seriesId: curated.id, curated: true, series: parsed.series, flags: parsed.flags };
    }
    // BLS v1 allows 25 queries a day per address without a key, so every curated series comes in one
    // cached request and the browser picks from it.
    const ids = MACRO_SERIES.bls.map((s) => s.id);
    const wanted = str(params, "series", /^[A-Z0-9]{8,20}$/, null);
    if (wanted && !ids.includes(wanted)) throw new RequestError(400, "Unknown BLS series");
    const parsed = await remember("bls:" + from, TTL.bls, ctx.now, async () => parseBls(JSON.parse(await ctx.fetch("https://api.bls.gov/publicAPI/v1/timeseries/data/", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ seriesid: ids, startyear: String(Math.max(from, nowYear - 9)), endyear: String(nowYear) }),
    }))), ctx.deadline);
    const series = wanted ? parsed.series.filter((s) => s.id === wanted) : parsed.series;
    return { ttl: TTL.bls, source: meta, asOf: series.map((s) => s.points.at(-1)?.date).filter(Boolean).sort().at(-1) ?? null, sourceId: source, seriesId: wanted || "all", curated: true, series, messages: parsed.messages };
  },

  async quotes(params, ctx) {
    const symbols = (params.get("symbols") || "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
    if (!symbols.length || symbols.length > 8 || symbols.some((s) => !QUOTE_SYMBOL.test(s))) throw new RequestError(400, "Invalid symbols");
    const gate = quoteGate(ctx.env, ctx.ip);
    if (!gate.enabled) {
      return { disabled: true, ttl: 0, noCache: true, private: true, source: { name: gate.provider ? gate.provider.name : "No quote provider configured", url: gate.provider?.termsUrl }, asOf: null, reason: gate.reason, needs: gate.needs,
        message: gate.reason === "owner-only"
          ? "Quotes are shown only to the site owner: " + gate.provider.name + "'s terms allow personal use and do not allow public display."
          : "Stock quotes need the operator's own provider key, a provider name and the operator's confirmation that they read the provider's terms. Set these server variables:" };
    }
    const { provider, key } = gate;
    const unique = [...new Set(symbols)];
    const settled = await Promise.allSettled(unique.map((symbol) => remember("quote:" + provider.id + ":" + symbol, TTL.quote, ctx.now, async () => {
      const { url, headers } = provider.request(symbol, key);
      return provider.parse(JSON.parse(await ctx.fetch(url, { headers })), symbol);
    }, ctx.deadline)));
    const quotes = settled.map((r, i) => (r.status === "fulfilled" ? (r.value ?? { symbol: unique[i], notFound: true }) : { symbol: unique[i], error: "unavailable" }));
    if (quotes.every((q) => q.error)) throw new Error("All quote requests failed");
    return { ttl: TTL.quote, noCache: true, private: true, source: { name: provider.name, url: provider.docsUrl, terms: "Personal use under the provider's terms; shown to the site owner only", termsUrl: provider.termsUrl },
      asOf: quotes.map((q) => q.time).filter(Boolean).sort().at(-1) ?? null, provider: provider.id, quotes,
      note: "Prices as the provider returned them. Free plans can be delayed; the time shown is the provider's own." };
  },
};
export const RESEARCH_DATASETS = Object.keys(DATASETS);
const PARAMS = {
  status: [], "company-search": ["q"], company: ["cik", "ticker", "span"], insiders: ["cik", "ticker", "limit"],
  screen: ["year", "sort", "order", "limit", "q", "us", "minRevenue", "minGrowth", "minNetMargin", "minOperatingMargin", "minAssets", "maxDebtToEquity"],
  macro: ["source", "series", "countries", "from"], quotes: ["symbols"],
};

const results = new Map();

/**
 * @param {Request} request
 * @param {{ env?: object, now?: () => number, fetchImpl?: typeof fetch, sleep?: (ms: number) => Promise<void>, context?: { ip?: string } }} [options]
 */
export async function createResearchResponse(request, options = {}) {
  const env = options.env || globalThis.process?.env || {};
  const now = options.now || Date.now;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: HEADERS });
  if (request.method !== "GET") return envelope(null, { status: 405, errors: ["Use GET for research data."] });
  const url = new URL(request.url);
  const dataset = url.searchParams.get("dataset") || "";
  if (!Object.hasOwn(DATASETS, dataset)) return envelope(null, { status: 400, errors: ["Unknown dataset. Use one of: " + RESEARCH_DATASETS.join(", ")] });
  const params = new URLSearchParams();
  for (const name of PARAMS[dataset]) {
    const value = url.searchParams.get(name);
    if (value !== null && value !== "") {
      if (value.length > 120) return envelope(null, { status: 400, errors: ["Invalid " + name] });
      params.set(name, value);
    }
  }
  // Only the platform-reported address counts (Netlify context.ip). Request headers can be forged.
  const budget = options.deadlineMs ?? REPLY_DEADLINE_MS;
  const deadline = now() + budget;
  const ctx = { env, now, deadline, ip: String(options.context?.ip || "").trim(), fetch: (target, opts = {}) => fetchResearch(target, { fetchImpl, now, sleep: options.sleep, deadline, ...opts }) };
  const key = dataset + "?" + params.toString();
  const hit = results.get(key);
  try {
    let timer;
    const outOfTime = new Promise((_, reject) => { timer = setTimeout(() => reject(abortError()), budget); });
    const job = DATASETS[dataset](params, ctx);
    job.catch(() => {}); // a job that loses the race may still fail later; that is not an unhandled rejection
    const { ttl, noCache, private: isPrivate, ...data } = await Promise.race([job, outOfTime]).finally(() => clearTimeout(timer));
    const body = { dataset, fetchedAt: new Date(now()).toISOString(), ...data, stale: false };
    if (!noCache && !isPrivate && !data.disabled) {
      results.delete(key);
      results.set(key, { at: now(), body });
      while (results.size > 64) results.delete(results.keys().next().value);
    }
    return envelope(body, { cache: isPrivate || noCache ? "none" : "public", cacheSeconds: Math.max(1, Math.min(3600, Math.floor((ttl || 0) / 4e3))), sourceStatus: { [dataset]: { status: data.disabled ? "needs-setup" : "operational" } } });
  } catch (error) {
    if (error instanceof RequestError) return envelope(null, { status: error.status, errors: [error.message] });
    if (hit) return envelope({ ...hit.body, stale: true, staleReason: "Source did not answer; showing the copy fetched at " + hit.body.fetchedAt }, { cacheSeconds: 15, sourceStatus: { [dataset]: { status: "degraded" } }, warnings: ["Showing a stale copy."] });
    const reason = error?.name === "AbortError" ? "timeout" : /HTTP (\d{3})/.exec(error?.message || "")?.[0] || (error?.message === "Upstream response too large" ? "response too large" : "upstream error");
    return envelope(null, { status: 502, sourceStatus: { [dataset]: { status: "failed" } }, errors: ["The source did not return usable data (" + reason + ")."] });
  }
}
