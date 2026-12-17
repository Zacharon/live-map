#!/usr/bin/env node
// Wikidata (CC0) point layers -> data/overlays/<id>.json. One bounded SPARQL query per layer, run one at a time.
// Usage: node scripts/overlays/fetch-wikidata.mjs [layerId ...]
import { wikidata, parseWktPoint, qid, round, validLonLat, writeSnapshot, licenses, sleep, today } from "./lib.mjs";

const SOURCE = { name: "Wikidata", url: "https://www.wikidata.org/" };
const ATTRIBUTION = "Wikidata contributors (CC0 1.0). Entries are volunteer-maintained and unverified.";

/** classes: Wikidata class id -> short type name. Items are matched by direct instance-of only. */
const LAYERS = [
  { id: "refineries", name: "Oil refineries", classes: { Q12353044: "oil refinery", Q1867977: "refinery" }, sensitivity: "normal", notes: "Wikidata items that are instances of oil refinery or refinery and carry a coordinate. Incomplete: many refineries have no item or no coordinate. Capacity is not included." },
  { id: "lng-terminals", name: "LNG terminals", classes: { Q15709854: "LNG terminal" }, sensitivity: "normal", notes: "Wikidata items that are instances of liquefied natural gas terminal and carry a coordinate. A small, incomplete set." },
  { id: "dams", name: "Dams", classes: { Q12323: "dam" }, extra: "?i wikibase:sitelinks ?sl. FILTER(?sl >= 3)", sensitivity: "normal", notes: "Wikidata dam items with a coordinate, limited to items with articles in at least three Wikipedia language editions so the file stays small. That is a notability filter, not a size filter: many large dams are missing and some small ones appear. Height and reservoir size are not included." },
  { id: "spaceports", name: "Spaceports and launch sites", classes: { Q194188: "spaceport", Q1933026: "launch site", Q123179575: "launch site" }, sensitivity: "normal", notes: "Wikidata items that are spaceports or launch sites with a coordinate. Includes historic sites. Launch schedules are not included." },
  { id: "volcanoes", name: "Volcanoes", classes: { Q8072: "volcano" }, sensitivity: "normal", notes: "Wikidata volcano items with a coordinate. Many are extinct or dormant; this is not an activity or hazard layer. For current activity use the live USGS volcano alert layer." },
  { id: "world-heritage", name: "World Heritage Sites", classes: { Q9259: "World Heritage Site" }, sensitivity: "normal", notes: "Wikidata items that are instances of World Heritage Site with a coordinate. Transnational and serial sites may show one point. This layer does not use UNESCO's own data files." },
  { id: "data-centers-wikidata", name: "Data centers (Wikidata)", classes: { Q671224: "data center" }, sensitivity: "normal", notes: "Wikidata data center items with a coordinate. A small, incomplete set that mostly covers notable facilities. The OpenStreetMap data center layer is larger." },
  { id: "military-wikidata", name: "Military bases (Wikidata)", classes: { Q245016: "military base", Q695850: "air base", Q1324633: "naval base", Q18691599: "military installation", Q136558797: "army base", Q55624858: "naval station" }, sensitivity: "sensitive", notes: "Wikidata items for military bases, air bases, naval bases and installations with a coordinate, at the precision Wikidata holds. Only sites already public in Wikidata. No units, deployments or movements. Incomplete." },
  { id: "nuclear-facilities", name: "Nuclear plants, research reactors and test sites", classes: { Q134447: "nuclear power plant", Q1438105: "research reactor", Q80877: "nuclear reactor", Q53732481: "nuclear test site" }, sensitivity: "sensitive", notes: "Wikidata items for nuclear power plants, research reactors, reactors and historic nuclear test sites with a coordinate. Power plants are also in the WRI power plant layer. Test sites are historic. No security, inventory or operational data." },
];

const only = process.argv.slice(2);
const failures = [];
for (const layer of LAYERS) {
  if (only.length && !only.includes(layer.id)) continue;
  const values = Object.keys(layer.classes).map((c) => `wd:${c}`).join(" ");
  const sparql = `SELECT ?i ?iLabel ?p ?c ?cc WHERE { VALUES ?c { ${values} } ?i wdt:P31 ?c; wdt:P625 ?p. ${layer.extra ?? ""} OPTIONAL { ?i wdt:P17 ?ctry. ?ctry wdt:P297 ?cc. } SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul". } }`;
  let bindings;
  try { bindings = await wikidata(sparql); } catch (error) { console.error(`${layer.id}: ${error.message}`); failures.push(layer.id); continue; }
  const seen = new Map();
  for (const b of bindings) {
    const id = qid(b.i);
    const name = b.iLabel;
    const point = parseWktPoint(b.p);
    if (!point || !validLonLat(point[0], point[1]) || !name || name === id || seen.has(id)) continue;
    seen.set(id, [round(point[0]), round(point[1]), `wd-${id}`, name.replace(/\s+/g, " ").trim(), layer.classes[qid(b.c)] ?? "other", b.cc ?? null]);
  }
  const rows = [...seen.values()].sort((a, b) => a[2].localeCompare(b[2], "en", { numeric: true }));
  try { writeSnapshot({
    id: layer.id,
    meta: { name: layer.name, asOf: today(), license: licenses.cc0, attribution: ATTRIBUTION, source: SOURCE, notes: layer.notes, sensitivity: layer.sensitivity },
    fields: ["id", "name", "type", "country"],
    rows,
  }); } catch (error) { console.error(error.message); failures.push(layer.id); continue; }
  console.log(`  ${layer.id}: ${bindings.length} bindings, ${rows.length} unique mapped items`);
  await sleep(5000);
}
if (failures.length) { console.error(`failed: ${failures.join(", ")}`); process.exitCode = 1; }
