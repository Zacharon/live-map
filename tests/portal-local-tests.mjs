// Local desk: weather alerts from loaded reports, dated city-level totals from
// official open data, honest unavailability and a separate demo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLocalReports, renderLocalReports, citySummary, SUMMARY_SCHEMA, REFRESH_COMMAND } from '../src/local/local-reports.js';
import { CITY_AGGREGATES } from '../src/local/city-aggregates.js';
import { weatherAlerts } from '../src/local/area-model.js';
import { CITY_SOURCES, CATEGORY_MIN, coverageWindow, buildRequests, summarizeCity, renderModule, refresh } from '../scripts/refresh-local-summary.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOW = Date.parse('2026-12-12T23:00:00Z');
const UTC = { now: NOW, timeZone: 'UTC' };

function alert(id, overrides = {}) {
  const { details = {}, ...rest } = overrides;
  return {
    id: `nws-alerts:${id}`,
    provider: 'nws-alerts',
    domain: 'weather',
    domainLabel: 'Weather',
    title: `Winter Storm Warning issued for ${id}`,
    subtype: 'Winter Storm Warning',
    place: 'Seattle and Vicinity',
    sourceName: 'NWS Seattle WA',
    sourceUrl: `https://api.weather.gov/alerts/urn:oid:${id}`,
    status: 'active',
    severityScore: 80,
    updatedAt: Date.parse('2026-12-12T18:00:00Z'),
    lat: 47.6,
    lon: -122.3,
    tags: ['NOAA', 'NWS'],
    metadata: {
      coordinateMethod: 'representative alert geometry centroid',
      details: { Severity: 'Severe', Urgency: 'Expected', Certainty: 'Likely', Expires: '2026-12-13T18:00:00Z', ...details },
    },
    ...rest,
  };
}

const quake = { id: 'usgs:1', provider: 'usgs', domain: 'hazards', domainLabel: 'Natural hazards', title: 'M2.1 near Seattle', lat: 47.5, lon: -122.2 };

function fakeHost() {
  let html = '';
  let writes = 0;
  return {
    get innerHTML() { return html; },
    set innerHTML(value) { html = value; writes += 1; },
    get writes() { return writes; },
  };
}

test('createLocalReports takes an empty host and returns a presenter for {city, events, demo}', () => {
  const host = fakeHost();
  const update = createLocalReports(host, UTC);
  assert.equal(typeof update, 'function');
  update({ city: null, events: [], demo: false });
  assert.match(host.innerHTML, /data-local-city="none"/);
  assert.match(host.innerHTML, /Choose Seattle, Chicago or This area/);
  update({ city: 'seattle', events: [alert('a')], demo: false });
  assert.match(host.innerHTML, /data-local-city="seattle"/);
  const writes = host.writes;
  update({ city: 'seattle', events: [alert('a')], demo: false });
  assert.equal(host.writes, writes, 'identical input must not rewrite the host');
  update(undefined);
  assert.match(host.innerHTML, /data-local-city="none"/);
});

test('weather alerts come from the loaded NWS reports, current and mapped only, most severe first', () => {
  const events = [
    alert('minor', { details: { Severity: 'Minor' } }),
    alert('extreme', { details: { Severity: 'Extreme' } }),
    alert('expired', { details: { Expires: '2026-12-11T00:00:00Z' } }),
    alert('resolved', { status: 'resolved' }),
    alert('fallback', { metadata: { coordinateMethod: 'United States coverage fallback; alert has no provider geometry', details: {} } }),
    quake,
  ];
  const result = weatherAlerts(events, NOW);
  assert.deepEqual(result.current.map((event) => event.id), ['nws-alerts:extreme', 'nws-alerts:minor']);
  assert.equal(result.expired, 2);
  assert.equal(result.unmapped, 1);

  const html = renderLocalReports({ city: 'seattle', events, demo: false }, UTC);
  assert.match(html, /Weather alerts in view/);
  assert.match(html, /href="https:\/\/api\.weather\.gov\/alerts\/urn:oid:extreme"/);
  assert.match(html, /Extreme · Expected · Likely/);
  assert.match(html, /<time datetime="2026-12-12T18:00:00\.000Z">Dec 12, 2026, 6:00 PM<\/time>/);
  assert.match(html, /2 expired alerts not shown\./);
  assert.match(html, /1 alert without a mapped area not counted here\./);
  assert.doesNotMatch(html, /urn:oid:expired|urn:oid:fallback/);
  assert.match(html, /Natural hazards<\/span> <strong>1<\/strong>/);
});

test('an empty view is never presented as an all-clear', () => {
  const html = renderLocalReports({ city: 'seattle', events: [], demo: false }, UTC);
  assert.match(html, /No loaded weather alerts in this view\. This is not an all-clear/);
  assert.match(html, /No other loaded reports with a mapped location in this view\./);
});

test('report text is escaped and unsafe source links render as unavailable', () => {
  const hostile = alert('x', { subtype: '<img src=x onerror=alert(1)>', place: '"><script>bad()</script>', sourceUrl: 'javascript:alert(1)' });
  const html = renderLocalReports({ city: 'seattle', events: [hostile], demo: false }, UTC);
  assert.doesNotMatch(html, /<img|<script|javascript:/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /NWS Seattle WA alert unavailable/);
});

test('Seattle shows dated official fire-dispatch totals with source, licence and coverage', () => {
  const record = CITY_AGGREGATES.cities.seattle;
  const prepared = Date.parse(CITY_AGGREGATES.preparedAt);
  const html = renderLocalReports({ city: 'seattle', events: [], demo: false }, { now: prepared + 86_400_000, timeZone: 'UTC' });
  const monthName = (key) => new Date(`${key.slice(0, 7)}-01T00:00:00Z`).toLocaleString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  assert.match(html, /data-local-history="seattle"/);
  assert.match(html, /Seattle Fire Department 911 dispatches/);
  assert.match(html, new RegExp(`<strong>${record.total.toLocaleString('en-US')}</strong> dispatches`));
  assert.ok(html.includes(`${monthName(record.coverage.start)} – ${monthName(record.coverage.end)}`));
  assert.match(html, /href="https:\/\/data\.seattle\.gov\/Public-Safety\/Seattle-Real-Time-Fire-911-Calls\/kzjm-xkqj"/);
  assert.match(html, /Public Domain/);
  assert.ok(html.includes(`Summary prepared <time datetime="${new Date(prepared).toISOString()}">`));
  assert.match(html, /class="local-bars"/);
  assert.match(html, /Counts by month/);
  assert.match(html, /Individual calls and reports, addresses and locations are not shown or stored\./);
  assert.doesNotMatch(html, /data-local-stale/);
});

test('Chicago shows delayed crime-report totals with the seven-day exclusion, caveats and the required city notice', () => {
  const html = renderLocalReports({ city: 'chicago', events: [], demo: false }, UTC);
  assert.match(html, /data-local-history="chicago"/);
  assert.match(html, /Crime reports recorded by the Chicago Police Department/);
  assert.match(html, /minus the most recent seven days/);
  assert.match(html, /should not be used to compare periods/);
  assert.match(html, /href="https:\/\/data\.cityofchicago\.org\/Public-Safety\/Crimes-2001-to-Present\/ijzp-q8t2"/);
  assert.match(html, /href="https:\/\/www\.chicago\.gov\/city\/en\/narr\/foia\/data_disclaimer\.html"/);
  assert.match(html, /data-local-required-notice>This site provides applications using data that has been modified for use from its original source, www\.cityofchicago\.org/);
  assert.doesNotMatch(html, /class="local-bars"/, 'Chicago months are listed, not drawn as a trend');
});

test('This area and a missing or damaged summary are shown as unavailable, never estimated', () => {
  const here = renderLocalReports({ city: 'here', events: [alert('a')], demo: false }, UTC);
  assert.match(here, /data-local-history="unavailable"/);
  assert.match(here, /prepared for Seattle and Chicago only/);
  assert.doesNotMatch(here, /dispatches|crime reports/i);
  assert.match(here, /Winter Storm Warning/, 'weather alerts still work in any view');

  for (const summary of [null, {}, { ...CITY_AGGREGATES, schema: 'other' }, { schema: SUMMARY_SCHEMA, cities: { seattle: { monthly: [] } } }]) {
    const html = renderLocalReports({ city: 'seattle', events: [], demo: false }, { ...UTC, summary });
    assert.match(html, /summary is unavailable in this build/);
    assert.ok(html.includes(REFRESH_COMMAND));
    assert.doesNotMatch(html, /local-total/);
  }
  assert.equal(citySummary(CITY_AGGREGATES, 'toString'), null);
});

test('an old summary says how old it is and how to refresh it', () => {
  const prepared = Date.parse(CITY_AGGREGATES.preparedAt);
  const html = renderLocalReports({ city: 'seattle', events: [], demo: false }, { now: prepared + 60 * 86_400_000, timeZone: 'UTC' });
  assert.match(html, /data-local-stale>This summary is 60 days old/);
  assert.ok(html.includes(REFRESH_COMMAND));
});

test('demo stays separate: synthetic alerts carry no source link and official totals are labelled apart', () => {
  const html = renderLocalReports({ city: 'seattle', events: [alert('demo')], demo: true }, UTC);
  assert.match(html, /data-local-demo-notice>Demo mode: reports in this view are invented/);
  assert.match(html, /Demo weather alerts \(synthetic\)/);
  assert.match(html, /Synthetic, no source/);
  assert.doesNotMatch(html, /api\.weather\.gov/);
  assert.match(html, /data-local-not-demo>Official historic record\. Not part of the demo\./);
  assert.doesNotMatch(renderLocalReports({ city: 'seattle', events: [alert('real')], demo: false }, UTC), /data-local-demo|Synthetic/);
});

test('the browser module contacts no third party', async () => {
  for (const file of ['src/local/local-reports.js', 'src/local/city-aggregates.js']) {
    const source = await readFile(path.join(root, file), 'utf8');
    assert.doesNotMatch(source, /\bfetch\s*\(|XMLHttpRequest|EventSource|WebSocket|sendBeacon|import\s*\(/, file);
  }
});

test('the generated summary is aggregate-only, contiguous, internally consistent and dated', () => {
  assert.equal(CITY_AGGREGATES.schema, SUMMARY_SCHEMA);
  const prepared = Date.parse(CITY_AGGREGATES.preparedAt);
  assert.ok(Number.isFinite(prepared));
  const forbidden = /^(address|block|latitude|longitude|location|report_location|x_coordinate|y_coordinate|case_number|incident_number|beat|ward|district|community_area)$/i;
  const walk = (value) => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (value && typeof value === 'object') for (const [key, inner] of Object.entries(value)) { assert.doesNotMatch(key, forbidden); walk(inner); }
  };
  walk(CITY_AGGREGATES);
  for (const id of ['seattle', 'chicago']) {
    const record = CITY_AGGREGATES.cities[id];
    const source = CITY_SOURCES[id];
    assert.ok(citySummary(CITY_AGGREGATES, id), id);
    const window = coverageWindow(new Date(prepared), source.exclusionDays);
    assert.deepEqual(record.monthly.map((row) => row.month), window.months, `${id} months are the complete window`);
    assert.equal(record.coverage.start, window.start);
    assert.equal(record.coverage.end, window.end);
    assert.ok(Date.parse(`${record.coverage.end}T23:59:59Z`) + source.exclusionDays * 86_400_000 < prepared, `${id} coverage ends before the publisher's delay`);
    const monthTotal = record.monthly.reduce((sum, row) => sum + (row.count ?? 0), 0);
    assert.equal(record.total, monthTotal);
    assert.equal(record.categories.reduce((sum, row) => sum + row.count, 0) + record.otherCount, record.total);
    assert.ok(record.categories.every((row) => row.count >= CATEGORY_MIN));
    assert.equal(new URL(record.dataset.url).hostname, source.host);
    assert.ok(record.dataset.sourceUpdatedAt, `${id} records when the publisher last updated`);
    for (const query of record.queries) {
      const url = new URL(query);
      assert.equal(url.hostname, source.host);
      assert.match(url.searchParams.get('$select'), /count\(\*\) AS n$/);
      assert.doesNotMatch(url.searchParams.get('$select'), /address|block|latitude|longitude|location|case_number|incident_number/);
    }
  }
  assert.equal(CITY_AGGREGATES.cities.chicago.requiredNotice, CITY_SOURCES.chicago.requiredNotice);
});

test('coverage uses complete months and honours the Chicago seven-day exclusion', () => {
  const dec12 = new Date('2026-12-12T12:00:00Z');
  assert.equal(coverageWindow(dec12, 0).end, '2026-11-30');
  assert.equal(coverageWindow(dec12, 7).end, '2026-11-30');
  const dec3 = new Date('2026-12-03T12:00:00Z');
  assert.equal(coverageWindow(dec3, 0).end, '2026-11-30');
  assert.equal(coverageWindow(dec3, 7).end, '2026-10-31');
  const jan = coverageWindow(new Date('2027-01-20T00:00:00Z'), 7);
  assert.deepEqual([jan.start, jan.end, jan.before, jan.months.length], ['2026-01-01', '2026-12-31', '2027-01-01T00:00:00', 12]);
});

test('the refresh path is bounded to six aggregate requests on the two official hosts', async () => {
  const seen = [];
  const fake = async (url) => {
    seen.push(url);
    const parsed = new URL(url);
    if (parsed.pathname.startsWith('/api/views/')) return { name: 'Dataset', attribution: 'Publisher', license: { name: 'Public Domain' }, rowsUpdatedAt: 1_765_000_000 };
    const months = coverageWindow(new Date(NOW), parsed.hostname === 'data.cityofchicago.org' ? 7 : 0).months;
    if (parsed.searchParams.get('$group') === 'month') return months.map((month) => ({ month: `${month}-01T00:00:00.000`, n: '200' }));
    return [{ category: 'Large', n: String(200 * 12 - 40) }, { category: 'Rare', n: '40' }];
  };
  const summary = await refresh({ now: new Date(NOW), fetchJson: fake });
  assert.equal(seen.length, 6);
  assert.deepEqual([...new Set(seen.map((url) => new URL(url).hostname))].sort(), ['data.cityofchicago.org', 'data.seattle.gov']);
  assert.ok(seen.every((url) => url.startsWith('https://')));
  const seattle = summary.cities.seattle;
  assert.equal(seattle.total, 2400);
  assert.deepEqual(seattle.categories, [{ label: 'Large', count: 2360 }]);
  assert.equal(seattle.otherCount, 40, 'small categories are folded into all other categories');
  const module = renderModule(summary);
  assert.match(module, /^\/\/ Generated by scripts\/refresh-local-summary\.mjs/);
  assert.match(module, /export const CITY_AGGREGATES = /);
});

test('the refresh refuses inconsistent or out-of-window portal answers and never turns a gap into zero', () => {
  const source = CITY_SOURCES.seattle;
  const window = coverageWindow(new Date(NOW), 0);
  const requests = buildRequests(source, window);
  assert.ok(Object.values(requests).every((url) => new URL(url).hostname === source.host));
  const metadata = { name: 'x', rowsUpdatedAt: 1 };
  const monthly = window.months.slice(1).map((month) => ({ month: `${month}-01T00:00:00.000`, n: '10' }));
  const gap = summarizeCity(source, window, { metadata, monthly, categories: [{ category: 'A', n: '110' }] }, new Date(NOW).toISOString());
  assert.equal(gap.monthly[0].count, null);
  assert.equal(gap.total, 110);
  assert.throws(() => summarizeCity(source, window, { metadata, monthly, categories: [{ category: 'A', n: '5' }] }, ''), /disagree/);
  assert.throws(() => summarizeCity(source, window, { metadata, monthly: [{ month: '2020-01-01T00:00:00.000', n: '1' }], categories: [] }, ''), /outside the window/);
  assert.throws(() => summarizeCity(source, window, { metadata, monthly: [{ month: `${window.months[0]}-01`, n: '-1' }], categories: [] }, ''), /whole number/);
});

test('the Local reports document records sources, terms, delay and the refresh command', async () => {
  const doc = await readFile(path.join(root, 'docs', 'LOCAL_REPORTS.md'), 'utf8');
  for (const needle of [REFRESH_COMMAND, CITY_SOURCES.seattle.datasetUrl, CITY_SOURCES.chicago.datasetUrl, CITY_SOURCES.chicago.termsUrl, 'seven days', 'Public Domain']) {
    assert.ok(doc.includes(needle), needle);
  }
});

test('damaged records never display city totals or omit a required notice', () => {
  for (const damage of [
    record => { record.total += 1; },
    record => { record.categories[0].count = -1; },
    record => { record.monthly[0] = null; },
    record => { record.monthly[0].month = record.monthly[1].month; },
    record => { record.requiredNotice = ''; },
    record => { record.id = 'seattle'; },
  ]) {
    const summary = structuredClone(CITY_AGGREGATES);
    damage(summary.cities.chicago);
    const html = renderLocalReports({ city: 'chicago' }, { ...UTC, summary });
    assert.match(html, /data-local-history="unavailable"/);
    assert.doesNotMatch(html, /class="local-total"/);
  }
});
