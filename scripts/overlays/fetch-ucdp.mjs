#!/usr/bin/env node
// UCDP Candidate Events (CC BY 4.0) -> data/overlays/conflict/ucdp-candidate-{located,approximate}.json
//
// Downloads the latest quarterly Candidate release plus the monthly releases after it from
// https://ucdp.uu.se/downloads/ (no token; the UCDP API itself now needs one), keeps a dated window and
// writes compact point files. Nothing is inferred: every value is copied from the published row or
// left out. Article headlines and source text are not copied, only the publisher names.
//
//   node scripts/overlays/fetch-ucdp.mjs                       # download the releases listed below
//   node scripts/overlays/fetch-ucdp.mjs --from-dir <folder>    # use CSV files already downloaded
//
// When UCDP publishes a newer release, update RELEASES and CONFLICT_FILES in
// src/overlays/packs/conflict.js, then run this again. See docs/CONFLICT_DATA.md.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fetchText, parseCsv, round, validLonLat, writeSnapshot, licenses, today } from "./lib.mjs";

// Oldest first. A later release replaces an earlier one for the same event id.
export const RELEASES = [
  { version: "26.01.26.09", file: "GEDEvent_v26_01_26_09.csv", covers: "January to September 2026 (quarterly release)" },
  { version: "26.0.10", file: "GEDEvent_v26_0_10.csv", covers: "October 2026 (monthly release)" },
];
const BASE = "https://ucdp.uu.se/downloads/candidateged/";
// One window, two files: events UCDP places at or near a known point (where_prec 1-2), and events it
// can only place at an administrative or country centre (3-7). The map draws them as separate layers
// so an approximate mark never looks exact. Each file must stay under the 2 MB snapshot limit.
export const WINDOW = { from: "2026-01-01", to: "2026-12-31" };
export const SPLITS = [
  { id: "ucdp-candidate-located", keep: (wherePrec) => wherePrec <= 2, name: "UCDP Candidate events placed at or near a known point" },
  { id: "ucdp-candidate-approximate", keep: (wherePrec) => wherePrec >= 3, name: "UCDP Candidate events with an approximate place only" },
];
const TYPES = { 1: "state-based", 2: "non-state", 3: "one-sided" };
const MAX_TEXT = 80;

const clean = (value, max = MAX_TEXT) => {
  const text = [...String(value ?? "")].map((char) => (char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 ? " " : char)).join("").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};
const intOrNull = (value) => (/^\d+$/.test(String(value).trim()) ? Number(value) : null);
const day = (value) => (/^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null);

/** Interns strings into a list and returns the index. */
function dictionary() {
  const list = [];
  const index = new Map();
  return {
    list,
    add(value) {
      if (!index.has(value)) { index.set(value, list.length); list.push(value); }
      return index.get(value);
    },
  };
}

export function reduceRows(records, { from, to, keep = () => true }) {
  const dyads = dictionary();
  const publishers = dictionary();
  const places = dictionary();
  const countries = dictionary();
  const statuses = dictionary();
  const rows = [];
  let skipped = 0;
  for (const r of records) {
    const start = day(r.date_start);
    const end = day(r.date_end) || start;
    if (!start || start < from || start > to) continue;
    // An empty cell is not zero.
    const lon = String(r.longitude ?? "").trim() === "" ? NaN : Number(r.longitude);
    const lat = String(r.latitude ?? "").trim() === "" ? NaN : Number(r.latitude);
    const type = TYPES[r.type_of_violence];
    const wherePrec = intOrNull(r.where_prec);
    const datePrec = intOrNull(r.date_prec);
    if (!type || !validLonLat(lon, lat) || !wherePrec || !datePrec || !/^\d+$/.test(r.id)) { skipped += 1; continue; }
    if (!keep(wherePrec)) continue;
    const sideA = clean(r.side_a, 120);
    const sideB = clean(r.side_b, 120);
    const dyad = dyads.add(JSON.stringify([clean(r.dyad_name, 160), sideA, sideB]));
    // Publisher names only, each once, in published order. No headlines or article text.
    const names = [...new Set(String(r.source_office || "").split(";").map((name) => clean(name, 60)).filter(Boolean))].slice(0, 12);
    rows.push([
      round(lon, 3), round(lat, 3), `ucdp-${r.id}`,
      clean(r.where_coordinates) || clean(r.adm_1) || clean(r.country),
      type, start, end === start ? null : end, datePrec, wherePrec,
      intOrNull(r.low), intOrNull(r.best), intOrNull(r.high),
      dyad, names.map((name) => publishers.add(name)), statuses.add(clean(r.code_status, 40) || "Unknown"),
      countries.add(clean(r.country) || "Unknown"), r.adm_1 ? places.add(clean(r.adm_1)) : null,
      intOrNull(r.number_of_sources),
    ]);
  }
  rows.sort((a, b) => (a[5] < b[5] ? -1 : a[5] > b[5] ? 1 : a[2].localeCompare(b[2])));
  return {
    rows, skipped,
    dyads: dyads.list.map((json) => JSON.parse(json)),
    publishers: publishers.list, statuses: statuses.list, countries: countries.list, admin1: places.list,
  };
}

async function readRelease(release, fromDir) {
  if (fromDir) return readFileSync(path.join(fromDir, release.file), "utf8");
  return fetchText(BASE + release.file, { timeoutMs: 300000 });
}

async function main() {
  const at = process.argv.indexOf("--from-dir");
  const fromDir = at > 0 ? process.argv[at + 1] : null;
  const byId = new Map();
  for (const release of RELEASES) {
    const records = parseCsv(await readRelease(release, fromDir));
    for (const record of records) byId.set(record.id, { ...record, release: release.version });
    console.log(`UCDP Candidate ${release.version}: ${records.length} rows`);
  }
  const records = [...byId.values()];
  // Both files share one date range, so the two layers never disagree about the data date.
  const all = reduceRows(records, WINDOW);
  if (!all.rows.length) throw new Error(`UCDP: no events in the window ${WINDOW.from} to ${WINDOW.to}`);
  const dateFrom = all.rows[0][5];
  const dateTo = all.rows.map((row) => row[6] || row[5]).sort().at(-1);
  for (const split of SPLITS) {
    const reduced = reduceRows(records, { ...WINDOW, keep: split.keep });
    if (!reduced.rows.length) throw new Error(`${split.id}: no events in the window`);
    writeSnapshot({
      id: split.id,
      dir: "conflict",
      meta: {
        name: split.name,
        asOf: dateTo,
        dateFrom,
        dateTo,
        releases: RELEASES.map(({ version, covers }) => ({ version, covers })),
        license: licenses.ccBy4,
        attribution: "UCDP Candidate Events Dataset (Uppsala Conflict Data Program), CC BY 4.0. Hegre, Croicu, Eck and Högbladh (2020), Introducing the UCDP Candidate Events Dataset, Research & Politics. Supported by DEMSCORE (Swedish Research Council grant 2021-00162). Reduced and reformatted by Live Map.",
        source: { name: "Uppsala Conflict Data Program (UCDP), Candidate Events", url: "https://ucdp.uu.se/downloads/" },
        notes: "Provisional monthly and quarterly releases; events can change or be dropped before the annual UCDP GED. Historical record, not live. Each event has at least one reported direct death. Fatalities are UCDP's low, best and high estimates. wherePrec and datePrec are UCDP's precision codes (1 is most precise). Parties are as UCDP names them. Coordinates are rounded to 3 decimals. Headlines and article text are not copied; publisher names are.",
        sensitivity: "sensitive",
        dyads: reduced.dyads,
        publishers: reduced.publishers,
        statuses: reduced.statuses,
        countries: reduced.countries,
        admin1: reduced.admin1,
      },
      fields: ["id", "name", "type", "date", "dateEnd", "datePrec", "wherePrec", "low", "best", "high", "dyad", "publishers", "status", "country", "admin1", "sourceCount"],
      rows: reduced.rows,
    });
    if (reduced.skipped) console.log(`${split.id}: ${reduced.skipped} rows without a usable type, date, precision or coordinate were left out`);
  }
  console.log(`retrieved ${today()}`);
}

// Run only as a script, so tests can import reduceRows.
if (process.argv[1]?.endsWith("fetch-ucdp.mjs")) {
  await main();
}
