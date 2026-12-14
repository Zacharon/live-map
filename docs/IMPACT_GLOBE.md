# Personal Impact Globe • local candidate

See the [current release guide](IMPACT_RELEASE.md) for public-only mode, guest access, managed website OAuth, dated keyword search and the MCP connector. Vault instructions below apply only to the local repo.

## Pre-implementation audit, 2026-12-13

Base 40e8b43. Automated inventory read 964 tracked files (23,866,776 bytes), including 422 vendor files. Examined imports, exports, API paths, storage and fetch sites, with targeted source review of the runtime boundaries. This was not a line-by-line human review of third-party code. The untracked workflow and ignored local caches are outside the product baseline.

- Static HTML and ES modules, generated globe page, Leaflet/offline map and Cesium with entity clusters. The phone shell moves existing controls. Keep both pages and add an isolated GPU view to Tools.
- Netlify functions share request guards. The Worker serves a subset. The existing events endpoint orchestrates bounded provider reads, source status, canonical and legacy reports and optional stored USGS. Moving objects are separate and viewport limited. Keep both contracts. No user account service was found.
- Existing USGS, NWS, NHC, EONET, FIRMS, CISA, SWPC, status, news and movement adapters cover much of the request. Weather geometry can be missing and a national fallback point is unsuitable for personal alerts. Preserve polygons. Do not convert an epicenter or a severity score to measured shaking.
- Place watches, local workspaces, time filters, strategic passages and feed clustering exist. Missing pieces include a common read projection for all layers, private encrypted profiles, travel and dependency matching, a connector inbox, interactive simulations and GPU instances. Reuse the MIT satellite.js distribution from the separate contest branch without merging its layout or data.

## Capability contract v1

- Read-only projectReports(envelope), match(profile, reports, asOf) and scenario(name, now) are pure modules available to UI and scripts. No provider or private account is contacted by these operations. Public reports are separate from personal matches. Displaying an association does not establish causality or account status.
- profile.v1 accepts zones, flights, dependencies and private notices through forms, JSON, supported calendar entries or a paired encrypted proposal. The local browser owner unlocks one vault per origin with a passphrase. Only that browser can approve and persist a new snapshot. Agents can propose, never authorize. Website sign-in is an optional, separate managed OAuth flow.
- Local saves use an expected revision and an atomic IndexedDB compare-and-swap. Store the receipt and state together under authenticated encryption. A stale tab must unlock again. Cancel before save or correct with a new revision. No recovery of lost passphrases. An unlock is local to this page.
- context.v1 is a short-lived encrypted transfer with a random pairing capability. The connector sends a bounded envelope. The browser validates and previews before applying it. The transfer receipt is not a profile-write receipt. Expiry, closing the page and restarting the local server can lose pending work. No background effects or credential-bearing URLs.
- Private keys remain outside public feeds and cache entries. Hosted provider configuration stays server-side. A local owner may explicitly request a bounded NASA read using a local vault key on loopback. No paid or unreviewed automatic polling.

## Running the local preview

Use Node 22 or later. From the repository root run `npm ci`, then `node scripts/preview-public-local.mjs 8796 --impact`. Visit [Impact Globe](http://127.0.0.1:8796/impact.html). The Live Map wordmark returns to the original Watch page. On an existing deployment the entry is Tools → Personal Impact Globe once the change is installed. The feature does not need a build or a paid service.

## Sixty-second walkthrough

- **0–10 s** — “These reports come from public feeds. Amber marks hazards, cyan marks tracked or calculated positions. The coverage chip tells us when a source is missing.” Open a report and inspect its timestamp and source.
- **10–20 s** — “Tracking is regional. I can load New York aircraft or Helsinki AIS and look up a contact.” Open Tracking & orbits, choose a region, then reset the camera with R.
- **20–35 s** — “Suppose I’m flying from JFK to Los Angeles.” Select JFK ground stop. “The first timestamp shows the weather warning. The next adds the ground stop. My departure falls inside the example window.” Click both timeline buttons.
- **35–45 s** — “A public mention can’t prove my account is frozen.” Select Principal freeze. “This simulated restriction links to my retirement dependency without giving a bank a location or reading a balance.”
- **45–55 s** — Select Family earthquake and Hormuz disruption. “One uses distance. The other uses a named dependency. Neither predicts a utility failure or an investment loss.”
- **55–60 s** — “Clear removes the sample. My actual profile stays encrypted in this browser.” Press Clear, then open My profile.

## Interaction and evidence

Drag to orbit, pinch or scroll to zoom. On mobile use Layers, Simulate or Explore. Press / for search, 1–6 for layers, Space for replay outside form controls, Esc to close a selection and R to reset. Select Table for a keyboard-accessible entity list. The 2D option also works without WebGL. Low Power reduces pixel density and frame frequency. The app honors reduced motion and pauses globe draws while hidden.

Choose a preset or explicitly request a rounded region near the camera. Panning never selects a new tracking region. Local air reads use the existing ADSB.lol adapter. [ADSB.lol](https://www.adsb.lol/docs/open-data/api/) publishes its data under [ODbL](https://opendatacommons.org/licenses/odbl/1-0/). The local view filters the results to a region and normalizes units, retaining the provider namespace. Attribute contributors and review share-alike obligations before redistributing. [Fintraffic / Digitraffic](https://www.digitraffic.fi/en/marine-traffic/) reports Finnish waters under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The local preview enables these reviewed unkeyed reads and NHC for that process only. Existing explicit environment values win. Hosted flags stay unchanged. Up to 1,000 contacts per region. A visible selected area refreshes at most every 200 seconds for aircraft or 65 seconds for vessels. Observations ahead of the local clock wait for their timestamp. The adapter budget is per warm instance. Contacts leave the display after 10 minutes. Coverage gaps do not measure traffic. Five approximate 60 km passage circles are references. Vessel counts concern loaded contacts only.

USGS provides points, magnitude, depth and occasionally peak MMI. The extra ring encodes reported peak intensity in screen pixels. It cannot tell how far shaking extends. NWS polygons come from the canonical alert. A missing polygon never becomes a US-wide fallback point here. A [CAP motion](https://vlab.noaa.gov/web/nws-common-alerting-protocol/cap-documentation) vector uses the first supplied location, direction and knots scaled to half an hour. Treat it as a direction cue only. Aircraft vectors show heading. [SatNOGS DB](https://db.satnogs.org/about/) orbital elements (CC BY-SA 4.0, filtered and propagated in the browser) or separately selected [CelesTrak](https://celestrak.org/NORAD/documentation/gp-data-formats.php) elements drive SGP4 estimates at the displayed time, with a 90-minute track for the first and selected objects. Element age over 3 days is flagged, over 30 days is omitted. The satellite layer is an estimate. No catalog is bundled.

Reports flow from the canonical events orchestrator through projectReports and osintEvent. For example a normalized NWS alert keeps its polygon, source URL, issue time and expiry. The same record feeds the overlay, search table and match function. Zone checks include edges and holes. Airport proximity is 40 km. Flight routes are great circles with a 40 km corridor sampled every 20 km for polygons. Arrival alerts that expire before arrival do not match. One leg per flight entry, with a default 72-hour lookahead adjustable from 1–168 hours. Airport coordinates are currently available for JFK, LAX, HND, LHR, CDG and DXB. Other codes can match explicit airport reports. An unknown end time cannot establish the delay duration.

Entity matching uses exact normalized names and whole phrases with a few cloud aliases. Short ticker symbols require explicit entity metadata. A mention, service incident or technology advisory cannot establish individual account impact. Severity sorts first, then scheduled exposure and recency. A simulation uses its own profile and evidence, never writes to the vault and never enters public replay. Time before the first snapshot uses the latest batch filtered by reported event time, labeled **Event times only**, with public personal matches disabled. Replay thereafter selects the latest captured version at or before the cursor. Memory only, up to 900 snapshots or 24 hours, whichever fills first. No past tracking is fabricated.

## Profile v1 and connector

Open My profile with a passphrase of at least 12 characters. The local vault uses PBKDF2-SHA256 with 600,000 iterations, random 16-byte salt and AES-GCM with fresh 12-byte IVs. The revision is authenticated. The last 20 receipts are stored with the encrypted record. There is no remote recovery. Closing the panel leaves the session open for up to 15 minutes. Lock & hide clears the unlocked state. Do not use a shared or untrusted browser. Encryption at rest does not protect an unlocked page from compromised same-origin code.

Import a JSON object with any of these sections. Each array accepts up to 60 entries. Points are longitude first. UTC example dates are illustrative. Use .ics files with UTC DTSTART and DTEND and a SUMMARY such as `AA123 JFK-LAX`. Recurring and local-time calendar events require conversion. File imports add and deduplicate entries. The lookahead is changed separately in the UI.

```json
{
  "zones": [{"name":"Family city","point":[-122.42,37.77],"radius":50}],
  "flights": [{"name":"LM204","from":"JFK","to":"LAX","start":"2026-12-13T14:00:00Z","end":"2026-12-13T20:00:00Z"}],
  "dependencies": [{"name":"Retirement","entity":"Example Custodian"}],
  "notices": [{"entity":"Example Custodian","title":"Sample service notice","at":"2026-12-13T12:00:00Z","severity":60}]
}
```

For a script or MCP wrapper, choose Pair local connector. Give only a trusted local process the code via its private LIVE_MAP_PAIRING environment. Never put it in a URL, command arguments, screenshots, chat or version control. Pipe JSON on stdin to `node scripts/propose-context.mjs`. Review inbox, then Save additions or Discard. A second different proposal requires a fresh pairing. The code expires in five minutes. The local MCP stdio server uses the same bridge for owner-reviewed proposals.

The UI and script both call profile(). The connector derives an authorization token from a random pairing secret. Only encrypted proposals and a transient token reach loopback. The server does not receive the encryption key. No public handler accepts profile writes. The optional local FIRMS action is separate and sends only a user-selected key to the loopback proxy, which uses it for one NASA request. Hosted credentials stay in environment variables. No calls are made from stored FlightAware, MarineTraffic, Spire or LLM keys. OpenSky still needs server OAuth and the existing license gate. No financial, calendar, paid or model API integration is activated.

## Verification entry points

- `npm run golden:run -- impact-globe` runs the real page with stubbed providers, the focused checks and fast-check models.
- `node tests/impact-performance.mjs` uses the running local preview and an isolated headless browser. The benchmark replaces normal markers with 10,000 synthetic moving instances, with horizon clipping. It measures recent animation callback intervals, not compositor presentation times or 10,000 upstream observations.
- `window.__LIVE_MAP__` returns a detached state snapshot with layer names, count, selection for public records only, anonymized match kinds and scores, scenario, renderer mode, label and instance counts, frame intervals and timing. It contains no profile labels or coordinates, proposal tokens or keys.
- Plugin slots in src/lib/plugins cover briefings, network connectivity and supply-chain analysis. They run only if explicitly registered by trusted code and invoked with a public projection.
