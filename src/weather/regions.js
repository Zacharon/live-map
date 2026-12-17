// Radar outside the contiguous US: single NEXRAD sites in Alaska, Hawaii, Puerto Rico and Guam
// (IEM RIDGE tiles, one exact scan time per site) and the Canadian radar network (MSC GeoMet WMS).
// Each site and network has its own scan times, so the timeline here is 10-minute slots and every
// site shows its newest scan at or before the slot, never one from after it.

const IEM_TILE = "https://mesonet.agron.iastate.edu/c/tile.py/1.0.0/ridge::{site}-N0B-{stamp}/{z}/{x}/{y}.png";
const GEOMET = "https://geo.weather.gc.ca/geomet";
// Level III base reflectivity reaches about 460 km (248 nmi) from the radar.
export const SITE_RANGE_KM = 460;
export const SLOT_MS = 10 * 60_000;
export const SLOT_COUNT = 13; // two hours
export const MAX_SCAN_LAG_MS = 10 * 60_000;

// Site positions from IEM's NEXRAD network table (mesonet.agron.iastate.edu/geojson/network/NEXRAD.geojson), checked 2026-12-17.
const site = (id, name, lat, lon) => Object.freeze({ id, name, lat, lon });
export const RADAR_REGIONS = Object.freeze([
  Object.freeze({ id: "alaska", name: "Alaska", kind: "nexrad", sites: Object.freeze([site("ABC", "Bethel", 60.78, -161.87), site("ACG", "Biorka Island", 56.85, -135.52), site("AEC", "Nome", 64.5, -165.28), site("AHG", "Kenai", 60.72, -151.35), site("AIH", "Middleton Island", 59.45, -146.3), site("AKC", "King Salmon", 58.67, -156.62), site("APD", "Pedro Dome", 65.03, -147.5)]) }),
  Object.freeze({ id: "hawaii", name: "Hawaii", kind: "nexrad", sites: Object.freeze([site("HKI", "Kauai", 21.88, -159.55), site("HKM", "Kohala", 20.12, -155.77), site("HMO", "Molokai", 21.12, -157.17), site("HWA", "South Shore", 19.08, -155.57)]) }),
  Object.freeze({ id: "puertorico", name: "Puerto Rico", kind: "nexrad", sites: Object.freeze([site("JUA", "San Juan", 18.1, -66.07)]) }),
  Object.freeze({ id: "guam", name: "Guam", kind: "nexrad", sites: Object.freeze([site("GUA", "Andersen AFB", 13.45, 144.8)]) }),
  Object.freeze({ id: "canada", name: "Canada", kind: "wms", layer: "RADAR_1KM_RRAI", style: "RADARURPPRECIPR", stepMs: 6 * 60_000,
    // The national network's rough extent. Where no radar reaches, GeoMet draws nothing.
    bounds: Object.freeze({ south: 41.5, west: -141, north: 70, east: -52 }),
    legend: `${GEOMET}?version=1.3.0&service=WMS&request=GetLegendGraphic&sld_version=1.1.0&layer=RADAR_1KM_RRAI&format=image/png&STYLE=RADARURPPRECIPR` }),
]);

export const REGION_SOURCES = Object.freeze({
  nexrad: { publisher: "NOAA NWS NEXRAD single-site base reflectivity (N0B) via Iowa Environmental Mesonet", url: "https://mesonet.agron.iastate.edu/ogc/", license: "Public domain (IEM disclaimer); attribution to IEM appreciated", licenseUrl: "https://mesonet.agron.iastate.edu/disclaimer.php", attribution: "Radar: NWS NEXRAD via Iowa Environmental Mesonet" },
  wms: { publisher: "Environment and Climate Change Canada, MSC GeoMet radar (1 km rain rate)", url: "https://eccc-msc.github.io/open-data/msc-geomet/readme_en/", license: "Environment and Climate Change Canada Data Servers End-use Licence (commercial use allowed with attribution)", licenseUrl: "https://eccc-msc.github.io/open-data/licence/readme_en/", attribution: "Data Source: Environment and Climate Change Canada" },
});

export function radarRegion(id) {
  return RADAR_REGIONS.find((r) => r.id === id) || null;
}

/** Bounding box of a site's range, widened for longitude by latitude. */
export function siteBounds(s, rangeKm = SITE_RANGE_KM) {
  const dLat = rangeKm / 111.2;
  const dLon = dLat / Math.max(0.2, Math.cos((s.lat * Math.PI) / 180));
  return { south: s.lat - dLat, north: Math.min(85, s.lat + dLat), west: s.lon - dLon, east: s.lon + dLon };
}

/** Ten-minute slots ending at the latest whole slot at or before now. */
export function regionSlots(now, count = SLOT_COUNT, step = SLOT_MS) {
  const last = Math.floor(now / step) * step;
  return Array.from({ length: count }, (_, i) => last - (count - 1 - i) * step);
}

/** Newest scan at or before the slot and no older than maxLag; null if there is none. */
export function scanAtOrBefore(scans, slot, maxLag = MAX_SCAN_LAG_MS) {
  let best = null;
  for (const t of scans) if (t <= slot && slot - t <= maxLag && (best == null || t > best)) best = t;
  return best;
}

const stamp = (ms) => new Date(ms).toISOString().slice(0, 16).replace(/[-T:]/g, "");

export function siteTileUrl(siteId, ms) {
  return IEM_TILE.replace("{site}", siteId).replace("{stamp}", stamp(ms));
}

/** GeoMet WMS GetMap as a Cesium URL template (Web Mercator bbox tags). */
export function geometTemplate(region, ms) {
  const time = new Date(ms).toISOString().replace(".000Z", "Z");
  return `${GEOMET}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=${region.layer}&STYLES=${region.style}&CRS=EPSG:3857&BBOX={westProjected},{southProjected},{eastProjected},{northProjected}&WIDTH=256&HEIGHT=256&FORMAT=image/png&TRANSPARENT=TRUE&TIME=${time}`;
}

/**
 * Members of the regional group for a set of loaded regions. Each member knows its own scan for a slot.
 * @param {Array<{region, sites?: Array<{id, scans:number[]}>, frames?: number[]}>} loaded
 */
export function regionMembers(loaded) {
  const members = [];
  for (const entry of loaded) {
    const region = entry.region;
    if (region.kind === "wms") {
      members.push({ key: region.id, region, label: region.name, bounds: region.bounds, scanFor: (slot) => scanAtOrBefore(entry.frames || [], slot, region.stepMs) });
      continue;
    }
    for (const s of region.sites) {
      const scans = entry.sites?.find((x) => x.id === s.id)?.scans || [];
      members.push({ key: s.id, region, site: s, label: `${region.name}, ${s.name} (${s.id})`, bounds: siteBounds(s), scanFor: (slot) => scanAtOrBefore(scans, slot) });
    }
  }
  return members;
}
