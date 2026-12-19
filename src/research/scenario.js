// Portfolio scenario from the person's own holdings and imported closes: allocation, concentration,
// historical volatility and correlation. Past variation only; nothing here is a forecast.
// Returns are simple daily returns on dates both series share. Annualising uses sqrt(252).

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
export const TRADING_DAYS = 252;
export const MIN_RETURNS = 20;

/** Allocation by value, per currency. Lines with an unknown value are listed but get no weight. */
export function allocation(lines) {
  const byCurrency = new Map();
  for (const l of lines) {
    let group = byCurrency.get(l.currency);
    if (!group) { group = []; byCurrency.set(l.currency, group); }
    group.push(l);
  }
  return [...byCurrency.entries()].map(([currency, group]) => {
    const total = group.reduce((s, l) => s + (isNum(l.value) ? l.value : 0), 0);
    const rows = group.map((l) => ({ symbol: l.symbol, value: isNum(l.value) ? l.value : null, weight: isNum(l.value) && total > 0 ? l.value / total : null }));
    const weights = rows.map((r) => r.weight).filter(isNum);
    // Herfindahl-Hirschman index: sum of squared weights. 1 = one holding; 1/n = n equal holdings.
    const hhi = weights.length ? weights.reduce((s, w) => s + w * w, 0) : null;
    return { currency, total, rows, hhi, effectiveHoldings: hhi ? 1 / hhi : null, largestWeight: weights.length ? Math.max(...weights) : null, unknown: rows.filter((r) => r.weight === null).length };
  });
}

/** Daily simple returns keyed by date (the later date of each pair). */
export function dailyReturns(points) {
  const out = new Map();
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1].close, b = points[i].close;
    if (isNum(a) && isNum(b) && a > 0) out.set(points[i].date, b / a - 1);
  }
  return out;
}

function sampleSd(values) {
  if (values.length < 2) return null;
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  return Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / (values.length - 1));
}

/** Annualised volatility (sample sd of daily returns x sqrt(252)), or null with fewer than MIN_RETURNS returns. */
export function volatility(points) {
  const r = [...dailyReturns(points).values()];
  if (r.length < MIN_RETURNS) return { value: null, n: r.length };
  return { value: sampleSd(r) * Math.sqrt(TRADING_DAYS), n: r.length };
}

/** Pearson correlation of daily returns on shared dates, or null with fewer than MIN_RETURNS shared returns. */
export function correlation(a, b) {
  const ra = dailyReturns(a), rb = dailyReturns(b);
  const xs = [], ys = [];
  for (const [d, x] of ra) if (rb.has(d)) { xs.push(x); ys.push(rb.get(d)); }
  if (xs.length < MIN_RETURNS) return { value: null, n: xs.length };
  const mx = xs.reduce((s, v) => s + v, 0) / xs.length, my = ys.reduce((s, v) => s + v, 0) / ys.length;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < xs.length; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
  return { value: sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null, n: xs.length };
}

/**
 * Portfolio volatility from weights and the covariance of returns on dates every holding shares.
 * series: [{symbol, weight, points}]. Returns null when a weight or history is missing.
 */
export function portfolioVolatility(series) {
  if (!series.length || series.some((s) => !isNum(s.weight) || !s.points?.length)) return { value: null, n: 0 };
  const maps = series.map((s) => dailyReturns(s.points));
  const dates = [...maps[0].keys()].filter((d) => maps.every((m) => m.has(d)));
  if (dates.length < MIN_RETURNS) return { value: null, n: dates.length };
  const daily = dates.map((d) => series.reduce((s, item, i) => s + item.weight * maps[i].get(d), 0));
  return { value: sampleSd(daily) * Math.sqrt(TRADING_DAYS), n: dates.length };
}

export const SCENARIO_ASSUMPTIONS = [
  "Prices are the closes you imported; they are not checked against any exchange.",
  "Returns are simple daily returns on dates the series share. Gaps are skipped, not filled.",
  "Volatility is the sample standard deviation of daily returns times the square root of 252.",
  "Weights use the latest close for each holding, within one currency. Currencies are not converted.",
  "Fewer than 20 shared returns gives no figure rather than a noisy one.",
  "Past variation does not predict future variation. This is not risk advice.",
];
