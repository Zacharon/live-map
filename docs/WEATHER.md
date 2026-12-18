# Weather (Lane C)

`mountWeather(context)` in `src/weather/index.js` adds a weather panel with five layers. Importing the module does nothing. Layers load only after they are switched on, and switching one off removes its map layers, timers, listeners and requests. Closing the panel leaves switched-on layers running. `weather.hide` switches them off.

| Layer | Source | Time | Coverage | Licence |
| --- | --- | --- | --- | --- |
| Radar | NEXRAD N0Q composite via Iowa Environmental Mesonet | 5-min scans from IEM's scan list, last 2 h | Contiguous US, 23–50°N, 126–65°W, outlined on the map | Public domain, IEM attribution appreciated |
| Radar outside the lower 48 | Alaska (7 sites), Hawaii (4), Puerto Rico (1) and Guam (1): IEM RIDGE single-site NEXRAD base reflectivity (N0B). Canada: ECCC MSC GeoMet WMS `RADAR_1KM_RRAI` | US sites: each site's own scan list, 10-min slots over the last 2 h; a slot shows a site's newest scan at or before it, at most 10 min older. Canada: GeoMet time dimension, 6-min frames, last 2 h | Each site's 460 km range is drawn as a circle; Canada's layer box 41.5–70°N, 141–52°W is outlined | US public domain, IEM attribution appreciated (https://mesonet.agron.iastate.edu/disclaimer.php). Canada: ECCC data end-use licence (commercial use allowed), attribution "Data Source: Environment and Climate Change Canada" (https://eccc-msc.github.io/open-data/licence/readme_en/) |
| Satellite and precipitation | NASA GIBS WMTS: GOES-East, GOES-West and Himawari band 13 infrared, GOES-East GeoColor, IMERG 30-min precipitation, VIIRS NOAA-20 daily true colour | Frames from GIBS DescribeDomains | Per-product note. Transparent tiles mean no coverage | NASA open data, acknowledgement requested |
| Wind | NOAA GFS 1.0°, 10 m U/V, from the AWS Open Data bucket (byte range from `.idx`), with NOMADS grib filter as fallback | Newest published run, forecast hour nearest now, capped at +12 h | Global, served at a 2° grid | US public domain |
| Alerts | NWS `/alerts/active`. Only alerts that carry polygons are drawn | Live, cached 2 min. If a refresh fails, a good copy under 30 min old is served and marked STALE | US. Zone-only alerts are counted and appear as reports, not drawn | US public domain |

## Honesty rules in the code

- Every frame time comes from the provider's own list. The label shows the frame that is on screen, never one that is still loading (`src/weather/frames.js`).
- Missing frames are skipped and counted. Partial frames are labelled as partial.
- GIBS lists the next UTC day before it exists, so daily products keep only days that have begun.
- A newest frame older than its threshold shows a STALE warning: radar 20 min, GOES 90 min, Himawari 2 h, IMERG 12 h, VIIRS 3 days, GFS run 12 h.
- Outside the radar box there is no coverage, which is not the same as no rain. The same holds outside each regional site's range circle.
- A regional site whose scan list fails stays listed with its error. A site with no scan inside a slot draws nothing for that slot.
- The wind field is decoded from real GFS GRIB2 bytes on the server (`src/weather/grib2.js`) and checked with `validateWindField` from `src/map/wind-field.js`. If decoding fails, the layer reports an error and draws nothing. There is no synthetic fallback.
- With reduced motion, the wind layer draws static arrows that point downwind instead of moving particles.

## API: `GET /api/weather`

`product=radar | radar-region&region=<alaska|hawaii|puertorico|guam|canada> | satellite&layer=<GIBS id> | wind[&res=1] | alerts`

- Upstream hosts are fixed: `mesonet.agron.iastate.edu`, `gibs.earthdata.nasa.gov`, `noaa-gfs-bdp-pds.s3.amazonaws.com`, `nomads.ncep.noaa.gov`, `api.weather.gov` and `geo.weather.gc.ca`.
- Redirects are refused. Each request times out at 8 s. Alerts ask for gzip (about 170 KB instead of 2.5 MB) and get 6 s, then one 3 s retry if the connection failed or timed out, which stays inside the 10 s function limit.
- Byte caps: 64 KB for frame lists, 1 MB for GRIB and 16 MB for alerts.
- Responses are cached in memory and with `s-maxage`: radar and regional radar 60 s, satellite 5 min, wind 30 min, alerts 2 min (30 s for a stale copy).
- Errors return 4xx or 5xx JSON with `ok:false` and `no-store`. The upstream body is not passed through.
- The Netlify function `netlify/functions/weather.mjs` wraps the handler in `withPublicApiGuard`.

## Commands

| Command | Effect | What it does |
| --- | --- | --- |
| `weather.show` | view | Takes `{layers?, satellite?, regions?}`. `regions` picks from `alaska`, `hawaii`, `puertorico`, `guam` and `canada`. Opens the panel and switches the layers on. The default is radar. |
| `weather.hide` | view | Takes `{layers?}`. Switches the layers off. The default is all layers. |
| `weather.time` | view | Takes `{time, layer?}`, where `layer` is `radar`, `regional`, `satellite` or `all`. Moves to the latest frame at or before an ISO UTC time, or to `latest`. It never rounds forward. |
| `weather.status` | read | Returns the frame shown, latest frame age, missing frames, model run and valid time, errors, coverage and sources. |

## Code provenance

- The particle renderer follows the approach of cambecc/earth (MIT) and mapbox/webgl-wind (ISC). No code was copied from either.
- The GRIB2 decoder was written from the WMO GRIB2 manual. It reads product templates 4.0 and 4.8, data templates 5.0, 5.2 and 5.3, and the section 6 bitmap. The forecast panel (`docs/FORECAST.md`) uses it too.
- Radar site coordinates come from IEM's NEXRAD network list.
- No Open-Meteo or RainViewer code or data is used. Open-Meteo's free tier is non-commercial, and RainViewer is for personal or educational use.

## Tests

`node --test tests/weather-*-tests.mjs` covers:

- time parsing and domain expansion
- frame player label, preload, abort and missing frames
- GRIB decode and orientation, using a real GFS fixture that matches the global file exactly
- u/v direction and dateline wrap
- the API allowlist, byte caps, timeout, fallback and error paths
- regional radar (`tests/weather-regions-tests.mjs`): site ranges, slots, exact-scan tile URLs, GeoMet time expansion, a failed site, and alerts gzip, retry and stale fallback

## Known limits

- Radar covers the contiguous US, Alaska, Hawaii, Puerto Rico, Guam and Canada. Europe (EUMETNET OPERA, CC BY 4.0) is not included: its composites are HDF5 or GeoTIFF files of about 3.5 MB each in a Lambert equal-area projection, which would need server-side decoding and reprojection.
- Canadian snow radar (`RADAR_1KM_RSNO`) is not shown.
- Satellite timelines cover only recent windows: 3 h for 10-min products, 12 h for IMERG and 8 days for VIIRS.
- The GFS fetch took about 7 s from a home connection and is cached after that. Run it on a host close to AWS us-east-1.
- Measured locally: alerts 1.3 s with gzip (6.4 s without). Regional lists: Alaska 1.1 s, Hawaii 0.3 s, Puerto Rico 0.2 s, Guam 0.1 s, Canada 0.5 s.
