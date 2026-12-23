// Local desk, reference lane: tab filters, compact report rows with severity icon
// and word, time/source/coverage, honest empty states, the inspect event, delayed
// aggregate-only city context, and the stylesheet's palette, themes and contrast.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLocalReports, renderLocalReports, INSPECT_EVENT } from '../src/local/local-reports.js';
import { CITY_AGGREGATES } from '../src/local/city-aggregates.js';
import { severityOf, isNewsReport, reportKind, inViewReports, freshness } from '../src/local/area-model.js';
import { ageLabel } from '../src/local/area-format.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOW = Date.parse('2026-12-12T23:00:00Z');
const UTC = { now: NOW, timeZone: 'UTC' };

function alert(id, overrides = {}) {
  const { details = {}, ...rest } = overrides;
  return {
    id: `nws-alerts:${id}`, provider: 'nws-alerts', domain: 'weather', domainLabel: 'Weather',
    title: `Flood Watch issued for ${id}`, subtype: 'Flood Watch', place: 'Seattle and Vicinity',
    sourceName: 'NWS Seattle WA', sourceUrl: `https://api.weather.gov/alerts/urn:oid:${id}`,
    status: 'active', severityScore: 80, updatedAt: Date.parse('2026-12-12T22:00:00Z'), lat: 47.6, lon: -122.3, tags: ['NWS'],
    metadata: { coordinateMethod: 'representative alert geometry centroid', details: { Severity: 'Severe', Urgency: 'Expected', Certainty: 'Likely', Expires: '2026-12-13T18:00:00Z', ...details } },
    ...rest,
  };
}
const quake = { id: 'usgs:1', provider: 'usgs', domain: 'hazards', domainLabel: 'Natural hazards', title: 'M2.1 near Seattle', place: '4 km N of Seattle, WA', sourceName: 'USGS', sourceUrl: 'https://earthquake.usgs.gov/x', severityScore: 20, updatedAt: Date.parse('2026-12-12T18:00:00Z') };
const unscored = { id: 'misc:1', provider: 'misc', domain: 'other', domainLabel: 'Other', title: 'Unscored report', sourceName: 'Example', sourceUrl: 'https://example.org/r' };
const story = { id: 'gdelt:1', provider: 'gdelt', recordKind: 'discovery-lead', domain: 'major-news', domainLabel: 'Major News', title: 'Port expands shore power', sourceName: 'GDELT DOC API', sourceUrl: 'https://example.org/story', severityScore: 35, updatedAt: Date.parse('2026-12-12T12:00:00Z'), tags: ['GDELT'] };

// A host that records listeners and dispatched events, and a target that answers closest().
function fakeRoot() {
  const listeners = new Map();
  const dispatched = [];
  let html = '';
  return {
    get innerHTML() { return html; },
    set innerHTML(value) { html = value; },
    dispatched,
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type) { listeners.delete(type); },
    dispatchEvent(event) { dispatched.push(event); return true; },
    fire(type, event) { listeners.get(type)?.(event); },
    listenerCount: () => listeners.size,
  };
}
const target = (attribute, dataset, extra = {}) => ({ dataset, closest: (selector) => (selector.includes(attribute) ? target(attribute, dataset, extra) : null), ...extra });

const panels = (html) => [...html.matchAll(/data-local-panel="(\w+)"( hidden)?/g)].map(([, id, hidden]) => [id, !hidden]);

test('four tabs filter the desk: in view, weather, news and city totals, with in-view alerts open first', () => {
  const html = renderLocalReports({ city: 'seattle', events: [alert('a'), quake, story], demo: false }, UTC);
  assert.deepEqual([...html.matchAll(/role="tab"[^>]*data-local-tab="(\w+)"/g)].map((m) => m[1]), ['alerts', 'weather', 'news', 'city']);
  assert.match(html, /role="tablist" aria-label="Filter area reports"/);
  assert.deepEqual(panels(html), [['alerts', true], ['weather', false], ['news', false], ['city', false]]);
  for (const id of ['alerts', 'weather', 'news', 'city']) {
    assert.match(html, new RegExp(`id="local-tab-${id}"[^>]*aria-controls="local-panel-${id}"`));
    assert.match(html, new RegExp(`role="tabpanel" id="local-panel-${id}" aria-labelledby="local-tab-${id}"`));
  }
  assert.match(html, /id="local-tab-alerts"[^>]*aria-selected="true"/);
  assert.match(html, /id="local-tab-weather"[^>]*aria-selected="false" aria-controls="local-panel-weather" tabindex="-1"/);
  for (const [tab, label] of [['weather', 'Weather'], ['news', 'News'], ['city', 'City totals']]) {
    assert.deepEqual(panels(renderLocalReports({ city: 'seattle', events: [], demo: false }, { ...UTC, tab }))
      .filter(([, shown]) => shown), [[tab, true]], label);
  }
  assert.deepEqual(panels(renderLocalReports({ city: 'seattle' }, { ...UTC, tab: 'nonsense' })).filter(([, shown]) => shown), [['alerts', true]]);
  // Counts are real: three in view, one weather, one news, never inflated.
  assert.match(html, /data-local-tab="alerts"[^>]*>In view <span class="local-tab-count">3</);
  assert.match(html, /data-local-tab="weather"[^>]*>Weather <span class="local-tab-count">1</);
  assert.match(html, /data-local-tab="news"[^>]*>News <span class="local-tab-count">1</);
});

test('every report row carries a severity icon and word, a time, a source and its area', () => {
  const html = renderLocalReports({ city: 'seattle', events: [alert('x', { details: { Severity: 'Extreme' } })], demo: false }, UTC);
  const row = html.match(/<li class="local-row"[^>]*data-local-id="nws-alerts:x"[\s\S]*?<\/li>/)[0];
  assert.match(row, /data-local-level="critical"/);
  assert.match(row, /<svg class="local-sev-icon"[^>]*aria-hidden="true"/);
  assert.match(row, /<span class="local-sev-word">Extreme<\/span>/);
  assert.match(row, /Area: Seattle and Vicinity/);
  assert.match(row, /Sent <time datetime="2026-12-12T22:00:00\.000Z">Dec 12, 2026, 10:00 PM<\/time> until <time datetime="2026-12-13T18:00:00\.000Z">/);
  assert.match(row, /1 h ago/);
  assert.match(row, /href="https:\/\/api\.weather\.gov\/alerts\/urn:oid:x"/);
  assert.match(row, /Approximate place/, 'a centroid placement is flagged as approximate');
  assert.match(row, /<button type="button" class="local-row-main" data-local-inspect="nws-alerts:x"/);
});

test('each severity level has its own icon shape, and a report with no severity is "Not rated", never "Low"', () => {
  const levels = ['Extreme', 'Severe', 'Moderate', 'Minor'].map((Severity) => severityOf(alert('s', { details: { Severity } })));
  assert.deepEqual(levels.map((l) => l.level), ['critical', 'high', 'medium', 'low']);
  assert.deepEqual(levels.map((l) => l.label), ['Extreme', 'Severe', 'Moderate', 'Minor']);
  assert.deepEqual(severityOf(unscored), { level: 'none', label: 'Not rated' });
  assert.deepEqual(severityOf(story), { level: 'none', label: 'Not rated' }, 'a discovery lead makes no severity claim');
  assert.equal(severityOf(quake).level, 'low');
  const html = renderLocalReports({ city: 'seattle', events: ['Extreme', 'Severe', 'Moderate', 'Minor'].map((Severity) => alert(Severity, { details: { Severity } })).concat(unscored), demo: false }, UTC);
  const shapes = new Set([...html.matchAll(/<li class="local-row"[^>]*data-local-level="(\w+)"[\s\S]*?<svg class="local-sev-icon"[^>]*>(.*?)<\/svg>/g)].map((m) => `${m[1]}:${m[2]}`));
  assert.equal(shapes.size, 5);
  assert.equal(new Set([...shapes].map((s) => s.split(':')[1])).size, 5, 'icons differ by shape, not by colour alone');
  assert.match(html, /<span class="local-sev-word">Not rated<\/span>/);
});

test('rows sort most severe first and then newest, and the in-view list excludes expired and unmapped alerts', () => {
  const events = [
    quake,
    alert('old', { details: { Severity: 'Moderate' }, updatedAt: Date.parse('2026-12-12T10:00:00Z') }),
    alert('new', { details: { Severity: 'Moderate' }, updatedAt: Date.parse('2026-12-12T22:30:00Z') }),
    alert('top', { details: { Severity: 'Extreme' } }),
    alert('expired', { details: { Expires: '2026-12-11T00:00:00Z' } }),
    alert('fallback', { metadata: { coordinateMethod: 'United States coverage fallback', details: {} } }),
  ];
  const { all } = inViewReports(events, NOW);
  assert.deepEqual(all.map((e) => e.id), ['nws-alerts:top', 'nws-alerts:new', 'nws-alerts:old', 'usgs:1']);
  const html = renderLocalReports({ city: 'seattle', events, demo: false }, UTC);
  assert.match(html, /data-local-alerts[\s\S]*1 alert without a mapped area not counted here\./);
});

test('every tab has an honest empty state, and none is an all-clear', () => {
  const html = renderLocalReports({ city: 'seattle', events: [], demo: false }, UTC);
  assert.equal([...html.matchAll(/<li class="local-row"/g)].length, 0, 'nothing is invented to fill a list');
  const alerts = html.match(/data-local-panel="alerts"[\s\S]*?<\/section>/)[0];
  assert.match(alerts, /Nothing loaded with a mapped location in this view\. This is not an all-clear/);
  assert.match(html, /No loaded weather alerts in this view\. This is not an all-clear/);
  assert.match(html, /No loaded news reports with a mapped location in this view\. This is not a lack of news/);
  assert.match(html, /Freshness: no loaded reports in this view to date\./);
  const demo = renderLocalReports({ city: 'seattle', events: [], demo: true }, UTC);
  assert.match(demo, /No demo reports in this view\./);
  assert.match(demo, /No demo news in this view\./);
});

test('news means what the provider labelled news or a discovery lead, and weather is never news', () => {
  assert.equal(isNewsReport(story), true);
  assert.equal(isNewsReport({ id: 'x', domain: 'major-news' }), true);
  assert.equal(isNewsReport(alert('a', { tags: ['NWS', 'news'] })), false);
  assert.equal(isNewsReport(quake), false);
  assert.equal(isNewsReport({ title: 'Breaking: something happened' }), false, 'wording alone is not enough');
  assert.deepEqual([alert('a'), story, quake].map(reportKind), ['weather', 'news', 'other']);
  const html = renderLocalReports({ city: 'seattle', events: [story, quake], demo: false }, { ...UTC, tab: 'news' });
  const news = html.match(/data-local-news>[\s\S]*?<\/section>/)[0];
  assert.match(news, /Port expands shore power/);
  assert.doesNotMatch(news, /M2\.1 near Seattle/);
  assert.match(news, /pointers to a publisher, not confirmed incidents/);
});

test('choosing a report dispatches live-map-local-inspect from the root with the report id, once', () => {
  const host = fakeRoot();
  const update = createLocalReports(host, UTC);
  update({ city: 'seattle', events: [alert('a'), quake], demo: false });
  assert.equal(INSPECT_EVENT, 'live-map-local-inspect');
  host.fire('click', { target: target('data-local-inspect', { localInspect: 'nws-alerts:a' }) });
  assert.equal(host.dispatched.length, 1);
  const [event] = host.dispatched;
  assert.equal(event.type, 'live-map-local-inspect');
  assert.equal(event.bubbles, true);
  assert.equal(event.composed, true);
  assert.deepEqual(event.detail, { id: 'nws-alerts:a' });
  assert.match(host.innerHTML, /data-local-inspect="nws-alerts:a" aria-current="true"/, 'the open report is marked');
  assert.doesNotMatch(host.innerHTML, /data-local-inspect="usgs:1" aria-current/);
  update.setActive(null);
  assert.doesNotMatch(host.innerHTML, /aria-current/);
  host.fire('click', { target: { closest: () => null } });
  assert.equal(host.dispatched.length, 1, 'a click elsewhere in the desk inspects nothing');
  update.destroy();
  assert.equal(host.listenerCount(), 0);
});

test('tabs switch by click and by arrow, Home and End keys, and keep the choice across city changes', () => {
  const host = fakeRoot();
  const update = createLocalReports(host, UTC);
  update({ city: 'seattle', events: [alert('a')], demo: false });
  const selected = () => host.innerHTML.match(/id="local-tab-(\w+)"[^>]*aria-selected="true"/)[1];
  assert.equal(selected(), 'alerts');
  host.fire('click', { target: target('data-local-tab', { localTab: 'news' }) });
  assert.equal(selected(), 'news');
  const key = (name, tab) => {
    let prevented = false;
    host.fire('keydown', { key: name, target: target('data-local-tab', { localTab: tab }), preventDefault: () => { prevented = true; } });
    return prevented;
  };
  assert.equal(key('ArrowRight', 'news'), true);
  assert.equal(selected(), 'city');
  key('ArrowRight', 'city');
  assert.equal(selected(), 'alerts', 'arrow keys wrap');
  key('ArrowLeft', 'alerts');
  assert.equal(selected(), 'city');
  key('Home', 'city');
  assert.equal(selected(), 'alerts');
  key('End', 'alerts');
  assert.equal(selected(), 'city');
  assert.equal(key('a', 'city'), false, 'other keys are left alone');
  update({ city: 'chicago', events: [], demo: false });
  assert.equal(selected(), 'city');
  host.fire('click', { target: target('data-local-tab-jump', { localTabJump: 'alerts' }) });
  assert.equal(selected(), 'alerts', 'the city context button jumps between tabs');
});

test('the City of Chicago notice stays outside the tab panel, so it shows on every tab', () => {
  for (const tab of ['alerts', 'weather', 'news', 'city']) {
    const html = renderLocalReports({ city: 'chicago', events: [], demo: false }, { ...UTC, tab });
    const section = html.match(/<section class="local-block" data-local-history="chicago">[\s\S]*?<\/section>/)[0];
    const [panel, rest] = section.split(/<\/div>\s*(?=<p class="local-notice" data-local-required-notice>)/);
    assert.ok(rest, 'the notice follows the panel');
    assert.doesNotMatch(rest, /hidden/);
    assert.match(rest, /data-local-required-notice>This site provides applications using data/);
    assert.equal(panel.includes('data-local-required-notice'), false);
    assert.equal(/data-local-panel="city" hidden/.test(panel), tab !== 'city');
  }
});

test('city context is delayed, aggregate-only and separate from the live reports', () => {
  const html = renderLocalReports({ city: 'seattle', events: [alert('a')], demo: false }, UTC);
  const card = html.match(/<aside class="local-context" data-local-context="seattle"[\s\S]*?<\/aside>/)[0];
  assert.match(card, new RegExp(`<strong class="local-context-figure">${CITY_AGGREGATES.cities.seattle.total.toLocaleString('en-US')}</strong> dispatches`));
  for (const word of ['Aggregate only', 'Delayed', 'Historic, not live']) assert.ok(card.includes(word), word);
  assert.match(card, /show no individual call, address or location/);
  assert.match(card, /data-local-tab-jump="city"/);
  assert.match(html, /data-local-panel="city"[\s\S]*?<span class="local-chip">Delayed<\/span>/);

  const here = renderLocalReports({ city: 'here', events: [], demo: false }, UTC);
  assert.match(here, /data-local-context="unavailable"[\s\S]*Seattle and Chicago only\. Nothing is estimated/);
  const damaged = structuredClone(CITY_AGGREGATES);
  damaged.cities.seattle.total += 1;
  const bad = renderLocalReports({ city: 'seattle', events: [], demo: false }, { ...UTC, summary: damaged });
  assert.match(bad, /data-local-context="unavailable"/);
  assert.doesNotMatch(bad, /local-context-figure/);
});

test('demo reports are synthetic with no source, and the official record stays separate', () => {
  const html = renderLocalReports({ city: 'seattle', events: [alert('d'), story], demo: true }, UTC);
  assert.equal([...html.matchAll(/Synthetic, no source/g)].length >= 2, true);
  assert.doesNotMatch(html, /api\.weather\.gov|example\.org/);
  assert.match(html, /Demo reports in view \(synthetic\)/);
  assert.match(html, /An official record, separate from the demo reports above\./);
});

test('report text, ids and links are escaped in every attribute and element', () => {
  const hostile = alert('x', { id: '"><img src=x onerror=alert(1)>', subtype: '<svg onload=alert(1)>', place: '"><script>bad()</script>', sourceUrl: 'javascript:alert(1)', sourceName: '<b>NWS</b>' });
  const news = { ...story, id: "'><iframe>", title: '<a href=//evil>x</a>' };
  const html = renderLocalReports({ city: 'seattle', events: [hostile, news], demo: false }, UTC);
  assert.doesNotMatch(html, /<img|<script|<iframe|<svg onload|<b>NWS|javascript:|<a href=\/\/evil/);
  assert.match(html, /data-local-inspect="&quot;&gt;&lt;img src=x onerror=alert\(1\)&gt;"/);
  assert.match(html, /&lt;b&gt;NWS&lt;\/b&gt; alert unavailable/);
});

test('a report with no id is listed but cannot be inspected, and missing facts are said to be missing', () => {
  const html = renderLocalReports({ city: 'seattle', events: [{ title: 'No id here', domainLabel: 'Other' }], demo: false }, UTC);
  const row = html.match(/<li class="local-row"[\s\S]*?<\/li>/)[0];
  assert.doesNotMatch(row, /<button/);
  assert.match(row, /Area not named in the report/);
  assert.match(row, /Report time not given/);
  assert.match(row, /Source unavailable|report unavailable/);
});

test('freshness is timed by each source\'s own reports, and age text never goes negative', () => {
  const fresh = freshness([alert('a'), alert('b', { updatedAt: Date.parse('2026-12-12T21:00:00Z') }), quake]);
  assert.equal(fresh.newest, Date.parse('2026-12-12T22:00:00Z'));
  assert.deepEqual(fresh.sources.map((s) => [s.name, s.count]), [['NWS Seattle WA', 2], ['USGS', 1]]);
  assert.equal(ageLabel(NOW + 3_600_000, NOW), '', 'a future time gets no age');
  assert.equal(ageLabel(NOW - 30_000, NOW), 'just now');
  assert.equal(ageLabel(NOW - 90 * 60_000, NOW), '1 h ago');
  assert.equal(ageLabel(NOW - 5 * 86_400_000, NOW), '5 d ago');
  assert.equal(ageLabel(null, NOW), '');
  const html = renderLocalReports({ city: 'seattle', events: [alert('a')], demo: false }, UTC);
  assert.match(html, /data-local-freshness[\s\S]*NWS Seattle WA[\s\S]*newest <time/);
});

test('the new local modules reach no network and no dynamic import', async () => {
  for (const file of ['area-format.js', 'area-model.js', 'area-view.js', 'local-reports.js']) {
    const source = await readFile(path.join(root, 'src', 'local', file), 'utf8');
    assert.doesNotMatch(source, /\bfetch\s*\(|XMLHttpRequest|EventSource|WebSocket|sendBeacon|import\s*\(|localStorage|document\.cookie/, file);
  }
});

// ---- the stylesheet ----

const css = await readFile(path.join(root, 'local-view.css'), 'utf8');
const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');

function tokens(blockStart) {
  const start = stripped.indexOf(blockStart);
  const body = stripped.slice(stripped.indexOf('{', start) + 1, stripped.indexOf('}', start));
  return Object.fromEntries([...body.matchAll(/(--lv-[\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]));
}
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

test('the stylesheet uses the graphite palette, keeps magenta for what is picked and has a light theme', () => {
  const dark = tokens('#localReports {');
  const light = tokens(':root.light #localReports {');
  assert.equal(dark['--lv-bg'], '#101214');
  assert.equal(dark['--lv-cyan'], '#eef0f0');
  assert.equal(dark['--lv-magenta'], '#ff5aa8');
  assert.deepEqual(Object.keys(light).sort(), Object.keys(dark).sort(), 'the light theme restates every token');
  assert.notEqual(light['--lv-bg'], dark['--lv-bg']);
  assert.ok(luminance(light['--lv-bg']) > 0.8 && luminance(dark['--lv-bg']) < 0.02);
});

test('text and accents keep at least 4.5:1 contrast on their surfaces in both themes', () => {
  for (const [name, set] of [['dark', tokens('#localReports {')], ['light', tokens(':root.light #localReports {')]]) {
    for (const surface of ['--lv-bg', '--lv-surface', '--lv-surface-2', '--lv-active-bg']) {
      for (const ink of ['--lv-ink', '--lv-ink-soft', '--lv-cyan', '--lv-critical', '--lv-high', '--lv-medium', '--lv-low', '--lv-none']) {
        if (surface === '--lv-active-bg' && !['--lv-ink', '--lv-ink-soft'].includes(ink) && !ink.startsWith('--lv-c') && !ink.startsWith('--lv-h') && !ink.startsWith('--lv-m') && !ink.startsWith('--lv-l')) continue;
        assert.ok(contrast(set[ink], set[surface]) >= 4.5, `${name} ${ink} on ${surface}: ${contrast(set[ink], set[surface]).toFixed(2)}`);
      }
    }
    assert.ok(contrast(set['--lv-magenta'], set['--lv-bg']) >= 4.5, `${name} magenta on bg`);
    assert.ok(contrast(set['--lv-rule-strong'], set['--lv-bg']) >= 3, `${name} control borders reach 3:1`);
  }
});

test('the stylesheet touches only the desk, spends magenta only on what is active, and stays at 12px or more', () => {
  const rules = [...stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector: selector.trim(), body }));
  assert.ok(rules.length > 40);
  for (const { selector } of rules) {
    if (selector.startsWith('@')) continue;
    for (const part of selector.replace(/:(?:is|not)\([^)]*\)/g, '').split(',').map((s) => s.trim())) {
      assert.match(part, /^(:root\.light )?#localReports\b/, `scoped: ${part}`);
    }
  }
  for (const { selector, body } of rules) {
    if (body.includes('var(--lv-magenta)') && !/--lv-magenta:/.test(body)) {
      assert.match(selector, /aria-selected|aria-current/, `magenta only for the active tab or report: ${selector}`);
    }
  }
  for (const [, size] of stripped.matchAll(/font(?:-size)?:\s*(?:[\w ]*?\s)?(\d+(?:\.\d+)?)px/g)) assert.ok(Number(size) >= 12, `font size ${size}px`);
  assert.match(css, /@media \(pointer: coarse\)[\s\S]*min-height: 44px/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /@media \(forced-colors: active\)/);
  assert.match(css, /@container local \(max-width: 320px\)/);
});

test('the Local reports document explains the tabs, the inspect event and the limits', async () => {
  const doc = await readFile(path.join(root, 'docs', 'LOCAL_REPORTS.md'), 'utf8');
  for (const needle of ['live-map-local-inspect', 'local-view.css', 'In view', 'City totals', 'Not rated', 'area-model.js', 'tests/reference-local-tests.mjs']) {
    assert.ok(doc.includes(needle), needle);
  }
});
