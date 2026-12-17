#!/usr/bin/env node
// OurAirports (public domain) -> data/overlays/airports.json (large, medium and scheduled small airports)
import { fetchText, parseCsv, round, validLonLat, writeSnapshot, licenses, today } from "./lib.mjs";

const records = parseCsv(await fetchText("https://davidmegginson.github.io/ourairports-data/airports.csv"));
const keep = (r) => r.type === "large_airport" || r.type === "medium_airport" || (r.type === "small_airport" && r.scheduled_service === "yes");
const rows = [];
for (const r of records) {
  const lon = Number(r.longitude_deg);
  const lat = Number(r.latitude_deg);
  if (!keep(r) || !validLonLat(lon, lat)) continue;
  const elevation = r.elevation_ft === "" ? null : Math.round(Number(r.elevation_ft) * 0.3048);
  rows.push([round(lon), round(lat), `ourairports-${r.ident}`, r.name, r.type.replace("_airport", ""), r.iso_country || null, r.iata_code || null, r.ident, Number.isFinite(elevation) ? elevation : null]);
}
rows.sort((a, b) => a[2].localeCompare(b[2]));
writeSnapshot({
  id: "airports",
  meta: {
    name: "Airports (large, medium, scheduled small)",
    asOf: today(),
    license: licenses.publicDomain("Public domain (OurAirports)", "https://ourairports.com/data/"),
    attribution: "OurAirports (public domain), compiled from volunteer contributions. Not for navigation.",
    source: { name: "OurAirports", url: "https://ourairports.com/data/" },
    notes: "Includes large and medium airports plus small airports flagged with scheduled service. Heliports, closed airports and small private strips are left out. Country is ISO 3166-1 alpha-2. elevationM is metres, converted from feet. Not an aeronautical data source.",
    sensitivity: "normal",
  },
  fields: ["id", "name", "type", "country", "iata", "icao", "elevationM"],
  rows,
});
