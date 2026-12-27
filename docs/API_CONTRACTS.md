# API Contracts

Preserve route names and response shapes. Add fields compatibly; do not remove existing top-level fields without a migration.

## Common Rules

- Public API responses are JSON.
- CORS for shared API builders is `access-control-allow-origin: *`.
- Public API routes are rate-limited and body-limited.
- Errors must be structured JSON and must not include stack traces or secrets.
- An address under `/api/` that is not in the table answers JSON `404` with `error: "not-found"` on both hosts.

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
| `/api/country-pack` | Netlify + Cloudflare | `GET`, `HEAD` | `{available:true, pack}` with the newest published country pack, or `{available:false}`; always `200`. See [COUNTRY_PACK](COUNTRY_PACK.md). |
| `/api/news` | Netlify + Cloudflare | `GET`, `HEAD` | `{available:true, news}` with the week's news stories, or `{available:false, reason}`; always `200`. See [NEWS_AND_HISTORY](NEWS_AND_HISTORY.md). |
| `/api/history?month=YYYY-MM` | Netlify + Cloudflare | `GET`, `HEAD` | `{available:true, history}` with one month of earthquakes, disasters and news, or `{available:false, reason}`. JSON `400` for anything that is not a past or current month. |
| `/api/mcp` | Netlify + Cloudflare | `POST` | One JSON-RPC message of the Model Context Protocol, one JSON answer. Read-only. JSON-RPC errors with `400`, `403` (another site's page), `404`, `413`, `415`. `GET` is `405`. See [MCP](MCP.md). |
| `/api/push` | Cloudflare | `GET`, `POST` | Only under `live-map.zacharyfavaron.workers.dev` and on a local copy, not on previews; the pages of the production Netlify site call it there. `GET`: `{available, key}`. `POST {subscription, searches}` replaces what one browser is alerted about; no searches ends it. JSON `400`, `413`, `415`, `429` (ten new browsers a day for one address), `502` (test message refused) and `503` (not set up, a preview build, or full). See [ALERTS_WHEN_CLOSED](ALERTS_WHEN_CLOSED.md). |
| `/api/moving-objects` | Netlify | `GET` | Bounded viewport aircraft/vessel envelope. |
| `/api/layers` | Netlify | `GET` | Layer catalog envelope. |
| `/api/markets` | Netlify | `GET` | Fixture market cards; not live prices. |
| `/api/infrastructure` | Netlify | `GET` | Scaffolded infrastructure layers; not outage status. |
| `/api/source-status` | Netlify | `GET` | Layer/source status summary. |
| `/api/briefs` | Netlify | `POST` | Disabled scaffold; no AI provider call. |
| `/api/weather` | Netlify + Cloudflare | `GET` | `product=radar\|satellite\|wind\|alerts` (satellite also needs `layer`). Frame times, wind grid or NWS polygons. See [WEATHER](WEATHER.md). |
| `/api/market-data` | Netlify + Cloudflare | `GET` | `dataset=` from a fixed list. Official rates and statistics; no stock quotes. See [MARKETS_WORKSPACE](MARKETS_WORKSPACE.md). |
| `/api/live-desk` | Netlify + Cloudflare | `GET` | `kind=incidents\|cameras\|cameratimes\|environment` with a fixed `feed` or `source`. See [LIVE_DESK](LIVE_DESK.md). |
| `/api/forecast` | Netlify + Cloudflare | `GET` | `product=run\|field\|point\|nws`. NOAA GFS model output with its run and valid time. See [FORECAST](FORECAST.md). |
| `/api/traffic` | Netlify + Cloudflare | `GET` | Airport weather reports and FAA status. See [TRAFFIC](TRAFFIC.md). |
| `/api/research` | Netlify + Cloudflare | `GET` | `dataset=` from a fixed list: company accounts, insider filings, screener, country statistics. Stock quotes are owner-only. See [RESEARCH](RESEARCH.md). |
| `/api/orbit-catalog` | Netlify + Cloudflare | `GET`, `HEAD` | `group=` from a fixed list. CelesTrak elements cached per group. See [MOTION](MOTION.md). |
| `/api/agent` | Netlify | `GET`, `POST` | `GET` reports whether the owner-only mode is on. `POST` is refused until the owner enables it. Not on Cloudflare. See [AGENT](AGENT.md). |
| `/api/alerts/test` | Netlify | `POST` | Rule validation preview only; no external delivery. |

## `/api/events`

Query params:

- `hours`: clamped to 24-720; default `168`.
- `recordKind`, `verification`, `domain`, `country`: optional filters.
- `fields=brief` or `fields=workspace`: optional. Returns the smaller body described under "Brief response" or "Workspace response". Any other value is ignored. Error responses are the same with or without it.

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

### Workspace response

`fields=workspace` is what the map workspace reads. It is the full answer without `canonicalEvents` and without the `events` list inside each row of `providerResults`: both repeat reports that are already in `events`. Each row has `acceptedCount` instead, the length of the list left out. Everything else is the same, and `fields` is `workspace`. A week is about 5.5 MB of text instead of 14.4 MB.

### Brief response

`fields=brief` (`src/api/events-brief.js`) is what the "near a place" first screen reads. A week of reports is about 20 KB compressed instead of about 500 KB.

- `fields`: always `brief`. `generatedAt`, `hours`, `systemStatus`: as above.
- `events`: only reports with a usable position. Each has `id`, `provider`, `title`, `category`, `type`, `latitude`, `longitude`, `locationName`, `startedAt`, `updatedAt`, `severity`, `status`, `review` (the source's own review state), `magnitude`, `depthKm`, `feltReports`, `sourceName` and `sourceUrl`. A value the source did not give is `null`.
- `unplaced`: how many reports without a position were left out, per provider.
- `sourceStatus`: per provider `ok`, `status`, `count`, `message`, `lastSuccessfulAt`, `stale`, `name` and `url`.

The optional stored-USGS path uses the same envelope and a PostgreSQL current-event read model. `sourceStatus.usgs` reports storage mode, last successful collection, staleness, and unavailable state. The browser never fetches USGS directly after an API error. See [durable ingestion](DURABLE_INGESTION_LOCAL.md).

One 8 second deadline (`EVENTS_ORCHESTRATION_DEADLINE_MS` in `src/data/providers/orchestrator.js`) covers the whole request, inside the Netlify synchronous function limit: the stored USGS read, provider store setup, provider fetches and provider cache reads and writes. Upstream work (fetches and the stored read) stops 500 ms before the deadline so a provider that timed out can still read its stale cache. Provider calls run concurrently; each provider's own `timeoutMs` (12-20 s in the registry) is capped at the time left before that cutoff, so a slow stored read leaves providers less time, never more. A provider that times out is `degraded` in `sourceStatus` when stale cache exists, and `unavailable` with `errorCode: timeout` otherwise. A cache read or write that has not settled by the deadline is abandoned (it finishes in the background) and never delays the response. Other providers' events are still returned. Stored USGS reads use a connection and query timeout of 2 seconds or the time left, whichever is shorter, and fall back to the unavailable USGS status. No response field is removed.

Each server instance keeps a source's last good answer in memory and uses it again until the source is due for its next refresh: `refreshIntervalMs` in `src/data/providers/scheduling.js`, 2 minutes for USGS, NASA EONET and US weather alerts, 10 for GDACS and up to 6 hours for the slowest feed. An answer that arrived with a part missing is kept for at most `retryIntervalMs` (5 minutes). A source that failed is asked again by the next request, whatever it had answered before, with one exception: when it took 4 seconds or more to fail, requests do not wait for it until 60 seconds after that request began (`SLOW_SOURCE_PAUSE_MS` in `src/data/providers/orchestrator.js`). A source whose request names the time window is paused for that window only. They show the same failure, with its last good reports marked `stale` and `lastAttemptedAt` as the time it was really asked. After that one request asks it again, and requests that arrive meanwhile do not wait either. A source whose request names the time window (EONET, GDACS, ReliefWeb) is asked again when `hours` changes. In `sourceStatus` a kept answer has `cached: true` and `stale: false`, and `lastAttemptedAt`, `lastSuccessfulAt`, `durationMs` and `nextScheduledRefreshAt` describe the real request; `generatedAt` is only when the feed was put together. A new instance has kept nothing, so its first request asks every source. `/api/provider-health` and `/api/country-risk` read sources the same way.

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
