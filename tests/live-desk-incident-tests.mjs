import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { normaliseIncidents, incidentTimeline, parseChpXml } from '../src/live/incident-adapters.js';
import { INCIDENT_FEEDS } from '../src/live/feeds.js';
import { isSensitiveType, blockAddress, cleanLabel } from '../src/live/privacy.js';
import { localToIso } from '../src/live/time.js';
import { roundCoordinate } from '../src/live/geo.js';

const fixture = (name) => readFileSync(new URL(`./fixtures/live-desk/${name}`, import.meta.url), 'utf8');
const json = (name) => JSON.parse(fixture(name));
// Captured 2026-12-16 around 20:00 UTC. "now" is pinned just after the newest sample row.
const NOW = Date.parse('2026-12-16T20:05:00Z');

test('every incident feed normalises its captured sample', () => {
  for (const feed of INCIDENT_FEEDS) {
    const raw = feed.format === 'chp-xml' ? fixture(`${feed.id}.xml`) : json(`${feed.id}.json`);
    const result = normaliseIncidents(feed.id, raw, { now: NOW });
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
    const raw = feed.format === 'chp-xml' ? fixture(`${feed.id}.xml`) : json(`${feed.id}.json`);
    for (const item of normaliseIncidents(feed.id, raw, { now: NOW }).items) assert.ok(!isSensitiveType(item.type), `${feed.id}: ${item.type}`);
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
  const row = { cad_number: '9', call_type_final_desc: '<img src=x onerror=alert(1) a=', intersection_name: 'MARKET ST > 5TH ST', received_datetime: '2026-12-16T11:00:00.000' };
  const [item] = normaliseIncidents('sf-police', [row], { now: NOW }).items;
  assert.doesNotMatch(item.type + item.place, /[<>]/);
  const types = normaliseIncidents('chp-california', fixture('chp-california.xml'), { now: NOW }).items.map((entry) => entry.type);
  assert.ok(types.includes('Trfc Collision'), types.join(' | '));
  assert.ok(types.every((type) => !/1141|Enrt/i.test(type)));
});
