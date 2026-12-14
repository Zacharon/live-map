import assert from "node:assert/strict";
import { launch } from "./golden/lib/browser.mjs";
import { startSite } from "./golden/lib/site.mjs";
import { osintEvent } from "../src/lib/feeds/index.js";
const now = Date.now();
let revision = 0;
function make(id, source, lon, lat, age) {
  return osintEvent({
    provider: source,
    sourceName: source,
    id,
    category: "earthquake",
    title: "Test " + id,
    longitude: lon,
    latitude: lat,
    startedAt: now - age,
    sourceUrl: "https://earthquake.usgs.gov/earthquakes/eventpage/" + id,
    severityScore: 55,
  });
}
function events() {
  const a = make("first", "usgs", -60, -3, 50000);
  a.related = [make("linked", "gdacs", -60, -3, 100000)];
  if (revision) a.title = "Title updated";
  const b = make("second", "usgs", 24.95, 60.18, 7200000);
  return revision ? [a, b, make("fresh", "usgs", -60.01, -3, 20000)] : [a, b];
}
const site = await startSite({
  apiOverride: (url) =>
    url.pathname === "/api/impact-feeds"
      ? Response.json({ data: { reports: events(), events: [], search: [] }, sourceStatus: {} })
      : undefined,
});
const page = await launch();
try {
  await page.addInitScript(
    "window.requests=[];const realFetch=window.fetch;window.fetch=(u,opts)=>{window.requests.push([String(u),opts?.body]);return realFetch(u,opts)}",
  );
  await page.size(1366, 768);
  const url = site.origin + "/impact.html?public=1";
  const view = (id) => page.click("#insightTabs [data-view=" + id + "]");
  const select = (id, value) =>
    page.evaluate(
      "(()=>{const el=document.getElementById(" +
        JSON.stringify(id) +
        ");el.value=" +
        JSON.stringify(value) +
        ';el.dispatchEvent(new Event("change"))})()',
    );
  const add = async (name) => {
    await page.evaluate(
      '(()=>{const el=document.getElementById("compareQuery");el.focus();el.value=' +
        JSON.stringify(name) +
        ';el.dispatchEvent(new Event("input"))})()',
    );
    await page.waitFor(
      'document.querySelector("#compareOptions button")?.textContent.includes(' + JSON.stringify(name) + ")",
    );
    await page.click("#compareOptions button");
  };
  await page.go(url);
  await page.waitFor("__LIVE_MAP__.metrics.refreshMs && __LIVE_MAP__.count===7");
  await view("coverage");
  await page.waitFor("__LIVE_MAP__.coverageCells===2&&__LIVE_MAP__.instances===0");
  await page.click("#cellDetails .cellButton");
  await page.waitFor('document.querySelector("#cellDetails").innerText.includes("Test first")');
  await select("analysisWindow", "1");
  await page.waitFor("__LIVE_MAP__.coverageCells===1");
  await select("power", "flat");
  await page.waitFor('__LIVE_MAP__.renderer==="2D" && __LIVE_MAP__.coverageCells===1');
  await page.click("#layers button:first-child");
  await page.waitFor("__LIVE_MAP__.coverageCells===0");
  await page.click("#all");
  await select("analysisWindow", "24");
  await view("briefing");
  await page.click("#briefingPane .insightReport");
  await page.waitFor('document.querySelectorAll(".historyStep.report").length===2');
  assert.match(await page.evaluate('document.querySelector(".historyStep").innerText'), /gdacs/);
  await page.click("#close");
  await page.click("#briefingPane .row button");
  revision = 1;
  await page.click("#refresh");
  await page.waitFor('document.querySelector("#briefingPane").innerText.includes("2 changes")');
  await page.click("#briefingPane .insightReport:nth-of-type(2)");
  await page.waitFor('document.querySelector(".evidenceStream")?.innerText.includes("Report revised")');
  await page.click("#close");
  await view("compare");
  await add("Manaus");
  await add("Helsinki");
  await page.waitFor('document.querySelectorAll(".placeColumn").length===2');
  assert.deepEqual(
    await page.evaluate(
      'Array.from(document.querySelectorAll(".placeColumn > div > strong"),e=>e.innerText)',
    ),
    ["2", "1"],
  );
  await select("intervalSelect", "11");
  await page.waitFor('document.querySelectorAll(".compareBars [aria-pressed=true]").length===2');
  assert.equal(
    await page.evaluate('JSON.stringify(window.requests).toLowerCase().includes("manaus")'),
    false,
  );
  assert.equal(await page.evaluate('JSON.stringify(window.requests).includes("moving-objects")'), false);
  await page.click("#watchCenter");
  await page.waitFor('!document.querySelector("#settings").hidden');
  await page.evaluate(
    'document.querySelector("[data-add=zones] input[name=name]").value="localzoneprobe";document.querySelector("[data-add=zones]").requestSubmit()',
  );
  await page.waitFor('document.querySelector("#zoneChoices").textContent.includes("localzoneprobe")');
  await page.click("#dismiss");
  await page.click("#zoneChoices button");
  await page.waitFor('document.querySelector("#comparisons").textContent.includes("localzoneprobe")');
  await page.click("#profile");
  await page.click("#lock");
  await page.waitFor('!document.querySelector("#insights").textContent.includes("localzoneprobe")');
  assert.equal(
    await page.evaluate(
      'JSON.stringify([window.requests,localStorage,window.__LIVE_MAP__]).includes("localzoneprobe")',
    ),
    false,
  );
  await page.click("#dismiss");
  await add("Manaus");
  await add("Helsinki");
  await page.size(390, 844);
  assert.ok(
    await page.evaluate(
      'document.querySelector("#drawer").scrollWidth<=document.querySelector("#drawer").clientWidth',
    ),
  );
  await page.go(url);
  await page.waitFor("__LIVE_MAP__.metrics.refreshMs && __LIVE_MAP__.count===8");
  await page.click("#reportsBtn");
  await view("briefing");
  await page.waitFor('document.querySelector("#briefingPane").innerText.includes("No changes")');
  await view("coverage");
  await page.click("#exitCoverage");
  await page.waitFor('__LIVE_MAP__.instances>0 && __LIVE_MAP__.situationView==="feed"');
  assert.deepEqual(page.errors, []);
  console.log(
    "PASS coverage, layer/window filters, 2D, revisions, evidence, local comparison, reload, mobile and query isolation",
  );
} finally {
  await page.close();
  await site.close();
}
