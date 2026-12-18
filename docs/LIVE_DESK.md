# Live desk

Lane F of the expansion plan. News video, public cameras, dispatch-call incidents and a wire list, all from free
public sources. Code is in `src/live/`, the proxy is `src/api/live-desk-response.js` with
`netlify/functions/live-desk.mjs`, styles are in `live-desk.css`, tests are `tests/live-desk-*-tests.mjs`.
Facts below were checked on 2026-12-16, and on 2026-12-17 for the second batch of feeds and cameras. Lag is also measured at run time and shown on every feed.

## What it does

| Tab | Behaviour |
| --- | --- |
| News video | Official broadcaster streams through `youtube-nocookie.com/embed/live_stream?channel=<id>`. Nothing loads until Play is pressed. One player exists at a time, so there is one audio source. Leaving the tab or closing the desk removes the player. Each tile shows an ownership label with its basis and links to the broadcaster. |
| Cameras | Agency cameras near the map view, as a grid and map points. A picture loads only while on screen, with the desk open, the tab showing and the page visible, and refreshes at most every 60 to 120 seconds. Image time comes from the operator's `Last-Modified` header where it can be read, otherwise the tile says the time is when this page loaded it. Pictures older than an hour are marked stale. |
| Incidents | Dispatch calls from city open data. Per city: row count, state (off, loading, ok, stale, failed), age of the newest row, usual lag and licence. Status is Active or Resolved only when the source says so. A 24 hour timeline, filters for status and kind, and an "only in the map view" filter. |
| Wire | Time-ordered list of `getState().events` (news and discovery leads, or every loaded report) with source, age and place. Discovery leads are marked Lead. No fetching and no scraping. |

## Feeds

Lag is the age of the newest row the source sent at the time of checking, and the usual range seen.

| Feed | Host and dataset | Licence or terms | Update and lag | Coverage and status |
| --- | --- | --- | --- | --- |
| Seattle Fire 911 | `data.seattle.gov` `kzjm-xkqj` | Public Domain (portal metadata) | Portal: every 5 min. Seen 5 to 60 min | Seattle. No status. Medic and aid calls removed (about 70 % of rows) |
| San Francisco police CAD | `data.sfgov.org` `gnap-fj3t` | ODC PDDL | Multiple times per hour. Seen 15 to 30 min | San Francisco, intersections. No status. City `sensitive_call` rows removed |
| Austin traffic incidents | `data.austintexas.gov` `dx9v-zd7x` | No licence listed | Seen 5 to 30 min | Austin and Travis County. States ACTIVE or ARCHIVED |
| Dallas Police active calls | `www.dallasopendata.com` `9fxf-t2tr` | ODC Attribution | Portal: every 2 min, with noted delays. Seen 3 min | Dallas. Active only. Street block, no coordinates, so listed but not mapped |
| New Orleans calls 2026 | `data.nola.gov` `es9j-6y5d` | No licence listed | Refreshed about daily. Seen 14 h | New Orleans. Delayed. Resolved only when a closed time exists |
| Montgomery County police | `data.montgomerycountymd.gov` `98cc-bc7d` | Public Domain | Portal: 4 times daily. Seen 9 h | Montgomery County MD. Delayed. About 12 % of rows have no coordinates. Resolved only when an end time exists |
| CHP statewide incidents | `media.chp.ca.gov/sa_xml/sa.xml` | Public CHP page, no licence text found | Continuous. Seen 1 to 3 min | California highways. Listed incidents are active. Detail lines never read |
| Toronto Fire active incidents | `www.toronto.ca/data/fire/livecad.xml` | Open Government Licence - Toronto (`open.toronto.ca/dataset/fire-active-incidents/`) | File rewritten about every 5 min. Seen 23 min | Toronto. Active only. Intersection text, no coordinates, so listed but not mapped. Medical calls (3 of 4 rows when checked) removed |
| Orlando Police active calls | `www1.cityoforlando.net/opd/activecalls/activecadpolice.xml` | No licence text found on the city page | Seen 19 min | Orlando. Active only. Block address, no coordinates, so listed but not mapped. Status and unit rows (available, out of service, test) removed |
| Calgary traffic incidents | `data.calgary.ca` `35ra-9556` | Open Government Licence - City of Calgary 2.1 | Continuous, 10 min resolution. Seen 3 h at 2 a.m. local, minutes by day | Calgary. Active only. Intersection text kept as the source writes it. The portal id holds full precision coordinates, so the desk builds its own id from time and rounded position |
| Transport for London road disruptions | `api.tfl.gov.uk/Road/all/Disruption` | TfL Transport Data Service licence (OGL v2.0 based). Credit "Powered by TfL Open Data", OS and Geomni data | Minutes | London main roads. Active only. Minimal and no-impact works are dropped. The source states 500 calls a minute without a key, which the 60 s cache is far under |
| VicEmergency | `emergency.vic.gov.au/public/events-geojson.json` | CC BY 3.0 Australia, "State of Victoria, Australia" | Minutes | Victoria. Points only. Weather, Total Fire Ban and Other categories dropped. Status words mapped conservatively. The warning text and contact lines are never read |
| NSW Live Traffic incidents | `www.livetraffic.com/traffic/hazards/incident.json` | Creative Commons Attribution (version not stated in the portal metadata) | Seconds to minutes | New South Wales roads. Status from the `ended` flag. No CORS, so only the proxy reads it |

Cameras:

| Source | Host | Terms | Refresh | Notes |
| --- | --- | --- | --- | --- |
| NYC DOT | `webcams.nyctmc.org` | Public DOT site, no licence text found | 60 s | About 975 online cameras. Image time not published |
| Seattle SDOT | `web.seattle.gov` list, `www.seattle.gov/trafficcams/images` images | City public page, no licence text found | 60 s | About 650 cameras. Time from file header |
| Austin | `data.austintexas.gov` `b4k4-adkb`, images on `cctv.austinmobility.io` | Public Domain (portal metadata) | 120 s | City says video is not recorded. Some images are days old and show as stale |
| USGS HVO | `volcanoes.usgs.gov/cams/<code>/images/M.jpg` | US Government work | 120 s | Ten Kilauea cameras that returned a fresh image. Positions are the summit, not the cameras. Descriptions come from the USGS webcam page |
| TfL JamCams | list `api.tfl.gov.uk/Place/Type/JamCam`, images on the `jamcams.tfl.gov.uk` path of `s3-eu-west-1.amazonaws.com` | TfL Transport Data Service licence. Credit "Powered by TfL Open Data" | 60 s | About 889 cameras, only those marked available. The picture URL is fixed and its `Last-Modified` was about 2 min old. The video link is never used. Image host is limited to that one path |
| Digitraffic weather cameras (Finland) | list `tie.digitraffic.fi/api/weathercam/v1/stations`, images on `weathercam.digitraffic.fi` | CC BY 4.0. "Source: Fintraffic / digitraffic.fi, license CC 4.0 BY" | 120 s | Road weather stations that are gathering. The first main preset (`C` plus digits) is used. `Last-Modified` was about 1.5 min old. The proxy sends the header `digitraffic-user: LiveMap/live-desk` as Fintraffic asks |
| Hong Kong Transport Department | list on `static.data.gov.hk`, images on `tdcctv.data.one.gov.hk` | data.gov.hk terms: free to use, attribute the source | 120 s | About 1,015 cameras. Dataset says every 2 min. `Last-Modified` was about 1 min old. The list is XML, read with the small reader in `src/live/xml.js` |

News channels are listed in `src/live/feeds.js` (`NEWS_CHANNELS`, 16 channels in 10 countries). Each channel id was
matched to the broadcaster's name through YouTube's own channel feed. Ownership labels are one of State-run,
State-controlled, State-funded, Part state-funded, State-owned, Public broadcaster, Government agency, Commercial,
Mixed ownership or Not verified. Each carries a one-line basis that repeats only what its source page states, plus an
`ownership.source` https link (shown as "Ownership source") and a `checked` date. A channel whose owner or funder could
not be confirmed from a page is labelled "Not verified" with no source. Re-check the sources before launch. A label is
context, not a judgement of accuracy.

## Privacy and honesty rules in code

* `src/live/privacy.js` removes medical, aid, domestic, sexual, juvenile, suicide, mental-health, welfare, abuse, child,
  death and weapon-related call types, matched on the type text. The list errs wide and unknown types are kept.
* Only the type, a block address and a rounded position are kept. Narratives, details, dispositions, unit names and
  caller text are never copied. The adapter output has a fixed set of fields, tested.
* The second batch of feeds added more wide terms: battery, assault, kidnap, abduct, elder and vulnerable adult, Baker Act and Marchman Act, drug and narcotic, CPR, unresponsive, chest pain, allergic, drown, pedestrian and cyclist. Rows that are status or unit lines (available, patrol area, out of service, on break, in service, unit status, test) are not incidents and are dropped. As a side effect "Accident (minor)" is hidden because the existing `minor` term matches it. Tests assert that every row of every fixture passes the filter and that the field set never grows.
* A block address that is only "N BLOCK" with no street is dropped. Intersections are kept as the source writes them.
* Coordinates are rounded to three decimals (about 110 m). House numbers become "5000 block".
* A row with no position is listed and never placed. `0,0` counts as no position.
* Calls are not confirmed crimes. The desk says so on the Incidents tab and in the command output.
* Publication lag is measured from every row the source sent, including removed rows.
* A feed that fails shows Failed with the reason. A feed with older rows shows Stale. Empty results say they are not an all-clear.
* No camera picture is read, stored or analysed. Pictures are fetched by the browser from the operator.

## Wiring for the integrator

```js
import { mountLiveDesk } from './src/live/index.js';
const desk = mountLiveDesk({ map, L, getGlobe, host: document.getElementById('liveDesk'), getState, commands, announce, fetchJson, storage, onIncidents });
desk.open({ tab: 'incidents' }); // nothing loads or polls before open()
```

* Link `live-desk.css` after the other sheets. Every selector starts with `.live-desk`.
* Host: one empty element. The desk builds its own DOM.
* `fetchJson(url, { signal })` is called only for `/api/live-desk?...`.
* Place watch: pass `onIncidents(array)` or call `desk.onIncidents(callback)`. Both receive the normalised incidents.
  `toWatchEvents(array)` (exported) turns them into `{ id, title, lat, lon, occurredAt, ... }` for `src/alerts/place-watch.js`.
  `desk.getWatchEvents()` returns the current set.
* Commands: `live.open`, `live.cameras.near`, `live.incidents.near` (view or read) and `live.news.list` (read).
* Routes: `/api/live-desk` to `/.netlify/functions/live-desk` in `netlify.toml`, and a Worker case in `src/worker.js`
  calling `createLiveDeskResponse(request)` after the existing API guard.
* CSP (`netlify.toml`, `src/security-headers.js`): `frame-src https://www.youtube-nocookie.com`;
  `img-src https://webcams.nyctmc.org https://www.seattle.gov https://cctv.austinmobility.io https://volcanoes.usgs.gov
  https://s3-eu-west-1.amazonaws.com/jamcams.tfl.gov.uk/ https://weathercam.digitraffic.fi https://tdcctv.data.one.gov.hk`
  (the TfL entry is path limited on purpose; the S3 host serves many other buckets).
  `connect-src` needs nothing new: the page talks only to `'self'`. The proxy's allowed hosts are in
  `ALLOWED_PROXY_HOSTS`. Camera HEAD requests for image times use only the image hosts.

## Environment sources through the proxy

`/api/live-desk?kind=environment&source=tsunami|buoys` reads two NOAA sources that send no CORS header (`www.tsunami.gov`
Atom feeds and `www.ndbc.noaa.gov` text files) and returns plain JSON. Caches for 5 min. The parsers are in
`src/live/environment-adapters.js`. The layers that use them are in `src/overlays/packs/environment.js`; see
`docs/ENVIRONMENT_LAYERS.md`.

## Proxy limits

`/api/live-desk` calls fixed https hosts only, refuses redirects, times out at 8 s, reads at most 1.5 MB while streaming,
caches incidents for 60 s, camera lists for 10 min and image times for 60 s, and serves the last good copy marked
stale for up to 30 minutes when a source fails. A source may raise the byte limit for its own list (`maxBytes`, never above 4 MB): the TfL camera list needs it. Image time requests are limited to 12 ids from the operator's own list.

## Sources rejected

* Cincinnati: the real-time CAD dataset id is no longer served (404); the police calls dataset refreshes daily at 08:00 and the fire dataset found is history to 2021.
* Los Angeles: only yearly historic calls-for-service files (up to 2020). Nothing near real time found.
* New York NYPD calls for service: newest row was 2026-09-30, about 11 weeks old. NYC 311 is not an incident feed.
* San Francisco fire and EMS calls (`nuek-vuh3`): one row per unit and mostly medical. Skipped to keep the desk small.
* Caltrans CWWP cameras and lane closures: `cwwp2.dot.ca.gov` timed out from the build network on 2026-12-16 and again on 2026-12-17, so the schema could not be verified.
* NPS webcams: image hosts answered 403 to a plain request. Not verified, not included.
* USGS KIcam (Kilauea): image dated January 2024. Other cameras not on the USGS page were not used.
* Second batch, checked 2026-12-17:
  Cincinnati police calls refresh daily (about 23 h) and the fire dataset is history;
  Baton Rouge fire is daily and mostly EMS;
  LAPD calls for service, newest row 5 days old;
  Seattle Police 911 (`33kz-ixgy`), newest row 4 days old;
  Detroit police 911 (ArcGIS), edited daily, newest call about 22 h old;
  Tempe `Calls_For_Service`, last modified in July 2026;
  NYC: NYPD calls last updated 2026-11-05 and FDNY dispatch 2026-12-07;
  Chattanooga: no live portal found, police reports are daily;
  Bloomington IN: about a day old and no coordinates;
  Digitraffic traffic messages: mostly planned closures written in Finnish.
* Cameras rejected on 2026-12-17: Singapore LTA (data.gov.sg) because the image URL changes with every snapshot, so it does not fit a fixed picture URL and would need a list fetch per refresh; NZTA because the site is CC BY-NC 4.0 and all rights reserved and no open licence for the camera API was found.
* Ontario 511: needs a key. WSDOT and most state 511 APIs need a key.
* RT, Sky News Australia (channel id belongs to a different channel), ANI (id belongs to Aaj Tak), Africanews, Arirang and RTVE ids did not verify, so are not listed.

## Known limits

* A YouTube iframe cannot report whether the stream is live or embeddable to the page. The tile reports "player loaded"
  and always shows YouTube and broadcaster links. In an automated browser YouTube answered with "Sign in to confirm
  you're not a bot", so playback itself could not be confirmed there.
* The Cincinnati-style delay problem applies to New Orleans and Montgomery County: they are history, not live.
* Dallas rows cannot be mapped, so "Near me" cannot include them.
* Orlando Police has no licence text on the city page, and Toronto, Orlando and NSW rows were captured as one sample each, so their usual lag range is a single reading.
* The VicEmergency feed URL is the one the VicEmergency site itself uses. The help-centre page about feed access was blocked to scripts, so its terms of use for automated clients could not be read; the CC BY 3.0 AU licence comes from the state emergency data page.
* TfL's licence text mentions registering for an app key. Anonymous access works and is rate limited; no registration was done.
* Camera image time is exact only for operators that send `Last-Modified`.
* Ownership sources were opened and read on 2026-12-16. Some are independent references (State Media Monitor, Reporters Without Borders, Reuters Institute, EBSCO) rather than the broadcaster's own page, and the Euronews page lists shareholders without describing them.

Tests: `node --test tests/live-desk-*-tests.mjs`.
