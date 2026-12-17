// Place names the built-in planner can move the map to. Centres are approximate view centres
// for navigation only, not boundaries or claims about territory. Countries in the app's own
// country list are found there first.
import { countryByCode } from '../data/countries.js';

const PLACES = [
  ['taiwan', 23.7, 121.0, 7], ['taiwan strait', 24.3, 119.5, 7], ['south china sea', 13.0, 114.0, 5],
  ['east china sea', 29.0, 125.0, 6], ['korean peninsula', 37.5, 127.5, 6], ['korea', 36.5, 127.8, 6],
  ['north korea', 40.0, 127.0, 6], ['south korea', 36.5, 127.8, 7], ['china', 35.0, 104.0, 4],
  ['hong kong', 22.32, 114.17, 10], ['singapore', 1.35, 103.82, 10], ['strait of malacca', 3.5, 100.5, 6],
  ['india', 22.0, 79.0, 4], ['pakistan', 30.0, 70.0, 5], ['afghanistan', 34.0, 66.0, 5],
  ['iran', 32.5, 54.0, 5], ['iraq', 33.0, 43.5, 6], ['syria', 35.0, 38.5, 6], ['israel', 31.4, 35.0, 7],
  ['gaza', 31.42, 34.38, 10], ['lebanon', 33.9, 35.8, 8], ['yemen', 15.5, 47.5, 6], ['red sea', 20.0, 38.5, 5],
  ['strait of hormuz', 26.6, 56.3, 8], ['hormuz', 26.6, 56.3, 8], ['persian gulf', 27.0, 51.5, 6],
  ['bab el-mandeb', 12.6, 43.3, 8], ['suez canal', 30.6, 32.35, 8], ['black sea', 43.0, 34.0, 5],
  ['ukraine', 49.0, 31.5, 5], ['russia', 60.0, 90.0, 3], ['moscow', 55.76, 37.62, 9], ['kyiv', 50.45, 30.52, 9],
  ['baltic sea', 58.0, 20.0, 5], ['europe', 50.0, 10.0, 4], ['united kingdom', 54.0, -2.5, 5], ['london', 51.51, -0.13, 9],
  ['france', 46.6, 2.4, 5], ['germany', 51.2, 10.4, 5], ['spain', 40.2, -3.7, 5], ['poland', 52.0, 19.4, 6],
  ['africa', 3.0, 20.0, 3], ['sudan', 15.5, 30.0, 5], ['ethiopia', 9.0, 39.5, 5], ['somalia', 5.5, 46.0, 5],
  ['nigeria', 9.1, 8.7, 6], ['sahel', 15.0, 2.0, 4], ['congo', -2.9, 23.6, 5], ['south africa', -29.0, 24.0, 5],
  ['united states', 39.8, -98.6, 4], ['usa', 39.8, -98.6, 4], ['california', 37.2, -119.5, 6], ['texas', 31.0, -99.5, 6],
  ['florida', 28.0, -82.5, 6], ['new york', 40.71, -74.01, 9], ['washington', 38.9, -77.04, 9], ['gulf of mexico', 25.5, -90.0, 5],
  ['caribbean', 16.0, -72.0, 5], ['panama canal', 9.1, -79.7, 9], ['canada', 57.0, -96.0, 3], ['mexico', 23.6, -102.5, 5],
  ['brazil', -10.0, -52.0, 4], ['venezuela', 7.0, -66.0, 6], ['argentina', -35.0, -65.0, 4], ['chile', -35.7, -71.5, 4],
  ['japan', 36.2, 138.3, 5], ['tokyo', 35.68, 139.69, 9], ['philippines', 12.9, 121.8, 5], ['indonesia', -2.5, 118.0, 4],
  ['australia', -25.3, 133.8, 4], ['new zealand', -41.0, 174.9, 5], ['pacific', 0.0, -160.0, 3], ['atlantic', 20.0, -40.0, 3],
  ['arctic', 78.0, 0.0, 3], ['antarctica', -80.0, 0.0, 2], ['middle east', 29.0, 45.0, 4], ['world', 20.0, 0.0, 2],
];

const BY_NAME = new Map(PLACES.map(([name, lat, lon, zoom]) => [name, { name, lat, lon, zoom }]));
const NAMES = [...BY_NAME.keys()].sort((a, b) => b.length - a.length);

const title = text => text.replace(/\b\w/g, char => char.toUpperCase());

// Finds the longest known place name inside free text.
export function findPlace(text) {
  const lower = ` ${String(text || '').toLowerCase().replace(/[^a-z\s'-]/g, ' ').replace(/\s+/g, ' ')} `;
  for (const name of NAMES) {
    if (lower.includes(` ${name} `)) { const place = BY_NAME.get(name); return { ...place, name: title(place.name) }; }
  }
  const words = lower.trim().split(' ');
  for (let size = 3; size >= 1; size -= 1) {
    for (let index = 0; index + size <= words.length; index += 1) {
      const candidate = words.slice(index, index + size).join(' ');
      if (candidate.length < 4) continue;
      const country = countryByCode(candidate);
      if (country) return { name: country.name, lat: country.lat, lon: country.lon, zoom: 5 };
    }
  }
  return null;
}
