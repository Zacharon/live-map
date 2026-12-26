// Free and bring-your-own-key discovery in Source Explorer.
// Run: node --test tests/portal-sources-tests.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { MASTER_SOURCE_REGISTRY, filterSources, sourceById } from "../src/sources/master-source-registry.js";
import {
  BUILD_STATES,
  KEY_NEEDS,
  PLACEHOLDER_SOURCE_IDS,
  PRICES,
  filterBySetup,
  providerSetup,
  setupPanelHtml,
} from "../src/sources/provider-setup.js";
import { providerActivation } from "../src/data/providers/provider-activation.js";
import { EVENT_PROVIDERS } from "../src/data/providers/registry.js";
import { fetchGfwVessels } from "../src/data/providers/global-fishing-watch.js";
import { fetchOpenNewsSocialSignals } from "../src/data/providers/open-news-social.js";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const setupOf = (id) => {
  const record = sourceById(id);
  assert.ok(record, `registry has ${id}`);
  return providerSetup(record);
};

test("every registry source gets one key, price and build class", () => {
  for (const record of MASTER_SOURCE_REGISTRY) {
    const setup = providerSetup(record);
    assert.ok(setup.keyNeed in KEY_NEEDS, `${record.id}: ${setup.keyNeed}`);
    assert.ok(setup.price in PRICES, `${record.id}: ${setup.price}`);
    assert.ok(setup.build in BUILD_STATES, `${record.id}: ${setup.build}`);
  }
});

test("no-key, bring-your-own-key, account, licensed and unknown stay distinct", () => {
  assert.equal(setupOf("usgs-earthquake-geojson").keyNeed, "none");
  assert.equal(setupOf("official-security-rss-feeds").keyNeed, "none", "an on/off switch is not a key");
  assert.equal(setupOf("mastodon-api").keyNeed, "none", "an instance address is not a key");
  for (const id of ["nasa-firms", "eia-open-data", "fred-api", "youtube-data-api", "opensky-network", "acled"]) assert.equal(setupOf(id).keyNeed, "byok", id);
  for (const id of ["reliefweb-api", "sec-edgar-submissions", "ripe-stat"]) assert.equal(setupOf(id).keyNeed, "account", id);
  assert.equal(setupOf("adsb-exchange").keyNeed, "licensed");
  for (const record of MASTER_SOURCE_REGISTRY.filter((item) => item.status === "link-only" || item.accessMode === "link-only")) assert.equal(providerSetup(record).keyNeed, "link", `${record.id}: a link-only source takes no key`);
  assert.equal(setupOf("nvd-api").keyNeed, "unknown", "registry flags registration but no server code reads the key");
  for (const record of MASTER_SOURCE_REGISTRY.filter((item) => item.accessMode === "prohibited-or-unclear")) assert.equal(providerSetup(record).keyNeed, "unknown", record.id);
  for (const record of MASTER_SOURCE_REGISTRY.filter((item) => item.accessMode === "commercial-license")) assert.equal(providerSetup(record).keyNeed, "licensed", record.id);
});

test("price comes only from recorded pricing: unrecorded is never shown as free", () => {
  for (const record of MASTER_SOURCE_REGISTRY) {
    const { price } = providerSetup(record);
    if (price === "free") assert.match(record.pricing, /^free public read/, record.id);
    if (record.pricing === "free or unknown" && record.accessMode !== "commercial-license") assert.equal(price, "unknown", record.id);
  }
  assert.equal(setupOf("fintraffic-digitraffic-ais").price, "free");
  assert.equal(setupOf("adsb-exchange").price, "paid");
  assert.equal(setupOf("usgs-earthquake-geojson").price, "unknown");
});

test("unrecorded coverage and limits are reported as not recorded, not invented", () => {
  const unrecorded = setupOf("eia-open-data");
  assert.equal(unrecorded.coverage, "Not recorded");
  assert.match(setupOf("acled").limit, /^No provider limit recorded/);
  assert.match(setupOf("fintraffic-digitraffic-ais").coverage, /Finnish waterways/);
  assert.match(setupOf("fintraffic-digitraffic-ais").limit, /60\/min/);
});

test("implemented is separate from available: nothing is claimed to be running", async () => {
  for (const record of MASTER_SOURCE_REGISTRY) {
    const setup = providerSetup(record);
    if (!record.implemented) assert.equal(setup.build, "none", record.id);
    if (setup.build === "none") assert.deepEqual(setup.steps, [], `${record.id}: no steps for a source without an adapter`);
    if (record.status !== "live") assert.doesNotMatch(setup.availability, /\bis (running|live|active)\b/i, record.id);
  }
  assert.match(setupOf("usgs-earthquake-geojson").availability, /Diagnostics/);
  assert.match(setupOf("acled").availability, /nothing reads/i);

  // The placeholder list matches what the adapters actually do when fully configured.
  assert.deepEqual([...PLACEHOLDER_SOURCE_IDS].sort(), ["aishub", "global-fishing-watch", "kick-api", "twitch-api"]);
  for (const id of PLACEHOLDER_SOURCE_IDS) {
    assert.equal(setupOf(id).build, "placeholder", id);
    assert.match(setupOf(id).availability, /returns no data/);
  }
  const saved = { ...process.env };
  try {
    Object.assign(process.env, { GFW_ENABLED: "true", GFW_API_TOKEN: "x" });
    assert.deepEqual((await fetchGfwVessels()).objects, []);
  } finally {
    for (const key of ["GFW_ENABLED", "GFW_API_TOKEN"]) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
  for (const id of ["twitch", "kick"]) {
    const result = await fetchOpenNewsSocialSignals({
      provider: { id, name: id },
      env: { TWITCH_ENABLED: "true", TWITCH_CLIENT_ID: "x", KICK_ENABLED: "true" },
      fetchJson: () => assert.fail("a placeholder adapter must not fetch"),
    });
    assert.equal(result.requestAttempted, false, id);
  }
});

test("listed variable names are the ones server code reads, and activation policies agree", async () => {
  const files = (await readdir(new URL("../src/data/providers/", import.meta.url))).filter((name) => !["source-registry.js", "registry.js"].includes(name));
  const code = (await Promise.all([...files.map((name) => read(`src/data/providers/${name}`)), read("src/data/providers/registry.js")])).join("\n");
  for (const record of MASTER_SOURCE_REGISTRY.filter((item) => item.implemented)) {
    const setup = providerSetup(record);
    if (setup.build !== "built") continue;
    for (const variable of setup.variables.filter((item) => item.role !== "unread")) assert.ok(code.includes(variable.name), `${record.id}: ${variable.name} is not read by any adapter`);
  }
  for (const provider of EVENT_PROVIDERS.filter((item) => item.activation)) {
    const record = sourceById(provider.sourceRegistryId);
    if (!record) continue;
    const names = providerSetup(record).variables.map((item) => item.name);
    const { enableEnvVar, termsEnvVar } = provider.activation;
    for (const name of [enableEnvVar, termsEnvVar].filter(Boolean)) assert.ok(names.includes(name), `${record.id} lists ${name}`);
    assert.equal(providerActivation(provider, {}).allowed, false, `${record.id} stays off without configuration`);
  }
});

test("setup filters narrow by key and price together", () => {
  const all = MASTER_SOURCE_REGISTRY;
  assert.deepEqual(filterBySetup(all, {}), all);
  const byok = filterBySetup(all, { key: "byok" });
  assert.ok(byok.length > 0 && byok.every((record) => providerSetup(record).keyNeed === "byok"));
  const freeNoKey = filterBySetup(all, { key: "none", price: "free" });
  assert.ok(freeNoKey.length > 0 && freeNoKey.every((record) => providerSetup(record).price === "free" && providerSetup(record).keyNeed === "none"));
  assert.deepEqual(filterBySetup(all, { key: "bogus", price: "bogus" }), all, "unknown values are ignored");
});

test("setup panel shows names and safe docs links, never inputs or values", () => {
  for (const record of MASTER_SOURCE_REGISTRY) {
    const html = setupPanelHtml(record);
    assert.doesNotMatch(html, /<(input|textarea|form|select|button)\b/i, record.id);
    for (const [, href] of html.matchAll(/href="([^"]*)"/g)) assert.match(href, /^https?:\/\//, `${record.id}: ${href}`);
    for (const name of record.environmentVariables) assert.ok(html.includes(`<code>${name}</code>`), `${record.id}: ${name}`);
  }
  const planted = ["portal", "Planted", "Value", "93bd"].join("");
  const previous = process.env.EIA_API_KEY;
  process.env.EIA_API_KEY = planted;
  try {
    assert.ok(!setupPanelHtml(sourceById("eia-open-data")).includes(planted), "server values never reach the panel");
  } finally {
    if (previous === undefined) delete process.env.EIA_API_KEY;
    else process.env.EIA_API_KEY = previous;
  }
  const hostile = setupPanelHtml({ ...sourceById("eia-open-data"), docsUrl: "javascript:alert(1)", coverage: "<img src=x>" });
  assert.doesNotMatch(hostile, /javascript:|<img/);
  assert.match(hostile, /Provider docs unavailable/);
});

test("the setup guide names every variable the registry records", async () => {
  const guide = await read("docs/PROVIDER_SETUP.md");
  for (const name of new Set(MASTER_SOURCE_REGISTRY.flatMap((record) => record.environmentVariables))) assert.ok(guide.includes(`\`${name}\``), `guide is missing ${name}`);
});

// Windows can hold the closed browser's throwaway profile for a while. Only that leftover folder
// is tolerated; any other close error still fails the test.
/** @param {{ close: () => Promise<void> } | undefined} page */
async function closePage(page) {
  try { await page?.close(); } catch (error) {
    if (error?.syscall !== "rm" || !["EPERM", "EBUSY", "ENOTEMPTY"].includes(error.code)) throw error;
  }
}

test("browser: quick picks filter the list, survive reload by URL and fit a phone", async () => {
  const { startSite } = await import("./golden/lib/site.mjs");
  const { launch } = await import("./golden/lib/browser.mjs");
  const site = await startSite();
  let page;
  const loaded = `document.querySelectorAll("#sourceList .source-card").length > 0 && /Registry loaded/.test(document.getElementById("sourceExplorerStatus").textContent)`;
  const ids = () => page.evaluate(`[...document.querySelectorAll("#sourceList .source-card")].map((card) => card.dataset.sourceId)`);
  const expected = (filters) => filterBySetup(MASTER_SOURCE_REGISTRY, filters).map((record) => record.id);
  const open = async (path) => {
    await page.evaluate(`location.href = ${JSON.stringify(site.origin + path)}`);
    await page.waitFor(`location.pathname + location.search !== "blank" && ${loaded}`, 20_000);
  };
  try {
    page = await launch();
    await page.size(390, 844, true);
    await open("/sources");
    await page.click('[data-quick-pick="byok"]');
    await page.waitFor(`location.search.includes("key=byok") && ${loaded}`);
    assert.deepEqual(await ids(), expected({ key: "byok" }));
    assert.equal(await page.evaluate(`document.querySelector('[data-quick-pick="byok"]').getAttribute("aria-pressed")`), "true");
    assert.equal(await page.evaluate(`document.getElementById("keyFilter").value`), "byok");

    const layout = /** @type {any} */ (await page.evaluate(`({
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      short: [...document.querySelectorAll("[data-quick-pick]")].filter((button) => button.getBoundingClientRect().height < 44).length,
    })`));
    assert.ok(layout.overflow <= 0, `page scrolls sideways by ${layout.overflow}px`);
    assert.equal(layout.short, 0, "quick picks are at least 44px tall");

    await page.click('[data-source-id="nasa-firms"]');
    await page.waitFor(`document.body.classList.contains("sheet-open")`);
    const panel = String(await page.evaluate(`document.querySelector("#sourceDetail .setup-panel").textContent`));
    assert.match(panel, /Bring your own key/);
    assert.match(panel, /NASA_FIRMS_MAP_KEY/);
    assert.equal(await page.evaluate(`document.querySelectorAll("#sourceDetail input, #sourceDetail textarea").length`), 0);
    assert.ok(Number(await page.evaluate(`document.getElementById("sourceDetail").scrollWidth - document.getElementById("sourceDetail").clientWidth`)) <= 0, "detail does not scroll sideways");
    await page.press("Escape");

    await open("/sources?key=none&price=free");
    assert.deepEqual(await ids(), expected({ key: "none", price: "free" }));
    await page.click('[data-quick-pick="any"]');
    await page.waitFor(`!location.search.includes("key=") && !location.search.includes("price=") && ${loaded}`);
    assert.equal((/** @type {string[]} */ (await ids())).length, MASTER_SOURCE_REGISTRY.length);

    // A second search starts from the whole list, not from what the first one left.
    await open("/sources?q=usgs");
    const first = /** @type {string[]} */ (await ids());
    assert.ok(first.length && first.length < MASTER_SOURCE_REGISTRY.length);
    await page.evaluate(`(() => { const box = document.getElementById("sourceSearch"); box.value = "noaa"; box.dispatchEvent(new Event("input", { bubbles: true })); })()`);
    assert.deepEqual(await ids(), filterSources(MASTER_SOURCE_REGISTRY, { q: "noaa" }).map((record) => record.id));
    assert.ok((/** @type {string[]} */ (await ids())).some((id) => !first.includes(id)), "the search finds sources the first one hid");
    assert.deepEqual(page.errors, []);
  } finally {
    // An open server would hang the run, so it closes even when closing the page throws.
    try { await closePage(page); } finally { await site.close(); }
  }
});

test("official opt-in RSS feeds require switches without credentials in the public registry", () => {
  for (const name of ["security", "weather", "health-humanitarian", "positive-development"]) {
    const source = sourceById("official-" + name + "-rss-feeds");
    assert.equal(source.status, "configuration-required");
    assert.equal(source.credentialRequired, false);
    assert.equal(providerSetup(source).keyNeed, "none");
  }
});
