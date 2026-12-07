# Source status, 2026-12-07

Read from the live `/api/events` (eight samples, cache-busted like the browser) on 2026-12-07, after the RSS and social flags were switched on. Nothing was changed in Netlify.

The coverage chip now reads **12 live · 4 partial · 1 down**. Switched-off sources are left out of the label and counted in the popover and on `/diagnostics`.

## Live: 12

USGS, NASA EONET, NWS alerts, GDACS, NOAA space weather, NHC storms, CISA KEV, NVD (reachable, no focused targets), official RSS, status pages, Hacker News, Wikimedia.

## Partial: 4

These are real failures, not a design note. Each RSS group still returns records from its working feeds, but some of its configured feeds fail. Until this change `/diagnostics` showed the standing "metadata-only" note as their message; it now names each failed feed and why. Feed results below are from a local probe with the same request headers; the failure counts match the live API, but Netlify egress may differ for the 403.

| Group | Failing feeds |
| --- | --- |
| Security RSS (3 of 4) | UN Security Council press (404), NATO newsroom (404), State Department releases (403) |
| Weather RSS (1 of 4) | NOAA SWPC alerts RSS (404) |
| Health RSS (4 of 6) | WHO disease outbreak news (404), ReliefWeb updates (406), UNOCHA news (406), CDC newsroom (1.4 MB, over the 1 MiB feed cap) |
| Positive RSS (2 of 3) | PubMed new and noteworthy (404), NASA Earth Observatory (redirects to another origin, refused by policy) |

Repairing or removing these feed entries is the next task; see the queue.

## Down: 1

Bluesky. `app.bsky.feed.searchPosts` on `public.api.bsky.app` has refused unauthenticated requests with 403 since January 2025 (bluesky-social/atproto issues 3423 and 3891). Bluesky asks that the endpoint not be used for automated monitoring. No public endpoint swap fixes it. Options for the owner: unset `BLUESKY_ENABLED` (it then shows as off), or approve a reviewed authenticated design. The code is unchanged and the source stays visibly down.

## Off: 11

Each waits for a setting on the Netlify site and a redeploy.

| Source | Setting it needs |
| --- | --- |
| NASA FIRMS fires | `NASA_FIRMS_MAP_KEY` |
| ReliefWeb | `RELIEFWEB_APPNAME` |
| SEC EDGAR | `SEC_CONTACT_EMAIL` |
| FRED | `FRED_API_KEY` |
| EIA | `EIA_API_KEY` |
| GDELT | `GDELT_ENABLED=true` (registry asks for a review first) |
| RIPEstat | `RIPESTAT_SOURCEAPP` and `RIPESTAT_RESOURCES` |
| YouTube | `YOUTUBE_ENABLED=true` and `YOUTUBE_API_KEY` |
| Mastodon | `MASTODON_ENABLED=true` and `MASTODON_INSTANCE_URL` |
| Twitch | `TWITCH_ENABLED=true`; polling also needs a reviewed channel allowlist |
| Kick | `KICK_ENABLED=true`; polling also needs a reviewed channel allowlist |

## The reported "6 with problems"

Every sample read 5 (the four RSS groups and Bluesky). The sixth was transient. The likeliest cause is the official RSS group: it fetches 7 feeds and turns partial when any one fails, and the ECB press feed failed to connect once in the local probe, then answered in under a second. A provider that misses the 8 second deadline on a cold start would have the same effect.

## Repairs on 2026-12-07

Branch `fix/free-feed-sources-20261207`. Each new URL was opened on 2026-12-07 and returned a live RSS or Atom feed under the 1 MiB cap. On the first deploy preview the security, weather and positive groups and Bluesky all read healthy.

| Group | Change |
| --- | --- |
| Security RSS | UN Security Council press (404) replaced by UN News, Peace and Security. NATO newsroom (404) and State Department releases (403 "forbidden" page to every client) removed; neither publisher has a working feed now. |
| Weather RSS | NOAA SWPC alerts RSS (404) replaced by NOAA Storm Prediction Center watches. Space weather stays covered by the NOAA SWPC JSON provider. |
| Health RSS | WHO disease outbreak news (404) removed; WHO has no outbreak feed now. CDC newsroom moved to the same newsroom's Atom feed (about 30 KB instead of 1.4 MB). ReliefWeb updates and UNOCHA news removed: both render in a browser but answer 406 to the server, even with `*/*` added to the Accept header (tried on the deploy preview). ReliefWeb data stays available through the ReliefWeb V2 provider once `RELIEFWEB_APPNAME` is set. |
| Positive RSS | PubMed new and noteworthy (404) replaced by National Science Foundation news. NASA Earth Observatory now points straight at the NASA Science feed its old address redirects to, so no cross-origin redirect is followed. |
| Bluesky | Keyword search is refused (403), so the provider now reads the public author feeds of two Bluesky-verified official accounts, National Weather Service (`nws.noaa.gov`) and WHO (`who.int`). Reposts are skipped and posts stay metadata-only observations. |
