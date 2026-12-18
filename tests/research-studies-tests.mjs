import test from "node:test";
import assert from "node:assert/strict";
import { alignSeries, bollinger, drawdown, ema, formatStudyList, macd, parseStudyList, percentChange, rebase, rsi, runStudy, sma } from "../src/research/studies.js";
import { readFileSync } from "node:fs";

// Published reference values, StockCharts ChartSchool worked examples:
// RSI: https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays/technical-indicators/relative-strength-index-rsi
// EMA: https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays/technical-overlays/moving-averages-simple-and-exponential
const RSI_CLOSES = [44.3389, 44.0902, 44.1497, 43.6124, 44.3278, 44.8264, 45.0955, 45.4245, 45.8433, 46.0826, 45.8931, 46.0328, 45.614, 46.282, 46.282, 46.0028, 46.0328, 46.4116, 46.2222, 45.6439, 46.2122, 46.2521, 45.7137, 46.4515, 45.7835, 45.3548, 44.0288, 44.1783, 44.2181, 44.5672, 43.4205, 42.6628, 43.1314];
const RSI_PUBLISHED = [70.53, 66.32, 66.55, 69.41, 66.36, 57.97, 62.93, 63.26, 56.06, 62.38, 54.71, 50.42, 39.99, 41.46, 41.87, 45.46, 37.3, 33.08, 37.77];
const EMA_CLOSES = [22.27, 22.19, 22.08, 22.17, 22.18, 22.13, 22.23, 22.43, 22.24, 22.29, 22.15, 22.39, 22.38, 22.61, 23.36, 24.05, 23.75, 23.83, 23.95, 23.63, 23.82, 23.87, 23.65, 23.19, 23.1, 23.33, 22.68, 23.1, 22.4, 22.17];
const EMA10_PUBLISHED = [22.22, 22.21, 22.24, 22.27, 22.33, 22.52, 22.8, 22.97, 23.13, 23.28, 23.34, 23.43, 23.51, 23.54, 23.47, 23.4, 23.39, 23.26, 23.23, 23.08, 22.92];
const SMA10_PUBLISHED = [22.22, 22.21, 22.23, 22.26, 22.3, 22.42, 22.61, 22.77, 22.91, 23.08, 23.21, 23.38, 23.52, 23.65, 23.71, 23.68, 23.61, 23.5, 23.43, 23.28, 23.13];

const close = (a, b, tol) => Math.abs(a - b) <= tol;

test("RSI(14) matches the 19 published StockCharts values to 0.01", () => {
  const out = rsi(RSI_CLOSES, 14);
  assert.equal(out.slice(0, 14).every((v) => v === null), true, "no value before 14 changes");
  const got = out.filter((v) => v !== null);
  assert.equal(got.length, RSI_PUBLISHED.length);
  got.forEach((v, i) => assert.ok(close(v, RSI_PUBLISHED[i], 0.006), "RSI " + i + ": " + v + " vs " + RSI_PUBLISHED[i]));
});

test("EMA(10) and SMA(10) match the published table to the cent (rounding)", () => {
  const e = ema(EMA_CLOSES, 10).filter((v) => v !== null), s = sma(EMA_CLOSES, 10).filter((v) => v !== null);
  e.forEach((v, i) => assert.ok(close(v, EMA10_PUBLISHED[i], 0.011), "EMA " + i));
  s.forEach((v, i) => assert.ok(close(v, SMA10_PUBLISHED[i], 0.006), "SMA " + i));
});

test("Bollinger(20, 2) uses population sd: first band 88.7079 / 91.2919 / 86.1240", () => {
  // StockCharts Bollinger example (QQQ closes from 2009-05-01), as reproduced in the MIT-licensed `ta` test data.
  const closes = [86.1557, 89.0867, 88.7829, 90.3228, 89.0671, 91.1453, 89.4397, 89.175, 86.9302, 87.6752, 86.9596, 89.4299, 89.3221, 88.7241, 87.4497, 87.2634, 89.4985, 87.9006, 89.126, 90.7043];
  const b = bollinger(closes, 20, 2);
  assert.ok(close(b.middle[19], 88.70794, 1e-4));
  assert.ok(close(b.upper[19], 91.291862, 1e-4));
  assert.ok(close(b.lower[19], 86.124018, 1e-4));
  assert.equal(b.middle[18], null);
});

test("MACD is EMA12 - EMA26, signal is EMA9 of it, histogram the difference", () => {
  const values = Array.from({ length: 60 }, (_, i) => 100 + Math.sin(i / 4) * 5 + i * 0.1);
  const m = macd(values), e12 = ema(values, 12), e26 = ema(values, 26);
  assert.equal(m.line[24], null);
  assert.ok(close(m.line[25], e12[25] - e26[25], 1e-12));
  const firstSignal = m.signal.findIndex((v) => v !== null);
  assert.equal(firstSignal, 25 + 8, "signal needs nine MACD values");
  assert.ok(close(m.signal[firstSignal], m.line.slice(25, 34).reduce((a, b) => a + b, 0) / 9, 1e-12));
  assert.ok(close(m.histogram[40], m.line[40] - m.signal[40], 1e-12));
});

test("a gap stays a gap: windows touching null are null, never zero", () => {
  const v = [1, 2, 3, null, 5, 6, 7];
  assert.deepEqual(sma(v, 3), [null, null, 2, null, null, null, 6]);
  assert.equal(ema(v, 3)[4], null);
  assert.deepEqual(percentChange([10, null, 12, 0, 5]), [null, null, null, -100, null], "a zero base has no percent change");
  assert.deepEqual(drawdown([10, 12, 9, null, 15]), [0, 0, -25, null, 0]);
  assert.deepEqual(rebase([null, 50, 100]), [null, 100, 200]);
});

test("alignSeries unions dates and leaves missing dates null", () => {
  const { dates, columns } = alignSeries([{ points: [{ date: "2026-01-02", close: 1 }, { date: "2026-01-03", close: 2 }] }, { points: [{ date: "2026-01-03", close: 5 }, { date: "2026-01-04", close: 6 }] }]);
  assert.deepEqual(dates, ["2026-01-02", "2026-01-03", "2026-01-04"]);
  assert.deepEqual(columns, [[1, 2, null], [null, 5, 6]]);
});

test("runStudy clamps parameters, names lines and refuses a bad MACD", () => {
  const out = runStudy("sma", [1, 2, 3, 4], { n: 1 });
  assert.equal(out.params.n, 2);
  assert.equal(out.lines[0].name, "SMA(2)");
  assert.throws(() => runStudy("macd", [1, 2, 3], { fast: 30, slow: 20 }), /shorter/);
  assert.throws(() => runStudy("nope", [1]), /Unknown study/);
  const list = parseStudyList("sma20,bollinger20-2,evil<script>,macd12-26-9");
  assert.deepEqual(list.map((s) => s.id), ["sma", "bollinger", "macd"]);
  assert.equal(formatStudyList(list), "sma20,bollinger20-2,macd12-26-9");
});

test("the Bollinger reference fixture matches every row", () => {
  // Rows 20+ of the same published example, checked against all of them.
  const rows = JSON.parse(readFileSync(new URL("./fixtures/research/bollinger-reference.json", import.meta.url), "utf8"));
  const b = bollinger(rows.map((r) => r[1]), 20, 2);
  rows.forEach((r, i) => { if (r[2] !== null) { assert.ok(close(b.middle[i], r[2], 1e-5), "mid " + r[0]); assert.ok(close(b.upper[i], r[3], 1e-5), "up " + r[0]); assert.ok(close(b.lower[i], r[4], 1e-5), "low " + r[0]); } });
});

test("scenario allocation safely groups special currency keys via Map", async () => {
  const { allocation } = await import("../src/research/scenario.js");
  const groups = allocation([
    { symbol: "A", currency: "toString", value: 100 },
    { symbol: "B", currency: "constructor", value: 50 },
    { symbol: "C", currency: "__proto__", value: 25 },
  ]);
  assert.deepEqual(groups.map((g) => [g.currency, g.total]), [["toString", 100], ["constructor", 50], ["__proto__", 25]]);
});
