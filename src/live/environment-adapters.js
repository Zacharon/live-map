// Environment sources that have no CORS header, so the page reads them through /api/live-desk?kind=environment.
//   tsunami: the two NWS Tsunami Warning Center Atom feeds (latest message of each)
//   buoys:   NDBC latest observations, with station names from the NDBC active stations list
// Both return plain records: { id, name, lat, lon, ... }. Nothing here copies free text beyond a short region name.
import { safeSourceUrl } from '../sources/source-url.js';
import { cleanLabel } from './privacy.js';
import { decodeXml } from './xml.js';
import { roundCoordinate, validPoint } from './geo.js';
import { finiteNumber } from '../events/value-semantics.js';

export const ENVIRONMENT_SOURCES = [
  {
    id: 'tsunami', title: 'NWS tsunami messages', host: 'www.tsunami.gov', publisher: 'NOAA NWS Pacific and National Tsunami Warning Centers',
    urls: ['https://www.tsunami.gov/events/xml/PHEBAtom.xml', 'https://www.tsunami.gov/events/xml/PAAQAtom.xml'],
  },
  {
    id: 'buoys', title: 'NDBC latest observations', host: 'www.ndbc.noaa.gov', publisher: 'NOAA National Data Buoy Center',
    urls: ['https://www.ndbc.noaa.gov/data/latest_obs/latest_obs.txt', 'https://www.ndbc.noaa.gov/activestations.xml'],
  },
];
export const environmentSourceById = (id) => ENVIRONMENT_SOURCES.find((source) => source.id === id) || null;

const CATEGORY = /^(information|advisory|watch|warning|threat|cancellation)$/i;

function safeTsunamiUrl(raw) {
  const clean = safeSourceUrl(decodeXml(raw || ''));
  if (!clean) return null;
  const parsed = new URL(clean);
  return parsed.protocol === 'https:' && parsed.hostname === 'www.tsunami.gov' && !parsed.port ? parsed.href : null;
}

// Each feed holds the newest message with an epicentre. Category, issue time, region and magnitude are read; the
// bulletin text and the contact address are not.
export function normaliseTsunami(texts) {
  const items = [];
  for (const xml of texts) {
    const feed = String(xml || '');
    if (/<!DOCTYPE|<!ENTITY/i.test(feed)) continue;
    for (const entry of feed.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
      const body = entry[1];
      const pick = (pattern) => body.match(pattern)?.[1];
      const lat = finiteNumber(pick(/<geo:lat>\s*([^<]+?)\s*<\/geo:lat>/));
      const lon = finiteNumber(pick(/<geo:long>\s*([^<]+?)\s*<\/geo:long>/));
      const point = validPoint(lat, lon);
      const issued = pick(/<updated>\s*([^<]+?)\s*<\/updated>/);
      const category = decodeXml(pick(/<strong>Category:<\/strong>\s*([^<]+)/) || '');
      const magnitude = decodeXml(pick(/<strong>Preliminary Magnitude: <\/strong>\s*([^<]+)/) || '');
      const bulletin = safeTsunamiUrl(pick(/<link rel="alternate" title="Bulletin" href="([^"]+)"/));
      const id = pick(/<id>urn:uuid:([0-9a-f-]+)<\/id>/i);
      if (!point || !id || !Number.isFinite(Date.parse(issued || '')) || !CATEGORY.test(category)) continue;
      items.push({
        id, name: cleanLabel(decodeXml(pick(/<title>([^<]*)<\/title>/) || ''), { maxLength: 60 }) || 'Tsunami message',
        lat: roundCoordinate(point.lat), lon: roundCoordinate(point.lon), category: category.trim(), magnitude: cleanLabel(magnitude, { maxLength: 20 }),
        issuedAt: new Date(issued).toISOString(), bulletinUrl: bulletin || null,
      });
    }
  }
  return { count: items.length, items };
}

const NDBC_COLUMNS = ['STN', 'LAT', 'LON', 'YYYY', 'MM', 'DD', 'hh', 'mm', 'WDIR', 'WSPD', 'GST', 'WVHT', 'DPD', 'APD', 'MWD', 'PRES', 'PTDY', 'ATMP', 'WTMP', 'DEWP', 'VIS', 'TIDE'];

export function normaliseBuoys(latestText, stationsXml) {
  const names = new Map();
  const list = String(stationsXml || '');
  if (!/<!DOCTYPE|<!ENTITY/i.test(list)) {
    for (const tag of list.matchAll(/<station\s([^>]*?)\/?>/g)) {
      const attr = (name) => tag[1].match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];
      const id = attr('id');
      if (id) names.set(id.toUpperCase(), { name: cleanLabel(decodeXml(attr('name') || ''), { maxLength: 60 }), type: cleanLabel(attr('type') || '', { maxLength: 20 }) });
    }
  }
  const items = [];
  for (const line of String(latestText || '').split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const cells = line.trim().split(/\s+/);
    if (cells.length < NDBC_COLUMNS.length) continue;
    const row = Object.fromEntries(NDBC_COLUMNS.map((name, index) => [name, cells[index]]));
    const num = (key) => (row[key] === 'MM' ? null : finiteNumber(row[key]));
    const point = validPoint(num('LAT'), num('LON'));
    const observed = Date.UTC(Number(row.YYYY), Number(row.MM) - 1, Number(row.DD), Number(row.hh), Number(row.mm));
    const values = { waveHeightM: num('WVHT'), windMs: num('WSPD'), gustMs: num('GST'), waterC: num('WTMP'), airC: num('ATMP'), pressureHpa: num('PRES') };
    if (!point || !Number.isFinite(observed) || !Object.values(values).some((value) => value !== null)) continue;
    const id = row.STN.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!id) continue;
    const known = names.get(row.STN.toUpperCase());
    items.push({
      id, name: known?.name || '', stationType: known?.type || '',
      lat: roundCoordinate(point.lat), lon: roundCoordinate(point.lon), observedAt: new Date(observed).toISOString(), ...values,
    });
  }
  return { count: items.length, items };
}
