## 2026-12-29 - Wait for the More menu to open in the phone browser test

On a busy machine the test could try to click Space while the menu was still below the screen. It now waits for More to expand and finish sliding into view before clicking Space or Markets. Both clicks still have to reach the visible button. The site itself is unchanged.

## 2026-12-27 - One silent source no longer slows down every visitor (branch perf/slow-source-20261227)

- NASA EONET stopped answering several times that day. Each request for the feed then took 8 seconds instead of half a second, because every one of them asked it again and waited.
- Now one request waits. For the rest of a minute the others show that the source is down, with its last good reports marked old, and do not wait. Then one request asks again.
- A source that fails within 4 seconds is still asked again by the next request. The price: a source that was silent can come back up to a minute late.

## 2026-12-27 - Limits on what a source may send, and clearer answers when something is missing (branch fix/small-honest-fixes-20261227)

- The server stops reading a source's answer at 16 MB (32 MB for the NASA fire list). Before, five of its requests had no limit. The largest answer that day was 2.7 MB. A source that sends more counts as failed, and its last good reports stay.
- CISA's cybersecurity advisories arrive again. Their feed is 3 MB, and the limit for feeds was 1 MB, so it was refused every time.
- OpenSky's time limit also covers an answer that starts and then stops.
- Where a host has no aircraft and vessel service, as on the Cloudflare copy, the page says so and stops asking. Before, it said "Awaiting source" for ever. A failed service is named too.
- An unknown address under `/api/` is a JSON `404` on Netlify as well, not a web page.
- Measured and left alone: a smaller feed for the map page. Leaving out everything it holds twice would save 18 of 202 KB sent and 3 ms of reading. The full answer (12.6 MB) is read by no page of this site, only by others.

## 2026-12-26 - Checks that fail only when something is wrong (branch chore/steady-local-tests-20261226)

- A browser test no longer fails because Windows still holds the closed browser's temporary folder. That took up to half a minute on a busy PC, even after a forced stop. The folder is left, and later runs delete the old ones.
- The deadline test compares each deadline with a plain timer that runs beside it, so a busy PC no longer fails it. With six copies at once the old test failed three times, the new one never. One old limit could never catch the fault it named, and is gone.
- While the track of an aircraft or vessel is replayed, a click on "Pause", "Latest" or a sample always counts. The panel was rebuilt every 1.1 s, which dropped a click that spanned it, and the buttons jumped by 73 pixels after the first step. A test that seemed unsteady had found this.
- The timer that sends alerts and the notification itself now have tests. Before, both could be removed with every test green.
- A test file that nothing runs now fails the tests.
- Both secret scans know this project's own key names, such as `FRED_API_KEY`. Before, they passed them.

## 2026-12-26 - Outages are no longer counted as quiet (branch fix/honest-source-health-20261226)

- A source that answers with an error message or a web page now counts as down. Before, 25 of 26 sources then said "Live, 0 reports", and the first screen said nothing was reported nearby. The last good reports are kept and marked old.
- The Cloudflare copy no longer serves `.git`, `node_modules`, tests, scripts and settings (`.assetsignore`).
- Netlify also skips the build when only development packages, `golden/`, `.agents/` or the lint rules change. That would have saved 9 of 28 builds in December, 135 of 420 credits.
- GitHub now refuses a merge to `main` until `validate` and `golden` pass.

## 2026-12-26 - The page no longer contradicts its own data (branch fix/honest-labels-20261226)

- Space weather is ranked by NOAA's own scale. Before, any message with the word "warning" counted as high: 40 of the 67 messages of that day, most of them for weak activity. Cancelled messages now count as over.
- When a source is down, an empty list says so. Before, it blamed the visitor's filters.
- A warning that was sent now and starts later is no longer "time not reported", or left out by the map assistant. It says "starts in 20 h".
- A second search in the Source Explorer starts from all sources again. Before, it searched only what the first one had left.
- SEC filings stay in the list after the first request, and GDELT storylines keep their time. Both sources are off unless they are set up.
- The Weather guide points to the radar and forecast tools, and six layers that are served are no longer called "Planned".

## 2026-12-25 - Alerts hold up under load (branch claude/closed-page-alerts-20261225)

- One internet address can take ten new places a day, and requests that arrive together cannot pass the total of 500.
- Push addresses that fail step aside and are dropped after six failures in a row. They no longer hold up the others.
- A run counts its work, stops before Cloudflare's limit and goes on a minute later. The timer now runs every minute.
- Preview builds neither take nor send alerts. Pages on Netlify call the Cloudflare copy directly.
- The server no longer stores the name of a place, and the page says what is stored, for how long and how late an alert can be.

## 2026-12-26 - One answer to which host does what (branch chore/one-host-story-20261226)

- Netlify is production, and Cloudflare runs a second copy and the alerts. Six documents said otherwise or named only one host.
- A test holds the contract table against both hosts. It fails when a route exists on one host only and the table does not say so, or when a page calls an address that a host lacks and nobody wrote down what a visitor sees there.
- The task queue holds open work only, 454 words instead of 3,759. The old one is kept word for word in `NEXT_TASK_QUEUE_ARCHIVE.md`.

## 2026-12-24 - Follow links step by step, and a connection for AI agents (branch t3/live-map-links-mcp)

- Every profile page has a Links view. Press a country, organisation, leader or report to add what it is linked to; each link says why. The same links are in a list.
- `/api/mcp` lets an AI agent search reports and read profiles over the Model Context Protocol. It is read-only, needs no key and says what could not be checked. Tested with the official clients for the protocol of 2026 and the one before.

## 2026-12-24 - Saved searches and alerts while the page is closed (branch t3/live-map-alerts)

- The report list has a filter by words and by seriousness, and "Save this search" keeps it with its kinds and place. Saved searches say how much is new since the last look.
- "Alert me" sends notifications while the page is closed. A timer on the Cloudflare copy reads the feeds; no account, no paid service, no library.
- The site can be added to a phone's Home Screen, which iPhones need before they allow notifications.
- A free D1 database on Cloudflare, `live-map-push-db`, holds the subscriptions. The first preview build created it.

## 2026-12-24 - News by town and past weeks (branch t3/live-map-news)

- The first screen and the country pages show attacks, explosions and protests from the world's headlines, at town level where a headline names a town. A row links to the outlets and says a program found it.
- A date under the globe opens any past week since January 2026, from the archives of USGS and GDACS. The address keeps the week.
- CAIRN builds both and publishes them on this repository's releases. Until its first run the pages say news is not covered.
- The list's first order is now called Top: serious reports, then what most outlets report, then the rest. US weather warnings no longer fill it.
- The first real country pack from CAIRN is published, and the Cloudflare copy of the site reads it.

## 2026-12-26 - The feed no longer asks every source for every visitor (branch perf/keep-source-answers-20261226)

- A source's answer is used again until that source is due for its next refresh: 2 minutes for earthquakes, storms, wildfires and US weather warnings, 10 for GDACS. A server that is already running then answers in about 0.1 seconds instead of 1 to 2 (measured on a PC against the real sources).
- A source that fails is asked again by the next request, and an incomplete answer after 5 minutes at most.
- "Checked ... ago" on the first screen and the profile pages now gives the age of the oldest answer shown, not of the page.

## 2026-12-25 - Wrong facts corrected (branch claude/wrong-facts-fixes-20261225)

Each has a test in `tests/wrong-facts-tests.mjs` that fails on the old behaviour:
- A report's country is no longer guessed from two-letter words. "Pinnacles, CA" was counted for Canada, "SE of Chiniak, Alaska" for Sweden and "New Mexico" for Mexico, and the country scores used that.
- The countries page no longer shows 7-day and 30-day changes. No earlier score is stored, so those numbers were made up from today's reports.
- The score dialog lists the blocks the score is built from, not five weights it never used.
- A strait is not called closed because a notice says "not closed" or mentions a closed road.
- Reports without a position are no longer joined into one incident because their distance could not be measured.
- Market data the server marked old stays marked old when it is read again within a minute.
- Marker tooltips give the age at the moment they open.
- Space weather alerts are titled with their headline, and news leads keep the time GDELT gave.
- The map assistant tells ports from airports, names the layer it switched on and counts old reports over all matches. It refuses a geofence over the limit instead of reporting success.
- Marking an alert read no longer hides reports of that severity, and a 3-day window is not labelled 7d.

## 2026-12-23 - Pages for countries, organisations, leaders and reports (branch t3/live-map-profiles)

- `/profile` has a linked page for 250 countries and territories, 22 organisations, their heads of state and government, and each report of the week. The first screen links to them.
- A country page shows who runs it, seven figures over twelve years, people killed in conflict by month, neighbours, memberships and the reports inside its border.
- A leader is named only when Wikidata and the CIA's World Leaders list agree. Otherwise the page says the sources differ.
- `/api/country-pack` picks up a new fact file from this repository's releases, so weekly updates from CAIRN need no deploy. The copy in `data/profiles/` is the fallback.
- `docs/PRO_GAPS_PLAN.md` lists what Palantir, Liveuamap, God's Eye View, World Monitor and Fincept still have that Live Map does not.

## 2026-12-23 - One Earth, one console (branch t3/live-map-nearby-clarity)

- Every map now shows the same planet: relief, sea floor, and night where it is night, with NASA's 2016 city lights. It follows the time control. The first screen's Earth costs 191 KB in two requests, where the old picture took 358 KB in 32.
- The first screen has a globe with the week's reports, a time strip that plays the week, and a list by seriousness or time.
- The workspace is docked: tool rail, map, report column, time strip. An open report leads with its numbers, then what else happened within 300 km.
- Sources, Countries, Diagnostics, About and the 404 page use the same dark theme as the map.
- CARTO's dark tiles stopped working without a key and were replaced by Esri's keyless tiles.
- Searching "M5" or "M6.2" finds earthquakes of that magnitude.
- The header names the missing sources instead of saying "Partial data".
- Floods, droughts, storms and tsunami alerts from GDACS are back. Its old address had moved, and the old request only ever returned its serious alerts. One cyclone or quake reported by two agencies counts once, and the page says that long events are listed only if they began this week.

## 2026-12-21 - One job first: what happened near a place (branch t3/live-map-nearby-clarity)

The bare address now opens a short "near a place" screen. The full workspace is unchanged in scope and sits behind **All tools** (`/?view=explore`); saved and shared links still open it. No tool was deleted. `/api/events` gained `fields=brief`.

Fixes, each with a test in `tests/nearby-clarity-tests.mjs` or `tests/near-page-tests.mjs` that fails on the old behaviour:
- Group headers count critical and high reports separately.
- An advance notice dated weeks ahead no longer stretches the report timeline into the future.
- A remembered topic tab is applied, not only highlighted, so Conflict no longer lists weather bulletins.
- Two different earthquakes close in time and place stay two reports, and magnitudes use one severity scale. Stored USGS records may show one `severity-band-change` after this.
- US weather alerts without a shape are no longer drawn at a made-up point in Kansas. Weather service test messages are dropped. Planned burns are not rated high.
- Weather titles name the warning and the area instead of the raw bulletin text.

## 2026-12-17 - Professional features (branch feature/pro-features-20261217)

Four tools join the Tools panel: forecast, flights and ships, investigate, and alerts, plus a command search (Alt+P). Market widgets gain company accounts, insider filings, a screener, country statistics and chart studies. Data layers gain UCDP conflict events and six environment layers; the live desk gains six incident feeds and three camera networks. New routes: `/api/forecast`, `/api/traffic`, `/api/research`. The page policy gained the hosts those layers and cameras read. An ECB rate series that is slow or down no longer takes the other rates with it. The plan and what stays out is in [PRO_GAPS_PLAN](PRO_GAPS_PLAN.md).

## 2026-12-16 - Map tools (branch feature/contest-map-20261212)

One Tools panel (`src/ui/tool-desk.js`) holds seven tools that share one command registry (`src/agent/commands.js`): data layers, radar and wind, live desk, market widgets, cockpit and space, draw and measure, and the map agent. New routes: `/api/weather`, `/api/market-data`, `/api/live-desk`, `/api/orbit-catalog`, `/api/agent` (owner-only, off by default, Netlify only). The page policy gained the image, tile and data hosts these tools read, plus `youtube-nocookie.com` frames. No paid service and no new key is required. Limits are listed in each tool's doc.

## 2026-12-07 - Golden-path checks and regression fixes (branch audit/golden-paths-20261207)

Seven golden paths (events API, change feed, map feed, sources, country risk, moving objects, place watch) are listed in `golden/paths.json`, each with one end-to-end test through the real entry point (real handlers and pages in headless Edge or Chrome, seeded PGlite for the change feed, upstream network stubbed), its other tests, and a model. The change feed has a TLA+ spec (`golden/specs/ChangeFeed.tla`) with two broken configs that must fail; the others have fast-check property tests. `golden/specs.lock.json` pins every modelled file; `node scripts/golden.mjs affected` follows the import graph, so a docs change runs nothing and a shared helper runs every path that uses it. Planted bugs (a stale-response gate, an expired cursor accepted at the floor) each fail the proofs by themselves.

New gates in CI: `npm run guard` (no disable comments, skipped tests or bypass flags; guard-file changes need the owner's `guard-approved` label), `npm run lint` (oxlint 1.96.0, rules in `.oxlintrc.json`), `npm run test:unit` (includes the platform suite and `tests/*-tests.mjs`; 7 test files that ran nowhere now run), and the golden job. The validate job moved to Node 22 and the validator to offline fixtures. Four ADRs in `docs/adr/`; `AGENTS.md` is now 56 lines and points at them. The data and source rules moved verbatim to `docs/DATA_AND_SOURCE_RULES.md`.

Behaviour fixes (each with a failing test first):
- Events API: OPTIONS returned a TypeError on every route (now 204). Request budgets remain diagnostic. The Pages route gained the rate limit and body limit. `major-provider-outage` is reachable. One deadline covers the whole request, including the stored read and cache I/O. Invalid NWS clocks no longer hide a valid one.
- Change feed: a title-only correction after retention no longer surfaces as `severity-band-change`. Withdrawing an absent record writes nothing. `/api/changes` has 2-second timeouts.
- Country risk and sources:
  - `?country=` keeps its distribution warnings, and UK resolves.
  - Unknown codes return 404; `JPNX` no longer becomes Japan.
  - Scores no longer read the clock.
  - `noaa-swpc` is `partial`, matching the master registry; `acled`'s status is valid.
  - Diagnostics shows budget limits.
  - The false-valued source filters work.
  - Source Explorer shows attribution, and the countries page says the scores are not an official rating.
- Moving objects: an OpenSky failure no longer crashes the route (other providers still answer; all failing gives a JSON 502). OpenSky has a 12-second timeout. `0,,1,` and boxes wider or taller than 40° are rejected. `limit` no longer splits the cache.
- Place watch and map feed: corrupt saved watches, priming on empty data, more than 500 matches and id-less reports no longer cause alert storms or misses. A mocked Android test covers in-page fallback. Presets, saved views and Clear filters refetch when the time window changes. The cached fallback no longer reports sources as live.

Removed: `operator-polish.css` (2,041 lines, linked from nothing), 19 README-only folders, 5 modules only tests used, and 19 one-off QA scripts. Runtime JS is about the same size, because the fixes added roughly what the dead modules removed; the refactor cuts are queued. No deploy.

## 2026-12-07 - Globe page generator keeps line endings (branch fix/globe-page-eol-20261207)

`scripts/build-globe-page.mjs` inserted two lines with a bare LF. In a checkout made before `.gitattributes` (existing worktrees and branches), `index.html` is CRLF, so the generated page came out mixed and the exact-match globe test stopped the rest of the platform suite. The two inserted lines now use the input's line ending; a new test proves CRLF input yields no bare LF. LF checkouts produce the same `globe.html` as before. No page, API or route changed.
No deploy.

## 2026-12-07 - Repaired free feeds and Bluesky (branch fix/free-feed-sources-20261207)

The four RSS groups were partial because ten configured feeds failed. Dead or refused entries are replaced with working official feeds or removed (UN News Peace and Security, NOAA SPC watches, CDC newsroom Atom, NSF news, NASA Science Earth feed in; NATO, State Department, WHO outbreak news, ReliefWeb updates and UNOCHA news removed). Bluesky now reads the author feeds of two verified official accounts (National Weather Service, WHO) instead of the keyword search Bluesky refuses. Details in [source status](SOURCE_STATUS_2026-12-07.md#repairs-on-2026-12-07). No route, API shape, status value, key or Netlify setting changed.
No deploy.

## 2026-12-07 - Repository hygiene and deploy-skip rule (branch chore/repo-hygiene-20261207)

Nothing a visitor sees changes. `.gitattributes` makes text check out as LF, so a Windows checkout no longer fails the generated-page test, which stopped the rest of the platform suite ([one-time step for existing checkouts](LOCAL_VALIDATION.md#line-endings)). The validator skips agent worktrees under `.claude/`, with a planted-token test proving real paths are still scanned. Screenshots and logs under `artifacts/` and `outputs/` (26 files, 6.3 MB) are no longer tracked, so the site stops serving them. Deleted: `vendor/cesium/index.cjs` (4.8 MB, never loaded) and four modules nothing imported. God's Eye View attribution now matches the fork's current license.
Deploy behaviour changed: Netlify now skips the build when a merge changes only docs, tests, CI or tooling, because each production deploy uses 15 of the plan's 300 monthly credits. Every other change, and any doubt, still builds (README "Deploy cost").

## 2026-12-07 - Sensor console layout fixes and phone shell (branch fix/sensor-mobile-layout-20261207b)

Fixes for the redesign above, found on the live site. The light chart's ruler border no longer shows in the dark theme (it drew black and white dashes down the window edges). The 2D map can't zoom out past the point where the world fills its height, and panning stops at the poles, so the empty band above the tiles is gone; zoom moves in quarter steps so the world view still fits. On desktop the World/Refresh toolbar no longer sits on top of the Layers/Reports/Reset bar. Loading skeletons, the feed error card, cluster counts, selected filter chips, dark buttons, row hover tints, placeholders and disabled text now use theme colours instead of fixed light ones. A feed or basemap error card on the map replaces the title box instead of covering it. On phones and tablets the theme switch moves into the Tools menu (it fell into an extra row over the coverage chip), the chip stays on one line and the Map/Reports tabs reach 44px. Tablets (761 to 900px) drop the preset row like phones. On desktop the layer guide and globe buttons move out from under the header and report panel.

Phones (700px and below, and landscape phones) get a new shell (`src/ui/phone-shell.js`): one 56px top bar, the map, and a bottom tab bar (Map, Reports, Filters, More) with one sheet open at a time. The map now starts 56px from the top instead of 204px, and a 844x390 landscape phone keeps 278px of map instead of under 190px. Reports and Filters are the existing drawers shown as sheets; More takes the section tabs, scope row, map title box, map key and World/Reset, moved there by the script rather than copied. The phone-only header, scope, title box and map button rules this replaces are deleted, and the shared 900px rules are split into a shared block and a tablet-only block, so tablets (701 to 900px wide, taller than 600px) look as before. The phone's duplicate Reports and Layers map buttons and the mode strip are gone. No API, function, provider or route changed. Checked locally in Chromium at 320, 360, 390, 430, 768, 844x390 and 1366 wide in both themes, and on the PR deploy preview with live data.
No deploy.

## 2026-12-07 - Shorter coverage chip, named RSS feed failures (branch fix/source-status-chip-20261207)

The chip read "11 live feeds · 6 with problems · 11 off" and wrapped to three lines on a phone. It now reads "12 live · 4 partial · 1 down"; switched-off sources are counted in the popover and on /diagnostics, never in the label and never as live. A source that still returned records (fresh or cached) after a failure is partial; one with nothing to show is down. The RSS groups' degraded status was correct: real configured feeds fail (404, 403, 406, oversize, cross-origin redirect). Their status message was the standing "metadata-only" note, which hid that; it is now one line naming each failed feed and a sanitized reason, replacing one generic warning per feed. Bluesky's 403 is the AppView refusing unauthenticated searchPosts; left visibly down. See [source status](SOURCE_STATUS_2026-12-07.md).
No API shape, status value or route changed.

## 2026-12-07 - Two CodeQL high alerts fixed in feed text handling (branch fix/codeql-escaping-20261207)

Feed entities are now decoded once, in one pass: `&amp;lt;script&amp;gt;` in a title stays the text `&lt;script&gt;` and no longer turns into `<script>`. The tag stripper for feed and GDELT excerpts no longer matches tags with patterns; it reads the fragment the way a browser does, so `</script foo>`, `<script >` and tags that never close can no longer leave script text or a half tag behind. Pages already escaped this text on output, and still do. A less-than sign in ordinary text ("2 < 3") is now kept.
No API shape, route or provider status changed. Two other high alerts remain, both in developer scripts (`scripts/runtime-usgs-stored-browser.mjs`, `scripts/check-cloudflare-functions.mjs`).

## 2026-12-07 - Sensor console redesign (branch design/sensor-redesign-20261207)

The map now sits behind everything in a dark console theme, with the toolbar, scope bar, context box and report feed floating over it as glass panels. A Light/Dark button switches back to the chart theme and the choice is saved. New view modes (Normal, Night vision, Thermal, Scanlines) recolour the basemap only, never the markers; the idea comes from God's Eye View, and no upstream code was copied. A first visit now fits the whole inhabited world into the part of the map the feed doesn't cover, and the 2D map can zoom out to level 1. The world view shows medium severity and up (60 markers), regional shows low and up (160), local 300, so a busy day no longer reads as one cluster of US alerts. The coverage chip leads with live feeds and counts switched-off sources separately. Source status: [SOURCE_STATUS_2026-12-07.md](SOURCE_STATUS_2026-12-07.md).
No API, function, provider or route changed. CSS previewed on the live site in a real browser; the full build is checked on the PR deploy preview.

## 2026-12-06 - Story feed and Watch a place (branch feature/story-feed-place-watch-20261206)

Open reports now shows stories built from existing storylines: every outlet that covered a story, first and last seen, the reports with original links, and the countries its headlines name. The map draws a count per named country, labelled as a headline mention, never an event location; stories that name no country stay off the map. New "Watch a place" panel saves up to 10 places (center and radius) in this browser and alerts on newly mapped reports in range after each live refresh, in the panel and as optional browser notifications while the page is open. The first check marks existing reports as seen; non-geographic records never match. Plan for the next steps: [OPEN_INTEL_ROADMAP.md](OPEN_INTEL_ROADMAP.md).
No API, function, provider or route changed. Local tests only; no browser check was possible here.

## 2026-12-01 - Chart interface refine pass (branch design/refine-20261201)

Offline basemap is now drawn as a chart: buff land, ink coastline, 30 degree graticule (the credit reads "Offline basemap"). Map controls lift clear of the demo banner. Country scores show score, confidence and completeness as meters, with a warning tint under 50%. Panels use opaque paper instead of glass and the neon scrollbars are gone. Loading skeletons take the shape of reports, table rows and registry rows, and their highlight stops under reduced motion. Last phone touch targets reach 44px.
No data pipeline, function, API, route or evaluation changed. Local fixture evidence only; hosted tiles and the Netlify CSP are still unchecked.

## 2026-11-18 - Chart interface pass (local, uncommitted)

All pages move to one light chart identity (`chart-tokens.css`, `chart.css`, `DESIGN.md`) with self-hosted fonts in `vendor/fonts`.
Fixed the unreadable map title, the table covered by the country detail, invisible Open reports titles, a loading state that claimed no events matched, the "Future-dated" retry message, two tabs active at once, and "No provider data" showing a healthy marker.
Diagnostics now groups providers by real state, and only healthy current providers read as working. Phones get full-screen detail for countries and sources.
No data pipeline, function, API, route or evaluation changed. Local evidence only; not deployed.
Verification fixes, 2026-11-21: the Watch coverage note counts sources that responded but are degraded as "delayed or partial" (the label /diagnostics uses), not failing, and each source is counted once; the empty report list no longer says the sources returned nothing; country details show when the score was calculated; phone links to a country or source open its detail; the phone header status no longer runs under the search box.

## 2026-11-17 - Forge staging CI moves to Node 22

Dependabot PR #108 (PGlite 0.5.13 to 0.5.16, pglite-postgis 0.2.13 to 0.2.16) failed `forge-staging`:
`CREATE EXTENSION postgis` reported "could not load library postgis-3.so ... null function or function
signature mismatch". Reproduced locally with only main's migrations: 0.5.16 fails on Node 20.20.2 and
loads on Node 22.18.0 and 24.16.0; 0.5.13 loads on Node 20. PGlite is a test-only devDependency, so
only the `forge-staging` job moves to Node 22. The other jobs, and `engines`, stay on Node 20.

## 2026-11-16 - USGS inspection and export candidate

USGS evidence and response-clock scores now share the inspection/export path.
Fixed Filters reopening after timeline selection/reload and globe Back losing its
return target. The isolated synthetic Edge journey passed 21 checks including
keyboard, downloads, 320px layout and camera continuity; no upstream reads.
See [contract and reproduction](USGS_SPINE_CONTRACT.md). Draft review and owner
acceptance remain separate from source activation, hosted verification and release.

## 2026-11-12 - Local RSS redirect boundary regression repair

RSS redirects now stay inside the configured feed origin, including protocol and
port, and reject empty destinations, embedded credentials and IPv6 literals.
A mocked reachable IPv4-mapped loopback redirect failed before the repair and
passes afterward; permitted same-origin moves and unknown source clocks remain
covered. A second RED/GREEN regression closes RSS's whole-body read: its existing
1 MiB limit is now enforced on streamed bytes before buffering/decoding, with
cancellation on overflow and split UTF-8 coverage. No DNS lookup API or runtime
dependency was added. This is local evidence,
not a claim about deployed egress, DNS, provider reachability or production safety.
See [commands, gates and remaining limits](security-regression-2026-11-12.md).
Independent H3 and hosted validation remain pending. No provider activation,
publication or deployment occurred; inherited untracked research is preserved.

## 2026-11-02 - Unknown severity local trial

Local candidate preserves unknown versus zero severity across normalization, filters and risk consumers. See [trial report](tstack-20261102/live-map/REPORT.md). Review and validation results are recorded there; existing owner, H3 and hosted gates remain open.

## 2026-10-31 - Event-to-original-source journey (same isolated candidate)

Extended the existing refresh candidate within the selected journey: Clear report filters resets verification too; the inspector places source revision and supplied retrieval time beside Open original source; NWS keeps a supplied alert-specific web/GeoJSON identity instead of substituting the active-feed collection or homepage. Missing original links and clocks remain unavailable. Invalid supplied web links still fail validation. No URL is invented from a URN.

An unrelated render keeps the in-flight refresh label, and a delayed manual feedback reset leaves demo mode's reload label intact. The original refresh patch/evidence remains separate. Local synthetic regressions cover the source/filter/detail path and failure/retry; browser/keyboard/mobile acceptance and independent coordinator review remain separate. No providers, globe layers, deployment or canonical installation changed.

## 2026-10-31 - Truthful manual refresh feedback (isolated local fix)

Manual refresh now reserves success copy for an accepted response, qualifies partial/empty/saved-read results, and reports failure after timeout, network or malformed responses. Intentional offline previews retain their Public snapshots outcome. Generation guards prevent an old completion timer from replacing feedback during a newer request. Existing source timestamps, cached reports, request scheduling and provider settings remain unchanged.

Local regression checks execute the actual controller request lifecycle and error renderer with synthetic responses, including failed refresh followed by successful retry. This isolated branch is not installed into the canonical checkout or deployed; browser/screen-reader acceptance and independent H3 are separate evidence. See the task's refresh verification report for commands, results and limits.

## 2026-10-30 - Isolated globe performance candidate

Removed repeated temporary WebGL capability probes while a live viewer exists. Synthetic headless measurement confirms zero repeat probes; variable timings do not establish an overall speedup. See [measurement and limits](GLOBE_PERFORMANCE_LOCAL_2026-10-30.md). No canonical installation or deployment; existing gates remain open.

## 2026-10-27 - Events API deadline

`/api/events` and `/.netlify/functions/events` could run past the synchronous function limit because `official-rss` fetched up to seven allowlisted feeds one after another, and ReliefWeb's configured fetch had no abort. The dashboard then showed "Event data temporarily unavailable" when the browser's 15 second request timed out. Providers now share an 8 second deadline, in-flight fetches abort, official feeds and status pages run concurrently, and a timed-out provider stays `degraded` with stale cache or `unavailable` in `sourceStatus`. No new environment variable. Not deployed.

## 2026-10-27 - Globe tile load

Unloaded terrain was drawing `#050b16`. The placeholder is now the graded ocean `#123044`, and fog is on again (Cesium still applies it only below about 800 km). The night-atlas grade is unchanged. A second copy of the Natural Earth pyramid, measured on this machine, raised the tile-queue peak from 25 to 63 and did not shorten time to an empty queue, so the globe keeps one imagery layer.

The 42 local JPEGs (487,779 bytes in this run) are decoded while Cesium loads and then served from memory (`data-globe-tiles-cached`). `netlify.toml` adds `Cache-Control: public, max-age=31536000, immutable` for `/vendor/cesium/*` only, leaving the existing CSP on `/vendor/*`. A second visit in headless Edge transferred 0 bytes of `index.js` and 0 bytes of those JPEGs when that header was present, and transferred 4,754,611 plus 487,779 bytes again under `no-store`.

Local headless Edge, three cold loads of `globe.html?demo=foundation&mapMode=3d`, canvas 872×538, cache disabled. Medians: current main first frame 2310 ms, tile queue empty at 6937 ms, peak 25, five-jump sum 1559 ms, pan 165 fps (frame p50 about 6 ms). After the memory cache and screen-space error 4: first frame 1855 ms, queue empty at 6065 ms, peak 17, jump sum 1450 ms, pan still 165 fps. Screen-space error 8 (one run) lowered the peak to 12 and did not shorten the queue (6248 ms). A globe-only modulepreload moved Cesium's response end from about 0.9 s to about 0.3 s and did not make the first frame earlier, so it is not in the page. These are local timings, not a hosted result. No new hosts, keys, or deploy.

## 2026-10-27 - Main merged into the install-check follow-up

Merged current main into the locked-install follow-up. Validate still runs `npm ci --ignore-scripts --no-audit --no-fund` before the existing checks, and the Electric SQL Dependabot comment still says grouping combines available updates. Main's fixture-only Forge staging job, security workflow updates, and the locked PGlite 0.5.11 / PostGIS 0.2.11 pair (exact peer 0.5.11, from #89) are kept. The lockfile matches main and was not hand-edited. No deployment.

## 2026-10-21 — Forge USGS staging harness

Added fixture-only Forge SQLite → real loopback HTTP → existing Live Map API/filter integration, pinned to Forge PR #4 merge. Exact USGS identity mapping retains Forge aliases; native duplicates win intact. Unrelated providers stay present; failures are sanitized. Stored-cursor mode is shadow-only because Forge has no compatible change feed. No production route/provider/source authorization or hosting changes. See [scope, evidence and remaining gates](FORGE_STAGING_INTEGRATION_2026-10-21.md).

## 2026-10-21 - Dependabot peer compatibility review candidate

PR #86 groups available `@electric-sql/*` version updates, but grouping permits a single changed member. PR #83's actual manifest/lockfile reproduces `npm ci` failure: PGlite 0.5.10 conflicts with PostGIS 0.2.8's exact 0.5.8 peer. After #82, the lock resolves PGlite 0.5.10 and PostGIS 0.2.10 (exact peer 0.5.10); the manifest's PGlite `^0.5.8` range accepts that resolution.

This follow-up adds `npm ci --ignore-scripts --no-audit --no-fund` to Validate, which previously ran checks without installing dependencies, and corrects the grouping comment. It reuses npm's compatibility checks rather than adding a custom version rule. Deployment configuration, manifests and lockfile are unchanged by that follow-up commit. GitHub review/merge remains pending; successful configuration-only previews do not demonstrate future Dependabot update behavior.

Local Node 20.20.2/npm 10.9.9 installation accepts the current pair and rejects #83 with `ERESOLVE`. Syntax, offline platform tests, 49 audit-repair tests and the offline validator pass. The online validator fails only its external USGS event-URL reachability row in this environment; that is not dependency-install evidence. Dependabot grouping was checked against official documentation and updater source, not a hosted future-update run.

## 2026-10-21 - Frozen grid-region incident extension

- Extended the existing offline multi-site evaluation container to schema v2 for
  Reuters-attributed Ukrainian grid-region reports. Kept exact assets, physical
  damage, outage start, restoration, and cessation verification unknown or false;
  Odesa's 32,700 families is explicitly a report-time regional observation.
- Focused query/negative tests and feature-standard gates are documented in
  `MULTI_SITE_INCIDENT_EVALUATION.md`. No provider, public API, or UI change.

## 2026-10-19 - PR #80 conflict reconciliation

Merged current main into the follow-up candidate, preserving its homepage routing, saved-view serialization and Back behavior alongside local borders, Cloudflare page headers and Netlify environment forwarding. Removed the duplicate globe-generation transform. CSP parity readers now normalize Windows line endings without changing policy assertions. Local syntax/Cloudflare exports, offline platform suite, offline validator, generated-page consistency and both secret scans pass. Production smoke and hosted acceptance remain separate evidence; no deployment.

## 2026-10-19 - Main page opens in 2D, borders vendored, Cloudflare CSP

The main page now opens in 2D; choosing 3D opens `/globe.html`, while Auto stays in 2D on the main page, and shared links asking for 3D redirect there. Natural Earth 1:110m boundary lines are vendored (owner approved the download). The Cloudflare Worker now sends the same page CSPs as `netlify.toml` from `src/security-headers.js`. Netlify `/api/events` now passes `process.env`, so `LIVE_MAP_STORED_USGS` can take effect there as it already did for `/api/changes`. A read-only review found hosted durable ingestion is not wired on either host (see the task queue). No deployment.

## 2026-10-19 — Homepage 2D / dedicated globe routing correction

Homepage HTML and URL-state defaults now select 2D; /globe and /globe.html default to 3D. Explicit 3D choices, legacy map=3d links and restored 3D saved views serialize current workspace state before navigating to /globe.html. The origin history entry is normalized to 2D so Back stays usable. Auto remains 2D under the homepage's strict CSP; Auto on the globe page retains adaptive rendering. Saved preferences do not silently choose a renderer on a fresh homepage; saved views remain explicit user actions. Globe-page generation independently selects 3D. netlify.toml is unchanged.

Local syntax, platform suite (including page-mode regression tests), generated-page consistency and browser-secret checks pass. Local controller/state execution checks cover defaults, serialization and navigation; no local interactive browser result is claimed because the connected browser is on a separate machine from this checkout. Regression payload is synthetic.

Read-only hosted checks at https://liveworldmap.netlify.app on October 19 UTC: / returns HTTP 200 with strict script-src 'self'; /globe.html returns HTTP 404 with the same strict policy, independently confirmed in the browser as Netlify's Page not found screen. This does not establish which commit is deployed. Hosted globe startup and candidate behavior remain unverified. No deployment or merge performed.

## 2026-10-19 - Hosted acceptance probe (PARTIAL)

- Fetched remote main `5aabf0f` read-only; globe/workbench foundation is merged.
  Older local-only/open-PR statements below remain historical.
- Cloudflare 2D/globe and real USGS source-snapshot journey worked; five frontend
  assets match main. Serving Worker version remains unbound. Netlify globe 404
  was reproduced without a serving SHA.
- Mobile Map cleared selection; USGS Evidence ledger navigation opened Hormuz;
  export source-count terminology differs from inspector independent evidence;
  one API 503 exposed an incorrect future retry label before manual recovery.
- Details and locally retained receipts: `HOSTED_ACCEPTANCE_2026-10-19.md`.
  No deployment or runtime edits. Hosted acceptance and owner review remain open.

## 2026-10-18 - Frozen multi-site incident evaluation

- Added one offline St. Petersburg four-site case and negative mutation tests in
  `tests/multi-site-incident-evaluation-tests.mjs`, wired into the platform suite.
- AP/Reuters/RFE-RL search excerpts only; full-page retrieval failed. All claims
  retain attribution and uncertainty; ceasefire terms remain brief-only.
- No runtime/API/provider changes. Operational-evidence/workbench and PortWatch
  sample files are absent on this base. See `MULTI_SITE_INCIDENT_EVALUATION.md`.

## 2026-10-17 - 3D globe gets its own page

Owner chose a separate globe page for the production Cesium CSP. `netlify.toml` now sets the CSP per path: `/globe` and `/globe.html` add `'unsafe-eval'` for Cesium's bundled Knockout, and every other page keeps the strict policy. `globe.html` is generated from `index.html` by `scripts/build-globe-page.mjs`. The fallback card on other pages links to the globe page. Header behaviour must still be confirmed on a deploy preview. No deployment.

## 2026-10-17 - Candidate committed, main merged, globe visual pass

The 53-path candidate and inherited foundation are committed on `feature/evidence-semantic-globe` (draft PR #75 to `main`). Current `main` (33d426f) is merged in. Main's audit-repair suite is reconciled with candidate semantics: undated records stay visible as "Time unknown", unknown exact clocks read "Not supplied", the browser direct-USGS fallback stays removed, and source URLs use the shared `safeSourceUrl` helper. The inherited registry cache-policy assertion is fixed. The validator now skips gitignored root evidence folders. The 3D globe gained a night-atlas restyle, atmosphere/terminator, stars, graticule, optional local borders, severity-styled clustered markers and smooth fly-to ([record and CSP implications](GLOBE_VISUAL_2026-10-17.md)). The repository ruleset requires PRs for updates to every branch, so follow-ups go out as a new stacked branch and PR. No deployment.

## 2026-10-12 - Aviation local installation proposal prepared

The dated aviation candidate has a separate exact-file installation proposal; canonical installation and owner acceptance remain NOT RUN until a verified application receipt exists. The proposed bytes add shared read-only Case/Evidence/Assessment/Changes inspection and a matching agent command. See [scope and ordinary/agent use](AVIATION_LOCAL_INTEGRATION_2026-10-12.md). Candidate H3 verification does not establish installation, incident authenticity or current operations.

The October 5 integration record and October 2 cache-only replay are preserved. Five overlapping destinations are explicitly mapped; all other October 5 files retain their hashes. Historical context follows unchanged. No deployment or provider activation is authorized by this record.

## 2026-10-12 — Genuine USGS spine verified in an isolated snapshot

Candidate `824d6aea6a34a00933922f6ca8ac09472778034d` identifies 889 exact committed files, including the inherited dirty/untracked application. Added shared read-only USGS evidence projection and fixed cumulative camera persistence drift. Six focused suites, syntax, candidate validator and revision-bound browser/export/outage checks pass. Full offline platform suite still fails an inherited registry cache-policy assertion. No canonical runtime installation, push, deployment or provider activation. [Evidence report](../artifacts/usgs-milestone-20261012/REVIEW.md).

## 2026-10-05 - Approved local integration installed

The owner-approved 53-path maritime, selection/source and Working Watch candidate is now installed in this canonical repository on branch `feature/evidence-semantic-globe` at unchanged HEAD `1640bed51a76fb916f570d755bf5e576ccc36646`. Exact preconditions, task-local backups and installed hashes were checked. This supersedes the older candidate-only/pending-installation notes below; the frozen candidate, review and Library archive remain historical artifacts. See [installed state and proof](LOCAL_INTEGRATION_2026-10-05.md).

Ten scoped suites, repository syntax/Cloudflare export checks, changed-module syntax and 23 native installed-browser checks passed. The browser proof uses explicitly dated October 2 saved public observations, not current data. New providers remain off and the paid API budget remains zero. No commit, push, merge, deployment, account, credential or security changes. Owner visual acceptance (#61), production Cesium policy, current-feed activation, and native/hosted durable-ingestion recovery remain separate decisions/gates.

## 2026-10-02 · Direct selection and public-source isolated candidate

Reproduced canonical Watch cards selecting directly; added omitted Evidence ledger entry and selectable schema-bound records, reload/case identity, mobile access and keyboard Back/focus. New candidate imports the prior maritime delta while preserving its historical 16-path freeze. Three public connectors (NHC, Digitraffic regional AIS, ADSB.lol aircraft) are locally implemented/tested but OFF; bounded public development reads are not activation. Free-default optional fork gate blocks paid/unknown-price adapters without explicit billing and genuine hard budget enforcement. Owned API plan reuses existing USGS durable ingestion and API envelopes. See DIRECT_SELECTION_AND_SOURCES_LOCAL.md and OWNED_API_INGESTION_PLAN.md. No canonical installation, credentials, source contact, paid activity or publication.

# Last 30 Days

Last updated: 2026-10-27 (globe tile placeholders; draft PR #75 still the prior globe visual record).

## Independent maritime signals — isolated local candidate

- Extended the existing operational evaluator and Assessment inspector with independent AIS visibility, dark-traffic inference, cargo-confirmation/published-estimate evidence, and security reports. Each retains provenance, clocks, coverage, confidence and unknowns; no AIS absence-to-zero-flow inference, averaging or safety/recovery score.
- Focused regression and independent semantic checks cover future/conditional/stale evidence, numeric/proxy guards, contradictions, case export and historical PortWatch labels. See [local candidate record](MARITIME_SIGNALS_LOCAL.md) and its linked evidence for actual browser/review status.
- Canonical repo remains untouched. No sources, routes, hosting, credentials or paid services changed. Installation and owner acceptance are pending; release gates remain open.

## Watch design/build candidate — local only

- Implemented the reference-informed map-first Watch interface, native editable Figma screens and prototype flows, source-first inspector, occurrence-based historical browser, mobile Map/Reports panes and on-demand Weather/Sea/Air/Space guides. Current wind reference links are included; wind visualization remains a synthetic 2D proof.
- Browser/independent review repaired stale selection/reset state, saved-view renderer restoration, hidden-pane keyboard access and temporary WebGL capability-context leaks. Cesium survives mobile selection and 40 rerenders with the same viewer. Native 200% zoom and export download bytes are evidenced.
- See [design/build record](DESIGN_BUILD_2026-09-30.md) for exact checks, screenshots, Figma and provider-state fixture limitations. Required syntax/platform and focused checks pass; full offline validator reports known public Cesium tokens in unrelated backup copies. Independent H3 verifies the scoped local candidate. Owner visual acceptance, production CSP, native database recovery and source activation gates remain separate. No push/deployment.

## Current-local audit repairs — local only

- Refactored the primary screen into Watch, Passages, and Open reports, with a separate feed/inspector, explicit scope/time/coverage, and a larger global globe frame. Kept the existing Cesium engine, evidence workbench, provider envelope, and durable ingestion.
- Repaired missing-coordinate/coercion, confidence, source-type, occurrence/publication/revision/verification clocks, exact verification mapping, independent-source counts, and heuristic-impact conflation. Undated records now survive the API and remain inspectable. Export preserves unknown revision times and legitimate zero timestamps. Provider environments are request-scoped; blocked storage fails softly.
- Stable event IDs retain Leaflet markers and Cesium event entities; unchanged inspector/feed markup retains keyboard focus and disclosures. Actual browser checks found and repaired 2D hidden-layout recovery and an opaque offline ocean layer.
- Evidence and bounded limitations: [audit repair report](AUDIT_REFACTOR_2026-09-30.md). Local syntax, platform, truth, renderer/API, SQL ingestion/recovery, offline validator, static handler/source smoke, and secret scan checks are recorded there. Browser evidence is synthetic; hosted/runtime/native PostgreSQL and owner acceptance are separate. No deployment or source activation.

## Durable USGS ingestion — local candidate

- Added a repeatable-read snapshot cursor, serialized change-log dispatch, explicit `409` resync after cursor expiry/restore, policy-based bounded retention with pending-work expiration, a native PostgreSQL concurrency/restore harness, and stored-data browser polling. `npm.cmd run test:recovery` passes against PGlite/PostGIS. The synthetic stored-data Edge journey passed all seven checks with zero exceptions; see [browser result](../artifacts/usgs-stored-browser-local/1790691186183/result.json). Native PostgreSQL and restore are NOT RUN because the server and CLI tools are absent. The source is still disabled and no hosted behavior is claimed.
- Added PostGIS evidence tables, policy-disabled USGS collector, idempotent transactional commit/outbox, material-change log, stored-USGS read mode for the existing event envelope, and bounded `/api/changes`. Removed browser direct-USGS outage fallback. No database, queue, Cron, Hyperdrive, or live source was provisioned or enabled.
- In-process PGlite/PostGIS integration is the current SQL proof. Independent H3 is PARTIAL: the reviewer matched 25 source hashes and reran both focused suites twice, but native concurrency and restore remain NOT RUN. Hosted read/write roles and runtime parity remain open. See [durable ingestion](DURABLE_INGESTION_LOCAL.md).
- Local syntax, platform, ingestion, repository-secret, security, and full validator checks pass. Replaced a stale USGS feed-directory link with the working GeoJSON documentation page. The browser-secret scanner has an exact-digest exception for Cesium's bundled public default ion token; any other JWT match is still reported. No hosted or independent verification is implied.

## 3D Watch Desk event journey — local only

- Reconciled stale #59 vault frontier: #59/#60 decisions closed, #61 human grammar acceptance open, PR #69 merged; #59 semantic implementation still deferred. See [run record](WATCH_DESK_2026-09-29.md).
- Existing Cesium globe now displays attention-budgeted geographic events, opens the source inspector from feed or globe picks, retains event/time/camera context across 2D/3D and reload, and keeps the selected marker visible above the mobile inspector. No provider, asset, or dataset was activated.
- Syntax and platform suite pass. Validator still fails vendored Cesium JWT-pattern scanning and an external USGS feed directory 404. Older Edge acceptance runner has stale scenario selectors; its 3D initialization, state, ten-switch, WebGL-fallback, and no-exception rows pass. No deploy or independent H3 claim.

## Hormuz historical sample journey — local only

- Reused the 2026-09-16 IMF PortWatch extract (`portid` chokepoint6, 2025-01-01 through 2025-01-07, sha256 `f5e8367a93451cb2a69dfda436c72a31e5769e5f6373e32a577d7e993ecfe69b`). Not re-fetched. Acquisition `historical_public`. Row publication date remains unknown. `n_total` stays an AIS transit-call estimate, not measured throughput. Evidence rank for that extract is `reported`. Operating status stays `unknown`.
- Scenario replay now evaluates restrictions at the scenario as-of, so the synthetic diplomacy step keeps physical access restricted. Diplomacy can read improving while throughput is disrupted (synthetic fixture) or unknown (historical extract). Invalidating or aging out `imf-portwatch` drops the throughput conclusion and supersedes a test-only approval.
- Browser journey on `127.0.0.1:8768` passed Question, Evidence, Assessment, Changes, and Export, including provenance. No deploy.

## Watch Desk globe — local only

- Cesium 1.145 `Build/Cesium` is vendored. `index.js` is the ESM bundle (`import { Viewer }`). `Cesium.js` is the IIFE (`var Cesium=`). Knockout 3.5.1 inside that bundle calls `eval("this")` while the module evaluates. The strict preview CSP blocked it, so `Viewer` never finished initializing. WebGL itself was available.
- Local preview now allows `'unsafe-eval'` for that bundle. `netlify.toml` is unchanged and still has no `'unsafe-eval'`, so a deployed page would still stop the globe. Passing `skyAtmosphere: true` was also wrong: Cesium treats that option as an instance, and the boolean caused `setDynamicLighting is not a function`.
- Edge on `127.0.0.1:8768` rendered the Natural Earth globe, moved the camera, kept the Hormuz selection through Investigation and back to 2D, resized, drew at longitude 179, and kept a usable 2D map when WebGL was forced off. Evidence: `artifacts/watchdesk-3d-2026-09-25/`. The measurement dock shows the existing PortWatch `n_total` series as `historical_public` with throughput unknown. No provider was enabled. Not independent H3.

## Investigation desk expansion — local only

## Investigation desk expansion — local only

- 2D Hormuz Investigate path repaired (`Map has no maxZoom specified` on local-earth). Genuine PortWatch series (75/65/67/77/56/54/63) renders in table+chart. Human review still pending.
- CISA KEV and NHC TWO snapshots frozen and shown as non-geographic feed records. Preview denies `/artifacts` and `/.env`. Website vibe audit is a **local adaptation** 12/12 on :8767, not original 20/20.
- Preview: `http://127.0.0.1:8767/?demo=foundation&view=chokepoints&chokepoint=strait-of-hormuz`

## Frozen PortWatch Hormuz sample — local only

- Bounded public query of IMF PortWatch `Daily_Chokepoints_Data` for `portid=chokepoint6` / Strait of Hormuz, calendar dates 2025-01-01 through 2025-01-07. `date` is `esriFieldTypeDateOnly` (not Unix ms). Field `n_total` mapped as AIS-derived estimated transit calls.
- Genuine case stays `review_required`. Operational status **unknown** (no baseline). Isolated `automated-test-only:hormuz-frozen-sample` approval is invalidated when one day is withdrawn. Provider not enabled. No deploy.
- Replay: `node scripts/replay-hormuz-frozen-sample.mjs` (no network). Tests: `node tests/portwatch-hormuz-frozen-sample-tests.mjs`.

## Evidence-to-assessment workbench v1 — local only

- On `feature/evidence-semantic-globe` (HEAD still `1640bed` plus inherited dirty foundation). Standing chokepoint watch, origin-vs-acquisition grouping, L01–L11 draft assessment, review binding, stale-approval invalidation, Source Explorer catalog overlay (`upstreamStatus` ≠ provider live), Investigate panel on the existing inspector.
- Synthetic Hormuz scenario remains labeled synthetic. PortWatch sample file is still a schema fixture, not a genuine dated measurement. No deploy, no new live provider, no FAIR/TAXII.
- See `docs/EVIDENCE_TO_ASSESSMENT_WORKBENCH.md`.

## Evidence model + semantic-zoom globe — local only

- On `feature/evidence-semantic-globe` from the zoom-aware foundation (HEAD `1640bed` plus inherited uncommitted foundation). L01–L11 operational evaluator, integrated chokepoint inspector, 2D/3D/Auto renderer boundary, compact wind-field decoder, maritime overlay distinction, and a satellite proof module.
- No-evidence assessments are `unknown`, not `normal`. Thresholds are `engineering-default-unvalidated`. Synthetic Hormuz scenario is labeled synthetic.
- Cesium ion is not used. NOAA GRIB decode is blocked on this Windows host (no wgrib2). PortWatch/World Bank/CelesTrak are not live-activated.
- See `docs/EVIDENCE_SEMANTIC_GLOBE.md`. Nothing pushed or deployed.


## Progressive event density — local only

- Shared event selection now requires high/critical severity at world zoom, adds medium at regional zoom, and allows all severities locally, within existing 18/80/240 budgets. Quiet views no longer fill with minor events.
- Filters and viewport checks precede selection; an inspected eligible record is retained within the cap. UI distinguishes scale-hidden records from budget-hidden records. Existing provenance/freshness and providers are unchanged.
- Focused tests are wired into the platform suite. See `PROGRESSIVE_ZOOM_DETAIL.md` for policy, local browser observations and verification. No deployment.

## Local zoom-aware foundation — not published

- User-requested God's Eye View reuse: contact roster, source/track inspector, return-to-view and MIT heading stabilization from pinned upstream revision. See `GODS_EYE_VIEW_REUSE.md`. No datasets or new live providers imported.

- On `codex/zoom-aware-map-foundation` from Phase 9 HEAD `1640bed`, rebuilt the map workspace, added filter-first world/regional/local attention budgets, list pagination, source precision facts, URL/saved map views, bounded transport scheduling/coalescing, and demo-only vector wind.
- OpenStreetMap street default; old CARTO dark endpoint visibly returned access-required tiles during QA and is disabled.
- No provider activation or hosting change. Existing Cloudflare Worker has only events/sources/provider-health API parity. Sites connector read access is available; migration remains gated on parity and local validation.
- See `docs/ZOOM_AWARE_MAP_FOUNDATION.md` for authority evidence, source matrix, benchmark, tests, screenshots and explicit remaining limits. July entries below are historical.

## Merged Recently

- Strategic chokepoints v1 is in review on `feature/strategic-chokepoints-event-intelligence-v1`: generalized registry, deterministic local correlations, explainable condition assessment, map/detail UI, URL state, and focused tests. It uses no new live provider.

- PR #37: added the ICM memory pack (`AGENTS.md`, project handoff, API contracts, security invariants, and next-task queue) so future agents start from repo context before broad exploration.
- PR #36: guarded Netlify compatibility APIs. Added rate limiting/body limits to Netlify `/api/*`, bounded JSON parsing for `/api/briefs` and `/api/alerts/test`, and `docs/SECURITY_AUDIT_BACKLOG.md`.
- PR #35: disabled scheduled production smoke test after production returned `503 usage_exceeded`; manual smoke testing remains available.
- PR #33: added Free-compatible Cloudflare Worker `/api/*` abuse protection in `src/api/rate-limit.js`.
- PR #31: documented local validation toolchain repair.
- PR #30: clarified user trust and navigation.
- PR #29: fixed Cloudflare `/sources` alias and documented public source backlog.
- PR #28: added Cloudflare source health routes.
- PR #25: covered Cloudflare events render path.
- PR #24: added open-source roadmap and core stability baseline.
- PR #23: added repo automation scaffolding.
- PR #22: added security policy and public risk controls.

## Open Context

- Branch `feature/future-feature-structure`: pending docs/structure PR to add future feature folders, feature-flag documentation, and data-model notes without runtime wiring.
- PR #34: Dependabot bump for `actions/checkout`.
- PR #32: input-validation hardening branch remains open but was dirty against current `main` during the July 2 audit. Do not assume it is merged.

## Current Known Issues

- `docs/SECURITY_AUDIT_BACKLOG.md` tracks Medium/Low hardening work: event source URL scheme allowlisting, Cloudflare asset header parity, provider response byte caps, and RSS redirect hardening.
- Cloudflare Worker handles fewer API routes than Netlify; unknown Cloudflare `/api/*` must remain JSON `404`.
- Production smoke schedule is intentionally disabled; use manual smoke tests when production quota is healthy.

## Recent Verification Baseline

PR #36 passed GitHub checks: `cloudflare-validation`, `validate`, browser secret scan, repo secret scan, CodeQL, and Workers Builds. Local checks passed: `npm.cmd run check`, `npm.cmd run test:platform`, `npm.cmd run security:scan`, `npm.cmd run security:repo-scan`, `npm.cmd run validate`, `npm.cmd run test:e2e`, `npm.cmd run test:sources`, and `git diff --check`.
# 2026-07-15 - Open News and Social Signal Fusion v1

Added metadata-only source observations, source-organization-aware storylines, and configuration-gated open news/social provider boundaries. Latest Intelligence separates trend velocity from verification and displays coverage gaps.
## 2026-10-02 — Useful Watch workflow with actual public reads (isolated candidate)

Extended the reviewed maritime/selection candidate into a running local Reports workflow using bounded genuine USGS and NHC/CPHC reads. Source/place search, direct inspector selection, source measurements/UTC clocks/coverage, full loaded read baseline, material revisions, mobile Reports/search and response-generation guards use existing UI/schema/Cesium/workbench. Excluded records and source-clock uncertainty remain visible. See WORKING_WATCH_LOCAL.md and WORKING_WATCH_HOSTED_PLAN.md. Canonical, previous candidate/Library freezes, production routing/flags and zero paid budget are preserved; owner integration and hosted gates remain pending.

# 2026-10-12 — bounded repository audit repair candidate

Separate branch `fix/audit-20261012-live-map` repairs source URL safety, nullable zero/unknown confidence and source clocks with ingestion kept separate, obsolete USGS documentation references, and enforceable local/CI regressions. CodeQL's unchanged supported job now fails on analysis errors. Existing main/canonical installations and release/hosted/provider gates remain separate. See [candidate editing guide](AUDIT_REPAIR_2026-10-12.md). Independent review and hosted CI are tracked in the external repair receipt, not assumed from local tests.
