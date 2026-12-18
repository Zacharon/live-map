# Environment layers

Six optional map layers in the "Environment" group. Code: `src/overlays/packs/environment.js` (layers),
`src/live/environment-adapters.js` (two proxy-only parsers), `src/api/live-desk-response.js` (route
`/api/live-desk?kind=environment&source=tsunami|buoys`). Tests: `tests/environment-pack-tests.mjs`, with trimmed real
samples in `tests/fixtures/environment/`. Sources were requested live on 2026-12-17. All layers are off by default, none
shows people, and each says who published it, the licence, when it was observed and what it covers.

## Layers

| Layer | Publisher and URL | Licence | Observation time and lag | Coverage | How it is read |
| --- | --- | --- | --- | --- | --- |
| Aurora forecast | NOAA SWPC, `services.swpc.noaa.gov/json/ovation_aurora_latest.json`, plus Kp from `.../products/noaa-planetary-k-index.json` | US government work (NOAA). Disclaimer: `weather.gov/disclaimer` | Model run every few minutes. `Observation Time` and `Forecast Time` are in the file; the forecast was about 70 min ahead of observation. Kp is 3-hourly | Global. Drawn as shaded areas for chances of 10, 20, 30, 50, 70 and 90 % or more; under 10 % is not drawn | Browser, direct (CORS `*`). Labelled "model output". Kp goes in the status line |
| Tsunami messages | NWS Tsunami Warning Centers, `www.tsunami.gov/events/xml/PHEBAtom.xml` and `PAAQAtom.xml` | US government work (NOAA). Same disclaimer | Message issue time. Newest was 2026-12-16 (PAAQ) and 2026-11-30 (PHEB) | Global, at the earthquake epicentre. Only messages from the last 7 days are drawn, so the layer is often empty | Proxy (no CORS). Keeps category, magnitude, region name and the bulletin link. Bulletin text and contact address are never copied |
| River gauges in flood | NOAA National Water Prediction Service, `mapservices.weather.noaa.gov/eventdriven/rest/services/water/riv_gauges/MapServer/0` | US government work (NOAA) | Gauge `obstime` in UTC, 30 to 60 min old; gauges more than 6 h old (or with no time) are dropped. 40 of 13,022 gauges were in flood when checked | United States gauges at minor, moderate or major flood. Stage only, not an inundation map | Browser, direct (CORS reflects the origin) |
| Ocean buoys and stations | NOAA National Data Buoy Center, `www.ndbc.noaa.gov/data/latest_obs/latest_obs.txt`, names from `activestations.xml` | US government work (NOAA). NDBC's own disclaimer page refused scripts, so the NWS disclaimer is cited | Hourly observation per station, 0 to 60 min old. About 814 stations | Worldwide, mostly US coasts and the tropical Pacific | Proxy (no CORS). Missing values (`MM`) are left out, not shown as zero |
| Air quality, Canada (AQHI) | Environment and Climate Change Canada, `api.weather.gc.ca/collections/aqhi-observations-realtime/items` | ECCC Data Server End-use Licence v2.1.1. Credit line is shown on the layer | Hourly. 115 of 124 stations were on the newest hour; stations more than 6 h older than now are dropped | Canada only, about 120 stations | Browser, direct (CORS `*`) |
| Sea ice concentration | NASA GIBS, layer `GHRSST_L4_MUR25_Sea_Ice_Concentration` (WMTS tiles, `gibs.earthdata.nasa.gov`) | NASA open data. Credit NASA ESDIS and the GHRSST MUR analysis | Daily. Newest tiles were about 2 days old | Global ocean, native zoom 6, coarse near coasts | Browser image tiles (CORS `*`) |

A layer's `asOf` is the newest observation or issue time among its features (empty when there is none); the fetch time is `fetchedAt`.

AQHI risk bands are the publisher's scale: 1 to 3 low, 4 to 6 moderate, 7 to 10 high, above 10 very high.

## Wiring

* Register `ENVIRONMENT_PACK` in `src/overlays/packs/index.js` (the `PACKS` array and the exports).
* `connect-src`: `https://services.swpc.noaa.gov`, `https://api.weather.gc.ca`; `https://mapservices.weather.noaa.gov` is already there for NHC.
* `img-src`: `https://gibs.earthdata.nasa.gov`.
* The two proxy sources need no CSP change. `www.tsunami.gov` and `www.ndbc.noaa.gov` are added to the proxy's fixed host list (`ENVIRONMENT_PROXY_HOSTS` in `src/live/feeds.js`).
* `ENVIRONMENT_HOSTS` and `ENVIRONMENT_IMAGE_HOSTS` are exported from the pack file for the CSP list.
* The existing `/api/live-desk` Netlify and Worker routes already serve the new `kind`.

## Sources rejected

* Drought (US Drought Monitor `usdm_current.json`): 14.6 MB and 40 s to load, over the overlay and proxy limits. The ArcGIS copies of it are third-party, not the publisher.
* Lightning: no genuinely open real-time source. Blitzortung is non-commercial. NASA GIBS lightning layers are historical climatology. GOES GLM is raw netCDF.
* Air quality outside Canada: OpenAQ and AirNow need keys. Open-Meteo's air quality API is non-commercial. The German UBA service has no CORS and was not built. UK-AIR timed out. This is why the layer is Canada only.
* USGS stream gauges: discharge only, no flood status.
* NWS alerts API for tsunami: it returned nothing and its tsunami alerts are zone based, so it cannot place a point.

## Limits

* Layers are as old as their source. The aurora layer is a model, not a sighting; cloud and daylight are not considered.
* An empty tsunami, flood or aurora layer is not an all-clear. Follow official alerts.
* The NASA licence line cites the NASA Earthdata data use policy; the GIBS page itself states the imagery is open but gives no separate licence text.
* NOAA data is cited under the NWS disclaimer. The NWS and NOAA pages state that US government works are in the public domain; each layer links its publisher.
