# ADR 0001: One canonical path per user flow

Status: accepted, 2026-12-07

## Context

Live Map grew several ways to do the same thing: a Netlify function, a Pages
function and a Worker route for `/api/events`, three provider registries, and
two retry policies (one in the controller, one in each test harness). Each copy
drifted. The audit in `docs/GOLDEN_PATHS_AUDIT_2026-12-07.md` found bugs that
existed in one copy but not another.

## Decision

Every user flow that must always work is a **golden path** listed in
`golden/paths.json`. That registry is the single list of entry points, the
state each flow changes, the files that own it, its end-to-end test, its other
tests and its formal model.

A flow has one canonical implementation. When two modules do the same job,
callers move to one and the other is deleted in the same change. A new entry
point (a route, a page, a job) for an existing flow calls the canonical module;
it does not re-implement it.

## Consequences

- `npm run golden` fails when the registry names a file that does not exist,
  or a modelled file is not an owner.
- `node scripts/golden.mjs unguarded` lists runtime files no golden path
  reaches. Each is either brought under a path or deleted.
- Adding a flow means adding a registry entry with its e2e test and model in
  the same change.
