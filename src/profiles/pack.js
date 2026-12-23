// Reads the country pack: public facts about countries, organisations and the people who hold their
// top offices. CAIRN builds it every week (docs/COUNTRY_PACK.md). The server and the page both pass it
// through readPack, which copies known fields only, so nothing else in the file can reach a reader.
export const PACK_SCHEMA = 'live-map-pack/1';
export const PACK_MAX_BYTES = 2_000_000;

const CODE = /^[A-Z]{2}$/;
const ITEM = /^Q[1-9]\d{0,11}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ROLES = new Set(['state', 'government']);
// Markup, control characters and the invisible marks that flip reading direction.
const UNSAFE = /[<>\p{Cc}\p{Cf}]/u;

const text = (value, max = 160) => (typeof value === 'string' && value.trim() && value.length <= max && !UNSAFE.test(value) ? value : null);
const match = (value, pattern) => (typeof value === 'string' && pattern.test(value) ? value : null);
const list = (value, keep, max = 300) => (Array.isArray(value) ? value.slice(0, max).filter(keep) : []);
const entries = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value) : []);

function link(value, hosts = null) {
  if (typeof value !== 'string' || value.length > 500) return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  return !hosts || hosts.includes(url.hostname) ? url.href : null;
}

const wiki = (value) => link(value, ['en.wikipedia.org']);

function office(raw, needs) {
  const role = ROLES.has(raw?.role) ? raw.role : null;
  const title = text(raw?.title);
  const holder = needs === 'person' ? match(raw?.person, ITEM) : match(raw?.country, CODE);
  return role && title && holder ? { role, title, [needs]: holder, since: match(raw.since, DAY), listed: match(raw.listed, CODE) } : null;
}

function series(raw, today) {
  const points = list(raw, (point) => Array.isArray(point) && Number.isInteger(point[0]) && point[0] > 1900 && point[0] <= today && Number.isFinite(point[1]), 60);
  return points.map(([year, value]) => [year, value]).sort((a, b) => a[0] - b[0]);
}

/** A clean copy of a pack, or null when it is not one. */
export function readPack(raw, now = Date.now()) {
  if (raw?.schema !== PACK_SCHEMA || !Number.isFinite(Date.parse(raw.builtAt))) return null;
  const year = new Date(now).getUTCFullYear();
  const indicators = {};
  for (const [id, one] of entries(raw.indicators)) {
    if (/^[a-z]{2,20}$/.test(id) && text(one?.label) && text(one.unit)) indicators[id] = { label: one.label, unit: one.unit, code: text(one.code), decimals: Math.min(3, Math.max(0, Number(one.decimals) || 0)) };
  }
  const people = {};
  for (const [id, one] of entries(raw.people)) {
    const offices = list(one?.offices, () => true).map((item) => office(item, 'country')).filter(Boolean);
    if (ITEM.test(id) && text(one?.name) && offices.length) people[id] = { name: one.name, wikipedia: wiki(one.wikipedia), offices };
  }
  const organisations = {};
  for (const [id, one] of entries(raw.organisations)) {
    if (!ITEM.test(id) || !text(one?.name)) continue;
    organisations[id] = { name: one.name, about: text(one.about, 400), seat: text(one.seat), founded: match(one.founded, /^\d{4}$/), website: link(one.website), wikipedia: wiki(one.wikipedia), members: list(one.members, (code) => match(code, CODE)) };
  }
  const countries = {};
  for (const [code, one] of entries(raw.countries)) {
    if (!CODE.test(code) || !text(one?.name)) continue;
    const facts = {};
    for (const [id, points] of entries(one.facts)) if (indicators[id]) { const line = series(points, year); if (line.length) facts[id] = line; }
    const leaders = link(one.leaders?.url);
    countries[code] = {
      name: one.name,
      wikidata: match(one.wikidata, ITEM),
      wikipedia: wiki(one.wikipedia),
      capitals: list(one.capitals, (name) => text(name), 5),
      neighbours: list(one.neighbours, (other) => match(other, CODE)),
      offices: list(one.offices, () => true, 12).map((item) => office(item, 'person')).filter((item) => item && people[item.person]),
      unsure: list(one.unsure, (role) => ROLES.has(role), 2),
      leaders: leaders ? { url: leaders, updated: match(one.leaders.updated, DAY) } : null,
      organisations: list(one.organisations, (id) => organisations[id]),
      facts,
    };
  }
  if (Object.keys(countries).length < 200) return null;
  const sources = list(raw.sources, (one) => text(one?.name) && link(one.url), 10).map((one) => ({ id: text(one.id), name: one.name, url: link(one.url), licence: text(one.licence), fetchedAt: Number.isFinite(Date.parse(one.fetchedAt)) ? one.fetchedAt : null }));
  return { schema: PACK_SCHEMA, builtAt: raw.builtAt, sources, indicators, countries, people, organisations };
}
