// Run against the local preview. Never reads profile data or changes provider settings.
import { launch } from "./golden/lib/browser.mjs";
const page = await launch();
try {
  await page.size(1920, 1080);
  await page.go("http://127.0.0.1:8796/impact.html?benchmark=10000");
  await page.waitFor("__LIVE_MAP__.metrics.refreshMs!==null", 30000);
  for (const mode of ["full", "low"]) {
    await page.evaluate(
      'document.getElementById("power").value="' +
        mode +
        '";document.getElementById("power").dispatchEvent(new Event("change"))',
    );
    await new Promise((resolve) => setTimeout(resolve, 7000));
    const result = await page.evaluate(
      `(()=>{const {frames,renderer,instances,metrics}=__LIVE_MAP__,a=frames.slice().sort((x,y)=>x-y),mean=a.reduce((s,n)=>s+n,0)/a.length;const rr=performance.getEntriesByType('resource'),api=rr.filter(r=>r.name.includes('/api/'));return {renderer,instances,metrics,dpr:devicePixelRatio,w:innerWidth,h:innerHeight,frames:a.length,mean,p95:a[Math.floor(.95*a.length)],fps:1000/mean,bytes:rr.reduce((s,n)=>s+n.transferSize,0)+performance.getEntriesByType('navigation')[0].transferSize,api:api.map(r=>[r.name.split('/').at(-1),r.responseStatus,r.transferSize,Math.round(r.duration)])}})()`,
    );
    console.log(JSON.stringify({ mode, ...result, errors: page.errors }));
    if (result.renderer !== "WebGL2" || result.instances !== 10000 || !result.frames)
      throw Error("Invalid benchmark");
  }
} finally {
  await page.close();
}
