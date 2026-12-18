# Data Sources

## Live or partially live

- USGS Earthquake Hazards Program: public earthquake GeoJSON feeds.
- NASA EONET: public natural hazard event feed. Provider availability can be intermittent.
- NOAA/NWS Alerts: public U.S. weather alert API. The CAP `severity` field sets the band: Extreme is critical, Severe high, Moderate medium and Minor low. `urgency` and `certainty` order alerts inside a band. The product tier then caps the score: Warning > Watch > Advisory > Statement, so watches top out at high, advisories at medium and statements at low. Cancelled and past alerts score low. Different NWS products from one office are never merged into one record (`src/data/providers/nws.js`, `tests/nws-severity-tests.mjs`).
- GDACS: public global disaster RSS feeds for earthquakes, tropical cyclones, floods, volcanoes, and drought.
- CISA Known Exploited Vulnerabilities: official non-geographic technology/cyber feed.
- Official RSS/Atom allowlist: metadata-only feed items from approved official feeds. These are discovery leads unless independently promoted.
- Official Statuspage incidents: active user-impacting service incidents from approved public status pages.

## Conflict coverage

No live source of located conflict events is connected, so the Conflict view maps nothing. A dated, provisional set of [UCDP conflict events](CONFLICT_DATA.md) is available as two layers under Data layers. ACLED needs a license review, and GDELT discovery is built but stays off until reviewed. UN and IAEA security headlines from the official RSS allowlist load as unlocated discovery leads, and the Conflict view says so instead of showing a blank list.

## Configuration-required or enrichment sources

- ReliefWeb V2: humanitarian reports adapter is implemented, but live queries require a pre-approved `RELIEFWEB_APPNAME`. The provider uses source attribution, limited excerpts, and country-level or suppressed locations for sensitive records.
- NIST NVD CVE API 2.0: focused CVE enrichment is implemented for selected CVE IDs. Bulk vulnerability ingestion is intentionally disabled. `NVD_API_KEY` is optional and should stay server-side.
- SEC EDGAR: material filing adapter is implemented, but live queries require `SEC_CONTACT_EMAIL` and a controlled CIK allowlist. It is not a stock-price feed.
- FRED: macroeconomic observation adapter is implemented, but live queries require `FRED_API_KEY` and use an allowlist of important series.
- EIA: commodity and energy observation adapter is implemented, but live queries require `EIA_API_KEY` and controlled dataset routes.
- GDELT DOC API: discovery-lead adapter is implemented, but live queries require `GDELT_ENABLED=true`. It stores metadata and links only.
- RIPEstat: Internet-routing observation adapter is implemented, but live queries require `RIPESTAT_SOURCEAPP` and `RIPESTAT_RESOURCES`.
- Cloudflare Radar: authenticated integration boundary is documented for future work. It does not run API queries in this phase.
- Security, weather, health/humanitarian, and positive-development RSS groups: implemented as independently controlled allowlists but disabled until `SECURITY_RSS_ENABLED`, `WEATHER_RSS_ENABLED`, `HEALTH_RSS_ENABLED`, or `POSITIVE_RSS_ENABLED` is set to `true`.
- OpenSky: viewport-limited aircraft tracking boundary is implemented but disabled until OAuth credentials are configured.
- Global Fishing Watch: maritime activity boundary is implemented but disabled until API authorization and endpoint-specific terms are reviewed.
- AISHub: AIS boundary is documented and configuration-required; participation/access requirements must be met before activation.
- Strategic chokepoint registry: local generalized reference geometry informed by International Hydrographic Organization and International Maritime Organization public references. It is not a real-time provider or operational navigation feed.

## Registry or development fixture

- Master OSINT source registry: governed source directory in `src/sources/master-source-registry.js`.
- Source Explorer: `/sources` and `/api/sources` for browsing access classification, status, licensing, review dates, limitations, and implementation state.
- Exchange registry: static registry of 92 global stock exchanges for Phase 1 UI and adapter work.
- The [Markets explorer](MARKETS_EXPLORER.md) includes a dated copy of [ECB euro reference rates](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html) for seven currencies from September 14 through December 11, 2026. Source: ECB statistics, retrieved December 12, 2026. Live Map calculates the changes. The live connector remains planned.
- Watchlist prices come from a local CSV and stay in the tab. Market cards elsewhere use development fixtures.
- Layer catalog: source-transparent list of live, planned, disabled, credentialed, and partially available layers.

## Credentialed future sources

- ACLED
- ADS-B providers
- AIS providers
- Finance providers
- SEC EDGAR contact email and CIK allowlist
- FRED API key for macro observations
- EIA API key for energy observations
- GDELT opt-in flag for discovery leads
- RIPEstat sourceapp and resource allowlist
- Cloudflare Radar token for future authenticated boundary
- NASA FIRMS
- ReliefWeb appname for live humanitarian reports
- Groq
- OpenRouter
- Supabase or Neon

Credentials must be stored server-side through Cloudflare or Netlify environment variables.

See also:

- `docs/MASTER_SOURCE_REGISTRY.md`
- `docs/SOURCE_ACCESS_CLASSIFICATIONS.md`
- `docs/SOURCE_QUALITY_AND_VERIFICATION.md`
- `docs/LICENSING_AND_REDISTRIBUTION.md`
- `docs/MULTI_DOMAIN_IMPLEMENTATION_PLAN.md`
- `docs/NON_GEOGRAPHIC_EVENTS.md`
- `docs/SEC_EDGAR_PROVIDER.md`
- `docs/FRED_PROVIDER.md`
- `docs/EIA_PROVIDER.md`
- `docs/OPEN_PROVIDER_EXPANSION.md`
- `docs/DIAGNOSTICS_UI.md`
- `docs/OPENSKY_PROVIDER.md`
- `docs/GLOBAL_FISHING_WATCH_PROVIDER.md`
- `docs/AISHUB_PROVIDER_BOUNDARY.md`
- `docs/TRACKING_PRIVACY_AND_LIMITATIONS.md`
- `docs/STRATEGIC_CHOKEPOINTS_V1.md`
- `docs/STRATEGIC_DATA_SOURCE_ROADMAP.md`

# Open News and Social Signals

Open news/social records are source observations, not automatic events. See `OPEN_NEWS_SOCIAL_SIGNAL_FUSION_V1.md` and `SOCIAL_PLATFORM_ACCESS_MATRIX.md` for access status and limitations.
