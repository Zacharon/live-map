import test from "node:test";
import assert from "node:assert/strict";
import { groupReports, searchHistory } from "../src/lib/feeds/history.js";
import { sources, feedCache } from "../src/lib/feeds/server.js";
import { publishers, sourceInfo } from "../src/lib/feeds/catalog.js";
import { osintEvent, projectSnapshot } from "../src/lib/feeds/index.js";
import { createMemoryRequestBudgetStore } from "../src/data/providers/request-budget.js";
import { runProvider } from "../src/data/providers/orchestrator.js";
import { EVENT_PROVIDERS } from "../src/data/providers/registry.js";
const now = Date.UTC(2026, 11, 13);
const report = (provider, id, extra = {}) => ({
  id,
  provider,
  providerEventId: id,
  sourceName: provider,
  category: "storm",
  title: "Weather bulletin for São Paulo",
  startedAt: now - 10000,
  latitude: -23,
  longitude: -46,
  ...extra,
});
test("one regional alert must never swallow a different alert from the same authority", () => {
  const a = report("nws-alerts", "a"),
    b = report("nws-alerts", "b", { title: "Fog", startedAt: now - 20000 });
  const c = report("gdacs", "c", {
    sourceUrl: "https://www.gdacs.org/report.aspx?eventid=3",
    sourceName: "Other publisher",
  });
  const obs = report("wikimedia", "outside", { title: "Filtered observation", geographic: false });
  const snapshot = projectSnapshot({
    canonicalEvents: [{ ...a, startedAt: b.startedAt, metadata: { mergedSources: [a, b, c] } }],
    providerResults: [{ events: [a, b, c], observations: [obs] }],
  });
  assert.deepEqual(
    snapshot.reports.map((e) => e.id),
    ["a", "b"],
  );
  assert.equal(snapshot.reports[0].timestamp, a.startedAt);
  assert.equal(snapshot.reports[0].point, null);
  assert.equal(snapshot.reports[0].related.length, 1);
  assert.equal(searchHistory(snapshot.reports, "other publisher", 30, now)[0].id, "c");
  assert.equal(searchHistory(snapshot.search, "filtered", 30, now).length, 1);
});
test("all publishers have card mappings and public local search, including source types, identifiers and accents", () => {
  for (const p of publishers) {
    assert.ok(sourceInfo(p.id).fields);
    assert.ok(sources[p.id][2] >= 300);
    assert.throws(() => sources[p.id][1]("<html>cached error</html>"));
    const e = osintEvent(report(p.id, "Z78WW", { tags: ["locality"] }));
    const query = "sao PAULO Z78WW locality";
    assert.equal(searchHistory([e], query, 30, now, { topic: p.topic }).length, 1, p.id);
    assert.equal(searchHistory([{ ...e, scope: "simulation" }], query, 30, now).length, 0);
  }
});
test("specific links group and preserve both publishers, identical headlines and landing pages stay separate", () => {
  const row = report("un-news", "abc", {
    category: "news",
    title: "A long generic headline that several publishers could easily repeat",
    sourceUrl: "https://example.org/articles/1234567",
  });
  const a = osintEvent(row);
  const b = osintEvent({
    ...row,
    id: "def",
    sourceUrl: row.sourceUrl + "?utm_campaign=news&utm_source=rss",
    provider: "official-rss",
    sourceName: "Other Wire",
  });
  const c = osintEvent({ ...row, id: "ghi", sourceUrl: "https://example.org/articles/7654321" });
  const cards = groupReports([a, b, c, { ...b, scope: "private", id: "private" }]);
  assert.equal(cards.length, 2);
  assert.equal(cards[0].related.length, 1);
  assert.equal(searchHistory(cards, "wire", 30, now)[0].related[0].id, "abc");
  assert.equal(groupReports([a, c].map((e) => ({ ...e, sourceUrl: "https://example.org/" }))).length, 2);
});
test("GDACS only maps explicit valid current points. Publisher HTML and article bodies stay out", () => {
  const xml =
    "<rss><item><title>Forest fire</title><pubDate>Fri, 11 Dec 2026 12:00:00 GMT</pubDate><link>https://www.gdacs.org/report.aspx?eventid=123</link><gdacs:iscurrent>true</gdacs:iscurrent><gdacs:eventid>123</gdacs:eventid><gdacs:eventtype>WF</gdacs:eventtype><georss:point>-28 139</georss:point><description>Article body</description></item></rss>";
  const parse = sources["gdacs-bulletins"][1];
  assert.deepEqual(osintEvent(parse(xml)[0]).point, [139, -28]);
  assert.equal(osintEvent(parse(xml.replace("-28", "-288"))[0]).point, null);
  assert.equal(osintEvent(parse(xml.replace("true", "false"))[0]).point, null);
  assert.ok(!JSON.stringify(parse(xml)).includes("Article body"));
  assert.throws(() => parse(xml.replace("https://", "javascript:")));
});
test("the last remaining local request is reserved once even with concurrent callers and 429 pauses reads", async () => {
  const store = createMemoryRequestBudgetStore();
  const reads = await Promise.all(Array.from({ length: 15 }, () => store.recordRequest("test-source", 2)));
  assert.equal(reads.filter((x) => x.granted).length, 2);
  await store.setRateLimited("test-backoff", 10, "120");
  assert.equal((await store.recordRequest("test-backoff", 10)).granted, false);
  let calls = 0;
  const provider = EVENT_PROVIDERS.find((p) => p.id === "usgs");
  const result = await runProvider(provider, {
    now,
    hours: 24,
    env: {},
    requestBudgetStore: store,
    fetchImpl: async () => {
      calls++;
      return new Response("", { status: 429, headers: { "Retry-After": "3600" } });
    },
  });
  assert.equal(calls, 1);
  assert.equal(result.requestBudget.status, "rate-limited");
  assert.equal(result.requestBudget.usedRequests, 1);
});
test("fixed URLs, no user query, Retry-After and validation before stale reuse", async () => {
  let t = now,
    calls = 0;
  const read = feedCache(
    async (url, init) => {
      calls++;
      assert.equal(url, sources["un-news"][0]);
      assert.equal(init.redirect, "error");
      if (calls === 1)
        return new Response("<rss></rss>", { headers: { "last-modified": "Fri, 11 Dec 2026 12:00:00 GMT" } });
      assert.ok(init.headers["if-modified-since"]);
      return new Response("", { status: 429, headers: { "retry-after": "3600" } });
    },
    () => t,
  );
  await read("un-news");
  t += 1000000;
  const stale = await read("un-news");
  assert.equal(stale.stale, true);
  t += 1200000;
  assert.equal((await read("un-news")).cached, true);
  assert.equal(calls, 2);
});

test("GDELT headline groups require a time bucket and distinct outlets", () => {
  const a = osintEvent(
    report("gdelt", "1", {
      category: "news",
      sourceName: "Outlet one",
      title: "Chile power outage leaves Santiago without electricity",
      sourceUrl: "https://one.example/a",
    }),
  );
  const b = { ...a, id: "2", source: "Outlet two", sourceUrl: "https://two.example/b" };
  const [one, two] = groupReports([
    a,
    b,
    { ...b, id: "3", timestamp: now - 86400000, sourceUrl: "https://two.example/c" },
  ]);
  assert.equal(one.related[0].source, b.source);
  assert.equal(two.id, "3");
});
