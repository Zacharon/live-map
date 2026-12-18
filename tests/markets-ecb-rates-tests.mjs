import test from "node:test";
import assert from "node:assert/strict";
import { clearMarketDataCache, createMarketDataResponse } from "../src/api/market-data-response.js";
import { parseCoinbaseCandles } from "../src/markets/parsers.js";

const sdmx = (values) => ({
  dataSets: [{ series: { "0:0": { observations: Object.fromEntries(values.map((v, i) => [i, [v, 0]])) } } }],
  structure: { dimensions: { series: [{ id: "FREQ", values: [{ id: "B" }] }], observation: [{ id: "TIME_PERIOD", values: values.map((_, i) => ({ id: "2026-12-1" + i })) }] } },
});
const ok = (body) => new Response(JSON.stringify(body), { status: 200 });
const call = (query, options) => createMarketDataResponse(new Request("https://live-map.test/api/market-data?" + query), options);
const abort = () => { const e = new Error("aborted"); e.name = "AbortError"; throw e; };

test("ecb-rates: one slow series no longer fails all four", async () => {
  clearMarketDataCache();
  const res = await call("dataset=ecb-rates", { fetchImpl: async (url) => (String(url).includes("EST/") ? abort() : ok(sdmx([2.0, 2.15]))) });
  assert.equal(res.status, 200);
  const { data } = await res.json();
  assert.equal(data.partial, true);
  assert.deepEqual(data.rates.map((r) => r.id), ["MRR", "DFR", "MLF", "ESTR"]);
  assert.equal(data.rates[0].value, 2.15);
  assert.deepEqual(data.rates[0].previous, { date: "2026-12-10", value: 2 });
  assert.deepEqual(data.rates[3], { id: "ESTR", name: "Euro short-term rate (\u20acSTR)", date: null, value: null, previous: null, error: "timeout" }, "unknown stays null, not zero");
});

test("ecb-rates: a failed series falls back to its own last good copy, labelled", async () => {
  clearMarketDataCache();
  let clock = Date.parse("2026-12-17T08:00:00Z");
  const now = () => clock;
  await call("dataset=ecb-rates", { now, fetchImpl: async () => ok(sdmx([1.9, 1.93])) });
  clock += 2 * 864e5;
  const res = await call("dataset=ecb-rates", { now, fetchImpl: async (url) => (String(url).includes("DFR") ? new Response("no", { status: 503 }) : ok(sdmx([1.9, 1.94]))) });
  const { data } = await res.json();
  const dfr = data.rates.find((r) => r.id === "DFR");
  assert.equal(dfr.value, 1.93);
  assert.equal(dfr.stale, true);
  assert.match(dfr.staleReason, /unavailable; copy fetched 2026-12-17 08:00 UTC/);
  assert.equal(data.rates.find((r) => r.id === "MRR").value, 1.94);
  assert.equal(data.partial, true);
  assert.match(res.headers.get("cache-control") || "", /max-age=(\d+)/);
});

test("ecb-rates: all four failing is a 502", async () => {
  clearMarketDataCache();
  const res = await call("dataset=ecb-rates", { fetchImpl: async () => new Response("no", { status: 500 }) });
  assert.equal(res.status, 502);
});

test("crypto-candles: gated like crypto, parsed oldest first, bad rows dropped", async () => {
  clearMarketDataCache();
  const off = await (await call("dataset=crypto-candles", { fetchImpl: async () => assert.fail("no fetch while disabled") })).json();
  assert.equal(off.data.disabled, true);
  assert.deepEqual(off.data.needs, ["MARKET_DATA_CRYPTO_ENABLED", "MARKET_DATA_CRYPTO_TERMS_REVIEWED"]);
  // Coinbase documents candles as [time, low, high, open, close, volume], newest first.
  const rows = [[1765929600, 99, 104, 100, 103, 5], [1765843200, 95, 101, 96, 100, 4], [1765756800, 0, 0, 0, 0, 0], [1765670400, 90, 97, 91, null, 3]];
  assert.deepEqual(parseCoinbaseCandles(rows), [{ date: "2025-12-16", close: 100 }, { date: "2025-12-17", close: 103 }]);
  assert.throws(() => parseCoinbaseCandles({ message: "NotFound" }));
  const env = { MARKET_DATA_CRYPTO_ENABLED: "true", MARKET_DATA_CRYPTO_TERMS_REVIEWED: "true" };
  const urls = [];
  const body = await (await call("dataset=crypto-candles&product=ETH-USD", { env, fetchImpl: async (url) => { urls.push(String(url)); return ok(rows); } })).json();
  assert.deepEqual(urls, ["https://api.exchange.coinbase.com/products/ETH-USD/candles?granularity=86400"]);
  assert.equal(body.data.points.length, 2);
  assert.equal(body.data.asOf, "2025-12-17");
  assert.equal((await call("dataset=crypto-candles&product=../x", { env, fetchImpl: async () => assert.fail() })).status, 400);
});
