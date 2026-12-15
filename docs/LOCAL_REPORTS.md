# Local reports

The Local desk answers "what is happening here?" for Seattle, Chicago or the area in
view. It has three parts, each with its own evidence:

1. **Weather alerts in view.** National Weather Service alerts that are already loaded on
   the map and fall inside the view. Expired or resolved alerts are left out and counted.
   An alert that has no geometry of its own is placed at the national fallback point by
   `src/data/providers/nws.js`, so the desk does not count it as being in view. Each alert
   links to its NWS record. An empty list says that it is not an all-clear.
2. **Other loaded reports in view.** A count of the other mapped reports in view, by
   subject.
3. **City totals.** City-wide historic counts from official open data, for Seattle and
   Chicago only. They are dated and attributed, and they cover complete months. This
   area shows no city totals. The desk says so and does not estimate them.

Code: `src/local/local-reports.js` (`createLocalReports(root)` returns the presenter the
desk calls with `{city, events, demo}`), `src/local/area-model.js` (what is in view, as
data), `src/local/area-view.js` and `src/local/area-format.js` (markup and helpers), and
`src/local/city-aggregates.js` (generated). Styles: `local-view.css`.
Tests: `node --test tests/portal-local-tests.mjs tests/reference-local-tests.mjs`.

## The desk

A tab strip filters the desk. All four panels stay in the page and only the open one is
shown, so changing city or tab never drops the evidence behind a panel.

| Tab | Shows |
|---|---|
| **In view** (opens first) | Every current loaded report with a mapped place in the view, most severe first and then newest, up to eight rows. Then counts by subject, a short delayed city-context card and a data-freshness list. |
| **Weather** | The NWS alerts in view that are still in force, up to five, with the expired and unmapped counts. |
| **News** | Loaded reports the provider itself labelled news or a discovery lead (GDELT, the major-news domain). Wording is never used to guess. They are pointers to a publisher, not confirmed incidents. |
| **City totals** | The dated city-wide historic record below, for Seattle and Chicago. |

Each row shows what the report carries and nothing else:

- a **severity icon and word**. The icon shape differs by level (octagon, triangle,
  diamond, circle, dashed circle), so colour is never the only cue. NWS words (Extreme,
  Severe, Moderate, Minor) keep their NWS meaning. A report with no severity, and every
  discovery lead, shows **Not rated**. It is never shown as Low.
- the title, its subject, an *Approximate place* mark when the report placed itself by
  centroid, and the area named in the report (or "Area not named in the report")
- the report time and age, plus *until* for a weather alert (or "Report time not given")
- the source, as a link that passed the shared URL check. A demo row says
  "Synthetic, no source".

Empty states say what was and was not searched. None of them is an all-clear. No row,
count or incident is ever made up to fill a list.

**City context** (the card on *In view* and the top of *City totals*) is marked
*Aggregate only*, *Delayed* and *Historic, not live*. Its figure is the whole city's
count, not the reports in view, and it shows no call, address or location.

The City of Chicago's required notice sits outside the tab panel, so it is on screen on
every tab while Chicago is selected.

## Inspecting a report

Choosing a row, with a click, touch, Enter or Space, dispatches a bubbling, composed
`CustomEvent` named `live-map-local-inspect` from the `#localReports` host. Its
`detail` is `{ id }`, the report's `id`. The desk does not open an inspector itself. The
page listens and decides:

```js
document.getElementById('localReports')
  .addEventListener('live-map-local-inspect', (event) => openInspector(event.detail.id));
```

The row stays marked `aria-current="true"`. The presenter also has `update.setActive(id)`
(or `null` to clear), `update.setTab(name)` and `update.destroy()`. A report with no `id`
is listed without a button.

Keyboard: the tab strip is a roving-tabindex tablist (Left and Right, Home, End).

## Look

`local-view.css` is linked after every other sheet. Every selector begins with
`#localReports`, so nothing else on the page changes. Dark is the default
(`#070d15` night, slate rules, bright cyan `#28e5e1`); `html.light` switches to the light
theme. Magenta `#ff3689` marks only what is active, the open tab and the report being
inspected, and keyboard focus. Text stays at 12px or more and keeps 4.5:1 contrast in
both themes. Rows reflow by the desk's own width, which is designed around a right
inspector about 365px wide. `tests/reference-local-tests.mjs` checks the palette,
contrast, scoping and the touch, reduced-motion and forced-colours rules.

## Sources and terms

Checked on 12 December 2026 from each portal's dataset metadata and terms page.

| City | Dataset | Publisher | Terms | Delay |
|---|---|---|---|---|
| Seattle | [Seattle Real Time Fire 911 Calls](https://data.seattle.gov/Public-Safety/Seattle-Real-Time-Fire-911-Calls/kzjm-xkqj) (`kzjm-xkqj`) | City of Seattle, Seattle Fire Department | Public Domain (portal licence field) | Near real time. The portal says every 5 minutes. |
| Chicago | [Crimes - 2001 to Present](https://data.cityofchicago.org/Public-Safety/Crimes-2001-to-Present/ijzp-q8t2) (`ijzp-q8t2`) | Chicago Police Department | [City of Chicago Data Terms of Use](https://www.chicago.gov/city/en/narr/foia/data_disclaimer.html) | Excludes the most recent seven days. Updated daily. |

Conditions this desk meets:

- **Chicago Terms of Use.** Any application using the data must show the City's
  disclaimer at the place where the application is accessed. The Chicago section renders
  it verbatim (`requiredNotice`). The Chicago Police Department also says that
  classifications are preliminary and may change. It says the data should not be used to
  compare periods. The desk shows that caveat. It lists Chicago months in a table and
  draws no trend chart for them.
- **Chicago privacy.** The dataset limits addresses to the block level and says that
  attempts to derive specific addresses are prohibited. The refresh never selects block,
  coordinates, beat, ward, district or case number.
- **Seattle.** The counts are dispatches, not confirmed fires or emergencies. The refresh
  never selects address, coordinates or incident number.

## What is stored and shown

City-wide totals only. Each city summary holds:

- 12 monthly counts
- the largest published categories, each with at least 100 records in the window. Up to
  eight are shown, and the rest are folded into "All other categories" so that a rare
  label cannot point to a single event
- the coverage dates, the publisher's last update time and the time the summary was
  prepared
- the source and terms links, the caveats, and the two aggregate queries that produced
  the summary, so anyone can reproduce it

No individual call or report, address, block, coordinate, case or incident number, or
person reaches this repository. The portal does the counting: each query is
`count(*)` grouped by month or by category.

Before showing totals, the browser checks the city, the 12 consecutive months, both
sums and the presence of the Chicago notice. A failure leaves the summary unavailable.

A month with no rows is stored as `null` and shown as "Not published". It is not shown as
zero, because the portal cannot tell an empty month from a gap in publication.

## Refresh

The browser never contacts the city portals. An operator refreshes the summary by hand:

```bash
node scripts/refresh-local-summary.mjs                    # print the six requests; contacts nothing
node scripts/refresh-local-summary.mjs --fetch --dry-run  # fetch and validate; write nothing
node scripts/refresh-local-summary.mjs --fetch            # fetch, validate, write src/local/city-aggregates.js
```

Bounds: six GET requests to the two fixed HTTPS hosts above, three per city (dataset
metadata, monthly totals, category totals). A request that fails at the network or times
out is retried once, so a run sends at most twelve. Each request has a 45-second timeout
and a 512 KiB response cap. Redirects are refused. No token or key is used. The refresh
refuses to write if the portal returns a month outside the window or a count that is not
a whole number, or if the monthly and category totals disagree. On failure the previous
summary stays in place, with its own dates.

Coverage is the 12 complete calendar months before the refresh. For Chicago, the last
month must have ended at least seven days earlier. Recent Chicago months can still grow as
late reports arrive. The page warns when a summary is more than 45 days old.

Re-run the refresh before a release that shows the Local desk, and commit the regenerated
module with its new dates. Do not edit `src/local/city-aggregates.js` by hand.

## Demo

In demo mode the reports in view are invented. The desk labels its alerts as synthetic
and gives them no source link. It labels the city totals as an official historic record
that is not part of the demo.

## Limits

- The desk filters by the map view, not by city boundary. The "City totals" section
  applies to the whole city, whatever part is in view.
- Weather alerts appear only if the NWS provider loaded them in the current window.
- The city totals are historic and informational. They are not current conditions,
  dispatch information or emergency guidance.
- Adding another city needs its own terms and privacy review and a new entry in
  `CITY_SOURCES` in the refresh script.
