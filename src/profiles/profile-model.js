// What the profile pages say about a country, an organisation, a person in office or one report.
// Pure functions: no DOM, no network. The words follow the first screen's rule (src/ui/near-model.js):
// never say "none" about something that was not checked.
import { haversineKm } from '../alerts/place-watch.js';
import { foldText, worldMissing } from '../ui/near-model.js';
import { countryAt } from './locate.js';

export const COAST_KM = 200;
export const AROUND_KM = 500;
const TYPES = ['country', 'org', 'person', 'event'];

/** A page address. `week` is the last day of a past week, as YYYY-MM-DD, and stays out for this week. */
export const profileUrl = (type, id, week = '') => `/profile?id=${encodeURIComponent(`${type}:${id}`).replace(/%3A/g, ':')}${week ? `&week=${week}` : ''}`;

/** "country:SD" as { type, id }. Null when it is not an address this page knows. */
export function readId(value) {
  const at = String(value ?? '').indexOf(':');
  const type = String(value ?? '').slice(0, at);
  const id = String(value ?? '').slice(at + 1).trim();
  return TYPES.includes(type) && id && id.length <= 200 ? { type, id } : null;
}

// The town list's own spellings (vendor/natural-earth/places.json), including one with a typing mistake.
const TOWN_LIST_NAMES = {
  'united states of america': 'US', 'congo kinshasa': 'CD', 'congo brazzaville': 'CG', 'hong kong sar': 'HK', 'macau sar': 'MO', czechia: 'CZ', 'the bahamas': 'BS', 'cape verde': 'CV', 'east timor': 'TL',
  'necw zealand': 'NZ', 'chatham islands': 'NZ', 'kermadec islands': 'NZ', 'svalbard and jan mayen islands': 'SJ', vatican: 'VA',
};

/** A country by code or by any name our own files use for it, so links from the town list work too. */
export function countryCode(value, pack, shapes = []) {
  const code = String(value ?? '').toUpperCase();
  if (pack.countries[code]) return code;
  const name = foldText(value);
  if (pack.countries[TOWN_LIST_NAMES[name]]) return TOWN_LIST_NAMES[name];
  return Object.keys(pack.countries).find((key) => foldText(pack.countries[key].name) === name)
    || shapes.find((shape) => foldText(shape.name) === name && pack.countries[shape.code])?.code || null;
}

const compact = (value, digits) => value.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
const BIG = [[1e12, 'trillion'], [1e9, 'billion'], [1e6, 'million']];

/** 51234567 people as "51.2 million", 12.34 percent as "12.3%". */
export function figureText(value, { unit, decimals = 0 }) {
  if (unit === 'percent') return `${compact(value, decimals)}%`;
  if (unit === 'years') return `${compact(value, decimals)} years`;
  const step = BIG.find(([size]) => Math.abs(value) >= size * 0.9995);
  const amount = step ? `${compact(value / step[0], value / step[0] >= 100 ? 0 : 1)} ${step[1]}` : compact(value, decimals);
  return unit === 'US dollars' ? `$${amount}` : amount;
}

/** The figures of one country, newest value first in each, in the pack's order. */
export function figures(country, indicators) {
  return Object.entries(indicators).filter(([id]) => country.facts[id]?.length).map(([id, indicator]) => {
    const points = country.facts[id];
    const [first, last] = [points[0], points.at(-1)];
    const [then, now] = [figureText(first[1], indicator), figureText(last[1], indicator)];
    return { id, ...indicator, points, value: now, year: last[0], before: points.length < 2 ? '' : then === now ? `Same in ${first[0]}` : `${then} in ${first[0]}` };
  });
}

export const dayText = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const LEADS = { state: 'Head of state', government: 'Head of government' };

/** Who runs a country: one entry per person, and a plain line for each office nobody could be named for. */
export function leadership(country, pack) {
  const people = new Map();
  for (const office of country.offices) {
    const one = people.get(office.person) || { id: office.person, name: pack.people[office.person].name, roles: [], title: office.title, since: office.since, listed: office.listed || null };
    one.roles.push(LEADS[office.role]);
    if (office.since && (!one.since || office.since < one.since)) one.since = office.since;
    people.set(office.person, one);
  }
  const unsure = country.unsure.map((role) => LEADS[role].toLowerCase());
  return {
    people: [...people.values()].map((one) => ({ ...one, roles: one.roles.join(' and ').replace(/ and H/, ' and h') })),
    unsure: unsure.length ? `The ${unsure.join(' and the ')} ${unsure.length > 1 ? 'are' : 'is'} not named here: our sources do not agree on who it is.` : '',
  };
}

const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
export const reportCount = (n) => plural(n, 'report');
const monthName = (month, style = 'long') => new Date(`${month}-15T12:00:00Z`).toLocaleDateString(undefined, { month: style, timeZone: 'UTC' });

const side = (name) => name.replace(/^Government of (.*?)(?: \(.*\))?$/, 'the government of $1');
/** UCDP writes "A - B", with B "Civilians" when A attacked them. Its placeholder codes are not names. */
export function sidesText(pair) {
  if (/XXX\d/.test(pair)) return null;
  const cut = pair.lastIndexOf(' - ');
  const [a, b] = [side(pair.slice(0, cut)), side(pair.slice(cut + 3))];
  const words = b === 'Civilians' ? `${a} against civilians` : `${a} against ${b}`;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** One country's rows from data/profiles/conflict.json as something to show. Null when UCDP lists nothing. */
export function conflict(code, summary) {
  const row = summary?.countries?.[code];
  if (!row) return null;
  const total = row.deaths.reduce((sum, n) => sum + n, 0);
  const months = summary.months.map((month, index) => ({ short: monthName(month, 'short'), long: `${monthName(month)} ${month.slice(0, 4)}`, deaths: row.deaths[index], events: row.events[index] }));
  const [first, last] = [summary.months[0], summary.months.at(-1)];
  return {
    total, low: row.low, high: row.high,
    events: row.events.reduce((sum, n) => sum + n, 0),
    period: `${monthName(first)} to ${monthName(last)} ${last.slice(0, 4)}`,
    months,
    worst: months.reduce((most, month) => (month.deaths > most.deaths ? month : most)),
    sides: row.sides.map(([pair, deaths]) => ({ text: sidesText(pair), deaths })).filter((one) => one.text),
  };
}

/** Reports inside the borders of `codes`, and the ones at sea within COAST_KM of them. */
export function reportsIn(rows, shapes, codes) {
  const inside = [], coast = [];
  const mine = shapes.filter((shape) => codes.includes(shape.code));
  for (const row of rows) {
    const code = row.country === undefined ? countryAt(shapes, row) : row.country;
    if (code ? codes.includes(code) : false) inside.push({ ...row, country: code });
    else if (!code && codes.length === 1) {
      const distanceKm = coastKm(mine, row);
      if (distanceKm <= COAST_KM) coast.push({ ...row, country: null, distanceKm });
    }
  }
  return { inside, coast };
}

function coastKm(shapes, row) {
  let best = Infinity;
  for (const { rings, box } of shapes) {
    // Two degrees of latitude is more than COAST_KM; longitude shrinks towards the poles.
    const wide = 2 / Math.max(0.05, Math.cos(row.lat * (Math.PI / 180)));
    if (row.lat < box[1] - 2 || row.lat > box[3] + 2 || row.lon < box[0] - wide || row.lon > box[2] + wide) continue;
    for (let i = 0; i < rings[0].length; i += 2) best = Math.min(best, haversineKm(row, { lon: rings[0][i], lat: rings[0][i + 1] }));
  }
  return best;
}

/** Reports per country code. */
export function countByCountry(rows) {
  const counts = new Map();
  for (const row of rows) if (row.country) counts.set(row.country, (counts.get(row.country) || 0) + 1);
  return counts;
}

/** Other reports within `km` of a point or a report, closest first. */
export function around(rows, centre, km = AROUND_KM) {
  return rows.filter((row) => row.id !== centre.id && Number.isFinite(row.lat)).map((row) => ({ ...row, distanceKm: haversineKm(centre, row) }))
    .filter((row) => row.distanceKm <= km).sort((a, b) => a.distanceKm - b.distanceKm);
}

/** Countries, organisations and people whose name matches, start of the name first. */
export function searchPack(pack, query, limit = 8) {
  const wanted = foldText(query);
  if (wanted.length < 2) return [];
  const found = [];
  const look = (type, id, name, detail) => {
    const key = foldText(name);
    const score = key === wanted ? 0 : key.startsWith(wanted) ? 1 : ` ${key}`.includes(` ${wanted}`) ? 2 : -1;
    if (score >= 0) found.push({ type, id, name, detail, score });
  };
  for (const [id, one] of Object.entries(pack.countries)) look('country', id, one.name, 'Country or territory');
  for (const [id, one] of Object.entries(pack.organisations)) look('org', id, one.name, 'Organisation');
  for (const [id, one] of Object.entries(pack.people)) look('person', id, one.name, `${one.offices[0].title}, ${pack.countries[one.offices[0].country]?.name || ''}`);
  return found.sort((a, b) => a.score - b.score || a.name.localeCompare(b.name)).slice(0, limit);
}

/** What a page with reports leaves out. `offline` is true when the live feed did not load. */
export function gaps(brief, offline) {
  if (offline) return 'The reports did not load, so none are shown. That says nothing about the place.';
  if (brief?.past) return worldMissing(brief);
  const status = brief?.sourceStatus || {};
  const lost = [['usgs', 'earthquakes'], ['eonet', 'storms, fires and volcanoes'], ['gdacs', 'floods and other large disasters']]
    .filter(([id]) => status[id]?.ok === false || status[id]?.stale || !status[id]).map(([, what]) => what);
  const news = status.news && status.news.status !== 'configuration-required';
  if (news && (!status.news.ok || status.news.stale)) lost.push('the news');
  return `${lost.length ? `We could not check ${lost.join(' or ')} just now. ` : ''}${news ? 'News covers only attacks, explosions and protests in English headlines, and a program reads those with mistakes. No live source here covers politics or crime.' : 'No live source here covers war, politics, crime or local news.'}`;
}
