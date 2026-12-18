# Investigate

A tool for looking at what the page has already loaded: select things on the map, then read them as a
table, counts, a timeline, a link graph, a case file and a country brief. Code in `src/investigate/`,
styles in `investigate.css`, tests in `tests/investigate-*-tests.mjs`.

## What it works on

- **Reports** from `getState().events` (only mapped ones can be selected by area).
- **Contacts** from `getState().movingObjects`. Only id, display name or callsign, type, source, time
  and position are read. Owner, operator and registrant fields are never read.
- **Map features** from layers that are on and loaded, read from the overlay store (needs the
  `getOverlays` hook below).
- **Conflict events** from the UCDP Candidate snapshot (see [CONFLICT_DATA.md](CONFLICT_DATA.md)),
  loaded once, about 2.2 MB, the first time a selection includes them.

Nothing loads, draws or polls until the person selects. Closing the tool removes its marks.

## Using it

- **Use current view** (keyboard and globe friendly) or **Draw a box**: click or tap two opposite
  corners on the 2D map; Escape cancels. Up to 5,000 items are kept; the status says if more were left out.
- **Timeline**: bars per time bin, stacked by kind. Drag to brush, or focus the chart and use the arrow
  keys (Shift widens), or type From and To. The brush filters the table, counts, graph and map marks.
  Items without a time are hidden while a brush is on, and the caption says how many.
- **Table**: sortable, first 300 rows. Choosing a row shows its detail and marks it on the map.
- **Counts**: kind, type, source, severity and country. Press a bar to filter every view. Severity is
  only what a report gave; conflict events and features show "Not rated by the source". No scores.
- **Links**: the link graph (below). Pan by dragging, zoom with the wheel or buttons, Tab to a node and
  use the arrow keys, Enter selects. "Graph as a list" has the same nodes and links as text.
- **Brief**: a country (names from the loaded data) or the current view. Counts of reports, hazard
  reports, UCDP events with fatality estimates as published, parties named most often, and features from
  layers that are on. Every brief lists its coverage. No invented scores or ranks.
- **Cases**: save, open, delete; export JSON; import JSON; export a Markdown or printable HTML brief.

## Link graph

Automatic links come only from facts in the data, and each shows its reason:

| Link | Rule |
| --- | --- |
| Same source record | Two items cite the same source URL, or the same provider and provider id |
| Same name as published | Two or more items name the same party (UCDP sides) or operator (map features), compared without case. The name becomes its own node. UCDP's "Civilians" side is a category and is skipped. |
| Near in place and time | Within X km and Y hours (default 25 km, 24 h; adjustable). Only items placed within about 25 km take part; the reason gives the distance and hours. |

At most 200 nodes (160 items plus names when the selection is larger; newest items first), 600 links,
4 near links per item. The layout is a force layout written in `graph.js` (no library), deterministic,
and computed once without animation, so reduced motion needs nothing extra.

People can add their own nodes and links. They are stored as `user:` ids, drawn dashed, labelled
"Your link" and called "(yours)" in briefs. They are not evidence. There are no profiles of people.

## Case files

Saved in this browser through the storage wrapper under `live-map.investigate.cases.v1`: at most 20
cases and 1.5 MB in all. A case keeps the shown items (up to 500, as snapshots: title, type, source,
safe source URL, place, position, times, precision, UCDP estimates), notes (20,000 characters), the
person's own nodes and links, the time filter, the near settings and the map view.

Import accepts `live-map-case/1` JSON up to 2 MB. Every field is checked: unknown kinds, bad ids, unsafe
URLs, out-of-range numbers and links to missing nodes are refused or dropped. Feed text is treated as
untrusted: control characters are removed on the way in; the Markdown brief escapes Markdown and HTML
characters and the HTML brief escapes all text and attributes and carries a `default-src 'none'` CSP.
Briefs list sources, times and a fixed "Limits" section.

## Commands

| Command | Effect | Input |
| --- | --- | --- |
| `investigate.open` | view | optional `tab`: table, charts, graph, brief, cases |
| `investigate.select` | view | optional `bbox` {west, south, east, north}, `kinds`, `label`; no bbox means the current view. West greater than east crosses the dateline. With the panel closed it returns the counts and draws nothing |
| `investigate.summary` | read | optional `top`; with `country`, a brief with coverage |
| `investigate.case-save` | write | `name`, optional `notes` (needs the person's approval when the agent asks) |

## Integration

Done: the tool entry in `src/ui/tool-desk.js` (the context carries `getOverlays()`, whose `store` is read
only, and `openReport(id)` for the app's detail sheet), `CONFLICT_PACK` registered in
`src/overlays/packs/index.js`, and `<link rel="stylesheet" href="investigate.css">` in `index.html` and
`globe.html`. No new CSP hosts: all data is same-origin.

## Limits

- A drawn box is stored as -180..180 longitudes (west greater than east when it crosses the dateline; the whole
  world when 360 degrees wide or more). Times outside 1990 to 2100 are dropped from imported cases.
- Box drawing works on the 2D map. On the globe, use the current view. A box click can also reach other
  map click handlers (the overlay inspector, for example).
- The map shows at most 600 selection marks; the table 300 rows.
- Country matching uses the names each source gives, so spellings can split a country.
