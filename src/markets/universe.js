// The set of instruments the heatmap and movers widgets can honestly rank: what has really been
// loaded. That is the live ECB-based currency list, public crypto prices when the server has them
// enabled, and series from the user's own file. There is no stock or index quote source, so none
// appear here. An instrument with no previous value is kept with a null change, never 0.
import { watchlistRows } from "../dashboards/finance-watchlist.js";

const pct = (now, before) => (typeof now === "number" && typeof before === "number" && before !== 0 && Number.isFinite(now) && Number.isFinite(before) ? ((now - before) / before) * 100 : null);

export function buildUniverse({ fx = null, crypto = null, closes = null } = {}) {
  const items = [];
  if (fx?.rates) {
    for (const [currency, rate] of Object.entries(fx.rates)) {
      items.push({ id: "EUR/" + currency, label: "EUR/" + currency, group: "Currencies (ECB reference)", percent: pct(rate, fx.previous?.[currency]?.close), asOf: fx.asOf });
    }
  }
  for (const row of crypto?.products || []) {
    if (row.error) continue;
    items.push({ id: row.id, label: row.id, group: "Crypto (24 h)", percent: typeof row.percent === "number" && Number.isFinite(row.percent) ? row.percent : null, asOf: crypto.asOf });
  }
  if (closes?.size) {
    for (const row of watchlistRows(closes)) items.push({ id: row.key, label: row.symbol, group: "Your file", percent: row.percent, asOf: row.date });
  }
  return items;
}

/** Top gainers and losers among items with a known change. */
export function rankMovers(items, count = 5) {
  const known = items.filter((item) => item.percent !== null);
  const sorted = [...known].sort((a, b) => b.percent - a.percent || a.id.localeCompare(b.id));
  return { gainers: sorted.filter((i) => i.percent > 0).slice(0, count), losers: sorted.filter((i) => i.percent < 0).reverse().slice(0, count), unknown: items.length - known.length, total: items.length };
}

/** Heat colour step from -3 to 3 for a percentage; null stays null. */
export function heatStep(percent, scale = 2) {
  if (percent === null || !Number.isFinite(percent)) return null;
  return Math.max(-3, Math.min(3, Math.round((percent / scale) * 1.5)));
}
