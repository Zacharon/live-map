#!/usr/bin/env node
// data/overlays/conflict/ucdp-candidate-*.json -> data/profiles/conflict.json
// One small row per country for the country pages, so they need not load 19,000 events. Every number is a
// sum of UCDP's own values. Run it after scripts/overlays/fetch-ucdp.mjs.
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// UCDP writes some countries its own way. Codes are ISO 3166-1.
const CODES = { "DR Congo (Zaire)": "CD", "Myanmar (Burma)": "MM", "Russia (Soviet Union)": "RU", "Serbia (Yugoslavia)": "RS", "United States of America": "US", "Yemen (North Yemen)": "YE" };
const SIDES = 3;

/** @param {any[]} files parsed snapshots; @param {Record<string, {name: string}>} countries from the country pack */
export function summarise(files, countries) {
  const byName = new Map(Object.entries(countries).map(([code, one]) => [one.name, code]));
  // UCDP's last release covers whole months, but a few rows start after it. Leave that stub out.
  const until = files[0].asOf.slice(0, 7);
  const months = [];
  for (let [year, month] = files[0].dateFrom.split("-").map(Number); `${year}-${String(month).padStart(2, "0")}` < until; month === 12 ? (year += 1, month = 1) : (month += 1)) months.push(`${year}-${String(month).padStart(2, "0")}`);
  const out = {};
  const missing = new Set();
  for (const file of files) {
    const at = Object.fromEntries(["date", "low", "best", "high", "dyad", "country"].map((name) => {
      const index = file.fields.indexOf(name);
      if (index < 0) throw new Error(`${file.id} has no field ${name}: ${file.fields}`);
      return [name, index + 2];
    }));
    for (const row of file.rows) {
      const month = months.indexOf(row[at.date].slice(0, 7));
      if (month < 0) continue;
      const name = file.countries[row[at.country]];
      const code = CODES[name] || byName.get(name);
      if (!code) { missing.add(name); continue; }
      const one = (out[code] ||= { events: Array(months.length).fill(0), deaths: Array(months.length).fill(0), low: 0, high: 0, sides: new Map() });
      const best = row[at.best] || 0;
      one.events[month] += 1;
      one.deaths[month] += best;
      one.low += row[at.low] || 0;
      one.high += row[at.high] || 0;
      const pair = file.dyads[row[at.dyad]][0];
      one.sides.set(pair, (one.sides.get(pair) || 0) + best);
    }
  }
  if (missing.size) throw new Error(`no country code for ${[...missing].join(", ")}`);
  return {
    schema: "live-map-conflict-summary/1", months, asOf: files[0].asOf, licence: files[0].license, attribution: files[0].attribution, source: files[0].source,
    countries: Object.fromEntries(Object.entries(out).sort().map(([code, one]) => [code, { ...one, sides: [...one.sides].sort((a, b) => b[1] - a[1]).slice(0, SIDES).filter(([, deaths]) => deaths > 0) }])),
  };
}

const read = (file) => JSON.parse(readFileSync(file, "utf8"));
if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const files = ["located", "approximate"].map((part) => read(`data/overlays/conflict/ucdp-candidate-${part}.json`));
  const summary = summarise(files, read("data/profiles/pack.json").countries);
  writeFileSync("data/profiles/conflict.json", `${JSON.stringify(summary)}\n`);
  console.log(`data/profiles/conflict.json: ${Object.keys(summary.countries).length} countries, ${summary.months[0]} to ${summary.months.at(-1)}`);
}
