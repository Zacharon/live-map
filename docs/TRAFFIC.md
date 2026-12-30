# Flights and ships

Lane T. Entry point: `mountTraffic(context)` in `src/traffic/index.js`, styled by `traffic.css` (scoped to
`.lm-traffic`). Tests: `node --test tests/traffic-*-tests.mjs`.

The panel works only on aircraft and vessels the map has already loaded (`getState().movingObjects`). It adds
no position provider and does not poll anything globally. Mounting makes no request.

| File | Owns |
| --- | --- |
| `src/traffic/contacts.js` | Rows, filters, sort, counts, the map predicate |
| `src/traffic/table.js` | Virtual table (only visible rows are in the DOM) |
| `src/traffic/map-filter.js` | Current map predicate and the `live-map-traffic-filter` event |
| `src/traffic/follow.js`, `alert-bus.js` | Follow list, alert checks, `onAlert(listener)` |
| `src/traffic/export.js` | GPX, KML, CSV and GeoJSON track files |
| `src/traffic/airports.js`, `metar.js`, `nas-status.js` | Airport search, METAR and TAF in words, FAA status parsing |
| `src/api/traffic-response.js`, `netlify/functions/traffic.mjs` | `GET /api/traffic` |

## Contacts

Search matches callsign, hex code, MMSI, IMO, name, and a vessel operator or type when the feed gives one.
Filters: kind, altitude, speed, on ground or airborne, vessel navigation status, vessel type, age of the last
report, and emergency squawk. A contact whose value is unknown never passes a range or status filter.

- "On ground" and "airborne" come from the feed's status.
- "Under way" comes from the AIS navigation status the vessel reports. Speed is not used to guess it.
- Squawk is shown only where the feed carries it. Today that is OpenSky only; ADSB.lol rows have none.
- Aircraft operators are never shown or searched. For a private aircraft that would be an owner name.

"Hide contacts that do not match on the map" sets the map predicate. Hiding stays on after the panel
closes, and the panel says so.

## Follow and alerts

The follow list holds up to 50 contacts and is saved in workspace storage under `liveMapTrafficFollow`.
Alerts run in this browser while the page is open, every 15 s, against the loaded contacts. An alert fires
when a followed contact:

- appears in the loaded data (the first check only primes),
- enters or leaves the current map area,
- enters or leaves a geofence on the active drawing board (read from `liveMapAnnotateBoards`),
- reports squawk 7500, 7600 or 7700. The message says "squawk 7700 reported by the feed" and what the code
  is for, nothing more,
- has no report for 5 to 60 minutes (default 10). The message says why is not known.

Each alert goes to `announce`, to the list in the panel (last 100, memory only), and to `onAlert` listeners:

```js
import {onAlert} from './src/traffic/alert-bus.js';
const stop = onAlert((alert) => { /* {id, source:'traffic', type, contactId, label, message, at, observedAt, latitude, longitude, ...} */ });
```

The alerts inbox (`pushAlert` in `src/alerts/index.js`) takes them through `toInboxAlert`, with `silent: true`
because this panel already announces each alert. Ids are unique, so the inbox's id dedupe never drops one:

```js
import {onAlert, toInboxAlert} from './src/traffic/alert-bus.js';
import {pushAlert} from './src/alerts/index.js';
onAlert((alert) => pushAlert(toInboxAlert(alert), {silent: true}));
```

Types: `appeared`, `reappeared`, `area-enter`, `area-exit`, `fence-enter`, `fence-exit`, `fence-quiet`, `squawk`, `quiet`.

## Airports

Airport search uses `data/overlays/airports.json` (OurAirports, public domain), fetched on first use.
Picking an airport calls `GET /api/traffic?kind=airport&icao=KJFK&faa=JFK`. `faa` is sent only for US
airports. `GET /api/traffic?kind=nas` returns every current FAA item.

The panel shows the latest METAR in plain words with its observation time and age, then the raw text. The
TAF is labelled as a forecast with its issue time and valid period. Flight category is labelled as computed
by aviationweather.gov. Closure notices are labelled "may be partial; read the notice", because many FAA
closures cover one class of traffic. Not for flight planning.

The proxy:

- calls only `aviationweather.gov` and `nasstatus.faa.gov`, over https, and refuses redirects;
- times out after 8 s and caps answers at 64 KB (METAR), 128 KB (TAF) and 512 KB (FAA);
- caches METARs for 2 min, TAFs for 10 min and FAA status for 1 min;
- makes at most 40 upstream calls a minute per instance;
- serves the last good copy for up to an hour on failure, marked stale;
- reports each part (METAR, TAF, FAA) separately, so one failure does not hide the others.

A station with no report (AWC answers 204) is shown as "no METAR", never as an error or as clear weather.

## Export

A track is split into separate lines where reports are more than 10 minutes apart or cross 180 degrees longitude,
so no viewer draws a path through a gap.

GPX, KML, CSV and GeoJSON of reported positions only: the live observed track, plus saved history from
Cockpit & space if the person switched it on. Every file names the contact, the source, the report times and
the export time. XML text is escaped. CSV text cells that start with `= + - @`, tab or carriage return get a
leading apostrophe.

## Commands

| Name | Effect | Does |
| --- | --- | --- |
| `traffic.open` | view | Opens the panel on a tab (`contacts`, `follow`, `airport`) |
| `traffic.list` | read | Counts and up to 100 matching contacts |
| `traffic.select` | view | Selects a loaded contact on the map |
| `traffic.filter` | write | Sets or resets the filter, `hideOnMap` |
| `traffic.follow` | write | Follows or unfollows by id, hex or MMSI; sets `quietMinutes` |
| `traffic.airport` | read | METAR, TAF and FAA status for an airport |
| `traffic.export` | write | Downloads a track file |

## Sources and terms (checked 2026-12-17)

- **NOAA Aviation Weather Center Data API**, <https://aviationweather.gov/data/api/>. At most 100 requests a
  minute; a custom User-Agent is requested; no cross-origin browser calls, so the request goes through the
  proxy. NWS information is public domain: <https://www.weather.gov/disclaimer>.
- **FAA NAS Status**, <https://nasstatus.faa.gov/api/airport-status-information>. No terms page or licence was
  found for this feed. It is a US federal government work. FAA web policies: <https://www.faa.gov/web_policies>.
- **OurAirports**, <https://ourairports.com/data/>, public domain, already in the repository.

## Not verified

- Only closures were in the live FAA feed while this was built. Ground stops, ground delay programs and
  arrival or departure delays are parsed from the documented element names and a constructed test file
  (`tests/fixtures/traffic/nas-status-constructed.xml`), not from a live capture.
- No feed in the app carries vessel operators or AIS ship type today, so those filters stay empty.
