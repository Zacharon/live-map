// Golden path "sources", end to end: /api/sources and /api/provider-health over HTTP
// through the real Netlify handlers, then Source Explorer, Diagnostics and the public
// dashboard in a headless browser. Upstream providers are stubbed (no live calls).
// Run: node tests/golden/sources.e2e.mjs
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { defaultRoutes, installUpstream } from "./lib/upstream.mjs";
import { startSite } from "./lib/site.mjs";
import { launch } from "./lib/browser.mjs";
import { DOMAIN_LABELS, MASTER_SOURCE_REGISTRY, filterSources, sourceById } from "../../src/sources/master-source-registry.js";

/** @typedef {typeof MASTER_SOURCE_REGISTRY[number]} SourceRecord */
/**
 * @typedef {object} SourcesBody
 * @property {{ sources: SourceRecord[], statistics: Record<string, any>, registryVersion: string, selectedSource: SourceRecord | null, domainLabels: Record<string, string> }} data
 * @property {SourceRecord[]} sources
 * @property {Record<string, any>} stats
 * @property {Record<string, string>} filters
 * @property {SourceRecord | null} selectedSource
 * @property {Record<string, string>} domainLabels
 * @property {boolean} valid
 * @property {string[]} errors
 * @property {string[]} warnings
 * @property {string} requestId
 */
/**
 * @typedef {object} ProviderHealthEntry
 * @property {string} providerId
 * @property {string} name
 * @property {string} implementationStatus
 * @property {boolean} ok
 * @property {number} durationMs
 * @property {{ status: string, remainingRequests: number, limit: number } | null} requestBudget
 * @property {string} retryState
 * @property {string} cacheMode
 * @property {boolean} stale
 * @property {string | null} sourceRegistryUrl
 * @property {string[]} warnings
 */

// Every upstream the default routes do not answer replies 503 with this marker in its body.
const SENTINEL = "GOLDEN-RAW-UPSTREAM-BODY-5f3a91";
const SECRET_ENV = "NASA_FIRMS_MAP_KEY";
const SECRET = ["golden", "Planted", "Secret", "8c21d7e0"].join("");

const upstream = installUpstream([...defaultRoutes(), () => new Response(`<html><pre>${SENTINEL} stack: Error at upstream</pre></html>`, { status: 503 })]);
/** @type {Awaited<ReturnType<typeof startSite>>} */
let site;
before(async () => { site = await startSite(); });
after(async () => { await site.close(); upstream.restore(); });

/** @param {string} path */
async function getJson(path) {
  const response = await fetch(`${site.origin}${path}`);
  assert.match(String(response.headers.get("content-type")), /application\/json/);
  return { status: response.status, headers: response.headers, text: await response.text() };
}
/** @param {string} path @returns {Promise<SourcesBody>} */
async function sources(path) {
  const { status, headers, text } = await getJson(path);
  assert.equal(status, 200, text);
  assert.equal(headers.get("access-control-allow-origin"), "*");
  return JSON.parse(text);
}

// Runs first, so no provider cache from another test can mask a failing upstream.
test("/api/provider-health is sanitized: no planted secret, no raw upstream body", async () => {
  const previous = process.env[SECRET_ENV];
  process.env[SECRET_ENV] = SECRET;
  try {
    const { status, text } = await getJson("/api/provider-health");
    assert.equal(status, 200);
    assert.ok(upstream.calls.some((call) => call.url.includes(SECRET)), "the planted key reached the stubbed FIRMS upstream");
    assert.ok(upstream.calls.some((call) => !["earthquake.usgs.gov", "eonet.gsfc.nasa.gov", "api.weather.gov"].includes(call.host)), "some upstream answered with the sentinel 503");
    assert.ok(!text.includes(SECRET), "secret value must not appear in provider health");
    assert.ok(!text.includes(SENTINEL), "raw upstream body must not appear in provider health");
    assert.doesNotMatch(text, /\n\s+at /, "no stack traces");

    /** @type {{ data: { systemStatus: string, mode: string, providers: ProviderHealthEntry[], note: string } }} */
    const body = JSON.parse(text);
    assert.equal(typeof body.data.systemStatus, "string");
    assert.equal(typeof body.data.mode, "string");
    assert.match(body.data.note, /sanitized/);
    assert.ok(body.data.providers.length > 0);
    const ids = body.data.providers.map((provider) => provider.providerId);
    assert.equal(new Set(ids).size, ids.length);
    for (const provider of body.data.providers) {
      assert.equal(typeof provider.name, "string");
      assert.equal(typeof provider.ok, "boolean");
      assert.equal(typeof provider.stale, "boolean");
      assert.ok(Number.isFinite(provider.durationMs));
      assert.equal(typeof provider.retryState, "string");
      assert.equal(typeof provider.cacheMode, "string");
      assert.ok(Array.isArray(provider.warnings));
      assert.ok(provider.requestBudget === null || (typeof provider.requestBudget.status === "string" && Number.isInteger(provider.requestBudget.remainingRequests)));
      if (provider.requestBudget) {
        assert.equal(typeof provider.requestBudget.limit, "number", `${provider.providerId} request budget limit`);
        assert.ok(provider.requestBudget.remainingRequests <= provider.requestBudget.limit, `${provider.providerId} remaining within limit`);
      }
    }
    assert.ok(body.data.providers.some((provider) => provider.requestBudget), "at least one provider reports a request budget");
    const byId = Object.fromEntries(body.data.providers.map((provider) => [provider.providerId, provider]));
    assert.equal(byId.usgs.ok, true, "stubbed USGS answered");
    assert.equal(byId["nasa-firms"].ok, false, "stubbed FIRMS failed and is reported as failing");
  } finally {
    if (previous === undefined) delete process.env[SECRET_ENV];
    else process.env[SECRET_ENV] = previous;
  }
});

test("/api/sources returns the documented data envelope and compatibility fields", async () => {
  const body = await sources("/api/sources");
  assert.equal(body.data.registryVersion, "1");
  assert.deepEqual(body.data.sources.map((source) => source.id), MASTER_SOURCE_REGISTRY.map((source) => source.id));
  assert.equal(body.data.statistics.total, MASTER_SOURCE_REGISTRY.length);
  assert.equal(body.data.selectedSource, null);
  assert.deepEqual(body.data.domainLabels, DOMAIN_LABELS);
  assert.deepEqual(body.sources, body.data.sources);
  assert.deepEqual(body.stats, body.data.statistics);
  assert.equal(body.selectedSource, null);
  assert.deepEqual(body.domainLabels, DOMAIN_LABELS);
  assert.equal(body.valid, true);
  assert.deepEqual(body.errors, []);
  assert.deepEqual(body.warnings, []);
  assert.match(body.requestId, /^sources-/);
  assert.equal(typeof body.filters, "object");
});

test("/api/sources filters narrow the list correctly", async () => {
  const total = MASTER_SOURCE_REGISTRY.length;

  const planned = await sources("/api/sources?status=planned");
  assert.ok(planned.data.sources.length > 0 && planned.data.sources.length < total);
  assert.ok(planned.data.sources.every((source) => source.status === "planned"));
  assert.equal(planned.data.sources.length, planned.data.statistics.statuses.planned);
  assert.equal(planned.filters.status, "planned");

  const weather = await sources("/api/sources?domain=weather");
  assert.ok(weather.data.sources.length > 0 && weather.data.sources.length < total);
  assert.ok(weather.data.sources.every((source) => source.domain === "weather"));
  assert.equal(weather.data.sources.length, weather.data.statistics.domains.weather);

  const quake = await sources("/api/sources?q=Earthquake");
  assert.ok(quake.data.sources.length > 0 && quake.data.sources.length < total);
  assert.ok(quake.data.sources.some((source) => source.id === "usgs-earthquake-geojson"));
  for (const source of quake.data.sources) {
    assert.match([source.name, source.description, source.domain, source.category, source.type, source.bestUse, source.sourceUrl].join(" "), /earthquake/i);
  }

  const both = await sources("/api/sources?domain=weather&status=planned");
  assert.deepEqual(both.data.sources.map((source) => source.id), filterSources(MASTER_SOURCE_REGISTRY, { domain: "weather", status: "planned" }).map((source) => source.id));

  // Each boolean filter keeps exactly the sources with that value, for "true" and for "false".
  for (const key of /** @type {const} */ (["official", "implemented", "credentialRequired", "legalReviewRequired"])) {
    const yes = await sources(`/api/sources?${key}=true`);
    const no = await sources(`/api/sources?${key}=false`);
    assert.ok(yes.data.sources.every((source) => source[key] === true), `${key}=true`);
    assert.ok(no.data.sources.every((source) => source[key] !== true), `${key}=false`);
    assert.equal(yes.data.sources.length + no.data.sources.length, total, `${key} true/false partition the registry`);
  }

  const ignored = await sources("/api/sources?status=bogus&domain=nowhere");
  assert.equal(ignored.data.sources.length, total, "unknown filter values are dropped, not applied");
  assert.equal(ignored.filters.status, "");
});

test("/api/sources?source= selects one source, even outside the filters", async () => {
  const one = await sources("/api/sources?source=usgs-earthquake-geojson");
  assert.equal(one.data.selectedSource?.id, "usgs-earthquake-geojson");
  assert.equal(one.selectedSource?.id, "usgs-earthquake-geojson");

  const outside = await sources("/api/sources?status=planned&source=usgs-earthquake-geojson");
  assert.equal(outside.data.sources[0].id, "usgs-earthquake-geojson");
  assert.ok(outside.data.sources.slice(1).every((source) => source.status === "planned"));
  assert.ok(outside.warnings.some((warning) => /outside the current filters/.test(warning)));

  const byAdapter = await sources("/api/sources?source=usgs");
  assert.equal(byAdapter.data.selectedSource?.id, "usgs-earthquake-geojson");

  const unknown = await sources("/api/sources?source=no-such-source");
  assert.equal(unknown.data.selectedSource, null);
  assert.ok(unknown.warnings.includes("Unknown source id: no-such-source"));
});

test("browser: Source Explorer search and detail, Diagnostics list, dashboard without detailed diagnostics", async () => {
  const page = await launch();
  try {
    await page.addInitScript(`window.__goldenFetches = []; { const realFetch = window.fetch; window.fetch = function (input, init) { window.__goldenFetches.push(String(input instanceof Request ? input.url : input)); return realFetch.call(this, input, init); }; }`);
    /** Pages other than the map do not set liveMapReady, so wait on their own content. */
    const open = async (/** @type {string} */ path, /** @type {string} */ ready) => {
      await page.evaluate(`location.href = ${JSON.stringify(site.origin + path)}`);
      await page.waitFor(`location.pathname === ${JSON.stringify(path)} && document.readyState === "complete" && (${ready})`, 20_000);
    };

    // Source Explorer: list, search, select, detail.
    await open("/sources", `document.querySelectorAll("#sourceList .source-card").length > 0 && /Registry loaded/.test(document.getElementById("sourceExplorerStatus").textContent)`);
    assert.equal(await page.evaluate(`document.querySelectorAll("#sourceList .source-card").length`), MASTER_SOURCE_REGISTRY.length);
    await page.click("#sourceSearch");
    await page.type("digitraffic");
    const expected = filterSources(MASTER_SOURCE_REGISTRY, { q: "digitraffic" }).map((source) => source.id);
    assert.ok(expected.length > 0 && expected.length < 5);
    await page.waitFor(`document.querySelectorAll("#sourceList .source-card").length === ${expected.length}`);
    assert.deepEqual(await page.evaluate(`[...document.querySelectorAll("#sourceList .source-card")].map((card) => card.dataset.sourceId)`), expected);

    const chosen = /** @type {SourceRecord} */ (sourceById("fintraffic-digitraffic-ais"));
    await page.click(`[data-source-id="${chosen.id}"]`);
    await page.waitFor(`document.querySelector("#sourceDetail h2")?.textContent === ${JSON.stringify(chosen.name)} && !document.querySelector("#sourceList .chart-loading") && /Registry loaded/.test(document.getElementById("sourceExplorerStatus").textContent)`);
    /** @type {{ badges: string[], states: string[], sourceHref: string, sourceText: string, implemented: string, attribution: string, text: string, search: string, active: string }} */
    const detail = /** @type {any} */ (await page.evaluate(`(() => {
      const panel = document.getElementById("sourceDetail");
      const row = (label) => [...panel.querySelectorAll("dt")].find((dt) => dt.textContent === label)?.nextElementSibling?.textContent;
      const link = panel.querySelector(".source-actions a");
      return {
        badges: [...panel.querySelectorAll(".source-detail-head .source-badge")].map((badge) => badge.textContent),
        states: [...panel.querySelectorAll(".source-detail-head [data-state]")].map((badge) => badge.dataset.state),
        sourceHref: link.href, sourceText: link.textContent, implemented: row("Implemented"), attribution: row("Attribution"), text: panel.textContent,
        search: location.search, active: document.querySelector("#sourceList .source-card.active")?.dataset.sourceId,
      };
    })()`));
    assert.ok(detail.badges.includes("Open API"), `access classification shown: ${detail.badges}`);
    assert.ok(detail.badges.includes("Configuration Required"), `implementation status shown: ${detail.badges}`);
    assert.deepEqual(detail.states, ["setup"], "a non-live source never reads as working");
    assert.equal(detail.sourceText, "Source");
    assert.equal(detail.sourceHref, chosen.sourceUrl);
    assert.equal(detail.implemented, "Yes");
    assert.ok(detail.text.includes("Fintraffic / digitraffic.fi"), "the detail shows the source attribution");
    assert.equal(detail.attribution, chosen.attribution);
    assert.equal(detail.active, chosen.id);
    assert.match(detail.search, new RegExp(`source=${chosen.id}`));
    assert.deepEqual(page.errors, []);

    // Diagnostics: every provider from /api/provider-health renders.
    await open("/diagnostics", `document.querySelectorAll(".diagnostics-provider").length > 0`);
    /** @type {{ data: { providers: ProviderHealthEntry[] } }} */
    const health = JSON.parse((await getJson("/api/provider-health")).text);
    const names = /** @type {string[]} */ (await page.evaluate(`[...document.querySelectorAll(".diagnostics-provider strong")].map((name) => name.textContent)`));
    assert.deepEqual([...names].sort(), health.data.providers.map((provider) => provider.name).sort());
    assert.match(String(await page.evaluate(`document.getElementById("diagnosticsSummary").textContent`)), /of \d+ sources reporting/);
    const diagnosticsText = String(await page.evaluate(`document.getElementById("diagnosticsList")?.textContent ?? document.body.textContent`));
    assert.doesNotMatch(diagnosticsText, /\d+\/\?/, "request budgets show a limit, not N/?");
    assert.ok(!String(await page.evaluate(`document.documentElement.outerHTML`)).includes(SENTINEL));
    assert.deepEqual(page.errors, []);

    // Public dashboard: only a link to /diagnostics, never the detailed provider list.
    await page.go(`${site.origin}/`);
    /** @type {{ diagnosticsRows: number, healthPanels: number, technical: boolean, link: boolean, healthFetches: string[] }} */
    const dashboard = /** @type {any} */ (await page.evaluate(`({
      diagnosticsRows: document.querySelectorAll(".diagnostics-provider, #diagnosticsList").length,
      healthPanels: document.querySelectorAll(".provider-health-panel").length,
      technical: /Circuit breaker|Adapter version|Retry state/i.test(document.body.innerText),
      link: Boolean(document.querySelector('a[href="/diagnostics"]')),
      healthFetches: window.__goldenFetches.filter((url) => url.includes("/api/provider-health")),
    })`));
    assert.equal(dashboard.diagnosticsRows, 0);
    assert.equal(dashboard.healthPanels, 0);
    assert.equal(dashboard.technical, false);
    assert.equal(dashboard.link, true);
    assert.deepEqual(dashboard.healthFetches, []);
  } finally {
    await page.close();
  }
});
