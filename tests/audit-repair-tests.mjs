import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import vm from "node:vm";
import { safeSourceUrl, sourceLink } from "../src/sources/source-url.js";
import { timestampMs, confidenceValue } from "../src/events/event-values.js";
import { createNormalizedEvent, toLegacyEvent, validateNormalizedEvent } from "../src/events/normalized-event.js";
import { normalizeEvent, relativeTime, exactTime, escapeHtml } from "../src/events/event-normalizer.js";
import { normalizeFeedItem, observationFromFeedItem } from "../src/data/providers/rss-feed.js";
import { BLUESKY_OFFICIAL_ACCOUNTS, blueskyAuthorFeedUrl, flattenBlueskyFeedItem, fetchOpenNewsSocialSignals } from "../src/data/providers/open-news-social.js";
import { OFFICIAL_FEED_REGISTRY } from "../src/data/providers/feed-registry.js";
import { canonicalizeObservationUrl } from "../src/intelligence/source-observations.js";
import { renderEventDetailDrawer } from "../src/ui/osint-dashboard-v2/event-detail-drawer.js";
import { openEventDialog } from "../src/ui/dialogs.js";
import { renderProviderHealthPanel } from "../src/ui/provider-health-panel.js";
import { renderChokepointDetail } from "../src/ui/chokepoints.js";
import { STRATEGIC_CHOKEPOINTS } from "../src/data/strategic-chokepoints.js";
import { buildEventArtifact, resolveConfidence } from "../src/artifacts/event-artifacts.js";
import { computeThreatLevel } from "../src/intelligence/threat-level.js";
import { groupEvents, groupStats, sortEvents } from "../src/events/feed-organization.js";
import { timelineBucketForEvent } from "../src/events/timeline.js";
import { filteredEvents } from "../src/events/event-filters.js";
import { buildIncidents, shouldCluster } from "../src/events/incident-clustering.js";
import { mergeDuplicateEvents, arePotentialDuplicates } from "../src/events/event-deduplication.js";
import { normalizeUsgsFeature, USGS_FEED_URL } from "../src/data/providers/usgs.js";
import { normalizeCisaKevItem } from "../src/data/providers/cisa-kev.js";
import { normalizeGdeltArticle } from "../src/data/providers/gdelt.js";
import { normalizeEonetEvent } from "../src/data/providers/eonet.js";
import { normalizeNwsAlert } from "../src/data/providers/nws.js";
import { normalizeNvdCve } from "../src/data/providers/nvd.js";
import { normalizeReliefWebRecord } from "../src/data/providers/reliefweb.js";
import { normalizeSecFiling } from "../src/data/providers/sec-edgar.js";
import { normalizeFredObservation } from "../src/data/providers/fred.js";
import { normalizeEiaRecord } from "../src/data/providers/eia.js";
import { normalizeFirmsRow } from "../src/data/providers/firms.js";
import { normalizeGdacsFeature } from "../src/data/providers/gdacs.js";
import { normalizeRipestatObservation } from "../src/data/providers/ripestat.js";
import { createSeriesObservation } from "../src/data/providers/finance-records.js";
import { normalizeStatuspageIncident } from "../src/data/providers/statuspage.js";
import { assertValidUrl, checkUrls } from "../scripts/lib/live-map-checks.mjs";
import * as refreshLifecycle from "../src/feed/refresh-lifecycle.js";
import { keptFeed, keptFeedLabel } from "../src/feed/last-feed.js";

const now = new Date("2026-10-12T12:00:00Z");
const input = { id: "synthetic", provider: "test", title: "Synthetic record", category: "other", geographic: false, sourceUrl: "https://example.com/event", ingestedAt: now };
const feed = { id: "test", providerId: "security-rss", domain: "technology-cyber", category: "cyber", name: "Synthetic feed" };
const invalidUrls = ["javascript:alert(1)", "data:text/html,<script>alert(1)</script>", "mailto:test@example.com", "ftp://example.com", "/relative", "//example.com", "https:example.com", "http:/example.com", "https://user:pass@example.com/", "https://user@example.com/", "https://:pass@example.com/", "not a URL", "", null, {}, "https://"];

for (const url of invalidUrls) {
  test(`Reject source URL ${JSON.stringify(url)}`, () => {
    assert.equal(safeSourceUrl(url), null);
    assert.equal(assertValidUrl(url), false);
    assert.doesNotMatch(sourceLink(url, "Source"), /<a\b|href=/);
    assert.equal(canonicalizeObservationUrl(url), "");
    const result = createNormalizedEvent({ ...input, sourceUrl: url });
    assert.equal(result.event.sourceUrl, null);
    if (url != null && url !== "") assert.equal(result.valid, false);
    assert.equal(validateNormalizedEvent({ ...result.event, sourceUrl: url }).valid, url === null);
    assert.equal(normalizeFeedItem({ title: "Synthetic", link: url }, feed, now).event, null);
    const raw = normalizeEvent({ ...input, sourceUrl: url, providerUrl: url });
    assert.equal(raw.sourceUrl, null);
    const drawer = renderEventDetailDrawer({ ...raw, sourceUrl: url, providerUrl: url });
    assert.doesNotMatch(drawer, /href="(?:javascript:|data:|mailto:|ftp:|https?:\/\/[^"/]*@)/i);
  });
}

for (const url of ["http://example.com/event?a=1&b=2", "https://example.com/event?q='><script>unsafe</script>&a=1", "HTTPS://example.com/path"]) {
  test(`Allow and escape web source ${url}`, () => {
    assert.ok(safeSourceUrl(url));
    assert.equal(normalizeFeedItem({ title: "Synthetic", link: url }, feed, now).errors.length, 0);
    const html = sourceLink(url, '<img src=x onerror="unsafe">', 'x" onclick="unsafe');
    assert.doesNotMatch(html, /<script>|<img|class="x" onclick=/);
    assert.match(html, /rel="noopener noreferrer"/);
    assert.match(html, /&quot;|&amp;/);
  });
}

test("Every ordinary event link boundary refuses imported unsafe links", () => {
  const event = { ...normalizeEvent(input), lat: 1, lon: 2, sourceUrl: "javascript:alert(1)", providerUrl: "https://user:pass@example.com/", title: '<img src=x onerror="attack">' };
  const content = {};
  let opened = false;
  openEventDialog(event, { showModal() { opened = true; } }, content, { getZoom() { return 3; }, flyTo() {} });
  assert.equal(opened, true);
  assert.doesNotMatch(content.innerHTML, /href="javascript:|href="https:\/\/user:pass@|<img/);
  const health = renderProviderHealthPanel({ test: { ok: true, url: "data:text/html,attack" } });
  assert.doesNotMatch(health, /href=/);
  const chokepoint = STRATEGIC_CHOKEPOINTS[0];
  const assessment = { chokepointId: chokepoint.id, status: "unknown", confidence: 0, activeEventCount: 1, updatedAt: null, explanation: "Synthetic", operationalDimensions: [], topEvents: [{ eventId: event.id, relationship: "directly-references" }], caveats: [] };
  const html = renderChokepointDetail(chokepoint, [assessment], new Map([[event.id, event]]));
  assert.doesNotMatch(html, /href="javascript:|href="https:\/\/user:pass@/);
});

for (const value of [undefined, null, "", " ", "bad", NaN, Infinity, false, [], {}]) {
  test(`Unknown confidence remains null: ${String(value)}`, () => {
    const canonical = createNormalizedEvent({ ...input, confidence: value }).event;
    const event = normalizeEvent(toLegacyEvent(canonical));
    assert.equal(confidenceValue(value), null);
    assert.equal(canonical.confidence, null);
    assert.equal(event.confidence, null);
    assert.equal(resolveConfidence(event).mode, "not-scored");
    assert.ok(computeThreatLevel(event).caveats.includes("Confidence not scored on this record."));
    assert.match(renderEventDetailDrawer(event), /Not scored/);
  });
}

test("Real zero confidence survives all normalizers, display, and artifacts", () => {
  const canonical = createNormalizedEvent({ ...input, confidence: 0 }).event;
  const event = normalizeEvent(toLegacyEvent(canonical));
  assert.equal(event.confidence, 0);
  assert.equal(resolveConfidence(event).score, 0);
  assert.match(renderEventDetailDrawer(event), /0% confidence/);
  assert.equal(buildEventArtifact(event).confidence.score, 0);
});

for (const value of [undefined, null, "", "bad", NaN, Infinity, false, [], {}]) {
  test(`Unknown clocks remain null and distinct from ingestion: ${String(value)}`, () => {
    const canonical = createNormalizedEvent({ ...input, startedAt: value, updatedAt: value, sourcePublishedAt: value, lastVerifiedAt: value }).event;
    const event = normalizeEvent(toLegacyEvent(canonical));
    assert.equal(canonical.startedAt, null);
    assert.equal(canonical.updatedAt, null);
    assert.equal(canonical.sourcePublishedAt, null);
    assert.equal(canonical.lastVerifiedAt, null);
    assert.equal(canonical.ingestedAt, now.toISOString());
    assert.equal(event.occurredAt, null);
    assert.equal(event.updatedAt, null);
    assert.equal(event.freshnessScore, null);
    assert.match(renderEventDetailDrawer(event), /Source occurrence time is unknown/);
    assert.doesNotMatch(renderEventDetailDrawer(event), /matches active filters and time window/);
    // Candidate wording (audit-truth-tests): unknown relative/exact clocks stay explicit.
    assert.equal(relativeTime(value), "Time unknown");
    assert.equal(exactTime(value), "Not supplied");
    assert.equal(timelineBucketForEvent(event, now.getTime()), "older");
    assert.equal(groupEvents([event], "day")[0].label, "Time unknown");
    assert.equal(buildIncidents([event])[0].startedAt, null);
    assert.equal(buildIncidents([event])[0].confidence, null);
    assert.equal(shouldCluster(event, { ...event, id: "other" }), false);
    const filters = { categories: new Set(["other"]), severities: new Set(["unknown"]), query: "" };
    // Undated records stay inspectable under an explicit "Time unknown" label; they are never given ingestion time.
    assert.equal(filteredEvents([event], filters, 168, "newest").length, 1);
  });
}

test("Valid clocks and zero epoch remain valid; missing updates are never invented", () => {
  assert.equal(timestampMs(0), 0);
  assert.equal(exactTime(0), new Date(0).toLocaleString([], { dateStyle: "medium", timeStyle: "long", timeZone: "UTC" }));
  const canonical = createNormalizedEvent({ ...input, startedAt: "2026-10-11T08:00:00Z", confidence: 48 }).event;
  assert.equal(canonical.startedAt, "2026-10-11T08:00:00.000Z");
  assert.equal(canonical.updatedAt, null);
  assert.equal(canonical.sourcePublishedAt, null);
  assert.equal(toLegacyEvent(canonical).lastVerifiedAt, null);
  const knownOccurrence = normalizeEvent(toLegacyEvent(canonical));
  const artifact = buildEventArtifact(knownOccurrence);
  assert.equal(artifact.updatedAt, null);
  assert.equal(artifact.normalizedFields.find((field) => field.key === "updated_at").value, null);
  assert.equal(buildEventArtifact({ ...knownOccurrence, occurredAt: 0, updatedAt: 0 }).updatedAt, 0);
  const rows = [normalizeEvent(input), normalizeEvent({ ...input, id: "zero", confidence: 0 }), normalizeEvent({ ...input, id: "known", confidence: 48, occurredAt: now.getTime() })];
  assert.deepEqual(sortEvents(rows, "highest-confidence").map((e) => e.id), ["known", "zero", "synthetic"]);
  assert.equal(sortEvents(rows, "newest-occurred")[0].id, "known");
});

test("Undated RSS, observations, USGS, CISA and GDELT retain missing source time", () => {
  const item = { title: "Synthetic", link: "https://example.com/undated" };
  const rss = normalizeFeedItem(item, feed, now).event;
  assert.equal(rss.startedAt, null);
  assert.equal(rss.updatedAt, null);
  assert.equal(observationFromFeedItem(item, feed, now).observedAt, null);
  const usgs = normalizeUsgsFeature({ id: "undated", geometry: { coordinates: [2, 1] }, properties: { title: "Synthetic", url: input.sourceUrl } }, now).event;
  const cisa = normalizeCisaKevItem({ cveID: "CVE-2026-0000" }, now).event;
  const gdelt = normalizeGdeltArticle({ title: "Synthetic", url: input.sourceUrl }, {}, now).event;
  for (const event of [usgs, cisa, gdelt]) {
    assert.ok(event);
    assert.equal(event.startedAt, null);
    assert.equal(event.updatedAt, null);
    assert.equal(event.ingestedAt, now.toISOString());
  }
});

test("Deduplication retains unknown values and refuses temporal inference without clocks", () => {
  const canonical = createNormalizedEvent({ ...input, providerEventId: "same" }).event;
  const merged = mergeDuplicateEvents([canonical, { ...canonical, id: "copy" }]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].confidence, null);
  assert.equal(merged[0].startedAt, null);
  assert.equal(merged[0].updatedAt, null);
  assert.equal(arePotentialDuplicates({ ...canonical, provider: "a" }, { ...canonical, provider: "b" }), false);
});

test("All repaired event adapters keep undated records distinct from ingestion", () => {
  const eonet = normalizeEonetEvent({ id: "undated", title: "Synthetic", categories: [{ title: "Wildfires" }], geometry: [{ type: "Point", coordinates: [2, 1] }], sources: [{ url: input.sourceUrl }] }, now);
  const nws = normalizeNwsAlert({ properties: { web: input.sourceUrl } }, now);
  const nvd = normalizeNvdCve({ cve: { id: "CVE-2026-0001", descriptions: [] } }, now);
  const relief = normalizeReliefWebRecord({ id: "synthetic", fields: { title: "Synthetic", url: input.sourceUrl, country: [{ name: "Sudan", iso3: "SDN" }] } }, now);
  const sec = normalizeSecFiling({ form: "8-K", accessionNumber: "0000000001-26-000001" }, { cik: "1", companyName: "Synthetic" }, now);
  const fred = normalizeFredObservation({ id: "TEST", materialChange: 1 }, { value: "10" }, { value: "1" }, {}, now);
  const eia = normalizeEiaRecord({ id: "test", route: "test", seriesId: "TEST", commodity: "test", type: "inventory-release", materialChange: 1 }, { value: "10" }, { value: "1" }, now);
  const firms = normalizeFirmsRow({ latitude: 1, longitude: 2 }, now);
  const gdacs = normalizeGdacsFeature({ id: "synthetic", geometry: { type: "Point", coordinates: [2, 1] }, properties: { name: "Synthetic", eventtype: "EQ", url: { report: input.sourceUrl } } }, now);
  const ripe = normalizeRipestatObservation("AS1", { data: { visibility: 0.1 } }, now);
  for (const [name, result] of Object.entries({ eonet, nws, nvd, relief, sec, fred, eia, firms, gdacs, ripe })) {
    assert.ok(result.event, `${name}: ${result.errors}`);
    assert.equal(result.event.startedAt, null, name);
    assert.equal(result.event.updatedAt, null, name);
    assert.equal(result.event.ingestedAt, now.toISOString(), name);
  }
});

test("Series observations share URL/confidence validation without inventing clocks", () => {
  const unknown = createSeriesObservation({ sourceUrl: "javascript:attack" });
  assert.equal(unknown.sourceUrl, null);
  assert.equal(unknown.confidence, null);
  assert.equal(unknown.occurredAt, null);
  assert.equal(unknown.updatedAt, null);
  assert.equal(createSeriesObservation({ confidence: 0, occurredAt: "2026-10-11" }).confidence, 0);
  assert.equal(createSeriesObservation({ occurredAt: "2026-10-11" }).occurredAt, "2026-10-11");
});

test("Statuspage absence never becomes ingestion recency; valid source clocks are retained", () => {
  const page = { id: "fixture", name: "Synthetic", domain: "technology-cyber", category: "cyber", type: "service-outage", homepageUrl: "https://example.com/" };
  const incident = { id: "undated", name: "Synthetic incident", status: "investigating", impact: "minor" };
  const missing = normalizeStatuspageIncident(incident, page, now).event;
  assert.ok(missing);
  for (const key of ["startedAt", "updatedAt", "sourcePublishedAt"]) assert.equal(missing[key], null, key);
  assert.equal(missing.ingestedAt, now.toISOString());
  assert.equal(missing.freshnessScore, null);
  const event = normalizeEvent(toLegacyEvent(missing));
  const filters = { categories: new Set([event.category]), severities: new Set([event.severity]), query: "" };
  assert.equal(filteredEvents([event], filters, 168, "newest").length, 1);
  const dated = normalizeStatuspageIncident({ ...incident, created_at: "2026-10-11T08:00:00Z", updated_at: "2026-10-11T09:00:00Z" }, page, now).event;
  assert.equal(dated.startedAt, "2026-10-11T08:00:00.000Z");
  assert.equal(dated.sourcePublishedAt, dated.startedAt);
  assert.equal(dated.updatedAt, "2026-10-11T09:00:00.000Z");
  assert.equal(normalizeStatuspageIncident({ ...incident, created_at: dated.startedAt }, page, now).event.updatedAt, null);
});

test("Grouped update summaries only report actual updates, with unknown and epoch retained", () => {
  const event = { ...normalizeEvent(input), occurredAt: Date.now(), updatedAt: null };
  assert.equal(groupStats([event]).newestUpdate, "unknown");
  assert.equal(groupEvents([event], "domain")[0].stats.newestUpdate, "unknown");
  assert.equal(groupStats([]).newestUpdate, "unknown");
  assert.equal(groupStats([{ ...event, updatedAt: 0 }]).newestUpdate, relativeTime(0));
  const actual = Date.now();
  assert.equal(groupStats([event, { ...event, updatedAt: actual }]).newestUpdate, relativeTime(actual));
});

test("Earthquakes come from the USGS weekly feed of magnitude 2.5 and up", () => {
  assert.equal(USGS_FEED_URL, "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_week.geojson");
});

test("CI enforces focused regressions and CodeQL failure without activating smoke", () => {
  assert.doesNotMatch(fs.readFileSync(".github/workflows/security.yml", "utf8"), /continue-on-error:\s*true/);
  assert.match(fs.readFileSync(".github/workflows/validate.yml", "utf8"), /npm run test:(?:unit|audit-repair)\b/);
});

// Execute the controller's actual request lifecycle without starting maps,
// reading browser storage, or making provider requests. Only its I/O is faked.
function refreshHarness({ cacheAvailable = true } = {}) {
  const source = fs.readFileSync("src/app-controller.js", "utf8");
  const start = source.indexOf("  async function loadEvents(manual = false,");
  const end = source.indexOf("  let movingAbort =", start);
  assert.ok(start >= 0 && end > start, "Controller request lifecycle must be available");
  const errorStart = source.indexOf("function renderFeedError(element) {");
  const errorEnd = source.indexOf("function updateCountDebug(", errorStart);
  assert.ok(errorStart >= 0 && errorEnd > errorStart, "Controller recovery feedback must be available");
  const timers = new Map();
  const requests = [];
  const urls = [];
  const scheduledLoads = [];
  const signals = [];
  const saved = [];
  let nextTimer = 0;
  const element = () => ({ textContent: "", innerHTML: "", disabled: false, classList: { add() {}, toggle() {} } });
  const els = Object.fromEntries(["refreshNow", "systemStatus", "sourceHealth", "publicDataStatus", "eventList", "feedError"].map(key => [key, element()]));
  const cached = { events: [{ id: "synthetic-cached", occurredAt: 1000, updatedAt: 2000 }], generatedAt: 3000 };
  const state = { demo: false, hours: 168, events: cacheAvailable ? structuredClone(cached.events) : [], lastLoaded: cacheAvailable ? cached.generatedAt : null, errors: [], apiFailure: null };
  const context = {
    // The real refresh decisions (classification, labels, backoff, generation gate); only I/O is faked.
    ...refreshLifecycle, eventGate: refreshLifecycle.createGenerationGate(), navigator: { onLine: true },
    state, els, eventRequestController: null, changeTimer: null, retryAttempts: 0,
    CONFIG: { endpoint: "/synthetic/events", requestTimeoutMs: 100, refreshSeconds: 60 },
    AbortController, escapeHtml, relativeTime, console: { error() {} },
    setTimeout(callback, delay) { const id = ++nextTimer; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    fetch(url, { signal }) {
      urls.push(url);
      return new Promise((resolve, reject) => {
        signal.addEventListener("abort", () => reject(Object.assign(new Error("Synthetic timeout"), { name: "AbortError" })), { once: true });
        requests.push({ resolve, reject });
      });
    },
    render() { els.refreshNow.textContent = state.demo ? "Reload demo" : state.apiStatus === "loading" ? "Refreshing reports…" : "Refresh reports"; renderError(els.feedError); },
    applyResult(result) { state.events = result.events; state.lastLoaded = result.generatedAt; state.errors = result.errors || []; },
    shownHours: null, keptFeed, keptFeedLabel, saveLastFeed(copy) { saved.push(copy); }, scheduleChangePoll() {}, renderSourceHealth() {},
    scheduleNextLoad(delay) { scheduledLoads.push(delay); },
    async readLastFeed() { return cacheAvailable ? structuredClone(cached) : null; },
    async hydrateSnapshotRecords() {}, async loadPublicSnapshots() {},
    // Place watches are set up after the map starts, so the harness has none.
    placeWatch: null,
    document: { dispatchEvent(event) { signals.push(event.type); } }, CustomEvent,
  };
  context.window = { clearTimeout: context.clearTimeout };
  const lifecycle = vm.runInNewContext(`${source.slice(errorStart, errorEnd)}\n${source.slice(start, end)}\n({loadEvents, renderFeedError})`, context);
  const load = lifecycle.loadEvents;
  const renderError = lifecycle.renderFeedError;
  const respond = (requestIndex, payload = {}, { ok = true, status = 200, contentType = "application/json" } = {}) => {
    requests[requestIndex].resolve({ ok, status, headers: { get: () => contentType }, clone() { return "copy"; }, async json() { return payload; } });
  };
  const fire = delay => {
    for (const [id, timer] of Array.from(timers)) if (timer.delay === delay) { timers.delete(id); timer.callback(); }
  };
  return { load, state, els, requests, urls, saved, scheduledLoads, signals, respond, fire };
}

test("Automatic loads may use the host's shared copy; a manual refresh asks past it", async () => {
  const h = refreshHarness();
  for (const [index, manual] of [false, true].entries()) {
    const pending = h.load(manual);
    h.respond(index, { events: [], generatedAt: 1 });
    await pending;
  }
  assert.equal(h.urls[0], "/synthetic/events?hours=168&fields=workspace");
  assert.match(h.urls[1], /^\/synthetic\/events\?hours=168&fields=workspace&t=\d+$/);
  assert.deepEqual(h.saved, ["copy", "copy"], "each good answer is kept for an outage");
});

test("An automatic load never puts older reports back on the page", async () => {
  const h = refreshHarness();
  const manual = h.load(true);
  h.respond(0, { events: [{ id: "new" }], generatedAt: 9000, hours: 168 });
  await manual;
  const automatic = h.load(false);
  h.respond(1, { events: [], generatedAt: 5000, hours: 168 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(h.state.events, [{ id: "new" }], "the older shared copy is not shown");
  assert.match(h.urls[2], /&t=\d+$/, "it asks past the shared copy instead");
  h.respond(2, { events: [{ id: "newer" }], generatedAt: 9500, hours: 168 });
  await automatic;
  assert.deepEqual(h.state.events, [{ id: "newer" }]);
  assert.equal(h.saved.length, 2);
  assert.equal(h.els.refreshNow.disabled, false);
});

for (const failure of ["503", "timeout", "network", "non-json", "invalid-json"]) {
  test(`Manual refresh ${failure} retains clocks and permits a successful retry`, async () => {
    const h = refreshHarness();
    const before = structuredClone(h.state.events);
    const pending = h.load(true);
    assert.equal(h.els.refreshNow.disabled, true);
    if (failure === "timeout") h.fire(100);
    else if (failure === "network") h.requests[0].reject(new TypeError("Synthetic network failure"));
    else if (failure === "invalid-json") h.requests[0].resolve({ ok: true, headers: { get: () => "application/json" }, clone() {}, async json() { throw new SyntaxError("Synthetic malformed JSON"); } });
    else h.respond(0, {}, failure === "503" ? { ok: false, status: 503 } : { contentType: "text/html" });
    await pending;
    assert.equal(h.els.refreshNow.textContent, "Refresh failed");
    assert.match(h.els.systemStatus.innerHTML, /Feed unavailable/);
    assert.equal(h.els.feedError.hidden, false);
    assert.match(h.els.feedError.innerHTML, /data-provider-retry>Retry now/);
    assert.equal(h.els.refreshNow.disabled, false);
    assert.deepEqual(h.state.events, before);
    assert.equal(h.state.lastLoaded, 3000);
    assert.ok(h.state.apiFailure);
    assert.equal(h.scheduledLoads.at(-1), 30000);
    assert.deepEqual(h.signals, [], "a failed refresh must not announce new reports");

    const retry = h.load(true);
    const updated = [{ ...before[0], updatedAt: 4000 }];
    h.respond(1, { events: updated, generatedAt: 5000 });
    await retry;
    assert.deepEqual(h.signals, ["livemap:events-loaded"]);
    assert.equal(h.els.refreshNow.textContent, "Reports refreshed");
    assert.equal(h.els.refreshNow.disabled, false);
    assert.equal(h.state.apiFailure, null);
    assert.equal(h.els.feedError.hidden, true);
    assert.equal(h.els.feedError.innerHTML, "");
    assert.equal(h.state.events[0].occurredAt, 1000);
    assert.equal(h.state.events[0].updatedAt, 4000);
    assert.equal(h.state.lastLoaded, 5000);
    assert.equal(h.scheduledLoads.at(-1), 60000);
  });
}

test("Failed first refresh restores cached reports without inventing new clocks", async () => {
  const h = refreshHarness();
  h.state.events = [];
  const pending = h.load(true);
  h.respond(0, {}, { ok: false, status: 503 });
  await pending;
  assert.equal(h.state.events[0].id, "synthetic-cached");
  assert.equal(h.state.events[0].occurredAt, 1000);
  assert.equal(h.state.events[0].updatedAt, 2000);
  assert.equal(h.state.lastLoaded, 3000);
  assert.equal(h.els.refreshNow.textContent, "Refresh failed");
  assert.match(h.els.sourceHealth.textContent, /cached data/);
});

const ALL_SOURCES_FAILED = { events: [], generatedAt: 9000, hours: 168, systemStatus: "major-provider-outage" };

test("When every source fails, the kept reports are shown as saved and stay saved", async () => {
  const h = refreshHarness();
  h.state.events = [];
  const pending = h.load(false);
  h.respond(0, ALL_SOURCES_FAILED);
  await pending;
  assert.deepEqual(h.saved, [], "the empty answer never replaces the kept one");
  assert.equal(h.state.events[0].id, "synthetic-cached");
  assert.equal(h.state.lastLoaded, 3000);
  assert.match(h.els.sourceHealth.textContent, /cached data/);
  assert.match(h.els.systemStatus.innerHTML, /Feed unavailable/);
  assert.match(h.els.feedError.innerHTML, /None of the report sources answered/);
});

test("When every source fails, reports already on the page stay", async () => {
  const h = refreshHarness();
  h.state.events = [{ id: "on-the-page" }];
  const pending = h.load(false);
  h.respond(0, ALL_SOURCES_FAILED);
  await pending;
  assert.deepEqual(h.state.events, [{ id: "on-the-page" }]);
  assert.deepEqual(h.saved, []);
});

test("When every source fails and nothing is kept, the answer is shown but not saved", async () => {
  const h = refreshHarness({ cacheAvailable: false });
  const pending = h.load(false);
  h.respond(0, ALL_SOURCES_FAILED);
  await pending;
  assert.equal(h.state.lastLoaded, 9000);
  assert.equal(h.state.apiFailure, null);
  assert.deepEqual(h.saved, []);
});

test("A real empty answer is not an outage: it replaces the reports and is saved", async () => {
  const h = refreshHarness();
  const pending = h.load(false);
  h.respond(0, { ...ALL_SOURCES_FAILED, systemStatus: "no-current-provider-data" });
  await pending;
  assert.deepEqual(h.state.events, []);
  assert.deepEqual(h.saved, ["copy"]);
  assert.match(h.els.systemStatus.innerHTML, /No provider data/);
});

test("Failure without cached reports keeps an empty recoverable state", async () => {
  const h = refreshHarness({ cacheAvailable: false });
  const pending = h.load(true);
  h.respond(0, {}, { ok: false, status: 503 });
  await pending;
  assert.equal(h.state.events.length, 0);
  assert.equal(h.state.lastLoaded, null);
  assert.equal(h.els.refreshNow.textContent, "Refresh failed");
  assert.equal(h.els.refreshNow.disabled, false);
  assert.match(h.els.feedError.innerHTML, /No cached refresh is available yet/);
  assert.match(h.els.feedError.innerHTML, /data-provider-retry>Retry now/);
});

for (const [payload, button, status] of [
  [{ events: [{ id: "synthetic" }], systemStatus: "partial-data" }, "Refreshed, some sources missing", "Some sources missing"],
  [{ events: [] }, "No provider data", "No provider data"],
  [{ events: [{ id: "synthetic" }], localPreview: { cacheOnly: true } }, "Saved public reads reloaded", "Saved public reads"],
]) {
  test(`Manual refresh qualifies success: ${button}`, async () => {
    const h = refreshHarness();
    const pending = h.load(true);
    h.respond(0, { ...payload, generatedAt: 5000 });
    await pending;
    assert.equal(h.els.refreshNow.textContent, button);
    assert.ok(h.els.systemStatus.innerHTML.includes(status));
    assert.equal(h.state.apiFailure, null);
  });
}

test("Intentional preview 503 loads snapshots without a live refresh success or retry loop", async () => {
  const h = refreshHarness();
  const pending = h.load(true);
  h.respond(0, { error: "offline-preview" }, { ok: false, status: 503 });
  await pending;
  assert.equal(h.els.refreshNow.textContent, "Public snapshots");
  assert.match(h.els.systemStatus.innerHTML, /Public snapshots/);
  assert.equal(h.state.apiFailure.kind, "offline-preview");
  assert.equal(h.els.refreshNow.disabled, false);
  assert.equal(h.scheduledLoads.length, 0);
});

test("Superseded requests and old feedback timers cannot overwrite the newest refresh", async () => {
  const h = refreshHarness();
  const first = h.load(true);
  h.respond(0, { events: [{ id: "first" }], generatedAt: 4000 });
  await first;
  const second = h.load(true);
  h.fire(1200);
  assert.equal(h.els.refreshNow.textContent, "Refreshing reports…");
  assert.equal(h.els.refreshNow.disabled, true);
  const third = h.load(true);
  await second; // Starting the third request aborts the second.
  assert.equal(h.els.refreshNow.disabled, true);
  h.respond(2, { events: [{ id: "latest" }], generatedAt: 6000 });
  await third;
  assert.equal(h.state.events[0].id, "latest");
  assert.equal(h.els.refreshNow.textContent, "Reports refreshed");
  h.fire(1200);
  assert.equal(h.els.refreshNow.textContent, "Refresh reports");
});

test("Old manual feedback timer preserves the demo reload action", async () => {
  const h = refreshHarness();
  const pending = h.load(true);
  h.respond(0, { events: [{ id: "synthetic" }], generatedAt: 4000 });
  await pending;
  h.state.demo = true;
  h.els.refreshNow.textContent = "Reload demo";
  h.fire(1200);
  assert.equal(h.els.refreshNow.textContent, "Reload demo");
});

test("NWS uses supplied alert identity rather than the feed or provider homepage", () => {
  const id = "https://api.weather.gov/alerts/synthetic-alert";
  for (const web of [undefined, "https://www.weather.gov/", "https://api.weather.gov/alerts/active"]) {
    const result = normalizeNwsAlert({ id, properties: { id: "urn:oid:synthetic-alert", web, event: "Tornado Warning" } }, now);
    assert.ok(result.event);
    assert.equal(result.event.sourceUrl, id);
  }
  const original = "https://www.weather.gov/alert/synthetic";
  assert.equal(normalizeNwsAlert({ id, properties: { web: original } }, now).event.sourceUrl, original);
  assert.equal(normalizeNwsAlert({ properties: { id: "urn:oid:synthetic" } }, now).event.sourceUrl, null);
  assert.equal(normalizeNwsAlert({ id, properties: { web: "javascript:bad" } }, now).event, null);
});

test("Filter, inspect and original source preserve distinct source and retrieval clocks", () => {
  const sourceUrl = "https://api.weather.gov/alerts/synthetic-alert";
  const canonical = normalizeNwsAlert({ id: sourceUrl, properties: { id: "urn:synthetic", event: "Tornado Warning", sent: "2026-10-12T10:00:00Z", onset: "2026-10-12T09:00:00Z" } }, now).event;
  const event = normalizeEvent({ ...toLegacyEvent(canonical), retrievedAt: "2026-10-12T11:00:00Z" });
  const filters = { categories: new Set([event.category]), severities: new Set([event.severity]), query: "tornado" };
  const found = filteredEvents([event], filters, 24, "newest", now.getTime());
  assert.equal(found.length, 1);
  const html = renderEventDetailDrawer(found[0]);
  const supporting = html.split('<section class="detail-source-evidence"')[1].split("</section>")[0];
  assert.ok(supporting.includes(`href="${sourceUrl}"`));
  assert.match(supporting, />Open original source<\/a>/);
  assert.ok(supporting.includes(`Source revision: ${exactTime(event.updatedAt)}`));
  assert.ok(supporting.includes(`Retrieved: ${exactTime(event.retrievedAt)}`));
  filters.query = "no-such-synthetic-event";
  assert.equal(filteredEvents([event], filters, 24, "newest", now.getTime()).length, 0);
  const missing = renderEventDetailDrawer(normalizeEvent(toLegacyEvent(normalizeNwsAlert({ properties: { id: "urn:synthetic" } }, now).event)));
  const missingSource = missing.split('<section class="detail-source-evidence"')[1].split("</section>")[0];
  assert.match(missingSource, /Open original source unavailable/);
  assert.ok(missingSource.includes(`Source revision: ${exactTime(null)}`));
  assert.ok(missingSource.includes(`Retrieved: ${exactTime(null)}`));
  const legacy = renderEventDetailDrawer({ ...event, sourceUrl: "https://api.weather.gov/alerts/active" });
  assert.match(legacy, /Open original source unavailable/);
  assert.doesNotMatch(legacy, /href="https:\/\/api.weather.gov\/alerts\/active"/);
});

test("Clear report filters removes the verification constraint without changing provider settings", () => {
  const source = fs.readFileSync("src/app-controller.js", "utf8");
  const handler = source.split("\n").find(line => line.includes("if(event.target.closest('[data-watch-reset]'))"));
  assert.ok(handler);
  const state = { mapView: { verification: "supported", viewportOnly: true, asOf: "2026-10-12" } };
  const providerSettings = { enabled: false };
  let focused = false;
  const searchInput = { value: "synthetic", focus() { focused = true; } };
  vm.runInNewContext(`(function(){${handler}})()`, {
    state, providerSettings, event: { target: { closest() { return {}; } } },
    els: { search: searchInput, globalSearch: { value: "synthetic" }, globalSearchResults: { hidden: false } },
    clearInspectorSelection() {}, resetDashboardFilters() {}, syncUrlState() {}, render() {},
  });
  assert.equal(state.mapView.verification, "all");
  assert.equal(state.mapView.viewportOnly, false);
  assert.equal(state.mapView.asOf, null);
  assert.equal(searchInput.value, "");
  assert.equal(focused, true);
  assert.deepEqual(providerSettings, { enabled: false });
});

test("Source URL check retries a transient failure once and keeps hard failures", async () => {
  const realFetch = globalThis.fetch;
  const calls = {};
  const plan = {
    "https://slow.example/": [() => { throw new Error("This operation was aborted"); }, () => new Response(null, { status: 200 })],
    "https://busy.example/": [() => new Response(null, { status: 503 }), () => new Response(null, { status: 503 })],
    "https://gone.example/": [() => new Response(null, { status: 404 })]
  };
  globalThis.fetch = async (url) => {
    calls[url] = (calls[url] || 0) + 1;
    return plan[url][calls[url] - 1]();
  };
  const results = [];
  const reporter = { pass: (name, detail) => results.push(["pass", detail]), fail: (name, detail) => results.push(["fail", detail]) };
  try {
    await checkUrls(Object.keys(plan), reporter, "source URLs", { retryDelayMs: 0 });
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.deepEqual(calls, { "https://slow.example/": 2, "https://busy.example/": 2, "https://gone.example/": 1 });
  assert.deepEqual(results, [["fail", "https://busy.example/ -> 503; https://gone.example/ -> 404"]]);
});

test("Source URL check warns instead of failing when an outside site times out twice", async () => {
  const realFetch = globalThis.fetch;
  const calls = {};
  const timeout = () => { throw new DOMException("This operation was aborted", "AbortError"); };
  const plan = {
    "https://slow.example/": [timeout, timeout],
    "https://down.example/": [() => { throw new TypeError("fetch failed"); }, () => { throw new TypeError("fetch failed"); }],
    "https://ok.example/": [() => new Response(null, { status: 200 })]
  };
  globalThis.fetch = async (url) => {
    calls[url] = (calls[url] || 0) + 1;
    return plan[url][calls[url] - 1]();
  };
  const run = async (urls) => {
    const results = [];
    const reporter = {
      pass: (name, detail) => results.push(["pass", name, detail]),
      fail: (name, detail) => results.push(["fail", name, detail]),
      warn: (name, detail) => results.push(["warn", name, detail])
    };
    await checkUrls(urls, reporter, "source URLs", { retryDelayMs: 0 });
    return results;
  };
  try {
    assert.deepEqual(await run(["https://slow.example/", "https://ok.example/"]), [
      ["warn", "source URLs timeouts", "Timed out twice, not counted as a failure: https://slow.example/"]
    ]);
    assert.deepEqual(await run(["https://down.example/"]), [["fail", "source URLs", "https://down.example/ -> fetch failed"]]);
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.deepEqual(calls, { "https://slow.example/": 2, "https://ok.example/": 1, "https://down.example/": 2 });
});

test("Bluesky reads official agency author feeds instead of the refused keyword search", async () => {
  assert.ok(BLUESKY_OFFICIAL_ACCOUNTS.length > 0);
  for (const handle of BLUESKY_OFFICIAL_ACCOUNTS) {
    const url = new URL(blueskyAuthorFeedUrl(handle));
    assert.equal(url.host, "public.api.bsky.app");
    assert.equal(url.pathname, "/xrpc/app.bsky.feed.getAuthorFeed");
    assert.equal(url.searchParams.get("actor"), handle);
  }
  const post = (handle, rkey, text, createdAt) => ({
    post: { uri: `at://did:plc:x/app.bsky.feed.post/${rkey}`, author: { handle, did: "did:plc:x", displayName: handle }, record: { text, createdAt } },
  });
  assert.equal(flattenBlueskyFeedItem({ ...post("nws.noaa.gov", "r1", "repost", "2026-12-07T00:00:00Z"), reason: { $type: "repost" } }), null);
  const flat = flattenBlueskyFeedItem(post("nws.noaa.gov", "abc", "Storm moving east", "2026-12-07T03:02:18Z"));
  assert.equal(flat.url, "https://bsky.app/profile/nws.noaa.gov/post/abc");
  assert.equal(flat.text, "Storm moving east");
  const requested = [];
  const result = await fetchOpenNewsSocialSignals({
    provider: { id: "bluesky", name: "Bluesky AppView", sourceTier: "tier-5-discovery-only" },
    env: { BLUESKY_ENABLED: "true" },
    now: "2026-12-07T06:00:00Z",
    fetchJson: async (url) => {
      requested.push(url);
      if (url.includes("who.int")) throw new Error("Bluesky AppView returned 500");
      return { feed: [post("nws.noaa.gov", "abc", "Storm moving east", "2026-12-07T03:02:18Z")] };
    },
  });
  assert.ok(requested.every((url) => !url.includes("searchPosts")));
  assert.equal(result.observations.length, 1);
  assert.equal(result.observations[0].title, "Storm moving east");
  assert.ok(result.warnings.some((warning) => /could not be read/.test(warning)));
  await assert.rejects(fetchOpenNewsSocialSignals({
    provider: { id: "bluesky", name: "Bluesky AppView" },
    env: { BLUESKY_ENABLED: "true" },
    now: "2026-12-07T06:00:00Z",
    fetchJson: async () => { throw new Error("Bluesky AppView returned 403"); },
  }), /403/);
});

test("Hacker News, Wikimedia and YouTube records keep their own link, id, time and author", async () => {
  const read = async (id, env, payload) => (await fetchOpenNewsSocialSignals({
    provider: { id, name: id, sourceTier: "tier-5-discovery-only" }, env, now: "2026-12-29T06:00:00Z", fetchJson: async () => payload,
  })).observations;

  const hits = [
    { objectID: "101", title: "Dam under review", url: "https://example.org/dam", author: "ann", points: 12, created_at: "2026-12-29T01:00:00Z" },
    { objectID: "102", title: "Ask HN: flood maps?", author: "bob", points: 3, created_at: "2026-12-29T02:00:00Z" },
  ];
  const [story, ask] = await read("hacker-news", { HACKER_NEWS_ENABLED: "true" }, { hits });
  assert.equal(story.url, "https://example.org/dam");
  assert.equal(ask.url, "https://news.ycombinator.com/item?id=102", "a post without a link opens on Hacker News");
  assert.deepEqual([ask.externalId, ask.authorHandle, ask.observedAt, ask.engagement], ["102", "bob", "2026-12-29T02:00:00.000Z", 3]);
  assert.equal(story.sourceOrganizationId, ask.sourceOrganizationId, "two posters are not two independent sources");

  const recentchanges = [
    { type: "edit", title: "Lake Nyos", rcid: 9001, revid: 555, timestamp: "2026-12-29T03:00:00Z", user: "Ann" },
    { type: "log", title: "File:A b.png", rcid: 9002, revid: 0, timestamp: "2026-12-29T03:01:00Z", user: "Bob" },
  ];
  const [edit, log] = await read("wikimedia", { WIKIMEDIA_ENABLED: "true" }, { query: { recentchanges } });
  assert.equal(edit.url, "https://en.wikipedia.org/w/index.php?diff=555");
  assert.equal(log.url, "https://en.wikipedia.org/wiki/File%3AA_b.png");
  assert.equal(edit.observedAt, "2026-12-29T03:00:00.000Z");
  assert.notEqual(edit.id, log.id);

  const items = [{ id: { kind: "youtube#video", videoId: "abc123" }, snippet: { publishedAt: "2026-12-29T04:00:00Z", channelId: "UC1", channelTitle: "River Watch", title: "Levee walk", description: "On site" } }];
  const [video] = await read("youtube", { YOUTUBE_ENABLED: "true", YOUTUBE_API_KEY: "test" }, { items });
  assert.equal(video.url, "https://www.youtube.com/watch?v=abc123");
  assert.deepEqual([video.title, video.excerpt, video.publisher, video.channelId, video.observedAt], ["Levee walk", "On site", "River Watch", "UC1", "2026-12-29T04:00:00.000Z"]);

  for (const record of [story, ask, edit, log, video]) assert.doesNotMatch(record.url, /\.invalid/);
});

test("Feed registry drops the feeds that were dead on 2026-12-07", () => {
  const ids = new Set(OFFICIAL_FEED_REGISTRY.map((entry) => entry.id));
  for (const dead of ["un-news-security-council", "state-department-releases", "nato-newsroom", "noaa-space-weather", "who-don", "pubmed-new-noteworthy", "unocha-news", "reliefweb-updates"]) {
    assert.equal(ids.has(dead), false, dead);
  }
  const urls = OFFICIAL_FEED_REGISTRY.map((entry) => entry.url);
  assert.ok(!urls.includes("https://tools.cdc.gov/api/v2/resources/media/132608.rss"), "CDC newsroom feed is over the 1 MiB cap");
  assert.ok(!urls.includes("https://earthobservatory.nasa.gov/feeds/earth-observatory.rss"), "Earth Observatory redirects to another origin");
  for (const providerId of ["security-rss", "weather-rss", "health-rss", "positive-rss"]) {
    assert.ok(OFFICIAL_FEED_REGISTRY.some((entry) => entry.providerId === providerId), providerId);
  }
  assert.equal(ids.size, OFFICIAL_FEED_REGISTRY.length, "feed ids are unique");
});
