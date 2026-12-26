// "0 reports" may only mean that the source said so. Every source is given answers that
// arrive with HTTP 200 and are not its list of reports, then its real quiet answer.
//
// A new source needs an entry in QUIET, or in NO_REQUEST when it never asks upstream.
// Blind spot: a list that is there but holds the wrong records. Those are counted as
// rejected records, which makes the source "degraded".
import test from "node:test";
import assert from "node:assert/strict";
import { runProvider } from "../src/data/providers/orchestrator.js";
import { EVENT_PROVIDERS } from "../src/data/providers/registry.js";

// Switches every source on. The values are placeholders; nothing here leaves the test.
const ENV = {
  NHC_ENABLED: "true", GDELT_ENABLED: "true", SECURITY_RSS_ENABLED: "true", WEATHER_RSS_ENABLED: "true",
  HEALTH_RSS_ENABLED: "true", POSITIVE_RSS_ENABLED: "true", YOUTUBE_ENABLED: "true", BLUESKY_ENABLED: "true",
  MASTODON_ENABLED: "true", HACKER_NEWS_ENABLED: "true", WIKIMEDIA_ENABLED: "true", TWITCH_ENABLED: "true", KICK_ENABLED: "true",
  RELIEFWEB_APPNAME: "test", SEC_CONTACT_EMAIL: "test@example.invalid", SEC_CIKS: "320193", FRED_API_KEY: "test", EIA_API_KEY: "test",
  RIPESTAT_SOURCEAPP: "test", RIPESTAT_RESOURCES: "AS3333", NASA_FIRMS_MAP_KEY: "test", YOUTUBE_API_KEY: "test",
  MASTODON_INSTANCE_URL: "https://mastodon.example.invalid",
};

const EMPTY_FEED = '<?xml version="1.0"?><rss version="2.0"><channel><title>Quiet</title></channel></rss>';

// What each source sends when it has nothing to report. The answers of USGS, EONET, NWS, GDELT, Hacker News
// and the status pages were read from the live services on 2026-12-26. GDELT's is a bare {}.
// `status` is given where a missing observation already counts as a rejected record.
const QUIET = {
  "nhc-current-storms": { body: { activeStorms: [] } },
  usgs: { body: { type: "FeatureCollection", metadata: { count: 0 }, features: [] } },
  eonet: { body: { title: "EONET Events", events: [] } },
  "nws-alerts": { body: { type: "FeatureCollection", features: [] } },
  gdacs: { body: { type: "FeatureCollection", features: [] } },
  "nasa-firms": { body: "latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,confidence,frp,daynight\n" },
  "noaa-swpc": { body: [] },
  reliefweb: { body: { totalCount: 0, count: 0, data: [] } },
  "cisa-kev": { body: { count: 0, vulnerabilities: [] } },
  nvd: { body: { totalResults: 0, vulnerabilities: [] } },
  "sec-edgar": { body: { name: "Test", filings: { recent: { form: [], accessionNumber: [] } } } },
  fred: { body: { seriess: [], observations: [] }, status: "degraded" },
  eia: { body: { response: { data: [] } }, status: "degraded" },
  gdelt: { body: {} },
  "official-rss": { body: EMPTY_FEED },
  "security-rss": { body: EMPTY_FEED },
  "weather-rss": { body: EMPTY_FEED },
  "health-rss": { body: EMPTY_FEED },
  "positive-rss": { body: EMPTY_FEED },
  statuspage: { body: { page: { id: "x" }, incidents: [], active_incidents: [] } },
  ripestat: { body: { status: "ok", data: {} } },
  youtube: { body: { items: [] } },
  bluesky: { body: { feed: [] } },
  mastodon: { body: { accounts: [], statuses: [], hashtags: [] } },
  "hacker-news": { body: { nbHits: 0, hits: [] } },
  wikimedia: { body: { query: { recentchanges: [] } } },
};

const NO_REQUEST = ["twitch", "kick"];

// Every name a source keeps its records under, holding text instead of a list.
const TEXT = "none";
const WRONG = {
  "an error object": { error: "maintenance" },
  "text where the list should be": {
    features: TEXT, events: TEXT, activeStorms: TEXT, alerts: TEXT, vulnerabilities: TEXT, incidents: TEXT, active_incidents: TEXT,
    articles: TEXT, items: TEXT, hits: TEXT, statuses: TEXT, feed: TEXT, data: TEXT, observations: TEXT,
    query: { recentchanges: TEXT }, response: { data: TEXT }, filings: { recent: { form: TEXT } },
  },
  "null": null,
  "a web page": "<!doctype html><html><head><title>Down for maintenance</title></head><body><p>Back soon.</p></body></html>",
};

const enabled = EVENT_PROVIDERS.filter((provider) => provider.enabled !== false);
// The hurricane source keeps one answer for five minutes, so each call happens an hour after the last.
let clock = Date.UTC(2026, 11, 26, 12);

async function ask(provider, body) {
  const real = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async () => {
    requests += 1;
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status: 200 });
  };
  try {
    clock += 3600000;
    const result = await runProvider({ ...provider, fetchAttempts: 1 }, { now: clock, hours: 168, env: ENV, deadlineMs: 5000, nvdCveIds: ["CVE-2026-0001"] });
    return { ...result, requests };
  } finally {
    globalThis.fetch = real;
  }
}

test("Every source is on one of the two lists, and nothing else is", () => {
  assert.ok(enabled.length >= 20, `only ${enabled.length} sources were found`);
  assert.deepEqual([...Object.keys(QUIET), ...NO_REQUEST].sort(), enabled.map((provider) => provider.id).sort());
});

for (const provider of enabled.filter((item) => item.id in QUIET)) {
  test(`${provider.id}: an answer that is not its list is an outage, and a quiet answer is not`, async () => {
    for (const [what, body] of Object.entries(WRONG)) {
      const result = await ask(provider, body);
      assert.ok(result.requests > 0, `${provider.id} was never asked`);
      // NASA FIRMS reads the word "error" as a rejected key. That is not a working source either.
      assert.ok(["unavailable", "configuration-required"].includes(result.status), `${what}: ${provider.id} says "${result.status}" with ${result.events.length} reports`);
      assert.equal(result.events.length, 0, what);
      assert.ok(!result.lastSuccessfulAt, `${what}: counted as a success`);
    }
    // Asked after the wrong answers, so a wrong answer that was kept as a good one shows here too.
    const quiet = await ask(provider, QUIET[provider.id].body);
    assert.equal(quiet.status, QUIET[provider.id].status ?? "healthy", quiet.errorMessage);
    assert.equal(quiet.events.length, 0);
    assert.equal(quiet.stale, false);
  });
}

for (const id of NO_REQUEST) {
  test(`${id}: asks nothing upstream, so it needs no quiet answer`, async () => {
    const result = await ask(enabled.find((provider) => provider.id === id), {});
    assert.equal(result.requests, 0);
    assert.equal(result.status, "configuration-required");
  });
}

test("A wrong answer keeps the last good reports instead of replacing them with none", async () => {
  const usgs = enabled.find((provider) => provider.id === "usgs");
  const quake = { id: "kept", type: "Feature", geometry: { type: "Point", coordinates: [140, 35, 10] }, properties: { mag: 6, time: clock, updated: clock, status: "reviewed", place: "Test", title: "M 6.0 - Test" } };
  assert.equal((await ask(usgs, { type: "FeatureCollection", features: [quake] })).events.length, 1);
  const after = await ask(usgs, { error: "maintenance" });
  assert.equal(after.events.length, 1);
  assert.equal(after.stale, true);
  assert.equal(after.status, "degraded");
});

test("One list of two is still a partial answer for GDACS and for the status pages", async () => {
  const real = globalThis.fetch;
  const reply = (body) => new Response(JSON.stringify(body), { status: 200 });
  try {
    globalThis.fetch = async (url) => reply(String(url).includes("eventlist=") ? { features: [] } : { error: "maintenance" });
    const gdacs = await runProvider({ ...enabled.find((provider) => provider.id === "gdacs"), fetchAttempts: 1 }, { now: clock, hours: 168, env: ENV, deadlineMs: 5000 });
    assert.equal(gdacs.status, "degraded");
    assert.match(gdacs.warnings[0], /tsunami/);

    const incident = { id: "i1", name: "Slow", status: "investigating", impact: "major", created_at: new Date(clock).toISOString() };
    globalThis.fetch = async (url) => reply(String(url).includes("githubstatus") ? { incidents: [incident] } : { error: "maintenance" });
    const pages = await runProvider({ ...enabled.find((provider) => provider.id === "statuspage"), fetchAttempts: 1 }, { now: clock, hours: 168, env: ENV, deadlineMs: 5000 });
    assert.equal(pages.status, "degraded");
    assert.equal(pages.events.length, 1);
  } finally {
    globalThis.fetch = real;
  }
});
