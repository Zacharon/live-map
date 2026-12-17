#!/usr/bin/env node
// Tectonic plate boundaries (PB2002, Bird 2003, packaged by Hugo Ahlenius / Nordpil; ODC-By 1.0) -> data/overlays/plate-boundaries.json
import { fetchJson, compactGeometry, writeSnapshot, licenses } from "./lib.mjs";

const URL_JSON = "https://raw.githubusercontent.com/fraxen/tectonicplates/master/GeoJSON/PB2002_boundaries.json";
const collection = await fetchJson(URL_JSON);
const features = [];
collection.features.forEach((feature, index) => {
  const geometry = compactGeometry(feature.geometry, { tolerance: 0, digits: 3 });
  if (!geometry) return;
  const { Name: pair, Type: type } = feature.properties;
  const properties = { id: `pb2002-${String(pair).toLowerCase()}-${index + 1}`, name: `Plate boundary ${pair}`, type: type ? `plate boundary (${type})` : "plate boundary" };
  features.push({ type: "Feature", properties, geometry });
});
writeSnapshot({
  id: "plate-boundaries",
  meta: {
    name: "Tectonic plate boundaries",
    asOf: "2003",
    license: licenses.odcBy,
    attribution: "Plate boundaries: PB2002 model by Peter Bird (2003), GeoJSON by Hugo Ahlenius, Nordpil (ODC-By 1.0). Credit Hugo Ahlenius, Nordpil and Peter Bird.",
    source: { name: "fraxen/tectonicplates (PB2002)", url: "https://github.com/fraxen/tectonicplates" },
    notes: "Bird (2003) model, a research reference and not a hazard map. Plate pair codes (for example AF-AN) are in the id. Ids are positions in the source file.",
    sensitivity: "normal",
  },
  features,
});
