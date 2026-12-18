import assert from 'node:assert/strict';
import {test} from 'node:test';
import {exportTrack, trackPoints, csvCell, escapeXml, toGeoJson, exportMeta} from '../src/traffic/export.js';

const NOW = Date.parse('2026-12-17T09:00:00Z');
const contact = {
  id: 'aircraft:abc123', objectType: 'aircraft', providerId: 'adsb-lol', displayName: '=HYPERLINK("x")<b>&', identifiers: {icao24: 'abc123'},
  sourceName: 'ADSB.lol contributors & "friends"', sourceUrl: 'https://www.adsb.lol/docs/open-data/api/', providerMetadata: {speedUnit: 'm/s'},
  latitude: 51.5, longitude: -0.4, observedAt: NOW, altitude: 3000, speed: 100, heading: 90,
  observedTrack: [
    {latitude: 51.4, longitude: -0.5, observedAt: NOW - 60_000, altitude: 2900, speed: 99, heading: 88},
    {latitude: null, longitude: -0.5, observedAt: NOW - 30_000},
  ],
};
const saved = [{latitude: 51.3, longitude: -0.6, observedAt: NOW - 120_000, altitude: 2800, speed: 190, heading: 85}];

test('track points merge saved history and the live track, one per report time, real positions only', () => {
  const points = trackPoints(contact, saved);
  assert.deepEqual(points.map((p) => p.time), [NOW - 120_000, NOW - 60_000, NOW]);
  assert.equal(points[0].speedKn, 190, 'saved speeds are already knots');
  assert.equal(Math.round(points[2].speedKn), 194, 'live m/s converted once');
});

test('GPX is well formed and escapes every text field', () => {
  const file = exportTrack('gpx', contact, saved, NOW);
  assert.equal(file.name, 'aircraft-HYPERLINK-x-b-.gpx');
  assert.equal(file.points, 3);
  assert.doesNotMatch(file.text, /<b>|"friends"/);
  assert.match(file.text, /<name>=HYPERLINK\(&quot;x&quot;\)b&amp;<\/name>/);
  assert.match(file.text, /<lm:speedKnots>190<\/lm:speedKnots>/);
  assert.equal(escapeXml('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&apos;&lt;/a&gt;');
  assert.match(file.text, /ADSB\.lol contributors &amp; &quot;friends&quot;/);
  assert.match(file.text, /<time>2026-12-17T08:58:00.000Z<\/time>/);
  assert.match(file.text, /Exported 2026-12-17T09:00:00.000Z/);
  assert.match(file.text, /Reported positions only/);
  assert.equal((file.text.match(/<trkpt /g) || []).length, 3);
});

test('KML carries a line, timestamps and the source', () => {
  const file = exportTrack('kml', contact, saved, NOW);
  assert.match(file.text, /<LineString><altitudeMode>absolute<\/altitudeMode><coordinates>-0.6,51.3,2800 -0.5,51.4,2900 -0.4,51.5,3000<\/coordinates>/);
  assert.equal((file.text.match(/<when>/g) || []).length, 3);
  assert.match(file.text, /Source: ADSB\.lol contributors &amp;/);
});

test('CSV neutralises formulas, quotes properly and repeats source and export time on every row', () => {
  assert.equal(csvCell('=1+1'), "'=1+1");
  assert.equal(csvCell('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(csvCell('-2'), "'-2");
  assert.equal(csvCell(-2), '-2', 'numbers are not text and keep their sign');
  assert.equal(csvCell('a,"b"'), '"a,""b"""');
  assert.equal(csvCell(null), '');
  const file = exportTrack('csv', contact, saved, NOW);
  const lines = file.text.trim().split('\r\n');
  assert.equal(lines[0], 'time_utc,latitude,longitude,altitude_m,speed_kn,heading_deg,contact_id,name,kind,source,source_url,exported_at_utc,note');
  assert.equal(lines.length, 4);
  assert.match(lines[1], /^2026-12-17T08:58:00.000Z,51.3,-0.6,2800,190,85,aircraft:abc123,"'=HYPERLINK\(""x""\)b&",aircraft,"ADSB\.lol contributors & ""friends""",https:\/\/www\.adsb\.lol\/docs\/open-data\/api\/,2026-12-17T09:00:00.000Z,Reported positions only/);
});

test('GeoJSON parses, has a line and points, and names the source', () => {
  const data = JSON.parse(exportTrack('geojson', contact, saved, NOW).text);
  assert.equal(data.type, 'FeatureCollection');
  assert.equal(data.features[0].geometry.type, 'LineString');
  assert.equal(data.features.length, 4);
  assert.equal(data.properties.source, 'ADSB.lol contributors & "friends"');
  assert.equal(data.properties.firstReport, '2026-12-17T08:58:00.000Z');
  assert.equal(data.properties.lastReport, '2026-12-17T09:00:00.000Z');
  assert.equal(JSON.parse(toGeoJson(exportMeta(contact, NOW), [])).features.length, 0);
});

test('unsafe source links are dropped, controls stripped, and an empty track is refused', () => {
  assert.equal(exportMeta({...contact, sourceUrl: 'javascript:alert(1)'}).sourceUrl, null);
  assert.equal(escapeXml('a\u0001b\u0007c'), 'abc');
  assert.throws(() => exportTrack('gpx', {id: 'x', objectType: 'aircraft'}, [], NOW), /No reported positions/);
  assert.throws(() => exportTrack('exe', contact, [], NOW), /Unknown export format/);
});

test('long gaps and antimeridian crossings split the line instead of joining it', () => {
  const far = {...contact, latitude: 10, longitude: 179.5, observedAt: NOW, observedTrack: [
    {latitude: 10, longitude: 179, observedAt: NOW - 3_600_000}, {latitude: 10, longitude: 179.2, observedAt: NOW - 3_590_000},
    {latitude: 11, longitude: -179.6, observedAt: NOW - 70_000}, {latitude: 11, longitude: -179.5, observedAt: NOW - 60_000}]};
  const gpx = exportTrack('gpx', far, [], NOW).text;
  assert.equal((gpx.match(/<trkseg>/g) || []).length, 3, 'gap, then antimeridian');
  assert.equal((gpx.match(/<trkpt /g) || []).length, 5);
  const kml = exportTrack('kml', far, [], NOW).text;
  assert.match(kml, /<MultiGeometry><LineString>.*<\/LineString><LineString>.*<\/LineString><Point>/s);
  assert.equal((kml.match(/<Placemark><TimeStamp>/g) || []).length, 5, 'single-report points stay listed');
  const geo = JSON.parse(exportTrack('geojson', far, [], NOW).text);
  assert.equal(geo.features[0].geometry.type, 'MultiLineString');
  assert.equal(geo.features.filter((f) => f.geometry.type === 'Point').length, 5);
  const near = JSON.parse(exportTrack('geojson', contact, saved, NOW).text);
  assert.equal(near.features[0].geometry.type, 'LineString');
});
