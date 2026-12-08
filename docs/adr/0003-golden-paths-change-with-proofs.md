# ADR 0003: A golden path changes only with its proofs passing

Status: accepted, 2026-12-07

## Context

Unit tests alone did not stop regressions in the flows users depend on: they
tested fragments, some were never run in CI, and some faked the logic under
test.

## Decision

Each golden path in `golden/paths.json` has three kinds of proof:

1. **One end-to-end test** (`tests/golden/<id>.e2e.mjs`) through the real entry
   point: real handlers and pages, a seeded database where the path stores
   data, a real headless browser for pages, and only the upstream network
   stubbed (`tests/golden/lib/upstream.mjs`).
2. **A formal model** of the path's decisions:
   - the change feed, which has concurrency and retention, is a TLA+ spec
     (`golden/specs/ChangeFeed.tla`) checked by TLC. Each `*_Broken*.cfg` beside
     it removes one safeguard and must fail, which proves the invariant can
     detect that bug;
   - every other path has fast-check property tests
     (`tests/golden/<id>.model.mjs`) against the real modules.
3. **A drift lock** (`golden/specs.lock.json`): the hash of every file a model
   describes. Changing one fails `npm run golden` until the model is re-proven
   with `npm run golden:relock -- <id>`, which re-runs the model and the e2e
   test before it rewrites the hash.

`node scripts/golden.mjs affected` maps a change to the paths it can break by
following the real import graph from each path's owners and tests. A change to
a shared core file runs every path. A change that reaches no path runs only the
registry check, so it stays fast.

## Consequences

- CI (`.github/workflows/validate.yml`, job `golden`) runs the affected paths on
  pull requests and all paths on `main`.
- Relocking is a reviewed act: the relock diff shows which modelled files
  changed, and the PR explains why the model still holds.
- Skipped or todo tests inside a golden proof fail the run.
