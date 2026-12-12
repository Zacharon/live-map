# Provider setup

Find free, no-key and bring-your-own-key sources on [Source Explorer](/sources), then use this page to configure your own deployment. Names only: never put a value in this repository, a page or the browser.

## What the labels mean

| Label | Meaning |
| --- | --- |
| No key needed | Open access with no key recorded. An on/off switch may still be needed. |
| Bring your own key | The provider issues a key or account credential to you. Live Map supplies none. |
| Account or ID needed | Registration or an identifier (app name, contact address) rather than an API key. |
| Paid or licensed access | Needs a commercial or licensed agreement. Live Map has no activation for these. |
| Link only | Live Map only links to the source. There is no key to bring. |
| Key need unknown | The registry does not say, or its fields disagree. |
| Listed as free | The registry records a free public read. Hosting and egress still cost whatever your host charges. |
| Price not recorded | No price is recorded. This is not the same as free. |

Today the registry holds 118 sources: 75 need no key, 13 take your own key, and 3 are listed as free. Most prices are not recorded.

"Adapter built" means code exists. It does not mean the source is configured or working on any deployment.

## Steps

1. Read the provider's terms and docs. Do not switch on a source whose terms you have not accepted.
2. Get your own key, account or identifier if the source needs one. Do not add a paid service without deciding to pay for it.
3. In your Netlify project, open Project configuration, then Environment variables, and add the names from the table below. Names ending in `_ENABLED` take `true`. Names ending in `_CONFIRMED` or `_REVIEWED` take `true` only after you have done that review or hold that written permission.
4. Redeploy.
5. Check [Diagnostics](/diagnostics) for the source's reported state. Setting a name proves nothing by itself.

Provider keys belong in server environment variables only. See [Data and source rules](DATA_AND_SOURCE_RULES.md) and [Security invariants](SECURITY_INVARIANTS.md).

## Adapter built

| Source | Key | Price | Names | Docs |
| --- | --- | --- | --- | --- |
| ADSB.lol aircraft observations | No key needed | Listed as free | `ADSB_LOL_ENABLED`, `ADSB_LOL_TERMS_REVIEWED` | [Docs](https://www.adsb.lol/docs/open-data/api/) |
| Bluesky API | No key needed | Price not recorded | `BLUESKY_ENABLED` | [Docs](https://docs.bsky.app/) |
| Federal Reserve Economic Data API | Bring your own key | Price not recorded | `FRED_API_KEY` | [Docs](https://fred.stlouisfed.org/docs/api/fred/) |
| Fintraffic Digitraffic Marine AIS | No key needed | Listed as free | `DIGITRAFFIC_ENABLED` | [Docs](https://www.digitraffic.fi/en/marine-traffic/) |
| GDELT DOC API | No key needed | Price not recorded | `GDELT_ENABLED` | [Docs](https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/) |
| Hacker News API | No key needed | Price not recorded | `HACKER_NEWS_ENABLED` | [Docs](https://github.com/HackerNews/API) |
| Mastodon API | No key needed | Price not recorded | `MASTODON_ENABLED`, `MASTODON_INSTANCE_URL` | [Docs](https://docs.joinmastodon.org/api/) |
| NASA FIRMS | Bring your own key | Price not recorded | `NASA_FIRMS_MAP_KEY` | [Docs](https://firms.modaps.eosdis.nasa.gov/) |
| NIST NVD API | Key need unknown | Price not recorded | `NVD_API_KEY` | [Docs](https://nvd.nist.gov/developers/vulnerabilities) |
| NOAA NHC / CPHC Current Storms | No key needed | Listed as free | `NHC_ENABLED` | [Docs](https://www.nhc.noaa.gov/productexamples/) |
| Official Health and Humanitarian RSS Feeds | No key needed | Price not recorded | `HEALTH_RSS_ENABLED` | [Docs](https://www.who.int/emergencies/disease-outbreak-news) |
| Official Positive Development RSS Feeds | No key needed | Price not recorded | `POSITIVE_RSS_ENABLED` | [Docs](https://www.nasa.gov/news/) |
| Official Security RSS Feeds | No key needed | Price not recorded | `SECURITY_RSS_ENABLED` | [Docs](https://press.un.org/en/security-council) |
| Official Weather and Hazard RSS Feeds | No key needed | Price not recorded | `WEATHER_RSS_ENABLED` | [Docs](https://www.weather.gov/documentation/services-web-api) |
| OpenSky Network | Bring your own key | Price not recorded | `OPENSKY_ENABLED`, `OPENSKY_OPERATIONAL_LICENSE_CONFIRMED`, `OPENSKY_CLIENT_ID`, `OPENSKY_CLIENT_SECRET` | [Docs](https://openskynetwork.github.io/opensky-api/) |
| ReliefWeb API | Account or ID needed | Price not recorded | `RELIEFWEB_APPNAME` | [Docs](https://apidoc.reliefweb.int/) |
| RIPEstat | Account or ID needed | Price not recorded | `RIPESTAT_SOURCEAPP`, `RIPESTAT_RESOURCES` | [Docs](https://stat.ripe.net/docs/data_api) |
| SEC EDGAR Submissions | Account or ID needed | Price not recorded | `SEC_CONTACT_EMAIL`, `SEC_CIKS` | [Docs](https://www.sec.gov/search-filings/edgar-application-programming-interfaces) |
| U.S. EIA Open Data | Bring your own key | Price not recorded | `EIA_API_KEY` | [Docs](https://www.eia.gov/opendata/) |
| Wikimedia Recent Changes | No key needed | Price not recorded | `WIKIMEDIA_ENABLED` | [Docs](https://www.mediawiki.org/wiki/API:RecentChanges) |
| YouTube Data API | Bring your own key | Price not recorded | `YOUTUBE_ENABLED`, `YOUTUBE_API_KEY` | [Docs](https://developers.google.com/youtube/v3) |

## Placeholder adapters

These return no data even when every name is set. A code change and an access review come first.

| Source | Key | Price | Names | Docs |
| --- | --- | --- | --- | --- |
| AISHub | Bring your own key | Price not recorded | `AISHUB_ENABLED`, `AISHUB_USERNAME` | [Docs](https://www.aishub.net/api) |
| Global Fishing Watch | Bring your own key | Price not recorded | `GFW_ENABLED`, `GFW_API_TOKEN` | [Docs](https://globalfishingwatch.org/our-apis/) |
| Kick developer access | Account or ID needed | Price not recorded | `KICK_ENABLED` | [Docs](https://docs.kick.com/) |
| Twitch API | Bring your own key | Price not recorded | `TWITCH_ENABLED`, `TWITCH_CLIENT_ID` | [Docs](https://dev.twitch.tv/docs/api/) |

## No adapter yet

Nothing reads these names. They are recorded for possible future work.

| Source | Key | Price | Names | Docs |
| --- | --- | --- | --- | --- |
| ACLED | Bring your own key | Price not recorded | `ACLED_EMAIL`, `ACLED_ACCESS_TOKEN` | [Docs](https://developer.acleddata.com/) |
| Cloudflare Radar | Bring your own key | Price not recorded | `CLOUDFLARE_RADAR_TOKEN` | [Docs](https://developers.cloudflare.com/radar/) |

## Known gaps

- `NVD_API_KEY` is recorded for NVD, but no server code reads it.
- Sources with no names in the registry are not listed here. Open them on [Source Explorer](/sources).
