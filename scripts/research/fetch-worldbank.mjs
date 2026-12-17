#!/usr/bin/env node
// World Bank WDI (CC BY 4.0) -> data/research/worldbank/<indicator>.json
//
// Downloads each curated macro series (src/research/macro.js) for all countries from 2000 to the latest
// year and writes one compact dated file per series. The macro explorer shows these only when the live
// API does not answer, labelled with the download date. Values are copied as published; nulls stay null.
// The World Bank API is slow on cold queries (often 8 to 40 s), so requests are spaced out and retried
// with a long timeout rather than hammered.
//
//   node scripts/research/fetch-worldbank.mjs              # all curated series
//   node scripts/research/fetch-worldbank.mjs SP.POP.TOTL  # one series
//
// See docs/RESEARCH.md.
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { MACRO_SERIES } from "../../src/research/macro.js";
import { SNAPSHOT_FROM, compactWorldBank, snapshotFile } from "../../src/research/worldbank-snapshot.js";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const OUT = path.join(ROOT, "data", "research", "worldbank");
const USER_AGENT = "LiveMapResearchBuild/1.0 (open-data snapshot script)";
const TIMEOUT_MS = 120000, ATTEMPTS = 3, GAP_MS = 5000, BACKOFF_MS = 30000;
export const MAX_TOTAL_BYTES = 1_500_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function download(id, to) {
  const url = "https://api.worldbank.org/v2/country/all/indicator/" + encodeURIComponent(id) + "?format=json&per_page=20000&date=" + SNAPSHOT_FROM + ":" + to;
  for (let attempt = 1; ; attempt++) {
    const started = Date.now();
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "application/json", "user-agent": USER_AGENT } });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const json = await response.json();
      console.log(id + ": answered in " + ((Date.now() - started) / 1000).toFixed(1) + " s");
      return json;
    } catch (error) {
      console.log(id + ": attempt " + attempt + " failed after " + ((Date.now() - started) / 1000).toFixed(1) + " s (" + (error?.name === "TimeoutError" ? "timeout" : error.message) + ")");
      if (attempt >= ATTEMPTS) throw error;
      await sleep(BACKOFF_MS * attempt);
    }
  }
}

const wanted = process.argv.slice(2);
const list = MACRO_SERIES.worldbank.filter((s) => !wanted.length || wanted.includes(s.id));
const fetchedAt = new Date().toISOString().slice(0, 10);
mkdirSync(OUT, { recursive: true });
let failed = 0;
for (const [index, curated] of list.entries()) {
  if (index) await sleep(GAP_MS);
  try {
    const snapshot = compactWorldBank(await download(curated.id, new Date().getUTCFullYear()), curated, { fetchedAt });
    const file = path.join(OUT, snapshotFile(curated.id));
    writeFileSync(file, JSON.stringify(snapshot) + "\n");
    console.log("wrote " + path.relative(ROOT, file) + "  " + snapshot.countries.length + " countries, " + snapshot.from + "-" + snapshot.to + ", " + (statSync(file).size / 1024).toFixed(0) + " KB");
  } catch (error) {
    failed++;
    console.error(curated.id + ": not written (" + error.message + "). The previous file, if any, is kept.");
  }
}
const total = MACRO_SERIES.worldbank.reduce((sum, s) => { try { return sum + statSync(path.join(OUT, snapshotFile(s.id))).size; } catch { return sum; } }, 0);
console.log("total " + (total / 1024).toFixed(0) + " KB");
if (total > MAX_TOTAL_BYTES) { console.error("Snapshot is over " + MAX_TOTAL_BYTES + " bytes."); process.exitCode = 1; }
if (failed) process.exitCode = 1;
