// Three pages as a visitor uses them: the source list, the country table and the map of one place.
import assert from 'node:assert/strict';
import test from 'node:test';
import { launch } from './golden/lib/browser.mjs';
import { startSite } from './golden/lib/site.mjs';
import { installUpstream } from './golden/lib/upstream.mjs';

async function open(context, options) {
  installUpstream();
  const site = await startSite(options);
  context.after(() => site.close());
  const page = await launch();
  context.after(() => page.close());
  await page.addInitScript("localStorage.setItem('live-map-onboarded-v1','1')");
  return { page, visit: (path) => page.evaluate(`location.href = ${JSON.stringify(site.origin + path)}`) };
}

test('the first click on a result after typing opens it, on Sources and on Countries', async (context) => {
  const { page, visit } = await open(context, { apiOverride: (url) => (url.pathname === '/api/country-risk' ? Response.json({ data: { scores: [
    { iso3: 'JPN', iso2: 'JP', countryName: 'Japan', region: 'Asia', score: 88, confidence: 80, completeness: 90, level: 'stable', levelLabel: 'Stable', topFactors: [], calculatedAt: new Date().toISOString() },
    { iso3: 'JAM', iso2: 'JM', countryName: 'Jamaica', region: 'Americas', score: 70, confidence: 70, completeness: 80, level: 'watch', levelLabel: 'Watch', topFactors: [], calculatedAt: new Date().toISOString() },
  ] } }) : undefined) });

  await visit('/sources');
  await page.waitFor(`/Registry loaded/.test(document.getElementById('sourceExplorerStatus')?.textContent)`, 20_000);
  await page.click('#sourceSearch');
  await page.type('noaa');
  const second = String(await page.evaluate(`document.querySelectorAll('#sourceList .source-card')[1].dataset.sourceId`));
  await page.click(`#sourceList [data-source-id="${second}"]`, 120);
  await page.waitFor(`new URLSearchParams(location.search).get('source') === ${JSON.stringify(second)}`, 3_000);
  assert.match(String(await page.evaluate('location.search')), /q=noaa/);

  await visit('/countries');
  await page.waitFor(`document.querySelector('[data-country="JPN"]')`, 20_000);
  await page.click('#countrySearch');
  await page.type('ja');
  await page.click('[data-country="JAM"]', 120);
  await page.waitFor(`new URLSearchParams(location.search).get('country') === 'JAM'`, 3_000);

  // The selects still work without their own "change" handler.
  await page.evaluate(`document.getElementById('countrySort').focus()`);
  await page.press('ArrowDown');
  await page.waitFor(`new URLSearchParams(location.search).has('sort')`, 3_000);
  assert.deepEqual(page.errors, []);
});

test('the coastline map stands in once while tiles are missing, and goes when they load', async (context) => {
  const { page, visit } = await open(context);
  // Without WebGL 2 the map uses plain picture tiles, and this decides whether those load.
  await page.addInitScript(`
    const context2d = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, ...rest) { return kind === 'webgl2' ? null : context2d.call(this, kind, ...rest); };
    const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
    const picture = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    Object.defineProperty(HTMLImageElement.prototype, 'src', { ...src, set(value) { src.set.call(this, window.tilesLoad && String(value).includes('arcgisonline') ? picture : value); } });
  `);
  await visit('/');
  // The button is on the page before the script that answers it.
  await page.waitFor(`document.getElementById('nearMap')?.hidden === false || (document.querySelector('[data-near-place]')?.click(), false)`, 20_000);
  const maps = `document.querySelectorAll('#nearMap .leaflet-offline-dark-pane > svg').length`;
  await page.waitFor(`${maps} === 1`, 20_000);
  // A press during the zoom animation is ignored.
  const zoom = (way) => page.waitFor(`!document.querySelector('#nearMap .leaflet-zoom-anim') && (document.querySelector('#nearMap .leaflet-control-zoom-${way}').click(), true)`);
  await page.evaluate('window.tilesLoad = true');
  await zoom('in');
  await page.waitFor(`${maps} === 0`);
  assert.doesNotMatch(String(await page.evaluate(`document.querySelector('#nearMap .leaflet-control-attribution').textContent`)), /Offline basemap/);
  await page.evaluate('window.tilesLoad = false');
  await zoom('in');
  await page.waitFor(`${maps} === 1`);
  await page.evaluate('window.tilesLoad = true');
  await zoom('out');
  await page.waitFor(`${maps} === 0`);
  assert.deepEqual(page.errors, []);
});

test('the historical Hormuz chart is only announced where its data is loaded', async (context) => {
  const { page, visit } = await open(context);
  const ready = `document.readyState === 'complete' && document.body?.dataset.liveMapReady === '1' && /strait-of-hormuz/.test(location.search)`;
  const hidden = (id) => page.evaluate(`document.getElementById('${id}').hidden`);
  await visit('/?view=explore&chokepoint=strait-of-hormuz');
  await page.waitFor(ready, 30_000);
  assert.equal(await hidden('watchModeChip'), true, 'live mode has no extract, so no label');
  assert.equal(await hidden('watchDockHost'), true, 'and no empty chart');
  await visit('/?view=explore&demo=foundation&chokepoint=strait-of-hormuz');
  await page.waitFor(`${ready} && /demo=foundation/.test(location.search) && !document.getElementById('watchDockHost').hidden`, 30_000);
  assert.equal(await hidden('watchModeChip'), false);
  assert.ok(await page.evaluate(`document.querySelector('#watchDock[data-watch-dock="historical"]') !== null`));
  assert.deepEqual(page.errors, []);
});
