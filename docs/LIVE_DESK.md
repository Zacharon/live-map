# Live desk

Lane F of the expansion plan. News video, public cameras, dispatch-call incidents and a wire list, all from free
public sources. Code is in `src/live/`, the proxy is `src/api/live-desk-response.js` with
`netlify/functions/live-desk.mjs`, styles are in `live-desk.css`, tests are `tests/live-desk-*-tests.mjs`.
Facts below were checked on 2026-12-16. Lag is also measured at run time and shown on every feed.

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

Cameras:

| Source | Host | Terms | Refresh | Notes |
| --- | --- | --- | --- | --- |
| NYC DOT | `webcams.nyctmc.org` | Public DOT site, no licence text found | 60 s | About 975 online cameras. Image time not published |
| Seattle SDOT | `web.seattle.gov` list, `www.seattle.gov/trafficcams/images` images | City public page, no licence text found | 60 s | About 650 cameras. Time from file header |
| Austin | `data.austintexas.gov` `b4k4-adkb`, images on `cctv.austinmobility.io` | Public Domain (portal metadata) | 120 s | City says video is not recorded. Some images are days old and show as stale |
| USGS HVO | `volcanoes.usgs.gov/cams/<code>/images/M.jpg` | US Government work | 120 s | Ten Kilauea cameras that returned a fresh image. Positions are the summit, not the cameras. Descriptions come from the USGS webcam page |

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
  `img-src https://webcams.nyctmc.org https://www.seattle.gov https://cctv.austinmobility.io https://volcanoes.usgs.gov`.
  `connect-src` needs nothing new: the page talks only to `'self'`. The proxy's allowed hosts are in
  `ALLOWED_PROXY_HOSTS`. Camera HEAD requests for image times use only the image hosts.

## Proxy limits

`/api/live-desk` calls fixed https hosts only, refuses redirects, times out at 8 s, reads at most 1.5 MB while streaming,
caches incidents for 60 s, camera lists for 10 min and image times for 60 s, and serves the last good copy marked
stale for up to 30 minutes when a source fails. Image time requests are limited to 12 ids from the operator's own list.

## Sources rejected

* Cincinnati: the real-time CAD dataset id is no longer served (404); the police calls dataset refreshes daily at 08:00 and the fire dataset found is history to 2021.
* Los Angeles: only yearly historic calls-for-service files (up to 2020). Nothing near real time found.
* New York NYPD calls for service: newest row was 2026-09-30, about 11 weeks old. NYC 311 is not an incident feed.
* San Francisco fire and EMS calls (`nuek-vuh3`): one row per unit and mostly medical. Skipped to keep the desk small.
* Caltrans CWWP cameras and lane closures: `cwwp2.dot.ca.gov` timed out from the build network, so the schema could not be verified.
* NPS webcams: image hosts answered 403 to a plain request. Not verified, not included.
* USGS KIcam (Kilauea): image dated January 2024. Other cameras not on the USGS page were not used.
* Ontario 511: needs a key. WSDOT and most state 511 APIs need a key.
* RT, Sky News Australia (channel id belongs to a different channel), ANI (id belongs to Aaj Tak), Africanews, Arirang and RTVE ids did not verify, so are not listed.

## Known limits

* A YouTube iframe cannot report whether the stream is live or embeddable to the page. The tile reports "player loaded"
  and always shows YouTube and broadcaster links. In an automated browser YouTube answered with "Sign in to confirm
  you're not a bot", so playback itself could not be confirmed there.
* The Cincinnati-style delay problem applies to New Orleans and Montgomery County: they are history, not live.
* Dallas rows cannot be mapped, so "Near me" cannot include them.
* Camera image time is exact only for operators that send `Last-Modified`.
* Ownership sources were opened and read on 2026-12-16. Some are independent references (State Media Monitor, Reporters Without Borders, Reuters Institute, EBSCO) rather than the broadcaster's own page, and the Euronews page lists shareholders without describing them.

Tests: `node --test tests/live-desk-*-tests.mjs`.
