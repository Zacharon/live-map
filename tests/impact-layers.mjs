import assert from "node:assert/strict";
import { launch } from "./golden/lib/browser.mjs";
import { startSite } from "./golden/lib/site.mjs";
import { osintEvent } from "../src/lib/feeds/index.js";
const data = ["earthquake", "storm", "vessel", "aircraft", "satellite", "infrastructure", "news"].map(
  (category, i) =>
    osintEvent({
      category,
      id: "report-" + i,
      title: "Synthetic geometry " + category,
      provider: "usgs",
      startedAt: Date.now() - 5000,
      longitude: -51 + i * 3,
      latitude: 24,
    }),
);
data.push(
  osintEvent({
    category: "earthquake",
    id: "brazil-only",
    provider: "usgs",
    title: "Manaus test quake",
    startedAt: Date.now() - 5000,
    longitude: -60,
    latitude: -3,
  }),
);
const site = await startSite({
  apiOverride: (url) =>
    url.pathname === "/api/impact-feeds"
      ? Response.json({
          data: {
            reports: data,
            events: [],
            search: [
              osintEvent({
                id: "s",
                provider: "eonet",
                title: "Archive only",
                geographic: false,
                startedAt: Date.now() - 2 * 86400000,
              }),
            ],
          },
          sourceStatus: {},
        })
      : undefined,
});
const page = await launch();
try {
  await page.addInitScript(
    `window.calls=[];const actual=window.fetch;window.fetch=(url,opts)=>{window.calls.push(JSON.stringify([String(url),opts?.body]));return actual(url,opts)}`,
  );
  await page.size(1366, 768);
  await page.go(site.origin + "/impact.html");
  await page.waitFor('__LIVE_MAP__.markerTypes.includes("earthquake")');
  await page.evaluate(
    'document.querySelector("#search").focus();document.querySelector("#search").value="manaus";document.querySelector("#search").dispatchEvent(new Event("input"))',
  );
  await page.waitFor('document.querySelector(".placeResult")?.textContent.includes("Manaus")');
  await page.click(".placeResult");
  await page.waitFor(
    '__LIVE_MAP__.feedScope==="screen" && __LIVE_MAP__.feedCount===1 && document.querySelector("#list").innerText.includes("Manaus test quake")',
  );
  assert.equal(
    await page.evaluate(
      'window.calls.some(entry=>entry.includes("manaus")||entry.includes("moving-objects"))',
    ),
    false,
  );
  await page.evaluate(
    'document.getElementById("viewScope").value="all";document.getElementById("viewScope").dispatchEvent(new Event("change"))',
  );
  await page.waitFor("__LIVE_MAP__.feedCount>1");
  await page.click("#reset");
  await page.waitFor('document.getElementById("centerNote").innerText.includes("23.00°")');
  await page.click("#refine summary");
  await page.click("#kinds [data-kind=storm]");
  await page.waitFor('!__LIVE_MAP__.markerTypes.includes("storm")');
  assert.ok(await page.evaluate('__LIVE_MAP__.markerTypes.includes("earthquake")'));
  await page.click("#incidentsOnly");
  await page.waitFor(
    '__LIVE_MAP__.incidentsOnly && !__LIVE_MAP__.mappedTypes.some(t=>["vessel","satellite","aircraft","passage"].includes(t)) && __LIVE_MAP__.instances>0',
  );
  assert.ok(await page.evaluate('__LIVE_MAP__.mappedTypes.includes("earthquake")'));
  await page.click("#incidentsOnly");
  await page.waitFor('!__LIVE_MAP__.incidentsOnly && __LIVE_MAP__.mappedTypes.includes("satellite")');
  assert.ok(await page.evaluate('!__LIVE_MAP__.mappedTypes.includes("storm")'));
  for (let i = 1; i <= 6; i++) await page.click("#layers button:nth-child(" + i + ")");
  await page.waitFor("__LIVE_MAP__.instances===0 && __LIVE_MAP__.labels===0");
  await page.click("#mine");
  await page.evaluate(
    'const field=document.querySelector("#keywords");field.value="Archive only";field.dispatchEvent(new Event("input"))',
  );
  await page.waitFor('document.querySelector("#list").innerText.includes("Archive only")');
  await page.click("#list .report");
  await page.waitFor('document.querySelector("#list").innerText.includes("No mapped position")');
  await page.evaluate(
    'document.querySelector("#close").click();document.querySelector("#keywords").value="private_search_marker";document.querySelector("#keywords").dispatchEvent(new Event("input"))',
  );
  assert.equal(
    await page.evaluate('window.calls.some(entry=>entry.includes("private_search_marker"))'),
    false,
  );
  await page.click("#all");
  await page.click("[data-case=jfk]");
  await page.waitFor("__LIVE_MAP__.paths>0");
  await page.click("#layers button:nth-child(2)");
  await page.waitFor('__LIVE_MAP__.paths===0 && !__LIVE_MAP__.markerTypes.includes("airspace")');
  await page.click("#all");
  await page.waitFor("__LIVE_MAP__.paths>0");
  assert.deepEqual(page.errors, []);
  console.log(
    "PASS independent category visibility, all six layers, labels, flight arcs, archive and query isolation",
  );
} finally {
  await page.close();
  await site.close();
}
