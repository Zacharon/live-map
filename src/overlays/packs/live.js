// Live overlays the browser fetches straight from public GeoJSON/JSON services that allow CORS and need no key.
// Hosts for connect-src: services3.arcgis.com, volcanoes.usgs.gov, mapservices.weather.noaa.gov.
import { safeSourceUrl } from '../../sources/source-url.js';
import { LICENSES, epochToIso } from './_snapshot.js';

export const LIVE_HOSTS = Object.freeze(['https://services3.arcgis.com', 'https://volcanoes.usgs.gov', 'https://mapservices.weather.noaa.gov']);
const NIFC_BASE = 'https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/';
const NHC_BASE = 'https://mapservices.weather.noaa.gov/tropical/rest/services/tropical/NHC_tropical_weather/MapServer/';
const VOLCANO_BASE = 'https://volcanoes.usgs.gov/hans-public/api/volcano/';
const NIFC_SOURCE = {
  name: 'NIFC WFIGS (National Interagency Fire Center)', url: 'https://data-nifc.opendata.arcgis.com/', license: 'US government data, no warranty',
  licenseUrl: 'https://data-nifc.opendata.arcgis.com/', attribution: 'National Interagency Fire Center, WFIGS. Not a legal document; may change.',
};
// First layer ids of the forecast tracks (AT1-5, EP1-5, CP1-5). Forecast points are the layer before each.
const NHC_TRACK_LAYERS = [7, 33, 59, 85, 111, 137, 163, 189, 215, 241, 267, 293, 319, 345, 371];

async function getJson(url, signal) {
  const response = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`${new URL(url).host} returned HTTP ${response.status}`);
  return response.json();
}

const query = (base, layerId, outFields) => {
  const params = new URLSearchParams({ where: '1=1', outFields, outSR: '4326', geometryPrecision: '4', f: 'geojson', resultRecordCount: '2000' });
  return `${base}${layerId}/query?${params}`;
};
const acres = (value) => (Number.isFinite(value) ? `${Math.round(value).toLocaleString('en-US')} acres` : null);
const percent = (value) => (Number.isFinite(value) ? `${Math.round(value)}% contained` : undefined);

async function nhcCollection(offset, signal) {
  const results = await Promise.all(NHC_TRACK_LAYERS.map((id) => getJson(query(NHC_BASE, id + offset, '*'), signal)));
  return results.flatMap((collection, index) => (collection.features ?? []).map((f) => ({ ...f, __slot: index })));
}

export const LIVE_PACK = [
  {
    id: 'live-nifc-perimeters', group: 'Live', name: 'Wildfire perimeters (NIFC, US)', kind: 'area', color: '#ff5722', icon: 'area', minZoom: 0, static: true,
    coverage: 'United States only. Current interagency perimeters; incomplete until agencies publish them.', asOf: 'live', sensitivity: 'normal', source: NIFC_SOURCE,
    async load({ signal } = {}) {
      const body = await getJson(query(NIFC_BASE, 'WFIGS_Interagency_Perimeters_Current/FeatureServer/0', 'OBJECTID,poly_IncidentName,poly_GISAcres,attr_PercentContained,poly_DateCurrent'), signal);
      return {
        type: 'FeatureCollection', fetchedAt: new Date().toISOString(),
        features: (body.features ?? []).map((f) => ({ type: 'Feature', geometry: f.geometry, properties: {
          id: `nifc-perimeter-${f.id ?? f.properties.OBJECTID}`, name: f.properties.poly_IncidentName || 'Unnamed fire', type: ['wildfire perimeter', acres(f.properties.poly_GISAcres)].filter(Boolean).join(', '),
          status: percent(f.properties.attr_PercentContained), observedAt: epochToIso(f.properties.poly_DateCurrent), sourceUrl: 'https://data-nifc.opendata.arcgis.com/',
        } })),
      };
    },
  },
  {
    id: 'live-nifc-incidents', group: 'Live', name: 'Wildfire incidents (NIFC, US)', kind: 'point', color: '#ff7043', icon: 'warning', minZoom: 0, static: true,
    coverage: 'United States only. Current interagency incident locations, including prescribed burns.', asOf: 'live', sensitivity: 'normal', source: NIFC_SOURCE,
    async load({ signal } = {}) {
      const body = await getJson(query(NIFC_BASE, 'WFIGS_Incident_Locations_Current/FeatureServer/0', 'OBJECTID,IncidentName,IncidentTypeCategory,PercentContained,DiscoveryAcres,ModifiedOnDateTime_dt'), signal);
      return {
        type: 'FeatureCollection', fetchedAt: new Date().toISOString(),
        features: (body.features ?? []).map((f) => ({ type: 'Feature', geometry: f.geometry, properties: {
          id: `nifc-incident-${f.id ?? f.properties.OBJECTID}`, name: f.properties.IncidentName || 'Unnamed incident',
          type: f.properties.IncidentTypeCategory === 'RX' ? 'prescribed fire' : f.properties.IncidentTypeCategory === 'WF' ? 'wildfire' : 'fire incident',
          status: percent(f.properties.PercentContained), observedAt: epochToIso(f.properties.ModifiedOnDateTime_dt), sourceUrl: 'https://data-nifc.opendata.arcgis.com/',
        } })),
      };
    },
  },
  {
    id: 'live-usgs-volcano-alerts', group: 'Live', name: 'Volcano alerts (USGS)', kind: 'point', color: '#ff9f1c', icon: 'volcano', minZoom: 0, static: true,
    coverage: 'United States volcanoes at elevated alert levels (advisory, watch or warning). Empty means none elevated, not that all are quiet.', asOf: 'live', sensitivity: 'normal',
    source: { name: 'USGS Volcano Hazards Program', url: 'https://volcanoes.usgs.gov/', ...LICENSES.usGov, attribution: 'U.S. Geological Survey Volcano Hazards Program.' },
    async load({ signal } = {}) {
      const [elevated, volcanoes] = await Promise.all([getJson(`${VOLCANO_BASE}getElevatedVolcanoes`, signal), getJson(`${VOLCANO_BASE}getUSVolcanoes`, signal)]);
      const byNumber = new Map(volcanoes.map((v) => [String(v.vnum), v]));
      const features = [];
      for (const alert of elevated) {
        const volcano = byNumber.get(String(alert.vnum));
        if (!volcano || !Number.isFinite(volcano.longitude) || !Number.isFinite(volcano.latitude)) continue;
        features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [volcano.longitude, volcano.latitude] }, properties: {
          id: `usgs-volcano-${alert.vnum}`, name: alert.volcano_name, type: `volcano, alert ${alert.alert_level}, aviation ${alert.color_code}`, operator: alert.obs_fullname,
          status: alert.alert_level, observedAt: alert.sent_unixtime ? new Date(alert.sent_unixtime * 1000).toISOString() : undefined, sourceUrl: safeSourceUrl(alert.notice_url) ?? undefined,
        } });
      }
      return { type: 'FeatureCollection', fetchedAt: new Date().toISOString(), features };
    },
  },
  {
    id: 'live-nhc-tracks', group: 'Live', name: 'Tropical cyclone forecast tracks (NHC)', kind: 'line', color: '#4cc9f0', icon: 'line', minZoom: 0, static: true,
    coverage: 'Atlantic, eastern and central Pacific storms the National Hurricane Center is advising on. Empty outside active storms.', asOf: 'live', sensitivity: 'normal',
    source: { name: 'NOAA National Hurricane Center', url: 'https://www.nhc.noaa.gov/', ...LICENSES.nws, attribution: 'NOAA National Weather Service, National Hurricane Center. Not for emergency decisions; follow official advisories.' },
    async load({ signal } = {}) {
      const features = await nhcCollection(0, signal);
      return { type: 'FeatureCollection', fetchedAt: new Date().toISOString(), features: features.map((f) => ({ type: 'Feature', geometry: f.geometry, properties: {
        id: `nhc-track-${f.properties.basin ?? ''}-${f.properties.stormnum ?? f.__slot}-${f.properties.advisnum ?? ''}`.toLowerCase(), name: f.properties.stormname || 'Unnamed storm',
        type: `forecast track${f.properties.stormtype ? `, ${f.properties.stormtype}` : ''}`, status: f.properties.advisnum ? `advisory ${f.properties.advisnum}` : undefined, sourceUrl: 'https://www.nhc.noaa.gov/',
      } })) };
    },
  },
  {
    id: 'live-nhc-points', group: 'Live', name: 'Tropical cyclone forecast points (NHC)', kind: 'point', color: '#4895ef', icon: 'dot', minZoom: 0, static: true,
    coverage: 'Forecast positions for storms the National Hurricane Center is advising on. Empty outside active storms.', asOf: 'live', sensitivity: 'normal',
    source: { name: 'NOAA National Hurricane Center', url: 'https://www.nhc.noaa.gov/', ...LICENSES.nws, attribution: 'NOAA National Weather Service, National Hurricane Center. Not for emergency decisions; follow official advisories.' },
    async load({ signal } = {}) {
      const features = await nhcCollection(-1, signal);
      return { type: 'FeatureCollection', fetchedAt: new Date().toISOString(), features: features.map((f, i) => ({ type: 'Feature', geometry: f.geometry, properties: {
        id: `nhc-point-${f.properties.basin ?? ''}-${f.properties.stormnum ?? f.__slot}-${f.properties.tau ?? i}`.toLowerCase(), name: f.properties.stormname || 'Unnamed storm',
        type: `forecast position${Number.isFinite(f.properties.maxwind) ? `, ${f.properties.maxwind} kt` : ''}`, status: f.properties.datelbl || undefined, sourceUrl: 'https://www.nhc.noaa.gov/',
      } })) };
    },
  },
];

export default LIVE_PACK;
