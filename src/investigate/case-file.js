// Case files: a named set of items, notes, the person's own graph nodes and links, the time brush and
// the map view, saved in this browser through the storage wrapper. Export and import as JSON with
// strict validation; export a readable Markdown or printable HTML brief. All feed text is untrusted:
// it is cleaned on the way in and escaped on the way out.
import { safeSourceUrl } from '../sources/source-url.js';
import { ITEM_KINDS, KIND_LABELS, plain } from './items.js';
import { formatItemTime, formatTime } from './analysis.js';

export const CASE_SCHEMA = 'live-map-case/1';
export const STORAGE_KEY = 'live-map.investigate.cases.v1';
export const CASE_LIMITS = Object.freeze({ cases: 20, items: 500, notes: 20000, userNodes: 100, userLinks: 300, bytes: 1_500_000, importBytes: 2_000_000, name: 80 });
const ID = /^[a-z0-9][a-z0-9_.:-]{0,190}$/i;
const SEVERITIES = new Set(['critical', 'high', 'medium', 'low', 'unknown']);

// Times outside 1990 to 2100 are not report times; an extreme value would make the timeline huge.
const TIME_MIN = Date.UTC(1990, 0, 1);
const TIME_MAX = Date.UTC(2100, 0, 1);
const num = (value, min, max) => (Number.isFinite(value) && value >= min && value <= max ? value : null);
const iso = (value) => (typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(Date.parse(value)).toISOString() : null);
const multiline = (value, limit) => {
  if (typeof value !== 'string') return '';
  let out = '';
  for (const char of value) {
    const code = char.charCodeAt(0);
    out += (code < 32 && code !== 10) || code === 127 ? ' ' : char;
  }
  return out.slice(0, limit);
};

export function newCaseId(now = Date.now(), random = Math.random) {
  return `case-${now.toString(36)}-${Math.floor(random() * 1e8).toString(36)}`;
}

/** The part of an item a case keeps. Nothing else of the feed record is stored. */
export function snapshotItem(item) {
  const lat = num(item.lat, -90, 90);
  const lon = num(item.lon, -180, 180);
  const hasCoords = lat !== null && lon !== null;
  const out = {
    uid: plain(item.uid, 200),
    kind: item.kind,
    id: plain(item.id, 160),
    title: plain(item.title, 300),
    type: plain(item.type, 120),
    source: plain(item.source, 160),
    sourceUrl: safeSourceUrl(item.sourceUrl) || '',
    country: plain(item.country, 80),
    place: plain(item.place, 160),
    lat: hasCoords ? lat : null,
    lon: hasCoords ? lon : null,
    time: num(item.time, TIME_MIN, TIME_MAX),
    timeEnd: num(item.timeEnd, TIME_MIN, TIME_MAX),
    severity: SEVERITIES.has(item.severity) ? item.severity : null,
    precision: {
      label: plain(item.precision?.label, 120),
      date: plain(item.precision?.date, 120) || undefined,
      approximate: item.precision?.approximate === true,
      radiusKm: num(item.precision?.radiusKm, 0, 1000) ?? undefined,
    },
    // Kept so a reopened case rebuilds the same automatic links, and your links to a shared name still have their node.
    sourceKey: plain(item.sourceKey, 500),
    entities: (Array.isArray(item.entities) ? item.entities : []).slice(0, 8).map((e) => ({ name: plain(e?.name, 160), role: plain(e?.role, 60) })).filter((e) => e.name),
  };
  if (item.kind === 'conflict') {
    const d = item.deaths || {};
    out.deaths = { low: num(d.low, 0, 1e7), best: num(d.best, 0, 1e7), high: num(d.high, 0, 1e7) };
    out.flag = plain(item.flag, 60);
  }
  return out;
}

function cleanItem(raw, errors, index) {
  if (!raw || typeof raw !== 'object') { errors.push(`items[${index}] is not an object`); return null; }
  if (!ITEM_KINDS.includes(raw.kind)) { errors.push(`items[${index}].kind is not known`); return null; }
  if (typeof raw.uid !== 'string' || !raw.uid.startsWith(`${raw.kind}:`)) { errors.push(`items[${index}].uid is missing`); return null; }
  const item = snapshotItem(raw);
  if (!item.title) { errors.push(`items[${index}].title is missing`); return null; }
  return item;
}

/** Checks and cleans a case from storage or a file. Returns { ok, value, errors }. Never throws. */
export function validateCase(raw) {
  const errors = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, errors: ['The file is not a case.'] };
  if (raw.schema !== CASE_SCHEMA) return { ok: false, errors: [`Unknown format. Expected ${CASE_SCHEMA}.`] };
  const name = plain(raw.name, CASE_LIMITS.name);
  if (!name) errors.push('name is missing');
  const id = typeof raw.id === 'string' && ID.test(raw.id) ? raw.id : null;
  if (!id) errors.push('id is not valid');
  const items = [];
  const rawItems = Array.isArray(raw.items) ? raw.items : [];
  if (rawItems.length > CASE_LIMITS.items) errors.push(`at most ${CASE_LIMITS.items} items`);
  const seen = new Set();
  rawItems.slice(0, CASE_LIMITS.items).forEach((entry, index) => {
    const item = cleanItem(entry, errors, index);
    if (item && !seen.has(item.uid)) { seen.add(item.uid); items.push(item); }
  });
  const graph = raw.graph && typeof raw.graph === 'object' ? raw.graph : {};
  const nodes = [];
  for (const node of (Array.isArray(graph.nodes) ? graph.nodes : []).slice(0, CASE_LIMITS.userNodes)) {
    if (!node || typeof node.id !== 'string' || !ID.test(node.id) || !node.id.startsWith('user:')) { errors.push('a graph node is not valid'); continue; }
    nodes.push({ id: node.id, label: plain(node.label, 120) || 'Note', note: multiline(node.note, 2000) });
  }
  const nodeIds = new Set([...nodes.map((n) => n.id), ...items.map((i) => i.uid)]);
  const links = [];
  for (const link of (Array.isArray(graph.links) ? graph.links : []).slice(0, CASE_LIMITS.userLinks)) {
    if (!link || typeof link.id !== 'string' || !ID.test(link.id) || typeof link.from !== 'string' || typeof link.to !== 'string') { errors.push('a graph link is not valid'); continue; }
    // Links to entity nodes are kept; they are rebuilt from the items when the case opens.
    if (!(nodeIds.has(link.from) || link.from.startsWith('entity:')) || !(nodeIds.has(link.to) || link.to.startsWith('entity:'))) continue;
    links.push({ id: link.id, from: plain(link.from, 200), to: plain(link.to, 200), label: plain(link.label, 120) || 'related' });
  }
  const view = raw.view && typeof raw.view === 'object' ? {
    lat: num(raw.view.lat, -90, 90), lon: num(raw.view.lon, -180, 180), zoom: num(raw.view.zoom, 0, 22),
  } : null;
  const range = raw.range && num(raw.range.from, 0, 8.64e15) != null && num(raw.range.to, 0, 8.64e15) != null && raw.range.from <= raw.range.to
    ? { from: raw.range.from, to: raw.range.to } : null;
  const settings = { km: num(raw.settings?.km, 0.1, 500) ?? 25, hours: num(raw.settings?.hours, 0.1, 24 * 90) ?? 24 };
  if (errors.length) return { ok: false, errors: errors.slice(0, 10) };
  return {
    ok: true,
    errors: [],
    value: {
      schema: CASE_SCHEMA, id, name,
      createdAt: iso(raw.createdAt) || new Date().toISOString(),
      updatedAt: iso(raw.updatedAt) || new Date().toISOString(),
      notes: multiline(raw.notes, CASE_LIMITS.notes),
      view: view && view.lat != null && view.lon != null && view.zoom != null ? view : null,
      range, settings, items, graph: { nodes, links },
    },
  };
}

export function parseCaseJson(text) {
  if (typeof text !== 'string') return { ok: false, errors: ['No file text.'] };
  if (text.length > CASE_LIMITS.importBytes) return { ok: false, errors: ['The file is larger than 2 MB.'] };
  let raw;
  try { raw = JSON.parse(text); } catch { return { ok: false, errors: ['The file is not valid JSON.'] }; }
  return validateCase(raw);
}

export function exportCaseJson(value) {
  return JSON.stringify(value, null, 2);
}

// ---------- browser storage ----------

export function loadCases(storage) {
  let parsed = null;
  try { parsed = JSON.parse(storage?.getItem?.(STORAGE_KEY) || 'null'); } catch { parsed = null; }
  const list = Array.isArray(parsed?.cases) ? parsed.cases : [];
  return list.map(validateCase).filter((result) => result.ok).map((result) => result.value).slice(0, CASE_LIMITS.cases);
}

/** Saves or replaces one case. Returns { ok, cases, error }. Keeps the size and count limits. */
export function saveCase(storage, value, existing = loadCases(storage)) {
  const checked = validateCase(value);
  if (!checked.ok) return { ok: false, error: checked.errors.join('; '), cases: existing };
  const others = existing.filter((c) => c.id !== checked.value.id);
  if (others.length >= CASE_LIMITS.cases) return { ok: false, error: `At most ${CASE_LIMITS.cases} cases are kept in this browser. Delete one first.`, cases: existing };
  const cases = [checked.value, ...others];
  const text = JSON.stringify({ cases });
  if (text.length > CASE_LIMITS.bytes) return { ok: false, error: 'Saved cases would pass 1.5 MB in this browser. Delete a case or remove items.', cases: existing };
  if (!storage?.setItem || storage.setItem(STORAGE_KEY, text) === false) return { ok: false, error: 'This browser did not allow saving. Export the case as a file instead.', cases: existing };
  return { ok: true, cases };
}

export function deleteCase(storage, id, existing = loadCases(storage)) {
  const cases = existing.filter((c) => c.id !== id);
  const ok = storage?.setItem?.(STORAGE_KEY, JSON.stringify({ cases })) !== false;
  return { ok, cases: ok ? cases : existing };
}

// ---------- briefs ----------

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
}

/** Markdown-safe text: every character Markdown or HTML could read as markup is escaped. */
export function escapeMarkdown(value) {
  return String(value ?? '').replace(/[\r\n]+/g, ' ')
    .replace(/[\\`*_{}[\]()#+\-.!|~]/g, (char) => `\\${char}`)
    .replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const markdownUrl = (url) => {
  const safe = safeSourceUrl(url);
  return safe ? safe.replace(/[()<>\s]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`) : '';
};

export const BRIEF_LIMITS = Object.freeze([
  'Built only from what this page had loaded and the UCDP snapshot. Absence of a record does not mean nothing happened.',
  'Reports come from public feeds and can be delayed, duplicated, wrong or changed by their source after loading.',
  'UCDP Candidate events are a provisional historical dataset, not live. Events can change or be dropped before the annual UCDP GED.',
  'Places marked approximate show only a district, province, region or country, not where something happened.',
  'Automatic links show only shared records, names as published, or nearness in place and time. They do not show cause or intent. Links marked "yours" are the author\'s own notes.',
  'Not for targeting, tracking or locating people. Check original sources before acting on anything here.',
]);

function itemLine(item) {
  const parts = [KIND_LABELS[item.kind], item.type, formatItemTime(item)];
  if (item.timeEnd && item.timeEnd !== item.time) parts.push(`to ${formatItemTime(item, item.timeEnd)}`);
  if (item.place || item.country) parts.push([item.place, item.country].filter(Boolean).join(', '));
  if (item.lat != null) parts.push(`${item.lat.toFixed(3)}, ${item.lon.toFixed(3)}${item.precision?.approximate ? ' (approximate)' : ''}`);
  if (item.precision?.label) parts.push(`place: ${item.precision.label}`);
  if (item.precision?.date) parts.push(`date: ${item.precision.date}`);
  if (item.deaths?.best != null) parts.push(`deaths best ${item.deaths.best} (low ${item.deaths.low ?? '?'}, high ${item.deaths.high ?? '?'})`);
  if (item.severity && item.severity !== 'unknown') parts.push(`severity as given: ${item.severity}`);
  if (item.flag) parts.push(`UCDP flag: ${item.flag}`);
  if (item.source) parts.push(`source: ${item.source}`);
  return parts.filter(Boolean);
}

export function caseToMarkdown(value, { links = [], generatedAt = new Date().toISOString() } = {}) {
  const lines = [`# ${escapeMarkdown(value.name)}`, '', `Case brief generated ${escapeMarkdown(generatedAt.slice(0, 16).replace('T', ' '))} UTC from Live Map.`, ''];
  if (value.range) lines.push(`Time window: ${escapeMarkdown(formatTime(value.range.from))} to ${escapeMarkdown(formatTime(value.range.to))}`, '');
  if (value.view) lines.push(`Map view: ${value.view.lat.toFixed(3)}, ${value.view.lon.toFixed(3)}, zoom ${value.view.zoom}`, '');
  lines.push('## Notes', '', value.notes ? value.notes.split('\n').map((line) => `> ${escapeMarkdown(line)}`).join('\n') : '_No notes._', '');
  lines.push(`## Items (${value.items.length})`, '');
  for (const item of value.items) {
    const url = markdownUrl(item.sourceUrl);
    lines.push(`- **${escapeMarkdown(item.title)}**${url ? ` [source](${url})` : ''}`);
    lines.push(`  ${itemLine(item).map(escapeMarkdown).join(' · ')}`);
  }
  if (links.length) {
    lines.push('', `## Links (${links.length})`, '');
    for (const link of links) lines.push(`- ${escapeMarkdown(link.fromLabel)} — ${escapeMarkdown(link.toLabel)}: ${escapeMarkdown(link.reason)}${link.origin === 'user' ? ' (yours)' : ''}`);
  }
  const sources = [...new Set(value.items.map((item) => item.source).filter(Boolean))];
  lines.push('', '## Sources', '', ...sources.map((source) => `- ${escapeMarkdown(source)}`));
  if (value.items.some((item) => item.kind === 'conflict')) lines.push('- UCDP Candidate Events Dataset, CC BY 4.0. Hegre, Croicu, Eck and Högbladh (2020), Research \\& Politics\\. https://ucdp\\.uu\\.se/downloads/');
  lines.push('', '## Limits', '', ...BRIEF_LIMITS.map((limit) => `- ${escapeMarkdown(limit)}`), '');
  return lines.join('\n');
}

export function caseToHtml(value, { links = [], generatedAt = new Date().toISOString() } = {}) {
  const e = escapeHtml;
  const rows = value.items.map((item) => {
    const url = safeSourceUrl(item.sourceUrl);
    return `<li><strong>${e(item.title)}</strong>${url ? ` <a href="${e(url)}" rel="noopener noreferrer">source</a>` : ''}<br><span>${itemLine(item).map(e).join(' · ')}</span></li>`;
  }).join('\n');
  const linkRows = links.map((link) => `<li>${e(link.fromLabel)} — ${e(link.toLabel)}: ${e(link.reason)}${link.origin === 'user' ? ' <em>(yours)</em>' : ''}</li>`).join('\n');
  const sources = [...new Set(value.items.map((item) => item.source).filter(Boolean))].map((s) => `<li>${e(s)}</li>`).join('');
  const ucdp = value.items.some((item) => item.kind === 'conflict') ? '<li>UCDP Candidate Events Dataset, CC BY 4.0. Hegre, Croicu, Eck and Högbladh (2020), Research &amp; Politics. https://ucdp.uu.se/downloads/</li>' : '';
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${e(value.name)}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:52rem;margin:2rem auto;padding:0 1rem;color:#12304a}h1{font-size:1.6rem}h2{font-size:1.15rem;margin-top:1.6rem;border-bottom:1px solid #b7c9ce}li{margin:.4rem 0}span{color:#445d6e;font-size:.9rem}blockquote{white-space:pre-wrap;border-left:3px solid #b7c9ce;margin:0;padding-left:.8rem}@media print{a{color:inherit}}</style>
</head><body>
<h1>${e(value.name)}</h1>
<p>Case brief generated ${e(generatedAt.slice(0, 16).replace('T', ' '))} UTC from Live Map.${value.range ? ` Time window ${e(formatTime(value.range.from))} to ${e(formatTime(value.range.to))}.` : ''}</p>
<h2>Notes</h2>${value.notes ? `<blockquote>${e(value.notes)}</blockquote>` : '<p>No notes.</p>'}
<h2>Items (${value.items.length})</h2><ul>${rows}</ul>
${links.length ? `<h2>Links (${links.length})</h2><ul>${linkRows}</ul>` : ''}
<h2>Sources</h2><ul>${sources}${ucdp}</ul>
<h2>Limits</h2><ul>${BRIEF_LIMITS.map((limit) => `<li>${e(limit)}</li>`).join('')}</ul>
</body></html>
`;
}
