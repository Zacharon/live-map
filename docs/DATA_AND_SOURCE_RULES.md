# Data and Source Rules

Moved verbatim from `AGENTS.md` on 2026-12-07. These rules bind every change.

## Secrets and Data Safety

- Never expose secrets, access tokens, API keys, emails used for provider auth, or private credentials in browser code.
- Keep provider credentials only in the settings of the host that uses them (Netlify environment variables, Cloudflare variables or bindings).
- Do not place real API keys in `.env.example`, docs, tests, fixtures, screenshots, or source files.
- Never label fixtures, placeholder data, unavailable providers, or planned integrations as live.
- Never mark a master source registry entry `live` unless an adapter exists, terms are reviewed, attribution is implemented, and cache/retention policies are documented.
- Do not fabricate missing event data.
- Report 0 only when the source sent an empty list. An answer without its list, such as an error page sent with status 200, is an outage.
- Do not fabricate geography for non-geographic cyber, finance, or reference records.
- Do not present simplified country bounds as legal or precise boundaries.
- Keep detailed provider diagnostics on `/diagnostics`; the public dashboard should show only compact data-status summaries.
- Keep CII severity, confidence, impact, freshness, corroboration, and completeness separate. Do not collapse them into an unexplained number.
- Do not map SEC issuers to headquarters merely to create event markers.
- Do not claim causality between official economic, filing, energy, or market records and price movements unless verified by sources.
- Do not poll aircraft or vessel providers globally. Moving-object requests must be viewport-limited, server-side, cached, and capped.
- Do not expose OpenSky, Global Fishing Watch, AISHub, ADS-B, or AIS credentials in browser code.
- Do not claim complete global flight or vessel coverage.
- Do not identify private aircraft owners or infer vessel cargo/illegal behavior from position data.
- Sensitive humanitarian locations must be generalized or suppressed when precise display could increase risk.
- Do not mirror full copyrighted reports, PDFs, photos, exploit code, or malware samples.
- Do not add paid services without explicit approval.
- Keep public-information and risk claims explainable.
- Treat this application as informational, not emergency dispatch or operational guidance.

## Source Quality

### Open News and Social Signals

- Never scrape restricted platforms or use access-control bypasses; registry-only means registry-only.
- Treat same organization, canonical URL, mirrors, and declared syndication as one source for corroboration.
- Never let reposts, cross-posts, likes, views, or social volume create verification.
- Keep social/video content metadata-only: no full text, comments, transcripts, chats, profiles, or raw payload retention without a documented review.
- Keep feed URLs allowlisted and server-side; preserve SSRF redirect and body limits.

- Every live event source must include attribution, source URL, provider freshness, and source status.
- Every registry source must include access classification, implementation status, source tier, verification state, source URL, attribution, review dates, cache guidance, retention guidance, and limitations.
- Provider failures must be visible in `sourceStatus` and must not be hidden behind a successful-looking workflow result.
- If freshness, source status, or attribution changes, update the relevant docs and validator checks.
- Keep taxonomy, grouping, sorting, incident clustering, and provider-health behavior documented when changed.
- Keep non-geographic event behavior, request budgets, and provider scheduling documented when changed.
- Keep finance/commodity event classification, observation-vs-event rules, and provider-state behavior documented when changed.
- Keep country navigation, country-score methodology, diagnostics separation, provider capabilities, and opt-in provider gating documented when changed.
- Keep consumer UX, Standard/Advanced mode, moving-object API limits, tracking privacy disclosures, and aviation/maritime provider boundaries documented when changed.
