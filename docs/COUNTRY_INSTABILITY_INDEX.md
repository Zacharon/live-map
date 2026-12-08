# Country Instability Index

The Country Instability Index, abbreviated CII, is an experimental analytic indicator.

It is not an official government, travel, insurance, legal, credit, or financial rating.

## Scale

- 0-19: Stable
- 20-39: Guarded
- 40-59: Elevated
- 60-79: High
- 80-100: Critical

## CII v2 factors

- Structural baseline
- Recent pressure
- Economic and infrastructure pressure
- Cross-domain escalation
- Event decay and freshness
- Verification state
- Source tier
- Incident deduplication
- Provider coverage

Severity, confidence, impact, freshness, corroboration, and completeness are reported separately.

The app shows score, level, confidence, completeness, source coverage, factor contribution, calculation time, trend, and limitations. Confidence is reduced when data is incomplete or stale.

Scores are a pure function of the events, the calculation time `now` and provider status. Freshness in confidence, completeness and trend is measured against that same `now` (the request time on `/api/country-risk`), never a second clock read. Distribution warnings are computed over the full ranking, before any country filter.

See `docs/CII_V2_METHODOLOGY.md` and `docs/CII_SCORE_DISTRIBUTION.md`.

