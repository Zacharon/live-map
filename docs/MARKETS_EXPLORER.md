# Markets explorer

Open **Markets** on the map. The dialog keeps three kinds of data apart: your file, published
reference rates and loaded financial reports. It offers no quotes, forecasts or advice.

## Your watchlist

Open a CSV file with the header `date,symbol,venue,currency,close` (limits are in
[EXPLORER.md](EXPLORER.md)). The file stays in the tab.

- One row per symbol, venue and currency, with its latest date and close.
- **Change** compares the latest close with the previous row in your file and names that date.
  It is not necessarily the previous trading day. With one observation it reads `Unknown`.
- Select a column header to sort. Unknown changes stay last in both directions.
- Select a symbol to open its chart. `×` removes one series; **Remove prices** removes all.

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
