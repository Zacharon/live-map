import { jsonResponse, withPublicApiGuard } from "./lib/response.mjs";
import { clampMovingObjectLimit, movingObjectPublicView, validateBbox } from "../../src/moving-objects/schema.js";
import { fetchOpenSkyAircraft, openskyStatus } from "../../src/data/providers/opensky.js";
import { fetchGfwVessels, gfwStatus } from "../../src/data/providers/global-fishing-watch.js";
import { aishubStatus } from "../../src/data/providers/aishub.js";
import { createRequestCoordinator } from '../../src/moving-objects/request-coordinator.js';

import { fetchDigitrafficVessels, digitrafficStatus } from '../../src/data/providers/digitraffic.js';
import { fetchAdsbLolAircraft, adsbLolStatus } from '../../src/data/providers/adsb-lol.js';

const CACHE = new Map();
const CACHE_TTL_MS = 25000;
// Providers load at the maximum limit once per cache region; each request's limit is applied after the cache.
const LOAD_LIMIT = 1000;
const coordinateRequest=createRequestCoordinator();

function cacheKey(type, bbox) {
  const rounded = bbox ? [bbox.south, bbox.west, bbox.north, bbox.east].map((value) => Math.round(value * 10) / 10).join(",") : "none";
  return `${type}:${rounded}`;
}

// A provider adapter that throws still yields a status, never a raw error or upstream body.
async function settleProvider(load, unavailableStatus) {
  try {
    return await load();
  } catch {
    return { objects: [], status: unavailableStatus(), warnings: ["A tracking source is unavailable; no positions inferred."], truncated: false };
  }
}

const unavailable = (status) => () => ({ ...status, status: "provider-unavailable", ok: false });

function splitBbox(bbox) {
  if (!bbox?.antimeridian) return [bbox];
  return [
    { ...bbox, west: bbox.west, east: 180, antimeridian: false },
    { ...bbox, west: -180, east: bbox.east, antimeridian: false },
  ];
}

async function loadObjects(type, bbox, now) {
  const key = cacheKey(type, bbox);
  const cached = CACHE.get(key);
  if (cached && now - cached.generatedAt < CACHE_TTL_MS) return { ...cached, cached: true };
  return coordinateRequest(key,()=>loadUncached(type,bbox,LOAD_LIMIT,now,key),()=>({objects:[],providerStatus:{opensky:{...openskyStatus(),status:'rate-limited'},'global-fishing-watch':{...gfwStatus(),status:'rate-limited'}},warnings:['Shared tracking request budget exhausted; retry after one minute.'],truncated:false,generatedAt:now}));
}

async function loadUncached(type,bbox,limit,now,key) {
  const parts = splitBbox(bbox);
  const statuses = {};
  const warnings = [];
  let objects = [];
  let truncated = false;
  if (type === "aircraft" || type === "all") {
    for (const part of parts) {
      const publicResult = await settleProvider(()=>fetchAdsbLolAircraft({bbox:part,limit,now}), unavailable(adsbLolStatus('Aircraft source unavailable or rejected.')));
      objects = objects.concat(publicResult.objects || []); statuses['adsb-lol'] = publicResult.status; warnings.push(...(publicResult.warnings || [])); truncated ||= Boolean(publicResult.truncated);
      const result = await settleProvider(() => fetchOpenSkyAircraft({ bbox: part, limit, now }), unavailable(openskyStatus("OpenSky is unavailable; no positions inferred.")));
      objects = objects.concat(result.objects || []);
      statuses.opensky = result.status || openskyStatus();
      warnings.push(...(result.warnings || []));
      truncated = truncated || Boolean(result.truncated);
    }
  }
  if (type === "vessel" || type === "all") {
    const publicResult = await settleProvider(()=>fetchDigitrafficVessels({bbox,limit,now}), unavailable(digitrafficStatus('AIS source unavailable or rejected; no positions inferred.')));
    objects = objects.concat(publicResult.objects || []); statuses['digitraffic-ais'] = publicResult.status; warnings.push(...(publicResult.warnings || [])); truncated ||= Boolean(publicResult.truncated);
    const result = await settleProvider(() => fetchGfwVessels({ bbox, limit, now }), unavailable(gfwStatus("Global Fishing Watch is unavailable; no positions inferred.")));
    objects = objects.concat(result.objects || []);
    statuses["global-fishing-watch"] = result.status || gfwStatus();
    statuses.aishub = aishubStatus();
    warnings.push(...(result.warnings || []));
    truncated = truncated || Boolean(result.truncated);
  }
  objects = objects.slice(0, limit).map(movingObjectPublicView);
  const payload = { objects, providerStatus: statuses, warnings, truncated, generatedAt: now };
  CACHE.set(key, payload);
  while(CACHE.size>128)CACHE.delete(CACHE.keys().next().value);
  return payload;
}

export default async (request) => {
  return withPublicApiGuard(request, async () => {
    const url = new URL(request.url);
    const type = url.searchParams.get("type") || "all";
    if (!["all", "aircraft", "vessel"].includes(type)) {
      return jsonResponse({ objects: [] }, { status: 400, warnings: ["Unsupported moving-object type."] });
    }
    const bboxValidation = validateBbox(url.searchParams.get("bbox"));
    if (!bboxValidation.valid) {
      return jsonResponse({
        objects: [],
        providerStatus: {
          'digitraffic-ais': digitrafficStatus('Viewport required before regional AIS requests run.','viewport-required'),
          'adsb-lol': adsbLolStatus('Viewport required before aircraft requests run.','viewport-required'),
          opensky: openskyStatus("Viewport required before aircraft requests run."),
          "global-fishing-watch": gfwStatus("Viewport required before vessel requests run."),
          aishub: aishubStatus(),
        },
        viewport: null,
        truncated: false,
        nextRefreshAfterMs: 30000,
      }, { status: 400, warnings: [bboxValidation.error], cacheControl: "no-store" });
    }
    const limit = clampMovingObjectLimit(url.searchParams.get("limit"), 500);
    const now = Date.now();
    const result = await loadObjects(type, bboxValidation.bbox, now);
    const objects = result.objects.slice(0, limit);
    const statuses = Object.values(result.providerStatus || {});
    // Every attempted provider failed: a gateway error, still the same JSON envelope.
    const allFailed = !statuses.some((status) => status?.ok) && statuses.some((status) => status?.status === "provider-unavailable");
    return jsonResponse({
      data: objects,
      generatedAt: result.generatedAt,
      providerStatus: result.providerStatus,
      viewport: bboxValidation.bbox,
      truncated: result.truncated || result.objects.length > limit || objects.length >= limit,
      nextRefreshAfterMs: 30000,
      requestId: crypto.randomUUID(),
    }, {
      status: allFailed ? 502 : 200,
      sourceStatus: result.providerStatus,
      warnings: result.warnings,
      errors: allFailed ? ["No tracking provider answered for this viewport. Retry after the refresh interval."] : [],
      cacheControl: allFailed ? "no-store" : "public, max-age=10, s-maxage=20",
    });
  });
};
