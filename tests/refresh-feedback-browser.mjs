// A redraw may arrive between request completion and the feedback timer.
import assert from 'node:assert/strict';
import test from 'node:test';
import {launch} from './golden/lib/browser.mjs';
import {startSite} from './golden/lib/site.mjs';
import {installUpstream} from './golden/lib/upstream.mjs';

test('a redraw preserves manual refresh feedback after success and failure',async context=>{
  installUpstream();
  let down=false;
  const site=await startSite({apiOverride:url=>down && url.pathname==='/api/events'
    ? Response.json({error:'outage'},{status:503}) : undefined});
  context.after(()=>site.close());
  const page=await launch();
  context.after(()=>page.close());
  await page.addInitScript("localStorage.setItem('live-map-onboarded-v1','1')");
  await page.go(site.origin+'/?hours=24&view=feed');
  await page.waitFor("!document.querySelector('#refreshNow').disabled && document.querySelector('#eventList [data-event-detail]')");
  for (const failure of [false,true]) {
    down=failure;
    const states=await page.evaluate(`new Promise(resolve=>{
      const button=document.querySelector('#refreshNow');
      const observer=new MutationObserver(()=>{
        if(button.disabled) return;
        observer.disconnect();
        const before=button.textContent;
        window.dispatchEvent(new CustomEvent('live-map-render-request'));
        resolve([before,button.textContent]);
      });
      observer.observe(button,{attributes:true,attributeFilter:['disabled']});
      button.click();
    })`);
    assert.match(states[0],failure?/Refresh failed/:/refreshed/i);
    assert.equal(states[1],states[0]);
  }
  assert.deepEqual(page.errors,[]);
});
