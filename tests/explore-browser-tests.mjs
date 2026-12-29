// Run with node --test tests/explore-browser-tests.mjs on a machine with Chromium or Edge.
import test from 'node:test';
import assert from 'node:assert/strict';
import {launch} from './golden/lib/browser.mjs';
import {startSite} from './golden/lib/site.mjs';
import {installUpstream} from './golden/lib/upstream.mjs';

test('a visitor can explore Space, replay a contact, compare prices, switch cities and filter sources',async context=>{
  installUpstream();
  const site=await startSite();
  context.after(()=>site.close());
  const page=await launch();
  context.after(()=>page.close());
  await page.addInitScript("localStorage.setItem('live-map-onboarded-v1','1')");
  await page.size(1440,900,false);
  await page.go(site.origin+'/?demo=foundation');
  await page.waitFor("document.querySelector('.earth-relief canvas')");
  await page.click('[data-space-lens]');
  await page.waitFor("document.querySelector('#orbitDesk output').textContent.includes('2019-06-05')");
  await page.click('[data-preset="flights"]');
  await page.waitFor("document.querySelector('[data-contact-id]')");
  // Force a map redraw between pressing and releasing the row. An unchanged
  // contact must stay mounted or the browser drops the click.
  await page.evaluate(`document.querySelector('#contactRoster').addEventListener('mousedown', () => {
    window.dispatchEvent(new CustomEvent('live-map-render-request'));
  }, {once:true})`);
  await page.click('[data-contact-id]');
  await page.click('[data-track-play]');
  await page.waitFor("document.querySelector('#contactDetail').innerText.includes('Replay')");
  // A playing replay redraws the panel every 1.1 s. A click that spans a redraw must still count.
  await page.click('[data-track-end]',1300);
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
  await page.waitFor("document.querySelector('[data-watchlist] [data-mkt-open]')");
  assert.equal(await page.evaluate("document.querySelectorAll('[data-published-list] [data-mkt-open]').length"),7);
  await page.click('[data-published-list] [data-mkt-open]');
  await page.waitFor("document.querySelector('[data-published-chart] svg')");
  await page.click('[data-remove-closes]');
  assert.equal(await page.evaluate("document.querySelector('[data-price-chart] svg')===null"),true);
  assert.equal(await page.evaluate("!!document.querySelector('[data-published-chart] svg')"),true);
  await page.click('#marketsDialog form button');
  await page.click('[data-preset="explore"]');
  await page.click('[data-local-nav]');
  await page.click('[data-city=seattle]');
  await page.waitFor("location.search.includes('scope=viewport')");
  await page.waitFor("document.querySelector('[data-city=seattle]').getAttribute('aria-pressed')==='true'");
  await page.waitFor("document.querySelector('[data-local-history=seattle] .local-bars')");
  assert.match(await page.evaluate("document.querySelector('.city-reference').textContent"),/Seattle/);
  await page.click('[data-city=chicago]');
  await page.waitFor("document.querySelector('[data-city=chicago]').getAttribute('aria-pressed')==='true'");
  assert.equal(await page.evaluate("document.querySelector('[data-city=seattle]').getAttribute('aria-pressed')"),'false');
  await page.waitFor("document.querySelector('[data-local-history=chicago] [data-local-required-notice]')");
  assert.equal(await page.evaluate("document.querySelectorAll('#localReports .local-bars').length"),0);
  await page.click('[data-local-clear]');
  await page.waitFor("!location.search.includes('scope=viewport')");
  assert.equal(await page.evaluate("document.querySelectorAll('.city-reference').length"),0);
  await page.size(390,844,true);
  async function openMore() {
    await page.click('button[data-phone-sheet=more]');
    // The tab expands before the sheet finishes sliding up. A click during the
    // transition can miss even after the browser helper's usual click delay.
    await page.waitFor(`(() => {
      const sheet = document.querySelector('#moreSheet');
      const style = getComputedStyle(sheet);
      return document.querySelector('button[data-phone-sheet=more][aria-expanded=true]') &&
        style.visibility === 'visible' && style.transform === 'none';
    })()`);
  }
  await openMore();
  await page.click('#moreSheet [data-space-lens]');
  await page.waitFor("document.querySelector('#orbitDesk').getBoundingClientRect().height > 0");
  await openMore();
  await page.click('#moreSheet [data-markets]');
  await page.waitFor("document.querySelector('#marketsDialog').open");
  assert.equal(await page.evaluate("document.querySelector('#marketsDialog').scrollWidth <= document.querySelector('#marketsDialog').clientWidth"),true);
  await page.click('#marketsDialog a[href="/sources"]');
  await page.waitFor("location.pathname==='/sources' && document.querySelector('#sourceList .source-card')");
  await page.click('[data-quick-pick=free]');
  await page.waitFor("location.search.includes('price=free') && document.querySelector('.source-card-setup')");
  assert.equal(await page.evaluate("Array.from(document.querySelectorAll('.source-card-setup')).every(row=>row.innerText.includes('Listed as free'))"),true);
  assert.deepEqual(page.errors,[]);
});
