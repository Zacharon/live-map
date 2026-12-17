#!/usr/bin/env node
// Natural Earth (public domain) -> railways, major roads, time zones, countries, disputed areas and lines, ports.
import { fetchJson, compactGeometry, round, writeSnapshot, licenses } from "./lib.mjs";

const BASE = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson";
const license = licenses.publicDomain("Public domain (Natural Earth)", "https://www.naturalearthdata.com/about/terms-of-use/");
const SOURCE = (file) => ({ name: `Natural Earth ${file}`, url: "https://www.naturalearthdata.com/downloads/" });
const attribution = "Made with Natural Earth. Free vector and raster map data at naturalearthdata.com (public domain).";
const BOUNDARY_NOTE = "Natural Earth draws boundaries as de facto lines and is not a legal or diplomatic authority. Disputed and claimed areas are shown as published and carry no endorsement. Do not use for legal or navigation decisions.";
const clean = (value) => (value === null || value === undefined || value === "" ? null : value);

async function lineLayer({ id, file, name, filter, tolerance, digits, typeOf, nameOf, idPrefix, notes, asOf, groupBy }) {
  const collection = await fetchJson(`${BASE}/${file}.geojson`, { timeoutMs: 300000 });
  const features = [];
  collection.features.forEach((feature, index) => {
    if (filter && !filter(feature.properties)) return;
    const geometry = compactGeometry(feature.geometry, { tolerance, digits });
    if (!geometry) return;
    const properties = { id: `${idPrefix}-${index + 1}`, name: nameOf(feature.properties), type: typeOf(feature.properties) };
    for (const key of Object.keys(properties)) if (properties[key] === null) delete properties[key];
    features.push({ type: "Feature", properties, geometry, __continent: feature.properties.continent || feature.properties.sov_a3 || "unknown" });
  });
  writeSnapshot({ id, meta: { name, asOf, license, attribution, source: SOURCE(file), notes, sensitivity: "normal" }, features: groupBy ? mergeLines(features, groupBy, idPrefix) : features.map(({ __continent, ...rest }) => rest) });
}

/** Merges line features that share a group key into one MultiLineString, which keeps files small and ids stable. */
function mergeLines(features, groupBy, idPrefix) {
  const groups = new Map();
  for (const feature of features) {
    const key = groupBy(feature);
    const lines = feature.geometry.type === "LineString" ? [feature.geometry.coordinates] : feature.geometry.coordinates;
    const group = groups.get(key) ?? { type: feature.properties.type, lines: [] };
    group.lines.push(...lines);
    groups.set(key, group);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, group]) => ({
    type: "Feature",
    properties: { id: `${idPrefix}-${key.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, name: key, type: group.type },
    geometry: { type: "MultiLineString", coordinates: group.lines },
  }));
}

const ASOF = "2023";
await lineLayer({
  id: "railways", file: "ne_10m_railroads", name: "Railways (major lines)", tolerance: 0.015, digits: 3, idPrefix: "ne-rail", groupBy: (f) => `${f.properties.type} ${f.__continent}`,
  filter: (p) => p.scalerank <= 7,
  typeOf: (p) => (p.electric === 1 ? "electrified railway" : "railway"), nameOf: () => null, asOf: ASOF,
  notes: "Natural Earth 1:10m railroads, filtered to the more important lines (scalerank 7 or lower) and simplified to about 3 km. Coverage is uneven between regions. Feature ids are positions in the Natural Earth file at the time of the snapshot, not permanent railway ids.",
});
await lineLayer({
  id: "roads", file: "ne_10m_roads", name: "Major highways", tolerance: 0.015, digits: 3, idPrefix: "ne-road", groupBy: (f) => f.__continent,
  filter: (p) => p.type === "Major Highway",
  typeOf: () => "major highway", nameOf: (p) => clean(p.name), asOf: ASOF,
  notes: "Natural Earth 1:10m roads, major highways only, simplified to about 3 km. Not a routing network. Feature ids are positions in the Natural Earth file at the time of the snapshot.",
});

async function areaLayer({ id, file, name, filter, tolerance, digits, mapProps, notes, asOf, kind = "feature" }) {
  const collection = await fetchJson(`${BASE}/${file}.geojson`, { timeoutMs: 300000 });
  const features = [];
  collection.features.forEach((feature, index) => {
    if (filter && !filter(feature.properties)) return;
    const geometry = compactGeometry(feature.geometry, { tolerance, digits });
    if (!geometry) return;
    const properties = mapProps(feature.properties, index);
    for (const key of Object.keys(properties)) if (properties[key] === null || properties[key] === undefined) delete properties[key];
    features.push({ type: "Feature", properties, geometry });
  });
  writeSnapshot({ id, meta: { name, asOf, license, attribution, source: SOURCE(file), notes, sensitivity: "normal" }, features });
  return kind;
}

await areaLayer({
  id: "countries", file: "ne_50m_admin_0_countries", name: "Country boundaries", tolerance: 0.02, digits: 2, asOf: ASOF,
  mapProps: (p) => ({ id: `ne-country-${p.ADM0_A3}`, name: p.NAME_LONG || p.NAME, type: (p.TYPE || "country").toLowerCase(), country: clean(p.ISO_A2) && p.ISO_A2 !== "-99" ? p.ISO_A2 : null }),
  notes: `Natural Earth 1:50m admin-0 units, simplified to about 2 km. ${BOUNDARY_NOTE}`,
});
await areaLayer({
  id: "disputed-areas", file: "ne_10m_admin_0_disputed_areas", name: "Disputed and claimed areas", tolerance: 0.01, digits: 3, asOf: ASOF,
  mapProps: (p, i) => ({ id: `ne-disputed-${p.BRK_A3 || i + 1}-${i + 1}`, name: p.NAME_LONG || p.NAME, type: (p.FEATURECLA || "claim area").toLowerCase(), operator: clean(p.SOVEREIGNT) }),
  notes: `Natural Earth 1:10m disputed (breakaway and claim) areas. operator is the sovereign state named in Natural Earth for the claim, not an endorsement. ${BOUNDARY_NOTE}`,
});
await lineLayer({
  id: "disputed-lines", file: "ne_10m_admin_0_boundary_lines_disputed_areas", name: "Disputed boundary lines", tolerance: 0.01, digits: 3, idPrefix: "ne-claim-line", asOf: ASOF,
  typeOf: (p) => (p.FEATURECLA || "claim boundary").toLowerCase(), nameOf: (p) => clean(p.NAME) ?? "Disputed boundary line",
  notes: BOUNDARY_NOTE,
});
await areaLayer({
  id: "time-zones", file: "ne_10m_time_zones", name: "Time zones", tolerance: 0.03, digits: 2, asOf: "2012",
  mapProps: (p, i) => ({ id: `ne-tz-${String(p.name).replace(/[^0-9a-z.+-]/gi, "")}-${i + 1}`, name: p.utc_format || `UTC${p.name}`, type: "nominal time zone", observedAt: null }),
  notes: "Natural Earth 1:10m time zones, a nominal zone map (offset only, no daylight saving rules, and political changes since 2012 are missing). Use a tz database for real local time.",
});

const ports = await fetchJson(`${BASE}/ne_10m_ports.geojson`);
const portRows = ports.features
  .map((f) => [round(f.geometry.coordinates[0]), round(f.geometry.coordinates[1]), `ne-port-${f.properties.ne_id}`, f.properties.name, "port"])
  .sort((a, b) => a[2].localeCompare(b[2]));
writeSnapshot({
  id: "ports-natural-earth",
  meta: { name: "Seaports (Natural Earth)", asOf: ASOF, license, attribution, source: SOURCE("ne_10m_ports"), sensitivity: "normal", notes: "About 1,000 major ports as drawn by Natural Earth. Names only, no size or cargo data. Not the NGA World Port Index." },
  fields: ["id", "name", "type"],
  rows: portRows,
});
