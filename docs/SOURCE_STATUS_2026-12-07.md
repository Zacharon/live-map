# Source status, 2026-12-07

Read from the live site's source diagnostics in a real browser on 2026-12-07. Nothing here was changed in Netlify.

## Live: 9 sources

USGS earthquakes, NASA EONET, NWS alerts, GDACS, NOAA space weather, CISA KEV, NVD (reachable, 0 new records in the window), official RSS feeds and service status pages.

## Switched off: 19 sources

None of these is failing. Each one waits for an environment setting on the liveworldmap Netlify site, and a redeploy, before it reports.

| Source | Setting it needs | Cost |
| --- | --- | --- |
| NHC storms | `NHC_ENABLED=true` | Free, no key |
| Security RSS | `SECURITY_RSS_ENABLED=true` | Free, no key |
| Weather RSS | `WEATHER_RSS_ENABLED=true` | Free, no key |
| Health RSS | `HEALTH_RSS_ENABLED=true` | Free, no key |
| Positive news RSS | `POSITIVE_RSS_ENABLED=true` | Free, no key |
| Hacker News | `HACKER_NEWS_ENABLED=true` | Free, no key |
| Wikimedia | `WIKIMEDIA_ENABLED=true` | Free, no key |
| Bluesky | `BLUESKY_ENABLED=true` | Free, no key |
| GDELT | `GDELT_ENABLED=true` (registry asks for a review first) | Free, no key |
| Mastodon | `MASTODON_ENABLED=true` and `MASTODON_INSTANCE_URL` | Free, no key |
| Twitch | `TWITCH_ENABLED=true` and `TWITCH_CLIENT_ID` | Free key |
| Kick | `KICK_ENABLED=true` | Free, no key |
| NASA FIRMS fires | `NASA_FIRMS_MAP_KEY` | Free key |
| FRED | `FRED_API_KEY` | Free key |
| EIA | `EIA_API_KEY` | Free key |
| SEC EDGAR | `SEC_CONTACT_EMAIL` | Free, contact address |
| ReliefWeb | `RELIEFWEB_APPNAME` | Free, app name |
| RIPEstat | `RIPESTAT_SOURCEAPP` | Free, app name |
| YouTube | `YOUTUBE_ENABLED=true` and `YOUTUBE_API_KEY` | Free key with quota |

The coverage chip now reads "9 live feeds · 19 off" instead of "9 of 28 sources reporting", and only turns to partial when a source that is switched on has a problem.
