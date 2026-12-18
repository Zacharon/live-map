# Forecast (Lane W)

`mountForecast(context)` in `src/forecast/index.js` adds a forecast panel. Importing the module does nothing. A map layer loads only when it is picked, and switching it off (or `destroy()`) removes its canvas, pane contents, timers, listeners and requests.

Everything in this panel is model output, not observation. Every map, reading and chart shows the model run time and the valid time.

## What it shows

| Layer | Source | Notes |
| --- | --- | --- |
| Temperature at 2 m | GFS 1.0°, `TMP:2 m above ground` | K − 273.15 |
| Wind speed at 10 m | GFS 1.0°, `UGRD`/`VGRD:10 m` | √(u² + v²) |
| Gust | GFS 1.0°, `GUST:surface` | |
| Precipitation rate | GFS 1.0°, `PRATE:surface` | kg m⁻² s⁻¹ × 3600 = mm/h, instantaneous at the valid time |
| Precipitation since the run started | GFS 1.0°, `APCP:surface:0-N hour acc` | Not available at +0 h |
| Total cloud | GFS 1.0°, `TCDC:entire atmosphere` | Grey scale, follows the theme |
| Sea-level pressure | GFS 1.0°, `PRMSL` | Pa ÷ 100 = hPa; isobars every 4 hPa, shading optional |
| Relative humidity at 2 m | GFS 1.0°, `RH:2 m` | |
| CAPE | GFS 1.0°, `CAPE:surface` | |
| Significant wave height | GFS-Wave 0.25° via the NOMADS grib filter, shown at 1° | Land and ice are blank, not zero |

- Time: the newest run whose +120 h file exists, at 3 h steps from +0 to +120 h. A slider, Prev/Next/Play, a speed control and Now. Play runs at half speed with reduced motion.
- Units: metric or US, stored in `localStorage` under `live-map-forecast-v1`.
- Scales: colour-blind-safe ramps (RdYlBu for temperature and pressure, viridis for wind, gust and waves, YlGnBu (yellow-green-blue) for humidity, PuBu for precipitation, inferno for CAPE). Every layer has a legend with units and a line on how the value is made.
- Click or tap the map to read the value at that point, with lat/lon, valid time and units.
- Map: a canvas in its own pane, projected per screen row and column (Web Mercator is separable), with longitude wrap across the dateline. On the globe the layer is one equirectangular image draped with Cesium `SingleTileImageryProvider`.
- Point forecast: "Map centre" or "Pick on map" builds a five-day chart (temperature, precipitation and cloud, wind and gust, pressure) and a table from GFS 0.25°, bilinear between the four nearest grid points. Precipitation per interval is the difference of the run totals and is labelled as derived. For US points the NWS forecast text is shown beside it, with its own issue time.

## API: `GET /api/forecast`

| Query | Returns | Cache |
| --- | --- | --- |
| `product=run` | Newest complete run, its time and the step list | 10 min |
| `product=field&var=<id>&run=YYYYMMDDHH&fh=<step>` | One global 1° field (181 × 360) as uint16 little-endian base64, 65535 = missing, with scale, offset, min, max, run and valid time | 6 h |
| `product=point&lat=&lon=` | Up to 29 steps (3-hourly to +48 h from now, then 6-hourly to +120 h) and a list of missing steps with reasons. Cached per 0.25° grid box and run, sampled at the requested point on every reply | 1 h |
| `product=nws&lat=&lon=` | NWS periods for US points; `available:false` with a reason elsewhere | 15 min |

- Upstream hosts are fixed: `noaa-gfs-bdp-pds.s3.amazonaws.com`, `nomads.ncep.noaa.gov`, `api.weather.gov`. Redirects are refused.
- Fields: the `.idx` is read, then one GRIB2 message is fetched by byte range (about 40–85 KB). If AWS fails, the NOMADS `filter_gfs_1p00.pl` subset is used and `via` says so.
- Every message is checked for the requested run and step; a mismatch is an error, never a substitute.
- `run` must be a 00/06/12/18 cycle, not in the future and at most 7 days old. `fh` must be one of the steps. `lat`/`lon` must be plain decimals in range.
- Time budgets fit the 10 s synchronous function limit: each reply has one 8 s deadline (`REPLY_DEADLINE_MS`). Every upstream request gets only the time left; the NOMADS map fallback and further run-detection tries are skipped when under 1.5 s remains, and the reply is a 504 JSON error. Point series run 6 requests at a time. At most 2 point series build at once; a third gets 503 `busy`. Requests for a grid box already being built share that build. That build runs on its first caller's deadline; if it fails, a later caller with 1.5 s or more of its own time left builds once more (a 503 is passed on as it is).
- NOMADS budget: NOAA publishes no rate limit for NOMADS that we could find, so each function instance allows at most 60 NOMADS requests a minute (two uncached point series of up to 29 requests, plus map fallbacks). A point series takes its whole share up front. When the budget is spent the reply is 503 with `try again in a minute`; no partial or substitute data is made.
- Errors return JSON with `ok:false` and `no-store`. The upstream body is not passed through.
- The Netlify function `netlify/functions/forecast.mjs` wraps the handler in `withPublicApiGuard`.

## Commands

| Command | Effect | Input |
| --- | --- | --- |
| `forecast.open` | view | none. Opens the panel. |
| `forecast.show` | view | `{layer, units?}`. `layer` is a variable id or `off`; `units` is `metric` or `us`. |
| `forecast.time` | view | `{time}` (ISO UTC or `now`, the latest step at or before it) or `{hours}` ahead of now. |
| `forecast.point` | read | `{lat?, lon?}`, default the map centre. Returns the series and NWS text. |
| `forecast.status` | read | Layer, run, valid time, missing steps, last reading and point forecast. |

## Sources and terms

| Source | Terms | Checked |
| --- | --- | --- |
| NOAA GFS on AWS Open Data | Open to the public, attribution requested, no endorsement implied: https://registry.opendata.aws/noaa-gfs-bdp-pds/ | 2026-12-17 |
| NOAA NOMADS grib filter | US Government public domain. No published rate limit found; a 60 a minute per-instance budget keeps requests low | 2026-12-17 |
| NWS API | Open data, rate limits not published: https://www.weather.gov/documentation/services-web-api | 2026-12-17 |

No Open-Meteo or RainViewer code or data is used.

## Measured timings

Local Node, live upstream, 2026-12-17, cold cache:

- run detection 0.6–0.8 s
- fields at +24 h: 0.4–0.7 s each from AWS (about 175 KB of JSON); waves 3.0–3.6 s from NOMADS
- point series: 2.6–2.7 s for 28 NOMADS requests (Denver, Minneapolis); 0–1 ms from cache
- NWS text: 0.3–0.9 s

These were not measured on Netlify.

## Code provenance

The GRIB2 decoder (`src/weather/grib2.js`) was written from the WMO GRIB2 manual. It reads grid template 3.0, product templates 4.0 and 4.8, data templates 5.0, 5.2 and 5.3, and the section 6 bitmap. JPEG 2000 (5.40) is not supported, which is why waves come through the NOMADS filter. Marching squares and the canvas renderer were written for this project.

## Tests

`node --test tests/forecast-*-tests.mjs` covers:

- the decoder against an independent reference: an AWS CAPE message (template 5.3) and the same field repacked by NOMADS/wgrib2 (template 5.0) agree at all 336 points within 0.5 J/kg
- product template 4.8, bitmaps and the wave grid offset, against real NOMADS fixtures
- run, step and coordinate validation, idx byte ranges, the NOMADS fallback, accumulation at +0 h, step mismatches, partial point series and NWS text
- point caching per grid box with shared in-flight builds, the NOMADS per-minute budget, and the per-reply deadline (fallbacks skipped, 504 JSON in time)
- not covered: the 2-builds-at-once busy limit
- steps, sampling across the dateline, colour lookup, the theme-aware cloud scale, unit conversion, contour levels and segments, and the NWS area test

Fixtures are trimmed real upstream samples, described in `tests/fixtures/forecast/README.md`. Tests do not use the network.

## Known limits

- GFS only. No ECMWF or other models.
- Maps are 1°. Waves are shown at 1° and are blank on land and sea ice.
- The globe drape and the chart DOM have no automated tests; the globe has not been checked in a browser.
- A point series that runs out of time is returned with its missing steps listed, and that partial result is cached for 2 minutes instead of 1 h.
- NOMADS has no published rate limit. The budget is per function instance, so many instances together can still send more; heavy use could be throttled.
