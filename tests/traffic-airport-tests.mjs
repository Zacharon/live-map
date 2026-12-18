import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {decodeMetar, decodeTaf, weatherWords, windWords, visibilityWords} from '../src/traffic/metar.js';
import {parseNasStatus, parseXml, nasTime, nasItemWords} from '../src/traffic/nas-status.js';
import {airportsFromSnapshot, searchAirports, airportFromRow} from '../src/traffic/airports.js';
import {trimMetar, trimTaf} from '../src/api/traffic-response.js';

const fixture = (name) => readFileSync(new URL(`./fixtures/traffic/${name}`, import.meta.url), 'utf8');
// Real aviationweather.gov answers captured 2026-12-17, trimmed to a few stations.
const METARS = JSON.parse(fixture('metar-sample.json')).map(trimMetar);
const TAFS = JSON.parse(fixture('taf-sample.json')).map(trimTaf);
const metarFor = (id) => METARS.find((m) => m.icaoId === id);
const NOW = Date.parse('2026-12-17T08:40:00Z');

test('METAR decodes to plain words, keeps the raw text and the observation time', () => {
  const jfk = decodeMetar(metarFor('KJFK'), NOW);
  const rows = Object.fromEntries(jfk.rows);
  assert.equal(rows.Observed, '2026-12-17 07:51 UTC (49 min ago)');
  assert.equal(rows.Wind, 'From 310° at 16 kt, gusting 22 kt');
  assert.equal(rows.Visibility, '10 statute miles or more');
  assert.equal(rows.Clouds, 'No clouds detected (automated sensors see to about 12,000 ft)');
  assert.equal(rows.Temperature, '3.3 °C (38 °F)');
  assert.equal(rows.Pressure, '1022.8 hPa (30.20 inHg)');
  assert.match(rows['Flight category'], /^VFR: visual flight rules conditions \(as computed by aviationweather.gov\)$/);
  assert.equal(jfk.raw, 'METAR KJFK 170751Z 31016G22KT 10SM CLR 03/M06 A3020 RMK AO2 SLP225 T00331061 $');

  const buf = Object.fromEntries(decodeMetar(metarFor('KBUF'), NOW).rows);
  assert.equal(buf.Weather, 'Light snow');
  assert.equal(buf.Clouds, 'Broken clouds at 2,500 ft');
  assert.equal(decodeMetar(metarFor('KBUF'), NOW).special, true);
  assert.equal(Object.fromEntries(decodeMetar(metarFor('KMSP'), NOW).rows).Weather, 'Mist');
  assert.equal(Object.fromEntries(decodeMetar(metarFor('EGLL'), NOW).rows).Wind, 'Variable direction at 6 kt');
  assert.equal(Object.fromEntries(decodeMetar(metarFor('EGLL'), NOW).rows).Clouds, 'No clouds detected (automated sensors see to about 12,000 ft)', 'AWC reports NCD as CLR');
  assert.equal(Object.fromEntries(decodeMetar({...metarFor('KJFK'), cover: 'BKN', clouds: []}, NOW).rows).Clouds, 'Not reported', 'a layer cover without a layer is not guessed');
  assert.equal(decodeMetar(null), null);
});

test('weather groups, wind and visibility edge cases', () => {
  assert.equal(weatherWords('+TSRA'), 'Heavy thunderstorm with rain');
  assert.equal(weatherWords('VCSH'), 'Showers in the vicinity');
  assert.equal(weatherWords('FZFG'), 'Freezing fog');
  assert.equal(weatherWords('XXYY'), 'XXYY', 'unknown codes are shown as written');
  assert.equal(windWords({wspd: 0, wdir: 0}), 'Calm');
  assert.equal(windWords({wspd: null}), 'Not reported');
  assert.equal(visibilityWords('6+'), '6 statute miles or more');
  assert.equal(visibilityWords(1), '1 statute mile');
});

test('TAF is labelled as a forecast with issue and valid times, period by period', () => {
  const jfk = decodeTaf(TAFS.find((t) => t.icaoId === 'KJFK'));
  assert.equal(jfk.heading, 'Forecast issued 2026-12-17 08:30 UTC, valid 2026-12-17 09:00 UTC to 2026-12-18 12:00 UTC');
  assert.equal(jfk.periods.length, 5);
  assert.equal(jfk.periods[1].when, 'From 2026-12-17 11:00 UTC');
  assert.equal(jfk.periods[0].words, 'wind from 300° at 12 kt; visibility 6 statute miles or more; sky clear');
  assert.match(jfk.raw, /^TAF KJFK 170830Z/);
  const egll = decodeTaf(TAFS.find((t) => t.icaoId === 'EGLL'));
  assert.ok(egll.periods.some((p) => p.when.startsWith('Temporarily')));
  assert.ok(egll.periods.some((p) => p.when.startsWith('30% chance')));
  assert.ok(egll.periods.some((p) => /fog/.test(p.words)));
});

test('real FAA NAS capture parses to closures with times', () => {
  const status = parseNasStatus(fixture('nas-status-sample.xml'));
  assert.equal(status.updatedAt, '2026-12-17T08:39:34.000Z');
  assert.ok(status.items.length >= 5);
  assert.ok(status.items.every((i) => i.type === 'closure'));
  const sna = status.items.find((i) => i.airport === 'SNA');
  assert.equal(sna.Reopen, 'Dec 18 at 14:15 UTC.');
  assert.match(nasItemWords(sna), /^Reason as published: !SNA 12\/044/);
});

test('constructed FAA NAS sample covers ground stops, programs and delays, with entities decoded once', () => {
  const status = parseNasStatus(fixture('nas-status-constructed.xml'));
  const by = Object.fromEntries(status.items.map((i) => [i.airport, i]));
  assert.equal(by.JFK.type, 'ground-stop');
  assert.equal(by.JFK.End_Time, '9:00 pm EST');
  assert.equal(by.LGA.type, 'ground-delay');
  assert.match(nasItemWords(by.LGA), /average delay 2 hours and 38 minutes/);
  assert.equal(by.BOS.type, 'delay');
  assert.equal(by.BOS.direction, 'Departure');
  assert.equal(by.BOS.reason, 'WX:Wind & gusts', 'angle brackets from decoded entities are dropped');
  assert.match(nasItemWords(by.BOS), /delays 16 minutes to 30 minutes · trend increasing/);
  assert.equal(by.ILG.type, 'closure');
});

test('the XML reader refuses malformed, deep or oversized input and never expands custom entities', () => {
  assert.throws(() => parseXml('<a><b></a>'), /nas-malformed/);
  assert.throws(() => parseXml('<a>'), /nas-malformed/);
  assert.throws(() => parseXml('<a'.repeat(1)), /nas-malformed/);
  assert.throws(() => parseXml(`${'<a>'.repeat(20)}${'</a>'.repeat(20)}`), /nas-too-deep/);
  assert.throws(() => parseXml('x'.repeat(600 * 1024)), /nas-too-large/);
  const tree = parseXml('<!DOCTYPE x [<!ENTITY big "boom">]><r>&big;&amp;&#65;&#x42;</r>');
  assert.equal(tree.children[0].text, '&big;&AB');
  assert.throws(() => parseNasStatus('<other/>'), /nas-unexpected/);
  assert.equal(nasTime('Thu Dec 17 08:39:34 2026 GMT'), '2026-12-17T08:39:34.000Z');
  assert.equal(nasTime('yesterday'), null);
});

test('airport search uses the OurAirports snapshot already in data/', () => {
  const snapshot = JSON.parse(readFileSync(new URL('../data/overlays/airports.json', import.meta.url), 'utf8'));
  const {airports, attribution} = airportsFromSnapshot(snapshot);
  assert.ok(airports.length > 5000);
  assert.match(attribution, /OurAirports/);
  assert.equal(searchAirports(airports, 'kjfk')[0].icao, 'KJFK');
  assert.equal(searchAirports(airports, 'JFK')[0].faa, 'JFK');
  assert.equal(searchAirports(airports, 'heathrow')[0].icao, 'EGLL');
  assert.equal(searchAirports(airports, 'EGLL')[0].faa, null, 'FAA status is US only');
  assert.equal(searchAirports(airports, 'PHNL')[0].faa, 'HNL');
  assert.deepEqual(searchAirports(airports, ''), []);
  assert.equal(airportFromRow(['x']), null);
  assert.throws(() => airportsFromSnapshot({rows: []}), /expected format/);
});

test('parseNasStatus protects normalized type, typeName and airport fields from XML child tags', () => {
  const xml = `<AIRPORT_STATUS_INFORMATION>
    <Update_Time>Thu Dec 17 08:39:34 2026 GMT</Update_Time>
    <Delay_type>
      <Name>Ground Stop Programs</Name>
      <Ground_Stop_List>
        <Program>
          <ARPT>JFK</ARPT>
          <Reason>weather</Reason>
          <type>spoofed-type</type>
          <typeName>spoofed-name</typeName>
          <airport>EVIL</airport>
        </Program>
      </Ground_Stop_List>
    </Delay_type>
  </AIRPORT_STATUS_INFORMATION>`;
  const status = parseNasStatus(xml);
  assert.equal(status.items.length, 1);
  assert.equal(status.items[0].type, 'ground-stop');
  assert.equal(status.items[0].typeName, 'Ground Stop Programs');
  assert.equal(status.items[0].airport, 'JFK');
});
