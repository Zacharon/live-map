#!/usr/bin/env node
// OpenStreetMap (ODbL 1.0) layers via Overpass -> data/overlays/odbl/<id>.json. One bounded query at a time, 20 s apart.
// Usage: node scripts/overlays/fetch-osm.mjs [layerId ...]   (OVERPASS_URL overrides the endpoint list)
// Camera layers keep location and a generic type only. Operator, owner, name and any other tag is dropped on purpose.
import { overpass, round, validLonLat, simplifyLine, writeSnapshot, licenses, ODBL_NOTICE, today } from "./lib.mjs";

const SOURCE = { name: "OpenStreetMap via Overpass API", url: "https://www.openstreetmap.org/copyright" };
const ATTRIBUTION = "Contains information from OpenStreetMap, ODbL 1.0, copyright OpenStreetMap contributors.";
const kindLetter = { node: "n", way: "w", relation: "r" };
const osmId = (e) => `osm-${kindLetter[e.type]}${e.id}`;
const clean = (v, max = 80) => (v ? String(v).replace(/\s+/g, " ").trim().slice(0, max) || null : null);
const centerOf = (e) => (e.type === "node" ? [e.lon, e.lat] : e.center ? [e.center.lon, e.center.lat] : null);

const meta = (layer) => ({
  name: layer.name, asOf: today(), license: licenses.odbl, attribution: ATTRIBUTION, notice: ODBL_NOTICE, source: SOURCE,
  notes: layer.notes, sensitivity: layer.sensitivity ?? "normal",
});

const LAYERS = [
  {
    id: "data-centers-osm", name: "Data centers (OpenStreetMap)", sensitivity: "normal",
    notes: "OSM features tagged telecom=data_center or building=data_center, as a centre point. Coverage depends on volunteer mapping and is much better in Europe and North America. Operator is as tagged in OSM and may be missing or outdated. Not a complete list of facilities.",
    query: '[out:json][timeout:180];(nwr["telecom"="data_center"];nwr["building"="data_center"];);out center tags;',
    fields: ["id", "name", "type", "operator", "country"],
    toRow: (e) => { const c = centerOf(e); return c && [round(c[0]), round(c[1]), osmId(e), clean(e.tags?.name) ?? "Data center", "data center", clean(e.tags?.operator), null]; },
  },
  {
    id: "military-bases-osm", name: "Military bases and naval bases (OpenStreetMap)", sensitivity: "sensitive",
    notes: "OSM features tagged military=base or military=naval_base, as a centre point. Only what is already mapped in public OSM, at OSM precision. No units, deployments, movements or perimeters. Mapping is incomplete and uneven, and some sites are deliberately left unmapped.",
    query: '[out:json][timeout:180];(nwr["military"="base"];nwr["military"="naval_base"];);out center tags;',
    fields: ["id", "name", "type", "operator", "country"],
    toRow: (e) => { const c = centerOf(e); return c && [round(c[0]), round(c[1]), osmId(e), clean(e.tags?.name) ?? "Military base", e.tags?.military === "naval_base" ? "naval base" : "military base", clean(e.tags?.operator), null]; },
  },
  {
    id: "military-airfields-osm", name: "Military airfields (OpenStreetMap)", sensitivity: "sensitive",
    notes: "OSM features tagged military=airfield, as a centre point. Only what is already mapped in public OSM. No aircraft, units or movements. Mapping is incomplete and uneven.",
    query: '[out:json][timeout:180];nwr["military"="airfield"];out center tags;',
    fields: ["id", "name", "type", "operator", "country"],
    toRow: (e) => { const c = centerOf(e); return c && [round(c[0]), round(c[1]), osmId(e), clean(e.tags?.name) ?? "Military airfield", "military airfield", clean(e.tags?.operator), null]; },
  },
  {
    id: "alpr-osm-europe", name: "ALPR cameras, Europe (OpenStreetMap)", sensitivity: "sensitive",
    notes: "OSM nodes tagged man_made=surveillance with surveillance:type=ALPR inside the box 35 to 60 N, 10 W to 30 E, location only. No operator, owner, name or camera details are kept. Mapped by volunteers: absence of a point does not mean there is no camera. Other regions, including the United States and Canada (about 170000 mapped points), are too large for a snapshot and load on demand when zoomed in.",
    query: '[out:json][timeout:180][bbox:35,-10,60,30];node["man_made"="surveillance"]["surveillance:type"="ALPR"];out skel;',
    fields: ["id", "name", "type"],
    toRow: (e) => validLonLat(e.lon, e.lat) && [round(e.lon), round(e.lat), osmId(e), "ALPR camera", "ALPR camera"],
  },
];

const only = process.argv.slice(2);
const failures = [];
for (const layer of LAYERS) {
  if (only.length && !only.includes(layer.id)) continue;
  try {
    const { elements } = await overpass(layer.query);
    const rows = elements.map(layer.toRow).filter((row) => row && validLonLat(row[0], row[1]));
    const seen = new Set();
    const unique = rows.filter((row) => !seen.has(row[2]) && seen.add(row[2]));
    unique.sort((a, b) => a[2].localeCompare(b[2], "en", { numeric: true }));
    writeSnapshot({ id: layer.id, dir: "odbl", meta: meta(layer), fields: layer.fields, rows: unique });
  } catch (error) {
    console.error(`${layer.id}: ${error.message}`);
    failures.push(layer.id);
  }
}

if (!only.length || only.includes("submarine-cables-osm")) {
  try {
    const { elements } = await overpass('[out:json][timeout:180];way["man_made"="submarine_cable"];out geom tags;');
    const features = [];
    for (const e of elements) {
      const coords = (e.geometry ?? []).map((g) => [g.lon, g.lat]).filter(([lon, lat]) => validLonLat(lon, lat));
      const line = simplifyLine(coords, 0.01).map(([lon, lat]) => [round(lon, 3), round(lat, 3)]);
      if (line.length < 2) continue;
      features.push({ type: "Feature", properties: { id: osmId(e), name: clean(e.tags?.name) ?? "Submarine cable", type: "submarine cable", ...(clean(e.tags?.operator) ? { operator: clean(e.tags.operator) } : {}) }, geometry: { type: "LineString", coordinates: line } });
    }
    features.sort((a, b) => a.properties.id.localeCompare(b.properties.id, "en", { numeric: true }));
    writeSnapshot({
      id: "submarine-cables-osm", dir: "odbl",
      meta: meta({ name: "Submarine cables (OpenStreetMap)", notes: "OSM ways tagged man_made=submarine_cable, simplified to about 1 km. A small and incomplete volunteer set: it is not a cable inventory and is not the TeleGeography map, which is excluded for its NonCommercial licence. Routes are approximate. There are no landing point records because OSM has none tagged telecom=landing_point.", sensitivity: "normal" }),
      features,
    });
  } catch (error) {
    console.error(`submarine-cables-osm: ${error.message}`);
    failures.push("submarine-cables-osm");
  }
}
if (failures.length) { console.error(`failed: ${failures.join(", ")}`); process.exitCode = 1; }
