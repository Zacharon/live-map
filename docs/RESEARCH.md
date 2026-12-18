# Research widgets

Company financials, a screener, insider filings, macro series, chart studies, owner-only stock quotes and a
portfolio scenario. They are widgets in the markets workspace grid (presets **Fundamentals** and **Studies**)
and commands the map agent can call. All free sources; no new npm packages.

Code: `src/research/` (pure parsers, studies, chart, widgets, commands) and `src/api/research-response.js`
(server). Route: `GET /api/research?dataset=<id>`, Netlify function `netlify/functions/research.mjs`.

## Server variables

| Variable | Needed for | Notes |
|---|---|---|
| `SEC_CONTACT_EMAIL` | Company, screener, insider filings | Sent only in the SEC User-Agent (`LiveMap-Research/1.0 (<address>)`), as the SEC requires. Never returned to the browser. Without it these widgets say "needs setup" and fetch nothing. |
| `FINANCE_API_KEY` | Stock quotes | The operator's own key. Sent only in a request header, never in a URL, a reply, a log or the browser. |
| `FINANCE_QUOTES_PROVIDER` | Stock quotes | `finnhub` or `twelvedata`. |
| `FINANCE_QUOTES_TERMS_REVIEWED` | Stock quotes | Exactly `true`: the operator's statement that they read the provider's terms. |
| `FINANCE_QUOTES_OWNER_IPS` | Stock quotes | Comma-separated owner addresses. Both providers forbid public display, so quotes are served only to these addresses, checked against the platform-reported IP (`context.ip`), never request headers. Everyone else sees "owner only". |

## Datasets

| `dataset` | Parameters | Upstream | Cache |
|---|---|---|---|
| `status` | none | none; names and booleans only | none |
| `company-search` | `q` | www.sec.gov `company_tickers.json` | 24 h |
| `company` | `ticker` or `cik`, `span=annual\|quarterly` | data.sec.gov submissions and companyfacts | facts 6 h, submissions 1 h |
| `insiders` | `ticker` or `cik`, `limit` ≤ 10 | submissions, then Form 4 XML from www.sec.gov Archives | Form 4 7 days |
| `screen` | `year`, `sort`, `order`, `q`, `us`, `minRevenue`, `minGrowth`, `minNetMargin`, `minOperatingMargin`, `minAssets`, `maxDebtToEquity`, `limit` ≤ 100 | data.sec.gov XBRL frames (about 13 per year) | 24 h frames, 6 h rows |
| `macro` | `source=worldbank\|eurostat\|bls`, `series`, `countries`, `from` | api.worldbank.org, ec.europa.eu, api.bls.gov | 6 h (BLS 12 h) |
| `quotes` | `symbols` ≤ 8 | finnhub.io or api.twelvedata.com | 60 s, `private, no-store` |

Fixed host allowlist with byte caps, HTTPS only, no redirects. Every reply is sent within 8 s
(`REPLY_DEADLINE_MS`), under Netlify's roughly 10 s synchronous limit: each upstream wait is cut to the time
left and the whole job is raced against the deadline, so a slow source gives a clean `502` "timeout" instead
of a raw gateway error.
SEC requests are paced 120 ms apart (under the SEC's 10 a second). A request whose turn in the queue would come
after its deadline is refused at once and takes no slot, so a backlog does not grow. A failed source returns the last good copy
marked `stale` or a `502` naming only the HTTP status, timeout or size; never the upstream body.

## How the numbers are handled

- **Statements.** Each line has ordered candidate us-gaap tags (for example `Revenues`, then
  `RevenueFromContractWithCustomerExcludingAssessedTax`). The tag used is shown. No tag means unknown ("—"),
  never zero; a filed zero stays zero.
- **Periods.** `fy` and `fp` in the SEC data belong to the filing, not the period. A column is labelled FY or Q
  only when it is the newest period of that length in the first filing that reported it; otherwise it is
  labelled "Year to …" or "3 mo. to …".
- **Restatements.** The latest filed value is shown; an earlier different value is kept and flagged.
- **Ratios.** Shown with their formula. A missing input makes the ratio unknown. Growth compares the same tag
  only.
- **Screener.** Fiscal years are placed in the calendar year they overlap most (the SEC frames rule). Unknown
  values sort last and fail filters.
- **Insiders.** Transaction codes use the SEC's own list
  (<https://www.sec.gov/edgar/searchedgar/ownershipformcodes.html>). Value is shares × price only when both were
  filed. The widget reports trades, not intent.
- **Studies.** SMA, EMA (seeded with SMA), Wilder RSI, MACD 12/26/9, Bollinger 20/2 (population standard
  deviation), percent change, drawdown, rebased compare. Tested against StockCharts' published RSI, EMA and SMA
  tables and the Bollinger reference values used by the MIT `ta` library.
- **Scenario.** Volatility needs at least 20 daily returns and is annualised with √252. Past volatility is not
  a forecast; the widget says so.

## Sources and terms (checked 2026-12-17)

| Source | Terms | Link |
|---|---|---|
| SEC EDGAR | Public data; at most 10 requests a second; User-Agent must name a contact | <https://www.sec.gov/search-filings/edgar-search-assistance/accessing-edgar-data> |
| World Bank | CC BY 4.0 unless a dataset says otherwise | <https://datacatalog.worldbank.org/public-licenses> |
| Eurostat | Commercial and non-commercial reuse with acknowledgement (Decision 2011/833/EU) | <https://ec.europa.eu/eurostat/help/copyright-notice> |
| BLS | Public domain, cite BLS. v1 API allows 25 queries a day per IP, so all curated series share one cached request | <https://www.bls.gov/opub/copyright-information.htm> |
| Finnhub | Personal use, no redistribution, hence owner only | <https://finnhub.io/terms-of-service> |
| Twelve Data | Internal use; display needs a paid add-on, hence owner only | <https://twelvedata.com/terms> |

Not wired: IMF and BIS (terms not reviewed). Fincept and other AGPL projects were not opened or copied.

## Latency

- World Bank: on 2026-12-17 the same kind of query took anywhere from 0.4 s to over 40 s, and one series
  (`FR.INR.RINR`) returned HTTP 502 three times, then answered after 84 s. Through the handler, a five-country
  query answered `502` "timeout" at 8.0 to 8.2 s. Eurostat answered in 1.2 s and BLS in 0.9 s in the same run.
- Twelve sequential SEC frames took about 20 s, so the screener fetches them in parallel under the pacing and
  caches them for a day. A first screen per year can be slow.
- The ECB per-series fix is in [MARKETS_WORKSPACE.md](MARKETS_WORKSPACE.md).

## World Bank saved copy

`data/research/worldbank/<indicator>.json` holds every curated World Bank series for all countries and
aggregates with an ISO3 code, 2000 to the latest year (2025 at download), downloaded 2026-12-17 by
`node scripts/research/fetch-worldbank.mjs`. That is 10 files, 844 KB in all. Values are copied as published,
and missing values stay null. Each file carries its download date (`fetchedAt`), the World Bank's own
`lastUpdated`, and the CC BY 4.0 licence and attribution. The script spaces requests 5 s apart, retries
three times with a 120 s timeout, and keeps the old file if a series fails.

When a World Bank request fails or times out, the browser (`src/research/worldbank-snapshot.js`, wrapped
around the research client) loads that series' file from the site's own static files. It shows the file as
**stale**: the source is named "(saved copy)", and a warning gives the download date, says it is not live
data, and offers Retry. The `markets.macro` command returns `savedCopy: true` and the same note. A series
outside the curated list, or a missing file, stays a failure with the reason ("The World Bank did not
answer …"). These are annual series, so a dated copy is an honest substitute. Refresh the files with the
script; the server never reads them.

## Fixtures (`tests/fixtures/research/`)

Real, trimmed: AAPL companyfacts and submissions (data.sec.gov, fetched with a generic product User-Agent),
CY2025 frames for seven filers, World Bank GDP growth, Eurostat unemployment and HICP, BLS v1, a Twelve Data
quote (its public demo key), and the Bollinger reference series.

Constructed: `sec-company-tickers-sample.json` and `sec-form4-sample.xml` (www.sec.gov refused the generic
User-Agent with 403, so these follow the SEC's documented shapes and the ownership XML schema, with invented
names), and `finnhub-quote-docs-sample.json` (the sample in Finnhub's documentation).

## Not verified

- SEC requests with a real contact address, and live www.sec.gov tickers and Form 4 documents (fixtures only).
- Both quote providers with a real key. Only the Twelve Data demo reply is real; Finnhub uses its documented
  sample.
- Phones: checked only in headless Chromium at 390 px with device emulation, on a scratch page (not a real
  phone). Toolbar and widget-header buttons were all 44 px with no sideways scroll; desktop at 1440 px kept
  its 30 px and 26 px density. The snapshot fallback was exercised there with the API forced to fail.
- The server deadline on Netlify itself, rather than locally.
