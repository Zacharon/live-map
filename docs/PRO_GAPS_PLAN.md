# Closing the gaps against paid products

Started 2026-12-17 on `feature/pro-features-20261217`. The module contract
and the rules for every lane in [EXPANSION_PLAN.md](EXPANSION_PLAN.md) still apply. This page lists only what is new.

## What paid products do that Live Map did not

| Paid product | Gap | Lane |
| --- | --- | --- |
| Flightradar24, MarineTraffic | Filter and sort contacts, follow lists, squawk and area alerts, airport weather and delays, track export | T |
| Windy | Forecast maps on a time slider, a forecast for any point, waves, radar beyond the lower 48 states | W |
| OpenBB, Fincept, Bloomberg | Company financials, screener, insider filings, macro series, chart indicators, quotes with your own key | R |
| Palantir | Link graph, shared timeline, select-in-area analysis, case files. Located conflict events. | I |
| Citizen, World Monitor | One alert inbox with rules and nearby alerts, and a command palette for everything | A |
| Citizen, 511 sites | More cities, more cameras, air quality, aurora and space weather | F |

## Lanes

| Lane | Owns | Delivers |
| --- | --- | --- |
| T. Flights and ships | `src/traffic/`, `traffic.css`, `src/api/traffic-response.js` | Tool `traffic`, `mountTraffic(context)` |
| W. Forecast | `src/forecast/`, `forecast.css`, `src/api/forecast-response.js`, and existing `src/weather/`, `weather.css`, `src/api/weather-response.js` | Tool `forecast`, `mountForecast(context)`, more radar regions |
| R. Research | `src/research/`, `src/api/research-response.js`, and existing `src/markets/`, `markets-workspace.css`, `src/api/market-data-response.js` | New widgets in the market workspace |
| I. Investigation | `src/investigate/`, `investigate.css`, `src/overlays/packs/conflict.js`, `data/overlays/conflict/`, `scripts/overlays/` additions | Tool `investigate`, `mountInvestigate(context)`, a conflict layer |
| A. Alerts and palette | `src/alerts/`, `alerts.css`, `src/palette/`, `palette.css` | Tool `alerts`, `mountAlerts(context)`, `mountPalette(context)` |
| F. Feeds | existing `src/live/`, `live-desk.css`, `src/api/live-desk-response.js`, new `src/overlays/packs/environment.js` and its data | More incident feeds, cameras and environment layers |

Each lane also owns its tests (`tests/<lane>-*-tests.mjs`), fixtures, one doc and its Netlify wrapper.

Shared files stay with the integrator: everything listed as shared in the first plan, plus `src/ui/tool-desk.js`,
`src/overlays/` outside a lane's own pack, `src/overlays/packs/index.js`, `.env.example`, `netlify.toml`,
`src/security-headers.js`, `src/worker.js` and `scripts/preview-public-local.mjs`. A lane that needs a change there
writes it in its final report as an exact list: routes, hosts, variables, map hooks.

## Extra rules

1. Check each source's terms on its own site and record the link. No licence text found means say so in the doc.
   Personal-use, NonCommercial or scrape-only sources are out.
2. A source that needs a key is off by default, read from a server variable, and names that variable in the UI.
   Paid-tier data is never shown as free. Never print, log or return a key.
3. Forecasts are labelled as model output with run time and valid time. Derived values say how they were derived.
4. A quiet contact is "no report since", never a crash, a stop or an intentional shutdown.
5. Conflict data shows its publisher, its date range and its precision. It is never called live.
6. Alerts run in this browser while the page is open, and the UI says so. Ask for notification permission only on a click.
7. Real upstream samples go in fixtures, trimmed. Tests do not use the network.

## What they still have that Live Map does not (2026-12-23)

Read from each product's own pages: [Palantir Map](https://palantir.com/docs/foundry/map/map-overview/), [Object Explorer](https://palantir.com/docs/foundry/object-explorer/overview/), [Object Views](https://palantir.com/docs/foundry/object-views/overview/), [Vertex](https://palantir.com/docs/foundry/vertex/overview/) and [Object Monitors](https://palantir.com/docs/foundry/object-monitors/overview/); [God's Eye View](https://github.com/bilawalsidhu/gods-eye-view); [World Monitor](https://github.com/koala73/worldmonitor); [Fincept Terminal](https://github.com/Fincept-Corporation/FinceptTerminal). Liveuamap is from [Bellingcat's review](https://bellingcat.gitbook.io/toolkit/more/all-tools/liveuamap). None of them was tested by hand.

Closed on 2026-12-23: a page for each object with its facts and links (Palantir calls these Object Views), for countries, organisations, heads of state and government, and reports.

In the order worth doing:

| # | Gap | Who has it | What it takes here | Cost |
| --- | --- | --- | --- | --- |
| 1 | News placed on the map, at town level | Liveuamap, World Monitor | **Closed 2026-12-24.** [NEWS_AND_HISTORY.md](NEWS_AND_HISTORY.md). English headlines only, attacks and protests only, and no person checks them as Liveuamap's editors do | Free |
| 2 | Alerts with the tab closed | Palantir, Liveuamap, World Monitor | **Closed 2026-12-24.** [ALERTS_WHEN_CLOSED.md](ALERTS_WHEN_CLOSED.md). Up to 500 browsers on the free plan, usually within half an hour for earthquakes and disasters and three hours for news | Free |
| 3 | History beyond a week | Liveuamap (paid), Palantir | **Closed 2026-12-24** back to January 2026, with less in it than the live week. News starts on the day CAIRN first ran | Free |
| 4 | Expand a graph from any object, step by step | Palantir | **Closed 2026-12-24.** Every profile page has a Links view, up to 60 things. Links are borders, memberships, offices and position; Palantir's customers link their own data | Free |
| 5 | Saved searches that show what is new | Palantir | **Closed 2026-12-24** for reports. Kept in the browser, up to 20. Profiles are not searched | Free |
| 6 | A read-only connection for AI agents (MCP) | God's Eye View, World Monitor | **Closed 2026-12-24.** [MCP.md](MCP.md). Three read-only tools | Free |
| 7 | More kinds of page: ships, aircraft, ports, power stations, companies | Palantir | The profile page takes more kinds. Owners of private aircraft stay out | Free |
| 8 | Summaries written by AI | World Monitor, Fincept | Exists here for the owner only. Public use costs money per question | Paid, needs the owner |
| 9 | Shared cases and accounts | Palantir | Case files can be exported and imported today. Live sharing needs accounts and a database | Likely paid later |
| 10 | Languages and regional maps, phone app | Liveuamap | A web app manifest comes first. Translation is a project of its own | Free, slow |
| 11 | Voice control, 3D models of aircraft and ships | God's Eye View | Looks good in a video, helps little with the question the site answers | Free, low value |
| 12 | Broker trading | Fincept | Not planned. It needs licences and does not fit a public map | Out |

What Live Map does that is rare among them: it names what it could not check on every page, it leaves a leader out when its sources differ, and it runs without a key or an account.
