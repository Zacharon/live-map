// Simple long-only backtest on closes the user imported. No fees, taxes, slippage, dividends or
// shorting. A signal read at one close is traded at that same close and held to the next close.
// The assumptions are shown beside every result.
export const STRATEGIES = {
  "buy-hold": { label: "Buy and hold", params: [] },
  "sma-cross": { label: "Moving-average crossover", params: [{ id: "fast", label: "Fast days", min: 2, max: 100, value: 10 }, { id: "slow", label: "Slow days", min: 3, max: 250, value: 30 }] },
  "momentum": { label: "Momentum (in when N-day return is positive)", params: [{ id: "lookback", label: "Lookback days", min: 2, max: 250, value: 20 }] },
};

export const ASSUMPTIONS = [
  "Long only, fully invested or in cash; cash earns nothing.",
  "No fees, taxes, spreads, slippage or dividends.",
  "A signal is read at a day's close and traded at that same close. Real orders fill later, at other prices.",
  "Closes are your imported file, unverified. Missing days are not filled.",
  "Past results of a rule on one series say nothing reliable about the future. This is not advice.",
];

export function sma(values, length) {
  return values.map((_, i) => {
    if (i + 1 < length) return null;
    let sum = 0;
    for (let k = i + 1 - length; k <= i; k += 1) sum += values[k];
    return sum / length;
  });
}

/** Position (1 in, 0 out) for each bar. null means not enough history yet; treated as out. */
export function signals(closes, strategy, params = {}) {
  if (strategy === "buy-hold") return closes.map(() => 1);
  if (strategy === "sma-cross") {
    const fast = sma(closes, params.fast), slow = sma(closes, params.slow);
    return closes.map((_, i) => (fast[i] === null || slow[i] === null ? 0 : fast[i] > slow[i] ? 1 : 0));
  }
  if (strategy === "momentum") return closes.map((c, i) => (i < params.lookback ? 0 : c > closes[i - params.lookback] ? 1 : 0));
  throw new Error("Unknown strategy");
}

/** points: [{date, close}] ascending. Returns equity curves starting at 1 and summary figures, or {error}. */
export function runBacktest(points, strategy, params = {}) {
  if (!STRATEGIES[strategy]) return { error: "Unknown strategy" };
  if (!Array.isArray(points) || points.length < 3) return { error: "Need at least 3 closes." };
  if (points.some((p) => !Number.isFinite(p.close) || p.close <= 0)) return { error: "Closes must be positive numbers." };
  for (const def of STRATEGIES[strategy].params) {
    const v = params[def.id];
    if (!Number.isInteger(v) || v < def.min || v > def.max) return { error: def.label + " must be a whole number from " + def.min + " to " + def.max + "." };
  }
  if (strategy === "sma-cross" && params.fast >= params.slow) return { error: "Fast days must be less than slow days." };
  const closes = points.map((p) => p.close);
  if (strategy !== "buy-hold") {
    const need = strategy === "sma-cross" ? params.slow : params.lookback + 1;
    if (closes.length <= need) return { error: "Not enough closes for these settings (need more than " + need + ")." };
  }
  const position = signals(closes, strategy, params);
  const equity = [1], bench = [1];
  let trades = 0, held = position[0] === 1 ? 1 : 0, daysIn = 0;
  if (position[0] === 1) trades = 1;
  for (let i = 1; i < closes.length; i += 1) {
    const ret = closes[i] / closes[i - 1] - 1;
    // The position held over day i is the one decided at the close of day i-1.
    equity.push(equity[i - 1] * (1 + (position[i - 1] === 1 ? ret : 0)));
    bench.push(bench[i - 1] * (1 + ret));
    if (position[i] !== position[i - 1] && position[i] === 1) trades += 1;
    if (position[i - 1] === 1) daysIn += 1;
    held = position[i];
  }
  let peak = 1, maxDrawdown = 0;
  for (const value of equity) { peak = Math.max(peak, value); maxDrawdown = Math.min(maxDrawdown, value / peak - 1); }
  if (maxDrawdown === 0) maxDrawdown = 0;
  const last = equity.at(-1), years = (Date.parse(points.at(-1).date) - Date.parse(points[0].date)) / (365.25 * 864e5);
  return {
    strategy, params, startDate: points[0].date, endDate: points.at(-1).date, bars: points.length,
    totalReturn: last - 1, buyHoldReturn: bench.at(-1) - 1,
    annualised: years >= 1 ? Math.pow(last, 1 / years) - 1 : null,
    maxDrawdown, trades, exposure: daysIn / (points.length - 1), endsInvested: held === 1,
    curve: points.map((p, i) => ({ date: p.date, close: equity[i] })), benchmark: points.map((p, i) => ({ date: p.date, close: bench[i] })),
  };
}
