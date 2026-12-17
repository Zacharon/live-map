# Closing the gaps against paid products

Started 2026-12-17 on `feature/pro-features-20261217`, stacked on the map tools branch. The module contract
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
