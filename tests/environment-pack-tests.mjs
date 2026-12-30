// Environment overlay pack and the two proxy-only environment sources. Offline: fixtures are trimmed real responses
// captured 2026-12-17 (see docs/ENVIRONMENT_LAYERS.md).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beforeEach, mock, test } from 'node:test';

let importFetches = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async () => { importFetches += 1; throw new Error('network is off in this test'); };
const pack = await import('../src/overlays/packs/environment.js');
const { collectDefinitions, normalizeCollection } = await import('../src/overlays/definitions.js');
const { clearLiveDeskCache, createLiveDeskResponse } = await import('../src/api/live-desk-response.js');
const { normaliseBuoys, normaliseTsunami, ENVIRONMENT_SOURCES } = await import('../src/live/environment-adapters.js');
const { ALLOWED_PROXY_HOSTS } = await import('../src/live/feeds.js');

const fixture = (name) => readFileSync(new URL(`./fixtures/environment/${name}`, import.meta.url), 'utf8');
const json = (name) => JSON.parse(fixture(name));
const { ENVIRONMENT_PACK } = pack;
const { STRICT_CSP } = await import('../src/security-headers.js');
const allowed = (directive) => STRICT_CSP.match(new RegExp(`${directive} ([^;]*)`))[1].split(' ');
const NOW = Date.parse('2026-12-17T13:30:00Z');

beforeEach(() => clearLiveDeskCache());

test('importing the pack touches no network and lists 6 valid, off-by-default layers', () => {
  assert.equal(importFetches, 0);
  const { definitions, rejected } = collectDefinitions([ENVIRONMENT_PACK]);
  assert.deepEqual(rejected, []);
  assert.equal(definitions.length, 6);
  for (const d of definitions) {
    assert.equal(d.group, 'Environment', d.id);
    assert.ok(d.source.url && d.source.license && d.source.licenseUrl && d.source.attribution, `${d.id} needs publisher, licence and attribution`);
    assert.ok(d.coverage && d.asOf && d.color, `${d.id} needs coverage, asOf and color`);
    assert.equal(d.sensitivity, 'normal', d.id);
    assert.equal(d.static, true, d.id);
  }
  const raster = definitions.find((d) => d.kind === 'raster');
  assert.ok(allowed('img-src').includes(new URL(raster.tiles.url.replace('{z}', '1').replace('{x}', '1').replace('{y}', '1')).origin));
});

test('layers call only the listed hosts or the same-origin proxy, over https', async () => {
  const seen = new Set();
  const bodies = { 'ovation_aurora_latest.json': json('aurora.json'), 'noaa-planetary-k-index.json': json('kp.json'), query: json('gauges.json'), items: json('aqhi.json') };
  globalThis.fetch = async (url) => {
    const u = new URL(url, 'https://map.test');
    seen.add(u.origin);
    if (u.origin !== 'https://map.test') assert.equal(u.protocol, 'https:');
    if (u.pathname === '/api/live-desk') return { ok: true, json: async () => (u.searchParams.get('source') === 'tsunami' ? { items: normaliseTsunami([fixture('tsunami-paaq.xml')]).items.map((i) => ({ ...i, issuedAt: new Date().toISOString() })) } : normaliseBuoys(fixture('buoys-latest.txt'), fixture('buoys-stations.xml'))) };
    const key = Object.keys(bodies).find((k) => u.pathname.endsWith(k));
    return { ok: true, json: async () => bodies[key] };
  };
  mock.timers.enable({ apis: ['Date'], now: NOW }); // the fixtures are dated 2026-12-17, so the age rules need that clock
  try {
    const { definitions } = collectDefinitions([ENVIRONMENT_PACK]);
    const counts = {};
    for (const d of definitions.filter((x) => x.load)) {
      const normalised = normalizeCollection(await d.load({ signal: new AbortController().signal }), d);
      assert.equal(normalised.invalid, 0, d.id);
      counts[d.id] = normalised.features.length;
    }
    assert.deepEqual(counts, { 'environment-aurora': 1, 'environment-tsunami': 1, 'environment-river-flood': 3, 'environment-buoys': 8, 'environment-aqhi-canada': 2 });
    for (const origin of seen) assert.ok(origin === 'https://map.test' || allowed('connect-src').includes(origin), `${origin} is missing from connect-src`);
    globalThis.fetch = async () => ({ ok: false, status: 503 });
    await assert.rejects(() => definitions[0].load({}), /HTTP 503/);
  } finally { globalThis.fetch = realFetch; mock.timers.reset(); }
});

test('aurora is labelled model output, wraps longitude and survives a missing Kp', () => {
  const body = { 'Observation Time': '2026-12-17T13:13:00Z', 'Forecast Time': '2026-12-17T14:25:00Z', coordinates: [[300, 70, 55], [10, 60, 9], [20, 65, 30], [5, 5, null]] };
  const features = pack.auroraFeatures(body, pack.kpLabel(json('kp.json')));
  // 55% counts in the 10, 20, 30 and 50 bands, 30% in the first three, 9% in none.
  assert.deepEqual(features.map((f) => f.properties.name.match(/\d+/)[0]), ['10', '10', '20', '20', '30', '30', '50']);
  assert.deepEqual(features.at(-1).geometry.coordinates, [[[-60.5, 69.5], [-59.5, 69.5], [-59.5, 70.5], [-60.5, 70.5], [-60.5, 69.5]]]);
  assert.match(features[0].properties.type, /model output/);
  assert.equal(features[0].properties.status, 'Kp 1.33 at 2026-12-17 09:00 UTC');
  assert.equal(features[0].properties.observedAt, '2026-12-17T13:13:00.000Z');
  assert.equal(pack.kpLabel([]), undefined);
  assert.equal(pack.kpLabel('nope'), undefined);
});

test('river gauges keep only flood stages and a stage with units', () => {
  const features = pack.gaugeFeatures(json('gauges.json'), NOW);
  assert.equal(features.length, 3);
  assert.match(features[0].properties.name, /Blackshear/);
  assert.match(features[0].properties.type, /minor flooding, 9.72 ft/);
  assert.equal(features[0].properties.observedAt, '2026-12-17T11:30:00.000Z');
  assert.match(features[0].properties.sourceUrl, /^https:\/\/water\.noaa\.gov\//);
  const mixed = { features: [{ geometry: { coordinates: [-90, 40] }, properties: { gaugelid: 'X', status: 'normal' } }, { geometry: { coordinates: [-90, 40] }, properties: { gaugelid: 'Y', status: 'major', observed: '-999', url: 'https://evil.example/', obstime: '2026-12-17 13:00:00' } }, { geometry: { coordinates: [-90, 40] }, properties: { gaugelid: 'Z', status: 'major', obstime: '2026-12-15 13:00:00' } }, { geometry: { coordinates: [-90, 40] }, properties: { gaugelid: 'W', status: 'major' } }] };
  const kept = pack.gaugeFeatures(mixed, NOW);
  assert.equal(kept.length, 1);
  assert.doesNotMatch(kept[0].properties.type, /-999/);
  assert.equal(kept[0].properties.sourceUrl, 'https://water.noaa.gov/');
});

test('AQHI drops a station whose latest reading is more than 6 hours behind the newest', () => {
  const features = pack.aqhiFeatures(json('aqhi.json'), NOW);
  assert.equal(features.length, 2);
  assert.ok(features.every((f) => f.properties.observedAt.startsWith('2026-12-17T12:00')));
  assert.match(features[0].properties.type, /AQHI 1.65, low risk/);
  assert.equal(pack.aqhiFeatures({ features: [{ geometry: { coordinates: [-100, 50] }, properties: { aqhi: 7, observation_datetime: '2026-12-17T12:00:00Z' } }] }, NOW)[0].properties.status, 'high');
  // An entirely old feed is measured against the clock, not against its own newest reading.
  assert.equal(pack.aqhiFeatures(json('aqhi.json'), NOW + 2 * 86_400_000).length, 0);
});

test('tsunami feed keeps category, magnitude and a tsunami.gov bulletin link and no email or bulletin text', () => {
  const { count, items } = normaliseTsunami([fixture('tsunami-paaq.xml')]);
  assert.equal(count, 1);
  assert.equal(items[0].category, 'Information');
  assert.equal(items[0].magnitude, '5.5(Mwp)');
  assert.equal(items[0].lon, 178.2);
  assert.equal(items[0].issuedAt, '2026-12-16T21:21:21.000Z');
  assert.match(items[0].bulletinUrl, /^https:\/\/www\.tsunami\.gov\//);
  assert.doesNotMatch(JSON.stringify(items), /@|NO tsunami danger/);
  assert.equal(normaliseTsunami(['<!DOCTYPE x [<!ENTITY a "b">]><feed><entry></entry></feed>']).count, 0);
  const features = pack.tsunamiFeatures({ items }, Date.parse('2026-12-17T13:30:00Z'));
  assert.equal(features.length, 1);
  assert.equal(pack.tsunamiFeatures({ items }, Date.parse('2026-12-30T00:00:00Z')).length, 0, 'a message older than 7 days is not drawn');
  assert.equal(features[0].properties.type, 'tsunami message, information, 5.5(Mwp)');
});

test('buoys parse missing values as absent, join station names and skip empty rows', () => {
  const { count, items } = normaliseBuoys(fixture('buoys-latest.txt'), fixture('buoys-stations.xml'));
  assert.equal(count, items.length);
  const monterey = items.find((i) => i.id === '46042');
  assert.match(monterey.name, /MONTEREY/);
  assert.equal(monterey.windMs, 9);
  assert.equal(monterey.waveHeightM, null);
  assert.equal(monterey.observedAt, '2026-12-17T12:40:00.000Z');
  assert.equal(items.find((i) => i.id === 'EMAT2').name, '');
  const none = normaliseBuoys('#STN LAT\nAAAA1 10 20 2026 12 17 12 00 MM MM MM MM MM MM MM MM MM MM MM MM MM MM', '');
  assert.equal(none.count, 0);
  const features = pack.buoyFeatures({ items });
  assert.match(features.find((f) => f.properties.id === 'ndbc-46042').properties.type, /9 m\/s wind, 18.2 C water/);
});

test('the proxy serves each environment source from its own fixed hosts and rejects others', async () => {
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(url);
    const text = url.endsWith('latest_obs.txt') ? fixture('buoys-latest.txt') : url.endsWith('activestations.xml') ? fixture('buoys-stations.xml') : fixture('tsunami-paaq.xml');
    return new Response(text, { status: 200 });
  };
  const request = (query) => new Request(`https://map.test/api/live-desk?${query}`);
  const buoys = await (await createLiveDeskResponse(request('kind=environment&source=buoys'), { fetchFn, now: NOW })).json();
  assert.equal(buoys.ok, true);
  assert.equal(buoys.sourceId, 'buoys');
  assert.equal(buoys.count, 8);
  const tsunami = await (await createLiveDeskResponse(request('kind=environment&source=tsunami'), { fetchFn, now: NOW })).json();
  assert.equal(tsunami.count, 2, 'two feeds, one entry each in the same fixture');
  for (const url of calls) assert.ok(['www.ndbc.noaa.gov', 'www.tsunami.gov'].includes(new URL(url).hostname), url);
  const before = calls.length;
  for (const query of ['kind=environment', 'kind=environment&source=../x', 'kind=environment&source=https://evil.example']) {
    assert.equal((await createLiveDeskResponse(request(query), { fetchFn, now: NOW })).status, 400, query);
  }
  assert.equal(calls.length, before);
  for (const source of ENVIRONMENT_SOURCES) assert.ok(ALLOWED_PROXY_HOSTS.has(source.host), source.host);
});

test('cell outlines merge neighbours, keep holes and keep corner-touching cells apart', async () => {
  const { outlineCells } = await import('../src/overlays/cells.js');
  const ring = [];
  for (let x = 0; x < 3; x += 1) for (let y = 0; y < 3; y += 1) if (x !== 1 || y !== 1) ring.push([x, y]);
  const [donut, ...others] = outlineCells(ring);
  assert.equal(others.length, 0);
  assert.equal(donut.length, 2, 'one outer ring and one hole');
  assert.equal(donut[0].length, 13);
  assert.equal(donut[1].length, 5);
  assert.equal(outlineCells([[0, 0], [1, 1]]).length, 2);
  assert.deepEqual(outlineCells([]), []);
  assert.ok(outlineCells([[-180, 90]])[0][0].every(([lon, lat]) => lon >= -180 && lat <= 90), 'stays inside the world');
});

test('a layer date is the newest observation among its features, never the fetch time', async () => {
  const bodies = { 'ovation_aurora_latest.json': { 'Observation Time': '2026-12-17T13:13:00Z', coordinates: [[10, 60, 55]] }, 'noaa-planetary-k-index.json': json('kp.json'), query: { features: [] }, items: json('aqhi.json') };
  globalThis.fetch = async (url) => ({ ok: true, json: async () => bodies[Object.keys(bodies).find((k) => new URL(url, 'https://map.test').pathname.endsWith(k))] });
  mock.timers.enable({ apis: ['Date'], now: NOW });
  try {
    const [aurora, , gauges, , aqhi] = pack.ENVIRONMENT_PACK.filter((d) => d.load);
    const lit = await aurora.load({});
    assert.equal(lit.asOf, '2026-12-17T13:13:00.000Z');
    assert.equal(lit.fetchedAt, new Date(NOW).toISOString(), 'the fetch time is kept apart');
    assert.equal((await gauges.load({})).asOf, '', 'no features means no data date');
    assert.equal((await aqhi.load({})).asOf, '2026-12-17T12:00:00.000Z', 'the layer date is the data date');
  } finally { globalThis.fetch = realFetch; mock.timers.reset(); }
});

test('aurora cells at the dateline leave no gap and no shape that wraps the world', () => {
  const body = { coordinates: [[179, 60, 55], [180, 60, 55], [181, 60, 55]] };
  const rings = pack.auroraFeatures(body).filter((f) => f.properties.name.includes('10%')).map((f) => f.geometry.coordinates[0]);
  const xs = rings.flat().map(([x]) => x);
  assert.equal(Math.max(...xs), 180);
  assert.equal(Math.min(...xs), -180);
  for (const ring of rings) assert.ok(Math.max(...ring.map(([x]) => x)) - Math.min(...ring.map(([x]) => x)) <= 3, 'no ring spans the world');
  assert.deepEqual(rings.map((r) => [Math.min(...r.map(([x]) => x)), Math.max(...r.map(([x]) => x))]).sort((a, b) => a[0] - b[0]), [[-180, -178.5], [178.5, 180]]);
});

test('blank or boolean AQHI is never coerced to 0, spoofed URLs are rejected, and empty buoy ids are skipped', async () => {
  const aqhiBody = {
    features: [
      { geometry: { coordinates: [-100, 50] }, properties: { aqhi: '', observation_datetime: '2026-12-17T12:00:00Z' } },
      { geometry: { coordinates: [-100, 50] }, properties: { aqhi: '   ', observation_datetime: '2026-12-17T12:00:00Z' } },
      { geometry: { coordinates: [-100, 50] }, properties: { aqhi: false, observation_datetime: '2026-12-17T12:00:00Z' } },
      { geometry: { coordinates: [-100, 50] }, properties: { aqhi: true, observation_datetime: '2026-12-17T12:00:00Z' } },
      { geometry: { coordinates: [-100, 50] }, properties: { aqhi: null, observation_datetime: '2026-12-17T12:00:00Z' } },
      { geometry: { coordinates: [-100, 50] }, properties: { aqhi: '0', observation_datetime: '2026-12-17T12:00:00Z' } },
    ],
  };
  assert.equal(pack.aqhiFeatures(aqhiBody, NOW).length, 1);

  const gauges = pack.gaugeFeatures({
    features: [
      { geometry: { coordinates: [-90, 40] }, properties: { gaugelid: 'A', status: 'major', url: 'https://water.noaa.gov.evil.com/x', obstime: '2026-12-17 13:00:00' } },
      { geometry: { coordinates: [-90, 40] }, properties: { gaugelid: 'B', status: 'major', url: 'https://user@water.noaa.gov/x', obstime: '2026-12-17 13:00:00' } },
      { geometry: { coordinates: [-90, 40] }, properties: { gaugelid: 'C', status: 'major', url: 'https://water.noaa.gov:8443/x', obstime: '2026-12-17 13:00:00' } },
    ],
  }, NOW);
  assert.deepEqual(gauges.map((f) => f.properties.sourceUrl), ['https://water.noaa.gov/', 'https://water.noaa.gov/', 'https://water.noaa.gov/']);

  const tsunamis = pack.tsunamiFeatures({
    items: [
      { id: '1', name: 'Test', lat: 10, lon: 20, category: 'Information', issuedAt: '2026-12-17T12:00:00Z', bulletinUrl: 'https://www.tsunami.gov.evil.com/b' },
      { id: '2', name: 'Test2', lat: 10, lon: 20, category: 'Information', issuedAt: '2026-12-17T12:00:00Z', bulletinUrl: 'https://www.tsunami.gov:8443/b' },
    ],
  }, NOW);
  assert.deepEqual(tsunamis.map((f) => f.properties.sourceUrl), ['https://www.tsunami.gov/', 'https://www.tsunami.gov/']);

  const badTsunamiXml = fixture('tsunami-paaq.xml').replace(/(title="Bulletin" href=")[^"]+(")/, '$1https://user@www.tsunami.gov/bad$2');
  assert.equal(normaliseTsunami([badTsunamiXml]).items[0].bulletinUrl, null);

  const emptyIdBuoy = normaliseBuoys('#STN LAT\n--- 10 20 2026 12 17 12 00 100 5.0 MM MM MM MM MM 1012.0 MM 20.0 18.0 MM MM MM', '');
  assert.equal(emptyIdBuoy.count, 0);

  const { LIVE_PACK } = await import('../src/overlays/packs/live.js');
  const volcanoLayer = LIVE_PACK.find((layer) => layer.id === 'live-usgs-volcano-alerts');
  globalThis.fetch = async (url) => ({
    ok: true,
    json: async () => (url.includes('getElevatedVolcanoes')
      ? [
          { vnum: '1', volcano_name: 'Good', alert_level: 'ADVISORY', color_code: 'YELLOW', obs_fullname: 'HVO', notice_url: 'https://volcanoes.usgs.gov/hans2/view/notice/1' },
          { vnum: '2', volcano_name: 'Bad', alert_level: 'ADVISORY', color_code: 'YELLOW', obs_fullname: 'HVO', notice_url: 'javascript:alert(1)' },
        ]
      : [{ vnum: '1', longitude: -155.2, latitude: 19.4 }, { vnum: '2', longitude: -155.3, latitude: 19.5 }]),
  });
  try {
    const out = await volcanoLayer.load({});
    assert.equal(out.features[0].properties.sourceUrl, 'https://volcanoes.usgs.gov/hans2/view/notice/1');
    assert.equal(out.features[1].properties.sourceUrl, undefined);
  } finally { globalThis.fetch = realFetch; }
});
