// Chart studies as pure functions over an array of numbers (oldest first). Every output array has
// the same length as the input; a position without enough history is null, never 0. A null input
// value breaks the window: windows that include it are null. See docs/RESEARCH.md for formulas.

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const nulls = (n) => Array.from({ length: n }, () => null);

/** Simple moving average over `n` values. */
export function sma(values, n) {
  const out = nulls(values.length);
  let sum = 0, run = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!isNum(v)) { sum = 0; run = 0; continue; }
    sum += v; run += 1;
    if (run > n) { sum -= values[i - n]; run = n; }
    if (run === n) out[i] = sum / n;
  }
  return out;
}

/** Exponential moving average, k = 2 / (n + 1), seeded with the SMA of the first n values (StockCharts method). */
export function ema(values, n) {
  const out = nulls(values.length);
  const k = 2 / (n + 1);
  let prev = null, run = 0, sum = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!isNum(v)) { prev = null; run = 0; sum = 0; continue; }
    if (prev === null) {
      sum += v; run += 1;
      if (run === n) { prev = sum / n; out[i] = prev; }
      continue;
    }
    prev = (v - prev) * k + prev;
    out[i] = prev;
  }
  return out;
}

/** Wilder's RSI: first averages are simple means of n changes, then avg = (prev * (n - 1) + current) / n. */
export function rsi(values, n = 14) {
  const out = nulls(values.length);
  let gain = 0, loss = 0, count = 0, ready = false;
  for (let i = 1; i < values.length; i++) {
    const a = values[i - 1], b = values[i];
    if (!isNum(a) || !isNum(b)) { gain = 0; loss = 0; count = 0; ready = false; continue; }
    const change = b - a, up = Math.max(change, 0), down = Math.max(-change, 0);
    if (!ready) {
      gain += up; loss += down; count += 1;
      if (count < n) continue;
      gain /= n; loss /= n; ready = true;
    } else {
      gain = (gain * (n - 1) + up) / n;
      loss = (loss * (n - 1) + down) / n;
    }
    out[i] = loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

/** MACD line = EMA(fast) - EMA(slow); signal = EMA(signal) of the MACD line; histogram = line - signal. */
export function macd(values, fast = 12, slow = 26, signal = 9) {
  const f = ema(values, fast), s = ema(values, slow);
  const line = values.map((_, i) => (f[i] !== null && s[i] !== null ? f[i] - s[i] : null));
  const start = line.findIndex((v) => v !== null);
  const sig = nulls(values.length);
  if (start >= 0) ema(line.slice(start), signal).forEach((v, j) => { sig[start + j] = v; });
  const hist = line.map((v, i) => (v !== null && sig[i] !== null ? v - sig[i] : null));
  return { line, signal: sig, histogram: hist };
}

/** Bollinger bands: middle = SMA(n), bands = middle +/- k * population standard deviation of the same n values. */
export function bollinger(values, n = 20, k = 2) {
  const middle = sma(values, n);
  const upper = nulls(values.length), lower = nulls(values.length);
  for (let i = 0; i < values.length; i++) {
    if (middle[i] === null) continue;
    let sq = 0;
    for (let j = i - n + 1; j <= i; j++) sq += (values[j] - middle[i]) ** 2;
    const sd = Math.sqrt(sq / n);
    upper[i] = middle[i] + k * sd;
    lower[i] = middle[i] - k * sd;
  }
  return { middle, upper, lower };
}

/** Percent change from the value `lag` observations earlier. A zero base has no percent change. */
export function percentChange(values, lag = 1) {
  return values.map((v, i) => {
    const base = values[i - lag];
    return i >= lag && isNum(v) && isNum(base) && base !== 0 ? ((v - base) / base) * 100 : null;
  });
}

/** Drawdown in percent from the running peak (0 at a new high, negative below it). */
export function drawdown(values) {
  let peak = null;
  return values.map((v) => {
    if (!isNum(v)) return null;
    if (peak === null || v > peak) peak = v;
    return peak > 0 ? ((v - peak) / peak) * 100 : null;
  });
}

/** Rebase to 100 at the first value, for comparing series on different scales. */
export function rebase(values) {
  const first = values.find(isNum);
  return values.map((v) => (isNum(v) && isNum(first) && first !== 0 ? (v / first) * 100 : null));
}

/** Align several dated series [{date, close}] on the union of dates. Missing dates are null. */
export function alignSeries(seriesList) {
  const dates = [...new Set(seriesList.flatMap((s) => s.points.map((p) => p.date)))].sort();
  return {
    dates,
    columns: seriesList.map((s) => {
      const byDate = new Map(s.points.map((p) => [p.date, p.close]));
      return dates.map((d) => (byDate.has(d) && isNum(byDate.get(d)) ? byDate.get(d) : null));
    }),
  };
}

export const STUDY_DEFS = {
  sma: { label: "Simple moving average", panel: "price", params: [{ id: "n", label: "Period", min: 2, max: 400, value: 20 }], formula: "Mean of the last n closes." },
  ema: { label: "Exponential moving average", panel: "price", params: [{ id: "n", label: "Period", min: 2, max: 400, value: 50 }], formula: "EMA = (close - previous EMA) x 2/(n+1) + previous EMA, seeded with the SMA of the first n closes." },
  bollinger: { label: "Bollinger bands", panel: "price", params: [{ id: "n", label: "Period", min: 2, max: 400, value: 20 }, { id: "k", label: "Width (sd)", min: 1, max: 4, value: 2 }], formula: "SMA(n) plus and minus k population standard deviations of the same n closes." },
  rsi: { label: "RSI", panel: "lower", params: [{ id: "n", label: "Period", min: 2, max: 100, value: 14 }], formula: "100 - 100/(1 + average gain/average loss), Wilder smoothing: avg = (previous avg x (n-1) + current)/n." },
  macd: { label: "MACD", panel: "lower", params: [{ id: "fast", label: "Fast", min: 2, max: 100, value: 12 }, { id: "slow", label: "Slow", min: 3, max: 200, value: 26 }, { id: "signal", label: "Signal", min: 2, max: 50, value: 9 }], formula: "EMA(fast) - EMA(slow); signal = EMA of that line; histogram = line - signal." },
  change: { label: "Percent change", panel: "lower", params: [{ id: "lag", label: "Lag (obs.)", min: 1, max: 250, value: 1 }], formula: "(close - close lag observations earlier) / that earlier close x 100." },
  drawdown: { label: "Drawdown", panel: "lower", params: [], formula: "(close - highest close so far) / highest close so far x 100." },
};

/**
 * Runs one study by id with params; returns named output lines. Unknown ids throw.
 * @returns {{ id, label, panel, formula, lines: { name, values }[] }}
 */
export function runStudy(id, values, params = {}) {
  const def = STUDY_DEFS[id];
  if (!def) throw new Error("Unknown study: " + id);
  const p = Object.fromEntries(def.params.map((q) => {
    const v = Number(params[q.id]);
    return [q.id, Number.isFinite(v) ? Math.min(q.max, Math.max(q.min, Math.round(v))) : q.value];
  }));
  const tag = def.params.map((q) => p[q.id]).join(",");
  const name = (base) => base + (tag ? "(" + tag + ")" : "");
  let lines;
  if (id === "sma") lines = [{ name: name("SMA"), values: sma(values, p.n) }];
  else if (id === "ema") lines = [{ name: name("EMA"), values: ema(values, p.n) }];
  else if (id === "bollinger") { const b = bollinger(values, p.n, p.k); lines = [{ name: "BB upper", values: b.upper }, { name: name("BB mid"), values: b.middle }, { name: "BB lower", values: b.lower }]; }
  else if (id === "rsi") lines = [{ name: name("RSI"), values: rsi(values, p.n) }];
  else if (id === "macd") { if (p.fast >= p.slow) throw new Error("MACD fast period must be shorter than the slow period"); const m = macd(values, p.fast, p.slow, p.signal); lines = [{ name: name("MACD"), values: m.line }, { name: "Signal", values: m.signal }, { name: "Histogram", values: m.histogram, bars: true }]; }
  else if (id === "change") lines = [{ name: name("% change"), values: percentChange(values, p.lag) }];
  else lines = [{ name: "Drawdown %", values: drawdown(values) }];
  return { id, label: def.label, panel: def.panel, formula: def.formula, params: p, lines };
}

/** Parses a compact study list such as "sma20,ema50,rsi14,bollinger20-2,macd12-26-9". Unknown parts are dropped. */
export function parseStudyList(text) {
  const out = [];
  for (const part of String(text || "").toLowerCase().split(",").slice(0, 6)) {
    const m = /^([a-z]+)([0-9-]*)$/.exec(part.trim());
    if (!m || !STUDY_DEFS[m[1]]) continue;
    const nums = m[2] ? m[2].split("-").filter(Boolean).map(Number) : [];
    out.push({ id: m[1], params: Object.fromEntries(STUDY_DEFS[m[1]].params.map((q, i) => [q.id, nums[i] ?? q.value])) });
  }
  return out;
}

export function formatStudyList(list) {
  return list.map((s) => s.id + STUDY_DEFS[s.id].params.map((q) => s.params[q.id]).join("-")).join(",");
}
