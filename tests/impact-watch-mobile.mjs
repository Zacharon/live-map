// Real Watch UI with enough fixture cards for a return-to-scroll check.
import assert from "node:assert/strict";
import { installUpstream, usgsQuake } from "./golden/lib/upstream.mjs";
import { startSite } from "./golden/lib/site.mjs";
import { launch } from "./golden/lib/browser.mjs";

const features = Array.from({ length: 14 }, (_, i) => {
  const quake = usgsQuake(Date.now() - i * 60000, {
    title: "M 5.1 - Mobile report number " + i,
    place: "Test town " + i,
  }).features[0];
  quake.id = "watch-" + i;
  quake.geometry.coordinates = [-120 + i * 9, 20 + i, 20];
  return quake;
});
const upstream = installUpstream([
  (url) =>
    url.hostname === "earthquake.usgs.gov"
      ? Response.json({ type: "FeatureCollection", features })
      : undefined,
]);
const site = await startSite();
const page = await launch();
try {
  for (const [width, height] of [
    [390, 844],
    [320, 667],
    [844, 390],
    [768, 1024],
  ]) {
    await page.size(width, height);
    await page.go(site.origin + "/index.html?basemap=dark");
    await page.waitFor('document.querySelectorAll("#eventList .event-title-button").length>=5');
    await page.click("[data-mobile-pane=feed]");
    await page.waitFor(
      'document.getElementById("reportTools").getBoundingClientRect().height>=40 && document.getElementById("eventDrawer").getBoundingClientRect().left===0',
    );
    assert.ok(
      await page.evaluate(
        'document.getElementById("eventDrawer").getBoundingClientRect().bottom-document.getElementById("eventList").getBoundingClientRect().top>innerHeight*0.24',
      ),
    );
    await page.click("#reportTools");
    assert.ok(
      await page.evaluate(
        'document.querySelector("#watchOperator").offsetHeight>0 && document.querySelector("#eventDrawer").scrollWidth<=innerWidth',
      ),
    );
    await page.click("#reportTools");
    const scroll = 'document.querySelector("#eventDrawer").scrollTop';
    await page.evaluate(
      'document.querySelectorAll("#eventList .event-title-button")[4].scrollIntoView({block:"center"})',
    );
    const before = await page.evaluate(scroll);
    assert.ok(before > 0);
    await page.evaluate('document.querySelectorAll("#eventList .event-title-button")[4].click()');
    await page.waitFor('document.querySelector(".inspector-back")?.offsetWidth>0');
    assert.equal(await page.evaluate(scroll), 0);
    await page.evaluate('document.querySelector("#eventDetailDrawer").scrollTop=500');
    assert.ok(
      await page.evaluate(
        'document.querySelector(".inspector-back").getBoundingClientRect().top>=0 && document.querySelector("#eventDetailDrawer").scrollWidth<=innerWidth',
      ),
    );
    await page.click(".inspector-back");
    await page.waitFor('document.querySelector("#eventList").offsetHeight>0');
    assert.ok(Math.abs(before - (await page.evaluate(scroll))) <= 1);
    console.log("PASS Watch reports, controls and return position", width, height);
  }
  assert.deepEqual(page.errors, []);
} finally {
  await page.close();
  await site.close();
  upstream.restore();
}
