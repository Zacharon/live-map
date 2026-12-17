// Stock quotes with the operator's own key. One adapter interface, two providers with a free tier.
// Server side only: the key goes in a request header, never in a URL, a log, a cache key or a reply.
// Both providers' terms limit free use to personal or internal use, so the route serves quotes only
// to the owner's own addresses. See docs/RESEARCH.md.

const toNum = (v) => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);

export const QUOTE_ENV = Object.freeze({
  key: "FINANCE_API_KEY",
  provider: "FINANCE_QUOTES_PROVIDER",
  terms: "FINANCE_QUOTES_TERMS_REVIEWED",
  ownerIps: "FINANCE_QUOTES_OWNER_IPS",
});

export const QUOTE_SYMBOL = /^[A-Z][A-Z0-9.-]{0,9}$/;

/**
 * Adapter interface: { id, name, host, termsUrl, publicDisplay, request(symbol, key) -> {url, headers}, parse(json, symbol) -> quote|null }
 * A quote: { symbol, name, price, change, percent, previousClose, open, high, low, currency, exchange, time (ISO), delayedNote }.
 * parse returns null when the provider says it has no such symbol; it throws on an error reply.
 */
export const QUOTE_PROVIDERS = {
  finnhub: {
    id: "finnhub",
    name: "Finnhub",
    host: "finnhub.io",
    docsUrl: "https://finnhub.io/docs/api/quote",
    termsUrl: "https://finnhub.io/terms-of-service",
    // Terms: "strictly for personal use unless explicitly stated otherwise"; no redistribution.
    publicDisplay: false,
    request: (symbol, key) => ({ url: "https://finnhub.io/api/v1/quote?symbol=" + encodeURIComponent(symbol), headers: { "X-Finnhub-Token": key } }),
    parse(json, symbol) {
      if (!json || typeof json !== "object" || Array.isArray(json)) throw new Error("Unexpected reply");
      if (json.error) throw new Error("Provider refused the request");
      const price = toNum(json.c), time = toNum(json.t);
      // An unknown symbol answers with zeros everywhere. Zero is not a price.
      if (!price || !time) return null;
      return { symbol, name: null, price, change: toNum(json.d), percent: toNum(json.dp), previousClose: toNum(json.pc), open: toNum(json.o), high: toNum(json.h), low: toNum(json.l), currency: null, exchange: null, time: new Date(time * 1000).toISOString() };
    },
  },
  twelvedata: {
    id: "twelvedata",
    name: "Twelve Data",
    host: "api.twelvedata.com",
    docsUrl: "https://twelvedata.com/docs#quote",
    termsUrl: "https://twelvedata.com/terms",
    // Terms: access "solely for Internal Use" unless the plan expressly allows display; free tier not for commercial use.
    publicDisplay: false,
    request: (symbol, key) => ({ url: "https://api.twelvedata.com/quote?symbol=" + encodeURIComponent(symbol), headers: { Authorization: "apikey " + key } }),
    parse(json, symbol) {
      if (!json || typeof json !== "object" || Array.isArray(json)) throw new Error("Unexpected reply");
      if (json.status === "error") {
        if (json.code === 404 || json.code === 400) return null;
        throw new Error("Provider refused the request (code " + (Number.isInteger(json.code) ? json.code : "unknown") + ")");
      }
      const price = toNum(json.close);
      if (price === null) return null;
      const time = toNum(json.last_quote_at) ?? toNum(json.timestamp);
      return { symbol: typeof json.symbol === "string" ? json.symbol.slice(0, 12) : symbol, name: typeof json.name === "string" ? json.name.slice(0, 80) : null, price,
        change: toNum(json.change), percent: toNum(json.percent_change), previousClose: toNum(json.previous_close), open: toNum(json.open), high: toNum(json.high), low: toNum(json.low),
        currency: /^[A-Z]{3}$/.test(json.currency || "") ? json.currency : null, exchange: typeof json.exchange === "string" ? json.exchange.slice(0, 20) : null,
        time: time ? new Date(time * 1000).toISOString() : null, marketOpen: typeof json.is_market_open === "boolean" ? json.is_market_open : null };
    },
  },
};

const list = (value) => String(value || "").split(",").map((item) => item.trim()).filter(Boolean);

/**
 * Gate check. Names only, never values. `callerIp` must come from the platform (Netlify context.ip),
 * not a request header.
 */
export function quoteGate(env = {}, callerIp = "") {
  const provider = QUOTE_PROVIDERS[String(env[QUOTE_ENV.provider] || "").toLowerCase()] || null;
  const needs = [];
  if (!env[QUOTE_ENV.key]) needs.push(QUOTE_ENV.key);
  if (!provider) needs.push(QUOTE_ENV.provider);
  if (env[QUOTE_ENV.terms] !== "true") needs.push(QUOTE_ENV.terms);
  const owners = list(env[QUOTE_ENV.ownerIps]);
  if (provider && !provider.publicDisplay && !owners.length) needs.push(QUOTE_ENV.ownerIps);
  if (needs.length) return { enabled: false, reason: "needs-setup", needs, provider: provider ? { id: provider.id, name: provider.name, termsUrl: provider.termsUrl } : null };
  const ip = String(callerIp || "").trim();
  if (!provider.publicDisplay && !(ip && owners.includes(ip))) {
    return { enabled: false, reason: "owner-only", needs: [], provider: { id: provider.id, name: provider.name, termsUrl: provider.termsUrl } };
  }
  return { enabled: true, provider, key: env[QUOTE_ENV.key] };
}
