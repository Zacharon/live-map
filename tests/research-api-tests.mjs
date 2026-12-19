import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { RESEARCH_DATASETS, clearResearchCache, createResearchResponse, fetchResearch } from "../src/api/research-response.js";
import { QUOTE_PROVIDERS, quoteGate } from "../src/research/quotes.js";

const fx = (name) => readFileSync(new URL("./fixtures/research/" + name, import.meta.url), "utf8");
const CONTACT = "ops@example.org"; // reserved example domain, not a real contact
const SEC_ENV = { SEC_CONTACT_EMAIL: CONTACT };
const KEY = "not-a-real-key";
const ok = (body, status = 200) => new Response(body, { status, headers: { "content-type": "application/json" } });

function fakeFetch(routes) {
  const calls = [];
  const impl = async (url, init) => {
    const u = String(url);
    calls.push({ url: u, init });
    for (const [pattern, reply] of routes) if (pattern.test(u)) return typeof reply === "function" ? reply(u, init) : ok(reply);
    return ok("not found", 404);
  };
  return { impl, calls };
}
const call = async (query, { env = {}, routes = [], ip, sleep, now } = {}) => {
  const f = fakeFetch(routes);
  const res = await createResearchResponse(new Request("https://live.example/api/research?" + query), { env, fetchImpl: f.impl, context: { ip }, sleep: sleep || (async () => {}), ...(now ? { now } : {}) });
  const text = await res.text();
  return { res, text, body: JSON.parse(text), calls: f.calls };
};
const SEC_ROUTES = [
  [/company_tickers\.json$/, fx("sec-company-tickers-sample.json")],
  [/submissions\/CIK0000320193\.json$/, fx("sec-submissions-aapl-trimmed.json")],
  [/companyfacts\/CIK0000320193\.json$/, fx("sec-companyfacts-aapl-trimmed.json")],
  [/\/form4\.xml$/, () => new Response(fx("sec-form4-sample.xml"), { status: 200 })],
];

test.beforeEach(() => clearResearchCache());

test("SEC datasets are off with a clear message until SEC_CONTACT_EMAIL is set, and fetch nothing", async () => {
  for (const ds of ["company&ticker=AAPL", "company-search&q=apple", "insiders&cik=320193", "screen"]) {
    const r = await call("dataset=" + ds, { routes: SEC_ROUTES });
    assert.equal(r.res.status, 200);
    assert.equal(r.body.data.disabled, true);
    assert.deepEqual(r.body.data.needs, ["SEC_CONTACT_EMAIL"]);
    assert.equal(r.calls.length, 0, ds);
  }
  const bad = await call("dataset=company&ticker=AAPL", { env: { SEC_CONTACT_EMAIL: "not an email" } });
  assert.equal(bad.body.data.disabled, true);
});

test("company: declared User-Agent goes to the SEC only, never into the reply", async () => {
  const r = await call("dataset=company&ticker=aapl", { env: SEC_ENV, routes: SEC_ROUTES });
  assert.equal(r.res.status, 200, r.text);
  const d = r.body.data;
  assert.equal(d.company.name, "Apple Inc.");
  assert.equal(d.financials.periods[0].label, "FY2026");
  assert.ok(d.filings.length > 0);
  for (const c of r.calls) {
    assert.match(new URL(c.url).hostname, /^(data|www)\.sec\.gov$/);
    assert.equal(c.init.headers["user-agent"], "LiveMap-Research/1.0 (" + CONTACT + ")");
    assert.equal(c.init.redirect, "error");
  }
  assert.ok(!r.text.includes(CONTACT), "the contact address is not echoed");
  assert.ok(r.text.length < 60000, "reduced on the server: " + r.text.length);
  const unknown = await call("dataset=company&ticker=ZZZZ", { env: SEC_ENV, routes: SEC_ROUTES });
  assert.equal(unknown.res.status, 404);
  assert.equal((await call("dataset=company&ticker=a;b", { env: SEC_ENV })).res.status, 400);
});

test("SEC requests are paced at least 110 ms apart (under 10 a second)", async () => {
  const waits = [];
  let clock = 1_000_000;
  const now = () => clock;
  const sleep = async (ms) => { waits.push(ms); };
  for (let i = 0; i < 5; i++) await fetchResearch("https://data.sec.gov/submissions/CIK0000320193.json", { fetchImpl: async () => ok("{}"), now, sleep });
  assert.deepEqual(waits, [120, 240, 360, 480], "queued requests wait their turn");
  clock += 10_000;
  waits.length = 0;
  await fetchResearch("https://data.sec.gov/x.json", { fetchImpl: async () => ok("{}"), now, sleep });
  assert.deepEqual(waits, [], "after a quiet spell there is no wait");
});

test("an SEC request that would wait past its deadline is refused without taking a queue slot", async () => {
  clearResearchCache();
  const waits = [];
  const now = () => 2_000_000;
  const sleep = async (ms) => { waits.push(ms); };
  const fetchImpl = async () => ok("{}");
  await fetchResearch("https://data.sec.gov/a.json", { fetchImpl, now, sleep });
  for (let i = 0; i < 3; i++) await assert.rejects(fetchResearch("https://data.sec.gov/b.json", { fetchImpl: async () => assert.fail("no fetch"), now, sleep, deadline: now() + 50 }), { name: "AbortError" });
  await fetchResearch("https://data.sec.gov/c.json", { fetchImpl, now, sleep });
  assert.deepEqual(waits, [120], "refused requests did not push the queue back");
});

test("fetchResearch refuses hosts off the list, credentials in URLs and oversized bodies", async () => {
  await assert.rejects(fetchResearch("https://evil.example/x", { fetchImpl: async () => ok("{}") }), /allowlisted/);
  await assert.rejects(fetchResearch("http://api.worldbank.org/x", { fetchImpl: async () => ok("{}") }), /allowlisted/);
  await assert.rejects(fetchResearch("https://u:p@api.worldbank.org/x", { fetchImpl: async () => ok("{}") }), /allowlisted/);
  await assert.rejects(fetchResearch("https://api.bls.gov/x", { fetchImpl: async () => new Response("x".repeat(1_000_001)) }), /too large/);
  await assert.rejects(fetchResearch("https://api.bls.gov/x", { fetchImpl: async () => ok("{}", 500) }), /HTTP 500/);
});

test("insiders: Form 4 documents parsed; a failing document is marked, not invented", async () => {
  let n = 0;
  const routes = [SEC_ROUTES[0], SEC_ROUTES[1], [/\/form4\.xml$/, () => (n++ === 1 ? ok("err", 500) : new Response(fx("sec-form4-sample.xml")))]];
  const r = await call("dataset=insiders&cik=320193&limit=3", { env: SEC_ENV, routes });
  assert.equal(r.res.status, 200, r.text);
  const f = r.body.data.filings;
  assert.equal(f.length, 3);
  assert.equal(f.filter((x) => x.unavailable).length, 1);
  assert.equal(f.find((x) => x.document).document.transactions[0].code, "S");
});

test("screener: frames fetched once, 404 frames are empty, reply bounded and cached", async () => {
  const frames = JSON.parse(fx("sec-frames-cy2025-trimmed.json"));
  const routes = [[/\/frames\/us-gaap\/(\w+)\/USD\/(\w+)\.json$/, (u) => { const [, tag, period] = /frames\/us-gaap\/(\w+)\/USD\/(\w+)\.json$/.exec(u); const hit = frames[tag + "-" + period]; return hit ? ok(JSON.stringify(hit)) : ok("{}", 404); }]];
  const r = await call("dataset=screen&year=2025&sort=netMargin&limit=3", { env: SEC_ENV, routes });
  assert.equal(r.res.status, 200, r.text);
  assert.equal(r.body.data.rows.length, 3);
  assert.equal(r.body.data.period, "CY2025");
  assert.ok(r.calls.length >= 10 && r.calls.length <= 14, "one request per frame: " + r.calls.length);
  assert.ok(r.calls.every((c) => !/SalesRevenueNet/.test(c.url)), "a tag that left the taxonomy is not requested");
  const again = await call("dataset=screen&year=2025&sort=revenue&limit=3", { env: SEC_ENV, routes });
  assert.equal(again.calls.length, 0, "rows reused for another sort");
  assert.equal((await call("dataset=screen&year=1999", { env: SEC_ENV })).res.status, 400);
  assert.equal((await call("dataset=screen&minRevenue=abc", { env: SEC_ENV })).res.status, 400);
});

test("macro: World Bank, Eurostat and BLS through the handler, with sources and units", async () => {
  const routes = [[/api\.worldbank\.org/, fx("worldbank-gdp-growth-usa-deu-jpn.json")], [/ec\.europa\.eu/, fx("eurostat-hicp-ea-de.json")], [/api\.bls\.gov/, fx("bls-v1-cpi-unemployment.json")]];
  const wb = await call("dataset=macro&source=worldbank&series=NY.GDP.MKTP.KD.ZG&countries=USA,DEU,JPN", { routes });
  assert.equal(wb.res.status, 200, wb.text);
  assert.equal(wb.body.data.source.terms, "CC BY 4.0");
  assert.match(wb.calls[0].url, /country\/DEU;JPN;USA\/indicator\/NY\.GDP\.MKTP\.KD\.ZG\?/);
  const es = await call("dataset=macro&source=eurostat&series=prc_hicp_minr&countries=EA,DE", { routes });
  assert.equal(es.body.data.series[0].unit, "%");
  const bls = await call("dataset=macro&source=bls&series=LNS14000000", { routes });
  assert.equal(bls.calls[0].init.method, "POST");
  assert.equal(bls.body.data.series.length, 1);
  for (const q of ["source=worldbank&countries=US", "source=worldbank&series=../x", "source=eurostat&series=evil", "source=bls&series=ABCDEFGHI", "source=nope"]) assert.equal((await call("dataset=macro&" + q, { routes })).res.status, 400, q);
});

test("a failed upstream is a 502 with a sanitised reason, or the last good copy marked stale", async () => {
  let up = true;
  const routes = [[/ec\.europa\.eu/, () => (up ? ok(fx("eurostat-une-rt-m-de-fr.json")) : ok("boom", 503))]];
  const q = "dataset=macro&source=eurostat&series=une_rt_m&countries=DE,FR";
  let clock = Date.parse("2026-12-17T10:00:00Z");
  const now = () => clock;
  assert.equal((await call(q, { routes, now })).res.status, 200);
  up = false;
  clock += 7 * 24 * 3600e3; // past every cache lifetime
  const stale = await call(q, { routes, now });
  assert.equal(stale.body.data.stale, true);
  clearResearchCache();
  const failed = await call(q, { routes, now });
  assert.equal(failed.res.status, 502);
  assert.match(failed.body.errors[0], /HTTP 503/);
});

test("quote gate: names only, owner-only when terms forbid display, header-borne key", () => {
  assert.deepEqual(quoteGate({}).needs, ["FINANCE_API_KEY", "FINANCE_QUOTES_PROVIDER", "FINANCE_QUOTES_TERMS_REVIEWED"]);
  const env = { FINANCE_API_KEY: KEY, FINANCE_QUOTES_PROVIDER: "finnhub", FINANCE_QUOTES_TERMS_REVIEWED: "true" };
  assert.deepEqual(quoteGate(env).needs, ["FINANCE_QUOTES_OWNER_IPS"]);
  const withOwners = { ...env, FINANCE_QUOTES_OWNER_IPS: "203.0.113.7" };
  assert.equal(quoteGate(withOwners, "198.51.100.1").reason, "owner-only");
  assert.equal(quoteGate(withOwners, "").reason, "owner-only");
  assert.equal(quoteGate(withOwners, "203.0.113.7").enabled, true);
  assert.equal(quoteGate({ ...withOwners, FINANCE_QUOTES_TERMS_REVIEWED: "yes" }, "203.0.113.7").enabled, false);
  for (const p of Object.values(QUOTE_PROVIDERS)) {
    assert.equal(p.publicDisplay, false, p.id + " terms do not allow public display");
    const req = p.request("AAPL", KEY);
    assert.ok(!req.url.includes(KEY), "key never in the URL");
    assert.ok(Object.values(req.headers).some((h) => h.includes(KEY)));
  }
});

test("quote parsers: documented samples; zeros and unknown symbols are not prices", () => {
  const f = QUOTE_PROVIDERS.finnhub.parse(JSON.parse(fx("finnhub-quote-docs-sample.json")), "AAPL");
  assert.equal(f.price, 261.74);
  assert.equal(f.time, "2020-02-25T14:30:00.000Z");
  assert.equal(QUOTE_PROVIDERS.finnhub.parse({ c: 0, d: null, dp: null, h: 0, l: 0, o: 0, pc: 0, t: 0 }, "NOPE"), null);
  assert.throws(() => QUOTE_PROVIDERS.finnhub.parse({ error: "Invalid API key " + KEY }, "AAPL"), (e) => !e.message.includes(KEY));
  const t = QUOTE_PROVIDERS.twelvedata.parse(JSON.parse(fx("twelvedata-quote-aapl-demo.json")), "AAPL");
  assert.equal(t.price, 326.57001);
  assert.equal(t.currency, "USD");
  assert.equal(t.marketOpen, false);
  assert.equal(QUOTE_PROVIDERS.twelvedata.parse({ code: 404, status: "error", message: "symbol not found" }, "X"), null);
  assert.throws(() => QUOTE_PROVIDERS.twelvedata.parse({ code: 401, status: "error", message: "key " + KEY }, "X"), (e) => !e.message.includes(KEY));
});

test("quotes route: off without setup, owner-only for others, never echoes the key, never CDN-cached", async () => {
  const env = { FINANCE_API_KEY: KEY, FINANCE_QUOTES_PROVIDER: "twelvedata", FINANCE_QUOTES_TERMS_REVIEWED: "true", FINANCE_QUOTES_OWNER_IPS: "203.0.113.7" };
  const routes = [[/api\.twelvedata\.com\/quote\?symbol=AAPL$/, fx("twelvedata-quote-aapl-demo.json")], [/api\.twelvedata\.com/, JSON.stringify({ code: 404, status: "error", message: "not found" })]];
  const off = await call("dataset=quotes&symbols=AAPL", { routes });
  assert.equal(off.body.data.disabled, true);
  assert.equal(off.calls.length, 0);
  const stranger = await call("dataset=quotes&symbols=AAPL", { env, routes, ip: "198.51.100.1" });
  assert.equal(stranger.body.data.reason, "owner-only");
  assert.equal(stranger.calls.length, 0);
  const owner = await call("dataset=quotes&symbols=AAPL,ZZZZ", { env, routes, ip: "203.0.113.7" });
  assert.equal(owner.res.status, 200, owner.text);
  assert.equal(owner.res.headers.get("cache-control"), "private, no-store");
  assert.equal(owner.body.data.quotes[0].price, 326.57001);
  assert.equal(owner.body.data.quotes[1].notFound, true);
  assert.equal(owner.calls[0].init.headers.Authorization, "apikey " + KEY);
  for (const r of [off, stranger, owner]) assert.ok(!r.text.includes(KEY), "key never in a reply");
  const forged = await createResearchResponse(new Request("https://live.example/api/research?dataset=quotes&symbols=AAPL", { headers: { "x-forwarded-for": "203.0.113.7", "x-nf-client-connection-ip": "203.0.113.7" } }), { env, fetchImpl: async () => assert.fail("no fetch"), context: {} });
  assert.equal((await forged.json()).data.reason, "owner-only", "headers cannot claim the owner address");
  clearResearchCache();
  const down = await call("dataset=quotes&symbols=AAPL", { env, routes: [[/twelvedata/, JSON.stringify({ code: 500, status: "error", message: "err " + KEY })]], ip: "203.0.113.7" });
  assert.equal(down.res.status, 502);
  assert.ok(!down.text.includes(KEY));
  assert.equal((await call("dataset=quotes&symbols=" + "A,".repeat(9) + "A", { env })).res.status, 400);
});

test("status reports names and booleans only", async () => {
  const env = { ...SEC_ENV, FINANCE_API_KEY: KEY, FINANCE_QUOTES_PROVIDER: "finnhub", FINANCE_QUOTES_TERMS_REVIEWED: "true", FINANCE_QUOTES_OWNER_IPS: "203.0.113.7" };
  const r = await call("dataset=status", { env, ip: "203.0.113.7" });
  assert.equal(r.body.data.sec.configured, true);
  assert.equal(r.body.data.quotes.ownerAccess, true);
  assert.ok(!r.text.includes(KEY) && !r.text.includes(CONTACT) && !r.text.includes("203.0.113.7"));
  assert.deepEqual(RESEARCH_DATASETS.sort(), ["company", "company-search", "insiders", "macro", "quotes", "screen", "status"]);
  assert.equal((await call("dataset=nope")).res.status, 400);
  const post = await createResearchResponse(new Request("https://live.example/api/research?dataset=status", { method: "POST", body: "{}" }));
  assert.equal(post.status, 405);
});

test("every reply is sent within the deadline: a hung upstream gives 502 timeout or the last good copy", async () => {
  const hang = () => new Promise(() => {});
  const started = Date.now();
  const res = await createResearchResponse(new Request("https://live.example/api/research?dataset=macro&source=bls"), { fetchImpl: hang, deadlineMs: 60 });
  assert.ok(Date.now() - started < 1000, "answered in " + (Date.now() - started) + " ms");
  assert.equal(res.status, 502);
  assert.match((await res.json()).errors[0], /timeout/);
  // A fetch started after the deadline is refused without reaching the network.
  await assert.rejects(fetchResearch("https://api.bls.gov/x", { fetchImpl: async () => assert.fail("no fetch"), deadline: Date.now() - 1 }), { name: "AbortError" });
  // The SEC pacing queue counts against the deadline too.
  const slowSleep = (ms) => new Promise((r) => setTimeout(r, ms * 50));
  const env = { SEC_CONTACT_EMAIL: "ops@example.org" };
  const t0 = Date.now();
  const sec = await createResearchResponse(new Request("https://live.example/api/research?dataset=company&ticker=AAPL"), { env, fetchImpl: hang, sleep: slowSleep, deadlineMs: 80 });
  assert.ok(Date.now() - t0 < 1000);
  assert.equal(sec.status, 502);
});

test("the default deadline leaves room under Netlify's 10 s limit", async () => {
  const { REPLY_DEADLINE_MS } = await import("../src/api/research-response.js");
  assert.ok(REPLY_DEADLINE_MS <= 8500, String(REPLY_DEADLINE_MS));
});

test("quotes deduplicate symbols accurately and Cloudflare Worker forwards cf-connecting-ip", async () => {
  const env = { FINANCE_API_KEY: KEY, FINANCE_QUOTES_PROVIDER: "twelvedata", FINANCE_QUOTES_TERMS_REVIEWED: "true", FINANCE_QUOTES_OWNER_IPS: "203.0.113.7" };
  const routes = [[/api\.twelvedata\.com\/quote\?symbol=AAPL$/, fx("twelvedata-quote-aapl-demo.json")], [/api\.twelvedata\.com/, JSON.stringify({ code: 404, status: "error", message: "not found" })]];
  const res = await call("dataset=quotes&symbols=AAPL,AAPL,ZZZZ", { env, routes, ip: "203.0.113.7" });
  assert.equal(res.res.status, 200);
  assert.deepEqual(res.body.data.quotes.map((q) => q.symbol), ["AAPL", "ZZZZ"]);
  assert.equal(res.body.data.quotes[1].notFound, true);

  const worker = (await import("../src/worker.js")).default;
  const statusRes = await worker.fetch(new Request("https://live.example/api/research?dataset=status", { headers: { "cf-connecting-ip": "203.0.113.7" } }), env);
  assert.equal(statusRes.status, 200);
  assert.equal((await statusRes.json()).data.quotes.ownerAccess, true);
});

test("a caller joining an aborted in-flight build retries once if it still has budget", async () => {
  clearResearchCache();
  let calls = 0;
  const fetchImpl = async (_url, { signal }) => {
    calls += 1;
    if (calls === 1) {
      return new Promise((_, reject) => {
        signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })), { once: true });
      });
    }
    return ok(fx("bls-v1-cpi-unemployment.json"));
  };
  const req = () => new Request("https://live.example/api/research?dataset=macro&source=bls&series=LNS14000000");
  const shortReq = createResearchResponse(req(), { fetchImpl, deadlineMs: 40 });
  const longReq = createResearchResponse(req(), { fetchImpl, deadlineMs: 4000 });
  const [r1, r2] = await Promise.all([shortReq, longReq]);
  assert.equal(r1.status, 502);
  assert.equal(r2.status, 200);
  assert.equal(calls, 2);
});
