## 2026-12-13 - Impact Globe acceptance

Review the additional golden path, provider rights before any hosted satellite redistribution, and physical-device behavior. Check the six-airport coverage, calendar formats and regional tracking limits with users. Keep paid adapters and remote account linking off pending explicit approval. [Candidate scope](IMPACT_GLOBE.md).

## 2026-12-07 - Golden paths: review the lock, then do the refactor cuts (branch audit/golden-paths-20261207)

The golden-path bundle is under review. Owner actions:
1. Review the PR and add the `guard-approved` label if the guard changes are acceptable.
2. On GitHub, add a `main` ruleset requiring the Validate checks and code-owner review (`.github/CODEOWNERS`), and restrict who can add `guard-approved` ([ADR 0004](adr/0004-unbypassable-checks.md)).
3. Decide the moving-objects max box span (40° chosen; `MAX_BBOX_SPAN_DEGREES` in `src/moving-objects/schema.js`). Budget enforcement is deferred until scheduling and concurrency are handled together.

Then the feature-preserving cuts, each behind `npm run golden:affected`, in this order:
1. One public API guard: `netlify/functions/lib/response.mjs` duplicates `guardApiRequest` in `src/api/rate-limit.js`.
2. Shared helpers, then closed vocabulary unions (JSDoc), then one route table for Netlify, Pages and the Worker.
3. Merge the provider registries (`source-registry.js`, `registry.js`, `feed-registry.js`, `statuspage-registry.js`) into the master registry.
4. One adapter runner; move `synthetic-chokepoint-scenario.js` out of boot; split `src/app-controller.js`.
5. Then `checkJs` typing (TypeScript 7 with JSDoc) and oxlint's type-aware rules.

Owner decisions are needed for unguarded runtime routes that `node scripts/golden.mjs unguarded` lists (`alerts-test`, `briefs`, `infrastructure`, `layers`, `markets`, `source-status` functions, `about.html`): bring each under a golden path or remove it. A 2x runtime cut needs feature removals ([audit](GOLDEN_PATHS_AUDIT_2026-12-07.md#realistic-size-of-the-cut)).

## 2026-12-07 - Check the phone shell on real phones

The phone shell (bottom tab bar, one sheet at a time) was checked in desktop Chromium at phone sizes and on the deploy preview, not on an iPhone or Android device. Check the safe-area inset at the bottom (the page has no `viewport-fit=cover`, so the inset is currently 0), the sheet with the on-screen keyboard open in Reports search, and VoiceOver/TalkBack reading of the sheets. The Reports sheet shows about two report cards before scrolling because the watch controls sit above the list; consider folding them on phones. Also open: the night, thermal and scanline modes do not tint the offline basemap.

## 2026-12-07 - Confirm the repaired feeds on the deploy preview

Branch `fix/free-feed-sources-20261207` repairs the failing RSS entries and moves Bluesky to official agency author feeds ([source status](SOURCE_STATUS_2026-12-07.md#repairs-on-2026-12-07)). After merge, read `/api/events` on the live site and confirm the four RSS groups and Bluesky report healthy. ReliefWeb and UNOCHA RSS were removed because they answer 406 to the server; set `RELIEFWEB_APPNAME` for the ReliefWeb V2 provider instead. A NATO or State Department feed can come back once the publisher offers a working one.

## 2026-12-07 - Review the sensor console redesign

Review `design/sensor-redesign-20261207` on its deploy preview at desktop, laptop with display scaling, and phone widths, in both themes and all four view modes. The other pages (about, countries, diagnostics, source explorer, 404) still use the light chart theme; carry the dark theme to them next. 19 sources are switched off in Netlify settings ([SOURCE_STATUS_2026-12-07.md](SOURCE_STATUS_2026-12-07.md)); the free no-key ones can be turned on with one setting each.

## 2026-12-06 - Review the story feed and Watch a place

Review `feature/story-feed-place-watch-20261206` on its deploy preview: story cards on phone and desktop, keyboard order, screen reader reading of the story facts, notification permission flow, and the place-watch circle on the 2D map. Story counts are 2D only for now. Next items, in order, are in [OPEN_INTEL_ROADMAP.md](OPEN_INTEL_ROADMAP.md): globe story counts, Web Push for watches, then one city's open 911 feed.

## 2026-12-01 - Merge and review the refined chart interface

`design/refine-20261201` builds on `design/human-pass-20261118` and merges cleanly with main. Still to check before release: real hosted tiles (the offline basemap look only applies without them), the Netlify CSP on a deploy preview, screen-reader pass, and the desktop feed header that still uses 300px before the first report.

## 2026-11-18 - Review the chart interface pass

Owner review of the local design branch `design/human-pass-20261118`. Check it with real hosted tiles and the Netlify CSP on a deploy preview before merging. Screen-reader testing is still outstanding.

## 2026-11-16 - USGS inspection and export candidate

USGS evidence and response-clock scores now share the inspection/export path.
Fixed Filters reopening after timeline selection/reload and globe Back losing its
return target. The isolated synthetic Edge journey passed 21 checks including
keyboard, downloads, 320px layout and camera continuity; no upstream reads.
See [contract and reproduction](USGS_SPINE_CONTRACT.md). Draft review and owner
acceptance remain separate from source activation, hosted verification and release.

## 2026-11-12 - Review local RSS redirect boundary repair

- Independent H3 should challenge the exact local change and mocked regressions in
  [the repair record](security-regression-2026-11-12.md). No hosted safety or release
  closure is claimed.
- Keep configured feed DNS and deployment egress validation separate. Real feed
  moves to another origin require registry review; do not widen the guard from an
  untrusted Location header. RSS streamed byte limits are now locally repaired;
  other provider body-limit work remains separate.

## 2026-11-02 - Unknown severity local trial

Local candidate preserves unknown versus zero severity across normalization, filters and risk consumers. See [trial report](tstack-20261102/live-map/REPORT.md). Review and validation results are recorded there; existing owner, H3 and hosted gates remain open.

## 2026-10-31 - Bounded event-source journey continuation

- Review the cumulative isolated candidate for find/filter/inspect/original-source behavior, NWS identity fallback and adjacent source/retrieval clocks. Preserve unavailable links/times; do not activate new providers or infer source freshness from retrieval.
- Current desktop/narrow keyboard, loading/error/empty-state and globe acceptance remain queued for the GUI owner. Coordinator review must use the cumulative journey patch, not the older refresh-only patch. Netlify publication is paused; no candidate combination or release follows from this record.

## 2026-10-31 - Refresh feedback local candidate

- The isolated refresh-feedback fix preserves cached report clocks and makes failed attempts distinct from successful, partial, empty and saved-read responses. Regression coverage includes failure/retry and superseded-request feedback.
- Keep full browser/assistive-technology acceptance and any canonical installation separate. No provider, hosting or deployment change accompanies this fix; existing queue priorities and gates remain unchanged.

## 2026-10-27 - Events API timeout fix is ready for review

- Review and merge the events deadline pull request, then deploy it separately. Production keeps the current hang until that deploy. Do not deploy from an agent session.
- No new Netlify environment variable. Existing `LIVE_MAP_STORED_USGS` reads now fail visibly after 2 seconds instead of waiting on a database connect. `RELIEFWEB_APPNAME` remains optional and, when set, can no longer hang the function.
- Confirm `GET /api/events` returns JSON with `sourceStatus` in under 10 seconds after deploy. A provider timeout should be `degraded` or `unavailable`, and other providers should still be present.

## 2026-10-27 - Install-check follow-up includes current main

- PR #87 now contains main, including the Forge staging job and the locked PGlite 0.5.11 / PostGIS 0.2.11 pair. Keep the Validate `npm ci` gate and the Electric SQL grouping comment. Require a successful locked install before merge. No deployment.

## 2026-10-21 — Review Forge staging integration

Review the [fixture-only integration harness](FORGE_STAGING_INTEGRATION_2026-10-21.md) and pinned cross-repository CI job. Keep hosted connectivity and source/hosting/deployment authorization separate. Before additive Forge events enter stored mode, decide a compatible cursor/change model or explicitly approved full-snapshot polling; the current test deliberately keeps stored mode shadow-only. Existing hosted ingestion and owner acceptance gates remain open.

## 2026-10-27 — Globe load, measured locally

The in-memory Natural Earth pyramid and screen-space error 4 are on the globe-loading branch. Local headless Edge still takes about 6.1 s for the tile queue to reach 0 (6.9 s on current main). Error 8 and a Cesium modulepreload did not shorten that wait. Hosted timing and owner visual acceptance stay separate. No deploy.

## 2026-10-21 - Review Dependabot install-check follow-up

- Review the follow-up stacked on PR #86: keep the Electric SQL group and add the clean-install compatibility gate to Validate. Merge through the existing PR process after checks pass.
- For future Electric SQL PRs, require successful locked installation. Do not require both manifest entries to change or matching package version numbers; inspect the resolved PostGIS peer requirement. If no compatible peer release exists, leave the update unmerged until it can resolve. Deployment previews remain separate evidence.

## 2026-10-19 — Homepage 2D / dedicated globe routing correction

Homepage HTML and URL-state defaults now select 2D; /globe and /globe.html default to 3D. Explicit 3D choices, legacy map=3d links and restored 3D saved views serialize current workspace state before navigating to /globe.html. The origin history entry is normalized to 2D so Back stays usable. Auto remains 2D under the homepage's strict CSP; Auto on the globe page retains adaptive rendering. Saved preferences do not silently choose a renderer on a fresh homepage; saved views remain explicit user actions. Globe-page generation independently selects 3D. netlify.toml is unchanged.

Local syntax, platform suite (including page-mode regression tests), generated-page consistency and browser-secret checks pass. Local controller/state execution checks cover defaults, serialization and navigation; no local interactive browser result is claimed because the connected browser is on a separate machine from this checkout. Regression payload is synthetic.

Read-only hosted checks at https://liveworldmap.netlify.app on October 19 UTC: / returns HTTP 200 with strict script-src 'self'; /globe.html returns HTTP 404 with the same strict policy, independently confirmed in the browser as Netlify's Page not found screen. This does not establish which commit is deployed. Hosted globe startup and candidate behavior remain unverified. No deployment or merge performed.

## 2026-10-19 - Globe follow-ups and hosted ingestion gaps

- PR #80 conflict reconciliation preserves main's state-safe routing; confirm strict homepage and globe-specific CSP headers on a deploy preview after owner authorization. Local offline checks do not close hosted acceptance.
- Owner visual acceptance (#61) of `/globe.html` and the 2D main page on a deploy preview, including real basemap tiles (the cloud container cannot load them).
- Hosted durable ingestion is not wired: `wrangler.toml` declares no cron trigger, queue or Hyperdrive binding, so the Worker's `scheduled()`/`queue()` handlers never run, and Netlify has no scheduled function. Needs owner approval (Cloudflare Queues may need a paid plan), then the bindings, `LIVE_MAP_INGEST_USGS`/`LIVE_MAP_STORED_USGS`, and `collection_enabled` in `lm_source_policies`.
- `src/ingestion/worker-handlers.js` retries messages when the database or policy is off, which only burns retries; ack with a logged reason instead, and add a unit test for the handlers.
- Current-feed activation (NHC, Digitraffic, ADSB.lol) stays off pending owner approval and the licence reviews below; confirm a real dated `/api/events` response on the host.

## 2026-10-12 - Aviation installation decision pending

- Review the exact-file installation map, full hashes, ownership, dependencies and rollback card before any canonical writes. [Aviation scope and use](AVIATION_LOCAL_INTEGRATION_2026-10-12.md) describes the proposed local capability; installation remains NOT RUN pending a separate authorization and verified receipt.
- Preserve October 5 installed functionality/history and October 2 dated cache-only replay. Validate the aviation negative suite and existing maritime/selection/Watch behavior after any authorized installation; then request independent installed H3. Keep owner visual acceptance, source activation and deployment separate.
- Existing queue items and gates below remain unchanged; this entry records a proposal, not a priority override or accepted operational assessment.

## 2026-10-12 — Review the reproducible USGS spine

The isolated candidate `824d6aea6a34a00933922f6ca8ac09472778034d` now has genuine USGS/API/map/inspector/evidence/export identity, exact camera/filter/time continuity, source clocks and injected-failure browser proof. [Review evidence and limits](../artifacts/usgs-milestone-20261012/REVIEW.md). It is not installed in this checkout.

Next bounded work: reconcile the inherited platform cache-policy assertion, obtain independent H3 and owner review of this exact candidate, then decide integration. Keep #61 human acceptance and assessment/review/hosted-ingestion gates explicit. Additional live layers remain deferred. PR #73 is open separately; old PR-state and pending October 5 installation entries below are historical.

## 2026-10-05 - Local integration complete; remaining bounded work

- Approved 53-path integration is installed and checked; [installation proof](LOCAL_INTEGRATION_2026-10-05.md) supersedes prior pending-installation entries below. Preserve unrelated dirty work and frozen candidate packages.
- Obtain owner visual acceptance of actual Reports/search/inspector/mobile and the existing Evidence ledger flows; local integration does not close #61.
- Keep provider activation and hosted publication separate. The verification preview is cache-only October 2 replay; current public feeds, global AIS/cargo/security coverage and live corporate evidence are not demonstrated. Keep paid BYO disabled by default and zero paid budget.
- Continue existing owned-API/native PostgreSQL recovery work only within its separately authorized scope. Production Cesium CSP and native/hosted restore/concurrency gates remain open.

## 2026-10-02 · Owner decision after local selection/source review

1. Review isolated direct-selection/source candidate and H3 evidence; reconcile exact current file hashes before any application. Original maritime candidate/package remains historical.
2. Decide local installation separately from source/hosting activation. New source flags stay off; ADSB.lol production contact/ODbL review, OpenSky operational license and host clock synchronization remain explicit conditions.
3. Execute OWNED_API_INGESTION_PLAN.md incrementally through existing collector/read-model interfaces after native/hosted concurrency, budget and restore proof. Do not create duplicate dashboard or broad global tracking poller.
4. Prioritize AWC, CelesTrak, GIBS, regional Norway AIS/selected district/approved historical data only after per-source terms, geometry and chronology proof; 34 research leads are not working feeds.

# Next Task Queue

Local performance candidate: review [globe measurements](GLOBE_PERFORMANCE_LOCAL_2026-10-30.md), then collect controlled startup parse/long-task and physical-device evidence separately. Do not infer hosted readiness or latency benefit from the removed repeat probes.

Small, agent-ready tasks only. Do not turn these into broad refactors.

## Maritime signal candidate (2026-10-02) — owner decision pending

- Review [the isolated maritime evidence slice](MARITIME_SIGNALS_LOCAL.md), independent review and actual browser/check artifacts. Reconcile baseline hashes with current canonical dirty source before deciding installation; this queue addition exists only in the candidate.
- Keep cargo confirmation separate from published estimates, AIS/dark visibility and security. Verified current-news examples may be attached only with actual source URL, publication/observation/retrieval clocks, method, units and coverage. Conditional forecasts remain context. No source activation or release is authorized here.

## Watch design/build reviewed locally (2026-09-30)

- Review the running interface and [editable design/evidence record](DESIGN_BUILD_2026-09-30.md) for owner visual acceptance. The local candidate implements mobile map/feed/source flows, loaded-data historical browsing and source-aware lens guides; it does not close #61 or release gates.
- The WebGL capability probe lifetime, saved-view renderer, inspector teardown/reset and hidden-pane keyboard repairs are locally verified. Keep source activation and continuous weather/radar/wind/space feeds as separate bounded tasks with provider policy and dated data contracts. The current wind is explicitly synthetic; current source maps are links.
- Repository validation still flags the known public Cesium token in unrelated generated backup copies. Reconcile scanner ownership without altering those concurrent artifacts or weakening token checks. Production globe CSP and native PostgreSQL/restore proof remain open.

## Audit repairs completed locally (2026-09-30)

- The authorized selective refactor is documented in [AUDIT_REFACTOR_2026-09-30.md](AUDIT_REFACTOR_2026-09-30.md). Existing queues and release gates continue to apply.
- Remaining bounded engineering candidates: explicit unknown severity across taxonomy/filter/risk consumers; Cesium screen-space decluttering; finer controller ownership and retirement of legacy CSS/compatibility routes after measured acceptance. No framework migration is required by these repairs.
- Review the Watch workspace visually against #61 human acceptance. Production Cesium CSP and native PostgreSQL/restore evidence remain open; local audit repair evidence does not close those gates.

## Durable ingestion candidate — local only

- Review [the USGS local slice](DURABLE_INGESTION_LOCAL.md). Next bounded validation is running the prepared native PostgreSQL/PostGIS concurrency and restore harness against two empty, disposable loopback `live_map_test_*` databases. The server and CLI tools are absent on this host, so this is NOT RUN. Then verify connection/role limits and exact Worker/Netlify route behavior. The migration and flags remain off; no collection or hosted switch is authorized by this queue entry.
- Before enabling a recurring USGS job, settle source policy and legal retention review, configure Cron/Queue/Hyperdrive with retry and dead-letter behavior, and complete H3 after native concurrency/restore evidence. Current independent H3 is PARTIAL for that missing native proof. Identity, R2, other providers, and notification delivery remain separate follow-ons.

## Current local Watch Desk follow-on (2026-09-29)

- Screen-space decluttering and bounded aircraft/vessel inspection on the existing 3D globe. Start from [the Watch Desk run](WATCH_DESK_2026-09-29.md), preserving the current feed-to-globe selection, camera, URL, and evidence state. Use only already fetched or approved observations; verify world/regional/local density, mobile layout, source/time labels, and repeated mode switches. #61 owner acceptance and production globe productization remain separate.
- #59 is a recorded product decision, not completed code. After the visual follow-on, implement versioned meaningful-change snapshots and source-organization-aware suppression in the operator UI. No browser push or public-map promotion.

## Context Updates

- 2026-10-21: frozen multi-site schema v2 now has an offline Ukraine grid-region
  case and report-time family impact query. Do not promote it into live ingestion;
  exact assets, outage/restoration clocks, independent damage and ceasefire
  verification need new source evidence. See `MULTI_SITE_INCIDENT_EVALUATION.md`.

- 2026-10-19: foundation is merged in remote main `5aabf0f`; prioritize existing
  hosted acceptance, not a globe rewrite. `HOSTED_ACCEPTANCE_2026-10-19.md` records
  working Cloudflare 2D/3D/public-USGS snapshots and remaining version binding,
  USGS-to-case handoff, mobile selection and failure/semantic presentation gaps.
  Netlify `/globe.html` returned 404, serving SHA unknown. No deployment authorized.

- Completed locally (2026-10-18): frozen multi-site incident evaluation and offline
  semantic regression tests. See `MULTI_SITE_INCIDENT_EVALUATION.md`. Follow-up:
  retrieve complete reporting/primary statements and reconcile regional casualty
  scopes before any new fixture revision; integrate with a workbench only after
  its absent model is available. No live activation or independent fact claim.

- Completed locally (2026-09-13): progressive event severity thresholds on the shared attention selector; see `PROGRESSIVE_ZOOM_DETAIL.md`. Next bounded density candidate: screen-space decluttering for overlapping high-severity markers while retaining inspectability and the current provider contracts. Not implemented in this slice.

- In review: Strategic chokepoints v1 on `feature/strategic-chokepoints-event-intelligence-v1`. Keep follow-on provider work separate from the local registry and do not label a source live without the source-registry contract.
- Completed: PR #37 created the ICM memory pack and made `AGENTS.md`, `docs/PROJECT_HANDOFF.md`, `docs/LAST_30_DAYS.md`, `docs/API_CONTRACTS.md`, `docs/SECURITY_INVARIANTS.md`, and this queue the first-read context for future agents.
- In progress: Future feature structure and feature-flag documentation on branch `feature/future-feature-structure`. Keep it docs/structure-only: no runtime imports, no fake UI, no unfinished feature activation.

## Upstream feature transfer

- Contact interactions and heading helper integrated from/inspired by God's Eye View; see `GODS_EYE_VIEW_REUSE.md`. Next bounded candidates are dated satellite orbital elements and launch timelines, each with source review and an explicit separate implementation task. Keep current Leaflet and provider-access boundaries.

## P0

### Human review of the genuine Hormuz draft (unchanged)

- Goal: owner reviews `artifacts/hormuz-portwatch-2025-01/drafts/genuine-assessment.md` (regenerate with `node scripts/replay-hormuz-frozen-sample.mjs`). Do not treat test-only approvals as human review. Provider stays off.
- Touch first: `docs/EVIDENCE_TO_ASSESSMENT_WORKBENCH.md`, frozen extract provenance.
- Test: none until the owner records an explicit review.

### Re-run isolated browser acceptance of 2D/3D inspector + Investigate

- 2026-09-25: local Cesium 1.145 renders on the preview (`artifacts/watchdesk-3d-2026-09-25/result.json`). Production `netlify.toml` still omits `'unsafe-eval'`, so deployed 3D is not claimed. The 2026-09-15 full-globe rows for density, wind, and recovery steps were not re-closed.
- Next: approved feed activation and one energy-context series. Do not enable providers from this note. Do not overwrite `artifacts/evidence-globe-runtime/2026-09-15T-runtime`.


### Vendor Cesium 1.145 locally and capture globe screenshots

- Goal: copy Apache-2.0 Cesium Build (workers, widgets, Natural Earth II) into `vendor/cesium/` without an ion token, then verify imagery in the local preview.
- Touch first: `src/map/cesium-adapter.js`, `scripts/preview-foundation.mjs`, `docs/EVIDENCE_SEMANTIC_GLOBE.md`.
- Test: `node tests/semantic-globe-weather-tests.mjs`; browser 2D/3D/Auto + WebGL-loss fallback.

### Bounded GFS subset once wgrib2 or a Windows-safe decoder exists

- Goal: replace the compact-field decoder fixture with a real recorded 10 m U/V subset.
- Touch first: `scripts/prepare-gfs-wind-sample.mjs`.
- Test: recorded field separate from synthetic; no full-archive download.

### Complete hosting parity for the redesigned map

- Local foundation implemented on `codex/zoom-aware-map-foundation`; see `docs/ZOOM_AWARE_MAP_FOUNDATION.md`.
- Next: fixture-test Cloudflare country, risk and bounded moving-object routes plus `/countries` and `/diagnostics` aliases; preserve structured unknown-API 404 and Netlify direct routes. Add equivalent asset security headers and public asset allowlisting.
- Measure Worker CPU/subrequests and durable provider quota strategy before a migration. Do not deploy or activate sources without an explicit next instruction.
- Finish browser stress/frame/heap and keyboard focus testing before claiming the entire attached milestone complete.

### Add governed official chokepoint notice adapters

- Goal: evaluate official canal, port, and maritime authority notices one source at a time for terms, attribution, cache, retention, provider health, and public safety boundaries.
- Touch first: `src/sources/master-source-registry.js`, `src/data/providers/`, `docs/STRATEGIC_DATA_SOURCE_ROADMAP.md`.
- Test: adapter fixtures, source-status degradation, `npm run validate`, `npm run test:platform`.

### Rebase or close PR #32

- Goal: decide whether `feature/input-validation-hardening` is still needed after PR #33 and PR #36.
- Touch first: GitHub PR #32, `src/api/events-response.js`, `src/api/sources-response.js`, `src/api/provider-health-response.js`, frontend query parsing files.
- Test: `npm run check:syntax`, `npm run test:platform`.

### Review source URL boundary repair candidate

- Candidate: `fix/audit-20261012-live-map` enforces absolute HTTP(S) and no embedded credentials at ingestion and every external source-link renderer. Review [candidate guide](AUDIT_REPAIR_2026-10-12.md); independent review, hosted CI and release are separate gates.
- Touch first: `src/events/normalized-event.js`, `src/app-controller.js`, `src/ui/dialogs.js`, provider normalizers that set `sourceUrl`.
- Test: add cases for `javascript:`, `data:`, `mailto:`, relative URLs, `http:`, and `https:`.

## P1

### Add bounded provider JSON helper

- Goal: avoid unbounded `response.json()` on upstream provider responses.
- Touch first: `src/data/providers/orchestrator.js`, direct provider `response.json()` calls.
- Test: over-cap JSON, malformed JSON, normal JSON.

### Stream RSS feed size cap

- Locally repaired 2026-11-12 in `src/data/providers/rss-feed.js`: the existing
  1 MiB default is enforced before buffering/decoding each streamed chunk, with
  cancellation on overflow and reader-lock cleanup.
- Mocked ReadableStream RED/GREEN covers missing/false Content-Length, early
  declared oversize refusal, exact-limit/split-multibyte success and UTF-8 byte
  overflow. See [the combined repair record](security-regression-2026-11-12.md).
- Independent H3 and hosted-runtime acceptance remain separate, not implied.

## P2

### Harden RSS redirect policy

- Locally repaired 2026-11-12: the shared URL guard refuses redirects outside the
  configured origin, credentials, empty destinations and IPv6 literals. Relative
  same-origin redirects remain supported; request-budget behavior is unchanged.
- Evidence: [RED/GREEN, offline checks and residual assumptions](security-regression-2026-11-12.md).
- Pending: independent H3 and separate DNS/egress/provider validation before any
  hosted closure. Do not merge this item with streaming response byte limits.

### Draft evidence record model

- Goal: introduce evidence/claim/assessment terminology without changing public API shapes yet.
- Touch first: `docs/OSINT_FORGE_ALIGNMENT.md`, `src/events/normalized-event.js`, `docs/SOURCE_QUALITY_AND_VERIFICATION.md`.
- Test: documentation only unless adding schema helpers.

### Add advanced source-mode UI sketch

- Goal: let advanced users inspect provenance without overwhelming the public map.
- Touch first: `src/app-controller.js`, `src/ui/`, `docs/STANDARD_AND_ADVANCED_MODES.md`.
- Test: smallest frontend rendering/unit coverage available.
# Next: Review and activate approved open-news/social watchlists

Before enabling any new social/video provider, document official access, terms, attribution, quota budget, cache/retention policy, approved watchlists, and provider-specific test fixtures. Do not add scraping or browser credentials.
## 2026-10-02 — Working local Watch candidate owner decision

1. Review the running actual-public-data Reports workflow and independent evidence in WORKING_WATCH_LOCAL.md; accept or adjust the exact cumulative candidate after fresh canonical hash reconciliation.
2. Coordinate with the existing hosting/live-feed owner before canonical integration. Preserve inherited dirty work and immutable 16/41-path deliveries.
3. After explicit approval, use WORKING_WATCH_HOSTED_PLAN.md for a draft on the existing site. Resolve actual hosted source coverage, Cesium policy and durable-ingestion/recovery gates before publication; keep paid source budget zero.

### Website sign-in and news verification

Review public headline aggregation and provider terms. Keep guest access until a dedicated Supabase project, individual provider clients, account key custody and per-user hosted checks are complete. Verify the live NOAA link after an approved release.
