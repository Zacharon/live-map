import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createCommands } from "../src/agent/commands.js";
import { RESULT_CAP, fitResult, registerResearchCommands } from "../src/research/commands.js";
import { buildStatements } from "../src/research/sec-xbrl.js";
import { parseWorldBank } from "../src/research/macro.js";

const fx = (name) => JSON.parse(readFileSync(new URL("./fixtures/research/" + name, import.meta.url), "utf8"));
const AGENT_CAP = 6000;

function setup({ research = {}, client = {}, closes = null } = {}) {
  const commands = createCommands();
  const loader = (table) => ({ load: async (dataset, params) => (table[dataset] ? table[dataset](params) : { state: "failed", error: "offline" }) });
  registerResearchCommands({ register: (c) => commands.register(c), research: loader(research), client: loader(client), session: { get: (k) => (k === "closes" ? closes : null) } });
  return commands;
}
const size = (r) => JSON.stringify(r).length;

test("fitResult halves arrays until the result fits, and says so", () => {
  const big = { rows: Array.from({ length: 400 }, (_, i) => ({ i, text: "x".repeat(40) })) };
  const fit = fitResult(big);
  assert.ok(size(fit) <= RESULT_CAP);
  assert.equal(fit.trimmed, true);
  assert.equal(fit.rows[0].i, 0, "keeps the first (newest) rows");
  assert.deepEqual(fitResult({ a: 1 }), { a: 1 });
  assert.equal(fitResult({ s: "x".repeat(9000) }).error, "Result too large to return");
});

test("research commands are registered as read-only with bounded inputs", () => {
  const commands = setup();
  const list = Object.fromEntries(commands.list().map((c) => [c.name, c]));
  for (const n of ["markets.company", "markets.screen", "markets.insiders", "markets.macro", "markets.study"]) assert.equal(list[n]?.effect, "read", n);
});

test("markets.company: real AAPL facts summarised under the agent cap", async () => {
  const financials = buildStatements(fx("sec-companyfacts-aapl-trimmed.json"), { span: "annual" });
  const commands = setup({ research: {
    "company-search": async ({ q }) => ({ state: "ok", data: { results: [{ cik: 320193, ticker: "AAPL", name: "Apple Inc. (" + q + ")" }] } }),
    company: async ({ cik }) => ({ state: "ok", data: { company: { name: "Apple Inc.", cik, tickers: ["AAPL"] }, financials, filings: [{ form: "10-K", filed: "2026-10-31", indexUrl: "https://www.sec.gov/Archives/x" }] } }),
  } });
  const r = await commands.run("markets.company", { query: "apple" });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(size(r.result) < AGENT_CAP, "size " + size(r.result));
  assert.equal(r.result.available, true);
  assert.match(r.result.periods[0], /^FY2026/);
  assert.ok(Object.values(r.result.ratios).every((x) => x.formula));
  assert.equal((await commands.run("markets.company", { query: "x", extra: 1 })).ok, false, "unknown inputs refused");
});

test("markets.company: needs-setup is reported with the variable name, never guessed", async () => {
  const commands = setup({ research: { "company-search": async () => ({ state: "needs-setup", data: { needs: ["SEC_CONTACT_EMAIL"], message: "Set it" } }) } });
  const r = await commands.run("markets.company", { query: "AAPL" });
  assert.deepEqual(r.result.needs, ["SEC_CONTACT_EMAIL"]);
  assert.equal(r.result.available, false);
});

test("markets.macro: World Bank fixture; latest known value, nulls not filled", async () => {
  const { series } = parseWorldBank(fx("worldbank-gdp-growth-usa-deu-jpn.json"));
  const commands = setup({ research: { macro: async () => ({ state: "ok", data: { source: { name: "World Bank", terms: "CC BY 4.0" }, asOf: "2026-12-01", series } }) } });
  const r = await commands.run("markets.macro", { source: "worldbank", series: "NY.GDP.MKTP.KD.ZG", countries: "USA,DEU,JPN" });
  assert.equal(r.ok, true);
  assert.ok(size(r.result) < AGENT_CAP);
  assert.equal(r.result.license, "CC BY 4.0");
  assert.equal(r.result.series.length, 3);
  assert.ok(r.result.series.every((s) => s.latest === null || typeof s.latest.value === "number"));
});

test("markets.study: RSI on file closes; missing data is said, not invented", async () => {
  const closes = [["ACME · file", Array.from({ length: 60 }, (_, i) => ({ date: "2026-10-" + String((i % 28) + 1).padStart(2, "0"), close: 100 + Math.sin(i / 3) * 5 }))]];
  const commands = setup({ closes });
  const r = await commands.run("markets.study", { source: "file", symbol: "acme", study: "rsi", period: 14 });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.result.recent.length, 5);
  assert.ok(r.result.recent.every((row) => typeof row.close === "number"));
  assert.ok(size(r.result) < AGENT_CAP);
  assert.equal((await commands.run("markets.study", { source: "file", symbol: "NONE", study: "rsi" })).result.available, false);
  const off = setup({ client: { "crypto-candles": async () => ({ state: "needs-setup", data: { needs: ["MARKET_DATA_CRYPTO_ENABLED"] } }) } });
  assert.equal((await off.run("markets.study", { source: "crypto", symbol: "BTC-USD", study: "sma" })).result.reason, "needs-setup");
  const badMacd = await commands.run("markets.study", { source: "file", symbol: "acme", study: "macd", period: 26 });
  assert.equal(badMacd.result.ok, false);
  assert.match(badMacd.result.error, /shorter/);
});

test("markets.screen and markets.insiders stay under the cap with large replies", async () => {
  const rows = Array.from({ length: 200 }, (_, i) => ({ name: "Company " + i + " Holdings Incorporated", cik: i, revenue: 1e9 + i, revenueGrowth: 3.14159, netIncome: 1e8, netMargin: 10.2, debtToEquity: 0.5 }));
  const filings = Array.from({ length: 8 }, (_, i) => ({ filed: "2026-12-0" + (i + 1), indexUrl: "https://www.sec.gov/Archives/edgar/data/1/" + "0".repeat(18) + i, document: { owners: [{ name: "Owner " + i, roles: ["Director", "Officer: Chief Executive Officer"] }], transactions: Array.from({ length: 10 }, () => ({ date: "2026-12-01", code: "S", codeMeaning: "Open market or private sale of non-derivative or derivative security", acquiredDisposed: "D", shares: 1000, price: 200 })) } }));
  const commands = setup({ research: {
    screen: async () => ({ state: "ok", data: { period: "CY2025", sort: "revenue", order: "desc", total: 200, universe: 5000, rows } }),
    "company-search": async () => ({ state: "ok", data: { results: [{ cik: 1, ticker: "X", name: "X" }] } }),
    insiders: async () => ({ state: "ok", data: { company: { name: "X" }, filings } }),
  } });
  for (const [name, input] of [["markets.screen", { limit: 20 }], ["markets.insiders", { query: "X" }]]) {
    const r = await commands.run(name, input);
    assert.equal(r.ok, true, name);
    assert.ok(size(r.result) <= RESULT_CAP, name + " " + size(r.result));
  }
});
