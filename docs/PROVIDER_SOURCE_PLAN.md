# Provider Source Plan

Live Map keeps provider status in code at `src/data/providers/source-registry.js`. A source is not marked live until its adapter exists, is tested, and appears in provider-health diagnostics.

## Live Providers

- USGS Earthquake Hazards Program: global earthquake feed.
- NASA EONET: global open natural-hazard events.
- NOAA/NWS Active Alerts: United States weather alerts from `https://api.weather.gov/alerts/active`.
- GDACS: global disaster alerts from the official GeoJSON event-list API.

## Planned Provider Order

1. NOAA/NWS weather alerts
2. ReliefWeb humanitarian events
3. GDELT major-news discovery
4. CISA and NVD technology/cyber events
5. SEC EDGAR finance events
6. EIA commodity events
7. ACLED conflict events
8. Aircraft tracking
9. Maritime tracking

## Domain Notes

- Weather: NWS is live for U.S. active alerts. GDACS tropical cyclone alerts are live as global disaster alerts. NHC, SPC, SWPC, MeteoAlarm, ECCC, Australia BOM, and national meteorological agencies are planned.
- Natural disasters: USGS, EONET, and GDACS are live. FIRMS, NOAA tsunami alerts, and Copernicus EMS are planned.
- Humanitarian: ReliefWeb V2 is implemented as configuration-required and requires a pre-approved `RELIEFWEB_APPNAME`. UN OCHA HDX, UNHCR, WHO, UNICEF, and IFRC are planned.
- Technology and cyber: CISA KEV is implemented as a non-geographic feed. NVD enrichment is implemented conservatively for focused CVE lookups. CISA advisories, GitHub Status, Cloudflare Status/Radar, AWS, Azure, Google Cloud, RIPEstat, and IODA are planned. CVEs are not mapped as geographic incidents by default.
- Finance and commodities: SEC EDGAR, FRED, and EIA foundations are implemented as configuration-required official-source adapters. SEC filings, macro series, and energy observations are non-geographic by default and do not claim market causality.
- Finance and markets: SEC EDGAR, central-bank releases, FRED, World Bank, IMF, official exchange notices, and licensed market-price adapters are planned. SEC EDGAR is a primary filings source, not a stock-price feed.
- Commodities and supply chain: EIA, USDA, FAOSTAT, World Bank commodity data, USGS minerals, official port authority alerts, and operator notices are planned.
- Major news: GDELT is discovery-only and remains single-source/unverified until corroborated.
- Conflicts and security: ACLED, UCDP, GDELT discovery, official government/UN statements, CrisisWatch, GeoConfirmed where terms permit, and maritime security advisories are planned. Restricted sites should not be scraped.
- Aviation: OpenSky is the first planned prototype. Use viewport queries only and review coverage, authentication, quotas, and permitted use.
- Maritime: Global Fishing Watch, AISHub, and licensed AIS providers are planned. Do not scrape MarineTraffic, VesselFinder, or similar commercial sites.
- Infrastructure: separate static assets from verified active outages.
- Positive developments: require measurable positive outcomes from primary institutional sources, not sentiment.

## Durable Provider Cache

`src/data/providers/cache.js` defines the provider-cache interface:

```js
{
  get(providerId),
  set(providerId, payload, metadata),
  delete(providerId)
}
```

The default implementation is in-memory for local tests and zero-cost operation. Netlify Blobs can be enabled by setting:

```text
NETLIFY_BLOBS_PROVIDER_CACHE=true
```

The cache stores normalized accepted events and metadata only. It must not store secrets or unnecessary raw provider payloads.

## GDACS Implementation Notes

GDACS uses the official GeoJSON event-list endpoint:

`https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH`

The older `data.gdacs.org` host now redirects to a "temporarily unavailable" page. The adapter makes two requests: `eventlist=FL;TC;VO;DR` at every alert level, and the default list, which is orange and red alerts of every type. The API ignores `eventtypes` and returns nothing when `eventlist` names more than four types. If the first list fails, GDACS counts as unanswered; if only the second fails, it is degraded with a warning. It preserves source report/detail/geometry URLs, and keeps GDACS verification at `reported` unless another independent provider corroborates the same incident. GDACS is a structured established source, not an automatic primary-confirmed local authority.

