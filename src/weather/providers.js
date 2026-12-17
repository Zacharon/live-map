// Weather providers. Every URL here was checked with a real request on 2026-12-16 (see docs/WEATHER.md).
// Tiles load directly in the browser (img-src). Frame lists, wind and alerts go through /api/weather.

export const WEATHER_API_PATH = "/api/weather";

export const RADAR = Object.freeze({
  id: "radar",
  name: "NEXRAD base reflectivity composite (N0Q)",
  publisher: "Iowa Environmental Mesonet, Iowa State University",
  source: "NOAA NWS NEXRAD via IEM",
  sourceUrl: "https://mesonet.agron.iastate.edu/docs/nexrad_mosaic/",
  license: "Public domain (IEM disclaimer); attribution to IEM appreciated",
  licenseUrl: "https://mesonet.agron.iastate.edu/disclaimer.php",
  attribution: "Radar: NWS NEXRAD composite via Iowa Environmental Mesonet",
  // /c/ is IEM's long-cache tile path for fixed timestamps.
  tileTemplate: "https://mesonet.agron.iastate.edu/c/tile.py/1.0.0/ridge::USCOMP-N0Q-{stamp}/{z}/{x}/{y}.png",
  maxNativeZoom: 10,
  stepMs: 5 * 60_000,
  staleAfterMs: 20 * 60_000,
  units: "dBZ",
  // From IEM's n0q_0.wld world file: origin -126, 50; 0.005 deg pixels; 12200 x 5400.
  coverage: { south: 23, west: -126, north: 50, east: -65, label: "Contiguous United States only. Outside the outlined box there is no radar coverage, which is not the same as no rain." },
});

export const RADAR_LEGEND = Object.freeze([
  // Colours read from IEM's published N0Q ramp (docs/nexrad_mosaic/n0q_ramp.png, index = (dBZ + 32) * 2).
  [5, "#6678a8"], [10, "#4260a1"], [15, "#5daccf"], [20, "#4ad68f"], [25, "#0fb613"], [30, "#0b870f"], [35, "#095d09"],
  [40, "#ead204"], [45, "#ffb000"], [50, "#ff0000"], [55, "#b00000"], [60, "#fff5ff"], [65, "#fc6afd"], [70, "#ab00fc"], [75, "#05ecf0"],
]);

const GIBS = "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best";
const GIBS_LICENSE = Object.freeze({
  publisher: "NASA Global Imagery Browse Services (GIBS), ESDIS",
  license: "NASA open data, no restrictions; acknowledgement requested",
  licenseUrl: "https://nasa-gibs.github.io/gibs-api-docs/access-basics/",
});

function gibs(id, extra) {
  return Object.freeze({
    id,
    ...GIBS_LICENSE,
    sourceUrl: `https://worldview.earthdata.nasa.gov/?l=${id}`,
    attribution: "Imagery: NASA GIBS, part of NASA ESDIS",
    tileTemplate: `${GIBS}/${id}/default/{time}/${extra.matrixSet}/{z}/{y}/{x}.${extra.format}`,
    ...extra,
  });
}

/** Satellite and precipitation products. `period` is the provider's own time step. */
export const SATELLITE_PRODUCTS = Object.freeze([
  gibs("GOES-East_ABI_Band13_Clean_Infrared", { name: "Infrared clouds, GOES-East (10.3 µm)", kind: "infrared", matrixSet: "GoogleMapsCompatible_Level6", maxNativeZoom: 6, format: "png", period: "PT10M", windowHours: 3, staleAfterMs: 90 * 60_000, coverage: "Americas and Atlantic, about 135°W to 15°W. Transparent elsewhere: no coverage.", legend: "https://gibs.earthdata.nasa.gov/legends/Clean_Longwave_Infrared_Window_Band_H.png", units: "brightness temperature (K)" }),
  gibs("GOES-West_ABI_Band13_Clean_Infrared", { name: "Infrared clouds, GOES-West (10.3 µm)", kind: "infrared", matrixSet: "GoogleMapsCompatible_Level6", maxNativeZoom: 6, format: "png", period: "PT10M", windowHours: 3, staleAfterMs: 90 * 60_000, coverage: "Eastern Pacific and western Americas, about 165°E to 75°W. Transparent elsewhere: no coverage.", legend: "https://gibs.earthdata.nasa.gov/legends/Clean_Longwave_Infrared_Window_Band_H.png", units: "brightness temperature (K)" }),
  gibs("Himawari_AHI_Band13_Clean_Infrared", { name: "Infrared clouds, Himawari (10.3 µm)", kind: "infrared", matrixSet: "GoogleMapsCompatible_Level6", maxNativeZoom: 6, format: "png", period: "PT10M", windowHours: 3, staleAfterMs: 120 * 60_000, coverage: "East Asia, Australia and western Pacific, about 80°E to 160°W. Transparent elsewhere: no coverage.", legend: "https://gibs.earthdata.nasa.gov/legends/Clean_Longwave_Infrared_Window_Band_H.png", units: "brightness temperature (K)" }),
  gibs("GOES-East_ABI_GeoColor", { name: "GeoColor visible/night, GOES-East", kind: "visible", matrixSet: "GoogleMapsCompatible_Level7", maxNativeZoom: 7, format: "png", period: "PT10M", windowHours: 3, staleAfterMs: 120 * 60_000, coverage: "Americas and Atlantic. Transparent elsewhere: no coverage.", legend: null, units: "true colour by day, infrared composite by night" }),
  gibs("IMERG_Precipitation_Rate_30min", { name: "Global precipitation rate, IMERG 30-min", kind: "precipitation", matrixSet: "GoogleMapsCompatible_Level6", maxNativeZoom: 6, format: "png", period: "PT30M", windowHours: 12, staleAfterMs: 12 * 3_600_000, coverage: "Satellite estimate, about 60°N to 60°S, published several hours after the fact. Transparent means below the colour scale or outside coverage.", legend: "https://gibs.earthdata.nasa.gov/legends/GPM_Precipitation_Rate_H.png", units: "mm/h" }),
  gibs("VIIRS_NOAA20_CorrectedReflectance_TrueColor", { name: "True colour, VIIRS NOAA-20 (daily)", kind: "visible", matrixSet: "GoogleMapsCompatible_Level9", maxNativeZoom: 9, format: "jpg", period: "P1D", windowHours: 24 * 8, staleAfterMs: 3 * 86_400_000, coverage: "Global daytime swaths stitched per UTC day. Gaps between swaths and the polar night are black: no coverage.", legend: null, units: "reflectance (true colour)" }),
]);

export function satelliteProduct(id) {
  return SATELLITE_PRODUCTS.find((product) => product.id === id) || null;
}

export const WIND = Object.freeze({
  name: "GFS 10 m wind",
  publisher: "NOAA NCEP Global Forecast System",
  source: "NOAA GFS 1.0° (AWS Open Data noaa-gfs-bdp-pds, NOMADS fallback)",
  sourceUrl: "https://registry.opendata.aws/noaa-gfs-bdp-pds/",
  license: "US Government public domain (NOAA open data)",
  licenseUrl: "https://www.weather.gov/disclaimer",
  attribution: "Wind: NOAA NCEP GFS model output (not observations)",
  units: "m/s",
  staleAfterMs: 12 * 3_600_000,
});

// Speed colour ramp used by the particle renderer and the legend (m/s).
export const WIND_LEGEND = Object.freeze([[0, "#5b8fc7"], [3, "#4fb3a9"], [6, "#7cc55d"], [9, "#e3c84a"], [12, "#ec8f3a"], [16, "#d9483b"], [22, "#a3307a"], [30, "#f2e6ff"]]);

export const ALERTS = Object.freeze({
  name: "NWS active warnings with polygons",
  publisher: "NOAA National Weather Service",
  sourceUrl: "https://www.weather.gov/documentation/services-web-api",
  license: "US Government public domain",
  licenseUrl: "https://www.weather.gov/disclaimer",
  attribution: "Alerts: NOAA National Weather Service",
});

/** Hosts the browser loads tiles or legends from (img-src, and connect-src for the Cesium globe). */
export const WEATHER_TILE_HOSTS = Object.freeze(["https://mesonet.agron.iastate.edu", "https://gibs.earthdata.nasa.gov"]);

export function radarTileUrl(stamp) {
  return RADAR.tileTemplate.replace("{stamp}", stamp);
}

export function satelliteTileUrl(product, timeValue) {
  return product.tileTemplate.replace("{time}", timeValue);
}

/** GIBS TIME value: a date for daily products, a full UTC time for sub-daily ones. */
export function gibsTimeValue(product, ms) {
  const iso = new Date(ms).toISOString();
  return product.period === "P1D" ? iso.slice(0, 10) : `${iso.slice(0, 19)}Z`;
}
