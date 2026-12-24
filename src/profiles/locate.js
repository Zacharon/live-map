// Which country a point is in, from the bundled Natural Earth outlines (data/overlays/countries.json).
// The outlines are simplified to about a kilometre and show who controls the ground, not who claims it,
// so a point close to a border or offshore can come out as no country. It is never guessed.

// Natural Earth leaves the code out for these. Taiwan carries "CN-TW" there and TW in the country pack.
// Somaliland and Northern Cyprus have no code of their own: the UN counts them as Somalia and Cyprus.
const MISSING = { France: 'FR', Norway: 'NO', Kosovo: 'XK', Taiwan: 'TW', Somaliland: 'SO', 'Northern Cyprus': 'CY' };

/** Outlines by country code: [{ code, name, rings, box }], where a ring is a flat [lon, lat, ...] list. */
export function readShapes(collection) {
  const shapes = [];
  for (const { properties = {}, geometry } of collection?.features || []) {
    const code = MISSING[properties.name] || properties.country;
    if (!/^[A-Z]{2}$/.test(code || '')) continue;
    const polygons = geometry?.type === 'MultiPolygon' ? geometry.coordinates : geometry?.type === 'Polygon' ? [geometry.coordinates] : [];
    for (const polygon of polygons) {
      const [outer] = polygon;
      const lons = outer.map((point) => point[0]), lats = outer.map((point) => point[1]);
      shapes.push({ code, name: properties.name, rings: polygon.map((ring) => ring.flat()), box: [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)] });
    }
  }
  return shapes;
}

function crosses(ring, lon, lat) {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    if ((ring[i + 1] > lat) !== (ring[j + 1] > lat) && lon < ((ring[j] - ring[i]) * (lat - ring[i + 1])) / (ring[j + 1] - ring[i + 1]) + ring[i]) inside = !inside;
  }
  return inside;
}

/** The code of the country a point is in, or null at sea. */
export function countryAt(shapes, { lat, lon }) {
  for (const { code, rings, box } of shapes) {
    if (lon < box[0] || lon > box[2] || lat < box[1] || lat > box[3]) continue;
    // Even-odd over every ring, so a hole such as Lesotho in South Africa is outside.
    if (rings.reduce((inside, ring) => (crosses(ring, lon, lat) ? !inside : inside), false)) return code;
  }
  return null;
}

const area = ([west, south, east, north]) => (east - west) * (north - south) * Math.cos(((south + north) / 2) * (Math.PI / 180));

/** The middle of a group of countries on the round Earth, each counted once. Null when there is none. */
export function middleOf(shapes, codes) {
  const sum = [0, 0, 0];
  for (const code of codes) {
    const at = frameOf(shapes, [code]);
    if (!at) continue;
    const [lat, lon] = [at.lat * (Math.PI / 180), at.lon * (Math.PI / 180)];
    sum[0] += Math.cos(lat) * Math.cos(lon); sum[1] += Math.cos(lat) * Math.sin(lon); sum[2] += Math.sin(lat);
  }
  return Math.hypot(...sum) < 1e-6 ? null : { lat: Math.atan2(sum[2], Math.hypot(sum[0], sum[1])) * (180 / Math.PI), lon: Math.atan2(sum[1], sum[0]) * (180 / Math.PI) };
}

/** The middle of a country's largest piece and how far it reaches from there, in degrees. Null without an outline. */
export function frameOf(shapes, codes) {
  const mine = shapes.filter((shape) => codes.includes(shape.code)).sort((a, b) => area(b.box) - area(a.box));
  if (!mine.length) return null;
  const [west, south, east, north] = mine[0].box;
  const lat = (south + north) / 2;
  return { lat, lon: (west + east) / 2, reach: Math.max(0.2, Math.hypot(((east - west) / 2) * Math.cos(lat * (Math.PI / 180)), (north - south) / 2)) };
}
