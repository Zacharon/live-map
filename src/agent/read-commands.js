// Read commands over what the page has already loaded. They never fetch and never change state,
// so people, the dock and outside agents can call them freely.
import { cleanText } from './untrusted.js';
import { CLOCK_DRIFT_MS } from '../events/value-semantics.js';

const SEVERITY_ORDER = { critical: 4, high: 3, medium: 2, low: 1, unknown: 0 };
const SEVERITIES = Object.keys(SEVERITY_ORDER);

function timeOf(value) {
  if (value === null || value === undefined || value === '') return null;
  const ms = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

const iso = ms => (ms === null ? null : new Date(ms).toISOString());

function httpUrl(value) {
  try {
    const url = new URL(String(value));
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

const number = value => (typeof value === 'number' && Number.isFinite(value) ? value : null);

// One compact, cleaned record. Unknown values stay null rather than being invented.
export function compactReport(event, now = Date.now()) {
  const occurred = timeOf(event.occurredAt ?? event.time ?? event.startedAt);
  const updated = timeOf(event.updatedAt ?? event.updated);
  // A warning can be sent now for tomorrow. Its age is that of the newest time that has passed.
  const newest = Math.max(...[occurred, updated].filter(at => at !== null && at <= now));
  const lat = number(event.lat ?? event.latitude);
  const lon = number(event.lon ?? event.longitude);
  return {
    id: cleanText(event.id, 120),
    title: cleanText(event.title || event.name || event.summary || 'Untitled report', 200),
    occurredAt: iso(occurred),
    updatedAt: iso(updated),
    ageHours: Number.isFinite(newest) ? Math.round((now - newest) / 360_000) / 10 : null,
    startsInHours: occurred !== null && occurred - now >= CLOCK_DRIFT_MS ? Math.round((occurred - now) / 360_000) / 10 : null,
    place: cleanText(event.place || event.locationName || '', 120) || null,
    country: cleanText(event.country || event.countryName || '', 80) || null,
    domain: cleanText(event.domainLabel || event.domain || '', 60) || null,
    category: cleanText(event.categoryLabel || event.category || '', 60) || null,
    severity: SEVERITIES.includes(event.severity) ? event.severity : 'unknown',
    confidence: number(event.confidence),
    verification: cleanText(event.verificationStatus || '', 40) || null,
    source: cleanText(event.source || event.sourceName || event.publisher || '', 120) || null,
    sourceUrl: httpUrl(event.sourceUrl) || httpUrl(event.providerUrl),
    lat: lat !== null && lon !== null ? lat : null,
    lon: lat !== null && lon !== null ? lon : null,
  };
}

function viewBounds(map) {
  try {
    const bounds = map?.getBounds?.();
    if (!bounds) return null;
    return { south: bounds.getSouth(), west: bounds.getWest(), north: bounds.getNorth(), east: bounds.getEast() };
  } catch {
    return null;
  }
}

function inside(report, box) {
  if (report.lat === null || report.lon === null) return false;
  if (report.lat < box.south || report.lat > box.north) return false;
  // The view may cross the antimeridian.
  return box.west <= box.east ? report.lon >= box.west && report.lon <= box.east : report.lon >= box.west || report.lon <= box.east;
}

// Highest severity first, then newest; reports of unknown age go last within a severity.
const RANK = (a, b) => (SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity])
  || (a.ageHours ?? Infinity) - (b.ageHours ?? Infinity) || 0;

export function selectReports(state, map, { query = '', sinceHours, inView = false, severity, bbox } = {}, now = Date.now()) {
  const events = Array.isArray(state?.events) ? state.events : [];
  const box = bbox || (inView ? viewBounds(map) : null);
  const words = cleanText(query, 120).toLowerCase().split(/\s+/).filter(Boolean);
  const reports = events.map(event => compactReport(event, now)).filter(report => {
    if (sinceHours && (report.ageHours === null || report.ageHours > sinceHours)) return false;
    if (severity && report.severity !== severity) return false;
    if (box && !inside(report, box)) return false;
    if (words.length) {
      const haystack = [report.title, report.place, report.country, report.domain, report.category, report.source, report.id].join(' ').toLowerCase();
      if (!words.every(word => haystack.includes(word))) return false;
    }
    return true;
  });
  reports.sort(RANK);
  return { reports, box, viewKnown: !inView || Boolean(box), loaded: events.length };
}

const SEARCH_INPUT = {
  type: 'object',
  properties: {
    query: { type: 'string', maxLength: 120, description: 'Words to match in title, place, country, domain or source' },
    sinceHours: { type: 'integer', minimum: 1, maximum: 720, description: 'Only reports updated within this many hours' },
    inView: { type: 'boolean', description: 'Only reports inside the current map view' },
    severity: { type: 'string', enum: SEVERITIES },
    limit: { type: 'integer', minimum: 1, maximum: 50 },
  },
};

function scopeNote(selection, input) {
  const parts = [`${selection.loaded} reports loaded in this page`];
  if (input.inView) parts.push(selection.viewKnown ? 'limited to the current map view' : 'map view unknown, so not limited to it');
  if (input.sinceHours) parts.push(`updated in the last ${input.sinceHours} h`);
  return `${parts.join(', ')}. Coverage is partial; no report does not mean nothing happened.`;
}

export function registerReadCommands(commands, { getState, map, now = () => Date.now() }) {
  const state = () => getState?.() || {};
  const remove = [
    commands.register({
      name: 'reports.search', title: 'Search loaded reports', effect: 'read', input: SEARCH_INPUT,
      description: 'Find reports already loaded in Live Map by words, time, severity or the current view. Returns ids, times, severity, confidence and source links.',
      run: (input) => {
        const selection = selectReports(state(), map, input, now());
        const limit = input.limit || 10;
        return { count: selection.reports.length, shown: Math.min(limit, selection.reports.length), scope: scopeNote(selection, input), reports: selection.reports.slice(0, limit) };
      },
    }),
    commands.register({
      name: 'reports.summary', title: 'Summarise loaded reports', effect: 'read',
      input: { type: 'object', properties: { query: SEARCH_INPUT.properties.query, sinceHours: SEARCH_INPUT.properties.sinceHours, inView: SEARCH_INPUT.properties.inView, top: { type: 'integer', minimum: 1, maximum: 20 } } },
      description: 'Counts by severity and domain, freshness range, sources involved and the top reports, for loaded reports matching the filters.',
      run: (input) => summarise(selectReports(state(), map, input, now()), input),
    }),
    commands.register({
      name: 'reports.open', title: 'Look up one report', effect: 'read',
      input: { type: 'object', required: ['id'], properties: { id: { type: 'string', maxLength: 180 } } },
      description: 'Return the loaded record for one report id, with its source link and quality fields. Does not open a panel.',
      run: ({ id }) => {
        const event = (state().events || []).find(item => String(item.id) === id);
        if (!event) throw new Error(`No loaded report has id ${cleanText(id, 80)}`);
        const report = compactReport(event, now());
        return { ...report, coordinateMethod: cleanText(event.coordinateMethod || '', 80) || null, limitations: cleanText(Array.isArray(event.limitations) ? event.limitations.join('; ') : event.limitations || '', 300) || null };
      },
    }),
    commands.register({
      name: 'sources.status', title: 'Source status', effect: 'read', input: { type: 'object', properties: {} },
      description: 'Which data sources reported in the last refresh, which are degraded, disabled or failing, and when each last succeeded.',
      run: () => sourceStatus(state()),
    }),
    commands.register({
      name: 'view.describe', title: 'Describe the view', effect: 'read', input: { type: 'object', properties: {} },
      description: 'What is on screen: map centre, zoom, bounds, mode, time window, selection and how many loaded reports are in view.',
      run: () => describeView(state(), map, now()),
    }),
  ];
  return () => remove.forEach(fn => fn());
}

export function summarise(selection, input = {}) {
  const { reports } = selection;
  const bySeverity = Object.fromEntries(SEVERITIES.map(key => [key, 0]));
  const byDomain = {};
  const sources = new Map();
  let unmapped = 0; let unverified = 0; let noConfidence = 0;
  for (const report of reports) {
    bySeverity[report.severity] += 1;
    if (report.domain) byDomain[report.domain] = (byDomain[report.domain] || 0) + 1;
    if (report.source && !sources.has(report.source)) sources.set(report.source, report.sourceUrl);
    if (report.lat === null) unmapped += 1;
    if (!report.verification || /unverified/i.test(report.verification)) unverified += 1;
    if (report.confidence === null) noConfidence += 1;
  }
  const ages = reports.map(report => report.ageHours).filter(age => age !== null);
  return {
    count: reports.length,
    scope: scopeNote(selection, input),
    bySeverity,
    byDomain,
    freshness: ages.length ? { newestHours: Math.min(...ages), oldestHours: Math.max(...ages), unknownTime: reports.length - ages.length } : { unknownTime: reports.length },
    quality: { unverified, withoutConfidence: noConfidence, withoutCoordinates: unmapped, olderThan3Days: ages.filter(age => age > 72).length },
    sources: [...sources].slice(0, 15).map(([name, url]) => ({ name, url })),
    top: reports.slice(0, input.top || 5),
  };
}

function sourceStatus(state) {
  const entries = Object.entries(state.sourceStatus || {}).slice(0, 80);
  const sources = entries.map(([id, status]) => {
    const value = status && typeof status === 'object' ? status : {};
    const label = value.status || (value.ok ? (value.stale ? 'stale' : 'ok') : 'unavailable');
    return {
      id: cleanText(id, 60),
      status: cleanText(label, 40),
      accepted: number(value.acceptedCount ?? value.count),
      lastSuccess: iso(timeOf(value.lastSuccessfulAt)),
    };
  });
  const count = key => sources.filter(item => item.status === key).length;
  return {
    refreshed: iso(timeOf(state.lastLoaded)),
    apiStatus: cleanText(state.apiStatus || 'unknown', 40),
    total: sources.length,
    ok: count('ok') + count('healthy') + count('live'),
    sources,
    note: sources.length ? 'Status is from the last refresh of this page.' : 'No source status has loaded yet.',
  };
}

function describeView(state, map, now) {
  let center = null; let zoom = null;
  try {
    const point = map?.getCenter?.();
    if (point) center = { lat: Math.round(point.lat * 1e4) / 1e4, lon: Math.round(point.lng * 1e4) / 1e4 };
    zoom = number(map?.getZoom?.());
  } catch { /* map not ready */ }
  const bounds = viewBounds(map);
  const inView = bounds ? selectReports(state, map, { inView: true }, now).reports.length : null;
  return {
    center, zoom, bounds,
    mapMode: cleanText(state.mapMode || state.mapView?.mapMode || '', 30) || null,
    dashboard: cleanText(state.dashboard || '', 40) || null,
    area: cleanText(state.activeArea || '', 40) || null,
    timeWindowHours: number(state.hours),
    loadedReports: Array.isArray(state.events) ? state.events.length : 0,
    reportsInView: inView,
    selectedReport: state.selectedEventId ? cleanText(state.selectedEventId, 180) : null,
    lastRefresh: iso(timeOf(state.lastLoaded)),
  };
}
