#!/usr/bin/env node
// Manual, bounded refresh of the Local desk's city-level historic totals.
//
//   node scripts/refresh-local-summary.mjs                    print the plan; contacts nothing
//   node scripts/refresh-local-summary.mjs --fetch --dry-run  fetch and validate; write nothing
//   node scripts/refresh-local-summary.mjs --fetch            fetch, validate and write the summary
//
// With --fetch it sends six GET requests to two official open-data portals
// (three per city: dataset metadata, monthly totals, category totals). A
// request that times out or fails at the network is retried once, so a run
// never sends more than twelve.
// Every query is a SoQL aggregate: count(*) grouped by month or by published
// category. No address, block, coordinate, case or incident number is ever
// selected, so no individual record reaches this machine or the summary.
// The browser never contacts these portals; it reads the generated module.
// See docs/LOCAL_REPORTS.md.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const OUTPUT = path.join(root, "src", "local", "city-aggregates.js");
export const SCHEMA = "live-map/local-city-aggregates/v1";
export const MONTHS = 12;
export const CATEGORY_LIMIT = 8;
// Categories below this many records over the whole window are folded into
// "All other categories" so a rare label cannot point at a single event.
export const CATEGORY_MIN = 100;
const TIMEOUT_MS = 45_000;
const ATTEMPTS = 2;
const MAX_BYTES = 512 * 1024;

export const CITY_SOURCES = Object.freeze({
  seattle: Object.freeze({
    id: "seattle",
    label: "Seattle",
    host: "data.seattle.gov",
    dataset: "kzjm-xkqj",
    datasetUrl: "https://data.seattle.gov/Public-Safety/Seattle-Real-Time-Fire-911-Calls/kzjm-xkqj",
    dateField: "datetime",
    categoryField: "type",
    measure: "Seattle Fire Department 911 dispatches",
    unit: "dispatches",
    timeZone: "America/Los_Angeles",
    // The feed is near real time, so the last complete month is usable.
    exclusionDays: 0,
    termsUrl: "https://data.seattle.gov/",
    delay: "Published near real time (the portal says every 5 minutes). This summary counts complete calendar months only.",
    caveats: [
      "Counts are dispatches by the Seattle Fire Department, not confirmed fires or emergencies. One incident can be dispatched more than once.",
      "Months follow the dispatch time as published by the city.",
    ],
    requiredNotice: null,
  }),
  chicago: Object.freeze({
    id: "chicago",
    label: "Chicago",
    host: "data.cityofchicago.org",
    dataset: "ijzp-q8t2",
    datasetUrl: "https://data.cityofchicago.org/Public-Safety/Crimes-2001-to-Present/ijzp-q8t2",
    dateField: "date",
    categoryField: "primary_type",
    measure: "Crime reports recorded by the Chicago Police Department",
    unit: "reports",
    timeZone: "America/Chicago",
    // The dataset omits the most recent seven days.
    exclusionDays: 7,
    termsUrl: "https://www.chicago.gov/city/en/narr/foia/data_disclaimer.html",
    delay: "The city publishes this dataset minus the most recent seven days. This summary counts complete calendar months that ended at least seven days before it was prepared.",
    caveats: [
      "Reports are preliminary. The police department says classifications may change after investigation and that the data should not be used to compare periods.",
      "Months follow the reported time of the incident. Recent months can still grow as late reports are added.",
      "Murders are recorded once per victim in this dataset.",
    ],
    // Required verbatim by the City of Chicago Data Terms of Use.
    requiredNotice: "This site provides applications using data that has been modified for use from its original source, www.cityofchicago.org, the official website of the City of Chicago. The City of Chicago makes no claims as to the content, accuracy, timeliness, or completeness of any of the data provided at this site. The data provided at this site is subject to change at any time. It is understood that the data provided at this site is being used at one's own risk.",
  }),
});

const pad = (n) => String(n).padStart(2, "0");
const monthKey = (year, monthIndex) => `${year}-${pad(monthIndex + 1)}`;

// Returns the complete calendar months to count, oldest first. A month is
// complete when it ended at least `exclusionDays` before `now`.
export function coverageWindow(now, exclusionDays, months = MONTHS) {
  const cutoff = new Date(now.getTime() - exclusionDays * 86_400_000);
  // First day of the month containing the cutoff: everything before it is complete.
  let year = cutoff.getUTCFullYear();
  let month = cutoff.getUTCMonth();
  const list = [];
  for (let i = 0; i < months; i += 1) {
    month -= 1;
    if (month < 0) { month = 11; year -= 1; }
    list.unshift(monthKey(year, month));
  }
  const [endYear, endMonth] = list.at(-1).split("-").map(Number);
  const lastDay = new Date(Date.UTC(endYear, endMonth, 0)).getUTCDate();
  const next = endMonth === 12 ? `${endYear + 1}-01` : `${endYear}-${pad(endMonth + 1)}`;
  return {
    months: list,
    start: `${list[0]}-01`,
    end: `${list.at(-1)}-${pad(lastDay)}`,
    // Exclusive upper bound for the query, in the portal's local floating time.
    before: `${next}-01T00:00:00`,
  };
}

function soql(source, params) {
  const url = new URL(`https://${source.host}/resource/${source.dataset}.json`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.href;
}

export function buildRequests(source, window) {
  const where = `${source.dateField} >= '${window.start}T00:00:00' AND ${source.dateField} < '${window.before}'`;
  return {
    metadata: `https://${source.host}/api/views/${source.dataset}.json`,
    monthly: soql(source, {
      $select: `date_trunc_ym(${source.dateField}) AS month, count(*) AS n`,
      $where: where,
      $group: "month",
      $order: "month",
      $limit: "100",
    }),
    categories: soql(source, {
      $select: `${source.categoryField} AS category, count(*) AS n`,
      $where: where,
      $group: "category",
      $order: "n DESC",
      $limit: "500",
    }),
  };
}

const countValue = (value) => {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("Portal returned a count that is not a whole number.");
  return n;
};

// Turns the three portal responses into the published, aggregate-only record.
export function summarizeCity(source, window, { metadata, monthly, categories }, preparedAt) {
  if (!Array.isArray(monthly) || !Array.isArray(categories)) throw new Error("Portal response was not a list.");
  const byMonth = new Map();
  for (const row of monthly) {
    const key = String(row?.month || "").slice(0, 7);
    if (!window.months.includes(key)) throw new Error(`Portal returned a month outside the window: ${key || "blank"}.`);
    byMonth.set(key, countValue(row.n));
  }
  // A month with no rows is reported as unavailable, not as zero: the portal
  // cannot tell an empty month from a gap in publication.
  const monthlyCounts = window.months.map((month) => ({ month, count: byMonth.has(month) ? byMonth.get(month) : null }));
  const rows = categories.map((row) => ({ label: String(row?.category ?? "").trim() || "Not categorized", count: countValue(row?.n) }));
  rows.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  const shown = rows.filter((row) => row.count >= CATEGORY_MIN).slice(0, CATEGORY_LIMIT);
  const categoryTotal = rows.reduce((sum, row) => sum + row.count, 0);
  const monthTotal = monthlyCounts.reduce((sum, row) => sum + (row.count ?? 0), 0);
  if (categoryTotal !== monthTotal) throw new Error("Monthly and category totals disagree; refusing to publish.");
  const updated = Number(metadata?.rowsUpdatedAt);
  return {
    id: source.id,
    label: source.label,
    measure: source.measure,
    unit: source.unit,
    timeZone: source.timeZone,
    dataset: {
      name: String(metadata?.name || source.dataset),
      id: source.dataset,
      url: source.datasetUrl,
      publisher: String(metadata?.attribution || source.label),
      license: String(metadata?.license?.name || "See the publisher's terms"),
      termsUrl: source.termsUrl,
      sourceUpdatedAt: Number.isFinite(updated) && updated > 0 ? new Date(updated * 1000).toISOString() : null,
    },
    preparedAt,
    delay: source.delay,
    coverage: { start: window.start, end: window.end, months: window.months.length },
    total: monthTotal,
    monthly: monthlyCounts,
    categories: shown,
    otherCount: categoryTotal - shown.reduce((sum, row) => sum + row.count, 0),
    caveats: [...source.caveats],
    requiredNotice: source.requiredNotice,
    method: "Counts from the publisher's own aggregate query (count of records grouped by month and by published category). No individual records were downloaded.",
    queries: [],
  };
}

export function renderModule(summary) {
  return [
    `// Generated by scripts/refresh-local-summary.mjs on ${summary.preparedAt}. Do not edit by hand.`,
    "// City-level aggregate counts only. See docs/LOCAL_REPORTS.md for sources, terms and refresh rules.",
    `export const CITY_AGGREGATES = ${JSON.stringify(summary, null, 2)};`,
    "",
  ].join("\n");
}

async function getJson(url) {
  let lastError;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    try {
      return await getJsonOnce(url);
    } catch (error) {
      lastError = error;
      // Only a transport failure is worth one more try; an HTTP or content
      // refusal will not change on a second request.
      if (!(error instanceof TypeError) && error?.name !== "TimeoutError") break;
    }
  }
  throw lastError;
}

async function getJsonOnce(url) {
  const target = new URL(url);
  const allowed = Object.values(CITY_SOURCES).some((source) => source.host === target.hostname);
  if (target.protocol !== "https:" || !allowed) throw new Error(`Refusing to contact ${target.hostname}.`);
  const response = await fetch(target, {
    // A redirect is refused outright rather than followed to another host.
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { accept: "application/json", "user-agent": "live-map-local-summary/1" },
  });
  if (response.status >= 300 && response.status < 400) throw new Error(`${target.hostname} redirected; refusing to follow.`);
  if (!response.ok) throw new Error(`${target.hostname} answered HTTP ${response.status}.`);
  const declared = Number(response.headers.get("content-length"));
  if (declared > MAX_BYTES) throw new Error(`${target.hostname} response is larger than ${MAX_BYTES} bytes.`);
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) { await reader.cancel(); throw new Error(`${target.hostname} response is larger than ${MAX_BYTES} bytes.`); }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export async function refresh({ now = new Date(), fetchJson = getJson } = {}) {
  const preparedAt = now.toISOString();
  const cities = {};
  for (const source of Object.values(CITY_SOURCES)) {
    const window = coverageWindow(now, source.exclusionDays);
    const requests = buildRequests(source, window);
    const responses = {};
    for (const [name, url] of Object.entries(requests)) responses[name] = await fetchJson(url);
    cities[source.id] = { ...summarizeCity(source, window, responses, preparedAt), queries: [requests.monthly, requests.categories] };
  }
  return { schema: SCHEMA, preparedAt, cities };
}

async function main(args) {
  const fetchNow = args.includes("--fetch");
  const dryRun = args.includes("--dry-run");
  const now = new Date();
  if (!fetchNow) {
    console.log("Plan only. Add --fetch to send these six requests (aggregates only):");
    for (const source of Object.values(CITY_SOURCES)) {
      const window = coverageWindow(now, source.exclusionDays);
      console.log(`\n${source.label}: ${window.start} to ${window.end}`);
      for (const url of Object.values(buildRequests(source, window))) console.log(`  ${url}`);
    }
    return;
  }
  let summary;
  try {
    summary = await refresh({ now });
  } catch (error) {
    // Keep the previous summary in place; the page keeps showing its dated coverage.
    console.error(`Refresh failed; the existing summary was left unchanged. ${error instanceof Error ? error.message : "Unknown error."}`);
    process.exitCode = 1;
    return;
  }
  for (const city of Object.values(summary.cities)) {
    console.log(`${city.label}: ${city.total.toLocaleString("en-US")} ${city.unit}, ${city.coverage.start} to ${city.coverage.end}`);
  }
  if (dryRun) { console.log("Dry run: nothing written."); return; }
  await mkdir(path.dirname(OUTPUT), { recursive: true });
  await writeFile(OUTPUT, renderModule(summary), "utf8");
  console.log(`Wrote ${path.relative(root, OUTPUT)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2));
