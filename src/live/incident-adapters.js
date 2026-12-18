// One adapter per incident feed. Each takes the source's own rows and returns the same normalised record:
//   { id, feedId, type, category, time, status, statusBasis, lat, lon, placed, place, source, updatedAt }
// Rules applied here, for every feed, so a new column cannot leak:
//  - types on the sensitive list are dropped and counted, never shown
//  - free text (narratives, details, dispositions) is never copied
//  - coordinates are rounded to three decimals, addresses to the block
//  - status is 'active' or 'resolved' only when the source says so; otherwise 'unknown'
import { cleanLabel, blockAddress, categoryFor, isNonIncidentType, isSensitiveType, withoutAmbulanceCodes } from './privacy.js';
import { decodeXml, readXmlRecords } from './xml.js';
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
  if (isNonIncidentType(type)) { dropped.invalid += 1; return null; }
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
    // Dispatch addresses are cut to the block. Intersections and road names are already coarse and have no house number.
    place: (base.placeAsIs ? cleanLabel(base.place, { maxLength: 100 }) : blockAddress(base.place)) || '',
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
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || typeof row !== 'object') { dropped.invalid += 1; continue; }
    let base;
    try { base = convert(row); } catch { base = null; }
    if (base === SENSITIVE) { dropped.sensitive += 1; continue; }
    if (!base) { dropped.invalid += 1; continue; }
    // A source can say when it last wrote a row (seen) apart from when the event began (time).
    const stamp = base.seen || base.time;
    if (stamp && (!seenAt || stamp > seenAt)) seenAt = stamp;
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
    logs.push({ id: match[1], time: field('LogTime'), type: decodeXml(field('LogType')), location: decodeXml(field('Location')), area: decodeXml(field('Area')), latlon: field('LATLON') });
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

// --- Feeds added 2026-12-17 -------------------------------------------------------------------------

const asUtc = (value) => (value ? localToIso(String(value), 'UTC') : null);
const epochToIso = (value) => (Number.isFinite(Number(value)) && Number(value) > 0 ? new Date(Number(value)).toISOString() : null);
const title = (text) => String(text || '').toLowerCase().replace(/(^|\s)\w/g, (letter) => letter.toUpperCase());

// Toronto: <event> with prime_street (a street, or a postal area such as M1K), cross_streets, dispatch_time,
// event_num, event_type. Units, beat and alarm level are never read.
ADAPTERS['toronto-fire'] = (feed, input) => build(feed, typeof input === 'string' ? readXmlRecords(input, 'event') : input, (row) => {
  const prime = String(row.prime_street || '').trim();
  const cross = String(row.cross_streets || '').replace(/[\s/]+$/, '').trim();
  const postal = /^[A-Z]\d[A-Z]$/.test(prime);
  return {
    id: row.event_num, type: row.event_type, time: localToIso(String(row.dispatch_time || '').replace(/Z$/, ''), feed.timeZone),
    place: postal ? `Postal area ${prime}` : [prime, cross && `at ${cross}`].filter(Boolean).join(' '),
    status: 'active', statusBasis: 'listed in the Toronto Fire active incidents file, which holds calls with a unit dispatched',
  };
});

// Orlando: <CALL incident="..."> with DATE as MM/DD/YYYY HH:MM local time, DESC, LOCATION (a 100-block address).
// DISTRICT is an internal code and is not read.
ADAPTERS['orlando-police'] = (feed, input) => build(feed, typeof input === 'string' ? readXmlRecords(input, 'CALL') : input, (row) => {
  const when = String(row.DATE || '').match(/^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})$/);
  return {
    id: row._attrs?.incident, type: row.DESC, time: when ? localToIso(`${when[3]}-${when[1]}-${when[2]}T${when[4]}:${when[5]}:00`, feed.timeZone) : null,
    place: row.LOCATION, status: 'active', statusBasis: 'listed on the Orlando Active OPD Calls page',
  };
});

// Calgary: description is the traffic system's own short phrase. Only its first sentence is the type; the lane
// detail after it is road information and is kept out of the type to keep it short.
ADAPTERS['calgary-traffic'] = (feed, rows) => build(feed, rows, (row) => ({
  // The portal id embeds the full-precision position, so the id is rebuilt from the time and the rounded position.
  id: `${row.start_dt_utc}-${roundCoordinate(row.latitude)}-${roundCoordinate(row.longitude)}`, type: String(row.description || '').split(/\.\s/)[0].replace(/\.$/, ''),
  time: asUtc(row.start_dt_utc), updatedAt: asUtc(row.modified_dt_utc), lat: row.latitude, lon: row.longitude,
  place: row.incident_info, placeAsIs: true, status: 'unknown',
}));

// TfL: category and subCategory name the kind; severity is TfL's own word. Free-text comments are never read.
// Minimal and no-impact works are left out. lastModifiedTime is when TfL last touched the row, used only for lag.
ADAPTERS['tfl-roads'] = (feed, rows) => build(feed, rows, (row) => {
  const works = /^works$/i.test(row.category || '');
  if (works && !/^(serious|moderate)$/i.test(row.severity || '')) return null;
  const status = String(row.status || '');
  const point = row.geography?.coordinates;
  const road = String(row.location || '').replace(/\(\s*[A-Z0-9 ,]+\)/g, '').replace(/\s+/g, ' ').trim();
  return {
    id: row.id, type: `${row.subCategory || row.category}${row.severity ? ` (${title(row.severity)})` : ''}`,
    time: asUtc(row.startDateTime), updatedAt: asUtc(row.lastModifiedTime), seen: asUtc(row.lastModifiedTime),
    lat: point?.[1], lon: point?.[0], place: road, placeAsIs: true,
    status: /^active/i.test(status) ? 'active' : 'unknown', statusBasis: /^active/i.test(status) ? `TfL status ${status}` : undefined,
  };
});

// VicEmergency: incidents with a point only. Area warnings and statewide notices are not incidents.
const VIC_ACTIVE = /^(responding|on scene|request for assistance|going|not yet under control|not yet contained)$/i;
const VIC_RESOLVED = /^(safe|completed|finished)$/i;
ADAPTERS['vic-emergency'] = (feed, input) => build(feed, (input?.features || []).filter((f) => f?.properties?.feedType === 'incident'), (feature) => {
  const p = feature.properties;
  const geometry = feature.geometry;
  const point = geometry?.type === 'Point' ? geometry.coordinates : geometry?.geometries?.find((g) => g.type === 'Point')?.coordinates;
  if (!point) return null;
  // Weather warnings, statewide fire bans and unlabelled "Other" call-outs are not incidents this desk can describe.
  if (/^met$/i.test(p.category1 || '') || /total fire ban/i.test(p.category2 || '') || /^other$/i.test(p.category1 || '')) return null;
  const state = String(p.status || '').trim();
  return {
    id: p.id, type: [p.category1, p.category2 && p.category2 !== p.category1 ? p.category2 : ''].filter(Boolean).join(': '),
    time: asUtc(p.created), updatedAt: asUtc(p.updated), seen: asUtc(p.updated) || asUtc(p.created), lat: point[1], lon: point[0], place: p.location || p.sourceTitle, placeAsIs: true,
    status: VIC_ACTIVE.test(state) ? 'active' : VIC_RESOLVED.test(state) ? 'resolved' : 'unknown',
    statusBasis: state ? `agency status ${state}` : undefined,
  };
});

// Live Traffic NSW: the feed's ended flag is the status. attendingGroups, advice, links and diversions are never read.
ADAPTERS['nsw-livetraffic'] = (feed, input) => build(feed, input?.features || [], (feature) => {
  const p = feature.properties || {};
  const point = feature.geometry?.type === 'Point' ? feature.geometry.coordinates : null;
  const road = p.roads?.[0] || {};
  return {
    id: feature.id, type: [title(p.mainCategory), p.subCategoryA].filter((part) => part && !/^null$/i.test(part)).join(': '),
    time: epochToIso(p.created), updatedAt: epochToIso(p.lastUpdated), seen: epochToIso(p.lastUpdated), lat: point?.[1], lon: point?.[0],
    place: [road.mainStreet, road.suburb].filter(Boolean).join(', '), placeAsIs: true,
    status: p.ended === true ? 'resolved' : p.ended === false ? 'active' : 'unknown',
    statusBasis: p.ended === true ? 'the feed marks the incident as ended' : p.ended === false ? 'the feed lists the incident as not ended' : undefined,
  };
});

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
