# Markets explorer

Open **Markets** on the map. The dialog keeps three kinds of data apart: your file, published
reference rates and loaded financial reports. It offers no quotes, forecasts or advice.

## Research terminal layout

`createMarkets(dialog, state)` turns the existing `#marketsDialog` into a full-screen terminal.
The page markup is unchanged; the script moves the original controls into a frame and sets
`data-terminal` on the dialog. Styles live in `markets-terminal.css`, loaded after `explore.css`,
and every rule is scoped to `#marketsDialog[data-terminal]`.

| Area | Contents |
|---|---|
| Bar | Title, "ECB saved copy" and "No live quotes" chips, a tape of the seven saved ECB pairs, Close |
| Instruments (left) | ECB reference rates list, then your file: import, status, your watchlist |
| Selected instrument (centre) | Symbol, latest value, change against the previous observation, range statistics, time ranges, chart, values table |
| Filings and reports (below) | Search, source filter and the loaded SEC, FRED, EIA and finance reports |
| Sources and status (right, `.mkt-side`) | ECB copy age, your file, "Live quotes: not connected", SEC/FRED/EIA status and official series values |

Desktop shows all five areas at once; each scrolls on its own. Below 1180px the reports and
sources move under the chart and the dialog scrolls. Below 720px it is one column with the
selected instrument first and the bar pinned to the top; the tape is hidden there. At 390px
nothing scrolls sideways except the tape and wide tables, which scroll inside themselves.
Dark surfaces use `#070d15`, aqua `#28e5e1` for data and magenta `#ff3689` only for selection
and keyboard focus. `html.light` switches to the chart-paper palette.

### Selection and charts

- The dialog opens with EUR/USD selected, so a chart is visible straight away.
- `data-active="ecb"` or `"file"` on the dialog says which chart is showing. Selecting a row,
  a tape entry or importing a file switches it; removing all prices returns to the ECB chart.
- Lists sort by symbol, date, value or change. Each row has a sparkline of the whole series
  (sampled to 48 points) and an up, down, flat or unknown direction, also shown by its sign.
- Time ranges are 1W, 1M, 3M, 6M, 1Y and All, counted back from the latest observation.
  A range is disabled unless the series holds older observations. One range applies to both
  charts; a range a series cannot fill falls back to All.
- The chart is a slider over observations. Arrow keys move one observation, Page Up and Page
  Down five, Home and End to either end. The pointer reads the nearest observation. The readout
  names the date, the value as published and the change since the start of the range.
- Range change, high, low and change are calculated in the browser from the rows shown. Axis
  ticks are gridline positions; every readout uses an observation's own text.
- The badge says how old the latest observation is. The ECB copy reads "not updated" when its
  latest rate is more than four days old.

### Rate selection event

Other parts of the site select an ECB pair with:

```js
window.dispatchEvent(new CustomEvent('live-map-select-rate', {detail: {currency: 'USD'}}));
```

The sitewide ticker opens Markets first, then sends the event. A currency the saved copy does
not hold (anything but USD, JPY, GBP, CHF, CAD, AUD and CNY) changes nothing and is announced.
`SELECT_RATE_EVENT` in `finance-dashboard.js` holds the name.

Code: `src/dashboards/finance-dashboard.js` (wiring), `finance-terminal.js` (views),
`closing-prices.js` (ranges, chart, sparkline), `finance-watchlist.js` (lists).
Tests: `tests/reference-markets-tests.mjs`, including a browser journey at 1440px and 390px.

## Your watchlist

Open a CSV file with the header `date,symbol,venue,currency,close` (limits are in
[EXPLORER.md](EXPLORER.md)). The file stays in the tab.

- One row per symbol, venue and currency, with its latest date and close.
- **Change** compares the latest close with the previous row in your file and names that date.
  It is not necessarily the previous trading day. With one observation it reads `Unknown`.
- Select a column header to sort. Unknown changes stay last in both directions.
- Select a symbol to open its chart. `×` removes one series; **Remove prices** removes all.
- A file is never mixed with the ECB list and is labelled "your file, unverified".

## Published reference rates

A saved copy of the European Central Bank's euro foreign exchange reference rates for USD, JPY,
GBP, CHF, CAD, AUD and CNY, in units per 1 EUR: 65 business days, 2026-09-14 to 2026-12-11,
retrieved 2026-12-12.

- Source: [ECB statistics](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html).
  Rates are copied as published. The change column is calculated by Live Map.
- [ESCB reuse policy](https://www.ecb.europa.eu/stats/ecb_statistics/governance_and_quality_framework/html/usage_policy.en.html):
  free reuse with the source quoted and the statistics unmodified. Checked 2026-12-12.
- The ECB publishes these for information only and discourages using them for transactions.
- It is not a live feed. The browser never contacts the ECB, so the copy ages until a maintainer
  replaces it.

To refresh, download `https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml`, copy each
day's seven rates unchanged into `src/dashboards/ecb-reference-rates.js` (oldest first), and update
`retrievedOn` there and the dates above. Recheck the reuse policy at the same time.

## Financial reports and source status

Reports are the SEC, FRED, EIA and finance-domain records in the loaded window. Search matches all
words against the title, summary, publisher, form, CIK, ticker and series text. A source filter
narrows the list, which shows up to 25 matches, newest first. Neither control requests new data.

Each of SEC, FRED and EIA shows the status from the events response, or `unknown` when the
response has none. **Source details and identifiers** adds the server's message, the last
successful fetch and:

- SEC: loaded filings show the form, CIK and accession number, linked to SEC pages. Tickers are
  plain text as SEC lists them. The server's issuer list is not sent to the browser.
- FRED: the series the adapter requests, linked to each FRED series page.
- EIA: the datasets the adapter requests, linked to the EIA data browser.

**Official series values** appears when the response holds FRED or EIA observations. A missing
value reads `Unknown`. EIA rows show no comparison because older cached records may contain mixed
series. New requests filter by series or electricity region, measurement and timezone.
The adapter checks both records before calculating a change. See [EIA coverage](EIA_PROVIDER.md).

SEC needs `SEC_CONTACT_EMAIL` and `SEC_CIKS`, FRED needs `FRED_API_KEY` and EIA needs
`EIA_API_KEY`, all on the server. Without them the dialog shows the setup status and no values.
