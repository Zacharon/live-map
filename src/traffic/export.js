// Track export as GPX, KML, CSV and GeoJSON. Only reported positions go in: points between reports are not
// added. Every file names the source, the contact and the export time. Text is escaped for its format, and
// CSV text cells that a spreadsheet would run as a formula are prefixed with an apostrophe.
import {plainText} from '../motion/text.js';
import {speedInKnots, segments} from '../moving-objects/contact-history.js';

export const EXPORT_FORMATS = Object.freeze({
  gpx: {extension: 'gpx', type: 'application/gpx+xml'},
  kml: {extension: 'kml', type: 'application/vnd.google-earth.kml+xml'},
  csv: {extension: 'csv', type: 'text/csv'},
  geojson: {extension: 'geojson', type: 'application/geo+json'},
});
export const EXPORT_POINT_LIMIT = 20000;
const NOTE = 'Reported positions only. Nothing between reports was added or inferred. Coverage is incomplete.';

const finite = (value) => (value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));

/**
 * Merges saved history samples (speeds already in knots) with the live contact's observed track and latest
 * report. One point per report time; points without a real position or time are dropped.
 */
export function trackPoints(object, savedSamples = []) {
  const points = new Map();
  const add = (p, speedKn) => {
    const lat = finite(p?.latitude);
    const lon = finite(p?.longitude);
    const time = finite(p?.observedAt);
    if (lat == null || lon == null || time == null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
    points.set(time, {lat, lon, time, altitudeM: finite(p.altitude), speedKn: speedKn == null ? null : Number(speedKn.toFixed(1)), heading: finite(p.heading)});
  };
  for (const s of savedSamples || []) add(s, finite(s.speed));
  if (object) {
    for (const p of object.observedTrack || []) add(p, speedInKnots({...object, speed: finite(p.speed)}));
    add(object, speedInKnots(object));
  }
  return [...points.values()].sort((a, b) => a.time - b.time).slice(-EXPORT_POINT_LIMIT);
}

/** The header facts every format carries. */
export function exportMeta(object, now = Date.now()) {
  const ids = object?.identifiers || {};
  return {
    id: plainText(object?.id, 100) || 'unknown',
    name: plainText(object?.displayName, 60) || plainText(object?.id, 100) || 'Unknown contact',
    kind: object?.objectType === 'vessel' ? 'vessel' : 'aircraft',
    hex: plainText(ids.icao24, 12) || null,
    mmsi: plainText(ids.mmsi, 12) || null,
    source: plainText(object?.sourceName, 120) || 'Source not supplied',
    sourceUrl: /^https:\/\/[^\s"<>]+$/.test(String(object?.sourceUrl || '')) ? String(object.sourceUrl) : null,
    exportedAt: new Date(now).toISOString(),
    note: NOTE,
  };
}

// Drops characters XML 1.0 and spreadsheets cannot hold. Tabs and newlines survive only when asked.
function dropControls(value, keepLines) {
  let out = '';
  for (const ch of String(value ?? '')) {
    const code = ch.codePointAt(0);
    if ((code < 32 && !(keepLines && (code === 9 || code === 10 || code === 13))) || code === 0xfffe || code === 0xffff) continue;
    out += ch;
  }
  return out;
}

export function escapeXml(value) {
  return dropControls(value, true)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

// Lines break at a gap over 10 min or across the antimeridian (the rule contact-history.js uses for the map).
const lineParts = (points) => segments(points.map((p) => ({...p, observedAt: p.time, longitude: p.lon})));
const iso = (ms) => new Date(ms).toISOString();
const describe = (meta, points) => `${meta.kind} ${meta.name} (${meta.id}). Source: ${meta.source}${meta.sourceUrl ? ` ${meta.sourceUrl}` : ''}. ${points.length} reports${points.length ? ` from ${iso(points[0].time)} to ${iso(points.at(-1).time)}` : ''}. Exported ${meta.exportedAt}. ${meta.note}`;

export function toGpx(meta, points) {
  const pt = (p) => `      <trkpt lat="${p.lat}" lon="${p.lon}">${p.altitudeM == null ? '' : `<ele>${p.altitudeM}</ele>`}<time>${iso(p.time)}</time>${p.speedKn == null && p.heading == null ? '' : `<extensions>${p.speedKn == null ? '' : `<lm:speedKnots>${p.speedKn}</lm:speedKnots>`}${p.heading == null ? '' : `<lm:course>${p.heading}</lm:course>`}</extensions>`}</trkpt>`;
  const segs = lineParts(points).map((seg) => `    <trkseg>\n${seg.map(pt).join('\n')}\n    </trkseg>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Live Map" xmlns="http://www.topografix.com/GPX/1/1" xmlns:lm="urn:live-map:gpx-extensions:1">
  <metadata><name>${escapeXml(meta.name)}</name><desc>${escapeXml(describe(meta, points))}</desc>${meta.sourceUrl ? `<link href="${escapeXml(meta.sourceUrl)}"><text>${escapeXml(meta.source)}</text></link>` : ''}<time>${escapeXml(meta.exportedAt)}</time></metadata>
  <trk>
    <name>${escapeXml(meta.name)}</name>
    <desc>${escapeXml(describe(meta, points))}</desc>
${segs.join('\n')}
  </trk>
</gpx>
`;
}

export function toKml(meta, points) {
  const coord = (p) => `${p.lon},${p.lat}${p.altitudeM == null ? '' : `,${p.altitudeM}`}`;
  const geometries = lineParts(points).map((seg) => (seg.length >= 2 ? `<LineString><altitudeMode>${seg.some((p) => p.altitudeM != null) ? 'absolute' : 'clampToGround'}</altitudeMode><coordinates>${seg.map(coord).join(' ')}</coordinates></LineString>` : `<Point><coordinates>${coord(seg[0])}</coordinates></Point>`));
  const marks = points.map((p) => `    <Placemark><TimeStamp><when>${iso(p.time)}</when></TimeStamp><Point><coordinates>${p.lon},${p.lat}${p.altitudeM == null ? '' : `,${p.altitudeM}`}</coordinates></Point></Placemark>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${escapeXml(meta.name)}</name>
    <description>${escapeXml(describe(meta, points))}</description>
    <Placemark>
      <name>${escapeXml(meta.name)} track</name>
      <description>${escapeXml(describe(meta, points))}</description>
      ${geometries.length > 1 ? `<MultiGeometry>${geometries.join('')}</MultiGeometry>` : geometries[0] || ''}
    </Placemark>
${marks.join('\n')}
  </Document>
</kml>
`;
}

/** One CSV cell. Text that starts like a formula is neutralised; numbers stay numbers. */
export function csvCell(value) {
  if (value == null) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  let textValue = dropControls(value, true);
  if (/^[=+\-@\t\r]/.test(textValue)) textValue = `'${textValue}`;
  return /[",\r\n]/.test(textValue) ? `"${textValue.replace(/"/g, '""')}"` : textValue;
}

export function toCsv(meta, points) {
  // Every row carries the source and export time, so a copied fragment still says where it came from.
  const header = ['time_utc', 'latitude', 'longitude', 'altitude_m', 'speed_kn', 'heading_deg', 'contact_id', 'name', 'kind', 'source', 'source_url', 'exported_at_utc', 'note'];
  const rows = points.map((p) => [iso(p.time), p.lat, p.lon, p.altitudeM, p.speedKn, p.heading, meta.id, meta.name, meta.kind, meta.source, meta.sourceUrl, meta.exportedAt, meta.note]);
  return [header.join(','), ...rows.map((row) => row.map(csvCell).join(','))].join('\r\n') + '\r\n';
}

export function toGeoJson(meta, points) {
  const props = {id: meta.id, name: meta.name, kind: meta.kind, hex: meta.hex, mmsi: meta.mmsi, source: meta.source, sourceUrl: meta.sourceUrl, exportedAt: meta.exportedAt, note: meta.note,
    reports: points.length, firstReport: points[0] ? iso(points[0].time) : null, lastReport: points.at(-1) ? iso(points.at(-1).time) : null};
  const features = [];
  const lines = lineParts(points).filter((seg) => seg.length >= 2);
  const xyz = (p) => (p.altitudeM == null ? [p.lon, p.lat] : [p.lon, p.lat, p.altitudeM]);
  if (lines.length === 1) features.push({type: 'Feature', properties: {...props, times: lines[0].map((p) => iso(p.time))}, geometry: {type: 'LineString', coordinates: lines[0].map(xyz)}});
  else if (lines.length) features.push({type: 'Feature', properties: {...props, times: lines.map((seg) => seg.map((p) => iso(p.time)))}, geometry: {type: 'MultiLineString', coordinates: lines.map((seg) => seg.map(xyz))}});
  for (const p of points) features.push({type: 'Feature', properties: {contactId: meta.id, time: iso(p.time), altitudeM: p.altitudeM, speedKn: p.speedKn, heading: p.heading}, geometry: {type: 'Point', coordinates: [p.lon, p.lat]}});
  return JSON.stringify({type: 'FeatureCollection', properties: props, features}, null, 1);
}

export function exportTrack(format, object, savedSamples = [], now = Date.now()) {
  const spec = EXPORT_FORMATS[format];
  if (!spec) throw new Error('Unknown export format');
  const meta = exportMeta(object, now);
  const points = trackPoints(object, savedSamples);
  if (!points.length) throw new Error('No reported positions to export for this contact');
  const writer = {gpx: toGpx, kml: toKml, csv: toCsv, geojson: toGeoJson}[format];
  const base = `${meta.kind}-${meta.name}`.replace(/[^\w-]+/g, '-').replace(/-+/g, '-').slice(0, 60) || 'track';
  return {name: `${base}.${spec.extension}`, type: spec.type, text: writer(meta, points), points: points.length};
}
