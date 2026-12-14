# API Contracts

Preserve route names and response shapes. Add fields compatibly; do not remove existing top-level fields without a migration.

## Common Rules

- Public API responses are JSON.
- CORS for shared API builders is `access-control-allow-origin: *`.
- Public API routes are rate-limited and body-limited.
- Errors must be structured JSON and must not include stack traces or secrets.

## Route Table

| Route | Runtime | Method | Contract |
| --- | --- | --- | --- |
| `/api/events` | Netlify + Cloudflare | `GET`, `OPTIONS` | Event feed envelope. |
| `/api/changes` | Netlify + Cloudflare | `GET`, `OPTIONS` | Bounded material USGS change log when stored ingestion is configured; JSON `503` otherwise. |
| `/.netlify/functions/events` | Netlify direct | `GET`, `OPTIONS` | Same as `/api/events`. Preserve direct endpoint. |
| `/api/sources` | Netlify + Cloudflare | `GET`, `OPTIONS` | Source registry envelope. |
| `/api/provider-health` | Netlify + Cloudflare | `GET` | Sanitized provider diagnostics. |
| `/api/countries` | Netlify | `GET` | Country list or one country. |
| `/api/country-risk` | Netlify | `GET` | Country score envelope. |
| `/api/moving-objects` | Netlify | `GET` | Bounded viewport aircraft/vessel envelope. |
| `/api/layers` | Netlify | `GET` | Layer catalog envelope. |
| `/api/markets` | Netlify | `GET` | Fixture market cards; not live prices. |
| `/api/infrastructure` | Netlify | `GET` | Scaffolded infrastructure layers; not outage status. |
| `/api/source-status` | Netlify | `GET` | Layer/source status summary. |
| `/api/briefs` | Netlify | `POST` | Disabled scaffold; no AI provider call. |
| `/api/alerts/test` | Netlify | `POST` | Rule validation preview only; no external delivery. |

## `/api/events`

Query params:

- `hours`: clamped to 24-720; default `168`.
- `recordKind`, `verification`, `domain`, `country`: optional filters.

Response fields:

- `events`: legacy visible event array.
- `canonicalEvents`: canonical normalized event array.
- `generatedAt`: epoch milliseconds.
- `filters`: applied filter echo.
- `sources`: provider display names with successful source status.
- `sourceStatus`: per-provider status object.
- `sourceRegistry`, `providerSourceRegistry`, `domainSourceStatus`: public source metadata.
- `providerResults`: sanitized provider result summaries.
- `systemStatus`, `mode`, `errors`.
  - `systemStatus` is `operational` (events, every provider healthy or not attempted), `partial-data` (events, but some provider is `unavailable` or `degraded`), `no-current-provider-data` (no events, but some provider answered) or `major-provider-outage` (no events, and every provider that sent an upstream request failed). Providers that made no request (activation gate, no configured targets) neither cause nor prevent an outage.
- `changeCursor`: optional opaque cursor from the same stored-USGS snapshot as the event read model; null outside stored mode. Use it for subsequent `/api/changes` polling.

The optional stored-USGS path uses the same envelope and a PostgreSQL current-event read model. `sourceStatus.usgs` reports storage mode, last successful collection, staleness, and unavailable state. The browser never fetches USGS directly after an API error. See [durable ingestion](DURABLE_INGESTION_LOCAL.md).

One 8 second deadline (`EVENTS_ORCHESTRATION_DEADLINE_MS` in `src/data/providers/orchestrator.js`) covers the whole request, inside the Netlify synchronous function limit: the stored USGS read, provider store setup, provider fetches and provider cache reads and writes. Upstream work (fetches and the stored read) stops 500 ms before the deadline so a provider that timed out can still read its stale cache. Provider calls run concurrently; each provider's own `timeoutMs` (12-20 s in the registry) is capped at the time left before that cutoff, so a slow stored read leaves providers less time, never more. A provider that times out is `degraded` in `sourceStatus` when stale cache exists, and `unavailable` with `errorCode: timeout` otherwise. A cache read or write that has not settled by the deadline is abandoned (it finishes in the background) and never delays the response. Other providers' events are still returned. Stored USGS reads use a connection and query timeout of 2 seconds or the time left, whichever is shorter, and fall back to the unavailable USGS status. No response field is removed.

The provider budget reports per-instance adapter attempts and the configured daily allowance. It is diagnostic and does not block refreshes.

`OPTIONS` returns `204` with a null body, `access-control-allow-origin: *`, `access-control-allow-methods: GET, OPTIONS` and `cache-control: no-store`. Every runtime (Netlify function, Worker, Pages function) applies the same body limit (`API_MAX_BODY_BYTES`, default 16 KiB, JSON `413`) and rate limit (`API_RATE_LIMIT_REQUESTS` per `API_RATE_LIMIT_WINDOW_SECONDS`, default 120 per 60 s, JSON `429` with `Retry-After`) from `src/api/rate-limit.js` before any provider work.

## `/api/changes`

The stored read uses the same 2-second connection, query, statement and lock timeouts as stored `/api/events`; a timeout returns the sanitized JSON `503`.

- `GET` query params: opaque versioned `cursor` (omit to start from the earliest retained change) and `limit` (integer 1–200, default 50). Malformed values return JSON `400`.
- Response: `changes`, `nextCursor`, `hasMore`, `mode: stored-usgs`. Each change has stable `id`, `eventId`, `kind`, `reason`, title, occurrence, source update and commit times, source name, source URL, and `evidenceStatus` (`retained` or `expired`). This route is public metadata, not an alert delivery receipt or assessment approval.
- A cursor behind the retention floor, from another epoch/version, or ahead of the current database returns JSON `409` with `error: resync-required`, a reason, and `snapshotUrl: /api/events`. Clients must load that snapshot and resume from its `changeCursor`. A successful empty page does not indicate a cursor failure.
- Stored ingestion disabled or failed read returns JSON `503` with `status: unavailable` and a sanitized reason. `OPTIONS` returns `204`. Responses are `no-store`.

## `/api/sources`

Query params include `q`, `domain`, `category`, `accessMode` or `access`, `status`, `sourceTier`, `official`, `implemented`, `credentialRequired`, `legalReviewRequired`, and `source`.

The four boolean filters (`official`, `implemented`, `credentialRequired`, `legalReviewRequired`) each take `true` or `false` and keep exactly the sources whose field has that value; `true` and `false` for one filter split the list. Any other value is ignored and echoed as `""` in `filters` (2026-12-07; before this, `official=false`, `implemented=false`, `credentialRequired=false` and `legalReviewRequired=true` were echoed but not applied).

Source status is owned by the master registry (`src/sources/master-source-registry.js`). Runtime provider entries in `providerSourceRegistry` carry the same status as their master entry, always from the master status list.

Response fields:

- `data.sources`, `data.statistics`, `data.registryVersion`, `data.selectedSource`, `data.domainLabels`.
- Compatibility top-level fields: `sources`, `stats`, `filters`, `selectedSource`, `domainLabels`, `valid`, `errors`, `warnings`, `requestId`.

## `/api/provider-health`

Response fields:

- `data.systemStatus`, `data.mode`, `data.providers`, `data.note`.
- Provider entries include sanitized counts, timing, request budget, retry state, cache mode, stale flag, source registry URL, and warnings.
- `requestBudget` is `null` when a provider has no tracked budget, otherwise `{ status, remainingRequests, limit }`, where `limit` is the daily allowed request count.
- Must never expose raw upstream payloads, stack traces, credentials, or secret values.

## `/api/countries` and `/api/country-risk`

- Both routes resolve the optional `country` param with one resolver (`resolveCountryQuery` in `src/data/countries.js`). It matches the whole value, case-insensitively, against ISO2, ISO3, numeric code, name, short name and aliases (`UK` is `GBR`). It never truncates: `JPNX` is unknown, not Japan.
- An empty or absent `country` returns every country (`/api/countries`) or every score (`/api/country-risk`).
- An unknown `country` returns `404` with `data: null` and one warning, `Unknown country <value>`, on both routes. `/api/country-risk` answers this before contacting any provider.
- `/api/country-risk` returns `data.scores`, `data.distributionWarnings` and `data.calculatedAt`. `distributionWarnings` always describes the full ranking, also when `country` narrows `scores` to one entry (2026-12-07; before this it was always `[]` with `country`). `calculatedAt` is the one request time used for every score, including confidence, completeness and trend, so the same events at the same time give the same output.
- Each score's `limitations` include that CII v2 is experimental and not an official rating.

## Other Netlify Envelopes

Local foundation (2026-09-09): moving-object envelopes are unchanged. Missing coordinates and missing OpenSky position timestamps now reject a record; valid zero coordinates remain valid. `lastContactAt` is optional and distinct from `observedAt`. Requests coalesce by cache region and have a warm-instance shared budget; this is not a distributed account-quota guarantee.

Moving-object hardening (2026-12-07): `bbox` must be four plain decimal numbers (empty, whitespace, hex or binary parts are a 400), with width and height each at most 40 degrees and area at most 400 square degrees. The cache region ignores `limit`; the limit is applied to the cached load, so limit variations share one upstream load. A failing provider (upstream error, timeout or bad body) is reported as `provider-unavailable` in `providerStatus` while the other providers' objects are still returned with 200. If no provider succeeded and at least one failed, the same envelope comes back as 502 with an `errors` entry and `cache-control: no-store`. Upstream bodies and error text are never returned.

Netlify helper responses use:

- `data`
- `generatedAt`
- `sourceStatus`
- `warnings`
- `errors`
- `requestId`

`/api/moving-objects` currently nests public objects at `data.data` for compatibility. Do not change that shape casually.
# Open News and Social Response Fields

`GET /api/events` remains backward compatible and may additionally return bounded `observations`, `storylines`, and `observationSummary`. Observation data is metadata-only. Storyline trend fields must never be interpreted as verification; use `storyline.verification` and its independent-source count.

## Nullable event/source metadata (October 12 repair candidate)

Canonical source occurrence/publication/update/verification clocks are ISO strings or null, and legacy/UI clocks are epoch milliseconds or null. Ingestion/generated clocks describe processing, never source observation. Confidence is numeric (including legitimate zero) or null. Unknown source freshness is null. Source/provider URLs are absolute HTTP(S) without embedded credentials or null; invalid supplied ingestion URLs produce errors and raw imported UI links remain unavailable. Existing route names/envelopes are preserved. See [repair capability and editing guide](AUDIT_REPAIR_2026-10-12.md).

## Local unknown severity candidate (2026-11-02)

Canonical severity is nullable; absent or invalid severity has label `unknown`. Legacy events carry `severity: unknown` and `severityScore: null`; numeric zero remains low with score zero. Unknown can be selected explicitly in severity filters and sorts after known zero. Country risk counts `unknownSeverityEvents` and excludes them from severity-weighted pressure, with a limitation notice; this does not imply safety. Threat and all-unknown clusters remain unscored. Known label mappings are 20/45/70/90 on the canonical 0-100 scale. Confidence, freshness and impact retain separate fields. No feeds or hosting policy changed.

## Personal Impact Globe candidate

- Netlify and local preview GET /api/impact-feeds?group=reports returns public data.reports for the globe and data.search for additional normalized provider records and observations. Clients combine both for search. The display applies a 24-hour time window independently. An optional related array contains associated report metadata. Per-source status includes last success, attempted check, next eligibility and a process-local request budget where available. Scheduled provider reuse is specific to this route. The Watch refresh path continues to request upstream updates.
- GET /api/impact-feeds returns data.events for GDACS GeoRSS bulletins, FAA airport ground stops, NASA DONKI GST, public NOAA-20 FIRMS thermal detections, AWS, Azure and Google Cloud status metadata. Source status tracks checked, cached or unavailable with fetchedAt and next retry. Default minimum TTL is 120 s for FAA, 300 s for status feeds, 1800 s for FIRMS and 3600 s for DONKI. IMPACT_MIN_TTL_SECONDS can lengthen it. Concurrent reads coalesce per instance, use ETags where provided and back off exponentially. Last success expires after 24 hours. No arbitrary upstream URLs. Caps are 1 MiB by default, 12 MiB for fire CSV and 4 MiB for TLE.
- group=stations, weather, gps-ops or starlink returns data.elements for local propagation (minimum two hours between successful upstream reads per warm instance). Hosted reads require CELESTRAK_REDISTRIBUTION_REVIEWED. Invalid groups return 400. No new Worker routes.
- Only the loopback --impact preview accepts /api/ingest/personal-context and /api/ingest/context. PUT from the same origin pairs a browser-generated bearer token. POST accepts hex iv and data up to 8000 ciphertext bytes. GET retrieves the encrypted proposal. DELETE clears it. Five minute expiry and 12 slots per local process. Identical envelope retries return 202, different payloads 409. Missing or expired pairing returns 401 or 403. A 202 never means a vault write. See [profile and connector](IMPACT_GLOBE.md).
- POST /api/impact-firms accepts an explicit same-origin, loopback-only FIRMS request with a user key. No profile, shared cache or body logging. One request per minute. No public credential endpoint.

### Optional impact accounts and history

GET /api/impact-feeds?group=history returns bounded public headline and status metadata from fixed RSS, Atom and JSON endpoints in the [source catalog](IMPACT_SOURCES.md). Keyword filters stay in the browser. GET /api/impact-account?action=session returns enabled provider IDs or the verified owner profile with revision. POST actions login, logout and save accept same-origin JSON. GET action callback exchanges the PKCE code through the managed SDK. Account responses are private and uncached. The account endpoint is disabled without a matching HTTPS site origin and complete configuration. The [release guide](IMPACT_RELEASE.md) covers setup and the stdio MCP tools.

## Impact globe coverage

GET /api/impact-feeds?group=satnogs returns data.elements as three-line sets with sourceStatus.satnogs. [SatNOGS DB](https://db.satnogs.org/about/) supplies [orbital data](https://db.satnogs.org/api/tle/) under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The adapter filters and reformats sets. The browser computes estimates. The input cap is 2 MiB. Unavailable has no elements. The two-hour cache is process-local. The local revision includes attribution, source URL, license and license URL in sourceStatus.satnogs. Optional CelesTrak groups remain subject to review. Hosted supplemental providers outside the reviewed list report review-required. The CLI preview can use additional publisher feeds.

The globe uses the existing moving-objects route with one bounded region at a time and limit 1000. A map-center request rounds the center to half degrees. The result is further restricted by actual provider coverage and authorization. Free text, watched places and profile contents stay out of tracking requests. Browser-only window.__LIVE_MAP__ exposes feedScope and feedCount. A null feedCount means the user is looking at details or personal results. No new account permission, context write route or MCP scope is introduced.

For regional tracking, the local revision accepts a narrow viewport crossing the international date line (west greater than east). The same radius cap applies to the wrapped extent. The request uses one normalized center and retains observations on both sides of the date line.
