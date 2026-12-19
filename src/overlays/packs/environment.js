// Environment overlays: aurora, tsunami messages, river flooding, ocean buoys, air quality (Canada) and sea ice.
// Aurora, river gauges and AQHI are fetched straight from CORS services; tsunami messages and buoys come through the
// same-origin /api/live-desk?kind=environment route because their publishers send no CORS header.
// Importing this file loads nothing. See docs/ENVIRONMENT_LAYERS.md for sources, licences and rejected sources.
import { safeSourceUrl } from '../../sources/source-url.js';
import { outlineCells } from '../cells.js';
import { LICENSES } from './_snapshot.js';

// connect-src hosts for the direct fetches. The proxy routes use the page's own origin.
export const ENVIRONMENT_HOSTS = Object.freeze(['https://services.swpc.noaa.gov', 'https://mapservices.weather.noaa.gov', 'https://api.weather.gc.ca']);
// img-src host for the sea-ice tiles.
export const ENVIRONMENT_IMAGE_HOSTS = Object.freeze(['https://gibs.earthdata.nasa.gov']);

const SWPC = 'https://services.swpc.noaa.gov/';
const GAUGES = 'https://mapservices.weather.noaa.gov/eventdriven/rest/services/water/riv_gauges/MapServer/0/query';
const AQHI = 'https://api.weather.gc.ca/collections/aqhi-observations-realtime/items?f=json&latest=true&limit=500';
const PROXY = '/api/live-desk';
const AURORA_BANDS = Object.freeze([10, 20, 30, 50, 70, 90]);
const NOAA_SOURCE = (name, url, attribution) => ({ name, url, ...LICENSES.nws, attribution });

async function getJson(url, signal) {
  const response = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`${url.startsWith('/') ? 'Live Map server' : new URL(url).host} returned HTTP ${response.status}`);
  return response.json();
}

// asOf is the data's own date: the newest observation or issue time among the features, empty when there is none.
// The fetch time is kept apart under fetchedAt, so a stale source never looks current.
const newestTime = (features) => features.reduce((newest, f) => { const at = Date.parse(f.properties?.observedAt ?? ''); return Number.isFinite(at) && at > newest ? at : newest; }, -Infinity);
const collection = (features) => ({ type: 'FeatureCollection', asOf: Number.isFinite(newestTime(features)) ? new Date(newestTime(features)).toISOString() : '', fetchedAt: new Date().toISOString(), features });
const point = (lon, lat, properties) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties });
const isoOrUndefined = (value) => {
  const time = Date.parse(value ?? '');
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
};
const safeHostUrl = (value, host, fallback) => {
  const clean = safeSourceUrl(value);
  if (!clean) return fallback;
  const parsed = new URL(clean);
  return parsed.protocol === 'https:' && parsed.hostname === host && !parsed.port ? parsed.href : fallback;
};
// NWPS stamps are "YYYY-MM-DD HH:MM:SS" in UTC with no zone marker.
const utcStamp = (value) => (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value ?? '') ? isoOrUndefined(`${value.replace(' ', 'T')}Z`) : isoOrUndefined(value));

// One shape per chance band. Higher bands sit on top of lower ones, so a higher chance looks stronger.
export function auroraFeatures(body, kpText) {
  const observedAt = isoOrUndefined(body?.['Observation Time']);
  const forecastAt = isoOrUndefined(body?.['Forecast Time']);
  const cells = (Array.isArray(body?.coordinates) ? body.coordinates : [])
    .filter((row) => Array.isArray(row) && Number.isInteger(row[0]) && Number.isInteger(row[1]) && row[0] >= 0 && row[0] < 360 && Math.abs(row[1]) <= 90 && row[2] >= AURORA_BANDS[0])
    .map(([lon, lat, percent]) => [lon >= 180 ? lon - 360 : lon, lat, percent]);
  return AURORA_BANDS.flatMap((percent) => outlineCells(cells.filter((cell) => cell[2] >= percent)).map((coordinates, index) => ({
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates },
    properties: {
      id: `swpc-aurora-${percent}-${index}`, name: `Aurora chance ${percent}% or more`, type: 'aurora forecast (model output)',
      status: kpText, observedAt, sourceUrl: 'https://www.swpc.noaa.gov/products/aurora-30-minute-forecast',
      ...(forecastAt ? { operator: `Model valid ${forecastAt}` } : {}),
    },
  })));
}

export function kpLabel(body) {
  const rows = Array.isArray(body) ? body : [];
  const last = rows[rows.length - 1];
  if (!last) return undefined;
  const [time, kp] = Array.isArray(last) ? last : [last.time_tag, last.Kp ?? last.kp_index];
  const value = Number(kp);
  const at = isoOrUndefined(time ? `${String(time).replace(' ', 'T')}${/Z|[+-]\d\d:?\d\d$/.test(String(time)) ? '' : 'Z'}` : '');
  return Number.isFinite(value) && at ? `Kp ${value} at ${at.slice(0, 16).replace('T', ' ')} UTC` : undefined;
}

// A gauge keeps its last stage after it stops reporting, so a reading older than this, or with no time, is not drawn.
const GAUGE_STALE_MS = 6 * 3_600_000;

export function gaugeFeatures(body, now = Date.now()) {
  const features = [];
  for (const feature of body?.features ?? []) {
    const p = feature?.properties ?? {};
    const [lon, lat] = feature?.geometry?.coordinates ?? [];
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || !p.gaugelid || !['minor', 'moderate', 'major'].includes(String(p.status).toLowerCase())) continue;
    const stage = Number(p.observed);
    const observedAt = utcStamp(p.obstime);
    if (!observedAt || now - Date.parse(observedAt) > GAUGE_STALE_MS) continue;
    const observed = p.observed !== null && p.observed !== '' && Number.isFinite(stage) && stage > -999 ? `${stage} ${p.units ?? ''}`.trim() : null;
    features.push(point(lon, lat, {
      id: `nwps-gauge-${p.gaugelid}`.toLowerCase(), name: [p.location, p.waterbody].filter(Boolean).join(', ') || p.gaugelid,
      type: `river gauge, ${String(p.status).toLowerCase()} flooding${observed ? `, ${observed}` : ''}`, country: 'US', status: String(p.status).toLowerCase(),
      observedAt, sourceUrl: safeHostUrl(p.url, 'water.noaa.gov', 'https://water.noaa.gov/'),
    }));
  }
  return features;
}

const AQHI_BAND = (value) => (value >= 11 ? 'very high' : value >= 7 ? 'high' : value >= 4 ? 'moderate' : 'low');

// A station that stopped reporting keeps its last value in the "latest" list, so readings more than 6 hours older than
// now are dropped rather than shown as current. The observation time stays on each feature.
const AQHI_STALE_MS = 6 * 3_600_000;

export function aqhiFeatures(body, now = Date.now()) {
  const features = [];
  for (const feature of body?.features ?? []) {
    const p = feature?.properties ?? {};
    const [lon, lat] = feature?.geometry?.coordinates ?? [];
    const rawAqhi = p.aqhi;
    if (typeof rawAqhi !== 'number' && (typeof rawAqhi !== 'string' || rawAqhi.trim() === '')) continue;
    const value = Number(rawAqhi);
    const seen = Date.parse(p.observation_datetime ?? '');
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || !Number.isFinite(value) || value < 0) continue;
    if (!Number.isFinite(seen) || now - seen > AQHI_STALE_MS) continue;
    features.push(point(lon, lat, {
      id: `eccc-aqhi-${feature.id ?? p.location_id ?? `${lat}-${lon}`}`, name: p.location_name_en || 'Air quality station',
      type: `AQHI ${value}, ${AQHI_BAND(value)} risk`, country: 'CA', status: AQHI_BAND(value), observedAt: isoOrUndefined(p.observation_datetime),
      sourceUrl: 'https://weather.gc.ca/airquality/pages/index_e.html',
    }));
  }
  return features;
}

// The warning centers keep their last message in the feed for weeks. Only messages from the last 7 days are drawn.
const TSUNAMI_MAX_AGE_MS = 7 * 86_400_000;

export function tsunamiFeatures(body, now = Date.now()) {
  return (body?.items ?? []).filter((item) => now - Date.parse(item?.issuedAt ?? '') <= TSUNAMI_MAX_AGE_MS && Number.isFinite(item?.lat) && Number.isFinite(item?.lon) && item.id).map((item) => point(item.lon, item.lat, {
    id: `tsunami-${item.id}`, name: item.name, type: `tsunami message, ${String(item.category).toLowerCase()}${item.magnitude ? `, ${item.magnitude}` : ''}`,
    operator: 'NWS Tsunami Warning Center', status: item.category, observedAt: isoOrUndefined(item.issuedAt),
    sourceUrl: safeHostUrl(item.bulletinUrl, 'www.tsunami.gov', 'https://www.tsunami.gov/'),
  }));
}

export function buoyFeatures(body) {
  const round = (value, unit) => (Number.isFinite(value) ? `${Math.round(value * 10) / 10} ${unit}` : null);
  return (body?.items ?? []).filter((item) => Number.isFinite(item?.lat) && Number.isFinite(item?.lon) && item.id).map((item) => {
    const readings = [round(item.waveHeightM, 'm waves'), round(item.windMs, 'm/s wind'), round(item.waterC, 'C water')].filter(Boolean);
    return point(item.lon, item.lat, {
      id: `ndbc-${item.id}`.toLowerCase(), name: item.name || `Station ${item.id}`, type: ['ocean observation', ...readings].join(', '),
      operator: 'NOAA National Data Buoy Center', status: round(item.pressureHpa, 'hPa') ?? undefined, observedAt: isoOrUndefined(item.observedAt),
      sourceUrl: `https://www.ndbc.noaa.gov/station_page.php?station=${encodeURIComponent(item.id)}`,
    });
  });
}

export const ENVIRONMENT_PACK = [
  {
    id: 'environment-aurora', group: 'Environment', name: 'Aurora forecast (NOAA SWPC)', kind: 'area', color: '#4ade80', icon: 'area', minZoom: 0, static: true,
    coverage: 'Global, northern and southern auroral ovals. Model forecast for the next ~30 minutes, not an observation; chances under 10% are not drawn. Cloud and daylight are not considered.',
    asOf: 'live', sensitivity: 'normal', source: NOAA_SOURCE('NOAA Space Weather Prediction Center, OVATION model', 'https://www.swpc.noaa.gov/products/aurora-30-minute-forecast', 'NOAA Space Weather Prediction Center. Model output, not for safety decisions.'),
    async load({ signal } = {}) {
      const [body, kp] = await Promise.all([getJson(`${SWPC}json/ovation_aurora_latest.json`, signal), getJson(`${SWPC}products/noaa-planetary-k-index.json`, signal).catch(() => null)]);
      return collection(auroraFeatures(body, kpLabel(kp)));
    },
  },
  {
    id: 'environment-tsunami', group: 'Environment', name: 'Tsunami messages (NWS)', kind: 'point', color: '#38bdf8', icon: 'warning', minZoom: 0, static: true,
    coverage: 'Messages from the last 7 days from the Pacific (PTWC) and National (NTWC) tsunami warning centers, at the earthquake epicentre. Often an Information message that says no threat. Empty means no recent message, not that all is safe.',
    asOf: 'live', sensitivity: 'normal', source: NOAA_SOURCE('NOAA/NWS Tsunami Warning Centers', 'https://www.tsunami.gov/', 'NOAA National Weather Service Tsunami Warning Centers. Follow official local alerts.'),
    async load({ signal } = {}) {
      return collection(tsunamiFeatures(await getJson(`${PROXY}?kind=environment&source=tsunami`, signal)));
    },
  },
  {
    id: 'environment-river-flood', group: 'Environment', name: 'River gauges in flood (NOAA NWPS, US)', kind: 'point', color: '#3b82f6', icon: 'dot', minZoom: 0, static: true,
    coverage: 'United States river gauges whose latest observation is at minor, moderate or major flood stage. Empty means none in flood. Gauge stage only, not an inundation map.',
    asOf: 'live', sensitivity: 'normal', source: NOAA_SOURCE('NOAA National Water Prediction Service, river gauges', 'https://water.noaa.gov/', 'NOAA National Weather Service, National Water Prediction Service. Not for emergency decisions.'),
    async load({ signal } = {}) {
      const params = new URLSearchParams({ where: "status IN ('minor','moderate','major')", outFields: 'gaugelid,status,location,waterbody,state,obstime,url,units,observed', outSR: '4326', returnGeometry: 'true', f: 'geojson', resultRecordCount: '2000' });
      return collection(gaugeFeatures(await getJson(`${GAUGES}?${params}`, signal)));
    },
  },
  {
    id: 'environment-buoys', group: 'Environment', name: 'Ocean buoys and stations (NDBC)', kind: 'point', color: '#06b6d4', icon: 'dot', minZoom: 0, static: true,
    coverage: 'Worldwide, mostly US coasts, Great Lakes and the tropical Pacific. Latest hourly observation per station; stations that report nothing are left out.',
    asOf: 'live', sensitivity: 'normal', source: NOAA_SOURCE('NOAA National Data Buoy Center', 'https://www.ndbc.noaa.gov/', 'NOAA National Data Buoy Center. Observations are unreviewed and not for navigation.'),
    async load({ signal } = {}) {
      return collection(buoyFeatures(await getJson(`${PROXY}?kind=environment&source=buoys`, signal)));
    },
  },
  {
    id: 'environment-aqhi-canada', group: 'Environment', name: 'Air quality index (Canada AQHI)', kind: 'point', color: '#f59e0b', icon: 'dot', minZoom: 0, static: true,
    coverage: 'Canada only (about 120 stations). Latest hourly Air Quality Health Index. No open no-key source with worldwide coverage was found.',
    asOf: 'live', sensitivity: 'normal',
    source: { name: 'Environment and Climate Change Canada, AQHI observations', url: 'https://eccc-msc.github.io/open-data/msc-data/aqhi/readme_en/', license: 'ECCC Data Server End-use Licence', licenseUrl: 'https://eccc-msc.github.io/open-data/licence/readme_en/', attribution: 'Contains information licenced under the Data Server End-use Licence of Environment and Climate Change Canada.' },
    async load({ signal } = {}) {
      return collection(aqhiFeatures(await getJson(AQHI, signal)));
    },
  },
  {
    id: 'environment-sea-ice', group: 'Environment', name: 'Sea ice concentration (NASA GIBS)', kind: 'raster', color: '#e0f2fe', icon: 'area', minZoom: 0, static: true,
    coverage: 'Global ocean, daily analysis (GHRSST MUR 0.25 degree). The newest tiles are about two days old. Satellite-derived and coarse near coasts.',
    asOf: 'daily', sensitivity: 'normal',
    tiles: { url: 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/GHRSST_L4_MUR25_Sea_Ice_Concentration/default/default/GoogleMapsCompatible_Level6/{z}/{y}/{x}.png', maxNativeZoom: 6, tileSize: 256 },
    source: { name: 'NASA GIBS, GHRSST MUR 0.25 sea ice concentration', url: 'https://nasa-gibs.github.io/gibs-api-docs/', license: 'NASA open data policy', licenseUrl: 'https://www.earthdata.nasa.gov/engage/open-data-services-software-policies/data-use-policy', attribution: 'Imagery from NASA GIBS / Worldview, NASA ESDIS. GHRSST MUR analysis, JPL.' },
  },
];

export default ENVIRONMENT_PACK;
