// Airport search over the OurAirports snapshot already in data/overlays/airports.json (public domain).
// The file is fetched once, on first use. Rows are [lon, lat, id, name, type, country, iata, icao, elevationM].
export const AIRPORTS_URL = new URL('../../data/overlays/airports.json', import.meta.url).href;
const US_AREAS = new Set(['US', 'PR', 'GU', 'VI', 'AS', 'MP']);

export function airportFromRow(row) {
  if (!Array.isArray(row)) return null;
  const [lon, lat, id, name, type, country, iata, icao, elevationM] = row;
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !icao) return null;
  const code = String(icao).toUpperCase();
  const iataCode = iata ? String(iata).toUpperCase() : null;
  // The FAA status lists US airports by their FAA location id: the ICAO code without its K, or the IATA code
  // for Alaska, Hawaii and the territories. Elsewhere there is no FAA status.
  const faa = US_AREAS.has(country) ? (/^K[A-Z0-9]{3}$/.test(code) ? code.slice(1) : iataCode) : null;
  return {id: String(id), name: String(name), type: String(type), country: String(country), iata: iataCode, icao: code, faa, lat, lon, elevationM: Number.isFinite(elevationM) ? elevationM : null};
}

export function airportsFromSnapshot(snapshot) {
  if (!snapshot || snapshot.schema !== 'live-map-overlay-snapshot/1' || !Array.isArray(snapshot.rows)) throw new Error('Airport list is not in the expected format');
  return {airports: snapshot.rows.map(airportFromRow).filter(Boolean), asOf: snapshot.asOf || null, attribution: snapshot.attribution || 'OurAirports (public domain)', sourceUrl: snapshot.source?.url || 'https://ourairports.com/data/'};
}

const TYPE_RANK = {large: 0, medium: 1, small: 2};

/** Exact codes first, then name starts, then name contains. Larger airports win ties. */
export function searchAirports(airports, query, limit = 12) {
  const q = String(query || '').trim().toUpperCase();
  if (!q) return [];
  const scored = [];
  for (const a of airports) {
    const name = a.name.toUpperCase();
    let score = -1;
    if (a.icao === q || a.iata === q || a.faa === q) score = 0;
    else if (a.icao.startsWith(q) || (a.iata && a.iata.startsWith(q))) score = 1;
    else if (name.startsWith(q)) score = 2;
    else if (q.length >= 3 && name.includes(q)) score = 3;
    if (score >= 0) scored.push([score, TYPE_RANK[a.type] ?? 3, a]);
  }
  scored.sort((x, y) => x[0] - y[0] || x[1] - y[1] || x[2].name.localeCompare(y[2].name));
  return scored.slice(0, limit).map((entry) => entry[2]);
}
