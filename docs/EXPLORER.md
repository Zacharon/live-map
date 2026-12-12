# Using the explorer

## Start with a question

**What happened here?** Choose Local, pick Seattle or Chicago, or pan the map and choose This area. On the offline 2D map, the city label marks a reference point for the wider region. Individual city incidents are never plotted. The filter counts mapped reports in the current window and respects the other filters. Open a report to check its publisher. Use Show all areas to remove the geographic filter. The [Local summary](LOCAL_REPORTS.md) separates weather alerts in view from historical, citywide counts. The official [Seattle fire calls](https://data.seattle.gov/Public-Safety/Seattle-Real-Time-Fire-911-Calls/kzjm-xkqj), [Chicago crime records](https://data.cityofchicago.org/Public-Safety/Crimes-2001-to-Present/ijzp-q8t2) and [NWS radar](https://radar.weather.gov/) open at their publishers. These links do not indicate feed coverage. Weather shows available reports. Display filters such as Thermal only change the colors.

**Did a plane or ship stop?** Air and Sea show nearby contacts at zoom 7 or closer. Select a symbol or a row. A speed of zero applies only to that sample. Position time and last contact can differ. A missing update can reflect the viewport, result cap, source outage or coverage. Live Map cannot determine why a transponder stopped reporting.

Play steps through available observations at one step per 1.1 seconds. A gap longer than ten minutes pauses playback. The arrows move one sample. Latest resumes the current view. Selected history is held in this page for up to an hour and 120 samples, with no durable archive. Switching pages can discard history. Natural Earth provides coarse global relief. Use Tools to select a more detailed basemap where available. Map imagery and the event clock are independent.

**Where was the station?** Space opens an estimated path around the epoch of the [historical ISS example](https://github.com/shashwatak/satellite-js). [Space](SPACE_EXPLORER.md) can search an optional self-hosted catalog by name or identifier. Load orbital elements accepts local OMM JSON or CSV with numeric SGP4 fields, up to 100 objects and 512,000 bytes. Select one object. One-minute steps span 45 minutes either side of the selected UTC time. Epoch returns to the reference time. Now calculates once. The path is an estimate.

**How do I compare prices?** Open [Markets](MARKETS_EXPLORER.md) to inspect saved ECB reference rates, search loaded financial reports or select a local CSV. Use the exact header `date,symbol,venue,currency,close`. Use unquoted fields, ISO calendar dates, uppercase identifiers, a three-letter currency and positive decimal closes. Files may contain up to 512,000 bytes, 5,000 observations and 50 distinct symbol/venue/currency combinations. Duplicate dates within a series are rejected. Points are evenly spaced by observation. Missing dates have no price. Use Remove prices to clear the watchlist. Imported data stays in memory. Provider reports and imported prices do not establish causation.

## Run your own sources

The demo runs without credentials. See [provider setup](PROVIDER_SETUP.md) for the filters and server settings. For a hosted instance, the owner sets environment variables on the server. There is no public key-entry form. Never add credentials to browser storage, repository files, screenshots, issues or query strings. An adapter or a variable alone does not activate a source.

| Source | Existing setup to inspect | Check before relying on it |
| --- | --- | --- |
| USGS, NASA EONET, NWS | Look at Sources and the event response for reporting status. Configure NWS_USER_AGENT on the server when needed. | Compare source time with retrieval time and confirm geographic coverage. |
| SEC EDGAR | SEC_CONTACT_EMAIL and a comma-separated SEC_CIKS allowlist of up to 25 issuers | Confirm the issuer list. An empty list produces no filing requests. |
| FRED and EIA | FRED_API_KEY and EIA_API_KEY, respectively | Check the configured series, permissions and publication lag. |
| ADSB.lol | Review the [adapter](../src/data/providers/adsb-lol.js) and its activation and terms checks. | Keep off until reuse and budget are confirmed. Never infer complete air traffic coverage. |
| Digitraffic | Review DIGITRAFFIC_ENABLED and the [source registry](../src/sources/master-source-registry.js). | Finnish waterways only. Preserve Fintraffic credit and coverage limits. |
| OpenSky | Review access rights before configuring OPENSKY_ENABLED and the server-side client credentials. | A login alone does not grant rights for all uses. |

For news, prefer the existing official feeds and permitted RSS. Review source rights and correction behavior before adding extraction. No Firecrawl integration or credit is needed. See [the source rules](DATA_AND_SOURCE_RULES.md) and [the API contract](API_CONTRACTS.md).

## A five-minute usability test

Ask a volunteer to find a report, identify the publisher, explain the time shown and open the original. Let the volunteer try without hints for one minute. Record success, time and the first confusing label. Then ask them to explain what a missing aircraft update means. Use a synthetic contact. If they infer a crash or intentional shutdown, record the misunderstanding and revise the wording.

Invite them to return next week. Record only consented, anonymized results. Count outside contributions separately from tester sessions. Report a measured denominator, including failures. A browser test or maintainer walkthrough is not a user session.
