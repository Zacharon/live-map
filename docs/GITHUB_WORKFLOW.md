# GitHub Workflow

Live Map is a public GitHub repository. Changes are reviewed and checked there. Both hosts build from `main`.

## Hosts

| | Netlify | Cloudflare Worker |
| --- | --- | --- |
| Role | Production | Second copy, and the only home of alerts |
| Address | https://liveworldmap.netlify.app/ | https://live-map.zacharyfavaron.workers.dev/ |
| Settings | `netlify.toml`, `netlify/functions/` | `wrangler.toml`, `src/worker.js` |
| Routes | every route except `/api/push` | see the runtime column in [API_CONTRACTS.md](API_CONTRACTS.md) |
| Limit to know | A production deploy costs 15 of 300 free credits a month. When they are used up, Netlify skips the deploy and keeps serving the old version. | 10 ms of processor time for one answer |
| Previews | one for each pull request, free | one for each pushed branch, public |

`tests/host-parity-tests.mjs` fails when a route exists on one host only and the contract table does not say so. A move to another host starts from that table, from the two settings files, and from `src/push/site.js`, which names both addresses.

GitHub Pages cannot run the API, so it is no host for the app.

## Target Flow

1. Codex or another agent creates a feature branch.
2. The agent opens a pull request into `main`.
3. GitHub Actions run validation and security checks.
4. The owner merges, or approves the merge.
5. Netlify and Cloudflare build from `main`.
6. Someone checks the live site (see Post-Merge Verification).

Agents must not push directly to `main`, merge PRs, run production deploy commands, or run `wrangler deploy` unless explicitly approved.

## Repository Settings

State on 2026-12-26:

- Public. Default branch `main`. Squash merge only. Auto-merge is allowed.
- "Automatically delete head branches" is on, but the ruleset below keeps every branch.

## Main Branch Rules

Two rulesets are active:

- `main: validate and golden must pass`: a merge to `main` needs both checks green.
- `main`: no direct push, no force push and no deletion. It covers **every** branch, so a pushed branch takes no second push. Finish and test a branch before its first push; a correction after that needs a new branch.

A pull request that changes a guard file also needs the owner's `guard-approved` label ([ADR 0004](adr/0004-unbypassable-checks.md)).

## GitHub Actions

Use GitHub-hosted runners only.

Current workflows:

- `.github/workflows/validate.yml`
  - Runs on pull requests, pushes to `main`, and manual dispatch.
  - Uses `ubuntu-latest`.
  - Job `validate`: guard, lint, syntax, tests and validation.
  - Job `golden`: the golden paths that the change can affect.
- `.github/workflows/security.yml`
  - Runs on pull requests, pushes to `main`, and manual dispatch.
  - Uses `ubuntu-latest`.
  - Runs `npm run security:scan`.
  - Runs CodeQL JavaScript analysis as best-effort.
- `.github/workflows/production-smoke-test.yml`
  - Runs only on schedule or manual dispatch.
  - Uses `ubuntu-latest`.
  - Runs `npm run smoke:production`.

Do not add deployment steps to these workflows without an explicit deployment decision. Netlify and Cloudflare build `main` themselves.

## Environments

These GitHub environments exist:

- `preview`
- `production`

Recommended `production` settings:

- Restrict deployment branches to `main`.
- Require reviewer approval if GitHub Actions ever deploys production.
- Store production deployment secrets here only if GitHub Actions becomes the deployer.

Both hosts build by themselves, so GitHub needs no deployment secrets. Do not add fake secrets. Do not commit real secrets.

Manual path:

1. Open GitHub repository Settings.
2. Open Environments.
3. Create `preview`.
4. Create `production`.
5. For `production`, restrict deployment branches to `main` and add required reviewers if available.

## Codespaces

Codespaces is optional for manual development only.

- Do not rely on Codespaces for deployment.
- Do not enable prebuilds unless there is a measured need.
- Stop Codespaces when done.
- Keep spending limits low.
- Keep secrets in the settings of GitHub, Netlify or Cloudflare, never in the repo.

## Secret Handling

Never commit:

- API keys.
- Tokens.
- Provider credentials.
- OAuth client secrets.
- Private auth/contact emails.
- `.env` files.
- Screenshots or fixtures containing secrets.

Provider integrations must stay server-side. Browser code must not receive Cloudflare, Netlify, OpenSky, Global Fishing Watch, AISHub, finance, cyber, AI, or licensed-data credentials.

## Agent Rules

Codex and other agents may:

- Create feature branches.
- Edit focused docs, workflow, test, and source files.
- Open PRs into `main`.
- Enable PR auto-merge when repository settings allow it and the user has requested that behavior.

Codex and other agents must not:

- Push directly to `main`.
- Merge PRs unless explicitly approved.
- Run `wrangler deploy` unless explicitly approved.
- Run Netlify, Vercel, Cloudflare, build-hook, or deployment API commands unless explicitly approved.
- Break the Netlify layout or a route that `docs/API_CONTRACTS.md` lists.
- Touch untracked `artifacts/`.
- Include `docs/CHAT_HANDOFF_SUMMARY.md` unless explicitly approved.

## Post-Merge Verification

After a merge, when the builds have finished:

1. Check in Netlify that the deploy is published and not skipped. A skipped deploy leaves the old version online.
2. Open https://liveworldmap.netlify.app/ and https://live-map.zacharyfavaron.workers.dev/ and confirm that the page loads.
3. Open `/api/events?hours=168` on both and confirm it returns JSON.
4. Confirm the frontend does not show fake success for missing providers.
5. Confirm provider/source degradation remains visible when upstream providers are unavailable or credential-gated.
6. Confirm that unknown `/api/*` routes return JSON 404 on the Cloudflare copy. Netlify answers with its own 404 web page.
