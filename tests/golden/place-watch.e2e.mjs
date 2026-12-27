// Golden path: watch a place, get exactly one alert for a new nearby report,
// stay quiet after a reload, and read a two-outlet story in Open reports.
// Real page and real /api/events handler; USGS and GDELT are local stubs and
// Notification is a recording stub.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { installUpstream, usgsQuake } from "./lib/upstream.mjs";
import { startSite } from "./lib/site.mjs";
import { launch } from "./lib/browser.mjs";
import { resetSourceAnswersForTests } from "../../src/data/providers/orchestrator.js";

/** @typedef {"A" | "ABC"} Fixture */
/** @typedef {{ title: string, body: string, tag: string }} Note */

process.env.GDELT_ENABLED = "true";
const now = Date.now();
const quake = (/** @type {string} */ id, /** @type {string} */ place, /** @type {number} */ lon, /** @type {number} */ lat, /** @type {number} */ mag) => {
  const feature = usgsQuake(now, { mag, title: `M ${mag} - ${place}`, place, url: `https://earthquake.usgs.gov/earthquakes/eventpage/${id}` }).features[0];
  feature.id = id;
  feature.geometry.coordinates = [lon, lat, 10];
  return feature;
};
const A = quake("golden-quake-1", "Golden harbour, Japan", 140.1, 35.6, 6.2);
const B = quake("golden-near", "Golden bay, Japan", 140.35, 35.85, 5.1); // about 36 km from A
const C = quake("golden-far", "Golden coast, Chile", -71.5, -33.4, 5.9);

/** @type {Fixture} */
let fixture = "A";
const headline = "Chile power outage leaves Santiago without electricity";
// Keep reports in the same six-hour storyline bucket regardless of test start time.
const storyTime = Math.floor(now / (6 * 3_600_000)) * 6 * 3_600_000;
const articles = ["outlet-one.example", "outlet-two.example"].map((domain, i) => ({
  url: `https://${domain}/news/chile-outage`, title: headline, domain, language: "English",
  seendate: new Date(storyTime - (2 - i) * 60_000).toISOString(),
}));

const upstream = installUpstream([
  (url) => (url.hostname === "earthquake.usgs.gov"
    ? Response.json({ type: "FeatureCollection", features: fixture === "A" ? [A] : [A, B, C] }) : undefined),
  (url) => (url.hostname === "eonet.gsfc.nasa.gov" ? Response.json({ events: [] }) : undefined),
  (url) => (url.hostname === "api.weather.gov" ? Response.json({ features: [] }) : undefined),
  (url) => (url.hostname === "api.gdeltproject.org"
    ? Response.json({ articles: (url.searchParams.get("query") ?? "").includes("internet outage") ? articles : [] }) : undefined),
]);
const site = await startSite();
const page = await launch();
after(async () => {
  await page.close();
  await site.close();
  upstream.restore();
  delete process.env.GDELT_ENABLED;
});

const pause = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));
const start = `${site.origin}/?hours=24&view=feed&lat=35.6&lon=140.1&zoom=7`;
const text = (/** @type {string} */ selector) => /** @type {Promise<string>} */ (page.evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ""`));
const notes = () => /** @type {Promise<Note[]>} */ (page.evaluate("window.__notes"));
const stored = () => /** @type {Promise<any[]>} */ (page.evaluate("JSON.parse(localStorage.getItem('liveMapPlaceWatches') || '[]')"));
// The alert check runs in the same task that re-enables the refresh button.
const settled = "!document.querySelector('#refreshNow').disabled";

await page.addInitScript(`
  window.__notes = [];
  // about:blank has no storage; the app's own origin does.
  const web = location.protocol.startsWith("http");
  const read = () => (web ? localStorage.getItem("__goldenNotify") : null);
  class GoldenNotification {
    constructor(title, options = {}) { window.__notes.push({ title, body: options.body, tag: options.tag }); }
    close() {}
    static get permission() { return read() === "granted" ? "granted" : "default"; }
    static requestPermission() { if (web) localStorage.setItem("__goldenNotify", "granted"); return Promise.resolve("granted"); }
  }
  window.Notification = GoldenNotification;
`);

test("the page loads report A and the watch form uses the map center", async () => {
  await page.go(start);
  await page.waitFor(`document.querySelector('#eventList [data-event-detail="usgs:golden-quake-1"]')`);
  await page.waitFor(settled);
  assert.match(await text("#placeWatchCenter"), /35\.60° N, 140\.10° E/);
});

test("turning on notifications and saving a watch lists it without alerting", async () => {
  await page.click("#placeWatchPanel > summary");
  await page.click("[data-place-watch-notify]");
  await page.waitFor("/Browser notifications on/.test(document.querySelector('#placeWatchNotify').textContent)");
  await page.click("#placeWatchName");
  await page.type("Golden harbour");
  await page.click("#placeWatchForm button[type=submit]");
  await page.waitFor("/Golden harbour/.test(document.querySelector('#placeWatchList').textContent)");
  assert.match(await text("#placeWatchList"), /Within 100 km of 35\.60° N, 140\.10° E/);
  assert.match(await text("#placeWatchList"), /1 mapped report in range now/);
  const [watch, ...rest] = await stored();
  assert.equal(rest.length, 0);
  assert.equal(watch.primed, true);
  assert.deepEqual(watch.seenEventIds, ["usgs:golden-quake-1"]);
  assert.deepEqual(await notes(), [], "creating a watch never alerts on what is already there");
  assert.equal(await page.evaluate("document.querySelector('#placeWatchBadge').hidden"), true);
  await page.click("#placeWatchPanel > summary"); // close it so the badge counts
});

test("a refresh with a new nearby report B and a far report C alerts once, for B", async () => {
  fixture = "ABC";
  // Two minutes later: the server's kept answers are over, so this refresh asks the sources again.
  resetSourceAnswersForTests();
  await page.click("#refreshNow");
  await page.waitFor(`document.querySelector('#eventList [data-event-detail="usgs:golden-far"]')`);
  await page.waitFor(`${settled} && /refreshed/i.test(document.querySelector('#refreshNow').textContent)`);
  await page.waitFor("window.__notes.length > 0");
  await pause(500);
  const [watch] = await stored();
  const fired = await notes();
  assert.equal(fired.length, 1);
  assert.match(fired[0].title, /^Near Golden harbour: M 5\.1 - Golden bay, Japan/);
  assert.match(fired[0].body, /km from your watched point\. Reported by .*Check the original source/);
  assert.equal(fired[0].tag, `${watch.id}:usgs:golden-near`);
  assert.equal(await page.evaluate("document.querySelector('#placeWatchBadge').hidden"), false);
  assert.equal(await text("#placeWatchBadge"), "1 new");
  assert.equal(await page.evaluate("document.querySelectorAll('#placeWatchAlerts [data-place-watch-event]').length"), 1);
  assert.equal(await page.evaluate("document.querySelector('#placeWatchAlerts [data-place-watch-event]').dataset.placeWatchEvent"), "usgs:golden-near");
  assert.deepEqual([...watch.seenEventIds].sort(), ["usgs:golden-near", "usgs:golden-quake-1"]);
  await page.click("#placeWatchPanel > summary");
  await page.waitFor("document.querySelector('#placeWatchBadge').hidden");
});

test("reloading with the same data restores the watch and sends nothing new", async () => {
  await page.go(start);
  await page.waitFor(`document.querySelector('#eventList [data-event-detail="usgs:golden-near"]')`);
  await page.waitFor(settled);
  await pause(500);
  assert.deepEqual(await notes(), []);
  assert.match(await text("#placeWatchList"), /Golden harbour/);
  assert.match(await text("#placeWatchList"), /2 mapped reports in range now/);
  assert.match(await text("#placeWatchNotify"), /Browser notifications on/);
  assert.equal(await page.evaluate("document.querySelector('#placeWatchBadge').hidden"), true);
  assert.equal((await stored()).length, 1);
});

test("Open reports shows one story from two outlets, placed by its headline", async () => {
  await page.click('[data-area="latest-intelligence"]');
  await page.waitFor("[...document.querySelectorAll('#eventList .story-card')].some((card) => card.textContent.includes('Chile power outage'))");
  /** @type {{ outlets: string, sources: string, places: string[], links: string[] }} */
  const story = /** @type {any} */ (await page.evaluate(`(() => {
    const card = [...document.querySelectorAll('#eventList .story-card')].find((c) => c.textContent.includes('Chile power outage'));
    const facts = Object.fromEntries([...card.querySelectorAll('.story-facts div')].map((d) => [d.querySelector('dt').textContent, d.querySelector('dd').textContent]));
    return {
      outlets: facts.Outlets,
      sources: card.querySelector('.story-sources').textContent,
      places: [...card.querySelectorAll('[data-story-place]')].map((b) => b.dataset.storyPlace),
      links: [...card.querySelectorAll('.story-report a')].map((a) => a.href),
    };
  })()`));
  assert.equal(story.outlets, "2");
  assert.match(story.sources, /outlet-one\.example/);
  assert.match(story.sources, /outlet-two\.example/);
  assert.deepEqual(story.places, ["CHL"]);
  assert.deepEqual(story.links.sort(), articles.map((a) => a.url).sort());
});

test("no page errors, and only stubbed upstreams answered", () => {
  assert.deepEqual(page.errors, []);
  const hosts = new Set(upstream.calls.map((call) => call.host));
  assert.ok(hosts.has("earthquake.usgs.gov"));
  assert.ok(hosts.has("api.gdeltproject.org"));
});
