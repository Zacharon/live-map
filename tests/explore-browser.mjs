// Run with node --test tests/explore-browser.mjs on a machine with Chromium or Edge.
import test from 'node:test';
import assert from 'node:assert/strict';
import {launch} from './golden/lib/browser.mjs';
import {startSite} from './golden/lib/site.mjs';
import {installUpstream} from './golden/lib/upstream.mjs';

test('a visitor can explore an orbit, replay a contact and inspect a local price file',async()=>{
  installUpstream();
  const site=await startSite();
  let page;
  try {
    page=await launch();
    await page.addInitScript("localStorage.setItem('live-map-onboarded-v1','1')");
    await page.size(1440,900,false);
    await page.go(site.origin+'/?demo=foundation');
    await page.waitFor("document.querySelector('.earth-relief canvas')");
    await page.click('[data-space-lens]');
    await page.waitFor("document.querySelector('#orbitDesk output').textContent.includes('2019-06-05')");
    await page.click('[data-preset="flights"]');
    await page.waitFor("document.querySelector('[data-contact-id]')");
    await page.click('[data-contact-id]');
    await page.click('[data-track-play]');
    await page.waitFor("document.querySelector('#contactDetail').innerText.includes('Replay')");
    await page.click('[data-track-end]');
    await page.waitFor("!document.querySelector('#contactDetail').innerText.includes('Replay')");
    await page.click('[data-markets]');
    await page.evaluate(`(()=>{
      const el=document.querySelector('#marketsDialog input');
      const transfer=new DataTransfer();
      transfer.items.add(new File(['date,symbol,venue,currency,close\\n2024-01-01,TEST,XNYS,USD,2\\n2024-01-02,TEST,XNYS,USD,4'],'example.csv'));
      el.files=transfer.files;
      el.dispatchEvent(new Event('change'));
    })()`);
    await page.waitFor("document.querySelector('#marketsDialog svg') && document.querySelector('#marketsDialog').innerText.includes('2 closes')");
    await page.click('[data-remove-closes]');
    assert.equal(await page.evaluate("document.querySelector('#marketsDialog svg')===null"),true);
    await page.click('#marketsDialog form button');
    await page.click('[data-preset="explore"]');
    await page.click('[data-local-nav]');
    await page.click('[data-city=seattle]');
    await page.waitFor("location.search.includes('scope=viewport')");
    await page.click('[data-local-clear]');
    await page.waitFor("!location.search.includes('scope=viewport')");
    await page.size(390,844,true);
    await page.click('[data-phone-sheet=more]');
    await page.click('#moreSheet [data-space-lens]');
    await page.waitFor("document.querySelector('#orbitDesk').getBoundingClientRect().height > 0");
    await page.click('[data-phone-sheet=more]');
    await page.click('[data-markets]');
    await page.waitFor("document.querySelector('#marketsDialog').open");
    assert.equal(await page.evaluate("document.querySelector('#marketsDialog').scrollWidth <= document.querySelector('#marketsDialog').clientWidth"),true);
    assert.deepEqual(page.errors,[]);
  } finally {
    try {await page?.close();} finally {await site.close();}
  }
});
