# ADR 0004: The checks cannot be bypassed

Status: accepted, 2026-12-07

## Context

A check that an agent can switch off is a suggestion. The usual ways around a
check are a disable comment, a skipped test, a `|| true` or
`continue-on-error`, or an edit to the check's own configuration.

## Decision

`scripts/guard.mjs` runs first in CI and fails on:

1. any lint or type disable comment outside `vendor/`;
2. any skipped, focused or todo test;
3. any bypass flag in `package.json` scripts or workflows;
4. a `lint` script other than exactly `oxlint` (all rules and options live in
   `.oxlintrc.json`, with warnings denied);
5. a change to a guard file (the lint config, the guard and golden scripts,
   `golden/`, the golden tests, package scripts, workflows, CODEOWNERS and these ADRs)
   without the `guard-approved` label on the pull request.

Only the repository owner adds `guard-approved`. Agents never add it, never
edit a guard file to make a check pass, and fix the code instead. If a rule is
wrong, the agent proposes the rule change in its own pull request and says why.

Every failure message names its fix.

## Owner actions this ADR depends on

The repository cannot enforce these on itself. Until the owner sets them on
GitHub, the guard makes a bypass visible but cannot block it:

- A ruleset on `main` requiring the `Validate` checks to pass and requiring
  code-owner review (`.github/CODEOWNERS` lists the guard files).
- Label permissions such that only the owner can add `guard-approved`.

## Consequences

- Lint findings are fixed, never silenced. A rule that cannot be satisfied is
  removed from `.oxlintrc.json` in a reviewed change.
- A pull request that edits a workflow always needs the owner, because the
  workflow is what runs the guard.
