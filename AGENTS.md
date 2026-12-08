# Live Map Agent Instructions

Live Map is a static map and report site (plain-JS ES modules, no build step) with
Netlify functions, a Cloudflare Worker, and optional Postgres for stored USGS data.
These instructions apply to the whole repository.

## Read first

1. `golden/paths.json`: the flows that must always work, their owner files and proofs.
2. `docs/adr/`: the four laws (one canonical path, one owner per concept, golden paths
   change only with proofs passing, checks cannot be bypassed).
3. `docs/DATA_AND_SOURCE_RULES.md` and `docs/SECURITY_INVARIANTS.md`: data honesty,
   secrets, privacy and source-quality rules. They bind every change.
4. `docs/API_CONTRACTS.md` when you touch an API; `docs/NEXT_TASK_QUEUE.md` and
   `docs/LAST_30_DAYS.md` for current work.

Read further files only as the task needs them.

## Before you change code

- `node scripts/golden.mjs affected --files <a,b>` shows which golden paths a change can
  break. Run those paths: `npm run golden:run -- <id>`.
- If you change a file a model describes, `npm run golden` fails on drift. Check the model
  still holds, then `npm run golden:relock -- <id>` (it re-runs the model and e2e first).
- When two modules do one job, move callers to one and delete the other.

## Checks

Every change must pass, locally and in CI:

```bash
npm run guard     # no disable comments, skipped tests or bypass flags
npm run lint      # oxlint, rules in .oxlintrc.json, warnings denied
npm run check     # syntax and route exports
npm run golden    # registry and drift lock
npm run golden:affected
```

Fix the code, never the check. Do not edit guard files (`.oxlintrc.json`,
`scripts/guard.mjs`, `scripts/golden*.mjs`, `golden/`, `tests/golden/`, `.github/`, `package.json`,
`docs/adr/`) to make a check pass, and never add the `guard-approved` label. That label is
the owner's.

Release changes also run `npm run smoke:production` and `npm run security:scan`. If a
Windows shell cannot find `npm`, see `docs/LOCAL_VALIDATION.md`.

## Never, without the owner's explicit request

- Deploy (Netlify deploys, build hooks, deploy APIs), merge pull requests, or push to
  `main`. Work on a branch and open a pull request.
- Add paid services.
- Break `/api/events`, `/.netlify/functions/events`, `/api/sources` or `/sources`, or the
  Netlify layout (publish `.`, functions `netlify/functions`). Browser code stays
  static-host friendly; a build step needs `README.md`, `netlify.toml` and CI updated together.

Update docs when behaviour, API shape, provider status or validation changes.
