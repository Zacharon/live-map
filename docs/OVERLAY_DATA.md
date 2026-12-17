# Overlay data (Lane B)

Layer definitions are in `src/overlays/packs/` (`index.js` exports `PACKS`, an array of packs for the overlay engine).
Snapshots are in `data/overlays/`, with OpenStreetMap data alone in `data/overlays/odbl/`. Nothing loads on import;
each layer fetches its file through a URL relative to the pack when it is turned on. Every layer is off by default.
Tests: `tests/overlay-packs-tests.mjs`.

Rebuild a snapshot with its script (Node 20+, no dependencies, generic User-Agent, one request at a time):

```
node scripts/overlays/fetch-power.mjs          # WRI power plants
node scripts/overlays/fetch-airports.mjs       # OurAirports
node scripts/overlays/fetch-natural-earth.mjs  # railways, roads, countries, disputed, time zones, ports
node scripts/overlays/fetch-plates.mjs         # plate boundaries
node scripts/overlays/fetch-wikidata.mjs [id]  # refineries, LNG, dams, spaceports, volcanoes, heritage, data centers, military, nuclear
node scripts/overlays/fetch-osm.mjs [id]       # ODbL layers via Overpass, 20 s apart (OVERPASS_URL overrides the endpoint)
```

Snapshot files carry `asOf`, `retrievedAt`, `license`, `attribution`, `source`, `notes` and `sensitivity`. Point files store rows
`[lon, lat, ...fields]`, expanded to GeoJSON by the pack. Coordinates have at most 5 decimals; line and area files are simplified.
Limits: 2 MB per file, 12 MB in all (8.7 MB now).

## Snapshot layers

| Layer (id) | Source | Licence | Data date | Count | Coverage and limits |
| --- | --- | --- | --- | --- | --- |
| Nuclear power plants (`power-nuclear`) | WRI GPPD v1.3.0 | CC BY 4.0 | 2021 | 195 | Global; WRI stopped updating in early 2022 |
| Coal, gas, oil, hydro, solar, wind, other plants (`power-coal` 2,330, `power-gas` 3,998, `power-oil` 2,332, `power-hydro` 7,156, `power-solar` 10,665, `power-wind` 5,344, `power-other` 2,916) | WRI GPPD v1.3.0 | CC BY 4.0 | 2021 | 34,741 | Global; capacity shown in MW in the type text |
| Oil refineries (`refineries`) | Wikidata | CC0 | 2026-12-16 | 303 | Only items with a coordinate; incomplete |
| LNG terminals (`lng-terminals`) | Wikidata | CC0 | 2026-12-16 | 8 | Tiny set, not an inventory |
| Dams, notable (`dams`) | Wikidata | CC0 | 2026-12-16 | 3,245 | Limited to items with articles in 3+ languages; many large dams missing |
| Airports (`airports-ourairports`) | OurAirports | Public domain | 2026-12-16 | 6,154 | Large, medium and scheduled small airports |
| Seaports (`ports-natural-earth`) | Natural Earth | Public domain | 2023 | 1,081 | Major ports, names only |
| Railways (`railways`) | Natural Earth 1:10m | Public domain | 2023 | 8 grouped lines | Major lines, about 3 km simplification, uneven |
| Major highways (`roads`) | Natural Earth 1:10m | Public domain | 2023 | 7 grouped lines | Major highways only; not for routing |
| Spaceports (`spaceports`) | Wikidata | CC0 | 2026-12-16 | 141 | Includes historic sites |
| Submarine cables (`submarine-cables-osm`) | OpenStreetMap | ODbL 1.0 | 2026-12-16 | 195 | Small volunteer subset; not a cable inventory |
| Data centers (`data-centers-osm`) | OpenStreetMap | ODbL 1.0 | 2026-12-16 | 5,148 | Volunteer-mapped; strongest in Europe and North America |
| Data centers (`data-centers-wikidata`) | Wikidata | CC0 | 2026-12-16 | 63 | Notable facilities; overlaps the OSM layer |
| Military bases and naval bases (`military-bases-osm`) | OpenStreetMap | ODbL 1.0 | 2026-12-16 | 5,659 | Sensitive. As mapped in OSM; incomplete |
| Military airfields (`military-airfields-osm`) | OpenStreetMap | ODbL 1.0 | 2026-12-16 | 2,397 | Sensitive. As mapped in OSM; incomplete |
| Military bases (`military-wikidata`) | Wikidata | CC0 | 2026-12-16 | 4,678 | Sensitive. Overlaps the OSM military layers |
| Nuclear plants, research reactors, test sites (`nuclear-facilities`) | Wikidata | CC0 | 2026-12-16 | 493 | Sensitive. Test sites are historic; overlaps WRI nuclear |
| ALPR cameras, Europe (`alpr-osm-europe`) | OpenStreetMap | ODbL 1.0 | 2026-12-16 | 9,028 | Sensitive. Box 35-60 N, 10 W-30 E; location only |
| Tectonic plate boundaries (`plate-boundaries`) | PB2002 (Bird 2003), Nordpil | ODC-By 1.0 | 2003 | 241 | Research reference, not a hazard map |
| Volcanoes, reference (`volcanoes`) | Wikidata | CC0 | 2026-12-16 | 1,593 | Includes extinct volcanoes; not an activity layer |
| World Heritage Sites (`world-heritage`) | Wikidata | CC0 | 2026-12-16 | 155 | Only sites with a Wikidata point |
| Time zones (`time-zones`) | Natural Earth | Public domain | 2012 | 119 | Nominal offsets, no DST |
| Country boundaries (`countries`) | Natural Earth 1:50m | Public domain | 2023 | 240 | Simplified to about 2 km; de facto lines, not legal boundaries |
| Disputed and claimed areas (`disputed-areas`) | Natural Earth 1:10m | Public domain | 2023 | 77 | Shown as published, no endorsement |
| Disputed boundary lines (`disputed-lines`) | Natural Earth 1:10m | Public domain | 2023 | 75 | Same caveat |

## On-demand and live layers (no snapshot)

| Layer (id) | Source | Licence | Coverage and limits |
| --- | --- | --- | --- |
| ALPR cameras, worldwide (`alpr-osm-live`) | OpenStreetMap via Overpass | ODbL 1.0 | Visible area at zoom 13+, span under 0.4 degrees, max 4,000 points. About 170,000 are mapped, mostly North America. Location only. |
| Surveillance cameras, worldwide (`cctv-osm-live`) | OpenStreetMap via Overpass | ODbL 1.0 | Same limits. Indoor cameras left out. Mapping is very uneven. |
| Wildfire perimeters, US (`live-nifc-perimeters`) | NIFC WFIGS | US government data, no warranty stated | United States only |
| Wildfire incidents, US (`live-nifc-incidents`) | NIFC WFIGS | same | United States only; includes prescribed burns |
| Volcano alerts (`live-usgs-volcano-alerts`) | USGS Volcano Hazards Program | US public domain | US volcanoes at elevated alert only |
| Tropical cyclone tracks and points (`live-nhc-tracks`, `live-nhc-points`) | NOAA National Hurricane Center | US public domain | Empty outside active storms. Verified to return valid empty collections in December only; storm field mapping was read from the service metadata, not from a live storm. |

All camera layers show location and a generic type only. Operator, owner and name tags are never read or stored, and no feed is linked.
A missing point does not mean there is no camera.

## CSP hosts

Snapshots are same-origin. Add to `connect-src`: `https://overpass-api.de`, `https://overpass.openstreetmap.fr` (cameras),
`https://services3.arcgis.com` (NIFC), `https://volcanoes.usgs.gov`, `https://mapservices.weather.noaa.gov`.
All send `Access-Control-Allow-Origin` and need no key. Overpass is a shared volunteer service: the cameras layer asks only for the
visible area, one query at a time, and fails visibly rather than retrying in a loop.

## Overlaps with existing toggles (integrator)

- `airports-ourairports` includes the six airports in `src/data/airports.js` (ids differ: `ourairports-KJFK` vs `airport-kjfk`).
- `ports-natural-earth` includes the five ports in `src/data/ports.js`; names differ.
- `src/data/strategic-chokepoints.js` and `src/data/maritime-overlays.js` are not duplicated; shipping lanes were not added.
- `power-nuclear` and `nuclear-facilities` overlap, as do the OSM and Wikidata military and data center layers. Pick or keep both.

## Sources rejected or unavailable

| Source | Reason |
| --- | --- |
| TeleGeography submarine cables | CC BY-NC-SA: NonCommercial |
| WDPA protected areas | Non-commercial redistribution terms |
| UNESCO World Heritage data files | Terms not confirmed as open; Wikidata points used instead |
| PeeringDB internet exchanges | Needs signup and its AUP is not a clear open licence |
| Global Energy Monitor trackers (pipelines, plants) | Download needs a form signup |
| EIA and HIFLD pipelines, refineries, LNG (ArcGIS) | The EIA ArcGIS org now returns "Token Required"; third-party copies have no clear licence. OSM pipelines are too heavy to snapshot. |
| NGA World Port Index | `msi.nga.mil` returned HTTP 503 on every attempt; licence not verified. Natural Earth ports used. |
| NOAA NCEI volcano database | `ngdc.noaa.gov` returned HTTP 503 on every attempt. Wikidata volcanoes used; USGS live alerts added. |
| Smithsonian GVP | Terms not checked against redistribution; not used |
| NDBC buoys (`activestations.xml`) | XML and no CORS header, so browsers cannot fetch it directly |
| Global ALPR and CCTV snapshot | About 160,000 ALPR and 600,000 camera points exceed the size limit; on-demand loading is used |

Licence pages checked this session: OurAirports (public domain), WRI GPPD README (CC BY 4.0), Natural Earth terms (public domain),
PB2002 README (ODC-By 1.0), USGS copyright page, NWS disclaimer, NHC disclaimer (public domain). The NIFC item states only a no-warranty
disclaimer and no licence, so it is labelled that way. Wikidata CC0 and OSM ODbL are the projects' published terms.

## Known limits

- OSM, Wikidata, OurAirports and WRI data are volunteer or aggregated and not verified here.
- `asOf` for Wikidata, OSM and OurAirports is the fetch date, not a data-quality date.
- Railways and roads are merged into one multi-line feature per region, so they cannot be inspected per segment.
- Live NIFC, USGS and NHC loaders were verified against the real services for shape and CORS, but NHC returned no storms.
- The rejections of WDPA, UNESCO files, PeeringDB, Global Energy Monitor and Smithsonian GVP rest on their published terms as known to the author. Their pages were not re-read in this build, so confirm before reconsidering any of them.
