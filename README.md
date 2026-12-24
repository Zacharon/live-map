# Live Map

**What happened near a place you care about, how sure are we, and what is missing?** Type a town and Live Map gives you a short list with the time, the distance and the source of each report. Behind **All tools**, it puts public alerts, news and transport observations on a map you can explore in 2D or on a 3D globe. Each country, organisation, head of state or government and report has [its own page](docs/COUNTRY_PACK.md) with its facts, their sources and links to the rest. Open a report to read the original source or save the evidence for later.

[Open the public map](https://liveworldmap.netlify.app/) · [Try the local demo](#run-the-demo) · [Pick a first contribution](docs/STARTER_ISSUES.md) · [12-week roadmap](ROADMAP.md)

![Live Map's first screen: a globe showing where it is night, a week of earthquakes, storms and weather warnings marked on it, and the same reports listed beside it](docs/images/first-screen.png)

*The first screen on 23 December 2026 with that week's public reports. The city lights are a NASA picture from 2016, not live. The hosted site can differ from this preview.*

## Try it in 30 seconds

Type a town on the first screen. Read the list, then the box that says what could not be checked. Choose **All tools** for the full map, where you can:

1. Choose **Hazards**. Open a report with **Inspect**. Compare its event time and source, then return to the map.
2. Choose **Space** on the globe. Move the time slider to see the calculated position change. The orbit has its own clock.
3. Choose **Aircraft** or **Vessels** in the demo. Pick a nearby contact and press **Play** to step through its recorded samples. **Latest** returns to the newest sample. [See the contact replay screen](docs/images/contact-replay.png).

4. Under **Tools**, open **Saved exchange rates** and select **EUR/JPY**. Compare the seven currency pairs in the FX performance table and open another chart. The published date identifies the saved ECB data.
5. Open **Local** and switch between mapped reports, weather, news and historical city totals. Select a report to open its source details. [See Local](docs/images/local.png).

6. Under **Tools**, open **Data layers** and turn on any mix of 46 layers, play radar in **Radar & wind**, open a five-day **Forecast**, or press Alt+P to find any command. [What each tool does](docs/EXPLORER.md#use-the-tools).

On a phone, use **Reports** for the list and **More** for additional views. Under **Watch a place**, save an area to check against loaded reports in this browser. Watch areas are private to that browser.

## Run the demo

With Node.js 22 or later, run these commands in the repository. No provider keys or build step are needed for the demo.

```sh
node scripts/preview-foundation.mjs
```

Open the [2D map](http://127.0.0.1:8766/?demo=foundation) or the [3D globe](http://127.0.0.1:8766/globe.html?demo=foundation&mapMode=3d&lat=23&lon=15&zoom=3.25). The preview serves local files. It does not run the production APIs. Switch to the 2D map if WebGL is unavailable.

## What can I trust?

- **Reports** can arrive late or change. Open **Sources** to see coverage and check the original publisher. A blank area can mean there is no coverage.
- **Weather alerts** from NOAA/NWS cover the United States only. Severity follows the alert's CAP severity, capped by product tier: Warning, Watch, Advisory, then Statement.
- **Conflict** has no live feed of located events. Data layers has [UCDP conflict events](docs/CONFLICT_DATA.md) from January to October 2026. They are provisional, and approximate places are shown as a separate layer.
- **Air and Sea** depend on the configured providers and visible area. A last known position records a report. Missing updates cannot tell us why a contact disappeared.
- **Space** calculates estimates using SGP4. Search a [self-hosted catalog](docs/SPACE_EXPLORER.md), compare satellite positions at one time, import your own JSON or CSV elements, or explore the historical example.
- **[Local](docs/LOCAL_REPORTS.md)** shows weather alerts and reports in view. Seattle fire dispatches and Chicago crime reports have separate, dated citywide totals.
- **[Markets](docs/MARKETS_EXPLORER.md)** lets you search loaded reports, plot published ECB reference rates and compare closing prices from your CSV. Imported prices stay in the tab. There is no live quote feed. [See the ECB rates screen](docs/images/markets.png).
- **[Source Explorer](docs/PROVIDER_SETUP.md)** lets you filter sources by cost and key requirements. Configure any required keys on your own server.

Use the map for research. For emergency, travel or financial decisions, consult the relevant authorities and original information.

## Contribute

Start with [five small tasks](docs/STARTER_ISSUES.md), [report a confusing screen](https://github.com/Zacharon/live-map/issues/new) or follow the [contribution guide](CONTRIBUTING.md). A useful bug report gives the view, browser, action, expected result and actual result. Remove API keys and personal locations from screenshots and URLs.

```sh
npm ci
npm run guard
npm run lint
npm run check
npm run golden
npm run golden:affected
npm run test:unit
npm run validate:offline
```

See [local validation](docs/LOCAL_VALIDATION.md) for platform details and [golden paths](golden/paths.json) for covered user journeys.

## How it works

Static JavaScript modules render Leaflet and Cesium. Netlify Functions serve normalized events and source information. The Cloudflare Worker and stored USGS data are optional. A separate [OSINT Forge](https://github.com/Zacharon/osint-forge) project has a [staging integration](docs/FORGE_STAGING_INTEGRATION_2026-10-21.md). Live Map runs independently.

[Data and source rules](docs/DATA_AND_SOURCE_RULES.md) · [Provider setup and local imports](docs/EXPLORER.md) · [API contracts](docs/API_CONTRACTS.md) · [Security rules](docs/SECURITY_INVARIANTS.md) · [Engineering notes from earlier versions](docs/ARCHIVE_README.md)

<!-- public-floorplan:start -->
## Explore the architecture

[**Open the interactive Floorplan**](https://zacharon.github.io/Zacharon/floorplans/live-map.html) · [Standalone HTML file](docs/floorplan.html)

A map of this repository’s public source at `a0783fc5`. Selected-entry overview; shows representative public files and package boundaries, not an exhaustive dependency or route inventory.
<!-- public-floorplan:end -->

## License

[Apache 2.0](LICENSE). Third-party software and datasets retain their own terms. See the [satellite.js license](vendor/satellite-js/LICENSE.md) and each provider's attribution.
