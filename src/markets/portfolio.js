// Portfolio arithmetic for holdings the user types in. Prices come from the user's own imported
// closes or the user's own entry. Nothing is fetched, and a missing price makes that line unknown,
// never zero.
export const MAX_HOLDINGS = 40;

export function cleanHolding(raw) {
  const symbol = String(raw?.symbol ?? "").trim().toUpperCase();
  const quantity = Number(raw?.quantity), cost = raw?.cost === "" || raw?.cost === null || raw?.cost === undefined ? null : Number(raw.cost);
  if (!/^[A-Z0-9][A-Z0-9./-]{0,14}$/.test(symbol)) return null;
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1e12) return null;
  if (cost !== null && (!Number.isFinite(cost) || cost < 0 || cost > 1e12)) return null;
  const currency = /^[A-Z]{3}$/.test(String(raw?.currency ?? "").toUpperCase()) ? String(raw.currency).toUpperCase() : "USD";
  return { symbol, quantity, cost, currency };
}

export function loadHoldings(text) {
  let parsed;
  try { parsed = JSON.parse(text ?? "null"); } catch { return []; }
  if (!Array.isArray(parsed)) return [];
  return parsed.map(cleanHolding).filter(Boolean).slice(0, MAX_HOLDINGS);
}

/**
 * The imported series that prices a holding. The closes file keys a series "SYMBOL · VENUE · CURRENCY" and
 * one symbol can trade in several currencies, so the currency has to match too. Null when none does.
 */
export function closesFor(closes, { symbol, currency }) {
  for (const [key, points] of closes || []) {
    const [seriesSymbol, , seriesCurrency] = key.split(" · ");
    if (seriesSymbol === symbol && seriesCurrency === currency) return points;
  }
  return null;
}

/** closes: Map from readCloses. Lines without a price stay unknown. Totals only add known lines, per currency. */
export function valuePortfolio(holdings, closes) {
  const lines = holdings.map((h) => {
    const price = closesFor(closes, h)?.at(-1) ?? null;
    const value = price && Number.isFinite(price.close) ? h.quantity * price.close : null;
    const basis = h.cost === null ? null : h.quantity * h.cost;
    const gain = value !== null && basis !== null ? value - basis : null;
    return { ...h, price: price?.close ?? null, priceDate: price?.date ?? null, value, basis, gain, gainPercent: gain !== null && basis > 0 ? (gain / basis) * 100 : null };
  });
  const totals = {};
  for (const line of lines) {
    const t = totals[line.currency] ??= { value: 0, basis: 0, known: 0, unknown: 0 };
    if (line.value === null) { t.unknown += 1; continue; }
    t.known += 1; t.value += line.value;
    if (line.basis !== null) t.basis += line.basis;
  }
  return { lines, totals };
}
