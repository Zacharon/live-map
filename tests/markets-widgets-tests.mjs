// Widgets driven with a stand-in page element: only what the widget writes to its body is checked.
import test from "node:test";
import assert from "node:assert/strict";
import { fxChartWidget } from "../src/markets/widgets-data.js";
import { portfolioWidget } from "../src/markets/widgets-local.js";
import { companyWidget, scenarioWidget } from "../src/research/widgets.js";

function widgetApi({ session = {}, load, holdings = [] } = {}) {
  const values = new Map(Object.entries(session)), listeners = new Map();
  const statuses = [];
  return {
    id: "w1", options: {}, statuses, signal: new AbortController().signal,
    body: { innerHTML: "", querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, insertAdjacentHTML() {} },
    session: {
      get: (key) => values.get(key),
      set(key, value) { values.set(key, value); listeners.get(key)?.(); },
      on(key, fn) { listeners.set(key, fn); return () => listeners.delete(key); },
    },
    client: { load }, research: { load },
    env: { storage: { getItem: () => JSON.stringify(holdings) } },
    status: (info) => statuses.push(info),
    forceNext: () => false, now: () => Date.parse("2026-12-29T12:00:00Z"), setOption() {}, onDestroy() {},
  };
}

/** Requests that are answered by hand, so answers can arrive in any order. */
function heldRequests() {
  const waiting = [];
  return { waiting, load: (dataset, params) => new Promise((resolve) => waiting.push({ params, resolve })) };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));
const days = (closes) => closes.map((close, i) => ({ date: new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10), close }));

test("FX chart: a late answer for the previous pair is not drawn under the new pair's name", async () => {
  const { waiting, load } = heldRequests();
  const api = widgetApi({ session: { fxPair: "USD" }, load });
  fxChartWidget.mount(api);
  api.session.set("fxPair", "JPY");
  const [usd, jpy] = waiting;
  const answer = (pair, points) => ({ state: "ok", data: { series: { [pair]: points }, asOf: "2026-12-28", source: { name: "ECB" } } });
  jpy.resolve(answer("JPY", days([181.5, 182.25])));
  await settle();
  assert.match(api.body.innerHTML, /EUR\/JPY/);
  assert.match(api.body.innerHTML, /182\.25/);
  usd.resolve(answer("USD", days([1.11, 1.12])));
  await settle();
  assert.match(api.body.innerHTML, /EUR\/JPY/);
  assert.match(api.body.innerHTML, /182\.25/);
  assert.doesNotMatch(api.body.innerHTML, /1\.12\b/, "the dollar rates arrived last and must be dropped");
});

test("company financials: a late answer for the previous company is dropped", async () => {
  const { waiting, load } = heldRequests();
  const api = widgetApi({ session: { company: { cik: 1, ticker: "ONE", name: "One Co" } }, load });
  companyWidget.mount(api);
  api.session.set("company", { cik: 2, ticker: "TWO", name: "Two Co" });
  const answer = (cik, name) => ({ state: "ok", data: { company: { cik, name, tickers: [] }, noXbrl: true, asOf: "2026-12-28", source: { name: "SEC EDGAR" } } });
  waiting[1].resolve(answer(2, "Two Co"));
  await settle();
  waiting[0].resolve(answer(1, "One Co"));
  await settle();
  assert.match(api.body.innerHTML, /Two Co/);
  assert.doesNotMatch(api.body.innerHTML, /One Co/);
});

const twoCurrencies = () => new Map([
  ["RY · XTSE · CAD", days(Array.from({ length: 30 }, (_, i) => 200 + (i % 2) * 40))],
  ["RY · XNYS · USD", days(Array.from({ length: 30 }, () => 145))],
]);

test("portfolio calculator: a CAD close never values a USD holding", () => {
  const holdings = [{ symbol: "RY", quantity: 10, currency: "USD" }, { symbol: "RY", quantity: 1, currency: "EUR" }];
  const api = widgetApi({ session: { closes: twoCurrencies() }, holdings });
  portfolioWidget.mount(api);
  assert.match(api.body.innerHTML, /USD total of 1 priced line: <strong>1,450\.00/);
  assert.match(api.body.innerHTML, /No EUR price in your file/);
  assert.match(api.body.innerHTML, /EUR total of 0 priced lines: <strong>0\.00<\/strong> <small>\(1 unknown, excluded\)/);
});

test("portfolio scenario: value and volatility come from the series in the holding's currency", () => {
  const api = widgetApi({ session: { closes: twoCurrencies() }, holdings: [{ symbol: "RY", quantity: 10, currency: "USD" }] });
  scenarioWidget.mount(api);
  assert.match(api.body.innerHTML, /1,450\.00/);
  assert.match(api.body.innerHTML, /Portfolio volatility 0\.0% over 29 shared returns/, "the USD series is flat; the CAD one is not");
});
