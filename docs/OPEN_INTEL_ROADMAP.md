# Open intelligence roadmap: news aggregator, place alerts, investigations

Written 2026-12-06. Goal: Live Map as an open-source mix of a news aggregator, a Citizen-style "what's happening near me" app and a Palantir-style investigation tool, built only on public sources whose terms allow it.

Most of the backend already exists: GDELT discovery and 24 official RSS feeds (`src/data/providers/gdelt.js`, `feed-registry.js`), storyline and incident clustering, a typed knowledge graph, an investigation workbench with case export, and opt-in aircraft and vessel adapters. The work below is mostly surfacing that, plus a few new adapters and one small server job for push alerts.

Every item keeps the rules in `AGENTS.md`, `CONTEXT.md` and `docs/SECURITY_INVARIANTS.md`: no invented geography, trend volume is never verification, no full article text, provider keys stay server-side, and private people are never entities.

Status key: **Done in this PR**, **Next**, **Later**.

## Order

| # | Item | Why this order | Status |
| --- | --- | --- | --- |
| 1 | Story feed on the map | Uses data already collected; no new terms | First pass done in this PR |
| 2 | Watch a place | Same; turns the alert preview into a feature | Done: browser alerts, and push for saved searches ([ALERTS_WHEN_CLOSED](ALERTS_WHEN_CLOSED.md)) |
| 3 | Local incident feeds | Gives place alerts something local to match | Next |
| 4 | Entity pages and link graph | Needs stories (1) as input | Pages done for countries, organisations, leaders and reports ([COUNTRY_PACK](COUNTRY_PACK.md)); ships, aircraft and the graph are Next |
| 5 | Globe-first layout with one card | One card for stories, incidents, entities | Next |
| 6 | Investigation cases from the card | Needs the card (5) | Later |
| 7 | Live planes and ships | Adapters exist; needs hosted keys and budgets | Later |
| 8 | 3D by default | After globe load times are measured on hosting | Later |
| 9 | Share links for everything | Small once 4 to 6 have stable ids | Later |
| 10 | MCP server | Read-only API over stories, entities, watches | Later |
| 11 | Satellites, weather overlays, sensor looks, data credits | Polish | Later |

---

## 1. Story feed on the map

**Goal:** each item in Open reports is a story, not one article: headline, every outlet that covered it, first and last seen, the reports themselves, and a place on the map.

**Done in this PR**

- `src/intelligence/story-feed.js` builds stories from existing storylines and observations: outlets with report counts, first and last seen, up to 25 reports with safe links, and places named in the headlines.
- Places are country names found in headline text (four letters or more, capitalised, longest match wins). They are labelled "named in a headline" and never become event coordinates. Stories that name no place say so and stay off the map.
- The Open reports tab shows story cards; the map shows a count per named country. Clicking a count or a place button frames the country and filters the stories.

**Next steps**

1. Draw story counts on the 3D globe too (`src/map/globe-controller.js`), same label and wording.
2. Add places below country level only from a source that states them (GDELT GKG locations, an official feed's area), stored with that source and a precision field. Never geocode headline text below country level.
3. Merge official RSS items and GDELT articles into the same story when they share the storyline key, so a story can show "Official: NHC" beside the outlets.
4. Add a "Stories" filter by verification state (unverified, corroborated, confirmed by a primary source).
5. Browser check on a deploy preview: phone layout, keyboard order through the story cards, screen reader reading of the facts list.

**Done when** a person can open Open reports, see who reported a story and when, read the original links, and find the countries it names on the map, with nothing presented as more certain than the sources make it.

## 2. Watch a place

**Goal:** "tell me when something is reported near home."

**Done in this PR (step one)**

- `src/alerts/place-watch.js`: watches with a name, center and radius (25, 100, 250 or 500 km), stored in this browser only, up to 10.
- "Watch a place" panel in the report drawer uses the map center. The map draws a dashed circle per watch.
- After each successful live load the page checks mapped reports against each watch. The first check marks what is already there as seen, so a new watch never floods. Each report alerts once.
- Alerts show in the panel and, if the person allows it, as browser notifications (3 per refresh, then one summary). Clicking one opens the report.
- Only records with real coordinates can match. Discovery leads and non-geographic records never do.

**Real push, works with the tab closed: done 2026-12-24** for saved searches, see [ALERTS_WHEN_CLOSED](ALERTS_WHEN_CLOSED.md). It differs from the plan below in one way: the key pair is made by the server and kept in its database, not set as a Cloudflare secret, so the owner has nothing to set up.

The plan as written:

1. Add a Web Push service worker (`sw.js`) and a subscribe button. Generate VAPID keys and keep the private key in Cloudflare secrets only.
2. Store subscriptions and watches server-side: Cloudflare D1 table `place_watches (id, subscription_hash, lat, lon, radius_km, created_at, last_seen_cursor)`. No account, no email; a subscription is the identity, and deleting it deletes the watch.
3. Add a Cloudflare Cron Trigger (every 5 minutes) in `src/worker.js` that reads the current event snapshot once, matches every watch with the same `checkPlaceWatch` logic, and sends pushes. Reuse `/api/changes` cursors where stored USGS is on.
4. Rate-limit pushes per subscription (for example 10 per hour) and drop subscriptions that return 404 or 410.
5. Add to `docs/API_CONTRACTS.md` and `docs/SECURITY_INVARIANTS.md`: new `POST /api/watches` and `DELETE /api/watches/:id`, bounded JSON bodies, public API guard, no location stored at more than 3 decimal places.
6. Privacy note on the panel and in `docs/DATA_RETENTION_AND_PRIVACY.md`: what is stored, for how long, and how to delete it.

**Cost check:** Cloudflare Workers Free includes Cron Triggers and D1 within free limits. Confirm limits before turning it on; do not add a paid plan without approval.

**Done when** a watch created on a phone alerts with the browser closed, can be deleted from the same device, and stores nothing that identifies the person.

## 3. Local incident feeds

**Goal:** street-level incidents (fire and medical calls, traffic, power) where a city publishes them openly.

**Steps**

1. Pick three cities with open real-time feeds and written terms. Start with Seattle Real Time Fire 911 Calls (Socrata, updates about every 5 minutes); check the city's open data terms before enabling.
2. One adapter per publisher in `src/data/providers/` from `docs/PROVIDER_ADAPTER_TEMPLATE.md` (or `scripts/create-provider.mjs`), gated by `providerActivation` with `*_ENABLED` and `*_TERMS_REVIEWED` env vars.
3. Registry entry in `src/sources/master-source-registry.js` with license, attribution, cache and retention guidance, and limitations ("calls, not confirmed incidents").
4. Viewport-limited, cached, capped requests like the moving-object routes. Generalise or drop any address that points to a home (medical calls).
5. Add state 511 traffic incidents and utility outage maps only where the terms allow reuse.
6. Do not use PulsePoint, Broadcastify or the Citizen app's data: they are proprietary.

**Done when** at least one city's calls show on the map with attribution, source status on `/diagnostics`, and place watches alert on them.

## 4. Entity pages and link graph

**Goal:** a page for every country, organization, place, vessel and aircraft that lists every story and event it appears in, with a small graph of what is connected.

**Steps**

1. Entity model in `src/intelligence/knowledge-graph.js`: `entity:{type}:{id}` for countries (from `src/data/countries.js`), organizations, places, vessels (MMSI) and aircraft (ICAO hex). Public officials only in their public role; no private people.
2. First source: countries from story headlines (done in item 1) and event country fields. Second: GDELT GKG organizations and locations from the free 15-minute files, fetched by a scheduled job into D1, not per page view.
3. Relationships use the existing typed edges (`supports`, `possible_association`, and so on) with evidence ids. Co-mention never creates identity or causality.
4. Entity page `entity.html?id=...`: summary, timeline of stories and events, the graph capped by `GRAPH_BUDGETS`, and source links.
5. Link entity chips from story cards and the event inspector.

**License:** GDELT allows any use with credit to the GDELT Project and a link to gdeltproject.org; show that on every entity page.

**Done when** clicking "Sudan" on a story opens a page with that country's stories, events and connected organizations, each with sources.

## 5. Globe-first layout with one card

**Goal:** the map fills the screen; stories, incidents, entities and contacts all open the same card.

**Steps**

1. One card component (`src/ui/selection-card.js`) with slots for title, status chips, facts, sources and actions. Inspector, story card and contact detail render through it.
2. Collapse the left filter drawer by default on desktop; keep the right drawer for lists.
3. Keep `DESIGN.md` rules: chart look, magenta only for selection and focus, nothing below 12px, 44px targets on phones.
4. Phones keep list-first with the card as its own screen (`src/ui/detail-sheet.js`).

**Done when** every clickable thing on the map opens the same card with the same layout.

## 6. Investigation cases from the card

**Goal:** pin stories, events and entities into a case, add notes, see a timeline, export it.

**Steps**

1. "Add to case" on the card writes to the existing workbench (`src/ui/investigation-workbench.js`) using `case-io.js` records.
2. Case timeline view built from pinned items' times.
3. Notes are the person's own text, stored locally; export keeps evidence links and the review binding fields from `CONTEXT.md`.
4. Import a case file and show what changed since export.

**Done when** a person can build a case from five stories and two events, export it, re-import it and get the same case.

## 7. Live planes and ships

**Goal:** contacts on the map from open sources.

**Steps**

1. adsb.lol is the first aircraft source (ODbL; attribution and share-alike apply to the data). Enable on hosting with `ADSB_LOL_ENABLED` and `ADSB_LOL_TERMS_REVIEWED` only after the terms check is written down.
2. Ships from Digitraffic (Finland, open) first; AISHub only with its member terms.
3. Keep the existing viewport limits, caching and caps; never poll globally.
4. No owner lookups for private aircraft and no inferred cargo or behaviour (`AGENTS.md`).

**Done when** zooming into the Baltic shows ships and aircraft with source, time and staleness, and `/diagnostics` shows their budgets.

## 8. 3D by default

**Steps**

1. Measure hosted globe load (tile queue, first frame) on a deploy preview, phone and desktop.
2. Make `mapMode=3d` the default on wide screens only if first frame is under about 2.5 s on a mid-range laptop; keep 2D as the phone default.
3. Keep the `?mapMode=2d` escape hatch and remember the person's choice.

## 9. Share links

**Steps**

1. Add `story`, `entity`, `case` and `watch` URL parameters beside the existing `lat`, `lon`, `zoom` in `src/map/view-state.js` and `syncUrlState`.
2. A shared watch link shares only the center and radius, never the person's alerts.
3. "Copy link" on the card.

## 10. MCP server

**Goal:** let AI agents ask Live Map questions ("stories naming Sudan in the last day").

**Steps**

1. Read-only tools: `list_stories`, `get_story`, `list_events_near`, `get_entity`, `list_sources`. They call the existing public APIs, so they inherit rate limits and the public projection.
2. Start as a local stdio server (`scripts/mcp-server.mjs`); add a remote endpoint on the Worker later.
3. No write tools and no watches until push watches (item 2) have their privacy rules in place.

## 11. Later polish

- Satellites from CelesTrak orbital elements, labelled "calculated from dated orbital elements."
- Weather overlays from NOAA or Open-Meteo where the terms allow tiles.
- Sensor-style looks (thermal, night vision) as optional map styles; God's Eye View's MIT shaders can be reused with its copyright notice (`docs/GODS_EYE_VIEW_REUSE.md`).
- A data credits button that lists every active source and its license.

## Sources to avoid

PulsePoint, Broadcastify and the Citizen app (proprietary); full article text (copyright); NewsAPI.org's free plan (development only); TeleGeography cables and other non-commercial datasets.
