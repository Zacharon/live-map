# Investigating public reports in the Impact Globe

Open **Global Situation** in the [local public globe](http://127.0.0.1:8796/impact.html?public=1). On phones tap **Explore**. These views work as a guest. They use the enabled layers, the current replay time and a shared 1, 6 or 24-hour window. The search field and the **Follow zoom** preference belong to Feed. Time windows apply to loaded, dated reports that remain active at the chosen time. They cannot recover reports the sources never returned. When the replay label reads **Event times only**, earlier versions are unknown.

## Coverage

Choose **Coverage** to replace the icon cloud with a map of observations. Change the cell size from 4° worldwide to 1° or 0.25° for closer inspection. The control changes aggregation without contacting a provider. Tap a cell to see dates, sources and reports. Choose **Use center** to follow the center again. The ranked cells are a keyboard-accessible route to reported areas. Use **Back to markers** to leave the heatmap.

- Teal, light teal and lime mean one, two to five, and six or more loaded point records without a stale or degraded flag. Amber indicates only delayed records. These are counts in angular cells. Cell area varies with latitude. A bright cell can be a single busy provider. Color says nothing about severity or independent corroboration.
- Purple is a reported polygon, plotted as an area with holes preserved. The selection checks the actual point against the original polygon, even when that area is too small to see at world scale. The overlay is rasterized at 0.25°. Point counts exclude polygons, fixed geographic references, synthetic events and calculated orbits.
- Blank means unknown. An explicitly requested aircraft or vessel query can show a dashed boundary and its last result at live time. A provider returning zero positions only describes that query. A disabled, failed or degraded provider is marked limited. A check over ten minutes old is marked older. The map makes no assumption about receiver range. Consult **View sources** for last checks and current limitations.

## Briefing

The first view ranks eligible incidents by stale flag, then known severity and report time. Subsequent visits show new and revised public incident cards and a breakdown for the selected window. Use **Mark read** to start a fresh comparison. Feed and Briefing share this baseline. Reappearing records from a temporary feed gap keep their previous signatures for up to 24 hours. Missing records are never treated as resolved. Replay shows a time-window summary and cannot change the read mark.

With browser storage available, each successful public refresh stores up to 12,000 compact ID and revision fingerprints and check times under `live-map:public-brief:v1`. The next visit ignores fingerprints older than 24 hours. Subsequent writes prune them. Clear site storage to remove the snapshot immediately. These hashes are for change detection only. The baseline excludes profile data, locations you chose, searches, paid-key responses, simulations, orbital predictions and vessel and aircraft tracks. A browser that blocks storage can still mark reports read in memory. No language model or new upstream API is involved.

## Compare

Add up to three cities, airports, map centers or existing watched places. Search uses local geography. Saved places start at their saved radius. Other selections start at 100 km. Adjust any radius for this comparison without modifying a watch. Choose a location name to focus its ring. Colors match the column borders. On small screens swipe across the columns to see a third place.

Each column counts a report once when the reported point or geometry intersects the radius. One incident may appear in overlapping areas. The count of feeds describes distinct provider identifiers in the selected time window, including linked reports. The 12 bars use the same scale. Tap a bar or use **Shared comparison interval** to filter all lists together. Headline counts describe the whole window. Zero matches do not establish a safe or quiet location. The working comparison clears when the profile changes or the page reloads.

## Incident timeline

Open a public incident from a map marker, the feed or a comparison. The evidence drawer distinguishes source dates, first local capture and changes observed during this session. Toggle chronological order and follow publisher links to check the evidence. Entries use existing source grouping, including explicit merged evidence and recognized story identifiers. Several reports can repeat one announcement. No text similarity rule was added to combine unrelated incidents. The in-memory journal retains up to 16 versions per identity, 6,000 identities, within a rolling 24-hour capture window. A status change can only appear if a feed supplies it. No missing report is treated as a resolution.

## Adaptive rendering

**Auto** observes active display callbacks. Two 36-sample windows above 26 ms at the 75th percentile lower quality by one step. Four below 19 ms restore a step. A five-second hold after each change limits oscillation. Idle time and pauses over 200 ms are excluded. Text and geographic hit testing remain in CSS coordinates. The percentage by the globe credits shows drawing scale. **Full**, **Low Power** and **2D** override the controller. Reduced-motion preference keeps its fixed behavior. A particular frame rate is never guaranteed.

## Shared interfaces and checks

Agents can call the pure ES module functions on authorized events locally. Use `coverageGrid` and `cellAt` in [coverage.js](../src/lib/feeds/coverage.js), `briefing`, `comparePlaces`, `visits`, `incidentJournal` and `timeline` in [insights.js](../src/lib/impact-engine/insights.js), and `adaptiveQuality` in [impact-quality.js](../src/map/impact-quality.js). [The focused tests](../tests/impact-insights.mjs) give executable examples. No new MCP scope or hosted account write is required.

For browser clients use the named controls or `#insightTabs [data-view=coverage]`, `#analysisWindow`, `#gridSize`, `#compareQuery`, `#intervalSelect` and `#power`. Read `window.__LIVE_MAP__` for `situationView`, `coverageCells`, `adaptiveTier` and `renderScale`. No compared coordinates or profile names were added to that interface. Run `node tests/impact-insights.mjs` and `node tests/impact-insights-browser.mjs` with the same Chromium setup as the repository golden tests.

## Design references

[Apple Weather](https://support.apple.com/en-mide/guide/iphone/iph0960651f5/27/ios/27) informed time and layer controls. [ArcGIS Insights](https://doc.arcgis.com/en/insights/latest/get-started/pdf/insights_3_4.pdf#page=151) informed geographic binning. [Google News](https://support.google.com/googlenews/answer/9005749?hl=en) and [Datadog incident timelines](https://docs.datadoghq.com/incident_response/incident_management/investigate/timeline/) informed source grouping and chronology. [Grafana](https://grafana.com/docs/grafana/latest/visualizations/dashboards/build-dashboards/modify-dashboard-settings/) informed synchronized time selection. [React Three Fiber](https://r3f.docs.pmnd.rs/advanced/scaling-performance) informed feedback-driven quality changes. The implementation remains vanilla JavaScript and WebGL.
