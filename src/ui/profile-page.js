// The profile pages: a country, an organisation, a person in office or one report, each linked to the
// others. Facts come from the country pack (src/profiles/pack.js), reports from the same brief feed as
// the first screen, and conflict figures from the bundled UCDP summary. Every word about them is built
// in src/profiles/profile-model.js. Private people have no page: only holders of a public office do.
import { formatAge } from '../alerts/nearby.js';
import { createGlobe } from '../map/light-globe.js';
import { FIRST_WEEK } from '../feeds/live-feeds.js';
import { askedWeek, dayOf, getJson, loadPast, loadWeek } from '../feeds/load.js';
import { countryAt, frameOf, middleOf, readShapes } from '../profiles/locate.js';
import { readPack } from '../profiles/pack.js';
import {
  AROUND_KM, COAST_KM, around, conflict, countByCountry, countryCode, dayText, figureText, figures, gaps, leadership, profileUrl, readId, reportCount, reportsIn, searchPack,
} from '../profiles/profile-model.js';
import { checkedSources, distanceText, drawable, kindAnswered, sortReports, weekWords, worldReports } from './near-model.js';
import { ageText, headlineList, make, outLink, reportFacts, reportRow } from './report-list.js';
import { createLinkMap } from './link-map.js';
import { createTimeStrip, momentText } from './time-strip.js';

const PAGE_ROWS = matchMedia('(max-width: 900px)').matches ? 12 : 40;
const MEMBERS = 14;
const page = document.getElementById('profilePage');
const el = (id) => document.getElementById(id);

const state = {
  asked: readId(new URLSearchParams(location.search).get('id')),
  /** The last moment of a past week, or null for the week up to now. */
  past: askedWeek(),
  pack: null, shapes: [], conflict: null, brief: null, offline: false, loaded: false,
  /** Every report of the week, each with the country it is in. */
  world: [],
  /** The reports this page lists, in groups: [{ heading, rows }]. */
  groups: [],
  tag: () => '',
  /** The report an event page is about. It is drawn and picked out, but not listed beside itself. */
  subject: null,
  picked: null, limit: PAGE_ROWS,
};

const css = getComputedStyle(page);
const colour = (name) => css.getPropertyValue(name).trim();
const globe = createGlobe(el('profileGlobe'), {
  maxZoom: 10,
  onPick: (id) => pick(id, true),
  colours: {
    critical: colour('--critical'), high: colour('--high'), medium: colour('--medium'), low: colour('--low'), unknown: colour('--unknown'),
    ground: colour('--chart-paper'), ink: colour('--chart-ink'), picked: colour('--chart-overprint'), plain: colour('--chart-sheet'), line: colour('--chart-rule-strong'), font: colour('--font-display'),
  },
});
const strip = createTimeStrip(el('profileStrip'), { onMove(ms) { globe.setTime(ms); renderReports(); }, onWeek: openWeek, first: FIRST_WEEK });
const week = () => (state.past ? dayOf(state.past) : '');

const linkMap = createLinkMap({ box: el('profileLinkMap'), href: (id) => { const { type, id: key } = readId(id); return `${profileUrl(type, key, week())}&view=links`; } });
let asLinks = new URLSearchParams(location.search).get('view') === 'links';

/** The middle of the page is the globe or the links of what the page is about. */
function renderView() {
  const { asked, pack, shapes } = state;
  const id = asked && pack && (asked.type === 'country' ? countryCode(asked.id, pack, shapes) : asked.id);
  const possible = Boolean(id) && linkMap.show(`${asked.type}:${id}`, { pack, rows: state.world });
  el('profileViews').hidden = !possible;
  const links = possible && asLinks;
  el('profileLinkMap').hidden = !links;
  el('profileGlobe').hidden = el('profileZoom').hidden = el('profileKey').hidden = links;
  page.querySelectorAll('[data-show]').forEach((button) => button.setAttribute('aria-pressed', String((button.dataset.show === 'links') === links)));
}

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const to = (type, id, text) => make('a', { href: profileUrl(type, id, week()), text });
const countryLink = (code) => to('country', code, state.pack?.countries[code]?.name || code);
const inTime = (rows) => rows.filter((row) => row.at !== null && row.at <= strip.moment());

/** One block of the left column. `order` places it on a phone, where everything is one column. */
const part = (id, name, ...children) => make('section', { className: `part part-${id}`, 'aria-labelledby': `part-${id}` }, make('h2', { id: `part-${id}`, text: name }), ...children);
const note = (...children) => make('p', { className: 'near-small' }, ...children);

function heading(kind, title, about = '', links = []) {
  el('profileKind').textContent = kind;
  el('profileTitle').textContent = title;
  el('profileAbout').textContent = about;
  el('profileLinks').replaceChildren(...links.filter(([href]) => href).map(([href, text]) => outLink(href, text)));
  document.title = `${title} | Live Map`;
}

// ---- Reports ----

function pick(id, scroll = false) {
  state.picked = id;
  const rows = shown();
  const at = rows.findIndex((row) => row.id === id);
  if (at >= state.limit) state.limit = at + PAGE_ROWS;
  renderReports();
  globe.select(id || state.subject?.id || null);
  const node = id && [...el('profileList').querySelectorAll('.near-row')].find((one) => one.dataset.id === id);
  if (!node) return;
  if (scroll) node.scrollIntoView({ block: 'center', behavior: calm() ? 'auto' : 'smooth' });
  else node.querySelector('button').focus({ preventScroll: true });
}

const shown = () => state.groups.flatMap((group) => inTime(group.rows));

function rowNode(row) {
  const picked = row.id === state.picked;
  const actions = picked ? [outLink(row.sourceUrl, `Open at ${row.source}`), to('event', row.id, 'Report page')] : [];
  return reportRow(row, { picked, actions, tag: state.tag(row), onPick: (id) => pick(id), onHover: (id) => globe.hover(id) });
}

/** The list and the marks, which follow the time strip. */
function renderReports() {
  if (!state.groups.length) return;
  const total = inTime(state.groups[0].rows).length;
  el('profileFeedTitle').textContent = state.brief ? `${reportCount(total)} ${state.groups[0].where}${strip.atEnd() ? ` ${weekWords(state.brief)}` : ` up to ${momentText(strip.moment())}`}` : 'Reports this week';
  const parts = [];
  let left = state.limit;
  for (const [index, group] of state.groups.entries()) {
    const rows = inTime(group.rows);
    if (index && rows.length) parts.push(make('h3', { className: 'near-further', text: group.heading }));
    if (!index && !rows.length) parts.push(make('p', { className: 'near-empty', text: emptyText(group) }));
    if (rows.length && left > 0) parts.push(make('ol', {}, ...rows.slice(0, left).map(rowNode)));
    left -= rows.length;
  }
  if (left < 0) {
    const more = make('button', { type: 'button', className: 'near-more', text: `Show ${Math.min(PAGE_ROWS, -left)} more` });
    more.addEventListener('click', () => { state.limit += PAGE_ROWS; const top = el('profileList').scrollTop; renderReports(); el('profileList').scrollTop = top; });
    parts.push(more);
  }
  el('profileList').replaceChildren(...parts);
  globe.setReports(drawable([...(state.subject ? [state.subject] : []), ...sortReports(shown())]).map((row, index) => ({ ...row, named: index < 4 })));
}

function emptyText(group) {
  if (state.offline && state.past) return 'We have no archive for this week, or it did not load. Pick another week, or go back to now.';
  if (state.offline) return 'The reports did not load. This is a problem on our side or with your connection, not a sign that nothing happened.';
  if (!state.brief) return 'Loading reports.';
  return group.rows.length ? 'Nothing yet at this time. Move it forward.' : `No report ${group.where} ${weekWords(state.brief)}. That does not mean nothing happened: see what is missing.`;
}

// ---- Parts shared by several pages ----

function sourceList() {
  const { pack, conflict: summary, brief } = state;
  const items = pack.sources.map((source) => make('li', {}, outLink(source.url, source.name), make('span', { text: [source.licence, source.fetchedAt ? `read ${dayText(source.fetchedAt.slice(0, 10))}` : ''].filter(Boolean).join(', ') })));
  if (summary) items.push(make('li', {}, outLink(summary.source.url, 'Uppsala Conflict Data Program'), make('span', { text: `${summary.licence.name}, to ${dayText(summary.asOf)}` })));
  items.push(make('li', {}, outLink('https://www.naturalearthdata.com/', 'Natural Earth'), make('span', { text: 'Public domain, borders' })));
  if (brief) for (const source of checkedSources(brief, state.past ? 'past' : kindAnswered(brief, 'warning') ? 'ok' : 'failed', Number(brief.sourceStatus?.['nws-alerts']?.count) || 0, 'right now')) items.push(make('li', {}, outLink(source.url, source.who), make('span', { text: source.text })));
  return make('details', {}, make('summary', { text: 'Sources and dates' }), make('ul', {}, ...items));
}

const missing = (...extra) => part('missing', 'What is missing', make('p', { text: [...extra, gaps(state.brief, state.offline)].filter(Boolean).join(' ') }), sourceList());

/** Linked names with the number of reports there this week. */
function countList(codes, limit = Infinity) {
  const counts = countByCountry(state.world);
  const { countries } = state.pack;
  const rows = codes.filter((code) => countries[code]).sort((a, b) => (counts.get(b) || 0) - (counts.get(a) || 0) || countries[a].name.localeCompare(countries[b].name));
  const item = (code) => make('li', {}, countryLink(code), make('data', { value: String(counts.get(code) || 0), text: state.brief ? reportCount(counts.get(code) || 0) : '' }));
  const parts = [make('ul', { className: 'profile-counts' }, ...rows.slice(0, limit).map(item))];
  if (rows.length > limit) parts.push(make('details', {}, make('summary', { text: `Show all ${rows.length}` }), make('ul', { className: 'profile-counts' }, ...rows.slice(limit).map(item))));
  return parts;
}

// ---- A country ----

const NS = 'http://www.w3.org/2000/svg';
const shape = (tag, attributes, title = '') => {
  const node = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  if (title) { const label = document.createElementNS(NS, 'title'); label.textContent = title; node.append(label); }
  return node;
};

/** A line through one figure's years. Each year answers to the pointer; the table under it has every number. */
function sparkline(figure) {
  const [W, H] = [120, 34];
  const values = figure.points.map((point) => point[1]);
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const [from, until] = [figure.points[0][0], figure.points.at(-1)[0]];
  const x = (year) => 3 + ((year - from) / Math.max(1, until - from)) * (W - 6);
  const y = (value) => H - 4 - ((value - low) / (high - low || 1)) * (H - 8);
  const svg = shape('svg', { viewBox: `0 0 ${W} ${H}`, class: 'profile-line', preserveAspectRatio: 'xMinYMid meet', 'aria-hidden': 'true' });
  svg.append(shape('polyline', { points: figure.points.map(([year, value]) => `${x(year).toFixed(1)},${y(value).toFixed(1)}`).join(' ') }));
  svg.append(shape('circle', { cx: x(until), cy: y(values.at(-1)), r: 2.5 }));
  const step = (W - 6) / Math.max(1, until - from);
  for (const [year, value] of figure.points) svg.append(shape('rect', { x: x(year) - step / 2, y: 0, width: step, height: H }, `${year}: ${figureText(value, figure)}`));
  return svg;
}

function renderFigures(country) {
  const all = country ? figures(country, state.pack.indicators) : [];
  const box = el('profileFigures');
  box.hidden = !all.length;
  if (!all.length) return;
  const years = [...new Set(all.flatMap((one) => one.points.map((point) => point[0])))].sort((a, b) => b - a);
  const table = make('table', {},
    make('caption', { text: 'World Bank figures by year' }),
    make('thead', {}, make('tr', {}, make('th', { scope: 'col', text: 'Year' }), ...all.map((one) => make('th', { scope: 'col', text: one.label })))),
    make('tbody', {}, ...years.map((year) => make('tr', {}, make('th', { scope: 'row', text: String(year) }), ...all.map((one) => {
      const point = one.points.find((entry) => entry[0] === year);
      return make('td', { text: point ? figureText(point[1], one) : 'none' });
    })))));
  const open = box.querySelector('details')?.open;
  box.replaceChildren(
    make('dl', {}, ...all.map((one) => make('div', {}, make('dt', { text: one.label }), make('dd', {}, make('strong', { text: one.value }), make('span', { text: String(one.year) }), ...(one.points.length > 2 ? [sparkline(one)] : []), make('small', { text: one.before }))))),
    make('details', open ? { open: '' } : {}, make('summary', { text: 'Every year as a table' }), make('div', { className: 'profile-table', tabindex: '0', role: 'group', 'aria-label': 'Figures by year' }, table)));
}

function conflictPart(code) {
  const one = conflict(code, state.conflict);
  if (!one) return [];
  const most = Math.max(1, ...one.months.map((month) => month.deaths));
  const slot = 100 / one.months.length;
  const bars = shape('svg', { viewBox: '0 0 100 56', preserveAspectRatio: 'none', class: 'profile-bars', 'aria-hidden': 'true' });
  one.months.forEach((month, index) => {
    const height = month.deaths ? Math.max(1, (month.deaths / most) * 54) : 0;
    bars.append(shape('rect', { x: index * slot + slot * 0.09, y: 56 - height, width: slot * 0.82, height }));
    bars.append(shape('rect', { class: 'is-hit', x: index * slot, y: 0, width: slot, height: 56 }, `${month.long}: ${month.deaths.toLocaleString('en-US')} killed in ${month.events.toLocaleString('en-US')} recorded events`));
  });
  const months = make('div', { className: 'profile-months', 'aria-hidden': 'true' }, ...one.months.map((month) => make('span', { text: month.short })));
  const rows = make('table', {}, make('thead', {}, make('tr', {}, ...['Month', 'Killed', 'Events'].map((text) => make('th', { scope: 'col', text })))),
    make('tbody', {}, ...one.months.map((month) => make('tr', {}, make('th', { scope: 'row', text: month.long }), make('td', { text: month.deaths.toLocaleString('en-US') }), make('td', { text: month.events.toLocaleString('en-US') })))));
  return [part('conflict', 'Killed in armed conflict',
    make('p', {}, make('strong', { className: 'profile-big', text: one.total.toLocaleString('en-US') }), ` people, ${one.period}`),
    make('p', { className: 'near-small', text: `Best estimate from ${one.events.toLocaleString('en-US')} recorded ${one.events === 1 ? 'event' : 'events'}${one.low === one.high ? '' : `, in a range of ${one.low.toLocaleString('en-US')} to ${one.high.toLocaleString('en-US')}`}. Not live.` }),
    bars, months, note(`Worst month: ${one.worst.long}, ${one.worst.deaths.toLocaleString('en-US')} killed.`),
    ...(one.sides.length ? [make('h3', { text: 'Deadliest fighting' }), make('ul', { className: 'profile-counts' }, ...one.sides.map((side) => make('li', {}, make('span', { text: side.text }), make('data', { value: String(side.deaths), text: side.deaths.toLocaleString('en-US') }))))] : []),
    make('details', {}, make('summary', { text: 'Every month as a table' }), rows),
    note('Names and numbers are as the ', outLink(state.conflict.source.url, 'Uppsala Conflict Data Program'), ' recorded them. It corrects them later.'))];
}

/** A king of several countries is on the CIA's page for one of them. */
function elsewhere(code) {
  const other = code && state.pack.countries[code];
  return other?.leaders ? ['. Listed on the CIA page for ', outLink(other.leaders.url, other.name)] : [];
}

function peoplePart(country) {
  const { people, unsure } = leadership(country, state.pack);
  if (!people.length && !unsure) return [];
  const where = country.leaders;
  const isCia = where?.url.startsWith('https://www.cia.gov/');
  return [part('people', 'Who runs it',
    ...people.map((one) => make('div', { className: 'profile-person' }, to('person', one.id, one.name), make('span', { text: one.title }), make('small', {}, `${one.roles}${one.since ? ` since ${dayText(one.since)}` : ''}`, ...elsewhere(one.listed)))),
    ...(unsure ? [make('p', { text: unsure })] : []),
    ...(where ? [note(people.length ? 'Named because Wikidata and the ' : 'Compared: Wikidata and the ', outLink(where.url, isCia ? 'CIA list' : 'country’s own site'), `${people.length ? (isCia ? ' agree, and Wikipedia’s list of current leaders does too' : ' agree') : ''}. ${isCia ? 'The CIA page was last changed' : 'We last checked it'} ${where.updated ? dayText(where.updated) : 'on an unknown date'}.`)] : []))];
}

function countryPage(code) {
  const { pack, shapes } = state;
  const country = pack.countries[code];
  const capital = country.capitals.length ? `${country.capitals.length > 1 ? 'Capitals' : 'Capital'}: ${country.capitals.join(', ')}.` : '';
  heading('Country or territory', country.name, capital, [[country.wikipedia, 'Wikipedia'], [country.wikidata && `https://www.wikidata.org/wiki/${country.wikidata}`, 'Wikidata']]);
  const outline = shapes.filter((one) => one.code === code);
  aim([code]);
  const { inside, coast } = reportsIn(state.world, shapes, [code]);
  const middle = frameOf(shapes, [code]);
  state.groups = [{ where: `in ${country.name}`, rows: sortReports(inside) }, { heading: `At sea within ${distanceText(COAST_KM)}`, rows: coast.sort((a, b) => a.distanceKm - b.distanceKm) }];
  // A quiet country still gets something to compare with.
  if (middle && !inside.length && !coast.length) state.groups.push({ heading: `Closest reports elsewhere, from the middle of ${country.name}`, rows: around(state.world, middle, Infinity).slice(0, 6) });
  renderFigures(country);
  return [
    ...peoplePart(country), ...conflictPart(code),
    ...(country.neighbours.length ? [part('near', state.past ? 'Neighbours that week' : 'Neighbours this week', ...countList(country.neighbours))] : []),
    ...(country.organisations.length ? [part('member', 'Member of', make('ul', { className: 'profile-names' }, ...country.organisations.map((id) => make('li', {}, to('org', id, pack.organisations[id].name)))))] : []),
    missing(outline.length ? '' : 'Our border file has no outline for this place, so we can’t tell which reports are in it.'),
  ];
}

let aimed = '';
/** Outlines `codes` on the globe and turns to them, once: after that the globe is the reader's. */
function aim(codes, target = null) {
  globe.setShape(state.shapes.filter((one) => codes.includes(one.code)).flatMap((one) => one.rings));
  const frame = target || frameOf(state.shapes, codes);
  const key = `${codes}|${frame?.lat}`;
  if (!frame || aimed === key) return;
  aimed = key;
  globe.show(frame);
}

// ---- An organisation, a person, a report, or the list of all of them ----

function orgPage(id) {
  const { pack } = state;
  const org = pack.organisations[id];
  const about = org.about ? `${org.about.charAt(0).toUpperCase()}${org.about.slice(1)}.` : '';
  heading('Organisation', org.name, about, [[org.website, 'Its website'], [org.wikipedia, 'Wikipedia'], [`https://www.wikidata.org/wiki/${id}`, 'Wikidata']]);
  const middle = middleOf(state.shapes, org.members);
  aim(org.members, middle && { ...middle, reach: 90 });
  const { inside } = reportsIn(state.world, state.shapes, org.members);
  state.groups = [{ where: 'in member countries', rows: sortReports(inside) }];
  state.tag = (row) => pack.countries[row.country]?.name || '';
  renderFigures(null);
  return [
    part('about', 'At a glance', make('dl', { className: 'profile-pairs' }, ...[['Members', String(org.members.length)], ['Seat', org.seat], ['Founded', org.founded]].filter(([, value]) => value).flatMap(([name, value]) => [make('dt', { text: name }), make('dd', { text: value })]))),
    part('members', 'Members, most reports first', ...countList(org.members, MEMBERS)),
    missing('Who leads it is left out: we name a person only when our sources agree, and here we have one source.'),
  ];
}

function personPage(id) {
  const { pack } = state;
  const person = pack.people[id];
  const codes = [...new Set(person.offices.map((office) => office.country))];
  const [first] = person.offices;
  heading('Holds public office', person.name, `${first.title}, ${pack.countries[first.country]?.name}.`, [[person.wikipedia, 'Wikipedia'], [`https://www.wikidata.org/wiki/${id}`, 'Wikidata']]);
  aim(codes);
  const { inside } = reportsIn(state.world, state.shapes, codes);
  state.groups = [{ where: codes.length === 1 ? `in ${pack.countries[codes[0]].name}` : 'in these countries', rows: sortReports(inside) }];
  if (codes.length > 1) state.tag = (row) => pack.countries[row.country]?.name || '';
  renderFigures(null);
  const names = { state: 'Head of state', government: 'Head of government' };
  return [
    part('people', 'Offices held now', ...person.offices.map((office) => make('div', { className: 'profile-person' }, countryLink(office.country), make('span', { text: office.title }), make('small', { text: `${names[office.role]}${office.since ? ` since ${dayText(office.since)}` : ''}` })))),
    part('rule', 'Why this page exists', make('p', { text: 'Only heads of state and government have a page here, and it holds only their office. Wikidata and a second source both name them.' })),
    missing(),
  ];
}

function eventPage(id) {
  const row = state.world.find((one) => one.id === id);
  renderFigures(null);
  if (!row) {
    state.groups = [];
    el('profileFeedTitle').textContent = 'Reports this week';
    el('profileList').replaceChildren(make('p', { className: 'near-empty' }, 'Go back to ', make('a', { href: `/${week() ? `?week=${week()}` : ''}`, text: state.past ? 'that week’s reports' : 'this week’s reports' }), '.'));
    if (!state.brief && !state.offline) { heading('Report', 'Loading this report'); return []; }
    heading('Report', state.offline ? 'The reports did not load' : 'This report is no longer listed', state.offline ? 'This is a problem on our side or with your connection.' : state.past ? 'It is not in our archive for this week. Its source may have withdrawn it.' : 'This page shows the last seven days. For an older report, pick its week under the globe. Its source may also have withdrawn it.');
    return [missing()];
  }
  const onMap = Number.isFinite(row.lat);
  const title = row.magnitude === null ? row.title : `${row.title}${row.where ? `, ${row.where}` : ''}`;
  heading(row.news ? 'In the news' : 'Report', title, '', [[row.sourceUrl, `Open at ${row.source}`]]);
  aim(row.country ? [row.country] : [], onMap ? { lat: row.lat, lon: row.lon, reach: 14 } : null);
  const others = onMap ? around(state.world, row) : state.world.filter((one) => one.id !== row.id && one.country === row.country);
  const country = row.country && state.pack.countries[row.country];
  state.groups = [{ where: onMap ? `within ${distanceText(AROUND_KM)}` : `in ${country?.name || row.where}`, rows: others }];
  state.subject = row;
  globe.select(row.id);
  const depth = state.brief.events.find((one) => one.id === id)?.depthKm;
  return [
    part('about', 'What we know', ...reportFacts(row).map((text) => make('p', { text })), ...headlineList(row),
      make('dl', { className: 'profile-pairs' }, make('dt', { text: 'Where' }), make('dd', {}, ...(row.where && onMap ? [`${row.where}. `] : []), ...(country ? ['Inside ', countryLink(row.country)] : ['Not inside any border on our map'])), ...(Number.isFinite(depth) ? [make('dt', { text: 'Depth' }), make('dd', { text: distanceText(depth) })] : []), ...(onMap ? [make('dt', { text: 'Position' }), make('dd', { text: `${Math.abs(row.lat).toFixed(2)}° ${row.lat < 0 ? 'south' : 'north'}, ${Math.abs(row.lon).toFixed(2)}° ${row.lon < 0 ? 'west' : 'east'}` })] : []))),
    missing('We link reports by place only. Being close together does not mean one caused the other.'),
  ];
}

function indexPage() {
  const { pack } = state;
  heading('', 'Countries, organisations and people in office', 'Pick a name, or search. Each page shows who runs a place, its figures over time and what was reported there this week.');
  document.title = 'Countries, organisations and people in office | Live Map';
  state.groups = [];
  renderFigures(null);
  globe.setReports(drawable(sortReports(inTime(state.world))).map((row, index) => ({ ...row, named: index < 4 })));
  el('profileFeedTitle').textContent = state.brief ? `Countries, most reports ${state.past ? 'that week' : 'this week'} first` : 'Countries';
  el('profileList').replaceChildren(make('div', { className: 'profile-all' }, ...countList(Object.keys(pack.countries))));
  return [part('member', 'Organisations', make('ul', { className: 'profile-names' }, ...Object.entries(pack.organisations).map(([id, org]) => make('li', {}, to('org', id, org.name))))), missing()];
}

function unknownPage() {
  heading('', 'We have no page for that', 'Search for a country, an organisation or a head of state or government.');
  state.groups = [];
  el('profileFeedTitle').textContent = 'Countries';
  el('profileList').replaceChildren(make('div', { className: 'profile-all' }, ...countList(Object.keys(state.pack.countries))));
  return [missing()];
}

function render() {
  const { asked, pack } = state;
  if (!state.loaded) return;
  if (!pack) {
    heading('', 'The facts did not load', 'This is a problem on our side or with your connection. Reload the page to try again.');
    el('profileState').textContent = '';
    return;
  }
  state.tag = () => '';
  let parts;
  if (!asked) parts = indexPage();
  else if (asked.type === 'event') parts = eventPage(asked.id);
  else {
    const id = asked.type === 'country' ? countryCode(asked.id, pack, state.shapes) : asked.id;
    if (asked.type === 'country' && id) parts = countryPage(id);
    else if (asked.type === 'org' && Object.hasOwn(pack.organisations, id)) parts = orgPage(id);
    else if (asked.type === 'person' && Object.hasOwn(pack.people, id)) parts = personPage(id);
    else parts = unknownPage();
  }
  el('profileParts').replaceChildren(...parts);
  renderView();
  strip.setReports(asked && state.groups.length ? state.groups[0].rows : state.world, state.past || Date.now(), Boolean(state.past));
  renderReports();
  renderState();
}

function renderState() {
  const facts = state.pack ? `Facts from ${dayText(state.pack.builtAt.slice(0, 10))}.` : '';
  const reports = state.brief && state.past ? ' Reports from our archive.' : state.brief ? ` Reports checked ${formatAge(Date.now() - Math.min(Date.now(), Number(state.brief.generatedAt) || Date.now()))}.` : state.offline ? ' Reports did not load.' : ' Loading reports.';
  el('profileState').textContent = `${facts}${reports}`;
}

// ---- Loading ----

/** The pack published this week, or the copy that ships with the site when that one is newer or alone. */
async function loadPack() {
  const [fresh, bundled] = await Promise.all([
    getJson('/api/country-pack', 7000).then((answer) => (answer.available ? readPack(answer.pack) : null)).catch(() => null),
    getJson('/data/profiles/pack.json').then((raw) => readPack(raw)).catch(() => null),
  ]);
  return [fresh, bundled].filter(Boolean).sort((a, b) => Date.parse(b.builtAt) - Date.parse(a.builtAt))[0] || null;
}

async function start() {
  const reports = (state.past ? loadPast(state.past) : loadWeek(45000)).catch(() => null);
  [state.pack, state.shapes, state.conflict] = await Promise.all([
    loadPack(),
    getJson('/data/overlays/countries.json').then(readShapes).catch(() => []),
    getJson('/data/profiles/conflict.json').catch(() => null),
  ]);
  state.loaded = true;
  if (state.shapes.length) globe.setLines(state.shapes.flatMap((one) => one.rings));
  render();
  document.body.dataset.liveMapReady = '1';
  useReports(await reports);
}

function useReports(brief) {
  state.brief = brief;
  state.offline = !brief;
  state.world = worldReports(brief, { now: state.past || Date.now() }).map((row) => ({ ...row, country: row.country || countryAt(state.shapes, row) }));
  render();
}

/** Moves the page to the week that ends on `day`, or back to now. The address keeps it, so it can be shared. */
function openWeek(day) {
  const url = new URL(location.href);
  if (day) url.searchParams.set('week', day); else url.searchParams.delete('week');
  history.pushState(null, '', url);
  readWeek();
}

async function readWeek() {
  const past = askedWeek();
  if (past === state.past) return;
  Object.assign(state, { past, brief: null, offline: false, world: [], subject: null, picked: null, limit: PAGE_ROWS });
  globe.setTime(past || Date.now());
  render();
  const brief = await (past ? loadPast(past) : loadWeek(45000)).catch(() => null);
  if (past === state.past) useReports(brief);
}

// ---- Search ----

const input = el('profileInput');
const matches = el('profileMatches');
function search() {
  const query = input.value.trim();
  const found = state.pack ? searchPack(state.pack, query) : [];
  matches.hidden = !found.length;
  matches.replaceChildren(...found.map((one) => make('li', {}, make('a', { href: profileUrl(one.type, one.id, week()) }, make('strong', { text: one.name }), make('small', { text: one.detail })))));
  el('profileHelp').textContent = query.length < 2 || found.length ? '' : `Nothing called "${query}". Only heads of state and government have a person page.`;
  return found;
}
input.addEventListener('input', search);
el('profileForm').addEventListener('submit', (event) => { event.preventDefault(); if (search().length) location.assign(matches.querySelector('a').href); });
page.querySelectorAll('[data-show]').forEach((button) => button.addEventListener('click', () => {
  asLinks = button.dataset.show === 'links';
  const url = new URL(location.href);
  if (asLinks) url.searchParams.set('view', 'links'); else url.searchParams.delete('view');
  history.replaceState(null, '', url);
  renderView();
}));
page.querySelectorAll('[data-zoom]').forEach((button) => button.addEventListener('click', () => globe.zoomBy(Number(button.dataset.zoom))));
if (!state.asked) el('profileIndex').setAttribute('aria-current', 'page');
addEventListener('popstate', readWeek);
if (state.past) globe.setTime(state.past);
setInterval(() => {
  page.querySelectorAll('time[data-at]').forEach((node) => { node.textContent = ageText(Number(node.dataset.at)); });
  if (state.loaded) renderState();
}, 60000);
start();
