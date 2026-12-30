# Markets workspace

A grid of widgets for markets data that people arrange themselves: add, remove, move, resize,
reset and save, in named tabs, with five presets. It shows public data only, each widget names its
source and data time, and nothing is a quote, a forecast or advice. Code is in `src/markets/`,
styles in `markets-workspace.css`, the proxy in `src/api/market-data-response.js` and
`netlify/functions/market-data.mjs`. Lane D of [EXPANSION_PLAN.md](EXPANSION_PLAN.md).

```js
import { mountMarketsWorkspace } from "./src/markets/index.js";
const markets = mountMarketsWorkspace({ host, getState, commands, announce, fetchJson, storage });
markets.open();   // builds the grid and starts loading; close() removes every timer, listener and request
```

Importing or mounting does nothing visible: no request is made and nothing is written until `open()`.

## Grid, tabs and layouts

- 12 columns, 60 px rows. Below 720 px of workspace width it is one column in reading order, with up
  and down buttons per widget instead of drag.
- Drag the **Move** handle or the corner grip. With the keyboard, focus **Move** or **Size** and use
  the arrow keys; the new column and row, or size, is announced. Minimum sizes are per widget.
- A tab holds at most 24 widgets and there are at most 8 tabs. Tabs can be added (from a preset or
  blank), renamed, deleted (one always remains) and switched with the arrow keys.
- Presets: Overview, Rates and FX, Crypto and futures, Research, Fundamentals, Studies, My desk. **Reset layout** restores Overview.
- Layouts save automatically to `live-map.markets.layout.v1` in `workspaceStorage` (this browser only) and
  **Save** forces it. A blocked storage is reported on the page. A saved value that cannot be read
  (broken JSON, wrong version, bad shapes) is replaced by the default and the page says so. A readable but
  damaged layout is repaired item by item: unknown widget types dropped, sizes clamped, overlaps
  resolved, duplicate ids made unique, options reduced to short strings and numbers.
- Items settle upward before saving, so a reload shows what was on screen.
- On phones (viewport or grid under 720 px) and coarse pointers, toolbar and widget-header buttons are 44 px
  targets; desktop keeps its compact 30 px toolbar and 26 px header buttons.

Own implementation, not gridstack: the model is about 200 lines of pure functions
(`src/markets/layout.js`) with no vendored code and no new dependency.

## Widgets

| Widget | Data | Source and terms | If it cannot show data |
|---|---|---|---|
| FX reference rates | 30 currencies per EUR, change vs previous publication day | Frankfurter (ECB euro reference rates), via the proxy | ECB saved copy for 7 currencies, labelled with its date |
| FX chart | History, 1W to 1Y | Same, plus `closing-prices.js` chart and range code | ECB saved copy |
| US Treasury yield curve | Daily par yield curve, 14 maturities, 10Y-2Y | U.S. Treasury, public domain | Failed state with retry |
| Official rates | ECB MRO, deposit, marginal lending, EUR short-term rate | ECB Data Portal, ESCB reuse policy (source quoted, unmodified) | Per series: a slow or failed series shows its own last good copy (marked "saved copy" with its fetch time) or "not shown, not guessed"; the others still show. Failed state only if all four fail. Fed rates say they need `FRED_API_KEY` |
| Crypto prices | Last, 24 h change, high, low | Coinbase Exchange public stats, off by default (below) | Needs setup, names both variables |
| Commodities and energy | CFTC weekly positioning for 10 futures markets, plus loaded FRED/EIA series | CFTC public reporting; EIA and FRED only through existing server-key adapters | Notes `EIA_API_KEY`, `FRED_API_KEY`. No spot or futures prices |
| Stock quotes | Last, change, day range for up to 8 symbols | The operator's own Finnhub or Twelve Data key, server side ([docs/RESEARCH.md](RESEARCH.md)) | "Needs setup" naming the missing variables; "owner only" for everyone but the owner's IPs, because both providers' terms forbid public display |
| Watchlist | Your CSV (`readCloses`), plus provider quotes for its symbols when the owner's key is set | Your file, unverified, kept in the tab | Empty state; a one-line setup or owner-only note for quotes |
| Heatmap, Top movers | 1-day change across currencies, crypto (if enabled) and your file | Same sources | Failed state if nothing loaded. Unknown changes are grey/excluded, never 0 |
| Market hours | 10 exchanges, local time, next open or close | Regular hours in IANA time zones (DST safe); NYSE holidays and early closes from the NYSE calendar | See limits |
| Economic calendar | FOMC, ECB policy meetings, US CPI and jobs report dates | Official calendars, copied 2026-12-16 | Says when the saved copy ends |
| Filings and official series | SEC, FRED, EIA records already loaded | `finance-reports.js` | Empty state, source status shown |
| Market news | Finance, commodity and market-related major-news events already loaded | The map's loaded events, no extra fetch | Empty state |
| Portfolio calculator | Typed holdings valued with your closes in the same currency | Local; saved as `live-map.markets.portfolio.v1` | Lines with no price are "Unknown" and excluded from totals |
| Backtest | Buy and hold, moving-average crossover, momentum on your closes | Local; assumptions shown beside results | Refuses with a reason, no sample data |
| Notes | Text, 20,000 characters | Local; `live-map.markets.notes.v1` | |
| Provider setup | Server variable names and status, copy buttons, including SEC research and quotes | Source registry and the server's own source status | Never accepts, stores or shows a key |
| Company financials | Income, balance sheet, cash flow by year or quarter; ratios with formulas; restatements; filing links | SEC EDGAR XBRL ([docs/RESEARCH.md](RESEARCH.md)) | Needs setup (`SEC_CONTACT_EMAIL`); unknown cells are "—", never 0 |
| Insider filings | Latest Form 4 transactions with SEC code meanings | SEC EDGAR | Needs setup; an unreadable filing is marked, with its link |
| Screener | US filers for one calendar year: revenue, growth, net income, margins, assets, debt to equity | SEC XBRL frames, computed and cached on the server | Needs setup; unknowns sort last and fail filters |
| Macro explorer | Official series by country, chart and table | World Bank (CC BY 4.0), Eurostat, BLS | World Bank: the dated saved copy, labelled stale with its download date and Retry; otherwise failed with the reason. Null years stay gaps |
| Chart studies | SMA, EMA, RSI, MACD, Bollinger, % change, drawdown, compare (rebased) on ECB FX, crypto (when enabled) or your file | `src/research/studies.js`, formulas shown | Says when history is too short |
| Portfolio scenario | Allocation, concentration (HHI), volatility, correlation from your closes | Local arithmetic, assumptions shown | Refuses below 20 daily returns |

Every widget footer carries: source (linked), data time (the source's own date, plus fetch time), and a
state chip: Loading, Current, Stale, Empty, Failed, Needs setup or Local. A chip is text, not colour alone.

### Heatmap and movers cover only what exists

There is no stock or index quote source, so the "universe" is the ECB currency list, crypto pairs when the
server has them enabled, and series from the user's file. Tiles are equal in size; there are no market-cap
weights. The widgets say what they ranked.

### Market hours, honestly

Sessions are computed in each exchange's own zone, so New York and London differ for three weeks a year
and Sydney is in summer time when London is in winter time (tested). Limits:

- Holidays and early closes exist only for NYSE (and Nasdaq, which follows it), 2026-01-01 to 2027-12-31,
  from <https://www.nyse.com/markets/hours-calendars>, retrieved 2026-12-16. Other exchanges are labelled
  "(regular hours)" and can show Open on a local public holiday.
- Only the NYSE hours were read from the exchange this session. The other nine are the long-standing
  regular sessions, not re-checked, and the widget says so.
- Pre-market, after-hours, futures and auction sessions are not shown. Tokyo, Hong Kong and Shanghai lunch
  breaks are.

### Calendar data

`src/markets/calendar-data.js` is a dated copy of the Fed
([FOMC](https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm), 2027 dates are tentative), ECB
([meetings](https://www.ecb.europa.eu/press/calendars/mgcgc/html/index.en.html)) and BLS
([CPI](https://www.bls.gov/schedule/news_release/cpi.htm), [employment](https://www.bls.gov/schedule/news_release/empsit.htm))
calendars, retrieved 2026-12-16. It ends 2027-12-31. A maintainer refreshes it by re-reading those pages.
Only these publishers are listed, so a gap does not mean nothing is scheduled.

## Charts

The existing chart code is reused: `plotMarkup`, `moveCursor`, ranges and `sparkline` from
`src/dashboards/closing-prices.js`, with its markup styled under `.mw` in `markets-workspace.css`. It is
Live Map's own code, so no library is vendored and no third-party attribution is required.
lightweight-charts (Apache-2.0) was not chosen: it needs a vendored bundle with a NOTICE and brings a second
chart look and keyboard model.

## API: `GET /api/market-data?dataset=<id>`

Public, guarded by `withPublicApiGuard`. The browser never names an upstream URL. Each dataset has one fixed
HTTPS host (allowlist in `ALLOWED_HOSTS`), validated parameters, an 8 s timeout, a 1.5 MB byte cap, no
redirects, an in-memory cache and a stale fallback. Failure is a `502` with a sanitised message, or the last good
copy with `stale: true` and the reason. Envelope: `{ data, generatedAt, sourceStatus, warnings, errors, requestId }`.

| `dataset` | Parameters | Upstream | Cache |
|---|---|---|---|
| `treasury-yield` | `month=YYYYMM` (default: this month, then last) | home.treasury.gov XML | 15 min |
| `fx-latest` | `symbols=USD,JPY` (3-letter, max 40) | api.frankfurter.dev | 30 min |
| `fx-series` | `symbols` (max 8), `days` 7-730 | api.frankfurter.dev | 30 min |
| `ecb-rates` | none | data-api.ecb.europa.eu, one request per series, settled separately | 60 min; 5 min when `partial: true` |
| `cftc-cot` | `markets=GOLD,CRUDE-WTI,...` (fixed list of 10) | publicreporting.cftc.gov | 6 h |
| `crypto` | `products=BTC-USD,...` (max 8) | api.exchange.coinbase.com | 15 s |
| `crypto-candles` | `product=BTC-USD` | api.exchange.coinbase.com daily candles, same two-variable gate | 15 min |

The existing `/api/markets` (fixtures, no live prices) is unchanged.

### Why `ecb-rates` returned 502 (fixed 2026-12-17)

Production answered `502` after about 9 s. The four ECB series were fetched in parallel under `Promise.all`
with the 8 s timeout, and the ECB Data Portal took 1 to 30 s per series in measurements that day (EUR
short-term rate the slowest). One slow series failed all four. Each series now settles on its own: a failed
one uses its own last good copy (`stale: true`, `staleReason` with the fetch time) or is returned with
`value: null` and `error: "timeout" | "unavailable"`. The reply carries `partial: true` and a 5 minute cache
so it retries soon. Only all four failing is a `502`. The timeout stays at 8 s to fit Netlify's synchronous
limit, so a cold start on a very slow ECB day can still be a `502` with reason `timeout`; the next request
after any series succeeds is partial, not failed.

Research data (SEC, macro, quotes) is on its own route, `GET /api/research`, described in
[docs/RESEARCH.md](RESEARCH.md).

### Crypto is off until the operator says so

I could not read Coinbase's Market Data Terms of Use (the page returned 403) and found no clause allowing public
re-display, so the `crypto` dataset returns `disabled` with `needs: [MARKET_DATA_CRYPTO_ENABLED,
MARKET_DATA_CRYPTO_TERMS_REVIEWED]` unless both server variables are exactly `true`. The second one is the
operator's statement that they read the terms
(<https://www.coinbase.com/legal/market_data>). The pattern is the same as `ADSB_LOL_TERMS_REVIEWED`.
Redistribution to the public is partner-level in Coinbase's institutional pages, so reading the terms first is
not a formality.

## Commands

Registered through `commands.register` so buttons and the agent share them.

| Name | Effect | Does |
|---|---|---|
| `markets.open` | view | Open the workspace, optionally on a tab |
| `markets.widget.add` | view | Add a widget type to a tab |
| `markets.widget.remove` | write | Remove a widget by id |
| `markets.layout.set` | write | Apply a preset to a tab, or switch tab |
| `markets.quote` | read | An EUR/xxx rate, a crypto pair (when enabled), a symbol from the imported file, or a stock quote from the operator's key (owner only). Otherwise `available: false` with the server's `needs` list or `owner-only`, and no number |
| `markets.company` | read | Key statement lines, ratios with formulas and restatement count for a ticker, name or CIK |
| `markets.screen` | read | Screener rows for one year, with sort and filters |
| `markets.insiders` | read | Latest Form 4 transactions with code meanings |
| `markets.macro` | read | Latest values of a World Bank, Eurostat or BLS series |
| `markets.study` | read | A chart study on an ECB rate, a crypto pair or a file symbol, last five rows |
| `markets.notes.save` | write | Save notes in this browser |
| `markets.portfolio.save` | write | Save holdings in this browser |

Research results are trimmed to 5,000 characters so they fit the agent's 6,000-character tool-result cap.
Writes need the person's approval when the agent runs them. A refused save (blocked storage) is an error, not a
silent success.

## Privacy and keys

Layout, notes and holdings stay in this browser and are never sent anywhere. The closes file is not uploaded.
The page accepts and stores no key; the setup widget lists variable names and status only. The server holds
`FRED_API_KEY`, `EIA_API_KEY`, `SEC_CONTACT_EMAIL`, `SEC_CIKS` as before, plus the quote variables in
[docs/RESEARCH.md](RESEARCH.md). Quote replies are `private, no-store` and never contain the key.

## Not included, and why

- Yahoo, Google and similar quote pages: scraping, no display rights.
- Kraken: its public ticker answered with CORS, but its display terms could not be confirmed. Binance and
  CoinGecko were not tested (Binance is known to restrict some regions, and CoinGecko's free tier is known to
  want a key; neither was checked this session).
- Bank of England and BIS data: no CORS and terms not reviewed this session, so not wired.
- Public stock and index quotes, spot commodity prices, options, earnings calendars: no free source with
  display rights was found. Stock quotes work only for the owner, with the owner's own key.

## Tests

`tests/markets-workspace-{layout,data,hours,math,commands}-tests.mjs`, `tests/markets-ecb-rates-tests.mjs` and
`tests/research-*-tests.mjs` (`node --test`): layout persistence and
corrupt saves, parsers and nulls never becoming zero, stale data, the proxy's limits, market hours across
zones and DST, backtest and portfolio arithmetic, commands and approvals. The browser journey was run through
a scratch page at 1440 px and 390 px; see the lane report for results.
