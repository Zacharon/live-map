# Forecast and regional radar fixtures

Real upstream responses, trimmed, fetched on 2026-12-17. Tests never use the network.

| File | From |
| --- | --- |
| `gfs-2026121700-f024-cape-1p00-aws.grb2` | AWS `noaa-gfs-bdp-pds`, `gfs.20261217/00/atmos/gfs.t00z.pgrb2.1p00.f024`, byte range of the `CAPE:surface` message (complex packing 5.3) |
| `gfs-2026121700-f024-cape-1p00-nomads-subset.grb2` | NOMADS `filter_gfs_1p00.pl`, same file and message, subregion 25-40N 255-275E. wgrib2 repacks it with simple packing (5.0), so it is an independent decode of the same values |
| `gfs-2026121700-f024-point-0p25-nomads.grb2` | NOMADS `filter_gfs_0p25.pl`, f024, the point-forecast variables, 51-52N 359-0E |
| `gfswave-2026121700-f024-htsgw-0p25-nomads-biscay.grb2` | NOMADS `filter_gfswave.pl`, `gfswave.t00z.global.0p25.f024.grib2`, HTSGW, 46-52N 352-358E (has a land bitmap) |
| `gfs-2026121700-f024-1p00-trimmed.idx` | The `.idx` inventory of the AWS file above, lines 1-2, 14-15, 580-598 and 623-638 |
| `nws-points-denver-20261217.json`, `nws-forecast-denver-20261217.json` | `api.weather.gov/points/39.74,-104.99` and its gridpoint forecast, cut to the fields used and four periods |
| `iem-ahg-n0b-scans-20261217.json` | IEM `json/radar?operation=list&product=N0B&radar=AHG`, 08:00-08:30Z |
| `geomet-radar-rrai-capabilities-trimmed.xml` | MSC GeoMet WMS GetCapabilities for `RADAR_1KM_RRAI`, cut to the layer's name and time dimension |
