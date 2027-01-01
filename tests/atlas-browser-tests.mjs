// The public reader uses the same local server, disposable browser and upstream stubs as the golden paths.
import assert from 'node:assert/strict';
import test from 'node:test';
import { launch } from './golden/lib/browser.mjs';
import { startSite } from './golden/lib/site.mjs';
import { defaultRoutes, installUpstream, usgsQuake } from './golden/lib/upstream.mjs';

test('place search, the selected atlas mark and source coverage stay in step', async (context) => {
  const now = Date.now();
  const upstream = installUpstream(defaultRoutes(now));
  context.after(() => upstream.restore());
  // The real handler caches its working answer. Replay its fixture body with no-store so
  // Check again can exercise distinct source states without waiting a minute between clicks.
  const replay = (body) => Response.json(body, { headers: { 'cache-control': 'no-store' } });
  let response;
  let news = { available: false, reason: 'not-published' };
  const site = await startSite({ apiOverride(url) {
    if (url.pathname === '/api/news') return replay(news);
    if (url.pathname === '/api/events') return response?.clone();
  } });
  context.after(() => site.close());
  const brief = await (await fetch(site.origin + '/api/events?hours=168&fields=brief')).json();
  response = replay(brief);
  const page = await launch();
  context.after(() => page.close());
  const { click, evaluate, go, press, size, type, waitFor } = page;
  const text = (selector) => evaluate(`document.querySelector('${selector}').innerText`);
  const caption = () => evaluate("document.querySelector('#atlasReading').textContent");
  const selected = () => evaluate("document.querySelector('#nearList .is-picked')?.dataset.id");
  const first = usgsQuake(now).features[0];
  // Textual evidence sits in the open list row on a wide screen, and under the globe on a narrow one.
  const fits = async (evidence = ['.atlas-caption strong', '.atlas-caption time', '.atlas-caption a']) => {
    await evaluate('document.fonts.ready.then(() => true)');
    assert.equal(await evaluate('document.documentElement.scrollWidth'), await evaluate('innerWidth'));
    assert.equal(await evaluate(`${JSON.stringify(['#nearInput', ...evidence])}.every(selector => {
      const el = document.querySelector(selector);
      const box = el.getBoundingClientRect();
      return box.height && box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth
        && el.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
    })`), true, 'the place field and report evidence must be visible together, without scrolling');
  };

  await size(1366, 850);
  await go(site.origin + '/');
  await waitFor("document.querySelector('#nearList .near-row')");
  await fits(['.near-row.is-picked strong', '.near-row.is-picked .near-more-facts', '.near-row.is-picked .near-actions a']);
  // The page is dark whatever the system or the workspace prefers, and the globe has the middle to itself.
  const luminance = (selector) => evaluate(`getComputedStyle(document.querySelector('${selector}')).backgroundColor.match(/[0-9]+/g).slice(0, 3).reduce((sum, part) => sum + Number(part), 0) / 3`);
  for (const surface of ['#nearPage', '.near-column', '.near-feed', '.near-strip', '.near-bar']) assert.ok(await luminance(surface) < 48, surface + ' must be dark');
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.atlas-reading')).display"), 'none');
  assert.equal(await evaluate("document.querySelector('#nearGlobe').clientHeight === document.querySelector('.near-stage').clientHeight"), true);
  assert.equal(await selected(), 'usgs:' + first.id);
  assert.match(await caption(), /Golden fixture, Japan/);
  assert.match(await text('#nearCaption'), /Bigger ring/);
  assert.equal(await evaluate("document.querySelector('#atlasReading time').dateTime"), new Date(first.properties.time).toISOString());
  assert.equal(await evaluate("document.querySelector('#atlasReading a').href"), first.properties.url);
  const reported = await evaluate("document.querySelector('#atlasReading time').textContent");
  assert.match(reported, / UTC$/);
  assert.notEqual(first.properties.time, first.properties.updated);
  assert.ok((await caption()).includes('Occurred ' + reported));
  assert.ok((await text('#nearList .near-more-facts')).includes('Occurred ' + reported));
  assert.equal(await text('[data-kind=storm] data'), '0');
  assert.equal(await text('[data-kind=flood] data'), 'no answer');
  assert.notEqual(await evaluate("document.querySelector('[data-kind=flood] data').value"), '0');
  assert.equal(await text('[data-kind=attack] data'), 'not connected');

  await click('[data-kind=earthquake]');
  assert.equal(await selected(), undefined);
  assert.match(await caption(), /Nothing matches/);
  assert.equal(await evaluate("document.querySelector('#atlasReading a') === null"), true);
  await click('[data-kind=earthquake]');
  await click('#nearList .near-row button');
  assert.equal(await selected(), 'usgs:' + first.id);
  await evaluate("document.querySelector('.strip-slider').focus()");
  await press('ArrowDown');
  await waitFor("!document.querySelector('#atlasReading time')");
  assert.equal(await selected(), undefined);
  await press('ArrowUp');
  await waitFor("document.querySelector('#nearList .near-row')");
  await size(320, 568, true);
  assert.equal(await evaluate('document.documentElement.scrollWidth'), 320);
  assert.equal(await evaluate('visualViewport.scale'), 1);
  await size(390, 844, true);
  await go(site.origin + '/');
  await waitFor("document.querySelector('#nearList .near-row')");
  await fits();
  await click('.atlas-find button');
  assert.match(await text('#nearHelp'), /at least two letters/);
  await type('Paris, Texas');
  await waitFor("!document.querySelector('#nearMatches').hidden");
  await press('Enter');
  assert.equal(await evaluate("document.activeElement.matches('#nearMatches button') && document.querySelector('#nearAnswer').hidden"), true);
  await press('Escape');
  assert.equal(await evaluate('document.activeElement.id'), 'nearInput');
  await type('Tokyo');
  await waitFor("document.querySelector('#nearMatches button')");
  await press('ArrowDown');
  assert.equal(await evaluate("document.activeElement.matches('#nearMatches button')"), true);
  await press('Enter');
  await waitFor("document.querySelector('#nearMap .near-pin.is-picked')");
  assert.match(await text('#nearName'), /Tokyo, Japan/);
  assert.match(await text('#nearCaption'), /dashed line/);
  assert.match(await text('#nearMap .leaflet-control-attribution'), /Natural Earth/);
  await fits();
  await click('#nearChange');
  assert.equal(await evaluate('document.activeElement.id'), 'nearInput');
  assert.match(await text('#nearCaption'), /NASA.*2016/);

  // An update can be the only known time. It cannot establish when an event started.
  const update = new Date(now - 10_000).toISOString();
  const row = { ...brief.events[0], severity: null, magnitude: 0, startedAt: null, updatedAt: update, sourceUrl: 'invalid' };
  response = replay({ ...brief, events: [row] });
  await click('#nearAgain');
  // The previous row stays visible during refresh. Wait for the new measurement itself.
  await waitFor("document.querySelector('#nearList .near-mark')?.textContent === '0.0'");
  await click('#nearList .near-row button');
  assert.match(await caption(), /Magnitude 0\.0 earthquake.*Not rated/);
  assert.match(await caption(), /Start unknown\. Updated/);
  assert.equal(await evaluate("document.querySelector('#atlasReading time').dateTime"), update);
  const revised = await evaluate("document.querySelector('#atlasReading time').textContent");
  assert.ok((await text('#nearList .near-more-facts')).includes('Start unknown. Updated ' + revised));
  assert.match(await caption(), /link unavailable/);
  assert.equal(await evaluate("document.querySelector('#atlasReading a') === null"), true);

  // Some sources date the observation itself or a reporting period. Keep the
  // same source-specific label and the same instant in the key and list.
  const dated = [
    ['eonet', 'Last update'], ['nasa-firms', 'Observed'], ['gdacs', 'Reported for'],
  ];
  const events = dated.map(([provider], i) => ({
    id: provider + ':fixture', provider, category: 'wildfire', type: 'wildfire', title: 'Synthetic observation',
    latitude: 35 + i, longitude: 139, locationName: 'Fixture area', status: 'monitoring',
    startedAt: new Date(now - (i + 2) * 60_000).toISOString(), updatedAt: update,
  }));
  response = replay({ ...brief, events });
  await click('#nearAgain');
  await waitFor("document.querySelector('#nearList [data-id=\"eonet:fixture\"]')");
  for (const event of events) {
    await click(`#nearList [data-id="${event.id}"] button`);
    const label = dated.find(([provider]) => provider === event.provider)[1];
    const value = label + ' ' + await evaluate("document.querySelector('#atlasReading time').textContent");
    assert.ok((await caption()).includes(value));
    assert.ok((await text('#nearList .near-more-facts')).includes(value));
    assert.equal(await evaluate("document.querySelector('#atlasReading time').dateTime"), event.startedAt);
  }

  response = replay({ ...brief, events: [], sourceStatus: { usgs: { ok: false }, eonet: { ok: true, count: 0 } } });
  await click('#nearAgain');
  await waitFor("!document.querySelector('#atlasReading time')");
  assert.match(await caption(), /did not answer/);
  assert.doesNotMatch(await text('#nearFeedTitle'), /^0 /);
  response = replay({ ...brief, events: [], sourceStatus: { usgs: { ok: true, count: 0 }, eonet: { ok: true, count: 0 } } });
  await click('#nearAgain');
  await waitFor("document.querySelector('[data-kind=earthquake] data').value === '0'");
  assert.match(await caption(), /returned no reports/);
  assert.match(await text('#nearFeedTitle'), /^0 reports/);
  response = new Response(null, { status: 503 });
  await click('#nearAgain');
  await waitFor("document.querySelector('#nearCheckedAt').innerText.includes('Could not refresh')");
  assert.match(await caption(), /returned no reports/);
  await go(site.origin + '/');
  await waitFor("document.querySelector('#nearCheckedAt').innerText.includes('did not load')");
  assert.match(await caption(), /did not load/);
  assert.doesNotMatch(await text('#nearFeedTitle'), /^0 /);

  // The news reader distinguishes an approximate region from a country with no map point.
  const seen = new Date(now - 60_000).toISOString();
  const story = {
    id: 'news:aaaaaaaaaaaaaa', level: 'region', place: 'Tokyo region', country: 'JP', lat: 35.68, lon: 139.7,
    kind: 'protest', first: seen, last: update, outlets: ['a.example'],
    reports: [{ title: 'Synthetic headline', outlet: 'a.example', url: 'https://a.example/1', at: update }],
  };
  const country = { ...story, id: 'news:bbbbbbbbbbbbbb', place: 'Japan', level: 'country', lat: null, lon: null };
  news = { available: true, news: { schema: 'live-map-news/1', startedAt: seen, through: update, builtAt: update, stories: [story, country] } };
  response = replay({ ...brief, events: [] });
  await click('#nearAgain');
  await waitFor("document.querySelector('#nearList .is-picked')");
  assert.match(await caption(), /middle of the region/);
  assert.match(await caption(), /First headline seen/);
  assert.equal(await evaluate("document.querySelector('#atlasReading time').dateTime"), seen);
  await click('#nearList [data-id="news:bbbbbbbbbbbbbb"] button');
  assert.match(await caption(), /Japan/);
  assert.match(await caption(), /No point on the map/);
  assert.equal(await evaluate("document.querySelector('#atlasReading .near-pin') === null"), true);
  assert.deepEqual(page.errors, []);
});
