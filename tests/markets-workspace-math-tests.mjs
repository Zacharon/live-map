import test from "node:test";
import assert from "node:assert/strict";
import { ASSUMPTIONS, STRATEGIES, runBacktest, signals, sma } from "../src/markets/backtest.js";
import { cleanHolding, closesFor, loadHoldings, MAX_HOLDINGS, valuePortfolio } from "../src/markets/portfolio.js";
import { buildUniverse, heatStep, rankMovers } from "../src/markets/universe.js";
import { marketNews, setupStatus } from "../src/markets/widgets-info.js";

const pts = (closes) => closes.map((close, i) => ({ date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), close }));
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, a + " vs " + b);

test("moving average", () => {
  assert.deepEqual(sma([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]);
});

test("buy and hold equals the benchmark", () => {
  const r = runBacktest(pts([100, 110, 121]), "buy-hold");
  near(r.totalReturn, 0.21);
  near(r.buyHoldReturn, 0.21);
  assert.equal(r.trades, 1);
  assert.equal(r.exposure, 1);
  assert.equal(r.maxDrawdown, 0);
  assert.equal(r.annualised, null, "under a year is not annualised");
  assert.deepEqual(r.curve.map((p) => p.close.toFixed(4)), ["1.0000", "1.1000", "1.2100"]);
});

test("momentum strategy arithmetic, worked by hand", () => {
  // closes 10 11 12 11 10 11 12 13, lookback 2 -> positions 0 0 1 0 0 0 1 1.
  // A position decided at one close earns the next day's return: only day 3 (12 -> 11) and day 7 (12 -> 13).
  const r = runBacktest(pts([10, 11, 12, 11, 10, 11, 12, 13]), "momentum", { lookback: 2 });
  assert.deepEqual(signals([10, 11, 12, 11, 10, 11, 12, 13], "momentum", { lookback: 2 }), [0, 0, 1, 0, 0, 0, 1, 1]);
  const expected = (11 / 12) * (13 / 12);
  near(r.curve.at(-1).close, expected);
  near(r.totalReturn, expected - 1);
  near(r.buyHoldReturn, 0.3);
  near(r.maxDrawdown, 11 / 12 - 1);
  assert.equal(r.trades, 2);
  near(r.exposure, 2 / 7);
  assert.equal(r.endsInvested, true);
});

test("moving-average crossover waits for enough history", () => {
  const closes = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const sig = signals(closes, "sma-cross", { fast: 2, slow: 4 });
  assert.deepEqual(sig.slice(0, 3), [0, 0, 0], "no signal before the slow average exists");
  assert.equal(sig[3], 1, "rising prices put the fast average above the slow one");
  const r = runBacktest(pts(closes), "sma-cross", { fast: 2, slow: 4 });
  assert.ok(r.totalReturn < r.buyHoldReturn, "missing the early rise costs return");
  near(r.curve.at(-1).close, (5 / 4) * (6 / 5) * (7 / 6) * (8 / 7) * (9 / 8) * (10 / 9));
});

test("annualised return needs a year of data", () => {
  const p = [{ date: "2025-01-01", close: 100 }, { date: "2025-07-01", close: 100 }, { date: "2027-01-01", close: 121 }];
  const years = (Date.parse("2027-01-01") - Date.parse("2025-01-01")) / (365.25 * 864e5);
  near(runBacktest(p, "buy-hold").annualised, Math.pow(1.21, 1 / years) - 1, 1e-9);
  assert.equal(runBacktest(p.slice(0, 2).concat([{ date: "2025-12-01", close: 90 }]), "buy-hold").annualised, null);
});

test("bad input is refused with a reason, never a number", () => {
  assert.match(runBacktest(pts([1, 2]), "buy-hold").error, /at least 3/);
  assert.match(runBacktest(pts([1, 2, 3]), "magic").error, /Unknown strategy/);
  assert.match(runBacktest(pts([1, 0, 3]), "buy-hold").error, /positive/);
  assert.match(runBacktest(pts([1, NaN, 3]), "buy-hold").error, /positive/);
  assert.match(runBacktest(pts([1, 2, 3]), "momentum", { lookback: 1.5 }).error, /whole number/);
  assert.match(runBacktest(pts([1, 2, 3]), "momentum", {}).error, /Lookback/);
  assert.match(runBacktest(pts([1, 2, 3, 4, 5, 6]), "sma-cross", { fast: 5, slow: 3 }).error, /Fast days must be less/);
  assert.match(runBacktest(pts([1, 2, 3, 4, 5]), "sma-cross", { fast: 2, slow: 30 }).error, /Not enough closes/);
  assert.match(runBacktest(null, "buy-hold").error, /at least 3/);
});

test("assumptions are stated and every strategy has bounded parameters", () => {
  assert.ok(ASSUMPTIONS.some((a) => /fees/i.test(a)) && ASSUMPTIONS.some((a) => /advice/i.test(a)));
  for (const s of Object.values(STRATEGIES)) for (const p of s.params) assert.ok(p.min <= p.value && p.value <= p.max);
});

test("portfolio: unknown prices stay unknown and are excluded from totals", () => {
  const holdings = [cleanHolding({ symbol: "aaa", quantity: "10", cost: "5", currency: "usd" }), cleanHolding({ symbol: "BBB", quantity: 2 }), cleanHolding({ symbol: "CCC", quantity: 1, cost: 0, currency: "EUR" })];
  const closes = new Map([["AAA · XNYS · USD", [{ close: 7, date: "2026-12-15" }]], ["CCC · XETR · EUR", [{ close: 3, date: "2026-12-15" }]]]);
  const { lines, totals } = valuePortfolio(holdings, closes);
  assert.equal(lines[0].value, 70);
  assert.equal(lines[0].gain, 20);
  assert.equal(lines[0].gainPercent, 40);
  assert.equal(lines[1].value, null);
  assert.equal(lines[1].gain, null);
  assert.equal(lines[2].gain, 3);
  assert.equal(lines[2].gainPercent, null, "no percentage on a zero cost");
  assert.deepEqual(totals.USD, { value: 70, basis: 50, known: 1, unknown: 1 });
  assert.deepEqual(totals.EUR, { value: 3, basis: 0, known: 1, unknown: 0 });
});

test("portfolio: a holding is only valued with closes in its own currency", () => {
  const closes = new Map([
    ["RY · XTSE · CAD", [{ close: 200, date: "2026-12-15" }]],
    ["RY · XNYS · USD", [{ close: 145, date: "2026-12-15" }]],
    ["SHOP · XTSE · CAD", [{ close: 150, date: "2026-12-15" }]],
  ]);
  const { lines, totals } = valuePortfolio([cleanHolding({ symbol: "RY", quantity: 10 }), cleanHolding({ symbol: "SHOP", quantity: 1 }), cleanHolding({ symbol: "RY", quantity: 1, currency: "CAD" })], closes);
  assert.equal(lines[0].value, 1450, "the USD close, though the CAD one comes first in the file");
  assert.equal(lines[1].value, null, "a CAD close never prices a USD holding");
  assert.equal(lines[2].value, 200);
  assert.deepEqual(totals.USD, { value: 1450, basis: 0, known: 1, unknown: 1 });
  assert.equal(closesFor(null, { symbol: "RY", currency: "USD" }), null, "no file loaded");
});

test("portfolio input is validated and loading junk gives an empty list", () => {
  for (const bad of [{ symbol: "", quantity: 1 }, { symbol: "<b>", quantity: 1 }, { symbol: "A", quantity: 0 }, { symbol: "A", quantity: -1 }, { symbol: "A", quantity: "x" }, { symbol: "A", quantity: 1, cost: -1 }, { symbol: "A", quantity: 1e13 }, null]) assert.equal(cleanHolding(bad), null, JSON.stringify(bad));
  assert.equal(cleanHolding({ symbol: "A", quantity: 1, cost: "" }).cost, null, "an empty cost is unknown, not 0");
  assert.equal(cleanHolding({ symbol: "A", quantity: 1, currency: "dollars" }).currency, "USD");
  for (const raw of ["{bad", "null", "{}", '"x"', null, undefined]) assert.deepEqual(loadHoldings(raw), []);
  assert.equal(loadHoldings(JSON.stringify(Array.from({ length: 100 }, () => ({ symbol: "A", quantity: 1 })))).length, MAX_HOLDINGS);
  assert.equal(loadHoldings(JSON.stringify([{ symbol: "A", quantity: 1 }, { symbol: "!!", quantity: 1 }])).length, 1);
});

test("universe: only what was loaded, null changes are kept as null", () => {
  const closes = new Map([["AAA · XTST · USD", [{ date: "2026-12-14", close: 10 }, { date: "2026-12-15", close: 11, text: "11" }]], ["ONE · XTST · USD", [{ date: "2026-12-15", close: 5 }]]]);
  const items = buildUniverse({
    fx: { asOf: "2026-12-16", rates: { USD: 1.1, JPY: 170, GBP: null }, previous: { USD: { close: 1 }, GBP: { close: 0.8 } } },
    crypto: { asOf: "2026-12-16T00:00:00Z", products: [{ id: "BTC-USD", percent: -2 }, { id: "ETH-USD", error: "unavailable" }, { id: "SOL-USD", percent: null }] },
    closes,
  });
  const by = Object.fromEntries(items.map((i) => [i.id, i.percent]));
  near(by["EUR/USD"], 10);
  assert.equal(by["EUR/JPY"], null, "no previous value, no change");
  assert.equal(by["EUR/GBP"], null, "no current value, no change");
  assert.equal(by["BTC-USD"], -2);
  assert.equal(by["SOL-USD"], null);
  assert.ok(!("ETH-USD" in by), "a failed pair is not in the universe");
  near(by["AAA · XTST · USD"], 10);
  assert.equal(by["ONE · XTST · USD"], null);
  assert.deepEqual(buildUniverse({}), []);
  assert.ok(!items.some((i) => /nasdaq|nyse|s&p/i.test(i.group)), "no stock universe is invented");
});

test("movers: unknown changes are left out of rankings and counted", () => {
  const items = [{ id: "a", percent: 3 }, { id: "b", percent: -4 }, { id: "c", percent: null }, { id: "d", percent: 0 }, { id: "e", percent: 1 }];
  const { gainers, losers, unknown, total } = rankMovers(items, 2);
  assert.deepEqual(gainers.map((i) => i.id), ["a", "e"]);
  assert.deepEqual(losers.map((i) => i.id), ["b"]);
  assert.equal(unknown, 1);
  assert.equal(total, 5);
  assert.deepEqual(rankMovers([]), { gainers: [], losers: [], unknown: 0, total: 0 });
});

test("heat steps", () => {
  assert.equal(heatStep(null), null);
  assert.equal(heatStep(NaN), null);
  assert.equal(heatStep(0), 0);
  assert.equal(heatStep(10), 3);
  assert.equal(heatStep(-10), -3);
});

test("market news only takes market-related loaded events and skips filing records", () => {
  const events = [
    { domain: "finance-markets", title: "Bank holds rates", publishedAt: "2026-12-15T10:00:00Z" },
    { domain: "major-news", title: "Oil prices climb after OPEC meeting", publishedAt: "2026-12-16T10:00:00Z" },
    { domain: "major-news", title: "Local football result", publishedAt: "2026-12-16T11:00:00Z" },
    { domain: "finance-markets", provider: "sec-edgar", title: "8-K" },
    { domain: "finance-markets", seriesId: "DGS10", title: "10-year" },
    { domain: "commodity-supply-chain", title: "Port delays" },
    null, { title: 5 },
  ];
  const titles = marketNews(events).map(({ e }) => e.title);
  assert.deepEqual(titles, ["Oil prices climb after OPEC meeting", "Bank holds rates", "Port delays"]);
});

test("setup status words", () => {
  assert.equal(setupStatus("configuration-required"), "missing");
  assert.equal(setupStatus("disabled"), "missing");
  assert.equal(setupStatus("live"), "configured");
  assert.equal(setupStatus("monitoring"), "configured");
  assert.equal(setupStatus(undefined), "unknown");
  assert.equal(setupStatus("???"), "unknown");
});
