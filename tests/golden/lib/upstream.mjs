// Hermetic upstream for golden-path tests.
// Replaces globalThis.fetch for every non-loopback URL. Loopback requests (the
// local site server) pass through. Unrouted hosts get a 503 and are recorded,
// so a test can assert which upstreams were (or were not) contacted.

/** @typedef {(url: URL, init: RequestInit | undefined) => Response | Promise<Response> | undefined} Route */
/** @typedef {{ host: string, url: string }} UpstreamCall */

const realFetch = globalThis.fetch;
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** One recent reviewed Japan earthquake, shaped like the USGS GeoJSON feed. */
export function usgsQuake(now = Date.now(), overrides = {}) {
  return {
    type: "FeatureCollection",
    features: [{
      id: "golden-quake-1",
      type: "Feature",
      geometry: { type: "Point", coordinates: [140.1, 35.6, 10] },
      properties: {
        mag: 6.2,
        title: "M 6.2 - Golden fixture, Japan",
        place: "Golden fixture, Japan",
        time: now - 60_000,
        updated: now - 30_000,
        status: "reviewed",
        url: "https://earthquake.usgs.gov/earthquakes/eventpage/golden-quake-1",
        ...overrides,
      },
    }],
  };
}

/** Default routes: USGS returns one quake; EONET and NWS return empty; all else 503. */
export function defaultRoutes(now = Date.now()) {
  /** @type {Route[]} */
  return [
    (url) => (url.hostname === "earthquake.usgs.gov" ? Response.json(usgsQuake(now)) : undefined),
    (url) => (url.hostname === "eonet.gsfc.nasa.gov" ? Response.json({ events: [] }) : undefined),
    (url) => (url.hostname === "api.weather.gov" ? Response.json({ features: [] }) : undefined),
  ];
}

/**
 * @param {Route[]} [routes]
 * @returns {{ calls: UpstreamCall[], restore: () => void }}
 */
export function installUpstream(routes = defaultRoutes()) {
  /** @type {UpstreamCall[]} */
  const calls = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (LOOPBACK.has(url.hostname)) return realFetch(input, init);
    calls.push({ host: url.hostname, url: url.href });
    for (const route of routes) {
      const response = await route(url, init);
      if (response) return response;
    }
    return new Response("golden upstream: not routed", { status: 503 });
  };
  return { calls, restore: () => { globalThis.fetch = realFetch; } };
}
