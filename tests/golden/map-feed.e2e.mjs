// Golden path: map and report feed (index.html).
// One browser journey over the real page and the real /api/events handler,
// with every upstream provider stubbed:
// load -> list -> search -> select -> inspect -> original source -> export JSON
// -> back -> refresh ok -> refresh fails (rows kept) -> superseded refresh
// -> preset and saved view refetch their window -> cached fallback is not "online".
import assert from "node:assert/strict";
import { test } from "node:test";
import { installUpstream, usgsQuake } from "./lib/upstream.mjs";
import { startSite } from "./lib/site.mjs";
import { launch } from "./lib/browser.mjs";

/** @typedef {{ kind: "live" } | { kind: "down" } | { kind: "race", slow: object, fast: object, served: number }} ApiMode */

const now = Date.now();
const japan = usgsQuake(now).features[0];
const chile = usgsQuake(now, {
  title: "M 5.9 - Golden fixture, Chile", place: "Golden fixture, Chile",
  url: "https://earthquake.usgs.gov/earthquakes/eventpage/golden-quake-2",
}).features[0];
chile.id = "golden-quake-2";
chile.geometry.coordinates = [-71.5, -33.4, 20];

const upstream = installUpstream([
  (url) => (url.hostname === "earthquake.usgs.gov" ? Response.json({ type: "FeatureCollection", features: [japan, chile] }) : undefined),
  (url) => (url.hostname === "eonet.gsfc.nasa.gov" ? Response.json({ events: [] }) : undefined),
  (url) => (url.hostname === "api.weather.gov" ? Response.json({ features: [] }) : undefined),
]);

/** @type {ApiMode} */
let mode = { kind: "live" };
/** The hours parameter of every /api/events request the page made, in order. */
/** @type {(string | null)[]} */
const apiHours = [];
const pause = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));
const site = await startSite({
  apiOverride: (url) => {
    if (url.pathname !== "/api/events") return undefined;
    apiHours.push(url.searchParams.get("hours"));
    switch (mode.kind) {
      case "live": return undefined;
      case "down": return Response.json({ error: "golden-outage" }, { status: 503 });
      case "race": {
        const first = mode.served++ === 0;
        const body = first ? mode.slow : mode.fast;
        return /** @type {Response} */ (/** @type {unknown} */ (pause(first ? 1500 : 50).then(() => Response.json(body))));
      }
    }
  },
});
const page = await launch();

const rows = "new Set([...document.querySelectorAll('#eventList [data-event-detail]')].map((e) => e.dataset.eventDetail))";
const listText = "document.querySelector('#eventList').textContent";
const param = (/** @type {string} */ name) => `new URLSearchParams(location.search).get(${JSON.stringify(name)})`;

try {
  // Downloads become inspectable: capture blob text instead of saving files.
  await page.addInitScript(`
    window.__downloads = [];
    const blobs = new Map();
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => { const href = create(blob); blobs.set(href, blob); return href; };
    HTMLAnchorElement.prototype.click = function () {
      const blob = blobs.get(this.href);
      if (this.download && blob) blob.text().then((text) => window.__downloads.push({ name: this.download, text }));
    };
  `);

  test("loads every report from the API into the list", async () => {
    await page.go(`${site.origin}/?hours=24&view=feed`);
    await page.waitFor(`${rows}.size === 2`);
    const text = /** @type {string} */ (await page.evaluate(listText));
    assert.match(text, /Golden fixture, Japan/);
    assert.match(text, /Golden fixture, Chile/);
  });

  test("search finds one report and not the other", async () => {
    await page.evaluate("document.querySelector('#globalSearch').focus()");
    await page.type("Chile");
    await page.waitFor("!document.querySelector('#globalSearchResults').hidden");
    const results = /** @type {string} */ (await page.evaluate("document.querySelector('#globalSearchResults').textContent"));
    assert.match(results, /Chile/);
    assert.doesNotMatch(results, /Japan/);
    await page.evaluate("(() => { const s = document.querySelector('#globalSearch'); s.value = ''; s.dispatchEvent(new Event('input', { bubbles: true })); s.blur(); })()");
  });

  test("selecting a report opens its inspector, deep link and original source", async () => {
    await page.click('#eventList [data-event-detail="usgs:golden-quake-1"]');
    await page.waitFor(`${param("event")} === "usgs:golden-quake-1"`);
    await page.waitFor("document.querySelector('.v2-detail-title')?.textContent === 'M 6.2 - Golden fixture, Japan'");
    /** @type {{ href: string, target: string, rel: string } | null} */
    const link = /** @type {any} */ (await page.evaluate(`(() => {
      const a = [...document.querySelectorAll('a')].find((el) => el.textContent.trim() === 'Open original source');
      return a ? { href: a.href, target: a.target, rel: a.rel } : null;
    })()`));
    assert.deepEqual(link, { href: japan.properties.url, target: "_blank", rel: "noopener noreferrer" });
  });

  test("exporting the report downloads JSON evidence for that report", async () => {
    // Export sits in a collapsed section of the inspector; open it as a user would.
    await page.click(".v2-event-detail details:has(.v2-artifact) > summary");
    await page.click('[data-v2-artifact-action="download-json"]');
    await page.waitFor("window.__downloads.length === 1");
    /** @type {{ name: string, text: string }} */
    const download = /** @type {any} */ (await page.evaluate("window.__downloads[0]"));
    assert.match(download.name, /\.json$/);
    assert.match(download.text, /golden-quake-1/);
    assert.match(download.text, /earthquake\.usgs\.gov\/earthquakes\/eventpage\/golden-quake-1/);
    JSON.parse(download.text);
  });

  test("back closes the inspector and clears the deep link", async () => {
    await page.click(".inspector-back");
    await page.waitFor(`${param("event")} === null`);
  });

  test("manual refresh reports its outcome and keeps the reports", async () => {
    await page.click("#refreshNow");
    await page.waitFor("/refreshed/i.test(document.querySelector('#refreshNow').textContent)");
    assert.equal(await page.evaluate(`${rows}.size`), 2);
  });

  test("a failed refresh says so and keeps the reports already shown", async () => {
    mode = { kind: "down" };
    await page.waitFor("!document.querySelector('#refreshNow').disabled");
    await page.click("#refreshNow");
    await page.waitFor("document.querySelector('#refreshNow').textContent === 'Refresh failed'");
    assert.equal(await page.evaluate(`${rows}.size`), 2);
    assert.match(/** @type {string} */ (await page.evaluate("document.querySelector('#systemStatus').textContent")), /Feed unavailable/);
  });

  test("a slow older response never overwrites a newer one", async () => {
    mode = { kind: "live" };
    const payload = /** @type {any} */ (await (await fetch(`${site.origin}/api/events?hours=24`)).json());
    /** @param {string} title */
    const retitled = (title) => ({
      ...payload,
      events: payload.events.map((/** @type {any} */ e, /** @type {number} */ i) => (i === 0 ? { ...e, title } : e)),
      canonicalEvents: payload.canonicalEvents.map((/** @type {any} */ e, /** @type {number} */ i) => (i === 0 ? { ...e, title } : e)),
    });
    mode = { kind: "race", slow: retitled("Golden stale response"), fast: retitled("Golden newer response"), served: 0 };
    await page.waitFor("!document.querySelector('#refreshNow').disabled");
    await page.click("#refreshNow");
    // Changing the window starts a second request while the first is in flight.
    await page.evaluate("(() => { const s = document.querySelector('#timeWindow'); s.value = '72'; s.dispatchEvent(new Event('change', { bubbles: true })); })()");
    await page.waitFor(`${listText}.includes('Golden newer response')`);
    await pause(2000);
    assert.doesNotMatch(/** @type {string} */ (await page.evaluate(listText)), /Golden stale response/);
  });

  test("applying a preset with a different window fetches that window", async () => {
    mode = { kind: "live" };
    await page.waitFor("!document.querySelector('#refreshNow').disabled");
    assert.equal(await page.evaluate("document.querySelector('#timeWindow').value"), "72");
    const before = apiHours.length;
    await page.click('.workspace-presets [data-preset="disasters"]');
    await page.waitFor("document.querySelector('#timeWindow').value === '168'");
    await pause(800);
    assert.deepEqual(apiHours.slice(before), ["168"], "the one-week Hazards preset requested /api/events?hours=168");
    assert.equal(await page.evaluate(param("hours")), "168");
  });

  test("applying a saved view with a different window fetches that window", async () => {
    await page.evaluate(`(() => {
      localStorage.setItem("live-map-saved-views-v1", JSON.stringify([{ name: "Golden month", dashboard: "primary", sort: "recently-updated", groupBy: "domain", domains: [], hours: 720 }]));
    })()`);
    await page.go(`${site.origin}/?hours=24&view=feed`);
    await page.waitFor(`${rows}.size === 2 && !document.querySelector('#refreshNow').disabled`);
    const before = apiHours.length;
    await page.evaluate("(() => { const s = document.querySelector('#savedViews'); s.value = 'Golden month'; s.dispatchEvent(new Event('change', { bubbles: true })); })()");
    await page.waitFor("document.querySelector('#timeWindow').value === '720'");
    await pause(800);
    assert.deepEqual(apiHours.slice(before), ["720"], "the saved month view requested /api/events?hours=720");
    await page.waitFor(`${rows}.size === 2`);
  });

  test("when live requests fail and cached reports are shown, nothing says the feed is online", async () => {
    mode = { kind: "down" };
    await page.go(`${site.origin}/?hours=24&view=feed`);
    await page.waitFor(`/Feed unavailable/.test(document.querySelector('#systemStatus').textContent) && ${rows}.size === 2`);
    const header = /** @type {string} */ (await page.evaluate("document.querySelector('#systemStatus').textContent"));
    assert.match(header, /Feed unavailable/);
    assert.doesNotMatch(header, /Feed online|Operational/);
    assert.match(/** @type {string} */ (await page.evaluate("document.querySelector('#sourceHealth').textContent")), /cached/i);
    const panel = /** @type {string} */ (await page.evaluate("document.querySelector('#publicDataStatus').textContent"));
    assert.doesNotMatch(panel, /Operational|Feed online/, `public data status: ${panel}`);
    /** @type {{ systemStatus: string, sources: { ok: unknown, status: unknown }[] }} */
    const status = /** @type {any} */ (await page.evaluate(`import("/src/state.js").then(({ state }) => ({
      systemStatus: state.systemStatus,
      sources: Object.values(state.sourceStatus || {}).map((s) => ({ ok: s.ok, status: s.status })),
    }))`));
    assert.notEqual(status.systemStatus, "operational");
    assert.ok(status.sources.length > 0, "the cached source list is kept");
    for (const source of status.sources) {
      assert.notEqual(source.ok, true, `cached source reported live: ${JSON.stringify(source)}`);
      assert.notEqual(source.status, "operational");
    }
  });

  test("no uncaught page errors and no unstubbed upstream reached", () => {
    assert.deepEqual(page.errors, []);
    const hosts = new Set(upstream.calls.map((call) => call.host));
    assert.ok(hosts.has("earthquake.usgs.gov"));
  });
} finally {
  test("teardown", async () => {
    await page.close();
    await site.close();
    upstream.restore();
  });
}
