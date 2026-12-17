# Using the explorer

## Find your way around

On a desktop, choose a **View** to change the map preset. Open **Layers** to combine aircraft, vessels, ports and airports. **Histogram** counts categories in the filtered list, including reports that the map omits at this zoom. On a phone these tools are in **More**. Use **Filters & layers** for detailed report filters. **Focus map** hides the surrounding tools and timeline on a wide screen. **Restore tools** brings them back without changing your selection.

Press **/** or **Ctrl/Command + K** to focus the search field when it is visible. Search a city name, a loaded contact, a report or a currency pair such as EUR/JPY. Enter opens the first match. City matches use Natural Earth place names. Coastlines and rivers appear on the offline map at zoom 5. Labels, water lines and relief are approximate.

The **Report timeline** shows dated reports in the latest loaded window before category filters. Moving the slider ends the selected window at that UTC time. **Latest** clears this time filter. Browse time also accepts an exact UTC date. Neither action downloads an archive. The histogram and timeline can differ because their filters differ.

## Start with a question

**What happened here?** Choose Local, pick Seattle or Chicago, or pan the map and choose This area. On the offline 2D map, the city label marks a reference point for the wider region. Individual city incidents are never plotted. The filter counts mapped reports in the current window and respects the other filters. Open a report to check its publisher. Use Show all areas to remove the geographic filter. The [Local summary](LOCAL_REPORTS.md) separates weather alerts in view from historical, citywide counts. The official [Seattle fire calls](https://data.seattle.gov/Public-Safety/Seattle-Real-Time-Fire-911-Calls/kzjm-xkqj), [Chicago crime records](https://data.cityofchicago.org/Public-Safety/Crimes-2001-to-Present/ijzp-q8t2) and [NWS radar](https://radar.weather.gov/) open at their publishers. These links do not indicate feed coverage. Weather shows available reports. Display filters such as Thermal only change the colors.

**Did a plane or ship stop?** Aircraft and Vessels show nearby contacts at zoom 7 or closer. Select a symbol or a row. With two or more observations the timeline switches to track replay. Drag to a sample, step with the arrows, or play at 0.5× through 4×. The rate changes the pace of stepping, independent of the actual interval between observations. Follow keeps the sampled position centered. The 2D trail colors each segment by the speed at its end. Its scale spans only the visible track, so the range can change during replay. Gray means speed is unknown. Charts cover the full available history, use the recorded timestamps and break at missing values or gaps over ten minutes. A speed of zero applies only to that sample. Position time and last contact can differ. A missing update can reflect the viewport, result cap, source outage or coverage. Live Map cannot determine why a transponder stopped reporting.

Play steps through available observations at one step per 1.1 seconds. A gap longer than ten minutes pauses playback. The arrows move one sample. Latest resumes the current view. Selected history is held in this page for up to an hour and 120 samples, with no durable archive. Switching pages can discard history. Natural Earth provides coarse global relief. Use Tools to select a more detailed basemap where available. Map imagery and the event clock are independent.

**Where was the station?** Space opens an estimated path around the epoch of the [historical ISS example](https://github.com/shashwatak/satellite-js). [Space](SPACE_EXPLORER.md) can search an optional self-hosted catalog by name or identifier. Load orbital elements accepts local OMM JSON or CSV with numeric SGP4 fields, up to 100 objects and 512,000 bytes. Select an object for its full track. With the optional catalog, choose **Show civil catalog at epoch** to compare nearby orbital estimates at the same time. One-minute steps span 45 minutes either side of the selected UTC time. Epoch returns to the reference time. Now calculates once. The path is an estimate.

**How do I compare prices?** Open [Markets](MARKETS_EXPLORER.md) to inspect saved ECB reference rates, search loaded financial reports or select a local CSV. The FX table compares the last saved observation with the values 1, 5, 20 and 60 publications earlier. Each row opens the corresponding chart. Positive values mean more units of that currency per euro. Use the exact header `date,symbol,venue,currency,close`. Use unquoted fields, ISO calendar dates, uppercase identifiers, a three-letter currency and positive decimal closes. Files may contain up to 512,000 bytes, 5,000 observations and 50 distinct symbol/venue/currency combinations. Duplicate dates within a series are rejected. Points are evenly spaced by observation. Missing dates have no price. Use Remove prices to clear the watchlist. Imported data stays in memory. Provider reports and imported prices do not establish causation.

## Use the tools

**Tools** sits under the map views on a desktop and in **More** on a phone. One panel opens at a time. Layers you turn on stay on the map after the panel closes.

- **Find a command** (Alt+P) searches every command, tool, view, map layer, loaded report, place and contact. Type `?` for shortcuts.
- **Ask the map agent** (Alt+A) moves the map, switches layers and summarises loaded reports with links. It needs no key. Try "show military bases and cameras near Germany" or "clear all layers". Saving or changing data waits for your approval. [How it works](AGENT.md).
- **Data layers** has 46 layers: power plants by fuel, ports, airports, rail, cables, data centers, military sites, nuclear sites, plate-reader and surveillance cameras, conflict events, volcanoes, wildfires, storm tracks, aurora, tsunami messages, river floods, buoys, Canadian air quality and sea ice. Turn on any mix. Copy link shares the selection. Each layer lists its publisher, licence and date. [Layer list](OVERLAY_DATA.md), [conflict events](CONFLICT_DATA.md), [environment](ENVIRONMENT_LAYERS.md).
- **Radar & wind** plays two hours of US radar frames, global satellite images, modelled wind and NWS warning areas. Radar also covers Alaska, Hawaii, Puerto Rico, Guam and Canada, not Europe. [Details](WEATHER.md).
- **Forecast** draws NOAA's GFS model for five days: temperature, wind, rain, cloud, pressure, humidity, storm energy and waves. Pick a point for a chart. [Details](FORECAST.md).
- **Flights & ships** filters contacts, follows one, and shows airport weather, forecasts and FAA delays. [Details](TRAFFIC.md).
- **Live desk** has official news streams, public traffic and volcano cameras, city dispatch calls and a wire list. Calls are not confirmed crimes. [Details](LIVE_DESK.md).
- **Market widgets** is a grid you can move, resize and save in this browser. It includes company accounts, insider filings, a screener, country statistics and chart studies. Company data needs the owner's SEC contact address. It shows no public stock quotes. [Details](MARKETS_WORKSPACE.md), [research](RESEARCH.md).
- **Cockpit & space** rides along with a recorded contact, plays camera shots, shows the satellite catalog on the globe and keeps track history in this browser. [Details](MOTION.md).
- **Draw & measure** adds shapes, distances, notes and geofences, stored in this browser. [Details](ANNOTATE.md).
- **Investigate** selects everything in a view or a drawn box, then gives you a timeline, table, counts, a link graph, a brief and saved cases. Links show shared records, names or nearness, never cause or intent. [Details](INVESTIGATE.md).
- **Alerts** keeps an inbox and your own rules for reports, contacts and geofences. Rules run only while the page is open. [Details](ALERTS.md).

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

## Design references and scope

These links identify the product screenshots used in design review. The previews show this branch running locally.

| Screenshot reference | Try in Live Map | Coverage limit |
| --- | --- | --- |
| [God’s Eye View](https://github.com/bilawalsidhu/gods-eye-view) and [OrbPro · Cesium](https://cesium.com/industries/aerospace/) | [Open Space](images/live-map.png), frame an orbit, follow a satellite or switch to Focus map. | Local imagery, calculated positions and an optional civil catalog. Only the selected object gets a full path. |
| [Palantir Foundry Map](https://www.palantir.com/docs/foundry/map/overview/) | Switch between Views, Layers and Histogram. Select a report, move the timeline and return to Latest. | The timeline filters loaded records. It cannot reconstruct earlier source versions. |
| [Flightradar24](https://www.flightradar24.com/blog/inside-flightradar24/updated-individual-playback-in-the-flightradar24-app/) and [MarineTraffic](https://apps.apple.com/us/app/marinetraffic-ship-tracking/id563910324) | [Inspect a track](images/contact-replay.png), compare the sample times and follow replay. | Only observations in this session are available. Missing updates have no inferred cause. |
| [Citizen](https://apps.apple.com/us/app/citizen-safety-live-video/id1039889567), [Windy community](https://community.windy.com/topic/42212/remove-radar-button) and [World Monitor](https://github.com/koala73/worldmonitor) | [Choose This area](images/local.png), then switch between In view, Weather, News and City totals. | Weather uses loaded reports. Radar opens at its publisher. City incident totals cover Seattle and Chicago only. |
| [Fincept Terminal](https://github.com/Fincept-Corporation/FinceptTerminal/blob/main/README.md) and [OpenBB Desktop](https://docs.openbb.co/odp/desktop/api-keys) | [Compare exchange rates](images/markets.png), inspect values by date and check provider status. | ECB data is a dated reference copy. Imported prices contain closing values only. Self-hosted keys stay on the server. |

## A five-minute usability test

Ask a volunteer to find a report, identify the publisher, explain the time shown and open the original. Let the volunteer try without hints for one minute. Record success, time and the first confusing label. Then ask them to explain what a missing aircraft update means. Use a synthetic contact. If they infer a crash or intentional shutdown, record the misunderstanding and revise the wording.

Invite them to return next week. Record only consented, anonymized results. Count outside contributions separately from tester sessions. Report a measured denominator, including failures. A browser test or maintainer walkthrough is not a user session.
