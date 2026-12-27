import { normalizeMovingObject } from "../../moving-objects/schema.js";
import { createLinkedSignal } from "./fetch-timeout.js";
import { SOURCE_LIMIT_BYTES, readSourceText } from "./source-body.js";

const TOKEN_URL = "https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token";
const STATES_URL = "https://opensky-network.org/api/states/all";

// Same per-request bound as the public tracking fetch (public-tracking-fetch.js).
export const OPENSKY_FETCH_TIMEOUT_MS = 12000;
const TOKEN_LIMIT_BYTES = 64 * 1024;

let tokenCache = null;

/** The status, and the data when it is a good one. The time limit covers the body too, not only the headers. */
async function requestJson(fetchImpl, url, init, timeoutMs, limitBytes) {
  const linked = createLinkedSignal(undefined, timeoutMs);
  try {
    const response = await fetchImpl(url, { ...init, signal: linked.signal });
    return { status: response.status, data: response.ok ? JSON.parse(await readSourceText(response, "OpenSky", limitBytes)) : null };
  } finally {
    linked.clear();
  }
}

function env(name) {
  return globalThis.process?.env?.[name] || "";
}

export function openskyConfigured() {
  return String(env("OPENSKY_ENABLED")).toLowerCase() === "true" && String(env("OPENSKY_OPERATIONAL_LICENSE_CONFIRMED")).toLowerCase() === "true" && env("OPENSKY_CLIENT_ID") && env("OPENSKY_CLIENT_SECRET");
}

export function openskyStatus(reason = "OpenSky operational written license and server-side OAuth configuration are required.") {
  return {
    providerId: "opensky",
    status: "configuration-required",
    ok: false,
    message: reason,
    coverage: "Viewport bounding boxes only; never global polling.",
    delay: "Positions may be missing or delayed and coverage is receiver-dependent.",
    nextRefreshAfterMs: 30000,
  };
}

export async function openskyAccessToken(fetchImpl = fetch, now = Date.now(), { timeoutMs = OPENSKY_FETCH_TIMEOUT_MS } = {}) {
  if (!openskyConfigured()) throw new Error("OpenSky credentials are not configured");
  if (tokenCache?.accessToken && tokenCache.expiresAt > now + 30000) return tokenCache.accessToken;
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: env("OPENSKY_CLIENT_ID"),
    client_secret: env("OPENSKY_CLIENT_SECRET"),
  });
  const { status, data } = await requestJson(fetchImpl, TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  }, timeoutMs, TOKEN_LIMIT_BYTES);
  if (!data) throw new Error(`OpenSky token request returned ${status}`);
  tokenCache = {
    accessToken: data.access_token,
    expiresAt: now + Math.max(30, Number(data.expires_in || 300)) * 1000,
  };
  return tokenCache.accessToken;
}

export function normalizeOpenSkyState(row = [], now = Date.now()) {
  const [icao24, callsign, originCountry, timePosition, lastContact, longitude, latitude, baroAltitude, onGround, velocity, trueTrack, verticalRate, sensors, geoAltitude, squawk, spi, positionSource, aircraftCategory] = row;
  if(timePosition==null || !Number.isFinite(Number(timePosition)) || Number(timePosition)<=0) return {object:null,errors:['missing position timestamp']};
  const observedSeconds = Number(timePosition);
  const observedAt = observedSeconds ? observedSeconds * 1000 : now;
  return normalizeMovingObject({
    id: `aircraft:${icao24}`,
    objectType: "aircraft",
    providerId: "opensky",
    observedAt,
    lastContactAt: lastContact ? Number(lastContact)*1000 : null,
    receivedAt: now,
    latitude,
    longitude,
    altitude: geoAltitude ?? baroAltitude,
    speed: velocity,
    heading: trueTrack,
    verticalRate,
    status: onGround ? "on-ground" : "airborne",
    identifiers: { icao24, callsign: String(callsign || "").trim() },
    displayName: String(callsign || "").trim() || icao24,
    classification: aircraftCategory == null ? "unknown" : `category-${aircraftCategory}`,
    sourceName: "OpenSky Network",
    sourceUrl: "https://opensky-network.org/",
    dataAgeSeconds: Math.max(0, Math.round((now - observedAt) / 1000)),
    positionSource,
    providerMetadata: { public: { originCountry, positionSource, squawk: squawk || null, specialPurposeIndicator: Boolean(spi) }, sensors: sensors || [] },
  });
}

export async function fetchOpenSkyAircraft({ bbox, limit = 500, now = Date.now(), fetchImpl = fetch, timeoutMs = OPENSKY_FETCH_TIMEOUT_MS } = {}) {
  if (!openskyConfigured()) return { objects: [], status: openskyStatus(), warnings: ["Flight tracking is not configured."], truncated: false };
  try {
    const token = await openskyAccessToken(fetchImpl, now, { timeoutMs });
    const url = new URL(STATES_URL);
    url.searchParams.set("lamin", bbox.south);
    url.searchParams.set("lomin", bbox.west);
    url.searchParams.set("lamax", bbox.north);
    url.searchParams.set("lomax", bbox.east);
    const { status, data } = await requestJson(fetchImpl, url, { headers: { authorization: `Bearer ${token}`, accept: "application/json" } }, timeoutMs, SOURCE_LIMIT_BYTES);
    if (status === 401 || status === 429) {
      return { objects: [], status: { ...openskyStatus(`OpenSky returned ${status}; refresh is paused.`), status: status === 429 ? "rate-limited" : "authentication-required" }, warnings: ["Aircraft data is temporarily delayed."], truncated: false };
    }
    if (!data) throw new Error(`OpenSky states request returned ${status}`);
    const objects = (data.states || []).map((row) => normalizeOpenSkyState(row, now).object).filter(Boolean).slice(0, limit);
    return {
      objects,
      status: { providerId: "opensky", status: "live", ok: true, count: objects.length, coverage: "Viewport bounding box", delay: "Receiver-dependent, may be delayed.", nextRefreshAfterMs: 30000 },
      warnings: ["Coverage is receiver-dependent; some aircraft may be missing or delayed."],
      truncated: (data.states || []).length > limit,
    };
  } catch {
    // Upstream errors, timeouts and bad JSON become a status; the upstream body and error text stay server-side.
    return { objects: [], status: { ...openskyStatus("OpenSky is unavailable or did not answer in time; no positions inferred."), status: "provider-unavailable" }, warnings: ["Aircraft data from OpenSky is unavailable; missing aircraft are not evidence of no traffic."], truncated: false };
  }
}
