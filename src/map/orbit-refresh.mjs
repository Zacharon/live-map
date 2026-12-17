#!/usr/bin/env node
// Rebuilds data/orbits/civil-catalog.json for a self-hosted Live Map.
// Run by hand; the site itself never fetches elements from a third party.
//
//   node src/map/orbit-refresh.mjs --check
//       Validate the current catalog and print its provenance.
//   node src/map/orbit-refresh.mjs --fetch
//       One request per fixed CelesTrak group (weather, science, iss) as CSV.
//       Refuses within 2 hours of the last retrieval, follows no redirects and
//       stops at the first non-200 response, as CelesTrak's usage policy asks.
//   node src/map/orbit-refresh.mjs --input weather=weather.csv --retrieved-at 2026-12-12T22:16:05Z [...]
//       Offline: build from files you downloaded yourself. Each --retrieved-at
//       applies to the --input before it and must be the real download time.
import {readFile, writeFile, rename, stat, mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {
  CATALOG_PATH, CELESTRAK, MAX_CATALOG_BYTES, buildCatalog, celestrakUrl, coverageSummary, parseOmmCsv, validateCatalog,
} from './orbit-catalog.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TARGET = path.join(ROOT, CATALOG_PATH);
const TIMEOUT_MS = 20000;
const MAX_RESPONSE_BYTES = 1048576;
const USER_AGENT = 'live-map-selfhost-orbit-refresh/1';

export async function readCurrentCatalog(file = TARGET) {
  const text = await readFile(file, 'utf8');
  if (text.length > MAX_CATALOG_BYTES) throw new Error('Catalog file too large');
  return validateCatalog(JSON.parse(text));
}

// Refuse a network refresh inside CelesTrak's 2-hour update interval.
export function refreshAllowed(catalog, nowMs) {
  if (!catalog) return {ok: true};
  const newest = Math.max(...catalog.requests.map((request) => Date.parse(request.retrievedAt)));
  const wait = newest + CELESTRAK.minIntervalMs - nowMs;
  return wait > 0 ? {ok: false, waitMinutes: Math.ceil(wait / 60000)} : {ok: true};
}

async function readBounded(response) {
  const declared = Number(response.headers.get('content-length'));
  if (declared > MAX_RESPONSE_BYTES) throw new Error('Response too large');
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_RESPONSE_BYTES) { await reader.cancel(); throw new Error('Response too large'); }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

// One GET per fixed group. Any non-200 stops the run; nothing is retried.
export async function fetchGroup(group, fetchImpl = fetch) {
  const url = celestrakUrl(group);
  const response = await fetchImpl(url, {
    redirect: 'manual',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: {'user-agent': USER_AGENT, accept: 'text/csv'},
  });
  if (response.status !== 200) {
    throw new Error(`CelesTrak answered HTTP ${response.status} for ${group}. Stopping without retry; read ${CELESTRAK.policyUrl} before trying again.`);
  }
  const served = Date.parse(response.headers.get('date') || '');
  const retrievedAt = new Date(Number.isFinite(served) ? served : Date.now()).toISOString().replace(/\.\d{3}Z$/, 'Z');
  return {group, retrievedAt, rows: parseOmmCsv(await readBounded(response))};
}

async function writeCatalog(catalog) {
  const text = JSON.stringify(catalog, null, 1) + '\n';
  if (text.length > MAX_CATALOG_BYTES) throw new Error('Catalog would exceed the size limit');
  await mkdir(path.dirname(TARGET),{recursive:true});
  const temp = TARGET + '.tmp';
  await writeFile(temp, text, 'utf8');
  await rename(temp, TARGET);
}

function parseArgs(argv) {
  const out = {inputs: []};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--fetch' || arg === '--check') out[arg.slice(2)] = true;
    else if (arg === '--input') {
      const [group, ...rest] = String(argv[++i] || '').split('=');
      if (!Object.hasOwn(CELESTRAK.groups, group) || !rest.length) throw new Error(`--input needs group=file with group one of ${Object.keys(CELESTRAK.groups).join(', ')}`);
      out.inputs.push({group, file: rest.join('=')});
    } else if (arg === '--retrieved-at') {
      const last = out.inputs.at(-1);
      if (!last) throw new Error('--retrieved-at must follow an --input');
      last.retrievedAt = String(argv[++i] || '');
    } else throw new Error(`Unknown argument ${arg}`);
  }
  return out;
}

async function loadInput({group, file, retrievedAt}) {
  if (!retrievedAt) throw new Error(`Give the real download time for ${file} with --retrieved-at`);
  const info = await stat(file);
  if (info.size > MAX_RESPONSE_BYTES) throw new Error(`${file} is too large`);
  const text = await readFile(file, 'utf8');
  const json = /^\s*[[{]/.test(text);
  return {group, retrievedAt, format: json ? 'json' : 'csv', rows: json ? [JSON.parse(text)].flat() : parseOmmCsv(text)};
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  let current = null;
  try { current = await readCurrentCatalog(); } catch (error) {
    if (args.check || (args.fetch && error.code!=='ENOENT')) throw error;
  }
  if (args.check) {
    console.log(coverageSummary(current, Date.now()));
    for (const request of current.requests) console.log(`  ${request.group}: ${request.count} objects from ${request.url} at ${request.retrievedAt}`);
    return;
  }
  let downloads;
  if (args.fetch) {
    const gate = refreshAllowed(current, Date.now());
    if (!gate.ok) throw new Error(`CelesTrak updates GP data every 2 hours. Try again in ${gate.waitMinutes} minutes.`);
    downloads = [];
    for (const group of Object.keys(CELESTRAK.groups)) downloads.push(await fetchGroup(group));
  } else if (args.inputs.length) {
    downloads = await Promise.all(args.inputs.map(loadInput));
  } else {
    throw new Error('Choose --check, --fetch or --input group=file --retrieved-at ISO');
  }
  const catalog = buildCatalog(downloads);
  await writeCatalog(catalog);
  console.log(`Wrote ${CATALOG_PATH}: ${coverageSummary(catalog, Date.now())}`);
  if (catalog.rejected) console.log(`  ${catalog.rejected} rows failed validation and were left out.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
