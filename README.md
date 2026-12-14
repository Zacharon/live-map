# Live Map

Live Map is a public world map of earthquakes, natural hazards, official weather alerts and other public reports. Every record links to its original source and carries its provider, report time and freshness. It runs on free public feeds and needs no paid API.

**Live demo:** https://liveworldmap.netlify.app/

![Live Map overview: world map with earthquake, hazard and weather markers beside a severity-sorted report list](docs/images/live-map-overview.png)

_Overview on 2026-12-14: a build of this repository reading the same public feeds as the live demo._

## What it shows

- Earthquakes from the USGS Earthquake Hazards Program, with magnitude, depth and review status.
- Natural hazards from NASA EONET and GDACS (cyclones, floods, volcanoes, wildfires, droughts).
- NOAA/NWS active weather alerts, United States only. Severity follows the alert's CAP severity (Extreme, Severe, Moderate, Minor), capped by product tier: Warning > Watch > Advisory > Statement.
- CISA Known Exploited Vulnerabilities, listed without a map location.
- UN and IAEA security headlines from an official RSS allowlist, listed as unlocated leads.
- Source health for every provider at [/diagnostics](https://liveworldmap.netlify.app/diagnostics) and coverage notes at [/sources](https://liveworldmap.netlify.app/sources).

## What it does not show

- Located conflict events. No free, licensed source of geocoded conflict events is connected: ACLED needs a license review, and the GDELT discovery adapter is built but off until reviewed. The Conflict view says this instead of showing an empty list.
- Weather alerts outside the United States, apart from GDACS cyclone and flood alerts. US alerts are often the largest share of reports.
- Complete coverage, emergency guidance, territorial control or targeting detail.

## Project background

Live Map is a near-real-time public-information aggregator. It is not an emergency dispatch, evacuation, military, navigation, legal, compliance, credit, travel, or financial-rating system.

Operator dashboard (OSINT Forge)
OSINT Forge is a dark, tactical **operator console** for multi-source public events — map + mission summary + analyst drawer — designed for demo, GitHub portfolio, and future productization. Client-side only; heuristics are explainable, not official assessments.
- Dashboard v2: command bar, legend, change awareness, timeline, clusters, provider health
- Visual identity v1: command-console tokens, threat/connection color language, analyst-drawer HUD
- Threat level v0: explainable local heuristic (not an official assessment)
- Connected events: in-memory relationship strip with reason chips
- Event artifacts: Markdown/JSON export from the detail drawer
- Operator guide: `docs/osint-dashboard-operator-guide.md`

Strategic chokepoint intelligence v1
- A maintained registry of generalized maritime passages and strategic regions, including the Red Sea, Hormuz, Suez, Panama, Malacca, South China Sea, and Arctic routes.
- Deterministic local correlation of existing event records to chokepoints, with visible relationship reasons and conservative condition assessment.
- Overview, Events, Chokepoints, Countries, Sources, and Diagnostics navigation; chokepoint filters and selections persist in the URL.
- No new provider was activated for this feature. Chokepoint status is informational, source-aware, and not navigation or operational guidance.
- Read `docs/STRATEGIC_CHOKEPOINTS_V1.md`, `docs/CHOKEPOINT_CORRELATION_METHODOLOGY.md`, `docs/CHOKEPOINT_STATUS_SCORING.md`, and `docs/STRATEGIC_WATCH_UI.md` for the scope and limitations.

Current working layers
USGS Earthquake Hazards Program earthquake feeds
NASA EONET natural-hazard events
NOAA/NWS active weather alerts
GDACS global disaster alerts
Partial-data handling when a provider is temporarily unavailable
Source-health reporting
Marker clustering
Event search and filters
Satellite, dark, and street basemaps
Event-detail dialogs with original source links
Phase 1 features
Five dashboard modes:
Primary
Finance
Technology
Commodity
Happy
Dashboard state preserved through ?dashboard=...
Configuration-driven catalog of more than 45 layers
Stable 2D map with a documented 3D beta boundary
Country Instability Index v2 with country navigation and `/countries`
Registry of 92 global stock exchanges
Clearly labeled delayed or fixture market cards
No fabricated live market prices
Event-to-market correlation prototype using cautious language
Local browser-stored alert-rule previews
Compact public data-status interface and detailed `/diagnostics` provider-health page
Consumer Overview, Events, Chokepoints, Countries, Sources, and Diagnostics navigation
Standard and Advanced interface modes
Configuration-required aviation and maritime tracking prototypes
API scaffolding for layers, countries, country risk, markets, infrastructure, source status, briefs, and alert testing
Security and privacy documentation
Environment-variable template
Automated validation and production monitoring
Architecture
index.html
app.js
styles.css
src/
data/
docs/
scripts/
tests/
netlify/
  functions/
.github/
  workflows/

Main areas:

index.html — static application shell
app.js — native JavaScript module bootstrap
src/ — frontend modules
data/ — fixture policies and data pointers
docs/ — architecture, source, risk, provider, privacy, and roadmap documentation
scripts/ — validation and production smoke-test scripts
tests/ — platform tests
netlify/functions/ — server-side Netlify Functions
.github/workflows/ — validation, security, and production-monitoring workflows
.codex/skills/ — reusable Codex project skills
AGENTS.md — permanent repository instructions for coding agents

More detail:

Architecture documentation
Provider adapter documentation
Dashboards
Primary

Global events, country risk, natural hazards, security conditions, source health, and infrastructure context.

Finance

Exchange registry, delayed development market cards, market status, and cautious event-to-market correlations.

Technology

Cybersecurity, cloud status, service outages, data breaches, Internet disruptions, and technology-infrastructure scaffolding.

Commodity

Energy, metals, agriculture, ports, shipping, production, weather, and supply-chain scaffolding.

Happy

Positive developments, humanitarian achievements, recovery milestones, conservation, scientific progress, and improvements in stability or safety.

Country Instability Index

The Country Instability Index, or CII, is an experimental analytical indicator using a score from 0 to 100.

Score	Classification
0–19	Stable
20–39	Guarded
40–59	Elevated
60–79	High
80–100	Critical

The score is designed to be explainable and reproducible from visible event data. It is not an official government, credit, insurance, travel, or financial-risk rating.

See:

Country Instability Index methodology
API routes

Current and scaffolded routes include:

GET  /api/events
GET  /api/sources
GET  /api/layers
GET  /api/countries
GET  /api/country-risk
GET  /api/provider-health
GET  /api/moving-objects
GET  /api/markets
GET  /api/infrastructure
GET  /api/source-status
POST /api/briefs
POST /api/alerts/test

New scaffold endpoints use a consistent response envelope:

{
  data,
  generatedAt,
  sourceStatus,
  warnings,
  errors,
  requestId
}

The existing /api/events response remains compatible with the current frontend.

Source Explorer and master registry

Live Map now includes a governed master OSINT source registry and Source Explorer:

Source Explorer: /sources
Source API: /api/sources
Registry module: src/sources/master-source-registry.js

The registry separates useful sources from implemented providers. A source may be open, credentialed, licensed, link-only, planned, disabled, authentication-required, license-required, degraded, delayed, partial, provider-unavailable, or live.

Only providers with implemented adapters, reviewed terms, attribution, cache policy, retention policy, and safe server-side credentials may be labeled live. On this branch, USGS, NASA EONET, NOAA/NWS Active Alerts, and GDACS are live event providers.

Read:

docs/MASTER_SOURCE_REGISTRY.md
docs/SOURCE_ACCESS_CLASSIFICATIONS.md
docs/SOURCE_QUALITY_AND_VERIFICATION.md
docs/LICENSING_AND_REDISTRIBUTION.md
docs/COPYRIGHT_AND_NEWS_INGESTION.md
docs/RATE_LIMIT_AND_CACHE_POLICY.md
docs/DATA_RETENTION_AND_PRIVACY.md
docs/TAKEDOWN_AND_CORRECTION_PROCESS.md
docs/SOURCE_EXPLORER.md
docs/PROVIDER_IMPLEMENTATION_ROADMAP.md
docs/MULTI_DOMAIN_IMPLEMENTATION_PLAN.md
docs/PROVIDER_REQUEST_BUDGETS.md
docs/NON_GEOGRAPHIC_EVENTS.md
docs/RELIEFWEB_PROVIDER.md
docs/CISA_KEV_PROVIDER.md
docs/NVD_PROVIDER.md
docs/SEC_EDGAR_PROVIDER.md
docs/FRED_PROVIDER.md
docs/EIA_PROVIDER.md
docs/OPEN_NEWS_AND_INFRASTRUCTURE_PROVIDERS.md
docs/FINANCE_EVENT_CLASSIFICATION.md
docs/COMMODITY_SIGNAL_RULES.md
docs/PROVIDER_INCREMENTAL_STATE.md

Data-source limitations

Many requested sources require credentials, commercial licensing, redistribution permission, or explicit terms review.

Planned, disabled, fixture, or credential-required sources must never be labeled as live.

Examples requiring credentials or additional setup include:

ACLED
ADS-B aviation providers
AIS maritime providers
Financial-market price providers
NASA FIRMS
Groq
OpenRouter
Supabase
Neon PostgreSQL
Licensed cyber or OSINT providers

See:

Data sources
Provider adapters
Security and privacy

Project security rules include:

Never place private credentials in frontend JavaScript.
Store private provider keys in Netlify environment variables.
Keep .env.example limited to variable names and blank values.
Never commit real API keys, passwords, tokens, or service-role credentials.
Keep the Supabase service-role key server-side only.
Preserve the Content Security Policy configured in netlify.toml.
Validate external URLs and open them safely.
Escape imported and user-controlled HTML.
Do not bypass logins, CAPTCHAs, paywalls, or access restrictions.
Do not expose raw passwords or unnecessary personal information.
Keep AI, OSINT, aviation, maritime, cyber, and licensed-data integrations disabled until properly configured.
Clearly distinguish verified information from automated analysis or discovery leads.

See:

Security and privacy
Environment variables

The repository may use the following variables as integrations are implemented:

ACLED_ACCESS_TOKEN=
ACLED_EMAIL=
GROQ_API_KEY=
OPENROUTER_API_KEY=
OLLAMA_BASE_URL=
FINANCE_API_KEY=
ADS_B_API_KEY=
AIS_API_KEY=
NASA_FIRMS_MAP_KEY=
RELIEFWEB_ENABLED=
RELIEFWEB_APPNAME=
GDELT_ENABLED=
RIPESTAT_SOURCEAPP=
RIPESTAT_RESOURCES=
CLOUDFLARE_RADAR_TOKEN=
NVD_API_KEY=
EIA_API_KEY=
SEC_CONTACT_EMAIL=
SEC_CIKS=
NWS_USER_AGENT=
NETLIFY_BLOBS_PROVIDER_CACHE=
DATABASE_URL=
SUPABASE_URL=
SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
SECURITY_RSS_ENABLED=
WEATHER_RSS_ENABLED=
HEALTH_RSS_ENABLED=
POSITIVE_RSS_ENABLED=
OPENSKY_ENABLED=
OPENSKY_CLIENT_ID=
OPENSKY_CLIENT_SECRET=
GFW_ENABLED=
GFW_API_TOKEN=
AISHUB_ENABLED=
AISHUB_USERNAME=

Do not add real credentials to .env.example.

Configure production credentials in:

Netlify
→ Live Map
→ Project configuration
→ Environment variables

Trigger a new deployment after changing environment variables.

Local development

Local redesign preview (2026-09-09): zoom-aware map workspace with source details, composable controls and explicitly synthetic transport/wind demos. 2026-09-15 adds the operational evidence model, chokepoint inspector (L01–L11), 2D/3D/Auto globe boundary, and overlay pins. Run `node scripts/preview-foundation.mjs` and open `http://127.0.0.1:8766/?demo=foundation`. Chokepoint scenario: `http://127.0.0.1:8766/?demo=foundation&view=chokepoints&chokepoint=strait-of-hormuz`. This is local-only and does not run provider APIs. Read `docs/ZOOM_AWARE_MAP_FOUNDATION.md` and `docs/EVIDENCE_SEMANTIC_GLOBE.md`. Deployed behavior has not changed.

Architecture floorplan:

<!-- public-floorplan:start -->
### Explore the architecture

[**Open the interactive Floorplan**](https://zacharon.github.io/Zacharon/floorplans/live-map.html) · [Standalone HTML file](docs/floorplan.html)

A map of this repository’s public source at `a0783fc5`. Selected-entry overview; shows representative public files and package boundaries, not an exhaustive dependency or route inventory.
<!-- public-floorplan:end -->

Node.js 20 or newer is recommended.

Install project tooling:

npm install

Install the Netlify CLI when needed:

npm install -g netlify-cli

Start the local Netlify environment:

netlify dev

Test:

http://localhost:8888/
http://localhost:8888/api/events
http://localhost:8888/.netlify/functions/events
Testing and validation

Run all platform tests and validation:

npm test

Run the Phase 1 platform tests only:

npm run test:platform

Run syntax checks:

npm run check:syntax

Run the repository validator:

npm run validate

Run the browser-side secret scan:

npm run security:scan

If local Node or npm commands fail in a Windows Codex shell, see docs/LOCAL_VALIDATION.md for the PATH repair and PowerShell `npm.cmd` fallback.

Run the production smoke test:

npm run smoke:production

The validator checks:

JavaScript syntax
Netlify Function syntax
Local event-response structure
Coordinate validity
Source attribution
Source URL format and reachability
Source freshness
Provider errors
Partial and fallback modes
Secret-looking values in browser-served files

The production smoke test checks:

https://liveworldmap.netlify.app/
https://liveworldmap.netlify.app/api/events
https://liveworldmap.netlify.app/.netlify/functions/events

A provider outage may cause the production smoke test to fail even when the website remains partially usable. This is intentional so provider failures are not hidden.

Manual testing checklist

Before merging a major pull request, verify:

Desktop layout
Mobile-width layout
Dashboard switching
URL-preserved dashboard state
Satellite basemap
Dark basemap
Street basemap
2D mode
3D beta fallback
Event search
Category filters
Severity filters
Marker clustering
Event-detail dialog
Original source links
Source-health display
CII methodology dialog
Finance exchange markers
Alert-rule preview
/api/events
/api/layers
/api/countries
/api/country-risk
/api/markets
/api/source-status
GitHub Actions

The repository includes these workflows:

Validation
.github/workflows/validate.yml

Runs repository validation on:

Pull requests
Pushes to main
Manual workflow dispatches
Production smoke testing
.github/workflows/production-smoke-test.yml

Runs production checks:

Every six hours
On manual workflow dispatch
Security
.github/workflows/security.yml

Runs:

Browser-side secret scanning
CodeQL JavaScript analysis when supported by the repository’s GitHub plan and settings
Dependabot
.github/dependabot.yml

Checks weekly for:

npm dependency updates
GitHub Actions updates
CodeQL
.github/codeql/codeql-config.yml

CodeQL alerts for a private repository may require GitHub Code Security or GitHub Advanced Security.

If the GitHub plan does not support CodeQL for this private repository, the CodeQL job may fail to upload results even when the application code is valid. The browser-secret scan and other validation workflows can still operate independently.

Troubleshooting automation
Validation fails on source status

Check whether USGS, NASA EONET, NOAA/NWS, or GDACS is unavailable or returning partial data.

Review:

Netlify
→ Live Map
→ Logs & Metrics
→ Functions
→ events
Production smoke test fails while the page still loads

The site may be operating in a partial-data or fallback mode. Inspect the /api/events response and sourceStatus object.

CodeQL fails

Open the failed GitHub Actions job and inspect the error.

For a private repository, verify:

GitHub repository
→ Settings
→ Code security and analysis

CodeQL may require additional GitHub security features. If unavailable, disable only the CodeQL analysis job rather than removing the browser-secret scan or validation workflows.

Secret scan fails

Remove the credential from every browser-served file and Git history where practical, rotate the exposed credential, and configure the replacement through Netlify environment variables.

A new provider is added

Update all relevant areas together:

Provider adapter
Source registry
Master source registry status, access classification, quality tier, review dates, and limitations
Source attribution
Freshness rules
Failure handling
.env.example
Documentation
Tests
Netlify deployment

Use a GitHub-connected deployment. Do not use drag-and-drop when Netlify Functions are required.

Recommended settings:

Branch: main
Base directory: blank
Build command: blank
Publish directory: .
Functions directory: netlify/functions

A merge into main triggers a production deployment, unless it changes only docs, tests, CI or tooling (see Deploy cost).

Deploy cost

On Netlify's credit-based Free plan (300 credits a month), each successful production deploy uses 15 credits. Deploy previews, branch deploys and failed deploys use none. Twenty production deploys spend the whole month's credits before any traffic is counted.

`netlify.toml` runs `scripts/netlify-ignore.mjs` before each build. It compares the commit with the last one Netlify built and cancels the build when every changed file is one of these:

- `docs/`, except the five files the site or this README links to: `docs/CII_V2_METHODOLOGY.md`, `docs/DATA_SOURCES.md`, `docs/MASTER_SOURCE_REGISTRY.md`, `docs/SOURCE_ACCESS_CLASSIFICATIONS.md`, `docs/floorplan.html`
- `tests/`, `scripts/` (except `scripts/netlify-ignore.mjs` and `scripts/lib/netlify-ignore-rules.mjs`), `.github/`, `.claude/`, `.codex/`, `artifacts/`, `outputs/`
- Markdown files in the repository root, `.gitignore`, `.env.example`

Everything else builds: pages, CSS, `app.js`, `src/`, `vendor/`, `netlify/functions/`, `netlify.toml`, `package.json`, `package-lock.json`, `data/`, and any path the list above does not name. The build also runs when Netlify has no earlier build to compare with or the comparison fails. Builds started from a build hook are never cancelled by this rule. Unlinked files under `docs/` on the live site stay as they were at the last build until the next one.

To spend fewer credits, batch site changes into as few merges to main as possible and review them on the free deploy preview first. When the site links to a new file under `docs/`, add it to `PUBLIC_DOCS` in `scripts/lib/netlify-ignore-rules.mjs`; `npm run test:platform` fails until it is listed.

After deployment, test:

https://liveworldmap.netlify.app/
https://liveworldmap.netlify.app/api/events
https://liveworldmap.netlify.app/.netlify/functions/events
Pull-request workflow

For major changes:

Create a new branch from the latest main.
Make focused changes.
Run all applicable tests.
Push the branch.
Open a pull request into main.
Review the Netlify deploy preview.
Resolve conflicts by combining required functionality from both branches.
Wait for required checks.
Merge only after reviewing the preview and test results.
Verify the production Netlify deployment.

To reduce future conflicts, new branches should always be created or updated from the latest main after earlier pull requests are merged.

Future roadmap

Planned work includes:

Additional verified conflict feeds
OSINT source explorer
Financial and commodity feeds
Cybersecurity feeds
Aviation tracking
Maritime tracking
Infrastructure monitoring
AI-generated briefs with citations
Persistent event history
User accounts and alerts
Investigation and entity-relationship tools
True WebGL 3D globe

See:

Roadmap

Phase 1B reliable event system

Phase 1B adds a normalized event model, provider registry, provider adapters, partial-failure orchestration, conservative deduplication, provider diagnostics, and broader tests for live public feeds.

Read:

docs/phase-1b-event-system.md

The event API now returns:

events - browser-compatible normalized events
canonicalEvents - provider-neutral event records
providerResults - provider timing, accepted/rejected counts, stale/cache flags, and safe errors
sourceStatus - user-facing source-health summary
systemStatus - operational, partial-data, major-provider-outage, or no-current-provider-data

Local verification:

npm run check:syntax
npm run test:platform
npm run validate

There is no production build command for the current static Netlify setup. Netlify publishes the repository root with `netlify/functions` as the Functions directory.

Deployment warning:

Do not run Netlify deploy commands while developing.
Do not call Netlify build hooks or deployment APIs.
Work on feature branches and merge only after review.
Use Netlify builds only for the final approved release.

Phase 1C event taxonomy and feed UI

Phase 1C adds event taxonomy, stronger sorting and grouping, detailed provider-health UI, incident clustering, saved local views, compact/expanded event cards, and URL-preserved feed state.

Read:

docs/EVENT_TAXONOMY.md
docs/FEED_SORTING_AND_GROUPING.md
docs/INCIDENT_CLUSTERING.md
docs/SOURCE_HEALTH_UI.md
docs/FRONTEND_STABILITY_AND_CSP.md
docs/PROVIDER_SOURCE_PLAN.md

The feed keeps these concepts separate:

Domain - broad top-level area such as weather, natural disasters, finance, aviation, or humanitarian.
Category - compatibility event layer used by the existing map and filters.
Type - specific event type such as earthquake, weather warning, cloud outage, or port disruption.
Severity - potential or observed seriousness.
Confidence - reliability of the event record.
Impact - potential affected people, assets, markets or regions.
Verification - source/record verification state.
Incident - a conservative cluster linking related events while preserving each individual source event.

Phase 1C stability hardening

Leaflet and Leaflet MarkerCluster are self-hosted in `vendor/` and loaded from same-origin paths. The Content Security Policy no longer permits `unpkg.com` and does not include `unsafe-eval`.

The map uses a stable three-column desktop layout with independently scrolling left and right panels. The map controller tracks tile health, resizes with `ResizeObserver`, and keeps the map visible when API, DNS, tile, or provider requests fail.

NOAA/NWS active alerts are implemented server-side through the provider orchestration. Weather alerts are U.S.-coverage only, use a configured User-Agent placeholder, normalize polygons when present, and expose provider-health diagnostics.

GDACS global disaster alerts

GDACS is implemented server-side through the official GeoJSON event-list API at `https://data.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH`.

The adapter covers:

- `EQ` earthquake
- `TC` tropical cyclone
- `FL` flood
- `VO` volcano
- `DR` drought
- `WF` wildfire
- `TS` tsunami

GDACS records preserve provider IDs, alert level and score, event type, affected countries, source/report/details URLs, event dates, severity metadata, and provider geometry when present. Alert levels are mapped conservatively: green is low, orange is high, and red is critical. GDACS events remain `reported` or single-provider unless independently corroborated by another source.

Live Map polls GDACS server-side with bounded timeout/retry behavior and a 10-minute provider interval. Browser code must not call the GDACS upstream API directly.

Phase 2C open news and Internet infrastructure

Phase 2C adds the foundation for open news discovery and Internet infrastructure observations without adding commercial news, licensed tracking feeds, dark-web sources, aviation, maritime, AI investigation features, or ACLED.

New record kinds:

- `event`
- `observation`
- `discovery-lead`
- `moving-object`

New provider foundations:

- GDELT DOC API discovery leads through `src/data/providers/gdelt.js`. This is configuration-required and only runs when `GDELT_ENABLED=true`.
- Official RSS/Atom allowlist through `src/data/providers/rss-feed.js`. Items are metadata-only discovery leads with original source links.
- Official Statuspage incident adapter through `src/data/providers/statuspage.js`. Only active user-impacting incidents are labeled current events.
- RIPEstat observation adapter through `src/data/providers/ripestat.js`. It requires `RIPESTAT_SOURCEAPP` and `RIPESTAT_RESOURCES`; normal observations stay observations and only conservative anomaly rules create events.
- Cloudflare Radar is documented as a future authenticated boundary only. No Radar API calls run in Phase 2C.

Safety rules:

- Do not accept arbitrary RSS or Atom URLs from browser requests.
- Do not republish full article bodies, images, or scraped pages.
- Keep discovery leads visually and structurally separate from confirmed events.
- Keep provider credentials server-side in Netlify environment variables.
- Treat unavailable configured providers as visible source-health warnings.

Phase 3 consumer UX and aviation/maritime prototypes

Phase 3 simplifies the public default into Explore, Live Feed, and Country Scores. Technical source diagnostics, raw observations, and provider status move behind Tools and Advanced mode.

It also adds a bounded `/api/moving-objects` architecture for aircraft and vessels. OpenSky, Global Fishing Watch, and AISHub are server-side provider boundaries and remain configuration-required until credentials, authorization, attribution, and usage limits are configured.

Read:

docs/CONSUMER_UX.md
docs/STANDARD_AND_ADVANCED_MODES.md
docs/MOVING_OBJECTS.md
docs/OPENSKY_PROVIDER.md
docs/AVIATION_REFERENCE_DATA.md
docs/GLOBAL_FISHING_WATCH_PROVIDER.md
docs/AISHUB_PROVIDER_BOUNDARY.md
docs/MARITIME_REFERENCE_DATA.md
docs/MOVING_OBJECT_PERFORMANCE.md
docs/TRACKING_PRIVACY_AND_LIMITATIONS.md

Phase 2D country intelligence and diagnostics separation

Phase 2D adds country navigation, the `/countries` score page, CII v2, sanitized `/diagnostics`, `/api/provider-health`, a provider capability registry, a provider scaffold generator, and independently gated official/open RSS groups.

Read:

docs/CII_V2_METHODOLOGY.md
docs/CII_SCORE_DISTRIBUTION.md
docs/COUNTRY_NAVIGATION.md
docs/COUNTRY_SCORES_PAGE.md
docs/DIAGNOSTICS_UI.md
docs/OPEN_PROVIDER_EXPANSION.md
docs/PROVIDER_ADAPTER_TEMPLATE.md

The selectable country layer uses simplified rectangular bounds from the local country registry. It is for navigation and filtering only, not legal border display.
# Open News and Social Signals

The dashboard includes a configuration-gated Latest Intelligence view for metadata-only source observations and deterministic storylines. See `docs/OPEN_NEWS_SOCIAL_SIGNAL_FUSION_V1.md`; social trend is explicitly separate from verification, and restricted platforms are never scraped.
