// What does the page say about aircraft and vessels when no position can come? In a real browser.
import assert from 'node:assert/strict';
import test from 'node:test';
import {launch} from './golden/lib/browser.mjs';
import {startSite} from './golden/lib/site.mjs';
import {installUpstream} from './golden/lib/upstream.mjs';
import {NO_TRACKING_HERE} from '../src/moving-objects/contact-history.js';

test('the tracking line tells a missing service from a failed one, and asks a missing one only once',async context=>{
  installUpstream();
  let answer=null, asked=0;
  const site=await startSite({apiOverride:url=>{
    if (url.pathname!=='/api/moving-objects') return undefined;
    asked+=1;
    return answer();
  }});
  context.after(()=>site.close());
  const page=await launch();
  context.after(()=>page.close());
  await page.addInitScript("localStorage.setItem('live-map-onboarded-v1','1')");
  const shows=text=>page.waitFor(`document.querySelector('#contactStatus').textContent.includes(${JSON.stringify(text)}) && document.querySelector('#trackingStatus').textContent.includes(${JSON.stringify(text)})`);
  const switchAircraft=on=>page.evaluate(`(()=>{const box=document.querySelector('#aircraftToggle');box.checked=${on};box.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  const local=site.origin+'/?mapState=1&lat=60.1&lon=24.9&zoom=9&tracking=aircraft,vessels';

  answer=()=>Response.json({error:'rate-limited'},{status:429});
  await page.go(local);
  await shows('aircraft coverage unknown · Tracking service unavailable');
  // It comes back: the line follows, so a failure is not remembered as "not here".
  answer=()=>Response.json({data:{data:[],providerStatus:{'adsb-lol':{ok:true,status:'live'}}}});
  await switchAircraft(false);
  await switchAircraft(true);
  await shows('0 aircraft in view');

  // Switched off after a failure and on again: until the answer arrives it is waiting, not failed.
  answer=()=>Response.json({error:'rate-limited'},{status:429});
  await switchAircraft(false);
  await switchAircraft(true);
  await shows('aircraft coverage unknown · Tracking service unavailable');
  answer=()=>new Promise(()=>{});
  await switchAircraft(false);
  await page.evaluate("(()=>{const box=document.querySelector('#vesselToggle');box.checked=false;box.dispatchEvent(new Event('change',{bubbles:true}));})()");
  await switchAircraft(true);
  await page.evaluate("window.dispatchEvent(new CustomEvent('live-map-render-request'))"); // any redraw
  await shows('aircraft coverage unknown · Awaiting source');

  answer=()=>Response.json({error:'not-found'},{status:404});
  await page.go(local);
  await shows(NO_TRACKING_HERE);
  const before=asked;
  await switchAircraft(false);
  await switchAircraft(true);
  await shows(NO_TRACKING_HERE);
  assert.equal(asked,before,'a host without the address is not asked again');
  assert.deepEqual(page.errors,[]);
});
