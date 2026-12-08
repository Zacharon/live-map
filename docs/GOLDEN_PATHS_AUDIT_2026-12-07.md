# Golden paths and simplification audit, 2026-12-07

Step 1 of two owner prompts: (a) question every abstraction and cut LOC and branches, with strict types and discriminated unions; (b) lock the golden user paths so a change that breaks one fails CI on its own. Both prompts call for reporting before building, so nothing in this report changes code.

Method: one read-only agent per path, one repo-wide simplification sweep and one toolchain research pass. Before writing this report I checked the top findings against the code. Baseline on `main` (`acbeab1`) passed: `check` in 9 s, `test:platform` in 17 s, `test:audit-repair` in 1 s and `validate` in 85 s. `validate` reaches live provider URLs, so it is not hermetic.

## Golden path registry (draft)

| # | Path | Entry | State it changes | Owner files | Tests today | Main gap |
|---|---|---|---|---|---|---|
| P1 | Events feed API | `GET /api/events`, `/.netlify/functions/events`, Worker | provider caches, `lastSuccess`, budgets, rate-limit buckets | `src/api/events-response.js`, `src/data/providers/{orchestrator,registry,scheduling,provider-activation,fetch-timeout,cache}.js`, `src/api/{request-validation,rate-limit}.js` | `run-tests.mjs` filter and partial cases; Worker 429/413 | No test of the full envelope. `tests/events-deadline-tests.mjs` is not run by CI. The 8 s deadline excludes the stored read and cache I/O. The request budget is recorded but never enforced. |
| P2 | Stored USGS ingestion + `/api/changes` | collection job, Worker queue, `GET /api/changes` | `lm_*` tables, outbox, change log, epoch and floor | `src/ingestion/*`, `src/api/changes-response.js`, `db/migrations/*` | `usgs-ingestion-tests`, `usgs-recovery-tests` (PGlite) | No reference model. The 409 `reason` is never asserted. Retention redaction produces a false `severity-band-change`. `/api/changes` has no `pg` timeouts. |
| P3 | Map/feed core loop | `index.html` → `app.js` → `app-controller.js` | `state.js` (about 70 fields), 13 localStorage keys, about 40 URL params | `src/app-controller.js`, `src/state.js`, `src/map/*`, `src/ui/osint-dashboard-v2/*`, `src/artifacts/event-artifacts.js` | Pure-module tests. The refresh tests cut source text out of `app-controller.js` with `indexOf` and run it in `vm`. | No browser test in CI. Presets and saved views change `hours` without refetching. A cache fallback keeps the cached "Operational" status. |
| P4 | Sources + diagnostics | `/api/sources`, `/sources`, `/api/provider-health`, `/diagnostics` | per-instance health maps | `src/sources/master-source-registry.js` plus six other registries | schema and enum checks in `run-tests.mjs` | Seven registries, about 12 status vocabularies. `noaa-swpc` is `live` in one registry and `partial` in master. `acled` uses an unlisted status. Each diagnostics load does a full upstream fan-out. |
| P5 | Country risk | `/api/countries`, `/api/country-risk`, `countries.html` | none (recomputed on every call) | `src/risk/country-risk.js`, `src/data/countries.js`, the two functions | boundaries, one HTTP case | **Bug:** `?country=` always returns `distributionWarnings: []` (`.filter` drops a non-enumerable property). `UK` resolves in one route but not the other. Impact, confidence and corroboration are never read. `previousScore` and trend values are invented. |
| P6 | Moving objects | `/api/moving-objects` | route cache, coordinator window, per-provider `lastAttempt` | `netlify/functions/moving-objects.mjs`, `src/moving-objects/*`, tracking providers | HTTP tests run with every provider off | Budget not tested at HTTP. `limit` is in the cache key, so varying it bypasses the cache and drains the shared 30/min budget. Once enabled, OpenSky has no timeout or byte cap and fails as a non-JSON 500. |
| P7 | Watch a place + story feed | place-watch form, refresh, Notification | `liveMapPlaceWatches` (no schema version) | `src/alerts/place-watch.js`, `src/ui/place-watch-{controller,panel}.js`, `src/intelligence/story-feed.js` | unit tests only; the controller is untested | Corrupt `seenEventIds` throws inside `loadEvents`, so the feed shows "Feed unavailable". Watches primed on empty data flood alerts. More than 500 matches re-alert forever. `new Notification` throws on Android Chrome. |

Checked against the code: the P5 bug (`country-risk.mjs:17-21`), the deadline tests not being wired (missing from `package.json`, CI and `run-tests.mjs`), and nothing reading budget exhaustion in the orchestrator. `functions/api/events.js` has no rate limit, but `wrangler.toml` deploys `src/worker.js`, so `functions/` looks undeployed. If so, it is dead code rather than an open route.

## Single source of truth: what collapses

1. **Registries → one master table** (P4). The master entry gets `adapterId`; runtime config joins on it. `PROVIDER_SOURCE_REGISTRY`, `DOMAIN_SOURCE_STATUS`, capability registry and the second registry map in `events-response` become derived views. About −600 net.
2. **Route table** (P1, P2, P4). One shared Request → Response handler per route, with one guard, one envelope and one CORS set. Keep `netlify/functions/events.mjs` as a shim for the contract route. Delete `functions/` if it is confirmed undeployed. About −350.
3. **Provider adapter runner.** One declarative `{id, url, parse, map, defaults}` per provider plus one runner and one fetch-with-timeout (currently six copies). About −700 to −900.
4. **Vocabulary module.** One discriminated union each for `ProviderStatus`, `SystemStatus`, `Mode`, `Severity` (three threshold sets today; "medium" vs "moderate"), `Domain`, `Verification` (`verificationStatus` vs `verificationState`), `RecordKind`, `Lifecycle`. Choosing one severity threshold set changes behaviour, so it needs owner approval.
5. **Helpers.** `clamp` ×4, haversine ×5, `numeric` ×7, `isoOrNull` ×5, URL checks ×10, `escapeHtml` ×2, `withTx` ×5, `pg` client setup ×3.
6. **Alert rules.** `alert-rules.js`, `renderAlerts`, `sessionAlertHistory` and `alerts-test.mjs` duplicate place-watch and never notify. About −95. `/api/alerts/test` is in the API contract, so removing it needs a contract change.

## Dead weight (no runtime reach)

- 652 lines in `src/` are reached only by tests or scripts. Examples: `orbital/satellite-proof`, `map/layer-access`, `capability-registry`, `source-adapter-contract`, `provider-source-links`.
- `operator-polish.css` (2,041 lines) is linked from no page.
- 28 scripts (1,522 lines) are referenced by nothing. Keep `apply-db-migrations`, `run-usgs-collection` and `run-usgs-retention` and add them to `package.json`.
- 12 test files (649 lines) are run by nothing, including `events-deadline`, `unknown-severity` and `foundation`. Wire them in or delete them; most should be wired in.
- `check` and `check:syntax` are 92 and 96 hand-listed `node --check` calls with 9 duplicates, and they cover only 112 of about 300 JS files. Replace them with one glob script.
- `src/features/*`, `src/server/*` and `src/shared` contain README stubs only.
- `synthetic-chokepoint-scenario.js` (411 lines) is statically imported at boot, so every visitor downloads a fixture.

## Realistic size of the cut

- **Runtime JS:** 24.4k → about 17–18.5k (−25 to −30%) without removing any feature.
- **Tests and scripts:** 9.7k → about 5.5–6.5k (−40%).
- **2x or more on runtime** is possible only by cutting features. That is an owner decision:
  - 3D globe: about −1.5k plus the Cesium vendor tree.
  - Chokepoint and investigation suite: about −3.4k.
  - Demo and stress modes: about −0.8k.
  - Scaffold dashboards: about −0.15k.

## Formal verification fit

- **P2 change feed:** a TLA+ spec. This is the one path where exhaustive checking earns its cost: cursors, epoch, retention floor and restore. The spec is drafted in the agent notes, with `NoSilentMiss`, `HighMono` and `CursorMono` invariants. Broken configs that must fail: restore without epoch rotation, and dispatch without the feed-state lock. Database drift check: a seeded PGlite run with randomized actions, comparing `lm_events_current` to a JS reference model after every step.
- **P1, P3, P5, P6, P7:** fast-check model-based and property tests (`fc.commands`, `fc.scheduler`). This covers the per-request provider status machine, the refresh lifecycle with superseded requests, the CII separation properties, the budget and coalescing invariants, and the watch alert lifecycle. No Java is needed.
- **Drift lock:** `specs/MAP.json` maps each spec to its owner files. CI fails when an owner file changes and its spec or model test does not.

## Enforcement toolchain (versions checked 2026-12-07)

- TypeScript 7.0.2 with `checkJs` and JSDoc, keeping `.js`. Strict settings: `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`. Three configs: browser, Netlify (Node) and Worker.
- oxlint 1.96.0 + oxlint-tsgolint (type-aware), `--deny-warnings`, `reportUnusedDisableDirectives`.
- ast-grep 0.51.3 for repo laws: no `.skip`, `.only` or `.todo`; no catch that only logs or swallows; no direct `process.env` outside the runtime boundary.
- knip 6.53.0 for unused files and exports; jscpd 5.4.3 for duplication.
- A `git grep` ban on `oxlint-disable`, `eslint-disable`, `@ts-ignore`, `@ts-expect-error` and `@ts-nocheck`. oxlint cannot forbid disable comments itself.
- TAP check: fail on any skipped or todo test.
- A guard-file diff check, plus CODEOWNERS and a GitHub ruleset with no bypass list. The ruleset is a GitHub settings change and needs owner action.
- Open questions to settle on a few files first: whether tsgolint applies type-aware rules to `.js` under `checkJs`, and whether oxlint ships `complexity`.

## Safe order

1. **Lock (tests before cuts).**
   - Replace the `vm`/`indexOf` refresh tests with an injectable `event-loader.js`.
   - Make `validate` and `e2e-smoke` hermetic, with fetch stubbed.
   - Wire in the 12 orphan tests.
   - Add one end-to-end test per path, using the existing CDP Edge harness in `scripts/design-browser.mjs` for P3 and P7.
   - Add the path → files map so CI runs only the affected tests.
2. **Fix the confirmed bugs** listed above, each with its failing test first.
3. **Cut.** In order: glob syntax check → orphan deletion → helpers → vocabulary unions → route table → registry merge → adapter runner → move fixtures out of boot → split `app-controller` (about 2,162 → about 500).
4. **Types and lint.** Gate `checkJs` per folder as each folder is cleaned up, then turn on the full ban list.
5. **ADRs and a lean AGENTS.md.** Move the machine-checkable prose rules into lint and CI.

## Owner decisions needed

- Feature cuts: 3D globe, investigation suite, demo modes, scaffold endpoints (the scaffold endpoints are in the API contract).
- Which severity threshold set becomes canonical.
- A GitHub ruleset with required checks and code-owner review on guard files.
- Whether `functions/` (Cloudflare Pages) is deployed anywhere.
