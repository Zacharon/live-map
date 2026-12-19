import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildScreenRows, buildStatements, choosePeriods, framePeriod, pickCell, recentFilings, reduceFrame, reduceTickers, screen, searchTickers } from "../src/research/sec-xbrl.js";
import { TRANSACTION_CODES, form4Entries, form4XmlUrl, parseForm4 } from "../src/research/insiders.js";
import { MACRO_SERIES, lastKnown, parseBls, parseEurostat, parseWorldBank, unitFromName } from "../src/research/macro.js";

const fx = (name) => readFileSync(new URL("./fixtures/research/" + name, import.meta.url), "utf8");
const json = (name) => JSON.parse(fx(name));
const AAPL = json("sec-companyfacts-aapl-trimmed.json");

test("annual statements from real AAPL companyfacts: labels, values, tags", () => {
  const s = buildStatements(AAPL, { span: "annual" });
  assert.deepEqual(s.periods.slice(0, 3).map((p) => p.label), ["FY2026", "FY2025", "FY2024"]);
  assert.equal(s.periods[0].end, "2026-09-26", "Apple's fiscal year ends in September; the period keeps the filed end date");
  const line = (id) => s.statements.flatMap((x) => x.lines).find((l) => l.id === id);
  assert.equal(line("revenue").cells[0].val, 478834000000);
  assert.equal(line("revenue").cells[0].tag, "RevenueFromContractWithCustomerExcludingAssessedTax");
  assert.equal(line("netIncome").cells[1].val, 112010000000);
  assert.equal(line("assets").cells[0].val, 404548000000, "balance sheet uses the instant at the year end");
  const ratio = (id) => s.ratios.find((r) => r.id === id);
  assert.ok(Math.abs(ratio("grossMargin").values[0] - (233602 / 478834) * 100) < 1e-9);
  assert.equal(ratio("freeCashFlow").values[0], 145097000000 - 9041000000);
  assert.ok(ratio("revenueGrowth").values.every((v) => v === null || Number.isFinite(v)));
  for (const r of s.ratios) assert.ok(r.formula.length > 5, r.id + " names its formula");
});

test("quarters: 3-month periods only; year-to-date cash flow stays unknown", () => {
  const q = buildStatements(AAPL, { span: "quarterly" });
  assert.equal(q.periods[0].label, "Q3 FY2026");
  const rev = q.statements[0].lines[0].cells;
  assert.equal(rev[0].val, 109417000000, "the 3-month figure, not the 9-month one (364357000000)");
  const ocf = q.statements.find((x) => x.id === "cash").lines[0].cells;
  assert.equal(ocf[0], null, "Q3 10-Q cash flow is 9 months to date: unknown, not derived, not zero");
});

// Synthetic facts for rules the real sample does not show in one place.
const fact = (o) => ({ form: "10-K", fp: "FY", ...o });
const synthetic = { facts: { "us-gaap": {
  SalesRevenueNet: { units: { USD: [fact({ start: "2016-01-01", end: "2016-12-31", val: 90, accn: "0000000001-17-000001", fy: 2016, filed: "2017-02-01" })] } },
  RevenueFromContractWithCustomerExcludingAssessedTax: { units: { USD: [
    fact({ start: "2017-01-01", end: "2017-12-31", val: 100, accn: "0000000001-18-000001", fy: 2017, filed: "2018-02-01" }),
    fact({ start: "2017-01-01", end: "2017-12-31", val: 95, accn: "0000000001-19-000001", fy: 2018, filed: "2019-02-01" }),
    fact({ start: "2018-01-01", end: "2018-12-31", val: 120, accn: "0000000001-19-000001", fy: 2018, filed: "2019-02-01" }),
  ] } },
  NetIncomeLoss: { units: { USD: [fact({ start: "2018-01-01", end: "2018-12-31", val: 0, accn: "0000000001-19-000001", fy: 2018, filed: "2019-02-01" })] } },
} } };

test("differing tags per year, restatements kept, missing stays unknown, zero stays zero", () => {
  const s = buildStatements(synthetic, { span: "annual" });
  assert.deepEqual(s.periods.map((p) => p.label), ["FY2018", "FY2017", "FY2016"]);
  const rev = s.statements[0].lines[0];
  assert.deepEqual(rev.cells.map((c) => c.tag), ["RevenueFromContractWithCustomerExcludingAssessedTax", "RevenueFromContractWithCustomerExcludingAssessedTax", "SalesRevenueNet"]);
  assert.equal(rev.cells[1].val, 95, "latest filed value shown");
  assert.deepEqual({ v: rev.cells[1].restated.val, filed: rev.cells[1].restated.filed }, { v: 100, filed: "2018-02-01" });
  assert.equal(s.restatements.length, 1);
  const ni = s.statements[0].lines.find((l) => l.id === "netIncome");
  assert.equal(ni.cells[0].val, 0, "a filed zero is a value");
  assert.equal(ni.cells[1], null, "no filed value is unknown");
  const growth = s.ratios.find((r) => r.id === "revenueGrowth").values;
  assert.ok(Math.abs(growth[0] - (120 / 95 - 1) * 100) < 1e-9);
  assert.equal(growth[1], null, "2017 vs 2016 used different tags, so no growth is claimed");
  assert.equal(s.ratios.find((r) => r.id === "netMargin").values[1], null);
  assert.ok(s.statements[1].lines.every((l) => l.cells.every((c) => c === null)), "no balance sheet facts: all unknown");
});

test("a comparative first seen in a later filing does not borrow that filing's year", () => {
  const p = choosePeriods({ facts: { "us-gaap": { NetIncomeLoss: { units: { USD: [
    fact({ start: "2020-01-01", end: "2020-12-31", val: 5, accn: "0000000001-22-000001", fy: 2021, filed: "2022-02-01" }),
    fact({ start: "2021-01-01", end: "2021-12-31", val: 6, accn: "0000000001-22-000001", fy: 2021, filed: "2022-02-01" }),
  ] } } } } });
  assert.deepEqual(p.annual.map((x) => x.label), ["FY2021", "Year to 2020-12-31"]);
});

test("pickCell ignores unusable facts", () => {
  assert.equal(pickCell([{ val: "12", accn: "a", filed: "2020-01-01" }, { val: 3 }], "T"), null);
});

test("ticker search: exact ticker first, one row per company, name search", () => {
  const rows = reduceTickers(json("sec-company-tickers-sample.json"));
  assert.equal(searchTickers(rows, "aapl")[0].cik, 320193);
  assert.deepEqual(searchTickers(rows, "alphabet").map((r) => r.cik), [1652044]);
  assert.equal(searchTickers(rows, "BRK")[0].cik, 1067983);
  assert.deepEqual(searchTickers(rows, ""), []);
  assert.deepEqual(searchTickers(rows, "zzzz"), []);
});

test("recent filings carry SEC links and drop malformed accession numbers", () => {
  const f = recentFilings(json("sec-submissions-aapl-trimmed.json"), { forms: ["10-K", "10-Q"] });
  assert.ok(f.length >= 3);
  assert.match(f[0].indexUrl, /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/320193\/\d{18}\/\d{10}-\d{2}-\d{6}-index\.htm$/);
  assert.deepEqual(recentFilings({ cik: 1, filings: { recent: { form: ["10-K"], accessionNumber: ["../../x"], filingDate: [""], reportDate: [""], primaryDocument: ["a.htm"] } } }), []);
});

test("screener from real frames: tag preference, same-tag growth, unknowns sort last", () => {
  const raw = json("sec-frames-cy2025-trimmed.json");
  const get = (tag, period) => reduceFrame(raw[tag + "-" + period]);
  const frames = {
    revenue: Object.fromEntries(["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "RevenueFromContractWithCustomerIncludingAssessedTax"].map((t) => [t, { current: get(t, "CY2025"), previous: get(t, "CY2024") }])),
    netIncome: { NetIncomeLoss: { current: get("NetIncomeLoss", "CY2025"), previous: get("NetIncomeLoss", "CY2024") } },
    operatingIncome: { OperatingIncomeLoss: { current: get("OperatingIncomeLoss", "CY2025") } },
    assets: { Assets: { current: get("Assets", framePeriod(2025, "instant")) } },
    longTermDebt: { LongTermDebtNoncurrent: { current: get("LongTermDebtNoncurrent", "CY2025Q4I") }, LongTermDebt: { current: get("LongTermDebt", "CY2025Q4I") } },
    equity: { StockholdersEquity: { current: get("StockholdersEquity", "CY2025Q4I") } },
  };
  const rows = buildScreenRows(frames);
  const apple = rows.find((r) => r.cik === 320193);
  assert.equal(apple.revenue, 416161000000, "Apple's FY2025 (to September) sits in CY2025");
  assert.equal(apple.revenueTag, "RevenueFromContractWithCustomerExcludingAssessedTax");
  const top = screen(rows, { sort: "revenue", limit: 3 });
  assert.equal(top.rows[0].name, "AMAZON.COM, INC.");
  const byDebt = screen(rows, { sort: "debtToEquity", order: "asc" }).rows;
  const firstUnknown = byDebt.findIndex((r) => r.debtToEquity === null);
  assert.ok(firstUnknown === -1 || byDebt.slice(firstUnknown).every((r) => r.debtToEquity === null), "unknowns last even ascending");
  assert.ok(screen(rows, { min: { netMargin: 20 } }).rows.every((r) => r.netMargin >= 20), "unknown fails a filter");
  assert.equal(screen(rows, { usOnly: true }).rows.every((r) => r.loc.startsWith("US-")), true);
  assert.ok(JSON.stringify(screen(rows, { limit: 50 })).length < 60000);
});

test("Form 4: owners, codes explained, missing price stays unknown, text decoded", () => {
  const doc = parseForm4(fx("sec-form4-sample.xml"));
  assert.equal(doc.issuer.symbol, "AAPL");
  assert.deepEqual(doc.owners[0].roles, ["Chief Example Officer & SVP"]);
  assert.equal(doc.rule10b51, true);
  const [sale, gift, rsu] = doc.transactions;
  assert.deepEqual([sale.code, sale.shares, sale.price, sale.value, sale.ownedAfter, sale.ownership], ["S", 1500, 326.1, 1500 * 326.1, 98500, "D"]);
  assert.equal(sale.codeMeaning, TRANSACTION_CODES.S);
  assert.deepEqual(sale.footnoteIds, ["F1", "F2"]);
  assert.equal(gift.price, null, "a gift has no price");
  assert.equal(gift.value, null);
  assert.equal(rsu.derivative, true);
  assert.equal(rsu.exercisePrice, null);
  assert.equal(doc.footnotes.F2, "Weighted average price; prices ranged from $325.80 to $326.40 <inclusive>.");
  assert.equal(parseForm4("<html>nope</html>"), null);
  assert.equal(Object.keys(TRANSACTION_CODES).length, 20);
});

test("Form 4 URLs come only from well-formed parts", () => {
  assert.equal(form4XmlUrl(320193, "0001140361-26-047716", "xslF345X06/form4.xml"), "https://www.sec.gov/Archives/edgar/data/320193/000114036126047716/form4.xml");
  assert.equal(form4XmlUrl(320193, "0001140361-26-047716", "../../evil.xml"), null);
  assert.equal(form4XmlUrl(320193, "bad", "form4.xml"), null);
  const entries = form4Entries(json("sec-submissions-aapl-trimmed.json"), 3);
  assert.equal(entries.length, 3);
  assert.ok(entries.every((e) => e.form === "4"));
});

test("macro parsers: World Bank, Eurostat flags, BLS months; gaps stay null", () => {
  const wb = parseWorldBank(json("worldbank-gdp-growth-usa-deu-jpn.json"), MACRO_SERIES.worldbank[0]);
  assert.deepEqual(wb.series.map((s) => s.country).sort(), ["DEU", "JPN", "USA"]);
  assert.equal(wb.series[0].unit, "annual %");
  assert.ok(wb.series.every((s) => s.points.every((p, i, a) => i === 0 || a[i - 1].date < p.date)), "oldest first");
  assert.equal(parseWorldBank([{ page: 1 }, [{ countryiso3code: "USA", indicator: { id: "X", value: "Thing (current US$)" }, date: "2025", value: null }]]).series[0].points[0].value, null);
  assert.equal(unitFromName("GDP (current US$)"), "current US$");
  assert.throws(() => parseWorldBank([{ message: [{ value: "Invalid value" }] }]), /World Bank/);
  const es = parseEurostat(json("eurostat-hicp-ea-de.json"), MACRO_SERIES.eurostat[1]);
  const ea = es.series.find((s) => s.country === "EA");
  assert.equal(ea.points.at(-1).flag, "e");
  assert.equal(lastKnown(ea).date, ea.points.at(-1).date);
  assert.throws(() => parseEurostat({ class: "dataset", id: ["geo", "time", "unit"], size: [1, 1, 2], dimension: {} }, MACRO_SERIES.eurostat[1]), /more than one value/);
  const bls = parseBls(json("bls-v1-cpi-unemployment.json"));
  const u = bls.series.find((s) => s.id === "LNS14000000");
  assert.equal(u.unit, "%");
  assert.match(u.points.at(-1).date, /^\d{4}-\d\d$/);
  assert.throws(() => parseBls({ status: "REQUEST_NOT_PROCESSED", message: ["daily threshold"] }), /daily threshold/);
});

test("broken or nested tags in a filing leave no markup behind", () => {
  const doc = parseForm4("<ownershipDocument><issuerName>Acme <scr<b>ipt>Corp <script</issuerName></ownershipDocument>");
  assert.ok(!doc.issuer.name.includes("<"), doc.issuer.name);
  assert.equal(doc.issuer.name, "Acme ipt>Corp");
});

test("negative or zero shareholders' equity yields null ROE and Debt-to-Equity", () => {
  const negEquity = {
    facts: {
      "us-gaap": {
        Revenues: { units: { USD: [fact({ start: "2024-01-01", end: "2024-12-31", val: 500, accn: "0000000001-25-000001", fy: 2024, filed: "2025-02-01" })] } },
        NetIncomeLoss: { units: { USD: [fact({ start: "2024-01-01", end: "2024-12-31", val: 50, accn: "0000000001-25-000001", fy: 2024, filed: "2025-02-01" })] } },
        LongTermDebtNoncurrent: { units: { USD: [fact({ end: "2024-12-31", val: 200, accn: "0000000001-25-000001", fy: 2024, filed: "2025-02-01" })] } },
        StockholdersEquity: { units: { USD: [fact({ end: "2024-12-31", val: -100, accn: "0000000001-25-000001", fy: 2024, filed: "2025-02-01" })] } },
      },
    },
  };
  const s = buildStatements(negEquity, { span: "annual" });
  assert.equal(s.ratios.find((r) => r.id === "roe").values[0], null);
  assert.equal(s.ratios.find((r) => r.id === "debtToEquity").values[0], null);
});

test("Form 4 self-closing tags with whitespace do not swallow following siblings", () => {
  const xml = `<ownershipDocument>
    <issuerName>Test Co</issuerName>
    <nonDerivativeTransaction />
    <nonDerivativeTransaction>
      <securityTitle><value />Common Stock</securityTitle>
      <transactionDate><value>2026-12-01</value></transactionDate>
      <transactionCoding><transactionCode>P</transactionCode></transactionCoding>
      <transactionAmounts>
        <transactionShares><value>100</value></transactionShares>
        <transactionPricePerShare><value /></transactionPricePerShare>
      </transactionAmounts>
    </nonDerivativeTransaction>
  </ownershipDocument>`;
  const doc = parseForm4(xml);
  assert.equal(doc.transactions.length, 1);
  assert.equal(doc.transactions[0].code, "P");
  assert.equal(doc.transactions[0].shares, 100);
  assert.equal(doc.transactions[0].price, null);
});
