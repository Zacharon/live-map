# ADR 0002: One owner per concept

Status: accepted, 2026-12-07

## Context

Concepts such as "how a refresh failure is classified", "what makes a change
cursor stale" or "which sources are live" were decided in more than one place.
Tests then faked the decision instead of running it: the refresh harness in
`tests/audit-repair-tests.mjs` used its own `classifyFetchError` and backoff
constants, so it could pass while the page did something else.

## Decision

Each concept has exactly one owning module, and every caller imports it.
Decisions live in small pure modules with closed, typed vocabularies
(JSDoc discriminated unions); I/O lives in the callers. Examples:

| Concept | Owner |
|---|---|
| Refresh outcome, failure kind, backoff, newest-request gate | `src/feed/refresh-lifecycle.js` |
| Change cursor encoding and staleness | `src/ingestion/change-cursor.js` |
| Change-feed state machine | `golden/specs/ChangeFeed.tla` (spec), `src/ingestion/*` (code) |
| Source status and the "live" rule | `src/sources/master-source-registry.js` |

Tests import the owner. A test may fake I/O (network, clock, storage) but never
a decision.

## Consequences

- A closed union is handled with an exhaustive `switch`; adding a member forces
  every consumer to be updated.
- When a second implementation of a concept is found, the change that finds it
  removes it.
