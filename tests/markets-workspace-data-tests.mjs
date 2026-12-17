import test from "node:test";
import assert from "node:assert/strict";
import {
  parseCftcRows, parseCoinbaseStats, parseEcbSdmx, parseFrankfurter, parseTreasuryYieldXml, toNumber,
} from "../src/markets/parsers.js";
import { ALLOWED_HOSTS, DATASET_IDS, clearMarketDataCache, createMarketDataResponse, fetchUpstream } from "../src/api/market-data-response.js";
import { createDataClient } from "../src/markets/data-client.js";
import { ageText, fmt, fmtSigned, isStale } from "../src/markets/widget-kit.js";

const DAY = 864e5;

test("toNumber never turns a missing value into zero", () => {
  for (const missing of [null, undefined, "", "   ", "abc", NaN, Infinity, {}, [], true]) assert.equal(toNumber(missing), null, String(missing));
  assert.equal(toNumber("0"), 0);
  assert.equal(toNumber(0), 0);
  assert.equal(toNumber("4.30"), 4.3);
  assert.equal(toNumber("-1.5"), -1.5);
});

test("formatters say Unknown for missing numbers, not 0", () => {
  assert.equal(fmt(null), "Unknown");
  assert.equal(fmt(undefined), "Unknown");
  assert.equal(fmt(NaN), "Unknown");
  assert.equal(fmt(0), "0.00");
  assert.equal(fmtSigned(null), "Unknown");
  assert.equal(fmtSigned(0, 2, "%"), "0.00%");
  assert.equal(fmtSigned(1.234, 1), "+1.2");
});

const treasuryEntry = (date, body) => "<entry><content><m:properties><d:NEW_DATE m:type=\"Edm.DateTime\">" + date + "T00:00:00</d:NEW_DATE>" + body + "</m:properties></content></entry>";

test("Treasury XML: values parsed, empty and null tenors stay null", () => {
  const xml = "<feed>" +
    treasuryEntry("2026-12-02", '<d:BC_1MONTH m:type="Edm.Double">4.30</d:BC_1MONTH><d:BC_2YEAR m:type="Edm.Double">4.84</d:BC_2YEAR><d:BC_10YEAR m:type="Edm.Double">5.06</d:BC_10YEAR><d:BC_20YEAR m:type="Edm.Double" m:null="true" />') +
    treasuryEntry("2026-12-01", '<d:BC_1MONTH m:type="Edm.Double"></d:BC_1MONTH><d:BC_2YEAR m:type="Edm.Double">0.00</d:BC_2YEAR>') + "</feed>";
  const rows = parseTreasuryYieldXml(xml);
  assert.deepEqual(rows.map((r) => r.date), ["2026-12-01", "2026-12-02"], "sorted oldest first");
  assert.equal(rows[0].rates["1M"], null, "empty element is unknown");
  assert.equal(rows[0].rates["2Y"], 0, "a published zero stays zero");
  assert.equal(rows[0].rates["10Y"], null, "absent element is unknown");
  assert.equal(rows[1].rates["20Y"], null, "m:null element is unknown");
  assert.equal(rows[1].rates["10Y"], 5.06);
  assert.deepEqual(parseTreasuryYieldXml("<html>error page</html>"), []);
  assert.deepEqual(parseTreasuryYieldXml(""), []);
  assert.deepEqual(parseTreasuryYieldXml(treasuryEntry("not-a-date", "")), []);
});

const sdmx = (obs, times) => ({
  dataSets: [{ series: { "0:0": { observations: obs } } }],
  structure: { dimensions: { series: [{ id: "FREQ", values: [{ id: "B" }] }, { id: "CURRENCY", values: [{ id: "USD" }] }], observation: [{ id: "TIME_PERIOD", values: times.map((id) => ({ id })) }] } },
});

test("ECB SDMX-JSON: dimensions, dates, nulls dropped not zeroed", () => {
  const series = parseEcbSdmx(sdmx({ 0: [1.07, 0], 1: [null, 0], 2: ["", 0], 3: [1.08, 0] }, ["2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14"]));
  assert.equal(series.length, 1);
  assert.deepEqual(series[0].dimensions, { FREQ: "B", CURRENCY: "USD" });
  assert.deepEqual(series[0].points, [{ date: "2026-12-11", close: 1.07 }, { date: "2026-12-14", close: 1.08 }]);
  assert.deepEqual(parseEcbSdmx({}), []);
  assert.deepEqual(parseEcbSdmx(null), []);
  assert.deepEqual(parseEcbSdmx({ dataSets: [{ series: {} }], structure: {} }), []);
});

test("Frankfurter: latest and range shapes, bad values skipped", () => {
  const latest = parseFrankfurter({ base: "EUR", date: "2026-12-16", rates: { USD: 1.08, JPY: null, GBP: "x" } });
  assert.deepEqual(latest, { base: "EUR", kind: "latest", date: "2026-12-16", rates: { USD: 1.08, JPY: null, GBP: null } });
  const range = parseFrankfurter({ base: "EUR", start_date: "2026-12-01", end_date: "2026-12-03", rates: { "2026-12-03": { USD: 1.09 }, "2026-12-01": { USD: 1.07, JPY: null } } });
  assert.deepEqual(range.series.USD, [{ date: "2026-12-01", close: 1.07 }, { date: "2026-12-03", close: 1.09 }]);
  assert.equal(range.series.JPY, undefined);
  assert.deepEqual(parseFrankfurter(undefined).rates, {});
});

test("Coinbase stats: change is only computed from known open and last", () => {
  const ok = parseCoinbaseStats({ open: "100", last: "110", high: "120", low: "90", volume: "5" });
  assert.equal(ok.change, 10);
  assert.equal(ok.percent, 10);
  const missing = parseCoinbaseStats({ open: "100", last: null });
  assert.equal(missing.last, null);
  assert.equal(missing.change, null);
  assert.equal(missing.percent, null);
  assert.equal(parseCoinbaseStats({ open: "0", last: "5" }).percent, null, "no division by a zero open");
  assert.equal(parseCoinbaseStats(null).last, null);
});

test("CFTC rows: net positions need both sides", () => {
  const rows = parseCftcRows([
    { report_date_as_yyyy_mm_dd: "2026-12-08T00:00:00.000", market_and_exchange_names: " GOLD ", cftc_contract_market_code: "088691", open_interest_all: "352525", noncomm_positions_long_all: "210058", noncomm_positions_short_all: "49798", comm_positions_long_all: "1", comm_positions_short_all: "" },
    { report_date_as_yyyy_mm_dd: "2026-12-01T00:00:00.000", noncomm_positions_long_all: "5" },
    { report_date_as_yyyy_mm_dd: "garbage" },
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].date, "2026-12-08");
  assert.equal(rows[1].nonCommercialNet, 160260);
  assert.equal(rows[1].commercialNet, null, "empty short side makes the net unknown");
  assert.equal(rows[0].nonCommercialNet, null);
  assert.equal(rows[0].openInterest, null);
  assert.deepEqual(parseCftcRows("nope"), []);
});

test("staleness by data date", () => {
  const now = Date.parse("2026-12-16T12:00:00Z");
  assert.equal(isStale("2026-12-15", now, 5), false);
  assert.equal(isStale("2026-12-10", now, 5), true);
  assert.equal(isStale(now - 5 * DAY + 1000, now, 5), false);
  assert.equal(isStale(undefined, now, 5), true, "unknown date is treated as stale");
  assert.equal(isStale("garbage", now, 5), true);
  assert.equal(ageText("2026-12-16T11:30:00Z", now), "under an hour old");
  assert.equal(ageText("2026-12-10T12:00:00Z", now), "6 days old");
  assert.equal(ageText("nope", now), "age unknown");
});

test("data client shares requests, then serves the last good copy as stale on failure", async () => {
  let calls = 0, fail = false, clock = 1000;
  const fetchJson = async () => { calls += 1; if (fail) throw new Error("HTTP 502"); return { data: { asOf: "2026-12-15", rows: [1] } }; };
  const client = createDataClient({ fetchJson, now: () => clock, ttlMs: 100 });
  const [a, b] = await Promise.all([client.load("fx-latest"), client.load("fx-latest")]);
  assert.equal(calls, 1, "two widgets, one request");
  assert.equal(a.state, "ok");
  assert.equal(b.data, a.data);
  clock += 50;
  await client.load("fx-latest");
  assert.equal(calls, 1, "fresh cache");
  clock += 500; fail = true;
  const stale = await client.load("fx-latest");
  assert.equal(stale.state, "stale");
  assert.match(stale.data.staleReason, /Refresh failed/);
  assert.deepEqual(stale.data.rows, [1]);
  const never = await createDataClient({ fetchJson, now: () => clock }).load("treasury-yield");
  assert.equal(never.state, "failed", "no copy at all is a failure, not an empty success");
});

test("data client: disabled datasets are needs-setup, junk is a failure", async () => {
  const setup = await createDataClient({ fetchJson: async () => ({ data: { disabled: true, needs: ["X"] } }) }).load("crypto");
  assert.equal(setup.state, "needs-setup");
  assert.equal((await createDataClient({ fetchJson: async () => ({}) }).load("crypto")).state, "failed");
  assert.equal((await createDataClient({ fetchJson: async () => "text" }).load("crypto")).state, "failed");
  assert.equal((await createDataClient({ fetchJson: async () => ({ data: { stale: true, asOf: "x" } }) }).load("crypto")).state, "stale");
});

// ---- server adapter, with a fake upstream ----
const reply = (body, init = {}) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status: 200, ...init });
const call = (query, options) => createMarketDataResponse(new Request("https://live-map.test/api/market-data?" + query), options);

test("market-data: only fixed datasets and validated parameters", async () => {
  clearMarketDataCache();
  assert.equal((await call("dataset=nope", { fetchImpl: async () => assert.fail("no fetch") })).status, 400);
  assert.equal((await call("", { fetchImpl: async () => assert.fail("no fetch") })).status, 400);
  assert.equal((await call("dataset=__proto__", { fetchImpl: async () => assert.fail("no fetch") })).status, 400);
  for (const bad of ["dataset=fx-latest&symbols=USD,12", "dataset=fx-series&days=5000", "dataset=fx-series&days=abc", "dataset=cftc-cot&markets=ZZZ", "dataset=treasury-yield&month=2026-12",
    "dataset=crypto&products=../../etc"]) {
    const res = await call(bad, { fetchImpl: async () => assert.fail("no fetch for " + bad), env: { MARKET_DATA_CRYPTO_ENABLED: "true", MARKET_DATA_CRYPTO_TERMS_REVIEWED: "true" } });
    assert.equal(res.status, 400, bad);
  }
  assert.equal((await createMarketDataResponse(new Request("https://x.test/api/market-data?dataset=fx-latest", { method: "POST" }))).status, 405);
  assert.equal((await createMarketDataResponse(new Request("https://x.test/api/market-data", { method: "OPTIONS" }))).status, 204);
  assert.ok(DATASET_IDS.includes("treasury-yield"));
});

test("market-data: crypto is off until both server variables are true, and says which", async () => {
  clearMarketDataCache();
  for (const env of [{}, { MARKET_DATA_CRYPTO_ENABLED: "true" }, { MARKET_DATA_CRYPTO_TERMS_REVIEWED: "true" }, { MARKET_DATA_CRYPTO_ENABLED: "yes", MARKET_DATA_CRYPTO_TERMS_REVIEWED: "yes" }]) {
    const body = await (await call("dataset=crypto", { env, fetchImpl: async () => assert.fail("must not fetch while disabled") })).json();
    assert.equal(body.data.disabled, true);
    assert.deepEqual(body.data.needs, ["MARKET_DATA_CRYPTO_ENABLED", "MARKET_DATA_CRYPTO_TERMS_REVIEWED"]);
    assert.deepEqual(body.data.products, []);
    assert.equal(body.sourceStatus.crypto.status, "needs-setup");
  }
  const env = { MARKET_DATA_CRYPTO_ENABLED: "true", MARKET_DATA_CRYPTO_TERMS_REVIEWED: "true" };
  const urls = [];
  const res = await call("dataset=crypto&products=BTC-USD,ETH-USD", { env, fetchImpl: async (url) => { urls.push(String(url)); return url.pathname.includes("ETH") ? new Response("no", { status: 500 }) : reply({ open: "100", last: "90", high: "101", low: "80", volume: "7" }); } });
  const body = await res.json();
  assert.deepEqual(urls.sort(), ["https://api.exchange.coinbase.com/products/BTC-USD/stats", "https://api.exchange.coinbase.com/products/ETH-USD/stats"]);
  assert.equal(body.data.products[0].percent, -10);
  assert.deepEqual(body.data.products[1], { id: "ETH-USD", error: "unavailable" }, "one failed pair is shown as unavailable");
});

test("market-data: upstream failure is a visible 502, a cached copy is served as stale", async () => {
  clearMarketDataCache();
  let clock = 1_000_000, down = false;
  const xml = "<feed>" + treasuryEntry("2026-12-15", '<d:BC_10YEAR m:type="Edm.Double">4.84</d:BC_10YEAR>') + "</feed>";
  const options = { now: () => clock, fetchImpl: async () => { if (down) throw new Error("boom"); return reply(xml); } };
  const first = await (await call("dataset=treasury-yield", options)).json();
  assert.equal(first.data.asOf, "2026-12-15");
  assert.equal(first.data.stale, false);
  clock += 60_000;
  const cached = await (await call("dataset=treasury-yield", options)).json();
  assert.equal(cached.data.cached, true, "second request inside the window is cached");
  clock += 20 * 60_000; down = true;
  const stale = await (await call("dataset=treasury-yield", options)).json();
  assert.equal(stale.data.stale, true);
  assert.match(stale.data.staleReason, /showing the copy fetched at/);
  assert.equal(stale.sourceStatus["treasury-yield"].status, "degraded");
  assert.ok(stale.warnings.length);
  clearMarketDataCache();
  const failed = await call("dataset=treasury-yield", options);
  assert.equal(failed.status, 502);
  const body = await failed.json();
  assert.equal(body.data, null);
  assert.ok(!JSON.stringify(body).includes("boom"), "no raw upstream error text");
});

test("market-data: an empty Treasury month falls back to the previous month, then reports empty", async () => {
  clearMarketDataCache();
  const months = [];
  const xml = "<feed>" + treasuryEntry("2026-11-28", '<d:BC_2YEAR m:type="Edm.Double">4.1</d:BC_2YEAR>') + "</feed>";
  const body = await (await call("dataset=treasury-yield", { now: () => Date.parse("2026-12-01T05:00:00Z"), fetchImpl: async (url) => { months.push(url.searchParams.get("field_tdr_date_value_month")); return months.length === 1 ? reply("<feed></feed>") : reply(xml); } })).json();
  assert.deepEqual(months, ["202612", "202611"]);
  assert.equal(body.data.asOf, "2026-11-28");
  clearMarketDataCache();
  const empty = await (await call("dataset=treasury-yield", { fetchImpl: async () => reply("<feed></feed>") })).json();
  assert.deepEqual(empty.data.rows, []);
  assert.equal(empty.data.asOf, null);
});

test("market-data: upstream limits (host allowlist, redirects, size, timeout)", async () => {
  await assert.rejects(fetchUpstream("https://evil.example/x", { fetchImpl: async () => assert.fail("no fetch") }), /allowlisted/);
  await assert.rejects(fetchUpstream("http://home.treasury.gov/x", { fetchImpl: async () => assert.fail("no fetch") }), /allowlisted/);
  for (const host of ALLOWED_HOSTS) assert.ok(/^[a-z.-]+$/.test(host) && !host.includes("*"));
  let seen;
  await fetchUpstream("https://api.frankfurter.dev/v1/latest", { fetchImpl: async (_u, init) => { seen = init; return reply("{}"); } });
  assert.equal(seen.redirect, "error");
  assert.ok(seen.signal);
  await assert.rejects(fetchUpstream("https://api.frankfurter.dev/v1/latest", { fetchImpl: async () => reply("x".repeat(10), { headers: { "content-length": "99999999" } }) }), /too large/);
  await assert.rejects(fetchUpstream("https://api.frankfurter.dev/v1/latest", { fetchImpl: async () => new Response(new Blob([new Uint8Array(2_000_000)]).stream()) }), /too large/);
  await assert.rejects(fetchUpstream("https://api.frankfurter.dev/v1/latest", { fetchImpl: async () => new Response("no", { status: 503 }) }), /HTTP 503/);
});

test("market-data: FX latest computes no change when the earlier day is missing", async () => {
  clearMarketDataCache();
  const fetchImpl = async (url) => (url.pathname.endsWith("latest") ? reply({ base: "EUR", date: "2026-12-16", rates: { USD: 1.08, JPY: 170 } })
    : reply({ base: "EUR", start_date: "2026-12-09", end_date: "2026-12-16", rates: { "2026-12-15": { USD: 1.07 }, "2026-12-16": { USD: 1.08, JPY: 170 } } }));
  const { data } = await (await call("dataset=fx-latest&symbols=USD,JPY", { fetchImpl })).json();
  assert.equal(data.previous.USD.close, 1.07);
  assert.equal(data.previous.JPY, undefined, "JPY has no earlier value, so no change is derived");
  clearMarketDataCache();
  const noRange = await (await call("dataset=fx-latest", { fetchImpl: async (url) => { if (!url.pathname.endsWith("latest")) throw new Error("range down"); return reply({ base: "EUR", date: "2026-12-16", rates: { USD: 1.08 } }); } })).json();
  assert.equal(noRange.data.previous, null);
  assert.equal(noRange.data.rates.USD, 1.08);
});

test("market-data: unknown parameters and another order do not cause a new upstream read", async () => {
  clearMarketDataCache();
  let reads = 0;
  const fetchImpl = async () => { reads += 1; return reply({ base: "EUR", date: "2026-12-15", rates: { USD: 1.1, GBP: 0.8 } }); };
  const now = () => Date.parse("2026-12-16T12:00:00Z");
  await call("dataset=fx-latest&symbols=USD,GBP", { fetchImpl, now });
  const first = reads;
  assert.ok(first > 0);
  for (const query of ["symbols=GBP,USD", "symbols=usd,gbp&junk=1", "junk=2&symbols=USD,GBP"]) assert.equal((await call("dataset=fx-latest&" + query, { fetchImpl, now })).status, 200);
  assert.equal(reads, first);
});
