// One adapter per incident feed. Each takes the source's own rows and returns the same normalised record:
//   { id, feedId, type, category, time, status, statusBasis, lat, lon, placed, place, source, updatedAt }
// Rules applied here, for every feed, so a new column cannot leak:
//  - types on the sensitive list are dropped and counted, never shown
//  - free text (narratives, details, dispositions) is never copied
//  - coordinates are rounded to three decimals, addresses to the block
//  - status is 'active' or 'resolved' only when the source says so; otherwise 'unknown'
import { cleanLabel, blockAddress, categoryFor, isSensitiveType, withoutAmbulanceCodes } from './privacy.js';
import { roundCoordinate, validPoint } from './geo.js';
import { localToIso } from './time.js';
import { feedById } from './feeds.js';

const MAX_ROWS = 300;

const SENSITIVE = Symbol('sensitive');

function emptyDropped() { return { sensitive: 0, invalid: 0 }; }

function finish(feed, base, dropped) {
  const type = cleanLabel(base.type, { maxLength: 70 });
  if (!type || !base.id || !base.time || !String(base.id).replace(/[^A-Za-z0-9]/g, '')) { dropped.invalid += 1; return null; }
  if (isSensitiveType(type)) { dropped.sensitive += 1; return null; }
  const point = validPoint(base.lat, base.lon);
  const placed = Boolean(point) && feed.placed !== false;
  return {
    id: `${feed.id}:${String(base.id).replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 80)}`,
    feedId: feed.id,
    type,
    category: categoryFor(type, feed.kind),
    time: base.time,
    status: base.status || 'unknown',
    statusBasis: base.statusBasis || (base.status === 'active' || base.status === 'resolved' ? 'stated by the source' : 'the source states no status'),
    lat: placed ? roundCoordinate(point.lat) : null,
    lon: placed ? roundCoordinate(point.lon) : null,
    placed,
    place: blockAddress(base.place) || '',
    source: { name: feed.agency, url: feed.sourceUrl },
    updatedAt: base.updatedAt || null,
  };
}

function build(feed, rows, convert) {
  const dropped = emptyDropped();
  const items = [];
  // Freshness is judged on every row the source sent, including ones this desk removes, so the
  // publication lag is the source's own and not an artefact of what was filtered out.
  let seenAt = null;
  for (const row of (Array.isArray(rows) ? rows : []).slice(0, MAX_ROWS * 2)) {
    if (!row || typeof row !== 'object') { dropped.invalid += 1; continue; }
    let base;
    try { base = convert(row); } catch { base = null; }
    if (base === SENSITIVE) { dropped.sensitive += 1; continue; }
    if (!base) { dropped.invalid += 1; continue; }
    if (base.time && (!seenAt || base.time > seenAt)) seenAt = base.time;
    const item = finish(feed, base, dropped);
    if (item) items.push(item);
  }
  items.sort((a, b) => Date.parse(b.time) - Date.parse(a.time));
  return { items: items.slice(0, MAX_ROWS), dropped, seenAt };
}

const pointOf = (row) => row.report_location?.coordinates || row.location?.coordinates || row.intersection_point?.coordinates || row.geolocation?.coordinates;

const ADAPTERS = {
  'seattle-fire': (feed, rows) => build(feed, rows, (row) => ({
    id: row.incident_number, type: row.type, time: localToIso(row.datetime, feed.timeZone),
    lat: row.latitude, lon: row.longitude, place: row.address, status: 'unknown',
  })),

  'sf-police': (feed, rows) => build(feed, rows, (row) => {
    if (row.sensitive_call === true || row.sensitive_call === 'true') return SENSITIVE;
    const point = pointOf(row);
    return {
      id: row.cad_number || row.id, type: row.call_type_final_desc || row.call_type_original_desc,
      time: localToIso(row.received_datetime, feed.timeZone), updatedAt: localToIso(row.call_last_updated_at, feed.timeZone),
      lat: point?.[1], lon: point?.[0], place: row.intersection_name, status: 'unknown',
    };
  }),

  'austin-traffic': (feed, rows) => build(feed, rows, (row) => {
    const state = String(row.traffic_report_status || '').toUpperCase();
    return {
      id: row.traffic_report_id, type: row.issue_reported, time: localToIso(row.published_date, feed.timeZone),
      updatedAt: localToIso(row.traffic_report_status_date_time, feed.timeZone), lat: row.latitude, lon: row.longitude, place: row.address,
      status: state === 'ACTIVE' ? 'active' : state === 'ARCHIVED' ? 'resolved' : 'unknown',
      statusBasis: state === 'ACTIVE' ? 'source status ACTIVE' : state === 'ARCHIVED' ? 'source status ARCHIVED, the report left the active list' : undefined,
    };
  }),

  'dallas-police-active': (feed, rows) => build(feed, rows, (row) => {
    const day = String(row.date || '').slice(0, 10);
    return {
      id: row.incident_number ? `${row.incident_number}-${row.unit_number || ''}` : null, type: String(row.nature_of_call || '').replace(/^\s*[\w-]+\s+-\s+/, ''),
      time: localToIso(`${day}T${row.time || '00:00:00'}`, feed.timeZone), place: [row.block, row.location].filter(Boolean).join(' '),
      status: 'active', statusBasis: 'listed in the Active Calls feed, which holds only calls with a unit assigned',
    };
  }),

  'nola-calls': (feed, rows) => build(feed, rows, (row) => {
    const closed = localToIso(row.timeclosed, feed.timeZone);
    const point = pointOf(row);
    return {
      id: row.nopd_item, type: row.typetext, time: localToIso(row.timecreate, feed.timeZone), updatedAt: closed,
      lat: point?.[1], lon: point?.[0], place: row.block_address,
      status: closed ? 'resolved' : 'unknown', statusBasis: closed ? 'source gives a closed time' : 'no closed time in the source',
    };
  }),

  'montgomery-md': (feed, rows) => build(feed, rows, (row) => {
    const closed = localToIso(row.end_time, feed.timeZone);
    return {
      id: row.incident_id, type: row.initial_type, time: localToIso(row.start_time, feed.timeZone), updatedAt: closed,
      lat: row.latitude, lon: row.longitude, place: row.address,
      status: closed ? 'resolved' : 'unknown', statusBasis: closed ? 'source gives an end time' : 'no end time in the source',
    };
  }),
};

// CHP publishes one XML document. It is read with plain patterns because the desk has no XML dependency
// and the shape is flat. Only the id, time, type, location and area are read. LogDetails is never touched.
export function parseChpXml(xml) {
  const logs = [];
  const text = String(xml || '');
  for (const match of text.matchAll(/<Log ID\s*=\s*"([^"]+)"\s*>([\s\S]*?)<\/Log>/g)) {
    const body = match[2].replace(/<LogDetails>[\s\S]*?<\/LogDetails>/g, '');
    const field = (tag) => {
      const found = body.match(new RegExp(`<${tag}>\\s*"?([^<]*?)"?\\s*</${tag}>`));
      return found ? found[1].trim() : '';
    };
    logs.push({ id: match[1], time: field('LogTime'), type: field('LogType'), location: field('Location'), area: field('Area'), latlon: field('LATLON') });
    if (logs.length >= 1500) break;
  }
  return logs;
}

ADAPTERS['chp-california'] = (feed, input) => {
  const rows = typeof input === 'string' ? parseChpXml(input) : input;
  return build(feed, rows, (row) => {
    const [la, lo] = String(row.latlon || '').split(':').map(Number);
    const lat = la > 1000 ? la / 1e6 : null;
    const lon = lo > 1000 ? -lo / 1e6 : null;
    return {
      id: row.id, type: withoutAmbulanceCodes(String(row.type || '').replace(/^\d{3,4}[A-Za-z]?-\s*/, '')), time: localToIso(row.time, feed.timeZone),
      lat, lon, place: [row.location, row.area].filter(Boolean).join(', '),
      status: 'active', statusBasis: 'listed on the CHP current-incident page',
    };
  });
};

export function normaliseIncidents(feedId, raw, { now = Date.now() } = {}) {
  const feed = feedById(feedId);
  const adapter = ADAPTERS[feedId];
  if (!feed || !adapter) throw new Error(`Unknown incident feed: ${feedId}`);
  const { items, dropped, seenAt } = adapter(feed, raw);
  // A record time in the future is clock skew or a bad row. It would sort first and read as "now".
  const sane = items.filter((item) => Date.parse(item.time) <= now + 10 * 60000);
  dropped.invalid += items.length - sane.length;
  const stamps = [seenAt, sane[0]?.time].filter((value) => value && Date.parse(value) <= now + 10 * 60000);
  const newestAt = stamps.length ? stamps.sort().at(-1) : null;
  return {
    feedId, count: sane.length, items: sane, dropped, newestAt,
    lagMinutes: newestAt ? Math.max(0, Math.round((now - Date.parse(newestAt)) / 60000)) : null,
  };
}

export function incidentTimeline(items, { now = Date.now(), hours = 24, buckets = 12 } = {}) {
  const span = hours * 3600000;
  const size = span / buckets;
  const bins = Array.from({ length: buckets }, (_, index) => ({ start: new Date(now - span + index * size).toISOString(), count: 0, active: 0, resolved: 0 }));
  for (const item of items) {
    const offset = Date.parse(item.time) - (now - span);
    if (!(offset >= 0 && offset <= span)) continue;
    const bin = bins[Math.min(buckets - 1, Math.floor(offset / size))];
    bin.count += 1;
    if (item.status === 'active') bin.active += 1;
    if (item.status === 'resolved') bin.resolved += 1;
  }
  return bins;
}
