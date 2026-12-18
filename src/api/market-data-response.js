// GET /api/market-data?dataset=<id>: public market data for the Markets workspace.
// Datasets are fixed. Each one maps to one allowlisted HTTPS host, one URL shape and validated
// parameters. The browser never names an upstream URL. Every fetch has a timeout, a byte cap and no
// redirects, results are cached in memory with a stale fallback, and a failure is returned as a
// failure. See docs/MARKETS_WORKSPACE.md for terms and sources.
import {
  parseCftcRows, parseCoinbaseCandles, parseCoinbaseStats, parseEcbSdmx, parseFrankfurter, parseTreasuryYieldXml,
} from "../markets/parsers.js";

const HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "access-control-allow-origin": "*",
};
const TIMEOUT_MS = 8000;
const MAX_BYTES = 1_500_000;
const USER_AGENT = "LiveMap-MarketsWorkspace/1.0 (public data display)";

export const ALLOWED_HOSTS = new Set([
  "home.treasury.gov", "api.frankfurter.dev", "data-api.ecb.europa.eu", "publicreporting.cftc.gov", "api.exchange.coinbase.com",
]);

export const CFTC_MARKETS = {
  gold: ["088691", "Gold"], silver: ["084691", "Silver"], copper: ["085692", "Copper"],
  "crude-wti": ["067651", "Crude oil (WTI, physical)"], "natural-gas": ["023651", "Natural gas (Henry Hub)"],
  corn: ["002602", "Corn"], wheat: ["001602", "Wheat (SRW)"], "sp500-emini": ["13874A", "E-mini S&P 500"],
  "euro-fx": ["099741", "Euro FX"], "ust-10y": ["043602", "UST 10Y note"],
};
export const ECB_KEY_RATES = [
  ["MRR", "Main refinancing operations rate", "FM/B.U2.EUR.4F.KR.MRR_FR.LEV"],
  ["DFR", "Deposit facility rate", "FM/B.U2.EUR.4F.KR.DFR.LEV"],
  ["MLF", "Marginal lending facility rate", "FM/B.U2.EUR.4F.KR.MLFR.LEV"],
  ["ESTR", "Euro short-term rate (\u20acSTR)", "EST/B.EU000A2X2A25.WT"],
];
const SOURCES = {
  treasury: { name: "U.S. Department of the Treasury", url: "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?type=daily_treasury_yield_curve", terms: "U.S. government work; public domain" },
  frankfurter: { name: "Frankfurter (European Central Bank reference rates)", url: "https://frankfurter.dev", terms: "Free, no key; rates are ECB euro foreign exchange reference rates" },
  ecb: { name: "European Central Bank Data Portal", url: "https://data.ecb.europa.eu", terms: "ESCB reuse policy: free reuse with source quoted, statistics unmodified" },
  cftc: { name: "U.S. CFTC Commitments of Traders", url: "https://publicreporting.cftc.gov", terms: "Public U.S. government data" },
  coinbase: { name: "Coinbase Exchange public market data", url: "https://docs.cdp.coinbase.com/exchange/introduction/welcome", terms: "Coinbase Market Data Terms of Use; the operator must review them before this dataset is enabled" },
};

const cache = new Map();
const ecbSeriesCache = new Map();
const CACHE_ENTRIES = 64;
// Only these parameters reach a dataset or its cache key, so unknown ones cannot force a new upstream read.
const PARAMS = { "treasury-yield": ["month"], "fx-latest": ["symbols"], "fx-series": ["symbols", "days"], "ecb-rates": [], "cftc-cot": ["markets"], crypto: ["products"], "crypto-candles": ["product"] };
const CACHE_MS = { treasury: 15 * 60e3, fx: 30 * 60e3, ecb: 60 * 60e3, cftc: 6 * 3600e3, crypto: 15e3, candles: 15 * 60e3 };

class RequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function envelope(data, { status = 200, cacheSeconds = 60, sourceStatus = {}, warnings = [], errors = [] } = {}) {
  const generatedAt = Date.now();
  return new Response(JSON.stringify({
    data, generatedAt, sourceStatus, warnings, errors, requestId: "req-" + generatedAt + "-" + Math.random().toString(36).slice(2, 8),
  }), { status, headers: { ...HEADERS, "cache-control": status === 200 ? "public, max-age=" + cacheSeconds + ", s-maxage=" + cacheSeconds : "no-store" } });
}

async function readCapped(response) {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BYTES) throw new Error("Upstream response too large");
  const reader = response.body?.getReader?.();
  if (!reader) {
    const text = await response.text();
    if (text.length > MAX_BYTES) throw new Error("Upstream response too large");
    return text;
  }
  const decoder = new TextDecoder();
  let total = 0, text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) { await reader.cancel(); throw new Error("Upstream response too large"); }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

export async function fetchUpstream(url, { fetchImpl = globalThis.fetch, accept = "application/json" } = {}) {
  const target = new URL(url);
  if (target.protocol !== "https:" || !ALLOWED_HOSTS.has(target.hostname)) throw new Error("Host is not allowlisted");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetchImpl(target, { signal: controller.signal, redirect: "error", headers: { accept, "user-agent": USER_AGENT } });
    if (!response.ok) throw new Error("Upstream returned HTTP " + response.status);
    return await readCapped(response);
  } finally { clearTimeout(timer); }
}

const pad = (n) => String(n).padStart(2, "0");
const monthKey = (date) => date.getUTCFullYear() + pad(date.getUTCMonth() + 1);

function listParam(params, name, pattern, { max, fallback }) {
  const raw = params.get(name);
  if (raw === null || raw === "") return fallback;
  const items = raw.split(",").map((item) => item.trim().toUpperCase());
  if (items.length > max || items.some((item) => !pattern.test(item))) throw new RequestError(400, "Invalid " + name);
  return [...new Set(items)];
}
function intParam(params, name, { min, max, fallback }) {
  const raw = params.get(name);
  if (raw === null || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) throw new RequestError(400, "Invalid " + name);
  return value;
}

const DATASETS = {
  async "treasury-yield"(params, ctx) {
    const requested = params.get("month");
    if (requested !== null && !/^\d{6}$/.test(requested)) throw new RequestError(400, "Invalid month");
    const now = new Date(ctx.now());
    const months = requested ? [requested] : [monthKey(now), monthKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)))];
    for (const month of months) {
      const xml = await ctx.fetchText("https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml?data=daily_treasury_yield_curve&field_tdr_date_value_month=" + month, "application/xml");
      const rows = parseTreasuryYieldXml(xml);
      if (rows.length) return { ttl: CACHE_MS.treasury, source: SOURCES.treasury, asOf: rows.at(-1).date, rows: rows.slice(-10), unit: "percent per year, par yield" };
    }
    return { ttl: CACHE_MS.treasury, source: SOURCES.treasury, asOf: null, rows: [], unit: "percent per year, par yield" };
  },
  async "fx-latest"(params, ctx) {
    const symbols = listParam(params, "symbols", /^[A-Z]{3}$/, { max: 40, fallback: null });
    const query = symbols ? "?base=EUR&symbols=" + symbols.join(",") : "?base=EUR";
    const latest = parseFrankfurter(JSON.parse(await ctx.fetchText("https://api.frankfurter.dev/v1/latest" + query)));
    // A second request for the previous publication day gives the change. If it fails the change is null.
    let previous = null;
    if (latest.date) {
      const from = new Date(Date.parse(latest.date) - 7 * 864e5).toISOString().slice(0, 10);
      try {
        const range = parseFrankfurter(JSON.parse(await ctx.fetchText("https://api.frankfurter.dev/v1/" + from + ".." + latest.date + query)));
        previous = {};
        for (const [currency, points] of Object.entries(range.series)) {
          const before = points.filter((point) => point.date < latest.date).at(-1);
          if (before) previous[currency] = { date: before.date, close: before.close };
        }
      } catch { previous = null; }
    }
    return { ttl: CACHE_MS.fx, source: SOURCES.frankfurter, asOf: latest.date, base: "EUR", rates: latest.rates, previous, unit: "units of currency per 1 EUR" };
  },
  async "fx-series"(params, ctx) {
    const symbols = listParam(params, "symbols", /^[A-Z]{3}$/, { max: 8, fallback: ["USD"] });
    const days = intParam(params, "days", { min: 7, max: 730, fallback: 180 });
    const to = new Date(ctx.now()).toISOString().slice(0, 10);
    const from = new Date(ctx.now() - days * 864e5).toISOString().slice(0, 10);
    const range = parseFrankfurter(JSON.parse(await ctx.fetchText("https://api.frankfurter.dev/v1/" + from + ".." + to + "?base=EUR&symbols=" + symbols.join(","))));
    const last = Object.values(range.series).map((points) => points.at(-1)?.date).filter(Boolean).sort().at(-1) ?? null;
    return { ttl: CACHE_MS.fx, source: SOURCES.frankfurter, asOf: last, base: "EUR", series: range.series, unit: "units of currency per 1 EUR" };
  },
  async "ecb-rates"(params, ctx) {
    // The ECB Data Portal answered in 1 to 30 s per series on 2026-12-17, so one slow series must not sink
    // the other three. Each series settles on its own; a failed one falls back to its own last good copy,
    // labelled with its fetch time, or is shown as unavailable. Only all four failing is a failure.
    const settled = await Promise.allSettled(ECB_KEY_RATES.map(async ([id, name, path]) => {
      const json = JSON.parse(await ctx.fetchText("https://data-api.ecb.europa.eu/service/data/" + path + "?lastNObservations=400&format=jsondata"));
      const points = parseEcbSdmx(json)[0]?.points || [];
      const last = points.at(-1) ?? null;
      const changed = last ? points.filter((point) => point.close !== last.close).at(-1) ?? null : null;
      return { id, name, date: last?.date ?? null, value: last?.close ?? null, previous: changed ? { date: changed.date, value: changed.close } : null };
    }));
    const rates = settled.map((result, index) => {
      const [id, name] = ECB_KEY_RATES[index];
      if (result.status === "fulfilled") { ecbSeriesCache.set(id, { at: ctx.now(), row: result.value }); return result.value; }
      const reason = result.reason?.name === "AbortError" ? "timeout" : "unavailable";
      const kept = ecbSeriesCache.get(id);
      if (kept) return { ...kept.row, stale: true, staleReason: "Source " + reason + "; copy fetched " + new Date(kept.at).toISOString().slice(0, 16).replace("T", " ") + " UTC" };
      return { id, name, date: null, value: null, previous: null, error: reason };
    });
    if (rates.every((rate) => rate.error)) throw settled.find((result) => result.status === "rejected")?.reason ?? new Error("ECB unavailable");
    const missing = rates.filter((rate) => rate.error || rate.stale).length;
    return { ttl: missing ? 5 * 60e3 : CACHE_MS.ecb, source: SOURCES.ecb, asOf: rates.map((r) => r.date).filter(Boolean).sort().at(-1) ?? null, rates, partial: missing > 0, unit: "percent per year" };
  },
  async "cftc-cot"(params, ctx) {
    const markets = listParam(params, "markets", /^[A-Z0-9-]{2,16}$/, { max: 10, fallback: Object.keys(CFTC_MARKETS).map((id) => id.toUpperCase()) });
    const ids = markets.map((id) => id.toLowerCase());
    if (ids.some((id) => !CFTC_MARKETS[id])) throw new RequestError(400, "Unknown market");
    const entries = await Promise.all(ids.map(async (id) => {
      const [code, name] = CFTC_MARKETS[id];
      const where = encodeURIComponent("cftc_contract_market_code='" + code + "'");
      const url = "https://publicreporting.cftc.gov/resource/6dca-aqww.json?$limit=2&$order=report_date_as_yyyy_mm_dd%20DESC&$where=" + where;
      const rows = parseCftcRows(JSON.parse(await ctx.fetchText(url)));
      return { id, name, latest: rows.at(-1) ?? null, previous: rows.length > 1 ? rows.at(-2) : null };
    }));
    return { ttl: CACHE_MS.cftc, source: SOURCES.cftc, asOf: entries.map((e) => e.latest?.date).filter(Boolean).sort().at(-1) ?? null, markets: entries, unit: "contracts, legacy futures-only report, as of Tuesday" };
  },
  async "crypto-candles"(params, ctx) {
    if (ctx.env.MARKET_DATA_CRYPTO_ENABLED !== "true" || ctx.env.MARKET_DATA_CRYPTO_TERMS_REVIEWED !== "true") {
      return { disabled: true, ttl: 60e3, source: SOURCES.coinbase, asOf: null, points: [],
        needs: ["MARKET_DATA_CRYPTO_ENABLED", "MARKET_DATA_CRYPTO_TERMS_REVIEWED"], message: "Crypto prices are off until the operator has read the exchange's market data terms and set both server variables to true." };
    }
    const [product] = listParam(params, "product", /^[A-Z0-9]{2,6}-(USD|EUR|GBP)$/, { max: 1, fallback: ["BTC-USD"] });
    const points = parseCoinbaseCandles(JSON.parse(await ctx.fetchText("https://api.exchange.coinbase.com/products/" + product + "/candles?granularity=86400")));
    return { ttl: CACHE_MS.candles, source: SOURCES.coinbase, asOf: points.at(-1)?.date ?? null, product, points, unit: "quote currency per coin, daily close (UTC day)" };
  },
  async crypto(params, ctx) {
    if (ctx.env.MARKET_DATA_CRYPTO_ENABLED !== "true" || ctx.env.MARKET_DATA_CRYPTO_TERMS_REVIEWED !== "true") {
      return { disabled: true, ttl: 60e3, source: SOURCES.coinbase, asOf: null, products: [],
        needs: ["MARKET_DATA_CRYPTO_ENABLED", "MARKET_DATA_CRYPTO_TERMS_REVIEWED"], message: "Crypto prices are off until the operator has read the exchange's market data terms and set both server variables to true." };
    }
    const products = listParam(params, "products", /^[A-Z0-9]{2,6}-(USD|EUR|GBP)$/, { max: 8, fallback: ["BTC-USD", "ETH-USD", "SOL-USD", "XRP-USD"] });
    const settled = await Promise.allSettled(products.map(async (id) => ({ id, ...parseCoinbaseStats(JSON.parse(await ctx.fetchText("https://api.exchange.coinbase.com/products/" + id + "/stats"))) })));
    const rows = settled.map((result, index) => result.status === "fulfilled" ? result.value : { id: products[index], error: "unavailable" });
    if (rows.every((row) => row.error)) throw new Error("All crypto requests failed");
    return { ttl: CACHE_MS.crypto, source: SOURCES.coinbase, asOf: new Date(ctx.now()).toISOString(), products: rows, unit: "quote currency per coin, rolling 24 hours" };
  },
};
export const DATASET_IDS = Object.keys(DATASETS);

export async function createMarketDataResponse(request, options = {}) {
  const env = options.env || globalThis.process?.env || {};
  const now = options.now || Date.now;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: HEADERS });
  if (request.method !== "GET") return envelope(null, { status: 405, errors: ["Use GET for market data."] });
  const url = new URL(request.url);
  const dataset = url.searchParams.get("dataset") || "";
  if (!Object.hasOwn(DATASETS, dataset)) return envelope(null, { status: 400, errors: ["Unknown dataset. Use one of: " + DATASET_IDS.join(", ")] });
  const params = new URLSearchParams();
  for (const name of PARAMS[dataset]) {
    const value = url.searchParams.get(name);
    if (value) params.set(name, value.split(",").map((item) => item.trim().toUpperCase()).sort().join(","));
  }
  const key = dataset + "?" + params.toString();
  const hit = cache.get(key);
  if (hit && now() - hit.at < hit.ttl) return envelope({ ...hit.data, stale: false, cached: true }, { cacheSeconds: Math.max(1, Math.floor(hit.ttl / 2e3)) });
  const ctx = { env, now, fetchText: (target, accept) => fetchUpstream(target, { fetchImpl, accept }) };
  try {
    const { ttl, ...data } = await DATASETS[dataset](params, ctx);
    const body = { dataset, fetchedAt: new Date(now()).toISOString(), ...data };
    if (!data.disabled) {
      cache.delete(key);
      cache.set(key, { at: now(), ttl, data: body });
      while (cache.size > CACHE_ENTRIES) cache.delete(cache.keys().next().value);
    }
    return envelope({ ...body, stale: false }, { cacheSeconds: Math.max(1, Math.floor(ttl / 2e3)), sourceStatus: { [dataset]: { status: data.disabled ? "needs-setup" : "operational" } } });
  } catch (error) {
    if (error instanceof RequestError) return envelope(null, { status: error.status, errors: [error.message] });
    // Upstream failed: serve the last good copy, labelled stale, or report the failure.
    if (hit) return envelope({ ...hit.data, stale: true, staleReason: "Source did not answer; showing the copy fetched at " + hit.data.fetchedAt }, { cacheSeconds: 15, sourceStatus: { [dataset]: { status: "degraded" } }, warnings: ["Showing a stale copy."] });
    return envelope(null, { status: 502, sourceStatus: { [dataset]: { status: "failed" } }, errors: ["The source did not return usable data (" + (error?.name === "AbortError" ? "timeout" : "upstream error") + ")."] });
  }
}

export function clearMarketDataCache() { cache.clear(); ecbSeriesCache.clear(); }
