// Alert rules: what a person asks to be told about, and the test that decides whether one loaded
// report matches. Pure functions, no DOM and no network. Rules live in this browser only.
//
// A rule has a type and optional filters shared by every type:
//   reports   category, severity at or above, keyword or source (at least one is required)
//   nearby    within `km` of a fixed point, or of the device location kept in memory
//   geofence  inside a saved geofence from the Draw & measure tool
//   quake     an earthquake of magnitude `minMagnitude` or more
// Reports without real coordinates never match a place rule. An unknown severity never matches
// "at or above": unknown is not low.
import { CATEGORIES } from '../config.js';
import { contains } from '../annotate/geofence.js';
import { eventCoordinates, haversineKm } from './place-watch.js';
import { safeSourceUrl } from '../sources/source-url.js';

export const RULE_LIMIT = 30;
export const RULE_TYPES = Object.freeze(['reports', 'nearby', 'geofence', 'quake']);
export const SEVERITY_RANK = Object.freeze({ low: 1, medium: 2, high: 3, critical: 4 });
export const MAX_KM = 5000;

const TYPE_LABELS = { reports: 'Reports', nearby: 'Near a place', geofence: 'Inside a geofence', quake: 'Earthquake' };
export const ruleTypeLabel = (type) => TYPE_LABELS[type] || 'Rule';

// Feed text is untrusted: drop control and direction-override characters, collapse space, cap length.
export function cleanText(value, max = 200) {
  let out = '';
  for (const char of String(value ?? '')) {
    const code = char.codePointAt(0);
    const hidden = code < 32 || (code >= 0x7f && code <= 0x9f) || (code >= 0x200b && code <= 0x200f)
      || (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069) || code === 0xfeff;
    out += hidden ? ' ' : char;
  }
  const text = out.replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

const finite = (value) => {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const MAX_DATE_MS = 8.64e15;

/** Report time in milliseconds, or null. Accepts numbers and ISO strings. */
export function eventTime(event = {}) {
  for (const value of [event.occurredAt, event.startedAt, event.time, event.updatedAt]) {
    if (value === null || value === undefined || value === '') continue;
    const ms = typeof value === 'number' ? value : Date.parse(value);
    if (Number.isFinite(ms) && Math.abs(ms) <= MAX_DATE_MS) return ms;
  }
  return null;
}

/** Magnitude from the normalised record, or null. */
export function eventMagnitude(event = {}) {
  const direct = finite(event.metadata?.magnitude ?? event.magnitude ?? event.details?.magnitude);
  if (direct !== null) return direct;
  const shown = finite(String(event.details?.Magnitude ?? '').replace(/[^0-9.+-]/g, ''));
  return shown;
}

const eventSource = (event) => String(event.sourceName || event.source || event.publisher || '');

function normalizeAnchor(anchor) {
  if (!anchor || typeof anchor !== 'object') return null;
  if (anchor.kind === 'device') return { kind: 'device', label: 'My location' };
  const lat = finite(anchor.lat);
  const lon = finite(anchor.lon);
  if (anchor.kind !== 'fixed' || lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { kind: 'fixed', lat, lon, label: cleanText(anchor.label, 60) || `${lat.toFixed(2)}, ${lon.toFixed(2)}` };
}

/** Checks a rule from the form, a command or storage. Returns { valid, errors, rule }. */
export function validateRule(raw = {}, { now = Date.now() } = {}) {
  const errors = [];
  const type = RULE_TYPES.includes(raw.type) ? raw.type : null;
  if (!type) errors.push(`Type must be one of ${RULE_TYPES.join(', ')}.`);
  const rule = {
    id: typeof raw.id === 'string' && /^[\w-]{1,60}$/.test(raw.id) ? raw.id : `r-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    type,
    name: cleanText(raw.name, 60),
    enabled: raw.enabled !== false,
    createdAt: finite(raw.createdAt) ?? now,
    snoozedUntil: Math.max(0, finite(raw.snoozedUntil) ?? 0),
    categories: [],
    minSeverity: '',
    keyword: cleanText(raw.keyword, 80),
    source: cleanText(raw.source, 80),
  };
  const categories = Array.isArray(raw.categories) ? raw.categories : (raw.category ? [raw.category] : []);
  for (const category of categories) {
    if (!Object.hasOwn(CATEGORIES, category)) errors.push(`Unknown category: ${cleanText(category, 30)}.`);
    else if (!rule.categories.includes(category)) rule.categories.push(category);
  }
  if (raw.minSeverity) {
    if (Object.hasOwn(SEVERITY_RANK, raw.minSeverity)) rule.minSeverity = raw.minSeverity;
    else errors.push('Severity must be low, medium, high or critical.');
  }
  if (type === 'reports' && !rule.categories.length && !rule.minSeverity && !rule.keyword && !rule.source) {
    errors.push('Choose at least one filter: category, severity, keyword or source.');
  }
  if (type === 'nearby') {
    const km = finite(raw.km);
    if (km === null || km < 1 || km > MAX_KM) errors.push(`Distance must be from 1 to ${MAX_KM} km.`);
    else rule.km = km;
    const anchor = normalizeAnchor(raw.anchor);
    if (!anchor) errors.push('Choose a place, the map centre or your location.');
    else rule.anchor = anchor;
  }
  if (type === 'geofence') {
    if (typeof raw.fenceId !== 'string' || !raw.fenceId || raw.fenceId.length > 80) errors.push('Choose a saved geofence.');
    else rule.fenceId = raw.fenceId;
    rule.fenceName = cleanText(raw.fenceName, 60);
  }
  if (type === 'quake') {
    const magnitude = finite(raw.minMagnitude);
    if (magnitude === null || magnitude < 0 || magnitude > 10) errors.push('Magnitude must be from 0 to 10.');
    else rule.minMagnitude = magnitude;
  }
  if (!rule.name && type) rule.name = describeRule(rule).slice(0, 60);
  return { valid: errors.length === 0, errors, rule };
}

/** Stored rules may be damaged; keep only the valid ones. */
export function normalizeRules(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of list.slice(0, RULE_LIMIT)) {
    if (!raw || typeof raw !== 'object') continue;
    const { valid, rule } = validateRule(raw);
    if (valid && !seen.has(rule.id)) { seen.add(rule.id); out.push(rule); }
  }
  return out;
}

/** One plain sentence for a rule. */
export function describeRule(rule) {
  const parts = [];
  if (rule.type === 'quake') parts.push(`Earthquakes of magnitude ${rule.minMagnitude ?? '?'} or more`);
  else if (rule.type === 'nearby') parts.push(`Reports within ${rule.km ?? '?'} km of ${rule.anchor?.kind === 'device' ? 'my location' : (rule.anchor?.label || 'a place')}`);
  else if (rule.type === 'geofence') parts.push(`Reports inside ${rule.fenceName || 'a geofence'}`);
  else parts.push('Reports');
  if (rule.categories?.length) parts.push(`in ${rule.categories.map((c) => CATEGORIES[c]?.label || c).join(', ')}`);
  if (rule.minSeverity) parts.push(`${rule.minSeverity} severity or higher`);
  if (rule.keyword) parts.push(`mentioning "${rule.keyword}"`);
  if (rule.source) parts.push(`from ${rule.source}`);
  return parts.join(', ');
}

/** True when the rule can be evaluated now: on, not snoozed. Pause-all is checked by the caller. */
export const isRuleActive = (rule, now = Date.now()) => rule.enabled && !(rule.snoozedUntil > now);

/**
 * Does one loaded report match the rule? `context` carries what the rule cannot know alone:
 * `device` ({lat, lon} or null, kept in memory) and `fences` (Map of fence id to geofence).
 */
export function matchEvent(rule, event, context = {}) {
  if (!event || typeof event !== 'object') return false;
  if (rule.categories?.length && !rule.categories.includes(event.category)) return false;
  if (rule.minSeverity && !((SEVERITY_RANK[event.severity] ?? 0) >= SEVERITY_RANK[rule.minSeverity])) return false;
  if (rule.keyword) {
    const text = `${event.title ?? ''} ${event.summary ?? event.description ?? ''} ${event.place ?? ''}`.toLowerCase();
    if (!rule.keyword.toLowerCase().split(/\s+/).every((word) => text.includes(word))) return false;
  }
  if (rule.source && !eventSource(event).toLowerCase().includes(rule.source.toLowerCase())) return false;
  if (rule.type === 'quake') {
    const magnitude = eventMagnitude(event);
    return event.category === 'earthquake' && magnitude !== null && magnitude >= rule.minMagnitude;
  }
  if (rule.type === 'nearby') {
    const point = eventCoordinates(event);
    const origin = rule.anchor?.kind === 'device' ? context.device : rule.anchor;
    if (!point || !origin || !Number.isFinite(origin.lat) || !Number.isFinite(origin.lon)) return false;
    return haversineKm(origin, point) <= rule.km;
  }
  if (rule.type === 'geofence') {
    const point = eventCoordinates(event);
    const fence = context.fences?.get?.(rule.fenceId);
    return Boolean(point && fence && contains(fence, point.lon, point.lat));
  }
  return true;
}

/** Why a rule cannot be evaluated yet, or null. Such a rule is not primed and not marked as seen. */
export function ruleNeeds(rule, context = {}) {
  if (rule.type === 'nearby' && rule.anchor?.kind === 'device' && !context.device) return 'Needs your location. Press "Use my location" once; it is kept in memory only.';
  if (rule.type === 'geofence' && !context.fences?.get?.(rule.fenceId)) return 'The geofence is not on the active board any more.';
  return null;
}

/** The alert for one match. The id is stable, so the same report never alerts twice for a rule. */
export function alertForMatch(rule, event, key) {
  const where = cleanText(event.place || event.locationName || '', 80);
  const source = cleanText(eventSource(event), 60);
  const point = eventCoordinates(event);
  const magnitude = rule.type === 'quake' ? eventMagnitude(event) : null;
  return {
    id: `rule:${rule.id}:${key}`,
    title: cleanText(event.title || 'New report', 160),
    body: [`Rule: ${rule.name}`, where, magnitude !== null ? `Magnitude ${magnitude}` : '', source ? `Source: ${source}` : ''].filter(Boolean).join(' · '),
    at: eventTime(event),
    sourceUrl: safeSourceUrl(event.sourceUrl) || safeSourceUrl(event.providerUrl),
    lat: point?.lat ?? null,
    lon: point?.lon ?? null,
    kind: rule.type === 'quake' ? 'earthquake' : cleanText(event.category || 'report', 40),
    severity: event.severity,
    ruleId: rule.id,
  };
}
