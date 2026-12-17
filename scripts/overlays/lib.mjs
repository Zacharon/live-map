// Shared helpers for the overlay snapshot scripts. Node 20+, no dependencies.
// Snapshots are written to data/overlays/ (ODbL data to data/overlays/odbl/).
import { mkdirSync, writeFileSync, statSync } from "node:fs";
import path from "node:path";

export const ROOT = path.resolve(import.meta.dirname, "..", "..");
export const OUT = path.join(ROOT, "data", "overlays");
export const SCHEMA = "live-map-overlay-snapshot/1";
// Generic client name only. No contact details, no personal data.
export const USER_AGENT = "LiveMapOverlayBuild/1.0 (open-data snapshot script)";
export const MAX_FILE_BYTES = 2_000_000;

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const today = () => new Date().toISOString().slice(0, 10);

export async function fetchText(url, { method = "GET", body, headers = {}, timeoutMs = 180000, retries = 2 } = {}) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const response = await fetch(url, {
        method,
        body,
        headers: { "User-Agent": USER_AGENT, ...headers },
        signal: AbortSignal.timeout(timeoutMs),
        redirect: "follow",
      });
      if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
      return await response.text();
    } catch (error) {
      lastError = error;
      if (attempt < retries) await sleep(4000 * (attempt + 1));
    }
  }
  throw lastError;
}

export async function fetchJson(url, options) {
  return JSON.parse(await fetchText(url, options));
}

/** Rounds to a fixed number of decimals; returns a number. */
export const round = (value, digits = 4) => Math.round(value * 10 ** digits) / 10 ** digits;

export function validLonLat(lon, lat) {
  return Number.isFinite(lon) && Number.isFinite(lat) && lon >= -180 && lon <= 180 && lat >= -90 && lat <= 90 && !(lon === 0 && lat === 0);
}

/** Minimal RFC 4180 CSV parser. Returns an array of objects keyed by header. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 1; } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n") { row.push(field.replace(/\r$/, "")); rows.push(row); row = []; field = ""; }
    else field += ch;
  }
  if (field || row.length) { row.push(field.replace(/\r$/, "")); rows.push(row); }
  const [header, ...body] = rows;
  return body.filter((r) => r.length > 1).map((r) => Object.fromEntries(header.map((name, index) => [name, r[index] ?? ""])));
}

/** Douglas-Peucker on [lon, lat] arrays, tolerance in degrees. */
export function simplifyLine(points, tolerance) {
  if (points.length < 3 || tolerance <= 0) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  const sq = tolerance * tolerance;
  while (stack.length) {
    const [a, b] = stack.pop();
    let max = 0;
    let index = -1;
    const [ax, ay] = points[a];
    const [bx, by] = points[b];
    const dx = bx - ax;
    const dy = by - ay;
    const len = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i += 1) {
      const [px, py] = points[i];
      let d;
      if (len === 0) d = (px - ax) ** 2 + (py - ay) ** 2;
      else {
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len));
        d = (px - (ax + t * dx)) ** 2 + (py - (ay + t * dy)) ** 2;
      }
      if (d > max) { max = d; index = i; }
    }
    if (max > sq && index > 0) {
      keep[index] = 1;
      stack.push([a, index], [index, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** Rounds, simplifies and cleans a GeoJSON geometry. Returns null when nothing is left. */
export function compactGeometry(geometry, { tolerance = 0, digits = 4 } = {}) {
  const roundPoint = ([lon, lat]) => [round(lon, digits), round(lat, digits)];
  const dedupe = (points) => points.filter((p, i) => i === 0 || p[0] !== points[i - 1][0] || p[1] !== points[i - 1][1]);
  const line = (points) => dedupe(simplifyLine(points, tolerance).map(roundPoint));
  const ring = (points) => {
    const out = line(points);
    return out.length >= 4 ? out : null;
  };
  switch (geometry.type) {
    case "Point": return { type: "Point", coordinates: roundPoint(geometry.coordinates) };
    case "LineString": {
      const out = line(geometry.coordinates);
      return out.length >= 2 ? { type: "LineString", coordinates: out } : null;
    }
    case "MultiLineString": {
      const lines = geometry.coordinates.map(line).filter((l) => l.length >= 2);
      return lines.length ? { type: "MultiLineString", coordinates: lines } : null;
    }
    case "Polygon": {
      const rings = geometry.coordinates.map(ring).filter(Boolean);
      return rings.length ? { type: "Polygon", coordinates: rings } : null;
    }
    case "MultiPolygon": {
      const polygons = geometry.coordinates.map((poly) => poly.map(ring).filter(Boolean)).filter((p) => p.length);
      return polygons.length ? { type: "MultiPolygon", coordinates: polygons } : null;
    }
    default: return null;
  }
}

/**
 * Writes one snapshot. `meta` must carry id, name, asOf, source, license, attribution.
 * Point layers: pass `fields` (after lon, lat) and `rows`. Line and area layers: pass `features`.
 */
export function writeSnapshot({ id, dir = "", meta, fields, rows, features, maxBytes = MAX_FILE_BYTES }) {
  const body = {
    schema: SCHEMA,
    id,
    ...meta,
    retrievedAt: today(),
    ...(rows ? { geometry: "point", fields, count: rows.length, rows } : { geometry: "feature", count: features.length, features }),
  };
  const text = JSON.stringify(body);
  const bytes = Buffer.byteLength(text);
  if (bytes > maxBytes) throw new Error(`${id}: ${bytes} bytes exceeds the ${maxBytes} byte limit. Filter or simplify more.`);
  const dirPath = path.join(OUT, dir);
  mkdirSync(dirPath, { recursive: true });
  const file = path.join(dirPath, `${id}.json`);
  writeFileSync(file, text);
  console.log(`wrote ${path.relative(ROOT, file)}  ${body.count} features  ${(statSync(file).size / 1024).toFixed(0)} KB`);
  return { id, count: body.count, bytes };
}

export const licenses = {
  publicDomain: (name, url) => ({ name, url }),
  ccBy4: { name: "CC BY 4.0", url: "https://creativecommons.org/licenses/by/4.0/" },
  cc0: { name: "CC0 1.0", url: "https://creativecommons.org/publicdomain/zero/1.0/" },
  odbl: { name: "ODbL 1.0", url: "https://opendatacommons.org/licenses/odbl/1-0/" },
  odcBy: { name: "ODC-By 1.0", url: "https://opendatacommons.org/licenses/by/1-0/" },
};

export const ODBL_NOTICE = "Contains information from OpenStreetMap, which is made available under the Open Database License (ODbL) 1.0. Copyright OpenStreetMap contributors. Any derived database you publish must be offered under the same licence.";

/** Overpass helper. Bounded queries only, one at a time, at least 20 s apart, generic User-Agent. */
const OVERPASS = process.env.OVERPASS_URL
  ? [process.env.OVERPASS_URL]
  : ["https://overpass.openstreetmap.fr/api/interpreter", "https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];
let lastOverpassCall = 0;
export async function overpass(query, { timeoutMs = 240000 } = {}) {
  let lastError;
  for (const endpoint of OVERPASS) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const wait = lastOverpassCall + 20000 - Date.now();
      if (wait > 0) await sleep(wait);
      lastOverpassCall = Date.now();
      try {
        const text = await fetchText(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: `data=${encodeURIComponent(query)}`,
          timeoutMs,
          retries: 0,
        });
        if (text.trimStart().startsWith("<")) throw new Error(`error page: ${text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 160)}`);
        const json = JSON.parse(text);
        if (json.remark && /error|timed out|out of memory/i.test(json.remark)) throw new Error(`remark: ${json.remark}`);
        return json;
      } catch (error) {
        lastError = error;
        console.warn(`overpass ${endpoint} attempt ${attempt + 1}: ${error.message}`);
        if (/HTTP 429|HTTP 504/.test(error.message)) await sleep(60000);
        else break;
      }
    }
  }
  throw lastError;
}

/** Wikidata SPARQL helper. Returns bindings as plain objects. */
export async function wikidata(sparql) {
  const text = await fetchText("https://query.wikidata.org/sparql", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/sparql-results+json" },
    body: `query=${encodeURIComponent(sparql)}`,
    timeoutMs: 120000,
    retries: 2,
  });
  const json = JSON.parse(text);
  return json.results.bindings.map((b) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v.value])));
}

export function parseWktPoint(wkt) {
  const match = /^Point\(\s*(-?[\d.eE+-]+)\s+(-?[\d.eE+-]+)\s*\)$/.exec(wkt || "");
  return match ? [Number(match[1]), Number(match[2])] : null;
}

export const qid = (uri) => uri.slice(uri.lastIndexOf("/") + 1);
