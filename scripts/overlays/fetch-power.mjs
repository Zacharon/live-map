#!/usr/bin/env node
// WRI Global Power Plant Database v1.3.0 (CC BY 4.0) -> data/overlays/power-<group>.json
import { fetchText, parseCsv, round, validLonLat, writeSnapshot, licenses } from "./lib.mjs";

const URL_CSV = "https://raw.githubusercontent.com/wri/global-power-plant-database/master/output_database/global_power_plant_database.csv";
const GROUPS = {
  nuclear: ["Nuclear"], solar: ["Solar"], wind: ["Wind"], hydro: ["Hydro"], coal: ["Coal"], gas: ["Gas"], oil: ["Oil", "Petcoke"],
  other: ["Biomass", "Waste", "Geothermal", "Cogeneration", "Storage", "Wave and Tidal", "Other"],
};
const GROUP_NAMES = { nuclear: "Nuclear power plants", solar: "Solar power plants", wind: "Wind power plants", hydro: "Hydroelectric power plants", coal: "Coal power plants", gas: "Gas power plants", oil: "Oil power plants", other: "Other power plants (biomass, waste, geothermal, storage, other)" };

const records = parseCsv(await fetchText(URL_CSV));
const byFuel = new Map(Object.entries(GROUPS).flatMap(([group, fuels]) => fuels.map((fuel) => [fuel, group])));
const buckets = Object.fromEntries(Object.keys(GROUPS).map((group) => [group, []]));
let skipped = 0;
for (const r of records) {
  const group = byFuel.get(r.primary_fuel);
  const lon = Number(r.longitude);
  const lat = Number(r.latitude);
  if (!group || !validLonLat(lon, lat) || !r.gppd_idnr) { skipped += 1; continue; }
  const capacity = Number(r.capacity_mw);
  const year = Number(r.commissioning_year);
  buckets[group].push([
    round(lon), round(lat), `gppd-${r.gppd_idnr}`, r.name.replace(/\s+/g, " ").trim(), r.primary_fuel.toLowerCase(), r.country || null,
    Number.isFinite(capacity) && r.capacity_mw !== "" ? round(capacity, 1) : null,
    Number.isFinite(year) && r.commissioning_year !== "" ? Math.round(year) : null,
  ]);
}
for (const [group, rows] of Object.entries(buckets)) {
  rows.sort((a, b) => a[2].localeCompare(b[2]));
  writeSnapshot({
    id: `power-${group}`,
    meta: {
      name: GROUP_NAMES[group],
      asOf: "2021",
      license: licenses.ccBy4,
      attribution: "World Resources Institute, Global Power Plant Database v1.3.0 (CC BY 4.0). Fuel and capacity as published; locations are not all surveyed.",
      source: { name: "WRI Global Power Plant Database", url: "https://datasets.wri.org/dataset/globalpowerplantdatabase" },
      notes: "Final release v1.3.0. WRI stopped maintaining the database in early 2022, so plants built or closed since are missing or stale. Country is an ISO 3166-1 alpha-3 code. capacityMw is nameplate megawatts.",
      sensitivity: "normal",
    },
    fields: ["id", "name", "type", "country", "capacityMw", "commissioned"],
    rows,
  });
}
console.log(`skipped ${skipped} records (unmapped fuel, missing id or invalid coordinates)`);
