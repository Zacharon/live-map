import assert from "node:assert/strict";
import { runMultiSiteIncidentEvaluationTests } from "./multi-site-incident-evaluation-tests.mjs";
import { runUkraineGridIncidentEvaluationTests } from "./ukraine-grid-incident-evaluation-tests.mjs";
import fs from "node:fs";
import { SEVERITIES } from "../src/config.js";
import { LAYER_CATALOG } from "../src/data/layers.js";
import { DASHBOARDS } from "../src/data/dashboards.js";
import { EXCHANGES } from "../src/data/exchanges.js";
import { computeCountryRiskScores, ciiLevel } from "../src/risk/country-risk.js";
import { COUNTRIES, countryBoundsArray, countryByCode, countryForEvent } from "../src/data/countries.js";
import { validateAlertRule } from "../src/alerts/alert-rules.js";
import { escapeHtml, normalizeEvent } from "../src/events/event-normalizer.js";
import { filteredEvents } from "../src/events/event-filters.js";
import { distanceKm, correlateEventsToMarkets } from "../src/events/event-correlation.js";
import { createNormalizedEvent, severityLabelFromScore, validateNormalizedEvent } from "../src/events/normalized-event.js";
import { arePotentialDuplicates, mergeDuplicateEvents } from "../src/events/event-deduplication.js";
import { normalizeUsgsFeature } from "../src/data/providers/usgs.js";
import { normalizeEonetEvent } from "../src/data/providers/eonet.js";
import { orchestrateProviders, resetSourceAnswersForTests } from "../src/data/providers/orchestrator.js";
import { IMPLEMENTATION_STATUSES, MASTER_SOURCE_REGISTRY, SOURCE_ACCESS_CLASSIFICATIONS, SOURCE_DOMAINS, SOURCE_QUALITY_TIERS, VERIFICATION_STATES, filterSources, sourceRegistryStats, validateSourceRegistry } from "../src/sources/master-source-registry.js";
import { normalizeNwsAlert, nwsSeverityScore, representativeNwsPoint } from "../src/data/providers/nws.js";
import { fetchGdacsEvents, gdacsSeverityScore, gdacsUrls, normalizeGdacsFeature, representativeGdacsPoint } from "../src/data/providers/gdacs.js";
import { normalizeCisaKevItem } from "../src/data/providers/cisa-kev.js";
import { normalizeNvdCve } from "../src/data/providers/nvd.js";
import { fetchReliefWebEvents, normalizeReliefWebRecord } from "../src/data/providers/reliefweb.js";
import { classifySecFiling, compliantSecContact, normalizeSecFiling } from "../src/data/providers/sec-edgar.js";
import { classifyFredObservation, fetchFredEvents, normalizeFredObservation } from "../src/data/providers/fred.js";
import { classifyEiaRecord, fetchEiaEvents, normalizeEiaRecord } from "../src/data/providers/eia.js";
import { PROVIDER_SCHEDULES, validateProviderSchedule } from "../src/data/providers/scheduling.js";
import { createMemoryRequestBudgetStore, retryAfterMs } from "../src/data/providers/request-budget.js";
import { createMemoryProviderStateStore } from "../src/data/providers/provider-state.js";
import { normalizeGdeltArticle } from "../src/data/providers/gdelt.js";
import { createSourceObservation, canonicalizeObservationUrl, validateSourceObservation } from "../src/intelligence/source-observations.js";
import { sourceIndependence, independentObservationCount } from "../src/intelligence/source-independence.js";
import { buildStorylines } from "../src/intelligence/storyline-clustering.js";
import { normalizeOpenSignal } from "../src/data/providers/open-news-social.js";
import { fetchOfficialFeedEvents, parseFeedItems, normalizeFeedItem } from "../src/data/providers/rss-feed.js";
import { normalizeStatuspageIncident } from "../src/data/providers/statuspage.js";
import { normalizeRipestatObservation } from "../src/data/providers/ripestat.js";
import { assertSafeFetchUrl } from "../src/data/providers/ssrf-protection.js";
import { runRssRedirectRegressionTests, runRssBodyRegressionTests } from "./rss-redirect-tests.mjs";
import { workspaceCoverage, coverageCounts } from "../src/ui/watch-workspace.js";
import { applyPublicationPolicy } from "../src/data/providers/publication-policy.js";
import { createCompanyIdentity, sameCompany } from "../src/data/providers/company-identity.js";
import { createMemoryProviderCache } from "../src/data/providers/cache.js";
import { PROVIDER_SOURCE_REGISTRY, providersForDomain, DOMAIN_SOURCE_STATUS } from "../src/data/providers/source-registry.js";
import { CONSUMER_PRESETS, severitySetFromMinimum } from "../src/consumer/presets.js";
import { CHOKEPOINT_STATUSES, CHOKEPOINT_TYPES, STRATEGIC_CHOKEPOINTS, chokepointById } from "../src/data/strategic-chokepoints.js";
import { correlateEventToChokepoints, enrichEventsWithChokepoints } from "../src/intelligence/chokepoint-correlation.js";
import { assessChokepointCondition, assessChokepoints } from "../src/intelligence/chokepoint-condition.js";
import { filterChokepoints, renderChokepointCards, renderChokepointDetail } from "../src/ui/chokepoints.js";
import { buildGlobalSearchResults } from "../src/search/global-search.js";
import { normalizeMovingObject, validateBbox } from "../src/moving-objects/schema.js";
import { fetchOpenSkyAircraft, normalizeOpenSkyState, openskyAccessToken } from "../src/data/providers/opensky.js";
import { fetchGfwVessels, normalizeGfwVessel } from "../src/data/providers/global-fishing-watch.js";
import { classifyEvent, domainOptions, TAXONOMY_REGISTRY } from "../src/events/taxonomy.js";
import { sortEvents, groupEvents } from "../src/events/feed-organization.js";
import { shouldCluster, buildIncidents } from "../src/events/incident-clustering.js";
import { computeQualityDimensions, normalizeVerificationStatus } from "../src/events/event-quality.js";
import { providerState } from "../src/ui/provider-health-panel.js";
import { sourceStatusText } from "../src/ui/source-health.js";
import { computeSourceMetrics, renderEventSummaryCards } from "../src/ui/osint-dashboard-v2/summary-cards.js";
import { renderProviderHealthSummary } from "../src/ui/osint-dashboard-v2/provider-health-summary.js";
import { buildActiveFilterChips, renderEventFilterSummary } from "../src/ui/osint-dashboard-v2/event-filter-summary.js";
import { renderEventDetailDrawer } from "../src/ui/osint-dashboard-v2/event-detail-drawer.js";
import { groupEventsByTimeline, timelineBucketForEvent, TIMELINE_BUCKETS } from "../src/events/timeline.js";
import { buildEventClusters, clusterKeyForEvent, geoCellForEvent, clusterMemberIds, clusterGeographicBounds, findClusterById } from "../src/events/clustering.js";
import { renderTimelinePanel } from "../src/ui/osint-dashboard-v2/timeline-panel.js";
import { renderClusterSummary } from "../src/ui/osint-dashboard-v2/cluster-summary.js";
import {
  CHANGE_AWARENESS_STORAGE_KEY,
  buildSnapshotFromEvents,
  computeChangeSummary,
  buildChangeStatusMap,
  loadSnapshotWithMeta,
  saveSnapshot,
  parseSnapshot,
  eventStableId,
} from "../src/events/change-awareness.js";
import { renderChangeAwarenessPanel } from "../src/ui/osint-dashboard-v2/change-awareness-panel.js";
import {
  ARTIFACT_SCHEMA_VERSION,
  buildEventArtifact,
  buildClusterArtifact,
  findRelatedEvents,
  resolveConfidence,
} from "../src/artifacts/event-artifacts.js";
import { artifactToMarkdown, artifactToJson, artifactToJsonString } from "../src/ui/osint-dashboard-v2/artifact-export.js";
import { renderEventArtifactSection } from "../src/ui/osint-dashboard-v2/event-artifact-card.js";
import {
  DEFAULT_HOURS,
  MAX_HOURS,
  MIN_HOURS,
  allowedValue,
  clampedInteger,
  parseHoursParam,
  safeJsonArray,
  sanitizeCountryCode,
  sanitizeText,
} from "../src/api/request-validation.js";
import { clampMovingObjectLimit } from "../src/moving-objects/schema.js";
import { allowedParam, listParam, safeSearchParams, textParam, tokenParam } from "../src/url-params.js";
import {
  computeThreatLevel,
  computeClusterThreatLevel,
  BASE_THREAT_CAVEATS,
} from "../src/intelligence/threat-level.js";
import { buildEventConnections, CONNECTIONS_MAX } from "../src/intelligence/event-connections.js";
import { renderThreatBadge, renderThreatExplain } from "../src/ui/osint-dashboard-v2/threat-badge.js";
import { renderConnectionsPanel } from "../src/ui/osint-dashboard-v2/connections-panel.js";
import { renderOperatorCommandBar } from "../src/ui/osint-dashboard-v2/operator-command-bar.js";
import { serializeView } from "../src/ui/saved-views.js";
import sourcesFunction from "../netlify/functions/sources.mjs";
import eventsFunction from "../netlify/functions/events.mjs";
import countriesFunction from "../netlify/functions/countries.mjs";
import countryRiskFunction from "../netlify/functions/country-risk.mjs";
import providerHealthFunction from "../netlify/functions/provider-health.mjs";
import movingObjectsFunction from "../netlify/functions/moving-objects.mjs";
import briefsFunction from "../netlify/functions/briefs.mjs";
import alertsTestFunction from "../netlify/functions/alerts-test.mjs";
import worker from "../src/worker.js";
import { resetApiRateLimiterForTests } from "../src/api/rate-limit.js";

const pendingTests = [];

function test(name, fn) {
  pendingTests.push({ name, fn });
}

async function runPendingTests() {
  for (const { name, fn } of pendingTests) {
  // Each test gives the sources its own answers, so none may see what an earlier test left behind.
  resetSourceAnswersForTests();
  try {
    const result = fn();
    if (result && typeof result.then === "function") {
      await result;
    }
    console.log(`ok - ${name}`);
  } catch (error) {
    console.error(`not ok - ${name}`);
    throw error;
  }
  }
}

test("CII score boundaries map to expected levels", () => {
  assert.equal(ciiLevel(0).level, "stable");
  assert.equal(ciiLevel(20).level, "guarded");
  assert.equal(ciiLevel(40).level, "elevated");
  assert.equal(ciiLevel(60).level, "high");
  assert.equal(ciiLevel(100).level, "critical");
});

test("CII handles missing data with reduced confidence", () => {
  const scores = computeCountryRiskScores([], 1000);
  assert.ok(scores.length > 0);
  assert.ok(scores.every((score) => score.confidence <= 40));
  assert.ok(scores.every((score) => score.limitations.length > 0));
});

test("CII handles event data and keeps score in range", () => {
  const scores = computeCountryRiskScores([
    { id: "e1", country: "Japan", place: "Japan", category: "earthquake", severity: "critical", confidence: 95, occurredAt: Date.now(), updatedAt: Date.now(), sourceName: "USGS" },
  ]);
  const japan = scores.find((score) => score.countryCode === "JP");
  assert.ok(japan);
  assert.ok(japan.score >= 0 && japan.score <= 100);
  assert.ok(japan.confidence > 40);
});

test("Country registry supports ISO lookups, bounds, and event matching", () => {
  assert.ok(COUNTRIES.length >= 50);
  const ukraine = countryByCode("UKR");
  assert.equal(ukraine.iso2, "UA");
  assert.deepEqual(countryBoundsArray(ukraine).length, 2);
  assert.equal(countryForEvent({ country: "Ukraine" }).iso3, "UKR");
  assert.equal(countryForEvent({ countryCode: "ua" }).iso3, "UKR");
});

test("CII v2 avoids duplicate saturation and keeps evidence dimensions separate", () => {
  const now = Date.parse("2026-06-09T00:00:00Z");
  const repeatedIncident = Array.from({ length: 12 }, (_, index) => ({
    id: `repeat-${index}`,
    provider: `provider-${index}`,
    providerEventId: `same-${index}`,
    incidentId: "incident-one",
    country: "Ukraine",
    domain: "conflict-security",
    category: "armed-conflict",
    type: "ground-engagement",
    recordKind: "event",
    severity: 98,
    confidence: 94,
    impact: 90,
    occurredAt: now,
    updatedAt: now,
    sourceTier: "tier-1-primary-official",
    verification: { state: "primary-confirmed", independentSourceCount: 3 },
  }));
  const scores = computeCountryRiskScores(repeatedIncident, now, null, {
    usgs: { ok: true },
    gdacs: { ok: true },
    "security-rss": { ok: false },
  });
  const ukraine = scores.find((score) => score.iso3 === "UKR");
  assert.ok(ukraine.score < 95);
  assert.ok(Number.isFinite(ukraine.confidence));
  assert.ok(Number.isFinite(ukraine.completeness));
  assert.ok(Array.isArray(ukraine.topFactors));
  // Distribution warnings are a separate result (scoreDistributionWarnings), not a hidden property.
  assert.equal(scores.distributionWarnings, undefined);
});

test("CII v2 ignores retracted records and downweights discovery leads", () => {
  const now = Date.parse("2026-06-09T00:00:00Z");
  const confirmed = computeCountryRiskScores([
    { id: "confirmed", country: "Japan", domain: "natural-disaster", category: "earthquake", recordKind: "event", severity: 90, occurredAt: now, updatedAt: now, verification: { state: "primary-confirmed" } },
  ], now);
  const weak = computeCountryRiskScores([
    { id: "lead", country: "Japan", domain: "natural-disaster", category: "earthquake", recordKind: "discovery-lead", severity: 90, occurredAt: now, updatedAt: now, verification: { state: "unverified" } },
    { id: "retracted", country: "Japan", domain: "natural-disaster", category: "earthquake", recordKind: "event", severity: 100, occurredAt: now, updatedAt: now, verification: { state: "retracted" } },
  ], now);
  assert.ok(confirmed.find((score) => score.iso3 === "JPN").score > weak.find((score) => score.iso3 === "JPN").score);
});

test("Layer registry has at least 45 valid definitions", () => {
  assert.ok(LAYER_CATALOG.length >= 45);
  for (const layer of LAYER_CATALOG) {
    for (const key of ["id", "name", "category", "description", "dashboard", "sourceName", "sourceUrl", "sourceType", "refreshInterval", "credentialRequired", "enabled", "implemented", "status", "attribution", "legalNotes"]) {
      assert.ok(Object.hasOwn(layer, key), `${layer.id} missing ${key}`);
    }
  }
});

test("Five dashboard modes exist", () => {
  assert.deepEqual(DASHBOARDS.map((dashboard) => dashboard.id), ["primary", "finance", "technology", "commodity", "happy"]);
});

test("Exchange registry has 92 entries", () => {
  assert.equal(EXCHANGES.length, 92);
});

test("Alert validation rejects incomplete rules", () => {
  const result = validateAlertRule({ name: "x", conditions: null, cooldownMinutes: -1 });
  assert.equal(result.valid, false);
  assert.ok(result.errors.length >= 2);
});

test("HTML escaping protects unsafe text", () => {
  assert.equal(escapeHtml("<script>alert('x')</script>"), "&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;");
});

test("Correlation distance and matching work", () => {
  const distance = distanceKm({ lat: 40.7, lon: -74 }, { lat: 40.75, lon: -73.98 });
  assert.ok(distance < 10);
  const correlations = correlateEventsToMarkets([
    { id: "event-1", title: "High severity event", severity: "high", lat: 40.7, lon: -74, occurredAt: Date.now() },
  ], [{ id: "xnys", name: "NYSE", coordinates: { lat: 40.7069, lon: -74.0113 } }]);
  assert.equal(correlations.length, 1);
  assert.match(correlations[0].explanation, /not evidence of causality/i);
});

test("Normalized event model validates bounds and timestamps", () => {
  const result = createNormalizedEvent({
    provider: "test",
    title: "Validated event",
    category: "other",
    latitude: 10,
    longitude: 20,
    startedAt: "2026-06-08T00:00:00Z",
    severity: 120,
    confidence: 999,
    sourceName: "Official test source",
    sourceUrl: "https://example.com/event",
  });
  assert.equal(result.valid, true);
  assert.equal(result.event.severity, 100);
  assert.equal(result.event.confidence, 100);
  assert.equal(severityLabelFromScore(result.event.severity), "critical");
  assert.equal(validateNormalizedEvent({ ...result.event, latitude: 999 }).valid, false);
});

test("Record kinds and publication policy preserve weak-source boundaries", () => {
  const lead = createNormalizedEvent({
    provider: "test",
    title: "Discovery lead",
    category: "other",
    recordKind: "discovery-lead",
    geographic: false,
    sourceName: "Test source",
    sourceUrl: "https://example.com/lead",
  });
  assert.equal(lead.valid, true);
  assert.equal(lead.event.recordKind, "discovery-lead");
  assert.equal(validateNormalizedEvent({ ...lead.event, recordKind: "rumor" }).valid, false);
  const excerpt = applyPublicationPolicy("<p>Hello</p>" + "x".repeat(500), { maxDescriptionChars: 10 });
  assert.ok(excerpt.length <= 10);
  assert.doesNotMatch(excerpt, /<p>/);
});

test("USGS normalization rejects invalid coordinates and maps severity", () => {
  const valid = normalizeUsgsFeature({
    id: "abc",
    properties: { mag: 6.2, time: Date.now(), updated: Date.now(), url: "https://earthquake.usgs.gov/earthquakes/eventpage/abc", place: "10 km S of Test" },
    geometry: { type: "Point", coordinates: [140, 35, 20] },
  });
  assert.ok(valid.event);
  assert.equal(valid.event.provider, "usgs");
  assert.ok(valid.event.severity >= 0 && valid.event.severity <= 100);
  const invalid = normalizeUsgsFeature({ id: "bad", properties: {}, geometry: { type: "Point", coordinates: [999, 999] } });
  assert.equal(invalid.event, null);
});

test("NASA EONET normalization handles polygon-like geometry", () => {
  const result = normalizeEonetEvent({
    id: "EONET_1",
    title: "Wildfire test",
    categories: [{ title: "Wildfires" }],
    geometry: [{ type: "Polygon", date: "2026-06-08T00:00:00Z", coordinates: [[[10, 20], [12, 22], [11, 21]]] }],
    sources: [{ id: "NASA", url: "https://eonet.gsfc.nasa.gov/" }],
  });
  assert.ok(result.event);
  assert.equal(result.event.category, "wildfire");
  assert.ok(result.event.latitude >= -90 && result.event.latitude <= 90);
});

test("Conservative deduplication merges exact provider duplicates only when defensible", () => {
  const base = createNormalizedEvent({
    provider: "usgs",
    providerEventId: "same",
    title: "M 5.0 earthquake near Test",
    category: "earthquake",
    latitude: 35,
    longitude: 140,
    startedAt: "2026-06-08T00:00:00Z",
    severity: 55,
    sourceName: "USGS",
    sourceUrl: "https://example.com/a",
  }).event;
  const duplicate = { ...base, id: "usgs:same-updated", severity: 65 };
  const nearbyDifferent = { ...base, id: "other", providerEventId: "other", title: "Wildfire near Test", category: "wildfire" };
  assert.equal(arePotentialDuplicates(base, duplicate), true);
  assert.equal(arePotentialDuplicates(base, nearbyDifferent), false);
  const merged = mergeDuplicateEvents([base, duplicate, nearbyDifferent]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].severity, 65);
});

test("Provider orchestration reports partial failure without dropping successful providers", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes("earthquake.usgs.gov")) {
      return new Response(
        JSON.stringify({
          features: [
            {
              id: "orchestrated",
              properties: { mag: 5, time: Date.now(), updated: Date.now(), url: "https://earthquake.usgs.gov/earthquakes/eventpage/orchestrated", place: "Test" },
              geometry: { type: "Point", coordinates: [100, 10, 5] },
            },
          ],
        }),
        { status: 200 }
      );
    }
    return new Response("unavailable", { status: 503 });
  };
  try {
    const result = await orchestrateProviders({ now: Date.now(), hours: 168 });
    assert.ok(result.events.length >= 1);
    assert.equal(result.sourceStatus.usgs.ok, true);
    assert.equal(result.sourceStatus.eonet.ok, false);
    assert.equal(result.systemStatus, "partial-data");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Master source registry schema and enums stay valid", () => {
  const validation = validateSourceRegistry();
  assert.deepEqual(validation.errors, []);
  assert.equal(validation.valid, true);
  assert.ok(MASTER_SOURCE_REGISTRY.length >= 80);
  assert.ok(SOURCE_ACCESS_CLASSIFICATIONS.includes("commercial-license"));
  assert.ok(IMPLEMENTATION_STATUSES.includes("authentication-required"));
  assert.ok(SOURCE_QUALITY_TIERS.includes("tier-5-discovery-only"));
  assert.ok(VERIFICATION_STATES.includes("retracted"));
  assert.ok(SOURCE_DOMAINS.includes("maritime"));
});

test("Master source registry protects licensing and implementation state", () => {
  const live = MASTER_SOURCE_REGISTRY.filter((source) => source.status === "live");
  assert.deepEqual(live.map((source) => source.adapterId).sort(), ["cisa-kev", "eonet", "gdacs", "nws-alerts", "official-rss", "statuspage", "usgs"]);
  assert.ok(live.every((source) => source.implemented && !source.legalReviewRequired));
  assert.ok(MASTER_SOURCE_REGISTRY.every((source) => source.accessMode !== "prohibited-or-unclear" || source.status === "disabled"));
  assert.ok(MASTER_SOURCE_REGISTRY.every((source) => source.status !== "link-only" || !source.implemented));
  assert.ok(MASTER_SOURCE_REGISTRY.every((source) => source.status !== "live" || source.commercialUse !== "unknown"));
  assert.ok(MASTER_SOURCE_REGISTRY.every((source) => source.status !== "live" || source.redistribution !== "unknown"));
});

test("Master source registry has attribution, HTTPS URLs, tiers, and domain coverage", () => {
  const ids = new Set();
  const urls = new Set();
  for (const source of MASTER_SOURCE_REGISTRY) {
    assert.ok(source.attribution);
    assert.match(source.sourceUrl, /^https:\/\//);
    assert.ok(source.sourceTier.startsWith("tier-"));
    assert.ok(source.sourceStatusPolicy.includes("surfaced"));
    assert.ok(source.cachePolicy.includes("server-side"));
    assert.ok(source.takedownPolicy.includes("takedown"));
    assert.equal(ids.has(source.id), false, `duplicate id ${source.id}`);
    assert.equal(urls.has(source.sourceUrl), false, `duplicate URL ${source.sourceUrl}`);
    ids.add(source.id);
    urls.add(source.sourceUrl);
    for (const envVar of source.environmentVariables) assert.match(envVar, /^[A-Z][A-Z0-9_]+$/);
  }
  const stats = sourceRegistryStats();
  for (const domain of ["conflict-security", "natural-disaster", "weather", "major-news", "finance-markets", "technology-cyber", "commodity-supply-chain", "infrastructure", "aviation", "maritime", "humanitarian", "positive-development", "health", "geospatial-reference"]) {
    assert.ok(stats.domains[domain] > 0, `${domain} missing`);
  }
  assert.ok(stats.openOrPublic > stats.live);
  assert.ok(stats.licensedOrCredentialed > 0);
  assert.ok(stats.linkOnlyOrDisabled > 0);
});

test("Source Explorer search and filters preserve useful source groups", () => {
  assert.ok(filterSources(undefined, { q: "weather" }).length >= 5);
  assert.ok(filterSources(undefined, { domain: "aviation" }).some((source) => source.name.includes("OpenSky")));
  assert.ok(filterSources(undefined, { domain: "geospatial-reference" }).length >= 1);
  assert.ok(filterSources(undefined, { accessMode: "commercial-license" }).every((source) => source.status === "license-required"));
  assert.ok(filterSources(undefined, { implemented: "true" }).every((source) => source.implemented));
  assert.ok(filterSources(undefined, { official: "true" }).every((source) => source.official));
});

test("Runtime providers map to master source registry entries", () => {
  for (const provider of PROVIDER_SOURCE_REGISTRY.filter((item) => item.implemented)) {
    assert.ok(provider.sourceRegistryId, `${provider.id} needs sourceRegistryId`);
  }
});

test("Controlled RSS provider groups stay disabled until explicitly configured", async () => {
  const previous = globalThis.process.env.SECURITY_RSS_ENABLED;
  delete globalThis.process.env.SECURITY_RSS_ENABLED;
  const result = await fetchOfficialFeedEvents({
    now: Date.parse("2026-06-09T00:00:00Z"),
    provider: { id: "security-rss", name: "Security RSS" },
    feedRegistry: [{ providerId: "security-rss", url: "https://example.com/feed.xml" }],
  });
  assert.equal(result.status, "configuration-required");
  assert.equal(result.requestAttempted, false);
  assert.equal(result.events.length, 0);
  if (previous !== undefined) globalThis.process.env.SECURITY_RSS_ENABLED = previous;
});

test("Official feed groups report degraded with the failed feeds named, and healthy without failures", async () => {
  const originalFetch = globalThis.fetch;
  const feed = (id, name) => ({ id, name, providerId: "official-rss", url: `https://example.gov/${id}.xml`, domain: "technology-cyber", category: "cyber", type: "cyber-advisory", sourceTier: "tier-1-primary-official", verificationState: "primary-confirmed", publicationPolicy: { maxDescriptionChars: 80, allowFullText: false } });
  const item = (id) => `<rss><channel><item><title>Feed ${id}</title><link>https://example.gov/${id}</link><guid>${id}</guid><pubDate>Tue, 09 Jun 2026 00:00:00 GMT</pubDate><description>Official update</description></item></channel></rss>`;
  const load = (registry) => fetchOfficialFeedEvents({ now: Date.parse("2026-06-09T01:00:00Z"), provider: { id: "official-rss", name: "Official RSS" }, feedRegistry: registry });
  try {
    globalThis.fetch = async (url) => String(url).includes("gone") ? new Response("missing", { status: 404 }) : new Response(item("ok"), { status: 200, headers: { "content-type": "application/rss+xml" } });
    const partial = await load([feed("works", "Works Feed"), feed("gone", "Gone Feed")]);
    assert.equal(partial.status, "degraded");
    assert.equal(partial.events.length, 1);
    assert.equal(partial.warnings[0], "1 of 2 feeds unavailable: Gone Feed (HTTP 404).");
    assert.match(partial.warnings.at(-1), /metadata-only observations/);
    const healthy = await load([feed("works", "Works Feed")]);
    assert.equal(healthy.status, undefined);
    assert.equal(healthy.warnings.length, 1);
    assert.match(healthy.warnings[0], /metadata-only observations/);
    await assert.rejects(load([feed("gone", "Gone Feed")]), /Official feeds unavailable/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Coverage chip counts live, partial and down sources once each and keeps switched-off sources out of the label", () => {
  const status = {};
  for (let i = 0; i < 12; i += 1) status[`live-${i}`] = { ok: true, status: "healthy", stale: false };
  for (const id of ["security-rss", "weather-rss", "health-rss", "positive-rss"]) status[id] = { ok: true, status: "degraded", stale: false };
  status.bluesky = { ok: false, status: "unavailable", stale: false };
  for (let i = 0; i < 11; i += 1) status[`off-${i}`] = { ok: false, status: "configuration-required", stale: false };
  const coverage = workspaceCoverage({ apiStatus: "ready", sourceStatus: status });
  assert.equal(coverage.label, "Missing: Bluesky posts");
  assert.equal(coverage.status, "partial");
  assert.match(coverage.detail, /Older or incomplete reports from security news, weather news/);
  assert.match(coverage.detail, /11 switched off or awaiting setup/);
  assert.deepEqual(coverageCounts(Object.values(status)), { live: 12, partial: 4, down: 1, off: 11 });
  // A failed provider still serving cached records is partial, not live and not down.
  assert.deepEqual(coverageCounts([{ ok: false, status: "degraded", stale: true, cached: true }]), { live: 0, partial: 1, down: 0, off: 0 });
  // Switched-off sources alone never make the chip partial and are never counted as live.
  const quiet = workspaceCoverage({ apiStatus: "ready", sourceStatus: { a: { ok: true, status: "healthy" }, b: { ok: false, status: "disabled" } } });
  assert.equal(quiet.label, "1 source answered");
  assert.equal(quiet.status, "available");
  assert.equal(workspaceCoverage({ apiStatus: "ready", sourceStatus: { b: { ok: false, status: "configuration-required" } } }).status, "unknown");
});

test("Provider schedules and request budgets protect upstream services", async () => {
  assert.equal(validateProviderSchedule(PROVIDER_SCHEDULES.reliefweb).valid, true);
  assert.equal(validateProviderSchedule({ providerId: "bad", refreshIntervalMs: 1000, cacheTtlMs: 1000, staleAfterMs: 1000, dailyRequestBudget: 1000 }).valid, false);
  const store = createMemoryRequestBudgetStore();
  const first = await store.recordRequest("test-budget", 2);
  const second = await store.recordRequest("test-budget", 2);
  assert.equal(first.remainingRequests, 1);
  assert.equal(second.status, "exhausted");
  assert.ok(retryAfterMs("60") >= 60000);
});

test("OPTIONS preflights answer 204 with a null body on sources, provider health and changes", async () => {
  // A 204 with a string body is a TypeError in Node and Workers.
  const { createChangesResponse } = await import("../src/api/changes-response.js");
  const routes = [
    ["sources", () => sourcesFunction(new Request("https://x.test/api/sources", { method: "OPTIONS" }))],
    ["provider-health", () => providerHealthFunction(new Request("https://x.test/api/provider-health", { method: "OPTIONS" }))],
    ["changes", () => createChangesResponse(new Request("https://x.test/api/changes", { method: "OPTIONS" }), {})],
  ];
  for (const [name, call] of routes) {
    const response = await call();
    assert.equal(response.status, 204, name);
    assert.equal(response.body, null, name);
  }
});

test("Source API returns JSON envelope, filters, and invalid source warnings", async () => {
  const response = await sourcesFunction(new Request("https://liveworldmap.netlify.app/api/sources?domain=aviation&access=open-api&status=planned"));
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /json/);
  const body = await response.json();
  assert.equal(body.data.registryVersion, "1");
  assert.ok(body.data.statistics.total >= 80);
  assert.ok(body.data.sources.every((source) => source.domain === "aviation" && source.accessMode === "open-api" && source.status === "planned"));

  const invalid = await sourcesFunction(new Request("https://liveworldmap.netlify.app/api/sources?source=does-not-exist"));
  const invalidBody = await invalid.json();
  assert.equal(invalidBody.data.selectedSource, null);
  assert.ok(invalidBody.warnings.some((warning) => warning.includes("Unknown source id")));

  const gdacs = await sourcesFunction(new Request("https://liveworldmap.netlify.app/api/sources?source=gdacs"));
  const gdacsBody = await gdacs.json();
  assert.equal(gdacsBody.data.selectedSource.id, "gdacs-alerts");
  assert.equal(gdacsBody.data.selectedSource.adapterId, "gdacs");
});

test("Country APIs support lookup, filtering, and distribution metadata", async () => {
  const lookup = await countriesFunction(new Request("https://liveworldmap.netlify.app/api/countries?country=UKR"));
  assert.equal(lookup.status, 200);
  const lookupBody = await lookup.json();
  assert.equal(lookupBody.data.iso3, "UKR");

  const missing = await countriesFunction(new Request("https://liveworldmap.netlify.app/api/countries?country=NOPE"));
  assert.equal(missing.status, 404);

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes("earthquake.usgs.gov")) {
      return new Response(JSON.stringify({
        features: [{
          id: "country-risk-api",
          properties: { mag: 5.2, time: Date.now(), updated: Date.now(), url: "https://earthquake.usgs.gov/earthquakes/eventpage/country-risk-api", place: "Japan" },
          geometry: { type: "Point", coordinates: [140, 35, 5] },
        }],
      }), { status: 200 });
    }
    return new Response("unavailable", { status: 503 });
  };
  try {
    const risk = await countryRiskFunction(new Request("https://liveworldmap.netlify.app/api/country-risk?country=JPN"));
    assert.equal(risk.status, 200);
    const body = await risk.json();
    assert.equal(body.data.scores.length, 1);
    assert.equal(body.data.scores[0].iso3, "JPN");
    assert.ok(Array.isArray(body.data.distributionWarnings));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Provider health API returns sanitized diagnostics outside public dashboard", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes("earthquake.usgs.gov")) {
      return new Response(JSON.stringify({
        features: [{
          id: "provider-health-api",
          properties: { mag: 4.9, time: Date.now(), updated: Date.now(), url: "https://earthquake.usgs.gov/earthquakes/eventpage/provider-health-api", place: "Test" },
          geometry: { type: "Point", coordinates: [100, 10, 5] },
        }],
      }), { status: 200 });
    }
    return new Response("unavailable token=should-not-leak", { status: 503 });
  };
  try {
    const response = await providerHealthFunction(new Request("https://liveworldmap.netlify.app/api/provider-health"));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const body = await response.json();
    assert.ok(body.data.providers.length > 0);
    assert.doesNotMatch(JSON.stringify(body), /should-not-leak/);
    assert.ok(body.data.providers.every((provider) => !Object.hasOwn(provider, "rawPayload")));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Moving-object API rejects global requests and reports configuration-required providers", async () => {
  const missing = await movingObjectsFunction(new Request("https://liveworldmap.netlify.app/api/moving-objects?type=aircraft"));
  assert.equal(missing.status, 400);
  const missingBody = await missing.json();
  assert.match(missingBody.warnings.join(" "), /Zoom in|area/i);

  const global = await movingObjectsFunction(new Request("https://liveworldmap.netlify.app/api/moving-objects?type=aircraft&bbox=-90,-180,90,180"));
  assert.equal(global.status, 400);

  const response = await movingObjectsFunction(new Request("https://liveworldmap.netlify.app/api/moving-objects?type=all&bbox=40,-74,41,-73&limit=5"));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.ok(Array.isArray(body.data.data));
  assert.equal(body.data.providerStatus.opensky.status, "configuration-required");
  assert.equal(body.data.providerStatus["global-fishing-watch"].status, "configuration-required");
  assert.equal(body.data.truncated, false);
});

test("Cloudflare Worker rate limits public API routes with JSON 429", async () => {
  resetApiRateLimiterForTests();
  const env = {
    API_RATE_LIMIT_REQUESTS: "2",
    API_RATE_LIMIT_WINDOW_SECONDS: "60",
    ASSETS: { fetch: async () => new Response("asset") },
  };
  const headers = { "cf-connecting-ip": "203.0.113.10" };
  const first = await worker.fetch(new Request("https://worker.test/api/not-real-route", { headers }), env);
  const second = await worker.fetch(new Request("https://worker.test/api/not-real-route", { headers }), env);
  const limited = await worker.fetch(new Request("https://worker.test/api/not-real-route", { headers }), env);
  assert.equal(first.status, 404);
  assert.equal(second.status, 404);
  assert.equal(limited.status, 429);
  assert.match(limited.headers.get("content-type") || "", /json/);
  assert.equal(limited.headers.get("retry-after"), "60");
  const body = await limited.json();
  assert.equal(body.error, "rate-limited");
});

test("Cloudflare Worker rejects oversized API requests before route handling", async () => {
  const response = await worker.fetch(new Request("https://worker.test/api/events", {
    method: "POST",
    headers: {
      "cf-connecting-ip": "203.0.113.11",
      "content-length": "20000",
      "content-type": "application/json",
    },
    body: "{}",
  }), {
    ASSETS: { fetch: async () => new Response("asset") },
  });
  assert.equal(response.status, 413);
  assert.match(response.headers.get("content-type") || "", /json/);
  const body = await response.json();
  assert.equal(body.error, "payload-too-large");
});

test("Netlify compatibility API routes share JSON 429 rate limiting", async () => {
  resetApiRateLimiterForTests();
  const previousLimit = process.env.API_RATE_LIMIT_REQUESTS;
  const previousWindow = process.env.API_RATE_LIMIT_WINDOW_SECONDS;
  process.env.API_RATE_LIMIT_REQUESTS = "1";
  process.env.API_RATE_LIMIT_WINDOW_SECONDS = "60";
  try {
    const headers = { "x-forwarded-for": "203.0.113.20" };
    const first = await sourcesFunction(new Request("https://liveworldmap.netlify.app/api/sources", { headers }));
    const limited = await sourcesFunction(new Request("https://liveworldmap.netlify.app/api/sources", { headers }));
    assert.equal(first.status, 200);
    assert.equal(limited.status, 429);
    assert.match(limited.headers.get("content-type") || "", /json/);
    assert.equal(limited.headers.get("retry-after"), "60");
    const body = await limited.json();
    assert.equal(body.error, "rate-limited");
  } finally {
    if (previousLimit === undefined) delete process.env.API_RATE_LIMIT_REQUESTS;
    else process.env.API_RATE_LIMIT_REQUESTS = previousLimit;
    if (previousWindow === undefined) delete process.env.API_RATE_LIMIT_WINDOW_SECONDS;
    else process.env.API_RATE_LIMIT_WINDOW_SECONDS = previousWindow;
    resetApiRateLimiterForTests();
  }
});

test("Netlify compatibility POST routes reject malformed and oversized JSON", async () => {
  resetApiRateLimiterForTests();
  const malformed = await briefsFunction(new Request("https://liveworldmap.netlify.app/api/briefs", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": "203.0.113.21",
    },
    body: "{",
  }));
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json()).error, "bad-request");

  const oversized = await alertsTestFunction(new Request("https://liveworldmap.netlify.app/api/alerts/test", {
    method: "POST",
    headers: {
      "content-length": "20000",
      "content-type": "application/json",
      "x-forwarded-for": "203.0.113.22",
    },
    body: "{}",
  }));
  assert.equal(oversized.status, 413);
  assert.equal((await oversized.json()).error, "payload-too-large");
});

test("Events API preserves recordKind/domain filters", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes("earthquake.usgs.gov")) {
      return new Response(JSON.stringify({
        features: [{
          id: "api-filtered",
          properties: { mag: 4.8, time: Date.now(), updated: Date.now(), url: "https://earthquake.usgs.gov/earthquakes/eventpage/api-filtered", place: "Test" },
          geometry: { type: "Point", coordinates: [100, 10, 5] },
        }],
      }), { status: 200 });
    }
    return new Response("unavailable", { status: 503 });
  };
  try {
    const response = await eventsFunction(new Request("https://liveworldmap.netlify.app/api/events?recordKind=event&domain=natural-disaster"));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.filters.recordKind, "event");
    assert.ok(body.events.length >= 1);
    assert.ok(body.events.every((event) => event.recordKind === "event" && event.domain === "natural-disaster"));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Events API preserves country filters", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes("earthquake.usgs.gov")) {
      return new Response(JSON.stringify({
        features: [{
          id: "api-country-filtered",
          properties: { mag: 4.8, time: Date.now(), updated: Date.now(), url: "https://earthquake.usgs.gov/earthquakes/eventpage/api-country-filtered", place: "Japan" },
          geometry: { type: "Point", coordinates: [140, 35, 5] },
        }],
      }), { status: 200 });
    }
    return new Response("unavailable", { status: 503 });
  };
  try {
    const response = await eventsFunction(new Request("https://liveworldmap.netlify.app/api/events?country=JPN"));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.filters.country, "JPN");
    assert.ok(body.events.length >= 1);
    assert.ok(body.events.every((event) => countryForEvent(event)?.iso3 === "JPN"));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Events API output survives default Explore frontend filters", async () => {
  const originalFetch = globalThis.fetch;
  const now = Date.now();
  globalThis.fetch = async (url) => {
    if (String(url).includes("earthquake.usgs.gov")) {
      return new Response(JSON.stringify({
        features: [{
          id: "frontend-visible",
          properties: {
            mag: 6.2,
            time: now - 60_000,
            updated: now,
            url: "https://earthquake.usgs.gov/earthquakes/eventpage/frontend-visible",
            place: "10 km S of Test",
          },
          geometry: { type: "Point", coordinates: [140, 35, 5] },
        }],
      }), { status: 200 });
    }
    return new Response("unavailable", { status: 503 });
  };
  try {
    const response = await eventsFunction(new Request("https://liveworldmap.netlify.app/api/events?hours=24"));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.ok(Array.isArray(body.events));
    assert.ok(body.events.length >= 1);
    const events = body.events.map(normalizeEvent).filter((event) => event.geographic === false || (Number.isFinite(event.lat) && Number.isFinite(event.lon)));
    const explore = CONSUMER_PRESETS.explore;
    const filters = {
      domains: new Set(explore.domains),
      categories: new Set(explore.layers),
      severities: severitySetFromMinimum(SEVERITIES, explore.minimumSeverity),
      recordKinds: new Set(explore.recordKinds),
      query: "",
    };
    const visible = filteredEvents(events, filters, explore.timeWindow, "highest-severity");
    assert.ok(visible.length >= 1, "at least one API event should render under default Explore filters");
    assert.equal(visible[0].domain, "natural-disaster");
    assert.equal(visible[0].category, "earthquake");
    assert.ok(Number.isFinite(visible[0].lat));
    assert.ok(Number.isFinite(visible[0].lon));
    assert.doesNotMatch(sourceStatusText(body), /waiting/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Source Explorer markup supports routing, fallback state, and escaping-safe controls", () => {
  const html = fs.readFileSync(new URL("../source-explorer.html", import.meta.url), "utf8");
  const app = fs.readFileSync(new URL("../src/source-explorer-app.js", import.meta.url), "utf8");
  const netlifyConfig = fs.readFileSync(new URL("../netlify.toml", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(netlifyConfig, /from = "\/api\/sources"[\s\S]*to = "\/\.netlify\/functions\/sources"/);
  assert.match(netlifyConfig, /from = "\/sources"[\s\S]*to = "\/source-explorer\.html"/);
  assert.match(html, /role="listbox"/);
  assert.match(html, /id="sourceExplorerStatus"/);
  assert.match(html, /id="sourceRetry"/);
  assert.match(app, /popstate/);
  assert.match(app, /encodeURIComponent|URLSearchParams/);
  assert.match(app, /escapeHtml/);
  assert.match(app, /local source registry fallback/i);
});

test("Taxonomy maps provider categories and preserves unknowns safely", () => {
  assert.ok(TAXONOMY_REGISTRY.length > 40);
  assert.equal(classifyEvent({ category: "earthquake" }).domain, "natural-disaster");
  assert.equal(classifyEvent({ category: "storm" }).domain, "weather");
  assert.equal(classifyEvent({ category: "very-strange-provider-value" }).domain, "other");
  assert.ok(domainOptions().some((domain) => domain.id === "technology-cyber"));
});

test("Sort modes preserve time-field meaning and stable tie-breaking", () => {
  const events = [
    { id: "b", occurredAt: 1000, firstReportedAt: 5000, updatedAt: 2000, severityScore: 20, confidence: 50, country: "Zulu" },
    { id: "a", occurredAt: 3000, firstReportedAt: 1000, updatedAt: 4000, severityScore: 90, confidence: 80, country: "Alpha" },
  ];
  assert.equal(sortEvents(events, "newest-occurred")[0].id, "a");
  assert.equal(sortEvents(events, "newest-reported")[0].id, "b");
  assert.equal(sortEvents(events, "recently-updated")[0].id, "a");
  assert.equal(sortEvents(events, "country")[0].id, "a");
});

test("Grouping builds collapsible feed groups with stats", () => {
  const groups = groupEvents([
    { id: "1", domain: "natural-disaster", domainLabel: "Natural Disasters", severity: "high", updatedAt: Date.now(), provider: "usgs" },
    { id: "2", domain: "weather", domainLabel: "Weather", severity: "low", updatedAt: Date.now(), provider: "eonet" },
  ], "domain", { eonet: { ok: false } });
  assert.equal(groups.length, 2);
  assert.equal(groups.find((group) => group.id === "weather").stats.providerWarning, true);
});

test("Quality dimensions remain separate", () => {
  const quality = computeQualityDimensions({ severityScore: 80, confidence: 66, updatedAt: Date.now(), independentSourceCount: 2, verificationStatus: "Provider reviewed" });
  assert.equal(quality.severity, 80);
  assert.equal(quality.confidence, 66);
  assert.equal(quality.impactScore, null);
  assert.ok(quality.attentionScore >= 0 && quality.attentionScore <= 100);
  assert.equal(normalizeVerificationStatus("Provider reviewed"), "primary-confirmed");
});

test("Provider health state conversion is explicit", () => {
  assert.equal(providerState({ ok: true, status: "healthy" }), "operational");
  assert.equal(providerState({ ok: true, stale: true }), "stale");
  assert.equal(providerState({ ok: false, message: "Rate limit" }), "rate-limited");
  assert.equal(providerState({ ok: false, message: "Authentication required" }), "authentication-required");
});

test("Incident clustering prefers strong matches", () => {
  const base = { id: "1", title: "Earthquake near Tokyo", type: "earthquake", domain: "natural-disaster", lat: 35, lon: 140, occurredAt: Date.now(), updatedAt: Date.now(), provider: "usgs", country: "Japan" };
  const related = { ...base, id: "2", title: "Tokyo earthquake update", lat: 35.1, lon: 140.1 };
  const unrelated = { ...base, id: "3", title: "Wildfire in Canada", type: "wildfire", lat: 60, lon: -110, country: "Canada" };
  assert.equal(shouldCluster(base, related), true);
  assert.equal(shouldCluster(base, unrelated), false);
  assert.equal(buildIncidents([base, related, unrelated]).length, 2);
});

test("Saved view serialization captures shareable feed state", () => {
  const view = serializeView(
    { dashboard: "primary", sort: "recently-updated", groupBy: "domain", cardMode: "compact", hours: 168 },
    { domains: new Set(["natural-disaster"]), categories: new Set(["earthquake"]), severities: new Set(["high"]), query: "japan" },
    "Japan hazards"
  );
  assert.equal(view.name, "Japan hazards");
  assert.deepEqual(view.domains, ["natural-disaster"]);
  assert.equal(view.query, "japan");
});

function netlifyCspRules() {
  const netlifyConfig = fs.readFileSync(new URL("../netlify.toml", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  return [...netlifyConfig.matchAll(/\[\[headers\]\]\n\s*for = "([^"]+)"\n\s*\[headers\.values\]\n((?:\s*[A-Za-z-]+ = "[^"]*"\n?)+)/g)]
    .map(([, path, body]) => ({ path, csp: body.match(/Content-Security-Policy = "([^"]+)"/)?.[1] || null }));
}

test("CSP is explicit and production assets are same-origin", () => {
  const rules = netlifyCspRules();
  const byPath = new Map(rules.map((rule) => [rule.path, rule.csp]));
  const csp = byPath.get("/") || "";
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(csp, /script-src 'self' 'wasm-unsafe-eval'/);
  assert.doesNotMatch(csp, /(?<!wasm-)unsafe-eval/);
  assert.doesNotMatch(csp, /\*/);
  assert.doesNotMatch(csp, /unpkg\.com/);
  // The catch-all rule carries no CSP, so no response gets two policies.
  assert.ok(byPath.has("/*"));
  assert.equal(byPath.get("/*"), null);
  for (const page of ["/index.html", "/about.html", "/countries", "/countries.html", "/diagnostics", "/diagnostics.html", "/sources", "/source-explorer.html", "/404.html", "/vendor/*"]) {
    assert.equal(byPath.get(page), csp, `${page} uses the strict policy`);
  }
  assert.doesNotMatch(html, /unpkg\.com/);
  assert.match(html, /vendor\/leaflet\/leaflet\.js/);
  assert.match(html, /vendor\/leaflet-markercluster\/leaflet\.markercluster\.js/);
});

test("Only the globe page CSP adds unsafe-eval, otherwise matching the strict policy", () => {
  const rules = netlifyCspRules();
  const strict = rules.find((rule) => rule.path === "/").csp;
  const loose = rules.filter((rule) => rule.csp && /(?<!wasm-)unsafe-eval/.test(rule.csp)).map((rule) => rule.path).sort();
  assert.deepEqual(loose, ["/globe", "/globe.html"]);
  for (const path of loose) {
    const csp = rules.find((rule) => rule.path === path).csp;
    assert.equal(csp.replace("'unsafe-eval' ", ""), strict);
  }
});

test("globe.html is generated from index.html and marked as the globe page", async () => {
  const { buildGlobePage } = await import("../scripts/build-globe-page.mjs");
  const index = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const globe = fs.readFileSync(new URL("../globe.html", import.meta.url), "utf8");
  assert.equal(globe, buildGlobePage(index), "run node scripts/build-globe-page.mjs");
  assert.match(globe, /<meta name="live-map-page" content="globe" \/>/);
  assert.doesNotMatch(index, /live-map-page/);
});

test("Globe page generator keeps the input's line endings", async () => {
  const { buildGlobePage } = await import("../scripts/build-globe-page.mjs");
  const index = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const lf = buildGlobePage(index);
  assert.doesNotMatch(lf, /\r/, "LF input stays LF");
  const crlf = buildGlobePage(index.replace(/\n/g, "\r\n"));
  assert.doesNotMatch(crlf, /[^\r]\n/, "CRLF input gets no bare LF");
  assert.equal(crlf, lf.replace(/\n/g, "\r\n"));
});

test("Globe page link keeps the current view state", async () => {
  const { globePageHref, isGlobePage } = await import("../src/map/globe-controller.js");
  assert.equal(globePageHref({ search: "?lat=10&mapMode=2d", hash: "#e1" }), "/globe.html?lat=10&mapMode=3d#e1");
  assert.equal(globePageHref({ search: "", hash: "" }), "/globe.html?mapMode=3d");
  assert.equal(isGlobePage(null), false);
  assert.equal(globePageHref({ search: "?mapMode=2d", hash: "" }, "auto"), "/globe.html?mapMode=auto");
});

test("Main page opens in 2D and reserves globe routing for explicit 3D", async () => {
  const { needsGlobePage } = await import("../src/map/globe-controller.js");
  const globeDoc = { querySelector: () => ({ getAttribute: () => "globe" }) };
  const mainDoc = { querySelector: () => null };
  assert.equal(needsGlobePage("3d", mainDoc), true);
  assert.equal(needsGlobePage("auto", mainDoc), false);
  assert.equal(needsGlobePage("2d", mainDoc), false);
  assert.equal(needsGlobePage("3d", globeDoc), false);
  const index = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const globe = fs.readFileSync(new URL("../globe.html", import.meta.url), "utf8");
  assert.match(index, /<option value="2d" selected>2D map<\/option>/);
  assert.match(globe, /<option value="3d" selected>3D globe<\/option>/);
});

test("Netlify events and changes functions both pass the environment", () => {
  // Without env, LIVE_MAP_STORED_USGS is never read on Netlify and /api/events
  // ignores stored observations while /api/changes uses them.
  for (const name of ["events", "changes"]) {
    const source = fs.readFileSync(new URL(`../netlify/functions/${name}.mjs`, import.meta.url), "utf8");
    assert.match(source, /\{ env: process\.env \}/, `${name}.mjs passes process.env`);
  }
});

test("Vendored Natural Earth borders parse and stay small", async () => {
  const { borderLines, NATURAL_EARTH_BORDERS_URL } = await import("../src/map/globe-style.js");
  const file = new URL(`../${NATURAL_EARTH_BORDERS_URL.replace(/^\.\//, "")}`, import.meta.url);
  assert.ok(fs.statSync(file).size < 80_000);
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.match(data.license, /Public domain/);
  assert.ok(borderLines(data).length > 300);
});

test("Repository browser code does not use eval-like patterns", () => {
  const files = ["app.js", "src/app-controller.js", "src/map/map-controller.js", "src/events/event-normalizer.js"];
  const combined = files.map((file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8")).join("\n");
  assert.doesNotMatch(combined, /eval\s*\(|new Function\s*\(|setTimeout\s*\(\s*["']|setInterval\s*\(\s*["']/);
});

test("Layout CSS declares stable map and independently scrolling panels", () => {
  const css = fs.readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(css, /\.app-shell\{position:fixed;inset:0;height:100dvh/);
  assert.match(css, /grid-template-areas:"top top top" "side map events"/);
  assert.match(css, /\.left-panel\{overflow-y:auto/);
  assert.match(css, /\.right-panel\{overflow:hidden/);
  assert.match(css, /\.map-stage #map,.globe-stage\{grid-area:1\/1;min-width:0;min-height:360px/);
  assert.match(css, /\.globe-stage\[hidden\]\{display:none!important\}/);
});

test("Detailed diagnostics are separated from the public dashboard", () => {
  const index = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const diagnostics = fs.readFileSync(new URL("../diagnostics.html", import.meta.url), "utf8");
  assert.doesNotMatch(index, /providerHealthPanel/);
  assert.match(index, /publicDataStatus/);
  assert.match(diagnostics, /noindex,\s*nofollow/);
  assert.match(diagnostics, /diagnostics-app\.js/);
});

test("Consumer shell exposes simple navigation, tools, onboarding, and drawers", () => {
  const index = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const css = fs.readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(index, />Watch</);
  assert.match(index, />Passages</);
  assert.match(index, />Open reports</);
  assert.match(index, /Countries/);
  assert.match(index, /Diagnostics/);
  assert.match(index, /id="toolsMenu"/);
  assert.match(index, /id="globalSearch"/);
  assert.match(index, /id="onboardingDialog"/);
  assert.match(index, /id="filterDrawer"/);
  assert.match(index, /id="eventDrawer"/);
  assert.match(index, /Transport &amp; context|Transport & context/);
  assert.match(index, /Positions require configured, authorized sources/);
  assert.match(css, /\.drawer-left/);
  assert.match(css, /\.drawer-right/);
  assert.match(css, /\.standard-mode \.advanced-only/);
  assert.match(css, /46dvh/);
});

test("Consumer presets define safe default and tracking views", () => {
  assert.deepEqual(CONSUMER_PRESETS.explore.recordKinds, ["event"]);
  assert.equal(CONSUMER_PRESETS.explore.timeWindow, 24);
  assert.equal(CONSUMER_PRESETS.explore.aviationEnabled, false);
  assert.equal(CONSUMER_PRESETS.flights.aviationEnabled, true);
  assert.equal(CONSUMER_PRESETS.ships.maritimeEnabled, true);
  assert.ok(severitySetFromMinimum(SEVERITIES, "high").has("critical"));
  assert.equal(severitySetFromMinimum(SEVERITIES, "high").has("low"), false);
});

test("Global search covers countries, airports, ports, events, objects, and sources locally", () => {
  const results = buildGlobalSearchResults("JFK", [], []);
  assert.ok(results.some((item) => item.type === "Airports" && item.payload.icao === "KJFK"));
  assert.ok(buildGlobalSearchResults("Ukraine", [], []).some((item) => item.type === "Countries" && item.payload.iso3 === "UKR"));
  assert.ok(buildGlobalSearchResults("Rotterdam", [], []).some((item) => item.type === "Ports"));
  assert.ok(buildGlobalSearchResults("OpenSky", [], []).some((item) => item.type === "Sources"));
  assert.ok(buildGlobalSearchResults("TEST123", [], [{ objectType: "aircraft", displayName: "TEST123", identifiers: { icao24: "abc123" }, providerId: "opensky" }]).some((item) => item.type === "Aircraft"));
});

test("NWS severity and polygon normalization map to weather taxonomy", () => {
  const feature = {
    id: "https://api.weather.gov/alerts/urn:oid:test",
    geometry: { type: "Polygon", coordinates: [[[-90, 40], [-89, 40], [-89, 41], [-90, 41], [-90, 40]]] },
    properties: {
      id: "urn:oid:test",
      event: "Severe Thunderstorm Warning",
      headline: "Severe Thunderstorm Warning issued",
      description: "Strong storms are occurring.",
      instruction: "Move indoors.",
      severity: "Severe",
      urgency: "Immediate",
      certainty: "Observed",
      areaDesc: "Test County",
      sent: "2026-06-08T00:00:00Z",
      effective: "2026-06-08T00:00:00Z",
      onset: "2026-06-08T00:10:00Z",
      expires: "2026-06-08T02:00:00Z",
      web: "https://api.weather.gov/alerts/urn:oid:test",
      senderName: "NWS Test Office",
    },
  };
  assert.ok(nwsSeverityScore(feature.properties) > 80);
  const point = representativeNwsPoint(feature.geometry);
  assert.ok(point.latitude >= 40 && point.latitude <= 41);
  const result = normalizeNwsAlert(feature, new Date("2026-06-08T00:30:00Z"));
  assert.ok(result.event);
  assert.equal(result.event.provider, "nws-alerts");
  assert.equal(result.event.domain, "weather");
  assert.equal(result.event.category, "storm");
  assert.equal(result.event.type, "severe-thunderstorm");
  assert.equal(result.event.geometry.type, "Polygon");
});

test("NWS alerts without geometry use labeled coverage fallback", () => {
  const result = normalizeNwsAlert({
    properties: {
      id: "no-geometry",
      event: "Heat Advisory",
      headline: "Heat Advisory",
      severity: "Moderate",
      urgency: "Expected",
      certainty: "Likely",
      sent: "2026-06-08T00:00:00Z",
      web: "https://api.weather.gov/alerts/no-geometry",
    },
  }, new Date("2026-06-08T00:30:00Z"));
  assert.ok(result.event);
  assert.equal(result.event.domain, "weather");
  assert.match(result.event.metadata.coordinateMethod, /fallback/);
});

test("CISA KEV normalization creates safe non-geographic cyber events", () => {
  const result = normalizeCisaKevItem({
    cveID: "CVE-2026-0001",
    vendorProject: "Example",
    product: "Example Product",
    vulnerabilityName: "Example Product Vulnerability",
    dateAdded: "2026-06-09",
    shortDescription: "A vulnerability is known to be exploited.",
    requiredAction: "Apply vendor mitigation.",
    dueDate: "2026-06-30",
    knownRansomwareCampaignUse: "Known",
    notes: "https://nvd.nist.gov/vuln/detail/CVE-2026-0001",
    cwes: ["CWE-79"],
  }, new Date("2026-06-09T00:00:00Z"));
  assert.ok(result.event);
  assert.equal(result.event.provider, "cisa-kev");
  assert.equal(result.event.geographic, false);
  assert.equal(result.event.domain, "technology-cyber");
  assert.equal(result.event.metadata.knownRansomwareCampaignUse, "Known");
  assert.doesNotMatch(result.event.description, /exploit code|proof of concept/i);
});

test("NVD normalization enriches CVEs without map coordinates", () => {
  const result = normalizeNvdCve({
    cve: {
      id: "CVE-2026-0002",
      published: "2026-06-01T00:00:00.000",
      lastModified: "2026-06-08T00:00:00.000",
      vulnStatus: "Analyzed",
      descriptions: [{ lang: "en", value: "Example vulnerability description." }],
      metrics: { cvssMetricV31: [{ cvssData: { baseScore: 9.8 } }] },
    },
  }, new Date("2026-06-09T00:00:00Z"));
  assert.ok(result.event);
  assert.equal(result.event.provider, "nvd");
  assert.equal(result.event.geographic, false);
  assert.equal(result.event.metadata.cvss, 9.8);
});

test("ReliefWeb stays configuration-required without appname and limits report bodies", async () => {
  const previous = globalThis.process.env.RELIEFWEB_APPNAME;
  delete globalThis.process.env.RELIEFWEB_APPNAME;
  const status = await fetchReliefWebEvents({ now: Date.now(), hours: 72 });
  assert.equal(status.status, "configuration-required");
  assert.equal(status.events.length, 0);
  if (previous !== undefined) globalThis.process.env.RELIEFWEB_APPNAME = previous;

  const longBody = "Sensitive report body. ".repeat(200);
  const result = normalizeReliefWebRecord({
    id: "12345",
    fields: {
      title: "Displacement update in Sudan",
      body: longBody,
      date: { created: "2026-06-08T00:00:00Z", changed: "2026-06-09T00:00:00Z" },
      url: "https://reliefweb.int/report/sudan/example",
      source: [{ name: "Example NGO" }],
      country: [{ name: "Sudan", iso3: "SDN" }],
      theme: [{ name: "Protection and Human Rights" }],
    },
  }, new Date("2026-06-09T00:00:00Z"));
  assert.ok(result.event);
  assert.equal(result.event.domain, "humanitarian");
  assert.equal(result.event.metadata.coordinateMethod, "country-centroid");
  assert.equal(result.event.metadata.copyrightPolicy, "metadata-and-limited-excerpt-only");
  assert.ok(result.event.description.length <= 420);
  assert.notEqual(result.event.description, longBody);
});

test("SEC EDGAR classifies material filings without inventing geography", async () => {
  assert.equal(compliantSecContact("ops@example.com"), true);
  assert.equal(compliantSecContact("not-an-email"), false);
  assert.equal(classifySecFiling({ form: "8-K", items: "Item 1.05" }).eventType, "cybersecurity-disclosure");
  assert.equal(classifySecFiling({ form: "8-K", items: "Item 5.02" }).eventType, "executive-change");
  assert.equal(classifySecFiling({ form: "8-K", items: "Item 2.01" }).eventType, "acquisition-disposition");
  assert.equal(classifySecFiling({ form: "8-K", items: "Item 4.02" }).eventType, "non-reliance-restatement");
  const result = normalizeSecFiling(
    { form: "8-K", items: "Item 1.05", accessionNumber: "0000320193-26-000001", filingDate: "2026-06-08", reportDate: "2026-06-07", primaryDocument: "aapl-20260608.htm" },
    { cik: "0000320193", companyName: "Apple Inc.", tickerSymbols: ["AAPL", "AAPL.MX"], exchange: "XNAS" },
    new Date("2026-06-09T00:00:00Z")
  );
  assert.ok(result.event);
  assert.equal(result.event.geographic, false);
  assert.equal(result.event.domain, "finance-markets");
  assert.equal(result.event.type, "cybersecurity-disclosure");
  assert.equal(result.event.metadata.accessionNumber, "0000320193-26-000001");
  assert.match(result.event.metadata.primaryDocumentUrl, /aapl-20260608\.htm$/);
  assert.ok(result.event.metadata.companyIdentity.tickerSymbols.includes("AAPL.MX"));
  assert.equal(normalizeSecFiling({ form: "S-8", accessionNumber: "x" }, { cik: "1", companyName: "X" }).event, null);
});

test("Company identity prefers CIK and does not merge on similar names alone", () => {
  const a = createCompanyIdentity({ cik: "0000320193", legalName: "Apple Inc.", tickerSymbols: ["AAPL"] });
  const b = createCompanyIdentity({ cik: "0320193", legalName: "Apple Incorporated", tickerSymbols: ["AAPL.MX"] });
  const c = createCompanyIdentity({ legalName: "Apple Holdings" });
  assert.equal(a.id, "cik:320193");
  assert.equal(sameCompany(a, b), true);
  assert.equal(sameCompany(a, c), false);
});

test("FRED observations distinguish unchanged, revised, and material records", async () => {
  const series = { id: "FEDFUNDS", releaseId: "18", releaseName: "H.15 Selected Interest Rates", materialChange: 0.25 };
  const latest = { date: "2026-05-01", value: "5.50", realtime_start: "2026-06-01", realtime_end: "2026-06-01" };
  const previous = { date: "2026-04-01", value: "5.00", realtime_start: "2026-05-01", realtime_end: "2026-05-01" };
  const classification = classifyFredObservation(series, latest, previous, { title: "Federal Funds Effective Rate", units: "Percent" });
  assert.equal(classification.eventType, "macro-threshold-crossing");
  const normalized = normalizeFredObservation(series, latest, previous, { title: "Federal Funds Effective Rate", units: "Percent" }, new Date("2026-06-09T00:00:00Z"));
  assert.ok(normalized.event);
  assert.equal(normalized.event.geographic, false);
  assert.equal(normalized.observation.recordKind, "observation");
  const unchanged = normalizeFredObservation(series, { ...latest, value: "5.01" }, previous, {}, new Date("2026-06-09T00:00:00Z"));
  assert.equal(unchanged.event, null);
  const missing = normalizeFredObservation(series, { ...latest, value: "." }, previous, {}, new Date("2026-06-09T00:00:00Z"));
  assert.equal(missing.observation.value, null);
  const previousKey = globalThis.process.env.FRED_API_KEY;
  delete globalThis.process.env.FRED_API_KEY;
  const status = await fetchFredEvents({ now: Date.now() });
  assert.equal(status.status, "configuration-required");
  if (previousKey !== undefined) globalThis.process.env.FRED_API_KEY = previousKey;
});

test("EIA records create commodity signals only for configured thresholds", async () => {
  const dataset = { id: "weekly-crude-stocks", route: "petroleum/stoc/wstk/data", seriesId: "WCESTUS1", commodity: "crude-oil", type: "inventory-release", units: "thousand barrels", materialChange: 5000 };
  const latest = { period: "2026-06-05", value: "455000", series: "WCESTUS1", units: "thousand barrels", updated: "2026-06-06T14:00:00Z" };
  const previous = { period: "2026-05-29", value: "448500", series: "WCESTUS1", units: "thousand barrels", updated: "2026-05-30T14:00:00Z" };
  const signal = classifyEiaRecord(dataset, latest, previous);
  assert.equal(signal.type, "inventory-release");
  assert.ok(signal.material);
  const normalized = normalizeEiaRecord(dataset, latest, previous, new Date("2026-06-09T00:00:00Z"));
  assert.ok(normalized.event);
  assert.equal(normalized.event.domain, "commodity-supply-chain");
  assert.equal(normalized.event.geographic, false);
  assert.equal(normalized.observation.recordKind, "observation");
  const unchanged = normalizeEiaRecord(dataset, { ...latest, value: "448750", updated: previous.updated }, previous, new Date("2026-06-09T00:00:00Z"));
  assert.equal(unchanged.event, null);
  const previousKey = globalThis.process.env.EIA_API_KEY;
  delete globalThis.process.env.EIA_API_KEY;
  const status = await fetchEiaEvents({ now: Date.now() });
  assert.equal(status.status, "configuration-required");
  if (previousKey !== undefined) globalThis.process.env.EIA_API_KEY = previousKey;
});

test("Provider state remembers the last values, cache entries and locks", async () => {
  const store = createMemoryProviderStateStore();
  await store.update("fred", "DGS10", { lastObservationValue: 4.2 });
  await store.update("fred", "DGS10", { lastObservationDate: "2026-12-24" });
  const state = await store.get("fred", "DGS10");
  assert.deepEqual([state.lastObservationValue, state.lastObservationDate], [4.2, "2026-12-24"]);
  await store.setCacheEntry("gdelt", "query-pack", [{ id: "lead" }], { fresh: true });
  assert.equal((await store.getCacheEntry("gdelt", "query-pack")).payload[0].id, "lead");
  const lock = await store.acquireLock("official-rss", "refresh", 5000);
  assert.equal(lock.acquired, true);
  assert.equal((await store.acquireLock("official-rss", "refresh", 5000)).acquired, false);
  assert.equal(await store.releaseLock("official-rss", "refresh", lock.token), true);
});

test("GDELT discovery leads stay unverified and non-geographic", () => {
  const result = normalizeGdeltArticle({
    title: "Major port disruption reported",
    url: "https://example.com/news/port?utm_source=test",
    seendate: "2026-06-09T00:00:00Z",
    domain: "example.com",
    language: "English",
  }, { id: "supply-chain", domain: "commodity-supply-chain", category: "commodity", type: "shipping-disruption" }, new Date("2026-06-09T01:00:00Z"));
  assert.ok(result.event);
  assert.equal(result.event.recordKind, "discovery-lead");
  assert.equal(result.event.geographic, false);
  assert.equal(result.event.metadata.verificationStatus, "unverified");
  assert.equal(result.event.publicationPolicy.allowFullText, false);
});

test("Source observations retain bounded metadata and canonicalize tracking URLs", () => {
  const observation = createSourceObservation({ provider: "test", url: "https://news.example/item?utm_source=x&id=1", title: "A report", excerpt: "x".repeat(800), sourceOrganizationId: "News Example", publishedAt: "2026-06-09T00:00:00Z" });
  assert.equal(canonicalizeObservationUrl(observation.url), "https://news.example/item?id=1");
  assert.equal(observation.excerpt.length, 360);
  assert.equal(validateSourceObservation(observation).valid, true);
});

test("Storylines keep source independence and trend separate from verification", () => {
  const observations = [
    createSourceObservation({ provider: "a", url: "https://a.example/a", title: "Port disruption reported", sourceOrganizationId: "a", publishedAt: "2026-06-09T00:00:00Z" }),
    createSourceObservation({ provider: "b", url: "https://b.example/a", title: "Port disruption reported", sourceOrganizationId: "b", publishedAt: "2026-06-09T01:00:00Z" }),
    createSourceObservation({ provider: "c", url: "https://a.example/a?utm_source=c", title: "Port disruption reported", sourceOrganizationId: "a", publishedAt: "2026-06-09T02:00:00Z" }),
  ];
  assert.equal(sourceIndependence(observations[0], observations[2]).independent, false);
  assert.equal(independentObservationCount(observations), 2);
  const storylines = buildStorylines(observations, { now: Date.parse("2026-06-09T03:00:00Z") });
  assert.equal(storylines[0].verification.state, "corroborated");
  assert.equal(storylines[0].trend.state, "normal");
});

test("Open signal normalizers preserve metadata-only social boundaries", () => {
  const observation = normalizeOpenSignal({ id: "1", url: "https://news.ycombinator.com/item?id=1", title: "Signal", by: "author", score: 12, created_at: "2026-06-09T00:00:00Z" }, { id: "hacker-news", name: "Hacker News", observationType: "forum", sourceTier: "tier-5-discovery-only" });
  assert.equal(observation.observationType, "forum");
  assert.equal(observation.rawRetention, "none");
  assert.equal(observation.verificationState, "unverified");
});

test("Official RSS redirects remain inside the configured feed origin", runRssRedirectRegressionTests);
test("Official RSS bodies enforce byte limits before buffering", runRssBodyRegressionTests);

test("Official feed parsing strips unsafe markup and rejects local feed URLs", () => {
  const items = parseFeedItems(`<?xml version="1.0"?><rss><channel><item><title><![CDATA[Test alert]]></title><link>https://example.gov/a</link><pubDate>Tue, 09 Jun 2026 00:00:00 GMT</pubDate><description><![CDATA[<script>x</script><b>Official</b> update]]></description></item></channel></rss>`);
  assert.equal(items.length, 1);
  const result = normalizeFeedItem(items[0], {
    id: "test-feed",
    providerId: "official-rss",
    name: "Test Feed",
    domain: "technology-cyber",
    category: "cyber",
    type: "cyber-advisory",
    sourceTier: "tier-1-primary-official",
    verificationState: "primary-confirmed",
    publicationPolicy: { maxDescriptionChars: 80, allowFullText: false },
  }, new Date("2026-06-09T01:00:00Z"));
  assert.ok(result.event);
  assert.equal(result.event.recordKind, "discovery-lead");
  assert.doesNotMatch(result.event.description, /script|<b>/i);
  assert.throws(() => assertSafeFetchUrl("http://127.0.0.1/feed.xml"), /Blocked/);
});

test("Statuspage incidents normalize only active user-impacting events", () => {
  const page = { id: "github-status", name: "GitHub Status", domain: "technology-cyber", category: "infrastructure", type: "service-outage", homepageUrl: "https://www.githubstatus.com/" };
  const active = normalizeStatuspageIncident({
    id: "abc",
    name: "Actions degraded",
    status: "investigating",
    impact: "major",
    created_at: "2026-06-09T00:00:00Z",
    updated_at: "2026-06-09T00:10:00Z",
    shortlink: "https://stspg.io/test",
    incident_updates: [{ body: "We are investigating delays." }],
  }, page, new Date("2026-06-09T01:00:00Z"));
  assert.ok(active.event);
  assert.equal(active.event.verification.state, "primary-confirmed");
  assert.equal(normalizeStatuspageIncident({ id: "resolved", name: "Resolved", status: "resolved", impact: "major" }, page).event, null);
});

test("RIPEstat observations become events only on conservative anomaly rules", () => {
  const anomaly = normalizeRipestatObservation("AS64496", { data: { visibility: 12 }, time: "2026-06-09T00:00:00Z" }, new Date("2026-06-09T01:00:00Z"));
  assert.ok(anomaly.event);
  assert.equal(anomaly.event.domain, "infrastructure");
  assert.equal(anomaly.event.metadata.verificationStatus, "observed");
  const normal = normalizeRipestatObservation("AS64496", { data: { visibility: 90 }, time: "2026-06-09T00:00:00Z" }, new Date("2026-06-09T01:00:00Z"));
  assert.equal(normal.event, null);
  assert.equal(normal.observation.recordKind, "observation");
});

test("Moving-object schema validates bounded viewport and public object shape", () => {
  assert.equal(validateBbox("0,0,10,10").valid, true);
  assert.equal(validateBbox("-90,-180,90,180").valid, false);
  assert.equal(validateBbox("10,170,20,-170").valid, true);
  const result = normalizeMovingObject({
    objectType: "aircraft",
    providerId: "opensky",
    latitude: 40,
    longitude: -73,
    identifiers: { icao24: "abc123", callsign: "TEST123" },
    observedAt: Date.now() - 700000,
    sourceName: "OpenSky Network",
    sourceUrl: "https://opensky-network.org/",
  });
  assert.ok(result.object);
  assert.equal(result.object.id, "aircraft:abc123");
  assert.equal(result.object.stale, true);
  assert.equal(normalizeMovingObject({ objectType: "aircraft", latitude: 999, longitude: 0 }).object, null);
});

test("OpenSky normalization and configuration boundary are safe", async () => {
  const now = Date.parse("2026-06-09T00:00:00Z");
  const normalized = normalizeOpenSkyState(["abc123", "TEST123 ", "United States", now / 1000 - 20, now / 1000 - 10, -73.8, 40.6, 1000, false, 230, 85, 1, null, 1200, null, false, 0, 3], now);
  assert.ok(normalized.object);
  assert.equal(normalized.object.objectType, "aircraft");
  assert.equal(normalized.object.identifiers.callsign, "TEST123");
  assert.equal(normalized.object.status, "airborne");

  const previousEnabled = globalThis.process.env.OPENSKY_ENABLED;
  const previousId = globalThis.process.env.OPENSKY_CLIENT_ID;
  const previousSecret = globalThis.process.env.OPENSKY_CLIENT_SECRET;
  delete globalThis.process.env.OPENSKY_ENABLED;
  delete globalThis.process.env.OPENSKY_CLIENT_ID;
  delete globalThis.process.env.OPENSKY_CLIENT_SECRET;
  const result = await fetchOpenSkyAircraft({ bbox: { south: 40, west: -74, north: 41, east: -73 }, limit: 10, now });
  assert.equal(result.status.status, "configuration-required");
  assert.equal(result.objects.length, 0);
  await assert.rejects(() => openskyAccessToken(async () => new Response("{}")), /not configured/i);
  if (previousEnabled !== undefined) globalThis.process.env.OPENSKY_ENABLED = previousEnabled;
  if (previousId !== undefined) globalThis.process.env.OPENSKY_CLIENT_ID = previousId;
  if (previousSecret !== undefined) globalThis.process.env.OPENSKY_CLIENT_SECRET = previousSecret;
});

test("Global Fishing Watch vessel boundary normalizes but stays configuration-required", async () => {
  const vessel = normalizeGfwVessel({ mmsi: "123456789", vesselName: "Test Vessel", lat: 1.2, lon: 103.8, speed: 8, course: 90, timestamp: "2026-06-09T00:00:00Z", destination: "SGSIN" }, Date.parse("2026-06-09T00:05:00Z"));
  assert.ok(vessel.object);
  assert.equal(vessel.object.objectType, "vessel");
  assert.equal(vessel.object.identifiers.mmsi, "123456789");
  assert.equal(vessel.object.providerMetadata.public.destination, "SGSIN");
  assert.equal(normalizeGfwVessel({ lat: 1, lon: 2 }).object, null);
  const previousEnabled = globalThis.process.env.GFW_ENABLED;
  const previousToken = globalThis.process.env.GFW_API_TOKEN;
  delete globalThis.process.env.GFW_ENABLED;
  delete globalThis.process.env.GFW_API_TOKEN;
  const result = await fetchGfwVessels();
  assert.equal(result.status.status, "configuration-required");
  assert.equal(result.objects.length, 0);
  if (previousEnabled !== undefined) globalThis.process.env.GFW_ENABLED = previousEnabled;
  if (previousToken !== undefined) globalThis.process.env.GFW_API_TOKEN = previousToken;
});

test("Non-geographic normalized events remain valid", () => {
  const result = createNormalizedEvent({
    provider: "test",
    title: "Non-geographic event",
    category: "cyber",
    domain: "technology-cyber",
    type: "exploited-vulnerability",
    geographic: false,
    sourceName: "Test source",
    sourceUrl: "https://example.com/non-geo",
  });
  assert.equal(result.valid, true);
  assert.equal(result.event.geographic, false);
  assert.equal(validateNormalizedEvent(result.event).valid, true);
});

test("GDACS normalizes disaster alert taxonomy, severity, and source links", () => {
  const result = normalizeGdacsFeature({
    type: "Feature",
    bbox: [125.0469, 5.5918, 125.0469, 5.5918],
    geometry: { type: "Point", coordinates: [125.0469, 5.5918] },
    properties: {
      eventtype: "EQ",
      eventid: 1544720,
      episodeid: 1710268,
      name: "Earthquake in Philippines",
      description: "Earthquake in Philippines",
      htmldescription: "Orange M 7.8 Earthquake in Philippines.",
      alertlevel: "Orange",
      episodealertlevel: "Orange",
      episodealertscore: 1.8124,
      iscurrent: "true",
      country: "Philippines",
      fromdate: "2026-06-07T23:37:40",
      todate: "2026-06-07T23:37:40",
      datemodified: "2026-06-09T00:12:24",
      source: "NEIC",
      url: {
        geometry: "https://www.gdacs.org/gdacsapi/api/polygons/getgeometry?eventtype=EQ&eventid=1544720&episodeid=1710268",
        report: "https://www.gdacs.org/report.aspx?eventid=1544720&episodeid=1710268&eventtype=EQ",
        details: "https://www.gdacs.org/gdacsapi/api/events/geteventdata?eventtype=EQ&eventid=1544720",
      },
      affectedcountries: [{ iso2: "PH", iso3: "PHL", countryname: "Philippines" }],
      severitydata: { severity: 7.8, severitytext: "Magnitude 7.8M, Depth:55.193km", severityunit: "M" },
    },
  }, new Date("2026-06-09T01:00:00Z"));
  assert.ok(result.event);
  assert.equal(result.event.provider, "gdacs");
  assert.equal(result.event.domain, "natural-disaster");
  assert.equal(result.event.category, "earthquake");
  assert.equal(result.event.type, "earthquake");
  assert.equal(result.event.severityLabel, "high");
  assert.equal(result.event.metadata.verificationStatus, "reported");
  assert.match(result.event.sourceUrl, /^https:\/\/www\.gdacs\.org\/report\.aspx/);
  assert.equal(result.event.metadata.alertLevel, "Orange");
});

test("GDACS handles polygons, tropical cyclone weather mapping, and invalid geometry", () => {
  const polygon = {
    type: "Feature",
    geometry: { type: "Polygon", coordinates: [[[-90, 10], [-88, 10], [-88, 12], [-90, 12], [-90, 10]]] },
    properties: {
      eventtype: "TC",
      eventid: 1001275,
      episodeid: 3,
      name: "Tropical Cyclone CRISTINA-26",
      alertlevel: "Red",
      episodealertlevel: "Red",
      episodealertscore: 3,
      iscurrent: "true",
      country: "Honduras, El Salvador, Nicaragua, Guatemala",
      fromdate: "2026-06-08T15:00:00",
      datemodified: "2026-06-09T02:06:04",
      url: { report: "https://www.gdacs.org/report.aspx?eventid=1001275&episodeid=3&eventtype=TC" },
      severitydata: { severitytext: "Tropical Storm" },
    },
  };
  const point = representativeGdacsPoint(polygon.geometry);
  assert.ok(point.latitude >= 10 && point.latitude <= 12);
  assert.equal(gdacsSeverityScore(polygon.properties), 92);
  const result = normalizeGdacsFeature(polygon, new Date("2026-06-09T02:30:00Z"));
  assert.ok(result.event);
  assert.equal(result.event.domain, "weather");
  assert.equal(result.event.category, "storm");
  assert.equal(result.event.type, "tropical-cyclone");
  assert.equal(result.event.severityLabel, "critical");
  assert.equal(result.event.geometry.type, "Polygon");
  assert.equal(normalizeGdacsFeature({ properties: { eventtype: "FL", eventid: 1 } }).event, null);
  const urls = gdacsUrls(168, Date.UTC(2026, 5, 9));
  assert.match(urls.listed, /^https:\/\/www\.gdacs\.org\/.*fromdate=2026-06-02&todate=2026-06-09&eventlist=FL%3BTC%3BVO%3BDR&alertlevel=green%3Borange%3Bred$/);
  assert.match(urls.serious, /fromdate=2026-06-02&todate=2026-06-09$/);
});

test("GDACS never turns a failed list into a count of zero", async () => {
  const now = Date.UTC(2026, 5, 9);
  const feature = (eventtype, eventid, alertlevel) => ({
    geometry: { type: "Point", coordinates: [10, 10] },
    properties: { eventtype, eventid, episodeid: 1, name: `${eventtype} ${eventid}`, alertlevel, fromdate: "2026-06-08T00:00:00" },
  });
  const flood = feature("FL", 1, "Green"), drought = feature("DR", 2, "Orange"), tsunami = feature("TS", 3, "Red");
  const answer = (listed, serious) => fetchGdacsEvents({ hours: 168, now, fetchJson: async (url) => (url.includes("eventlist=") ? listed() : serious()) });
  const down = () => { throw new Error("GDACS returned 503"); };

  const both = await answer(() => ({ features: [flood, drought] }), () => ({ features: [drought, tsunami] }));
  assert.deepEqual(both.events.map((event) => event.category).sort(), ["drought", "flood", "tsunami"], "a report on both lists counts once");
  assert.equal(both.status, undefined);

  const part = await answer(() => ({ features: [flood] }), down);
  assert.equal(part.events.length, 1);
  assert.equal(part.status, "degraded");
  assert.match(part.warnings[0], /tsunami/);

  await assert.rejects(answer(down, () => ({ features: [drought] })), /503/, "no flood list means no flood answer");
});

test("GDACS keeps one id for a disaster while its episodes go up", async () => {
  const feature = (episodeid, alertlevel) => ({
    geometry: { type: "Point", coordinates: [10, 10] },
    properties: { eventtype: "FL", eventid: 1102983, episodeid, name: `Flood, update ${episodeid}`, alertlevel, fromdate: "2026-06-08T00:00:00" },
  });
  const read = async (...features) => (await fetchGdacsEvents({ hours: 168, now: Date.UTC(2026, 5, 9), fetchJson: async () => ({ features }) })).events;
  const [first] = await read(feature(9, "Green"));
  const [next] = await read(feature(10, "Orange"));
  assert.equal(next.id, first.id, "an update is the same flood, so it is not a new alert");
  assert.equal(next.id, "gdacs:FL:1102983");
  assert.equal(next.metadata.episodeId, 10);
  for (const both of [await read(feature(9, "Green"), feature(10, "Orange")), await read(feature(10, "Orange"), feature(9, "Green"))]) {
    assert.deepEqual(both.map((event) => event.title), ["Flood, update 10"], "the newest episode is kept in either order");
  }
});

test("GDACS cross-provider earthquake reports can cluster without deleting source records", () => {
  const usgs = {
    id: "usgs:eq",
    title: "Earthquake in Philippines",
    type: "earthquake",
    domain: "natural-disaster",
    lat: 5.59,
    lon: 125.04,
    occurredAt: Date.parse("2026-06-07T23:37:40Z"),
    updatedAt: Date.parse("2026-06-09T00:12:24Z"),
    provider: "usgs",
    providerId: "usgs-eq",
    country: "Philippines",
  };
  const gdacs = { ...usgs, id: "gdacs:eq", provider: "gdacs", providerId: "EQ:1544720:1710268", title: "Orange earthquake in Philippines" };
  assert.equal(shouldCluster(usgs, gdacs), true);
  const incidents = buildIncidents([usgs, gdacs]);
  assert.equal(incidents.length, 1);
  assert.deepEqual(incidents[0].eventIds.sort(), ["gdacs:eq", "usgs:eq"]);
});

test("Provider cache returns what was stored and adds only its version and times", async () => {
  const cache = createMemoryProviderCache();
  await cache.set("nws-alerts", [{ id: "safe-event" }], { lastSuccessfulFetchAt: "2026-06-08T00:00:00Z" });
  const record = await cache.get("nws-alerts");
  assert.deepEqual(record.payload, [{ id: "safe-event" }]);
  assert.equal(record.cacheVersion, 1);
  assert.deepEqual(Object.keys(record).sort(), ["cacheVersion", "metadata", "payload"]);
  assert.deepEqual(Object.keys(record.metadata).sort(), ["expiresAt", "lastSuccessfulFetchAt", "providerResponseAt", "sourceFreshness", "storedAt"]);
});

test("Source registry covers every top-level domain with non-live planned states", () => {
  const domains = DOMAIN_SOURCE_STATUS.map(([domain]) => domain);
  for (const domain of domains) {
    assert.ok(providersForDomain(domain).length || domain === "other", `${domain} should have provider plan`);
  }
  assert.ok(PROVIDER_SOURCE_REGISTRY.some((provider) => provider.id === "nws-alerts" && provider.implemented));
  assert.ok(PROVIDER_SOURCE_REGISTRY.some((provider) => provider.id === "gdelt" && provider.status === "configuration-required" && provider.implemented));
  assert.ok(PROVIDER_SOURCE_REGISTRY.some((provider) => provider.id === "official-rss" && provider.status === "live"));
  assert.ok(PROVIDER_SOURCE_REGISTRY.some((provider) => provider.id === "statuspage" && provider.status === "live"));
  assert.ok(PROVIDER_SOURCE_REGISTRY.some((provider) => provider.id === "ripestat" && provider.status === "configuration-required"));
  assert.ok(PROVIDER_SOURCE_REGISTRY.some((provider) => provider.id === "acled" && provider.credentialRequired));
});

test("Dashboard v2 summary cards handle empty events and missing provider health", () => {
  const metrics = computeSourceMetrics({});
  assert.equal(metrics.total, 0);
  assert.equal(metrics.active, 0);
  const html = renderEventSummaryCards({ events: [], sourceStatus: {}, lastLoaded: null });
  assert.match(html, /Visible events/);
  assert.match(html, /0/);
  assert.doesNotThrow(() => renderEventSummaryCards());
});

test("Dashboard v2 provider health summary does not crash without data", () => {
  const empty = renderProviderHealthSummary({}, []);
  assert.match(empty, /No provider diagnostics yet/);
  const html = renderProviderHealthSummary({ usgs: { ok: true, count: 3, acceptedCount: 3 } }, [{ providerId: "usgs", recordCount: 3 }]);
  assert.match(html, /usgs/i);
  assert.match(html, /Live/);
});

test("Dashboard v2 filter chips summarize filters without mutating event data", () => {
  const events = [
    { id: "e1", category: "earthquake", severity: "high", domain: "natural-disaster", occurredAt: Date.now(), title: "Test" },
  ];
  const filters = {
    domains: new Set(["natural-disaster"]),
    categories: new Set(["earthquake"]),
    severities: new Set(["high", "critical"]),
    query: "japan",
  };
  const before = JSON.stringify(events);
  const chips = buildActiveFilterChips(filters, 24);
  assert.ok(chips.length >= 3);
  assert.equal(JSON.stringify(events), before);
  const html = renderEventFilterSummary(filters, 24);
  assert.match(html, /japan/i);
});

test("Timeline buckets are stable and handle missing timestamps", () => {
  const now = Date.UTC(2026, 6, 8, 12, 0, 0);
  const recent = { id: "e1", occurredAt: now - 30 * 60 * 1000, title: "Recent" };
  const older = { id: "e2", occurredAt: now - 3 * 24 * 3600000, title: "Older" };
  const unknown = { id: "e3", title: "Unknown" };
  assert.equal(timelineBucketForEvent(recent, now), "1h");
  assert.equal(timelineBucketForEvent(older, now), "7d");
  assert.equal(timelineBucketForEvent(unknown, now), "older");
  const groups = groupEventsByTimeline([recent, older, unknown], now);
  assert.ok(groups.some((group) => group.id === "1h" && group.events.length === 1));
  assert.equal(TIMELINE_BUCKETS.length, 5);
});

test("Timeline and clustering handle empty arrays without mutation", () => {
  const events = [];
  const before = JSON.stringify(events);
  assert.deepEqual(groupEventsByTimeline(events), []);
  assert.deepEqual(buildEventClusters(events), []);
  assert.equal(JSON.stringify(events), before);
  assert.match(renderTimelinePanel([]), /No events/);
  assert.match(renderClusterSummary([]), /No events to cluster/);
});

test("Clustering groups nearby coordinates and separates categories", () => {
  const base = Date.UTC(2026, 6, 8, 10, 0, 0);
  const quakeA = { id: "a", domain: "natural-disaster", category: "earthquake", lat: 35.12, lon: 139.71, occurredAt: base, severity: "high", sourceName: "USGS", title: "Quake A" };
  const quakeB = { id: "b", domain: "natural-disaster", category: "earthquake", lat: 35.14, lon: 139.69, occurredAt: base + 3600000, severity: "medium", sourceName: "USGS", title: "Quake B" };
  const storm = { id: "c", domain: "weather", category: "storm", lat: 35.13, lon: 139.70, occurredAt: base, severity: "high", sourceName: "NWS", title: "Storm" };
  const clusters = buildEventClusters([quakeA, quakeB, storm]);
  const quakeCluster = clusters.find((cluster) => cluster.events.some((event) => event.id === "a"));
  assert.ok(quakeCluster);
  assert.equal(quakeCluster.eventCount, 2);
  assert.equal(clusters.find((cluster) => cluster.events.some((event) => event.id === "c")), undefined);
  assert.equal(geoCellForEvent({ geographic: false, domain: "cyber", category: "cyber" }), "nogeo:cyber:cyber");
});

test("Clustering handles missing coordinates without crashing", () => {
  const base = Date.UTC(2026, 6, 8, 10, 0, 0);
  const a = { id: "a", domain: "technology-cyber", category: "cyber", geographic: false, occurredAt: base, severity: "medium", sourceName: "CISA", title: "CVE-1" };
  const b = { id: "b", domain: "technology-cyber", category: "cyber", geographic: false, occurredAt: base + 1000, severity: "low", sourceName: "NVD", title: "CVE-2" };
  const clusters = buildEventClusters([a, b]);
  assert.equal(clusters.length, 1);
  assert.equal(clusters[0].eventCount, 2);
  assert.equal(clusterKeyForEvent(a), clusterKeyForEvent(b));
});

test("Cluster helpers resolve members, bounds, and stale ids safely", () => {
  const base = Date.UTC(2026, 6, 8, 10, 0, 0);
  const a = { id: "a", domain: "natural-disaster", category: "earthquake", lat: 35.12, lon: 139.71, occurredAt: base, severity: "high", sourceName: "USGS", title: "Quake A" };
  const b = { id: "b", domain: "natural-disaster", category: "earthquake", lat: 35.14, lon: 139.69, occurredAt: base + 3600000, severity: "medium", sourceName: "USGS", title: "Quake B" };
  const clusters = buildEventClusters([a, b]);
  const cluster = clusters[0];
  assert.deepEqual(clusterMemberIds(cluster).sort(), ["a", "b"]);
  const bounds = clusterGeographicBounds(cluster);
  assert.ok(bounds);
  assert.equal(bounds.count, 2);
  assert.ok(bounds.south < bounds.north);
  assert.equal(findClusterById(clusters, cluster.clusterId), cluster);
  assert.equal(findClusterById(clusters, "cluster-missing"), null);
  const nogeoCluster = buildEventClusters([
    { id: "x", domain: "technology-cyber", category: "cyber", geographic: false, occurredAt: base, severity: "low", sourceName: "CISA", title: "CVE" },
    { id: "y", domain: "technology-cyber", category: "cyber", geographic: false, occurredAt: base + 1000, severity: "low", sourceName: "NVD", title: "CVE-2" },
  ])[0];
  assert.equal(clusterGeographicBounds(nogeoCluster), null);
  const before = JSON.stringify([a, b]);
  clusterMemberIds(cluster);
  assert.equal(JSON.stringify([a, b]), before);
});

test("Cluster summary marks selected cluster without mutating events", () => {
  const base = Date.UTC(2026, 6, 8, 10, 0, 0);
  const events = [
    { id: "a", domain: "natural-disaster", category: "earthquake", lat: 35.12, lon: 139.71, occurredAt: base, severity: "high", sourceName: "USGS", title: "Quake A" },
    { id: "b", domain: "natural-disaster", category: "earthquake", lat: 35.14, lon: 139.69, occurredAt: base + 3600000, severity: "medium", sourceName: "USGS", title: "Quake B" },
  ];
  const clusterId = buildEventClusters(events)[0].clusterId;
  const html = renderClusterSummary(events, clusterId);
  assert.match(html, /v2-cluster-card selected/);
  assert.match(html, /aria-pressed="true"/);
});

test("Change awareness handles empty and missing previous snapshot", () => {
  const events = [{ id: "e1", title: "A", occurredAt: 1000, severity: "low", category: "other", sourceName: "USGS" }];
  const summary = computeChangeSummary(events, null, []);
  assert.equal(summary.hasPreviousSnapshot, false);
  assert.equal(summary.newEvents.length, 0);
  assert.equal(summary.updatedEvents.length, 0);
  assert.match(renderChangeAwarenessPanel(summary), /No previous snapshot yet/);
});

test("Change awareness detects new, updated, unchanged, and removed events", () => {
  const base = Date.UTC(2026, 6, 8, 10, 0, 0);
  const original = [
    { id: "a", title: "Alpha", occurredAt: base, updatedAt: base, severity: "low", category: "earthquake", sourceName: "USGS", lat: 1, lon: 2 },
    { id: "b", title: "Beta", occurredAt: base, updatedAt: base, severity: "medium", category: "storm", sourceName: "NWS", lat: 3, lon: 4 },
  ];
  const snapshot = buildSnapshotFromEvents(original, [], base);
  const current = [
    { id: "a", title: "Alpha revised", occurredAt: base, updatedAt: base + 1000, severity: "high", category: "earthquake", sourceName: "USGS", lat: 1, lon: 2 },
    { id: "c", title: "Gamma", occurredAt: base + 2000, updatedAt: base + 2000, severity: "low", category: "other", sourceName: "GDACS", lat: 5, lon: 6 },
  ];
  const before = JSON.stringify(current);
  const summary = computeChangeSummary(current, snapshot, []);
  assert.equal(summary.newEvents.length, 1);
  assert.equal(summary.newEvents[0].id, "c");
  assert.equal(summary.updatedEvents.length, 1);
  assert.equal(summary.updatedEvents[0].id, "a");
  assert.equal(summary.unchangedEvents.length, 0);
  assert.deepEqual(summary.removedEventIds, ["b"]);
  const status = buildChangeStatusMap(summary);
  assert.equal(status.get("c"), "new");
  assert.equal(status.get("a"), "updated");
  assert.equal(JSON.stringify(current), before);
});

test("Change awareness handles corrupt snapshot and unavailable storage safely", () => {
  const corruptStorage = {
    getItem() {
      return "{not-json";
    },
    setItem() {},
  };
  const meta = loadSnapshotWithMeta(corruptStorage);
  assert.equal(meta.snapshot, null);
  assert.equal(meta.corrupt, true);
  assert.equal(parseSnapshot("{bad"), null);
  assert.equal(computeChangeSummary([], null, []).newEvents.length, 0);
  assert.equal(eventStableId({ title: "No id" }).startsWith("derived-"), true);
  const unavailable = loadSnapshotWithMeta(null);
  assert.equal(unavailable.unavailable, true);
  assert.match(renderChangeAwarenessPanel({ storageUnavailable: true }), /storage unavailable/i);
});

test("Change awareness snapshot save and reload is deterministic", () => {
  const storage = {
    data: {},
    getItem(key) {
      return this.data[key] ?? null;
    },
    setItem(key, value) {
      this.data[key] = value;
    },
  };
  const events = [{ id: "x", title: "Event", occurredAt: 1, severity: "low", category: "other", sourceName: "USGS" }];
  const snapshot = buildSnapshotFromEvents(events, []);
  assert.ok(saveSnapshot(snapshot, storage));
  const loaded = loadSnapshotWithMeta(storage);
  assert.equal(loaded.snapshot.savedAt, snapshot.savedAt);
  assert.ok(loaded.snapshot.events.x);
  assert.equal(storage.data[CHANGE_AWARENESS_STORAGE_KEY], JSON.stringify(snapshot));
});

test("Dashboard v2 event detail drawer handles null and populated events", () => {
  const empty = renderEventDetailDrawer(null);
  assert.match(empty, /Select an event/);
  const html = renderEventDetailDrawer({
    id: "e1",
    title: "M6.2 earthquake",
    summary: "Test event",
    category: "earthquake",
    severity: "high",
    confidence: 90,
    lat: 35.6,
    lon: 139.7,
    place: "Tokyo",
    occurredAt: Date.now(),
    sourceName: "USGS",
    sourceUrl: "https://example.com",
  });
  assert.match(html, /M6\.2 earthquake/);
  assert.match(html, /90% confidence/);
  assert.match(html, /OSINT artifact/);
  assert.match(html, /data-v2-artifact-action="copy-md"/);
});

test("Event artifact creation from a normalized event", () => {
  const now = Date.UTC(2026, 6, 9, 12, 0, 0);
  const event = {
    id: "usgs-1",
    title: "M5.1 quake",
    summary: "Test",
    occurredAt: now,
    updatedAt: now + 1000,
    lat: 35.6,
    lon: 139.7,
    place: "Tokyo",
    country: "Japan",
    domain: "natural-disaster",
    category: "earthquake",
    severity: "high",
    confidence: 88,
    sourceName: "USGS",
    sourceUrl: "https://example.com/q",
    provider: "usgs",
  };
  const artifact = buildEventArtifact(event, { allEvents: [event], clusters: [], now });
  assert.equal(artifact.schemaVersion, ARTIFACT_SCHEMA_VERSION);
  assert.equal(artifact.artifactType, "event");
  assert.equal(artifact.eventId, "usgs-1");
  assert.equal(artifact.title, "M5.1 quake");
  assert.equal(artifact.confidence.display, "88%");
  assert.equal(artifact.confidence.mode, "numeric");
  assert.ok(artifact.artifactId.startsWith("event-artifact:"));
  assert.ok(Array.isArray(artifact.normalizedFields));
  assert.ok(artifact.normalizedFields.some((field) => field.key === "source_name" && field.present));
});

test("Cluster artifact creation from cluster events", () => {
  const base = Date.UTC(2026, 6, 9, 10, 0, 0);
  const events = [
    { id: "a", title: "Quake A", domain: "natural-disaster", category: "earthquake", lat: 35.12, lon: 139.71, occurredAt: base, severity: "high", sourceName: "USGS", provider: "usgs", confidence: 80 },
    { id: "b", title: "Quake B", domain: "natural-disaster", category: "earthquake", lat: 35.14, lon: 139.69, occurredAt: base + 3600000, severity: "medium", sourceName: "EMSC", provider: "emsc", confidence: 70 },
  ];
  const cluster = buildEventClusters(events)[0];
  assert.ok(cluster);
  const before = JSON.stringify(cluster);
  const artifact = buildClusterArtifact(cluster, { allEvents: events, now: base });
  assert.equal(JSON.stringify(cluster), before);
  assert.equal(artifact.artifactType, "cluster");
  assert.equal(artifact.schemaVersion, "v1");
  assert.equal(artifact.eventCount, 2);
  assert.ok(artifact.representativeEvents.length >= 2);
  assert.ok(artifact.corroborationCount >= 2);
});

test("Artifact Markdown export contains required sections", () => {
  const event = { id: "e1", title: "Alpha", occurredAt: 1000, sourceName: "USGS", category: "other", severity: "low" };
  const md = artifactToMarkdown(buildEventArtifact(event, { now: 1000 }));
  for (const section of [
    "## Artifact Summary",
    "## Event / Cluster Details",
    "## Source Attribution",
    "## Location",
    "## Timeline",
    "## Related Events",
    "## Normalized Fields",
    "## Analyst Notes",
    "## Caveats",
    "## Generated Metadata",
  ]) {
    assert.ok(md.includes(section), `missing section ${section}`);
  }
});

test("Artifact JSON export is parseable and stable", () => {
  const event = { id: "e2", title: "Beta", occurredAt: 2000, sourceName: "NWS", category: "storm", severity: "medium", confidence: 55 };
  const artifact = buildEventArtifact(event, { now: 2000 });
  const json = artifactToJson(artifact);
  assert.equal(json.schemaVersion, "v1");
  assert.equal(json.eventId, "e2");
  const parsed = JSON.parse(artifactToJsonString(artifact));
  assert.equal(parsed.schemaVersion, "v1");
  assert.equal(parsed.artifactType, "event");
});

test("Artifact generation handles missing fields without crashing", () => {
  const sparse = buildEventArtifact({}, { allEvents: [], clusters: [], now: 1 });
  assert.equal(sparse.artifactType, "event");
  assert.ok(sparse.title);
  const empty = buildEventArtifact(null, { now: 1 });
  assert.equal(empty.eventId, "unknown-event");
  const clusterEmpty = buildClusterArtifact(null, { now: 1 });
  assert.equal(clusterEmpty.artifactType, "cluster");
});

test("Artifact generation does not mutate raw events", () => {
  const events = [
    { id: "x", title: "X", occurredAt: 10, sourceName: "A", category: "earthquake", domain: "natural-disaster", lat: 1, lon: 2, severity: "low" },
    { id: "y", title: "Y", occurredAt: 20, sourceName: "B", category: "earthquake", domain: "natural-disaster", lat: 1.1, lon: 2.1, severity: "low" },
  ];
  const before = JSON.stringify(events);
  buildEventArtifact(events[0], { allEvents: events, clusters: buildEventClusters(events), now: 30 });
  findRelatedEvents(events[0], events, buildEventClusters(events));
  assert.equal(JSON.stringify(events), before);
});

test("Related events logic is deterministic", () => {
  const base = Date.UTC(2026, 6, 9, 8, 0, 0);
  const subject = { id: "s", title: "Subject", occurredAt: base, provider: "usgs", sourceName: "USGS", country: "Japan", category: "earthquake", domain: "natural-disaster", lat: 35, lon: 139 };
  const all = [
    subject,
    { id: "r1", title: "R1", occurredAt: base + 1000, provider: "usgs", sourceName: "USGS", country: "Japan", category: "earthquake", domain: "natural-disaster", lat: 35.1, lon: 139.1 },
    { id: "r2", title: "R2", occurredAt: base + 2000, provider: "emsc", sourceName: "EMSC", country: "Japan", category: "earthquake", domain: "natural-disaster", lat: 36, lon: 140 },
    { id: "z", title: "Unrelated", occurredAt: base + 10 * 86400000, provider: "other", sourceName: "Other", country: "France", category: "storm", domain: "weather", lat: 48, lon: 2 },
  ];
  const clusters = buildEventClusters(all.filter((e) => e.category === "earthquake" && e.country === "Japan"));
  const a = findRelatedEvents(subject, all, clusters);
  const b = findRelatedEvents(subject, all, clusters);
  assert.deepEqual(a.map((r) => r.eventId), b.map((r) => r.eventId));
  assert.ok(a.some((r) => r.eventId === "r1"));
  assert.ok(!a.some((r) => r.eventId === "z") || a.find((r) => r.eventId === "z").matchScore < a[0].matchScore);
});

test("Confidence placeholder present when no confidence data", () => {
  const artifact = buildEventArtifact({ id: "n", title: "No conf", occurredAt: 1, sourceName: "X" }, { now: 1 });
  assert.equal(artifact.confidence.display, "Not scored in v1");
  assert.equal(artifact.confidence.mode, "not-scored");
  assert.equal(resolveConfidence({}).display, "Not scored in v1");
});

test("Event artifact card renders export controls", () => {
  const html = renderEventArtifactSection({
    id: "card-1",
    title: "Card event",
    occurredAt: Date.now(),
    sourceName: "USGS",
    severity: "low",
    category: "other",
  }, { allEvents: [], clusters: [] });
  assert.match(html, /Copy Markdown/);
  assert.match(html, /Download JSON/);
  assert.match(html, /data-v2-artifact-action="download-md"/);
});

test("Request validation clamps hours and rejects non-numeric values", () => {
  const warnings = [];
  assert.equal(parseHoursParam(new URLSearchParams(""), warnings), DEFAULT_HOURS);
  assert.equal(parseHoursParam(new URLSearchParams("hours=banana"), warnings), DEFAULT_HOURS);
  assert.ok(warnings.some((w) => /Invalid hours/i.test(w)));
  const clampWarn = [];
  assert.equal(parseHoursParam(new URLSearchParams("hours=999999"), clampWarn), MAX_HOURS);
  assert.ok(clampWarn.some((w) => /clamped/i.test(w)));
  assert.equal(parseHoursParam(new URLSearchParams("hours=-5"), []), MIN_HOURS);
  assert.equal(clampedInteger("nope", { min: 1, max: 10, fallback: 3 }), 3);
  assert.equal(clampMovingObjectLimit("nope", 50), 50);
  assert.equal(clampMovingObjectLimit(5000, 50), 1000);
});

test("Events API clamps invalid hours and ignores invalid filters safely", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes("earthquake.usgs.gov")) {
      return new Response(JSON.stringify({
        features: [{
          id: "hours-filter-test",
          properties: { mag: 4.8, time: Date.now(), updated: Date.now(), url: "https://earthquake.usgs.gov/earthquakes/eventpage/hours-filter-test", place: "Test" },
          geometry: { type: "Point", coordinates: [100, 10, 5] },
        }],
      }), { status: 200 });
    }
    return new Response("unavailable", { status: 503 });
  };
  try {
    const badHours = await eventsFunction(new Request("https://liveworldmap.netlify.app/api/events?hours=not-a-number&domain=__proto__&recordKind=<script>"));
    assert.equal(badHours.status, 200);
    const body = await badHours.json();
    assert.equal(body.hours, DEFAULT_HOURS);
    assert.equal(body.filters.domain, null);
    assert.equal(body.filters.recordKind, null);
    assert.ok(Array.isArray(body.warnings));
    assert.ok(body.warnings.some((w) => /hours|domain|recordKind/i.test(w)));
    const method = await eventsFunction(new Request("https://liveworldmap.netlify.app/api/events", { method: "POST" }));
    assert.equal(method.status, 405);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Source API sanitizes malformed filter params without breaking read-only access", async () => {
  const response = await sourcesFunction(new Request("https://liveworldmap.netlify.app/api/sources?q=" + "x".repeat(500) + "&domain=not-a-domain&official=maybe&source=%3Cscript%3E"));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.ok(body.filters.q.length <= 120);
  assert.equal(body.filters.domain, "");
  assert.equal(body.filters.official, "");
  assert.equal(body.filters.source, "");
  assert.ok(Array.isArray(body.sources));
});

test("Frontend URL param helpers sanitize malformed bookmarked params", () => {
  const params = safeSearchParams("?view=%3Cscript%3E&sort=__proto__&q=" + encodeURIComponent("a".repeat(200)) + "&domains=natural-disaster,../../etc&country=ZZ");
  assert.equal(allowedParam(params, "view", ["explore", "feed", "countries"], "explore"), "explore");
  assert.equal(allowedParam(params, "sort", ["highest-severity", "recently-updated"], "highest-severity"), "highest-severity");
  assert.ok(textParam(params, "q", "", 120).length <= 120);
  assert.ok(!tokenParam(params, "sort", "").includes("__proto__") || tokenParam(params, "sort", "") === "");
  const domains = listParam(params, "domains", ["natural-disaster", "weather"], 5);
  assert.ok(domains.has("natural-disaster"));
  assert.ok(!domains.has("../../etc"));
  assert.equal(sanitizeCountryCode("<script>"), "");
  assert.equal(sanitizeText("\u0000bad\u0007", { maxLength: 10 }), "bad");
  assert.equal(allowedValue("__proto__", ["event"], null), null);
  assert.deepEqual(safeJsonArray("{not-json"), []);
  assert.deepEqual(safeJsonArray('["a","b"]'), ["a", "b"]);
  assert.deepEqual(safeJsonArray("null"), []);
});

test("Threat level v0 is deterministic", () => {
  const now = Date.UTC(2026, 6, 9, 12, 0, 0);
  const event = {
    id: "t1",
    severity: "high",
    occurredAt: now - 30 * 60 * 1000,
    updatedAt: now - 20 * 60 * 1000,
    domain: "conflict-security",
    category: "conflict",
    confidence: 80,
    lat: 10,
    lon: 20,
    place: "Somewhere",
    country: "X",
  };
  const a = computeThreatLevel(event, { now, relatedCount: 2, cluster: { eventCount: 3 } });
  const b = computeThreatLevel(event, { now, relatedCount: 2, cluster: { eventCount: 3 } });
  assert.deepEqual(a, b);
  assert.ok(THREAT_LEVELS_OR_SCORE(a));
  assert.ok(a.caveats.length >= BASE_THREAT_CAVEATS.length);
});

function THREAT_LEVELS_OR_SCORE(result) {
  return ["low", "guarded", "elevated", "high", "critical"].includes(result.level)
    && Number.isFinite(result.score)
    && result.score >= 0
    && result.score <= 100
    && Array.isArray(result.reasons)
    && Array.isArray(result.caveats)
    && result.caveats.length > 0;
}

test("Threat level missing fields do not crash", () => {
  const empty = computeThreatLevel(null);
  assert.equal(empty.level, "low");
  assert.ok(empty.caveats.length);
  const sparse = computeThreatLevel({});
  assert.equal(sparse.level, "unknown");
  assert.equal(sparse.score, null);
});

test("Threat level ranks high/recent/clustered above low/old/single", () => {
  const now = Date.UTC(2026, 6, 9, 12, 0, 0);
  const hot = computeThreatLevel({
    id: "hot",
    severity: "critical",
    occurredAt: now - 10 * 60 * 1000,
    domain: "conflict-security",
    category: "attack",
    confidence: 90,
    lat: 1,
    lon: 2,
    place: "A",
  }, { now, relatedCount: 4, cluster: { eventCount: 5 } });
  const cold = computeThreatLevel({
    id: "cold",
    severity: "low",
    occurredAt: now - 20 * 24 * 60 * 60 * 1000,
    domain: "other",
    category: "other",
    confidence: 40,
  }, { now, relatedCount: 0 });
  assert.ok(hot.score > cold.score);
  assert.ok(["elevated", "high", "critical"].includes(hot.level));
});

test("Threat level caveats are always present", () => {
  const result = computeThreatLevel({ id: "c", severity: "medium", occurredAt: Date.now() });
  assert.ok(result.caveats.some((c) => /not an official assessment/i.test(c)));
  const clusterThreat = computeClusterThreatLevel({
    clusterId: "cl1",
    eventCount: 2,
    events: [
      { id: "a", severity: "high", occurredAt: Date.now() },
      { id: "b", severity: "medium", occurredAt: Date.now() - 1000 },
    ],
  });
  assert.ok(clusterThreat.caveats.length > 0);
});

test("Event connections are deterministic and capped", () => {
  const base = Date.UTC(2026, 6, 9, 8, 0, 0);
  const subject = {
    id: "s",
    title: "Subject quake event",
    occurredAt: base,
    provider: "usgs",
    sourceName: "USGS",
    country: "Japan",
    category: "earthquake",
    domain: "natural-disaster",
    lat: 35,
    lon: 139,
    severity: "high",
  };
  const all = [subject];
  for (let i = 0; i < 15; i += 1) {
    all.push({
      id: `r${i}`,
      title: `Related quake ${i}`,
      occurredAt: base + i * 1000,
      provider: "usgs",
      sourceName: "USGS",
      country: "Japan",
      category: "earthquake",
      domain: "natural-disaster",
      lat: 35 + i * 0.01,
      lon: 139,
      severity: "medium",
    });
  }
  const clusters = buildEventClusters(all);
  const a = buildEventConnections(subject, { allEvents: all, clusters, max: CONNECTIONS_MAX });
  const b = buildEventConnections(subject, { allEvents: all, clusters, max: CONNECTIONS_MAX });
  assert.deepEqual(a.relatedEvents.map((r) => r.eventId), b.relatedEvents.map((r) => r.eventId));
  assert.ok(a.relatedEvents.length <= CONNECTIONS_MAX);
  assert.ok(a.relatedEvents.length > 0);
  assert.ok(a.relatedEvents.every((r) => Array.isArray(r.relationReasons) && r.relationReasons.length));
  assert.ok(a.summary);
});

test("Event connections do not mutate raw events", () => {
  const events = [
    { id: "x", title: "X", occurredAt: 10, provider: "a", sourceName: "A", category: "earthquake", domain: "natural-disaster", lat: 1, lon: 2, country: "Z", severity: "low" },
    { id: "y", title: "Y", occurredAt: 20, provider: "a", sourceName: "A", category: "earthquake", domain: "natural-disaster", lat: 1.1, lon: 2.1, country: "Z", severity: "low" },
  ];
  const before = JSON.stringify(events);
  buildEventConnections(events[0], { allEvents: events, clusters: buildEventClusters(events) });
  assert.equal(JSON.stringify(events), before);
});

test("Threat and connections UI helpers render safely", () => {
  assert.match(renderThreatBadge(null), /Threat/);
  assert.match(renderThreatExplain(computeThreatLevel({ id: "1", severity: "high", occurredAt: Date.now() })), /Threat level v0/);
  assert.match(renderConnectionsPanel(null), /Connection data unavailable/);
  assert.match(renderConnectionsPanel({ relatedEvents: [], summary: "None", patternHint: "one-off", entities: {} }), /one-off|No connected/i);
  assert.match(renderOperatorCommandBar({ events: [], filters: {}, hours: 24 }), /No events match/i);
  assert.match(renderOperatorCommandBar({
    events: [{ id: "1", severity: "critical" }],
    filters: {},
    hours: 24,
    lastLoaded: Date.now(),
    changeSummary: { hasPreviousSnapshot: true, newEvents: [{}], updatedEvents: [] },
  }), /critical/i);
});

test("Event drawer includes threat and connections sections", () => {
  const html = renderEventDetailDrawer({
    id: "drawer-1",
    title: "Drawer event",
    summary: "Summary",
    category: "earthquake",
    severity: "high",
    confidence: 70,
    lat: 1,
    lon: 2,
    place: "Test",
    occurredAt: Date.now(),
    sourceName: "USGS",
    domain: "natural-disaster",
  }, { allEvents: [], clusters: [] });
  assert.match(html, /Threat level v0|v2-threat-badge/);
  assert.match(html, /Connected events|Why am I seeing this/);
  assert.match(html, /OSINT artifact/);
});

test("Strategic chokepoint registry has valid controlled values and geometry", () => {
  assert.ok(STRATEGIC_CHOKEPOINTS.length >= 30);
  assert.equal(new Set(STRATEGIC_CHOKEPOINTS.map((item) => item.id)).size, STRATEGIC_CHOKEPOINTS.length);
  for (const chokepoint of STRATEGIC_CHOKEPOINTS) {
    assert.ok(CHOKEPOINT_TYPES.includes(chokepoint.type));
    assert.ok(CHOKEPOINT_STATUSES.includes(chokepoint.status));
    assert.ok(chokepoint.geometry?.type);
    assert.ok(chokepoint.aliases.length);
    assert.match(chokepoint.methodologyNotes, /approximate|generalized/i);
  }
  assert.equal(chokepointById("bab-el-mandeb")?.name, "Bab el-Mandeb Strait");
  assert.equal(chokepointById("not-a-chokepoint"), null);
});

test("Chokepoint correlation is deterministic, evidence-led, and bounded", () => {
  const now = Date.UTC(2026, 6, 15, 12, 0, 0);
  const event = {
    id: "mandeb-official",
    title: "Authority reports disruption near Bab el-Mandeb Strait",
    summary: "A route restriction was reported near the Red Sea transit.",
    domain: "conflict-security",
    category: "conflict",
    severity: "high",
    lat: 12.8,
    lon: 43.0,
    updatedAt: now,
  };
  const first = correlateEventToChokepoints(event, STRATEGIC_CHOKEPOINTS, { now });
  const second = correlateEventToChokepoints(event, STRATEGIC_CHOKEPOINTS, { now });
  assert.deepEqual(first, second);
  const bab = first.find((item) => item.chokepointId === "bab-el-mandeb");
  assert.ok(bab);
  assert.equal(bab.relationship, "directly-references");
  assert.ok(bab.confidence >= 40);
  const distant = correlateEventToChokepoints({ ...event, id: "distant", title: "Earthquake near Japan", summary: "No named strategic passage.", lat: 36, lon: 140, domain: "natural-disaster", category: "earthquake" }, STRATEGIC_CHOKEPOINTS, { now });
  assert.ok(!distant.some((item) => item.chokepointId === "bab-el-mandeb"));
});

test("Chokepoint condition scoring requires authoritative disruption evidence", () => {
  const now = Date.UTC(2026, 6, 15, 12, 0, 0);
  const chokepoint = chokepointById("suez-canal");
  const event = {
    id: "suez-closure",
    title: "Suez Canal Authority announces canal closure",
    summary: "Official notice says transit is closed.",
    sourceName: "Suez Canal Authority",
    sourceType: "Official authority",
    verificationStatus: "primary-confirmed",
    severity: "critical",
    domain: "infrastructure",
    category: "infrastructure",
    updatedAt: now,
  };
  const correlations = [{ chokepointId: chokepoint.id, eventId: event.id, relationship: "directly-references", confidence: 90 }];
  assert.equal(assessChokepointCondition(chokepoint, [event], correlations, { now }).status, "closed");
  assert.equal(assessChokepointCondition(chokepoint, [], [], { now, sourceStatus: { provider: { ok: false, stale: true } } }).status, "unknown");
  assert.equal(assessChokepoints([], [], { now }).find((item) => item.chokepointId === chokepoint.id).status, "unknown");
});

test("Chokepoint UI filtering, rendering, and event enrichment remain safe", () => {
  const now = Date.UTC(2026, 6, 15, 12, 0, 0);
  const events = [{ id: "suez-event", title: "Suez Canal notice", sourceName: "Authority", sourceType: "Official", severity: "high", domain: "infrastructure", category: "infrastructure", updatedAt: now }];
  const correlations = [{ chokepointId: "suez-canal", eventId: "suez-event", relationship: "directly-references", confidence: 86 }];
  const enriched = enrichEventsWithChokepoints(events, correlations);
  const assessments = assessChokepoints(enriched, correlations, { now });
  const selected = filterChokepoints(STRATEGIC_CHOKEPOINTS, assessments, { query: "suez", sort: "name" });
  assert.equal(selected.length, 1);
  assert.match(renderChokepointCards(selected, assessments, "suez-canal"), /Suez Canal/);
  assert.match(renderChokepointDetail(selected[0], assessments, new Map(enriched.map((item) => [item.id, item]))), /Current developments/);
  assert.deepEqual(enriched[0].affectedChokepoints, ["Suez Canal"]);
});

test("Frozen multi-site incident preserves claim and impact boundaries", runMultiSiteIncidentEvaluationTests);
test("Frozen grid multi-site incident keeps regions and report-time impact separate", runUkraineGridIncidentEvaluationTests);
await runPendingTests();
console.log("All tests passed.");
