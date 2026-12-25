// Markets terminal: dated ranges, chart reading, list sparklines, provider state, the
// rate selection event and the full-screen layout. Run: node --test tests/reference-markets-tests.mjs
// The last test drives a real browser (Chromium or Edge) like tests/explore-browser-tests.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  cursorFromKey, cursorFromPointer, difference, effectiveRange, moveCursor, plotMarkup, rangeOptions, rangePoints, rangeStart, readCloses, sparkline,
} from '../src/dashboards/closing-prices.js';
import { ECB_SNAPSHOT, ecbSeries } from '../src/dashboards/ecb-reference-rates.js';
import { renderWatchlist } from '../src/dashboards/finance-watchlist.js';
import { ageInDays, ageLabel, instrumentView, providerMarkup, rateKeyFor, tapeMarkup } from '../src/dashboards/finance-terminal.js';
import { createMarkets, SELECT_RATE_EVENT } from '../src/dashboards/finance-dashboard.js';

const published = ecbSeries();
const USD = published.get('EUR/USD · ECB · USD');
const DAY = 86400000;
const AFTER_LATEST = (days) => Date.parse('2026-12-11T12:00:00Z') + days * DAY;
const HEADER = 'date,symbol,venue,currency,close\n';
const clean = (html) => assert.doesNotMatch(html, /NaN|Infinity|undefined|null/);

test('ranges end on the latest observation and are offered only when older data exists', () => {
  assert.equal(rangeStart('2026-12-11', '1W'), '2026-12-04');
  assert.equal(rangeStart('2026-12-11', '1M'), '2026-11-11');
  assert.equal(rangeStart('2026-03-31', '1M'), '2026-02-28');
  assert.equal(rangeStart('2024-03-31', '1M'), '2024-02-29');
  assert.equal(rangeStart('2026-01-15', '3M'), '2025-10-15');
  assert.equal(rangeStart('2026-12-11', 'All'), null);
  // 65 business days, 2026-09-14 to 2026-12-11: 3M would start 2026-09-11, before the first rate.
  const enabled = Object.fromEntries(rangeOptions(USD).map((option) => [option.id, option.enabled]));
  assert.deepEqual(enabled, { '1W': true, '1M': true, '3M': false, '6M': false, '1Y': false, All: true });
  assert.equal(effectiveRange(USD, '6M'), 'All');
  const month = rangePoints(USD, '1M');
  assert.equal(month.length, 23);
  assert.equal(month[0].date, '2026-11-11');
  assert.equal(month.at(-1).date, '2026-12-11');
  assert.equal(rangePoints(USD, '1W').length, 6);
  assert.equal(rangePoints(USD, '3M'), USD);
});

test('changes keep the published precision and direction', () => {
  const month = rangePoints(USD, '1M');
  const change = difference(month[0], month.at(-1));
  assert.deepEqual([change.change, change.dir, change.text], [-0.0307, 'down', '-0.0307 (-2.76%)']);
  assert.equal(difference({ close: 2 }, { close: 2 }).dir, 'flat');
  assert.equal(difference({ close: 0.3 }, { close: 0.35 }).text, '+0.05 (+16.67%)');
});

test('the plot is a labelled slider over real observations', () => {
  const html = plotMarkup(USD, { column: 'Rate', label: 'EUR/USD · ECB · USD', noun: 'reference rates' });
  clean(html);
  assert.match(html, /role="slider"/);
  assert.match(html, /aria-valuemax="65" aria-valuenow="65"/);
  assert.match(html, /aria-valuetext="2026-12-11 · Rate 1\.082 · -0\.0731 \(-6\.33%\) since 2026-09-14"/);
  assert.match(html, /65 reference rates, 2026-09-14 to 2026-12-11/);
  assert.match(html, /mkt-ytag[^>]*>1\.082</);
  assert.equal((html.match(/class="mkt-xl/g) || []).length, 5);
  assert.match(html, /data-edge="start"[^>]*>2026-09-14</);
  assert.match(html, /data-edge="end"[^>]*>2026-12-11</);
  // A flat series still draws, a single observation says so instead of drawing a line.
  clean(plotMarkup([{ date: '2024-01-01', close: 7 }, { date: '2024-01-02', close: 7 }]));
  const one = plotMarkup([{ date: '2024-01-01', close: 7, text: '7.00' }]);
  assert.match(one, /One observation available: 2024-01-01 · 7\.00/);
  assert.doesNotMatch(one, /<svg/);
  assert.doesNotMatch(plotMarkup([{ date: '2024-01-01', close: 1 }, { date: '2024-01-02', close: 2, text: '<b>' }]), /<b>/);
});

test('keyboard and pointer reading move one observation at a time and stay in bounds', () => {
  assert.equal(cursorFromKey('ArrowLeft', 10, 65), 9);
  assert.equal(cursorFromKey('ArrowRight', 64, 65), 64);
  assert.equal(cursorFromKey('ArrowDown', 0, 65), 0);
  assert.equal(cursorFromKey('PageUp', 62, 65), 64);
  assert.equal(cursorFromKey('PageDown', 3, 65), 0);
  assert.equal(cursorFromKey('Home', 30, 65), 0);
  assert.equal(cursorFromKey('End', 3, 65), 64);
  assert.equal(cursorFromKey('a', 3, 65), null);
  const rect = { left: 100, width: 640 };
  assert.equal(cursorFromPointer(100, rect, 65), 0);
  assert.equal(cursorFromPointer(740, rect, 65), 64);
  assert.equal(cursorFromPointer(9999, rect, 65), 64);
  assert.equal(cursorFromPointer(420, rect, 65), 32);
  assert.equal(cursorFromPointer(420, { left: 0, width: 0 }, 65), 64);

  const attrs = {}, styles = {}, tip = { textContent: '', dataset: {}, style: { setProperty: (k, v) => { styles['tip' + k] = v; } } };
  const el = (name) => ({ setAttribute: (k, v) => { attrs[name + k] = v; }, style: { setProperty: (k, v) => { styles[name + k] = v; } } });
  const parts = { '[data-mkt-cross]': el('cross'), '[data-mkt-dot]': el('dot'), '[data-mkt-tip]': tip };
  const plot = { querySelector: (s) => parts[s], setAttribute: (k, v) => { attrs[k] = v; } };
  const readout = { textContent: '' };
  moveCursor(plot, USD, 0, { column: 'Rate', readout });
  assert.equal(attrs['aria-valuenow'], '1');
  assert.equal(attrs['aria-valuetext'], '2026-09-14 · Rate 1.1551');
  assert.equal(tip.textContent, '2026-09-14 · 1.1551');
  assert.equal(tip.dataset.flip, 'false');
  assert.equal(attrs.crossx1, '0.0');
  moveCursor(plot, USD, 64, { column: 'Rate', readout });
  assert.equal(readout.textContent, '2026-12-11 · Rate 1.082 · -0.0731 (-6.33%) since 2026-09-14');
  assert.equal(tip.dataset.flip, 'true');
  assert.equal(styles['dot--x'], 1);
});

test('list rows carry a sampled sparkline and a direction, and unknown history stays unknown', () => {
  const spark = sparkline(USD);
  assert.match(spark, /data-dir="down"/);
  assert.match(spark, /aria-hidden="true"/);
  assert.equal(sparkline([{ date: '2024-01-01', close: 1 }]), '');
  const long = Array.from({ length: 500 }, (_, i) => ({ date: '2024-01-01', close: 1 + i / 100 }));
  assert.equal(sparkline(long).match(/points="([^"]+)"/)[1].split(' ').length, 48);
  clean(sparkline([{ close: 3 }, { close: 3 }]));
  const html = renderWatchlist(readCloses(HEADER + '2024-01-01,AAA,XNYS,USD,10\n2024-01-02,AAA,XNYS,USD,12\n2024-01-03,NEW,XNAS,USD,5'),
    { removable: true, caption: 'Your imported watchlist' });
  assert.match(html, /<tr data-dir="up">[\s\S]*mkt-spark/);
  assert.match(html, /<tr data-dir="unknown">[\s\S]*One value/);
  assert.match(html, /<th scope="col" class="mkt-c-trend">Trend<\/th>/);
  assert.match(html, /data-mkt-sort="percent"/);
});

test('the selected instrument names its source, age and range figures from real rows', () => {
  const now = AFTER_LATEST(9);
  const html = instrumentView('EUR/USD · ECB · USD', USD, { source: 'ecb', range: '1M', now });
  clean(html);
  assert.match(html, /<h3 class="mkt-sym">EUR\/USD<\/h3>/);
  assert.match(html, /Source: ECB statistics\. US dollar per 1 euro/);
  assert.match(html, /Saved copy · not updated · not live/);
  assert.match(html, /data-age="stale">Latest rate 2026-12-11 · 9 days ago/);
  assert.match(html, /value="1\.082">1\.082<\/data> <span class="mkt-chg" data-dir="down">-0\.0035 \(-0\.32%\)<\/span> <small>vs 2026-12-10/);
  assert.match(html, /Range change<\/dt><dd><span data-dir="down">-0\.0307 \(-2\.76%\)<\/span> <small>since 2026-11-11/);
  assert.match(html, /High<\/dt><dd>1\.1127 <small>2026-11-11/);
  assert.match(html, /Low<\/dt><dd>1\.0801 <small>2026-12-04/);
  assert.match(html, /23 reference rates · low 1\.0801 · high 1\.1127/);
  assert.match(html, /data-mkt-range="1M" aria-pressed="true"/);
  assert.match(html, /data-mkt-range="3M" aria-pressed="false" title="3 months: needs older observations" disabled/);
  assert.match(instrumentView('EUR/USD · ECB · USD', USD, { source: 'ecb', now: AFTER_LATEST(1) }), /Saved copy · not live<\/span><span class="mkt-badge" data-age="recent">Latest rate 2026-12-11 · 1 day ago/);
  const file = readCloses(HEADER + '2024-01-01,TEST,XNYS,USD,2\n2024-01-02,TEST,XNYS,USD,4');
  const mine = instrumentView('TEST · XNYS · USD', file.get('TEST · XNYS · USD'), { source: 'file', now });
  assert.match(mine, /<strong>TEST · XNYS · USD<\/strong> · your file, unverified/);
  assert.match(mine, /2 closes/);
  assert.doesNotMatch(mine, /ECB/);
  const single = instrumentView('ONE · XNYS · USD', [{ date: '2024-01-01', close: 5 }], { source: 'file', now });
  assert.match(single, /Change unknown · one observation/);
  assert.match(single, /Range change<\/dt><dd>Unknown/);
  clean(single);
});

test('provider state reports age, stale sources and what is not connected', () => {
  assert.equal(ageInDays('2026-12-11', AFTER_LATEST(0)), 0);
  assert.equal(ageInDays('2026-12-11', AFTER_LATEST(-2)), null);
  assert.equal(ageLabel('bad', AFTER_LATEST(0), 'Latest').state, 'unknown');
  const html = providerMarkup({ sourceStatus: { fred: { status: 'cached', stale: true } }, now: AFTER_LATEST(12) });
  clean(html);
  assert.match(html, /<li data-state="stale"><strong>ECB reference rates<\/strong><span>Saved copy, not live · Latest rate 2026-12-11 · 12 days ago · retrieved 2026-12-12/);
  assert.match(html, /No file loaded/);
  assert.match(html, /Live quotes<\/strong><span>Not connected/);
  assert.match(html, /FRED · cached · stale/);
  assert.match(html, /EIA · unknown/);
  assert.match(providerMarkup({ demo: true, file: { name: '<x>.csv', count: 1 } }), /&lt;x&gt;\.csv · 1 instrument · unverified/);
  assert.match(providerMarkup({ demo: true }), /SEC filings · not queried in demo/);
  const tape = tapeMarkup(published, 'EUR/GBP · ECB · GBP');
  assert.equal(tape.match(/data-mkt-pick=/g).length, ECB_SNAPSHOT.currencies.length);
  assert.match(tape, /data-mkt-pick="EUR\/GBP · ECB · GBP" aria-pressed="true"/);
  assert.match(tape, /data-dir="up">\+0\.10%/);
});

test('rate selection accepts only currencies in the saved copy', () => {
  assert.equal(rateKeyFor('USD', published), 'EUR/USD · ECB · USD');
  assert.equal(rateKeyFor(' jpy ', published), 'EUR/JPY · ECB · JPY');
  for (const bad of ['EUR', 'XXX', '', null, undefined, '<img>', 'US', 'USDX']) assert.equal(rateKeyFor(bad, published), null);
});

// Enough DOM for createMarkets: every selector gets one recorded node.
function fakeDialog() {
  const nodes = new Map(), attrs = {};
  const node = () => ({
    listeners: {}, innerHTML: '', textContent: '', value: '', hidden: false, files: [], options: [], dataset: {},
    addEventListener(type, listener) { this.listeners[type] = listener; },
    insertAdjacentHTML() {}, replaceChildren(...items) { this.options = items; this.value = items[0]?.value ?? ''; },
    add(item) { this.options.push(item); if (this.options.length === 1) this.value = item.value; },
    querySelector() { return null; }, setAttribute() {}, showModal() { dialog.open = true; }, closest() { return node(); },
  });
  const find = (selector) => nodes.get(selector) ?? nodes.set(selector, node()).get(selector);
  const dialog = node();
  dialog.querySelector = find;
  dialog.setAttribute = (key, value) => { attrs[key] = value; };
  const list = node();
  find('[data-financial-events]').querySelector = () => list;
  return { dialog, find, attrs };
}

test('the terminal opens on a selected rate, follows the rate event, ranges and the file', async (context) => {
  const { dialog, find, attrs } = fakeDialog();
  const target = new EventTarget();
  const had = { document: globalThis.document, Option: globalThis.Option };
  globalThis.document = { getElementById: () => ({ hidden: true, textContent: '' }) };
  globalThis.Option = class { constructor(text, value) { this.text = text; this.value = value; } };
  context.after(() => Object.assign(globalThis, had));
  const state = { events: [], sourceStatus: { 'sec-edgar': { status: 'error', message: 'no SEC_CIKS allowlist was supplied' } }, observations: [], demo: false };
  const open = createMarkets(dialog, state, { now: AFTER_LATEST(4), target });
  const chart = find('[data-published-chart]'), list = find('[data-published-list]'), tape = find('[data-mkt-tape]');
  const providers = find('[data-provider-state]'), fileChart = find('[data-price-chart]');
  assert.equal(attrs['data-terminal'], '');
  assert.equal(attrs['data-active'], 'ecb');
  assert.equal(chart.innerHTML, '');
  assert.equal(tape.innerHTML.match(/data-mkt-pick=/g).length, 7);

  open();
  assert.equal(dialog.open, true);
  assert.match(chart.innerHTML, /<h3 class="mkt-sym">EUR\/USD<\/h3>/);
  assert.match(list.innerHTML, /data-mkt-open="EUR\/USD · ECB · USD" aria-pressed="true"/);
  assert.match(providers.innerHTML, /SEC filings · error/);
  assert.match(providers.innerHTML, /Latest rate 2026-12-11 · 4 days ago/);

  target.dispatchEvent(new CustomEvent(SELECT_RATE_EVENT, { detail: { currency: 'JPY' } }));
  assert.match(chart.innerHTML, /<h3 class="mkt-sym">EUR\/JPY<\/h3>/);
  assert.match(tape.innerHTML, /data-mkt-pick="EUR\/JPY · ECB · JPY" aria-pressed="true"/);
  assert.match(find('[data-mkt-announce]').textContent, /EUR\/JPY selected/);
  target.dispatchEvent(new CustomEvent(SELECT_RATE_EVENT, { detail: { currency: 'XXX' } }));
  assert.match(chart.innerHTML, /EUR\/JPY/);
  assert.match(find('[data-mkt-announce]').textContent, /No ECB reference rate/);
  target.dispatchEvent(new CustomEvent(SELECT_RATE_EVENT));
  assert.match(chart.innerHTML, /EUR\/JPY/);

  chart.listeners.click({ target: { closest: () => ({ dataset: { mktRange: '1W' } }) } });
  assert.match(chart.innerHTML, /6 reference rates/);
  tape.listeners.click({ target: { closest: () => ({ dataset: { mktPick: 'EUR/CHF · ECB · CHF' } }) } });
  assert.match(chart.innerHTML, /EUR\/CHF[\s\S]*6 reference rates/);

  const input = find('input');
  const csv = HEADER + '2024-01-01,TEST,XNYS,USD,2\n2024-01-02,TEST,XNYS,USD,4\n2024-01-03,TEST,XNYS,USD,3';
  input.files = [{ name: 'mine.csv', size: csv.length, text: async () => csv }];
  await input.listeners.change();
  assert.equal(attrs['data-active'], 'file');
  assert.match(fileChart.innerHTML, /TEST · XNYS · USD<\/strong> · your file/);
  // The shared range is still 1W, but the file holds nothing older than a week, so it shows All.
  assert.match(fileChart.innerHTML, /3 closes/);
  assert.match(providers.innerHTML, /mine\.csv · 1 instrument · unverified/);
  list.listeners.click({ target: { closest: () => ({ dataset: { mktOpen: 'EUR/GBP · ECB · GBP' } }) } });
  assert.equal(attrs['data-active'], 'ecb');
  find('[data-watchlist]').listeners.click({ target: { closest: () => ({ dataset: { mktOpen: 'TEST · XNYS · USD' } }) } });
  assert.equal(attrs['data-active'], 'file');
  find('[data-remove-closes]').listeners.click();
  assert.equal(attrs['data-active'], 'ecb');
  assert.equal(fileChart.innerHTML, '');
  assert.match(providers.innerHTML, /No file loaded/);
  assert.match(chart.innerHTML, /EUR\/GBP/);
});

test('the stylesheet is scoped to the terminal and keeps both themes', () => {
  const css = readFileSync(new URL('../markets-terminal.css', import.meta.url), 'utf8');
  const selectors = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@(media|container|supports)[^{]*\{/g, '')
    .match(/(^|\})\s*[^{}@]+\{/g).map((rule) => rule.replace(/^\}?\s*/, '').replace(/\{$/, '').trim()).filter(Boolean);
  for (const selector of selectors) {
    // Split on top-level commas only; :is(a,b) stays whole.
    for (const part of selector.split(/,(?![^(]*\))/)) assert.match(part.trim(), /^(html\.light )?#marketsDialog\[data-terminal\]/, part);
  }
  for (const token of ['#101214', '#eef0f0', '#ff5aa8', 'tabular-nums', 'html.light #marketsDialog[data-terminal]', '@media (max-width:719px)']) assert.ok(css.includes(token), token);
  assert.doesNotMatch(css, /!important/);
});

test('a visitor reads the terminal on desktop and phone', async (context) => {
  const { launch } = await import('./golden/lib/browser.mjs');
  const { startSite } = await import('./golden/lib/site.mjs');
  const { installUpstream } = await import('./golden/lib/upstream.mjs');
  installUpstream();
  const site = await startSite();
  context.after(() => site.close());
  const page = await launch();
  context.after(() => page.close().catch(() => {}));
  await page.addInitScript("localStorage.setItem('live-map-onboarded-v1','1')");
  await page.size(1440, 900, false);
  await page.go(site.origin + '/?demo=foundation');
  assert.equal(await page.evaluate("!!document.querySelector('link[href=\"markets-terminal.css\"]')"), true, 'index.html links markets-terminal.css');
  await page.click('[data-markets]');
  await page.waitFor("document.querySelector('#marketsDialog').open && document.querySelector('[data-published-chart] [data-mkt-plot]')");
  const plotText = "document.querySelector('[data-published-chart] [data-mkt-plot]').getAttribute('aria-valuetext')";
  assert.match(await page.evaluate(plotText), /^2026-12-11 · Rate 1\.082/);

  const layout = JSON.parse(await page.evaluate(`JSON.stringify((()=>{
    const d=document.querySelector('#marketsDialog'), box=(s)=>document.querySelector(s).getBoundingClientRect();
    return {width:d.getBoundingClientRect().width, height:d.getBoundingClientRect().height, bg:getComputedStyle(d).backgroundColor,
      rail:box('.mkt-rail'), stage:box('.mkt-stage'), side:box('.mkt-side'), reports:box('.mkt-reports'), plot:box('[data-published-chart] .mkt-plot')};
  })())`));
  assert.deepEqual([layout.width, layout.height], [1440, 900]);
  assert.equal(layout.bg, 'rgb(16, 18, 20)');
  assert.ok(layout.rail.right <= layout.stage.left && layout.stage.right <= layout.side.left, 'rail, stage and sources sit side by side');
  assert.ok(layout.reports.top >= layout.stage.bottom, 'reports sit under the chart');
  assert.ok(layout.plot.height >= 200 && layout.plot.width >= 500, 'the chart is prominent');

  await page.click('[data-published-chart] [data-mkt-range="1M"]');
  await page.waitFor("document.querySelector('[data-published-chart] .mkt-caption').textContent.includes('23 reference rates')");
  assert.equal(await page.evaluate("document.querySelector('[data-published-chart] [data-mkt-range=\"3M\"]').disabled"), true);
  await page.evaluate("document.querySelector('[data-published-chart] [data-mkt-plot]').focus()");
  await page.press('ArrowDown');
  assert.match(await page.evaluate(plotText), /^2026-12-10 · Rate 1\.0855 · -0\.0272 \(-2\.44%\) since 2026-11-11$/);
  assert.match(await page.evaluate("document.querySelector('[data-published-chart] [data-mkt-readout]').textContent"), /^2026-12-10 · Rate 1\.0855/);
  await page.evaluate(`(()=>{const area=document.querySelector('[data-published-chart] .mkt-plot-area'), r=area.getBoundingClientRect();
    area.dispatchEvent(new PointerEvent('pointermove',{clientX:r.left+1,clientY:r.top+20,bubbles:true}));})()`);
  assert.match(await page.evaluate(plotText), /^2026-11-11 · Rate 1\.1127$/);

  await page.click('[data-published-list] [data-mkt-sort="percent"]');
  await page.click('[data-published-list] [data-mkt-sort="percent"]');
  assert.equal(await page.evaluate("document.querySelector('[data-published-list] [data-mkt-open]').dataset.mktOpen"), 'EUR/USD · ECB · USD');
  await page.evaluate("window.dispatchEvent(new CustomEvent('live-map-select-rate',{detail:{currency:'GBP'}}))");
  await page.waitFor("document.querySelector('[data-published-chart] .mkt-sym').textContent==='EUR/GBP'");
  assert.equal(await page.evaluate("document.querySelector('[data-published-list] [data-mkt-open=\"EUR/GBP · ECB · GBP\"]').getAttribute('aria-pressed')"), 'true');
  await page.click('.mkt-tape [data-mkt-pick="EUR/CAD · ECB · CAD"]');
  await page.waitFor("document.querySelector('[data-published-chart] .mkt-sym').textContent==='EUR/CAD'");

  await page.evaluate(`(()=>{
    const el=document.querySelector('#marketsDialog input[type=file]'), transfer=new DataTransfer();
    transfer.items.add(new File(['date,symbol,venue,currency,close\\n2024-01-01,TEST,XNYS,USD,2\\n2024-01-02,TEST,XNYS,USD,4'],'example.csv'));
    el.files=transfer.files; el.dispatchEvent(new Event('change'));
  })()`);
  await page.waitFor("document.querySelector('#marketsDialog').dataset.active==='file' && document.querySelector('[data-price-chart] .mkt-plot')");
  assert.equal(await page.evaluate("getComputedStyle(document.querySelector('[data-published-chart]')).display"), 'none');
  assert.match(await page.evaluate("document.querySelector('.mkt-side').innerText"), /example\.csv · 1 instrument/);
  await page.click('[data-remove-closes]');
  await page.waitFor("document.querySelector('#marketsDialog').dataset.active==='ecb'");

  const dialogColour = () => page.evaluate("getComputedStyle(document.querySelector('#marketsDialog')).backgroundColor");
  const dark = await dialogColour();
  await page.evaluate("document.documentElement.classList.add('light')");
  assert.notEqual(await dialogColour(), dark);
  await page.evaluate("document.documentElement.classList.remove('light')");

  await page.size(390, 844, true);
  await page.waitFor("document.querySelector('#marketsDialog').getBoundingClientRect().width===390");
  const phone = JSON.parse(await page.evaluate(`JSON.stringify((()=>{
    const d=document.querySelector('#marketsDialog'), top=(s)=>document.querySelector(s).getBoundingClientRect().top+d.scrollTop;
    const wide=[...d.querySelectorAll('*')].filter((e)=>!e.closest('.mkt-tape,.mkt-scroll,.mkt-values') && e.getBoundingClientRect().right>391).map((e)=>e.tagName+'.'+e.className);
    return {scroll:d.scrollWidth, client:d.clientWidth, stage:top('.mkt-stage'), rail:top('.mkt-rail'), wide};
  })())`));
  assert.ok(phone.scroll <= phone.client, 'no sideways scroll at 390px');
  assert.deepEqual(phone.wide, []);
  assert.ok(phone.stage < phone.rail, 'the selected instrument comes first on a phone');
  await page.click('#marketsDialog a[href="/sources"]');
  await page.waitFor("location.pathname==='/sources'");
  assert.deepEqual(page.errors, []);
});
