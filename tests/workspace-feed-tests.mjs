import assert from "node:assert/strict";
import { test } from "node:test";
import { briefPayload, shapedPayload } from "../src/api/events-brief.js";
import { createEventsResponse } from "../src/api/events-response.js";
import { EVENT_PROVIDERS } from "../src/data/providers/registry.js";
import { alertsReachHiddenTab, SETTINGS_KEY } from "../src/alerts/schedule.js";
import { renderOperatorCommandBar } from "../src/ui/osint-dashboard-v2/operator-command-bar.js";
import { keptFeed, keptFeedLabel, readLastFeed, saveLastFeed } from "../src/feed/last-feed.js";

const now = Date.UTC(2026, 11, 24, 12);
const quake = { id: "usgs:one", provider: "usgs", title: "M 6.0 - Somewhere", category: "earthquake", type: "earthquake", latitude: 10, longitude: 20,
  startedAt: now - 3600_000, updatedAt: now - 3000_000, severity: 70, sourceUrl: "https://earthquake.usgs.gov/one", sourceName: "USGS", metadata: { magnitude: 6, rawStatus: "reviewed" } };
const providerResultsOverride = EVENT_PROVIDERS.map((provider) => ({
  providerId: provider.id, status: provider.id === "usgs" ? "healthy" : "disabled", events: provider.id === "usgs" ? [quake] : [], recordCount: provider.id === "usgs" ? 1 : 0, rejectedCount: 0,
}));
const ask = async (query) => {
  const response = await createEventsResponse(new Request(`https://x.test/api/events?hours=168${query}`), { now, env: {}, providerResultsOverride });
  assert.equal(response.status, 200);
  return response.json();
};

test("The workspace answer is the full answer without its repeated copies of the reports", async () => {
  const [full, workspace, unknown] = await Promise.all([ask(""), ask("&fields=workspace"), ask("&fields=other")]);
  assert.equal(full.events.length, 1);
  assert.equal(full.canonicalEvents.length, 1);
  assert.equal(full.providerResults.find((row) => row.providerId === "usgs").events.length, 1);
  assert.deepEqual(Object.keys(unknown), Object.keys(full));

  const { canonicalEvents: _canonical, providerResults, ...rest } = full;
  const { fields, providerResults: slimResults, ...slimRest } = workspace;
  assert.equal(fields, "workspace");
  assert.deepEqual(slimRest, rest);
  assert.deepEqual(slimResults, providerResults.map(({ events, ...row }) => ({ ...row, acceptedCount: events.length })));
});

test("The brief answer comes from the handler itself and cutting it twice changes nothing", async () => {
  const [full, brief] = await Promise.all([ask(""), ask("&fields=brief")]);
  assert.deepEqual(brief, JSON.parse(JSON.stringify(briefPayload(full))));
  assert.equal(brief.events[0].magnitude, 6);
  assert.deepEqual(briefPayload(brief), brief);
  assert.equal(shapedPayload(new URLSearchParams(), full), full);
});

test("A hidden tab keeps loading only when an alert could still reach the visitor", () => {
  const storage = (settings) => ({ getItem: (key) => (key === SETTINGS_KEY ? settings : null) });
  const page = (permission) => ({ Notification: { permission } });
  assert.equal(alertsReachHiddenTab(storage(null), page("granted")), true);
  assert.equal(alertsReachHiddenTab(storage('{"sound":true}'), page("default")), true);
  assert.equal(alertsReachHiddenTab(storage('{"sound":false}'), page("denied")), false);
  assert.equal(alertsReachHiddenTab(storage("not json"), {}), false);
});

test("A kept feed never reads as live, and says when it covers a shorter time", () => {
  const kept = keptFeed({ hours: 24, events: [{ id: "a" }], sourceStatus: { usgs: { ok: true, status: "ok" } }, providerResults: [{ providerId: "usgs", status: "healthy", stale: false }] });
  assert.deepEqual(kept.sourceStatus.usgs, { ok: false, status: "cached", stale: true });
  assert.deepEqual(kept.providerResults, [{ providerId: "usgs", status: "cached", stale: true }]);
  assert.match(keptFeedLabel(kept, 720), /last 24 hours only/);
  assert.doesNotMatch(keptFeedLabel(kept, 24), /only/);
});

test("The command bar says that kept reports are saved ones, however recent", () => {
  const bar = (systemStatus, minutes) => renderOperatorCommandBar({ systemStatus, lastLoaded: Date.now() - minutes * 60_000 });
  for (const minutes of [3, 60]) assert.match(bar("browser-cache", minutes), /Saved reports from [^<]* live feed unavailable/);
  assert.doesNotMatch(bar("operational", 3), /Saved reports/);
});

test("A saved value without a list of reports counts as nothing saved", async () => {
  const holding = (text) => ({ caches: { open: async () => ({ match: async () => new Response(text) }) } });
  for (const text of ["{}", "null", '{"events":{}}', "not json"]) assert.equal(await readLastFeed(holding(text)), null, text);
  assert.deepEqual(await readLastFeed(holding('{"events":[]}')), { events: [] });
});

test("The last feed survives a reload, and missing storage is harmless", async () => {
  const kept = new Map();
  const removed = [];
  const scope = {
    localStorage: { removeItem: (key) => removed.push(key) },
    caches: { open: async () => ({ put: async (key, response) => { kept.set(key, await response.text()); }, match: async (key) => (kept.has(key) ? new Response(kept.get(key)) : undefined) }) },
  };
  assert.equal(await readLastFeed(scope), null);
  await saveLastFeed(new Response('{"events":[{"id":"a"}],"generatedAt":5}'), scope);
  assert.deepEqual(await readLastFeed(scope), { events: [{ id: "a" }], generatedAt: 5 });
  assert.deepEqual(removed, ["live-map-last-successful-events-v2"]);
  await saveLastFeed(new Response("{}"), {});
  assert.equal(await readLastFeed({}), null);
});
