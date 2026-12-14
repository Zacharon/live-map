import { gzip } from "node:zlib";
import { promisify } from "node:util";
import { impactFeeds } from "../netlify/functions/impact-feeds.mjs";
import events from "../netlify/functions/events.mjs";
import movement from "../netlify/functions/moving-objects.mjs";
import { inbox } from "./context-inbox.mjs";
import { boundedText } from "../src/lib/feeds/server.js";
import { parseCsv, clusterFirmsRows, normalizeFirmsRow, firmsAreaUrl } from "../src/data/providers/firms.js";
import {
  withPublicApiGuard,
  parseJson,
  jsonRequestErrorResponse,
  jsonResponse,
} from "../netlify/functions/lib/response.mjs";
// Local-only reviewed, unkeyed, bounded reads. Hosted flags remain untouched.
process.env.DIGITRAFFIC_ENABLED ??= "true";
process.env.ADSB_LOL_ENABLED ??= "true";
process.env.ADSB_LOL_TERMS_REVIEWED ??= "true";
process.env.NHC_ENABLED ??= "true";
for (const key of [
  "WEATHER_RSS",
  "HEALTH_RSS",
  "POSITIVE_RSS",
  "SECURITY_RSS",
  "HACKER_NEWS",
  "WIKIMEDIA",
  "BLUESKY",
  "GDELT",
])
  process.env[key + "_ENABLED"] ??= "true";
const receive = inbox();
let nextRead = 0;
async function readPrivate(request) {
  return withPublicApiGuard(request, async () => {
    if (request.method !== "POST" || request.headers.get("origin") !== new URL(request.url).origin)
      return jsonResponse(null, { status: 403 });
    try {
      const { key } = await parseJson(request);
      if (typeof key !== "string" || !/^[a-z0-9_-]{12,128}$/i.test(key))
        return jsonResponse(null, { status: 400 });
      if (Date.now() < nextRead) return jsonResponse(null, { status: 429 });
      nextRead = Date.now() + 60000;
      const response = await fetch(firmsAreaUrl(key, "VIIRS_NOAA20_NRT"), {
        redirect: "error",
        signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) throw Error();
      const csv = await boundedText(response, 12582912);
      if (!/^latitude,longitude,/i.test(csv)) throw Error();
      const rows = clusterFirmsRows(
        parseCsv(csv).filter((r) => r.latitude && r.longitude && r.acq_date && r.acq_time),
        120,
      );
      return jsonResponse(
        { events: rows.map((r) => normalizeFirmsRow(r).event).filter(Boolean) },
        {
          cacheControl: "no-store",
          sourceStatus: { "nasa-firms": { status: "checked", ok: true, fetchedAt: Date.now() } },
        },
      );
    } catch (err) {
      return jsonRequestErrorResponse(err) || jsonResponse(null, { status: 502, cacheControl: "no-store" });
    }
  });
}
const handlers = new Map([
  ["/api/events", events],
  ["/.netlify/functions/events", events],
  ["/api/impact-feeds", (r) => impactFeeds(r, true)],
  ["/api/ingest/context", receive],
  ["/api/ingest/personal-context", receive],
  ["/api/impact-firms", readPrivate],
  ["/api/moving-objects", movement],
]);
export async function localRoute(req, res, url) {
  const handler = handlers.get(url.pathname);
  if (!handler) return false;
  if (req.headers.host !== url.host || (req.headers.origin && req.headers.origin !== url.origin)) {
    res.writeHead(403);
    res.end();
    return true;
  }
  const headers = new Headers();
  for (const k of ["content-type", "content-length", "authorization", "origin"])
    if (req.headers[k]) headers.set(k, req.headers[k]);
  const request = new Request(url, {
    method: req.method,
    headers,
    ...(["POST", "PUT"].includes(req.method) ? { body: req, duplex: "half" } : {}),
  });
  const response = await handler(request);
  const payload = await response.text();
  const compress =
    req.method === "GET" &&
    url.pathname === "/api/impact-feeds" &&
    payload.length > 4096 &&
    /\bgzip\b/.test(req.headers["accept-encoding"] || "");
  const body = compress ? await promisify(gzip)(payload, { level: 3 }) : payload;
  res.writeHead(response.status, {
    ...Object.fromEntries(response.headers),
    "cache-control": "no-store",
    ...(compress ? { "content-encoding": "gzip", vary: "Accept-Encoding" } : {}),
  });
  res.end(body);
  return true;
}
