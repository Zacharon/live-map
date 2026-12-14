// Run with the local --impact preview. Measures browser rAF intervals while
// zooming across current public reports. This is separate from the 10k stress test.
import assert from "node:assert/strict";
import { launch } from "./golden/lib/browser.mjs";
const page = await launch();
try {
  await page.size(1920, 1080);
  await page.go("http://127.0.0.1:8796/impact.html?public=1");
  await page.waitFor("window.__LIVE_MAP__?.metrics.refreshMs && __LIVE_MAP__.count>5", 30000);
  await page.evaluate(
    'document.querySelector("#power").value="full";document.querySelector("#power").dispatchEvent(new Event("change"))',
  );
  await page.evaluate(
    'document.querySelector("#search").focus();document.querySelector("#search").value="Manaus";document.querySelector("#search").dispatchEvent(new Event("input"))',
  );
  await page.waitFor('document.querySelector(".placeResult")?.textContent.includes("Manaus")');
  await page.click(".placeResult");
  await page.waitFor(
    '__LIVE_MAP__.feedScope==="screen" && document.querySelector("#centerNote").innerText.includes("-3.10")',
  );
  for (const region of ["Manaus", "world"]) {
    if (region === "world") await page.click("#reset");
    await new Promise((resolve) => setTimeout(resolve, 1800));
    const metrics = await page.evaluate(`(async()=>{
    const c=document.querySelector("#overlay"), frames=[];
    // Synthetic PointerEvents have no active UA pointer, so use the same wheel
    // handler a trackpad invokes. Equal deltas return to the original scale.
    const tick=()=>new Promise(requestAnimationFrame);
    let last=await tick(),started=last,i=0;
    while(last-started<5000){
     c.dispatchEvent(new WheelEvent("wheel",{deltaY:i++%24<12?-12:12,cancelable:true}));
     const now=await tick();frames.push(now-last);last=now;
    }
    frames.sort((a,b)=>a-b);
    const state=window.__LIVE_MAP__;
    return {renderer:state.renderer,loaded:state.count,instances:state.instances,frames:i,mean:(last-started)/i,fps:1000*i/(last-started),p95:frames[Math.floor(i*.95)],over50:frames.filter(t=>t>50).length,sample:state.sample}
   })()`);
    await page.waitFor("!window.__LIVE_MAP__.moving");
    const detail = await page.evaluate(
      '(()=>{const {backgroundPasses,retainedPasses}=__LIVE_MAP__;return {backgroundPasses,retainedPasses,restored:document.querySelector("#earth").width===document.querySelector("#terrain").width}})()',
    );
    assert.ok(detail.retainedPasses < detail.backgroundPasses);
    assert.equal(detail.restored, true);
    console.log(JSON.stringify({ region, ...metrics, ...detail }));
    assert.equal(metrics.renderer, "WebGL2");
    assert.equal(metrics.sample, false);
  }
  assert.deepEqual(page.errors, []);
} finally {
  await page.close();
}
