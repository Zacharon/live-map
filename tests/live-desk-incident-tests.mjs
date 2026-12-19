import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { normaliseIncidents, incidentTimeline, parseChpXml } from '../src/live/incident-adapters.js';
import { INCIDENT_FEEDS, usesXml } from '../src/live/feeds.js';
import { isSensitiveType, isNonIncidentType, blockAddress, cleanLabel } from '../src/live/privacy.js';
import { readXmlRecords } from '../src/live/xml.js';
import { localToIso } from '../src/live/time.js';
import { roundCoordinate } from '../src/live/geo.js';

const fixture = (name) => readFileSync(new URL(`./fixtures/live-desk/${name}`, import.meta.url), 'utf8');
const json = (name) => JSON.parse(fixture(name));
// Captured 2026-12-16 around 20:00 UTC. "now" is pinned just after the newest sample row.
const NOW = Date.parse('2026-12-16T20:05:00Z');
// Feeds added on 2026-12-17 were captured that morning. captured.json holds the capture time of each, so a row is
// never "from the future" and its lag is the one seen at capture.
const captured = json('captured.json');
const nowFor = (feed) => (captured[feed.id] ? Date.parse(captured[feed.id]) : NOW);
const sampleFor = (feed) => (usesXml(feed) ? fixture(`${feed.id}.xml`) : json(`${feed.id}.json`));

test('every incident feed normalises its captured sample', () => {
  for (const feed of INCIDENT_FEEDS) {
    const result = normaliseIncidents(feed.id, sampleFor(feed), { now: nowFor(feed) });
    assert.ok(result.count > 0, `${feed.id} yields rows`);
    for (const item of result.items) {
      assert.equal(item.feedId, feed.id);
      assert.match(item.id, new RegExp(`^${feed.id}:[A-Za-z0-9_.:-]+$`));
      assert.ok(item.type && item.time && item.source.name && item.source.url, `${feed.id} has type, time and source`);
      assert.ok(['active', 'resolved', 'unknown'].includes(item.status));
      assert.ok(Number.isFinite(Date.parse(item.time)));
      assert.equal(Object.keys(item).sort().join(), ['category', 'feedId', 'id', 'lat', 'lon', 'place', 'placed', 'source', 'status', 'statusBasis', 'time', 'type', 'updatedAt'].join(), 'no extra fields can leak');
    }
    assert.ok(result.newestAt, `${feed.id} reports its newest row time`);
    assert.ok(result.lagMinutes >= 0);
  }
});

test('coordinates are rounded to three decimals and addresses to the block', () => {
  const result = normaliseIncidents('seattle-fire', json('seattle-fire.json'), { now: NOW });
  for (const item of result.items.filter((row) => row.placed)) {
    assert.equal(item.lat, roundCoordinate(item.lat));
    assert.ok(String(item.lat).split('.')[1].length <= 3 && String(item.lon).split('.')[1].length <= 3);
    assert.ok(!/^\d+\s(?!block)/i.test(item.place) || /\/|&/.test(item.place), `house number removed: ${item.place}`);
  }
  assert.equal(roundCoordinate('47.556796'), 47.557);
  assert.equal(blockAddress('5027 46th Ave S'), '5000 block 46th Ave S');
  assert.equal(blockAddress('3900 BLK BROADHEATH CIR'), '3900 block BROADHEATH CIR');
  assert.equal(blockAddress('003XX Canal St'), '300 block Canal St');
  assert.equal(blockAddress('LARKIN ST \\ MYRTLE ST'), 'LARKIN ST \\ MYRTLE ST');
});

test('sensitive call types are removed and counted, in every feed', () => {
  const types = ['Medic Response', 'Aid Response', 'FIGHT NO WEAPON DV', 'DOMESTIC VIOLENCE', 'SEX OFFENSE', 'JUVENILE DISTURBANCE', 'SUICIDE ATTEMPT', 'MENTAL PATIENT', 'OVERDOSE', 'CHILD ABUSE', 'Welfare Check',
    'Low Acuity Response', 'Triaged Incident', 'Nurseline/AMR', 'PERSON DOWN', 'MAN DOWN', 'FALL VICTIM', 'LIFT ASSIST', 'CRISIS', 'AGGRAVATED BATTERY BY CUTTING'];
  for (const type of types) assert.ok(isSensitiveType(type), type);
  for (const type of ['Auto Fire Alarm', 'Illegal Burn', 'Crash Urgent', 'TRAF VIOLATION CITE', 'Motor Vehicle Accident']) assert.ok(!isSensitiveType(type), type);
  const rows = [
    { incident_number: 'F1', type: 'Medic Response', datetime: '2026-12-16T11:04:00.000', latitude: '47.55', longitude: '-122.27', address: '5027 46th Ave S' },
    { incident_number: 'F2', type: 'Auto Fire Alarm', datetime: '2026-12-16T11:00:00.000', latitude: '47.55', longitude: '-122.27', address: '5027 46th Ave S' },
  ];
  const result = normaliseIncidents('seattle-fire', rows, { now: NOW });
  assert.equal(result.count, 1);
  assert.equal(result.dropped.sensitive, 1);
  assert.equal(result.items[0].type, 'Auto Fire Alarm');
  // The city's own flag also removes a row, whatever its type says.
  const sf = normaliseIncidents('sf-police', [{ cad_number: '1', call_type_final_desc: 'SUSPICIOUS PERSON', received_datetime: '2026-12-16T11:00:00.000', sensitive_call: true }], { now: NOW });
  assert.equal(sf.count, 0);
  assert.equal(sf.dropped.sensitive, 1);
  for (const feed of INCIDENT_FEEDS) {
    for (const item of normaliseIncidents(feed.id, sampleFor(feed), { now: nowFor(feed) }).items) assert.ok(!isSensitiveType(item.type) && !isNonIncidentType(item.type), `${feed.id}: ${item.type}`);
  }
});

test('free text and extra columns are never copied', () => {
  const rows = [{
    traffic_report_id: 'T1', published_date: '2026-12-16T19:00:00.000Z', issue_reported: 'Crash Urgent', latitude: '30.2', longitude: '-97.7', address: '100 Main St',
    traffic_report_status: 'ACTIVE', narrative: 'Caller John Smith 512-555-0100 says', agency: 'AUSTIN PD',
  }];
  const result = normaliseIncidents('austin-traffic', rows, { now: NOW });
  assert.ok(!JSON.stringify(result).includes('John'));
  assert.ok(!JSON.stringify(result).includes('555'));
  assert.equal(cleanLabel('call 512-555-0100 now'), 'call now');
  const chp = '<State><Center ID="X"><Dispatch ID="Y"><Log ID="L1"><LogTime>"Dec 16 2026 11:40AM"</LogTime><LogType>"1183-Trfc Collision-Unkn Inj"</LogType><Location>"I5 N / Main"</Location><Area>"Tracy"</Area><LATLON>"37783126:121463539"</LATLON><LogDetails><details><DetailTime>"x"</DetailTime><IncidentDetail>"WHITE TOYOTA PLATE 7ABC123 DRIVER INJURED"</IncidentDetail></details></LogDetails></Log></Dispatch></Center></State>';
  assert.ok(!JSON.stringify(normaliseIncidents('chp-california', chp, { now: NOW })).match(/TOYOTA|7ABC123/));
  assert.equal(parseChpXml(chp).length, 1);
});

test('status is shown only when the source states it; unknown is never shown as resolved', () => {
  const austin = normaliseIncidents('austin-traffic', json('austin-traffic.json'), { now: NOW });
  const byStatus = (status) => austin.items.filter((row) => row.status === status);
  assert.ok(byStatus('active').every((row) => /ACTIVE/.test(row.statusBasis)));
  assert.ok(byStatus('resolved').every((row) => /ARCHIVED/.test(row.statusBasis)));
  const odd = normaliseIncidents('austin-traffic', [{ traffic_report_id: 'Z', published_date: '2026-12-16T19:00:00.000Z', issue_reported: 'Crash Urgent', latitude: '30.2', longitude: '-97.7', traffic_report_status: 'PENDING' }], { now: NOW });
  assert.equal(odd.items[0].status, 'unknown');
  for (const id of ['seattle-fire', 'sf-police']) {
    const result = normaliseIncidents(id, json(`${id}.json`), { now: NOW });
    assert.ok(result.items.every((row) => row.status === 'unknown'), `${id} states no status`);
  }
  // A closed time is the only thing that makes a New Orleans or Montgomery call resolved.
  const open = normaliseIncidents('nola-calls', [{ nopd_item: 'A1', typetext: 'AREA CHECK', timecreate: '2026-12-16T01:00:00.000', block_address: '001XX Canal St' }], { now: NOW });
  assert.equal(open.items[0].status, 'unknown');
  const closed = normaliseIncidents('montgomery-md', [{ incident_id: 'P1', initial_type: 'ASSIST OTHER AGENCY', start_time: '2026-12-16T01:00:00.000', end_time: '2026-12-16T01:30:00.000', address: '100 BLK A ST', latitude: '39.1', longitude: '-77.1' }], { now: NOW });
  assert.equal(closed.items[0].status, 'resolved');
  assert.equal(normaliseIncidents('dallas-police-active', json('dallas-police-active.json'), { now: NOW }).items[0].status, 'active');
});

test('rows without a position are listed but never placed', () => {
  const dallas = normaliseIncidents('dallas-police-active', json('dallas-police-active.json'), { now: NOW });
  assert.ok(dallas.count > 0 && dallas.items.every((row) => row.placed === false && row.lat === null && row.lon === null));
  const zero = normaliseIncidents('montgomery-md', [{ incident_id: 'P9', initial_type: 'ANIMAL RESCUE', start_time: '2026-12-16T05:00:00.000', address: '11800 BLK NEBEL ST', latitude: '0', longitude: '0' }], { now: NOW });
  assert.equal(zero.items[0].placed, false);
});

test('local times are read in the feed zone and rows from the future are dropped', () => {
  assert.equal(localToIso('2026-12-16T11:04:00.000', 'America/Los_Angeles'), '2026-12-16T19:04:00.000Z');
  assert.equal(localToIso('2026-07-16T11:04:00.000', 'America/Los_Angeles'), '2026-07-16T18:04:00.000Z');
  assert.equal(localToIso('2026-12-16T05:49:17.000', 'America/New_York'), '2026-12-16T10:49:17.000Z');
  assert.equal(localToIso('Dec 16 2026  7:29AM', 'America/Los_Angeles'), '2026-12-16T15:29:00.000Z');
  assert.equal(localToIso('2026-12-16T19:22:56.000Z', 'UTC'), '2026-12-16T19:22:56.000Z');
  assert.equal(localToIso('garbage', 'UTC'), null);
  const future = normaliseIncidents('seattle-fire', [{ incident_number: 'F9', type: 'Auto Fire Alarm', datetime: '2026-12-17T11:00:00.000', latitude: '47.5', longitude: '-122.3', address: '1 A St' }], { now: NOW });
  assert.equal(future.count, 0);
  assert.equal(future.dropped.invalid, 1);
});

test('publication lag is measured from every row the source sent, including removed ones', () => {
  const rows = [
    { incident_number: 'F1', type: 'Medic Response', datetime: '2026-12-16T11:59:00.000', latitude: '47.55', longitude: '-122.27', address: '1 A St' },
    { incident_number: 'F2', type: 'Auto Fire Alarm', datetime: '2026-12-16T11:00:00.000', latitude: '47.55', longitude: '-122.27', address: '1 A St' },
  ];
  const result = normaliseIncidents('seattle-fire', rows, { now: Date.parse('2026-12-16T20:00:00Z') });
  assert.equal(result.newestAt, '2026-12-16T19:59:00.000Z');
  assert.equal(result.lagMinutes, 1);
  const quiet = normaliseIncidents('seattle-fire', [], { now: NOW });
  assert.equal(quiet.count, 0);
  assert.equal(quiet.lagMinutes, null);
});

test('malformed input is dropped, not thrown', () => {
  const result = normaliseIncidents('seattle-fire', [null, 4, 'x', {}, { incident_number: 'F1' }], { now: NOW });
  assert.equal(result.count, 0);
  assert.equal(normaliseIncidents('seattle-fire', 'not an array', { now: NOW }).count, 0);
  assert.throws(() => normaliseIncidents('nowhere', [], { now: NOW }), /Unknown incident feed/);
});

test('timeline bins rows by time and counts only stated statuses', () => {
  const items = normaliseIncidents('austin-traffic', json('austin-traffic.json'), { now: NOW }).items;
  const bins = incidentTimeline(items, { now: NOW, hours: 24, buckets: 12 });
  assert.equal(bins.length, 12);
  assert.equal(bins.reduce((sum, bin) => sum + bin.count, 0), items.length);
  assert.ok(bins.every((bin) => bin.active + bin.resolved <= bin.count));
});

test('feed text cannot carry markup into a popup, and a collision does not say whether an ambulance was called', () => {
  const pureMarkup = { cad_number: '8', call_type_final_desc: '<img src=x onerror=alert(1) a=', intersection_name: 'MARKET ST > 5TH ST', received_datetime: '2026-12-16T11:00:00.000' };
  assert.equal(normaliseIncidents('sf-police', [pureMarkup], { now: NOW }).items.length, 0);
  const row = { cad_number: '9', call_type_final_desc: 'Alarm <img src=x onerror=alert(1) a=', intersection_name: 'MARKET ST > 5TH ST', received_datetime: '2026-12-16T11:00:00.000' };
  const [item] = normaliseIncidents('sf-police', [row], { now: NOW }).items;
  assert.equal(item.type, 'Alarm');
  assert.doesNotMatch(item.type + item.place, /[<>]/);
  const types = normaliseIncidents('chp-california', fixture('chp-california.xml'), { now: NOW }).items.map((entry) => entry.type);
  assert.ok(types.includes('Trfc Collision'), types.join(' | '));
  assert.ok(types.every((type) => !/1141|Enrt/i.test(type)));
});

const feedNow = (id) => Date.parse(captured[id]);

test('vocabulary of the 2026-12-17 feeds: assault, battery, drug, domestic, sexual, juvenile, welfare and people on foot or bike never appear', () => {
  const hidden = ['Threats/assault', 'Threats/assaults - armed', 'Battery', 'Domestic disturbance', 'Check the well being of', 'Missing person - juvenile', 'Other sex crimes', 'Rape', 'Drug violation',
    'MEDICAL', 'Medical - Cardiac Arrest', 'There is an incident involving a pedestrian- EMS on site.', 'There is an incident involving a cyclist.', 'Overdose', 'Unresponsive person', 'Chest pain',
    'Accident (minor)', 'Allergic reaction', 'Water rescue, drowning', 'Elder abuse', 'Kidnapping', 'Baker Act', 'Narcotics'];
  for (const type of hidden) assert.ok(isSensitiveType(type), type);
  const shown = ['Fire - Commercial/Industrial', 'Alarm Single Source', 'Vehicle Accident', 'Commercial alarm', 'Suspicious person', 'Drunk driver', 'Vehicle B&E', 'Two vehicle incident', 'Traffic signals are flashing red',
    'Hazardous Material', 'Tree Down', 'Vehicle collision (Serious)', 'Crash: 2 cars', 'Welder on site'];
  for (const type of shown) assert.ok(!isSensitiveType(type), type);
  for (const line of ['Designated Patrol Area - available', 'Out of service', 'On break']) assert.ok(isNonIncidentType(line), line);
  assert.ok(!isNonIncidentType('Commercial alarm'));
});

test('Toronto fire: medical calls are removed, units and beats are never copied, rows are listed but not mapped', () => {
  const feed = INCIDENT_FEEDS.find((entry) => entry.id === 'toronto-fire');
  const one = (xml) => readXmlRecords(xml, 'event');
  assert.deepEqual(one('<event a="x>y" b=\'2\'><t>ok</t></event>'), [{ _attrs: { a: 'x>y', b: '2' }, t: 'ok' }], "a '>' in a quoted attribute");
  assert.deepEqual(one('<event><!-- <t>bad</t> --><t>ok</t></event>'), [{ _attrs: {}, t: 'ok' }], 'comments are not content');
  assert.deepEqual(one('<event><t><![CDATA[a </event> c]]></t></event>'), [{ _attrs: {}, t: 'a </event> c' }], 'CDATA is text');
  assert.deepEqual(one('<event><event><t>in</t></event><t>out</t></event>'), [{ _attrs: {}, t: 'out' }], 'a nested tag with the record name');
  const started = Date.now();
  for (const bad of ['<a "', '<!--', '<![CDATA[', "<event x='"]) one(bad.repeat(100000));
  assert.ok(Date.now() - started < 3000, 'unclosed markup stays linear');
  const xml = fixture('toronto-fire.xml');
  assert.equal(readXmlRecords(xml, 'event').length, 4);
  const result = normaliseIncidents('toronto-fire', xml, { now: feedNow('toronto-fire') });
  assert.equal(result.count, 1);
  assert.equal(result.dropped.sensitive, 3);
  const [item] = result.items;
  assert.equal(item.type, 'Fire - Commercial/Industrial');
  assert.equal(item.placed, false);
  assert.equal(item.lat, null);
  assert.equal(item.status, 'active');
  assert.equal(item.time, '2026-12-17T08:29:14.000Z', 'the dispatch time is read in America/Toronto');
  assert.ok(!JSON.stringify(result).match(/P234|A215|HR114|beat/), 'units and beats are not copied');
  assert.equal(feed.placed, false);
  const postal = normaliseIncidents('toronto-fire', '<tfs_active_incidents><event><prime_street>M5V</prime_street><cross_streets/><dispatch_time>2026-12-17T03:21:13</dispatch_time><event_num>F1</event_num><event_type>Alarm Single Source</event_type></event></tfs_active_incidents>', { now: feedNow('toronto-fire') });
  assert.equal(postal.items[0].place, 'Postal area M5V');
  const house = normaliseIncidents('toronto-fire', '<tfs_active_incidents><event><prime_street>123 MAIN ST</prime_street><cross_streets/><dispatch_time>2026-12-17T03:21:13</dispatch_time><event_num>F2</event_num><event_type>Alarm Single Source</event_type></event></tfs_active_incidents>', { now: feedNow('toronto-fire') });
  assert.equal(house.items[0].place, '100 block MAIN ST');
});

test('Orlando police: officer availability is not an incident, sensitive calls are removed, the district code is not copied', () => {
  const xml = fixture('orlando-police.xml');
  const records = readXmlRecords(xml, 'CALL');
  assert.ok(records.length >= 10 && records.every((row) => row._attrs.incident));
  const result = normaliseIncidents('orlando-police', xml, { now: feedNow('orlando-police') });
  const types = result.items.map((item) => item.type);
  assert.ok(types.length > 0 && result.dropped.sensitive > 0);
  assert.ok(!types.some((type) => /available|assault|battery|domestic|juvenile|sex|rape|drug|well being/i.test(type)), types.join(' | '));
  assert.ok(result.items.every((item) => item.placed === false && item.status === 'active' && (!item.place || /block| \/ /i.test(item.place))));
  assert.ok(result.items.every((item) => !('district' in item)));
  const row = '<CALLS><CALL incident="2026-00000001"><DATE>12/17/2026 03:12</DATE><DESC>Commercial alarm</DESC><LOCATION>4000 BLOCK MILLENIA BLVD</LOCATION><DISTRICT>E6</DISTRICT></CALL></CALLS>';
  const [item] = normaliseIncidents('orlando-police', row, { now: feedNow('orlando-police') }).items;
  assert.equal(item.time, '2026-12-17T08:12:00.000Z', 'DATE is local Orlando time, month first');
  assert.equal(item.place, '4000 block MILLENIA BLVD');
  assert.ok(!JSON.stringify(item).includes('E6'));
});

test('Calgary traffic: times are UTC, the type is the first sentence, the id holds no full-precision position', () => {
  const result = normaliseIncidents('calgary-traffic', json('calgary-traffic.json'), { now: feedNow('calgary-traffic') });
  assert.ok(result.items.every((item) => item.status === 'unknown' && item.placed));
  assert.ok(result.items.every((item) => !/\.\s|EMS|pedestrian|cyclist/i.test(item.type)), 'lane detail and person-involved crashes are not in the type');
  assert.ok(result.dropped.sensitive >= 1, 'a crash involving a pedestrian or EMS was removed');
  assert.ok(result.items.every((item) => !/\d\.\d{4,}/.test(item.id)), 'the id carries no position finer than three decimals');
  const [row] = normaliseIncidents('calgary-traffic', [{ description: 'Two vehicle incident. Blocking the NB right lane', start_dt_utc: '2026-12-17T05:23:39.000', modified_dt_utc: '2026-12-17T05:24:49.000', latitude: '51.05980804010609', longitude: '-113.88867302854706', incident_info: '100 Street and 8 Avenue NE' }], { now: feedNow('calgary-traffic') }).items;
  assert.equal(row.type, 'Two vehicle incident');
  assert.equal(row.time, '2026-12-17T05:23:39.000Z');
  assert.equal(row.place, '100 Street and 8 Avenue NE', 'an intersection is not turned into a block');
  assert.equal(row.lat, 51.06);
});

test('TfL: minimal works are left out, status is TfL\u2019s own, free-text comments are never copied, lag uses the last-modified time', () => {
  const rows = json('tfl-roads.json');
  const result = normaliseIncidents('tfl-roads', rows, { now: feedNow('tfl-roads') });
  assert.ok(result.count > 0);
  assert.ok(result.dropped.invalid >= 1, 'minimal works were removed');
  assert.ok(!result.items.some((item) => /works/i.test(item.type) && /\(Minimal\)|\(No impact\)/.test(item.type)));
  assert.ok(result.items.every((item) => item.status === 'active' && item.statusBasis.startsWith('TfL status Active')));
  assert.ok(result.items.every((item) => item.placed && item.lat > 51 && item.lat < 52));
  const comment = { ...rows.find((row) => row.category !== 'Works'), comments: 'Caller John Smith 020 7946 0000 was hurt', currentUpdate: 'private note' };
  assert.ok(!JSON.stringify(normaliseIncidents('tfl-roads', [comment], { now: feedNow('tfl-roads') })).match(/John|7946|private/));
  const old = { ...rows.find((row) => row.category !== 'Works'), startDateTime: '2026-11-01T08:00:00Z', lastModifiedTime: '2026-12-17T08:50:00Z' };
  assert.equal(normaliseIncidents('tfl-roads', [old], { now: Date.parse('2026-12-17T08:55:00Z') }).lagMinutes, 5, 'a long-running row updated minutes ago is a fresh feed');
});

test('VicEmergency: points only, warnings and statewide notices are not listed, only stated statuses become active or resolved', () => {
  const result = normaliseIncidents('vic-emergency', json('vic-emergency.json'), { now: feedNow('vic-emergency') });
  assert.ok(result.count > 5);
  assert.ok(result.dropped.invalid >= 3, 'weather, fire ban and unlabelled Other rows were removed');
  assert.ok(!result.items.some((item) => /Met|Fire Ban|^Other$/.test(item.type)));
  const byStatus = (state) => result.items.filter((item) => item.status === state);
  assert.ok(byStatus('active').every((item) => /agency status (Responding|On Scene|Request For Assistance)/i.test(item.statusBasis)));
  assert.ok(byStatus('resolved').every((item) => /agency status Safe/i.test(item.statusBasis)));
  assert.ok(result.items.filter((item) => /Under Control|Contained|Patrolled/.test(item.statusBasis)).every((item) => item.status === 'unknown'));
  const polygon = { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[144, -37], [145, -37], [145, -38], [144, -37]]] }, properties: { feedType: 'incident', id: 1, category1: 'Fire', category2: 'Bushfire', created: '2026-12-17T08:00:00Z', status: 'Responding' } }] };
  assert.equal(normaliseIncidents('vic-emergency', polygon, { now: feedNow('vic-emergency') }).count, 0, 'no point, no row');
});

test('Live Traffic NSW: the ended flag is the status, advice and attending groups are never copied', () => {
  const result = normaliseIncidents('nsw-livetraffic', json('nsw-livetraffic.json'), { now: feedNow('nsw-livetraffic') });
  assert.ok(result.count > 10);
  assert.ok(result.items.some((item) => item.status === 'active') && result.items.some((item) => item.status === 'resolved'));
  assert.ok(result.items.every((item) => item.status !== 'resolved' || /ended/.test(item.statusBasis)));
  assert.ok(result.items.every((item) => !/null/i.test(item.type) && item.placed));
  const text = JSON.stringify(result);
  assert.ok(!/Emergency services|Reduce your speed|attendingGroups/.test(text));
});

test('the XML reader refuses entity tricks and reads only direct children', () => {
  assert.deepEqual(readXmlRecords('<!DOCTYPE x [<!ENTITY a "b">]><r><e><a>&a;</a></e></r>', 'e'), []);
  const [record] = readXmlRecords('<r><e id="7"><a>x &amp; y</a><b><c>deep</c></b><d/></e></r>', 'e');
  assert.equal(record._attrs.id, '7');
  assert.equal(record.a, 'x & y');
  assert.ok(!('c' in record) && !('d' in record));
});

test('self-closing tags with a space or attributes do not hide the next sibling or record, and hostile input stays fast', () => {
  const xml = '<r><e id="1"><a>x</a><b /><c>y</c><d k="1"/><f>z</f></e><e id="2" /><e id="3"><a>w</a></e><e/></r>';
  assert.deepEqual(readXmlRecords(xml, 'e'), [
    { _attrs: { id: '1' }, a: 'x', c: 'y', f: 'z' },
    { _attrs: { id: '2' } },
    { _attrs: { id: '3' }, a: 'w' },
    { _attrs: {} },
  ]);
  const started = Date.now();
  for (const hostile of ['<e>'.repeat(100_000), '<e <e '.repeat(100_000), '<e><a:'.repeat(100_000), '<<<<'.repeat(100_000)]) readXmlRecords(hostile, 'e');
  assert.ok(Date.now() - started < 3000, 'linear time on unterminated tags');
});

test('blockAddress masks suffixed/ranged house numbers and strips trailing unit designators', () => {
  assert.equal(blockAddress('5027A 46th Ave S'), '5000 block 46th Ave S');
  assert.equal(blockAddress('5027-5029 46th Ave S'), '5000 block 46th Ave S');
  assert.equal(blockAddress('5027 46th Ave S Apt 4B'), '5000 block 46th Ave S');
  assert.equal(blockAddress('5027 46th Ave S, Unit 12'), '5000 block 46th Ave S');
  assert.equal(blockAddress('5027 46th Ave S Ste 200'), '5000 block 46th Ave S');
  assert.equal(blockAddress('5027 46th Ave S #205'), '5000 block 46th Ave S');
  assert.equal(cleanLabel('<b>Fire</b> <script>alert(1)</script>'), 'Fire');
});

test('incidents sort newest-first before slicing to MAX_ROWS, CHP decodes XML entities, and unclosed XML comments are dropped', () => {
  const rows = Array.from({ length: 650 }, (_, i) => ({
    incident_number: `F${i}`,
    type: 'Alarm',
    datetime: new Date(NOW - (650 - i) * 60_000).toISOString().replace('Z', ''),
    latitude: 47.6,
    longitude: -122.3,
    address: '100 Main St',
  }));
  const res = normaliseIncidents('seattle-fire', rows, { now: NOW + 12 * 3600_000 });
  assert.equal(res.items.length, 300);
  assert.equal(res.items[0].id, 'seattle-fire:F649', 'newest row past index 600 is preserved');

  const chp = parseChpXml('<Log ID="1"><LogTime>Dec 16 2026 11:00AM</LogTime><LogType>1125-Traffic &amp; Hazard</LogType><Location>I-5 &amp; Main</Location><Area>LA &apos;Central&apos;</Area><LATLON>34050000:118250000</LATLON></Log>');
  assert.equal(chp[0].type, '1125-Traffic & Hazard');
  assert.equal(chp[0].location, 'I-5 & Main');
  assert.equal(chp[0].area, "LA 'Central'");

  const records = readXmlRecords('<r><e><a>Keep</a></e><e><a>Prefix<!-- unclosed comment secret</e></r>', 'e');
  assert.deepEqual(records, [{ _attrs: {}, a: 'Keep' }]);
  assert.deepEqual(readXmlRecords('<r><e><a>Before<!-- secret', 'e'), []);
});
