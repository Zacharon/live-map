/**
 * Governed resource catalog for collection planning. Extends the master source
 * registry. Upstream directory "live" never enables a Live Map provider.
 */

import { sourceById } from "../sources/master-source-registry.js";

function overlay(id, extra) {
  const source = sourceById(id) || {};
  return {
    id,
    name: source.name || id,
    resourceKind: extra.resourceKind || "data-provider",
    tdrmFlags: [],
    upstreamStatus: null,
    implementationStatus: source.status || "planned",
    // No entry switches this on. Upstream "live" never enables a Live Map provider.
    automationEnabled: false,
    sourceUrl: source.sourceUrl,
    watchRelevance: extra.watchRelevance,
  };
}

const LINK_ONLY = { implementationStatus: "link-only", automationEnabled: false };
const DIRECTORY_ENTRIES = [
  {
    ...LINK_ONLY,
    id: "osint-framework-directory",
    name: "OSINT Framework (upstream directory)",
    resourceKind: "directory",
    tdrmFlags: ["T", "D", "R", "M"],
    upstreamStatus: "live",
    sourceUrl: "https://osintframework.com/",
    watchRelevance: ["planning", "verification"],
  },
  {
    ...LINK_ONLY,
    id: "invid-verification",
    name: "InVID verification toolkit (method)",
    resourceKind: "verification-method",
    tdrmFlags: ["T"],
    upstreamStatus: "listed",
    sourceUrl: "https://www.invid-project.eu/",
    watchRelevance: ["verification"],
  },
  {
    ...LINK_ONLY,
    id: "internet-archive-wayback",
    name: "Internet Archive Wayback Machine",
    resourceKind: "verification-method",
    tdrmFlags: ["R"],
    upstreamStatus: "live",
    sourceUrl: "https://web.archive.org/",
    watchRelevance: ["archives", "verification"],
  },
];

const REGISTRY_OVERLAYS = [
  overlay("usgs-earthquake-geojson", { watchRelevance: ["weather", "disasters"] }),
  overlay("nasa-eonet", { watchRelevance: ["weather", "disasters"] }),
  overlay("nws-alerts-api", { watchRelevance: ["weather", "disasters"] }),
  overlay("gdacs-alerts", { watchRelevance: ["weather", "disasters"] }),
  overlay("reliefweb-api", { watchRelevance: ["humanitarian", "official-notices"] }),
  overlay("imf-portwatch", {
    watchRelevance: ["maritime", "throughput"],
  }),
  overlay("world-bank-shipping-density", {
    watchRelevance: ["maritime"],
  }),
  overlay("noaa-gfs-nomads", { watchRelevance: ["weather"] }),
  overlay("us-marad-advisories", { watchRelevance: ["maritime", "official-notices"] }),
  overlay("eia-open-data", { watchRelevance: ["commodity-supply-chain"] }),
  overlay("internet-archive-cdx", { watchRelevance: ["archives", "verification"], resourceKind: "verification-method" }),
  overlay("celestrak-omm", { watchRelevance: ["orbital"] }),
];

export function resourceCatalog() {
  const byId = new Map();
  for (const entry of [...REGISTRY_OVERLAYS, ...DIRECTORY_ENTRIES]) {
    if (!byId.has(entry.id)) byId.set(entry.id, entry);
  }
  return [...byId.values()];
}

export function resourceById(id) {
  return resourceCatalog().find((entry) => entry.id === id) || null;
}

export function supportingResourcesForWatch({ domain = "maritime", questionKind = "chokepoint-operating" } = {}) {
  const wanted = questionKind === "chokepoint-operating"
    ? ["maritime", "official-notices", "weather", "archives", "verification", "throughput"]
    : [domain];
  return resourceCatalog().filter((entry) => entry.watchRelevance.some((tag) => wanted.includes(tag)));
}
