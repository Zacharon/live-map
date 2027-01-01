# Live Map design system

Live Map is a console laid around one picture of the Earth. The planet carries the design: real relief, a real sea floor, and night where it is night. Everything else is neutral graphite, set in plain type and divided by single hairlines, so the only colours a reader sees are how serious something is, what state a source is in, and what they picked. The person using it wants to know what has been reported, where, by whom, and whether they can reach the original source. The light theme keeps the older look of a printed hydrographic chart.

Tokens live in `chart-tokens.css`. Components live in `chart.css`, which loads last on every page and maps the older stylesheets onto these tokens.

## Colour

| Token | Value | Use |
| --- | --- | --- |
| `--chart-paper` | `#edf3f3` | Page background |
| `--chart-sheet` | `#fafcfb` | Panels and controls |
| `--chart-shoal` | `#d3e6ea` | Hover and selected surfaces |
| `--chart-buff` | `#eadfbe` | Change badges and text selection |
| `--chart-ink` | `#12304a` | Text, primary actions, the current tab |
| `--chart-overprint` | `#a1125e` | Selection and keyboard focus only |
| `--chart-sounding` | `#0e5a82` | Links |

Magenta is the overprint colour on real charts. Keep it for the selected record and the focus ring. Never use it for a severity or a status.

## First screen: near a place

The bare address (`/`) answers one question: what happened near a place I care about, how sure are we, and what is missing. `boot.js` picks it before the first paint. Any address with a view, filter or hash, and the globe page, opens the full workspace instead; tracking tags such as `utm_source` do not count. The door is one link, **All tools** (`/?view=explore`).

- `src/ui/near-page.js` renders reports from `src/ui/near-model.js`. `near.css` holds the dark palette for this page and the profile pages. The page is dark whatever the system prefers: a night globe on a light sheet reads as a hole.
- Search and coverage sit on the left, the globe fills the middle with its key over the bottom edge, the reports are on the right and the week is along the bottom. On a phone, the globe and a caption for the picked report follow the search and saved places. The time strip, reports, kind filters and gaps in coverage follow.
- Say a picked report once per screen. Wide screens use the open row in the list. Narrow screens use the caption, because the list is far below the globe.
- Enter a town or city and choose **Find**. Down Arrow moves to the first match. Escape dismisses the choices. A mismatched region still requires an explicit choice.
- The first plottable report in the current order opens with the map. Selecting a point or list row updates both. A filter or time change removes a selection it hides. The caption and open row use the same UTC clock. It identifies a quake's occurrence, NASA's last position update or heat observation, the first headline seen, or the time a report covers. An update alone leaves the start unknown. The caption links to the source when available. A missing source response has no numeric count.
- `tests/atlas-browser-tests.mjs` exercises the reader against local fixtures with a disposable browser profile.
- Before a place is chosen the globe shows the week's reports. Choosing a place swaps it for a flat map with a dot for the place and a ring for the distance.
- The globe (`src/map/light-globe.js`) is one shader and one drawing canvas. It exists beside the Cesium globe because Cesium needs several megabytes before it shows anything, and this page has one job.
- The night on the globe follows the time strip. Dragging the strip moves the sun as well as the reports.
- The filter sits above the list it filters and works on the map and the counts too. A saved search is named by what it does, so nobody has to invent a name. "New" is a word in a box, never a colour.
- News has no rating, so its marks are grey with a symbol, and a story that names only a country gets no mark. The Top order puts what several outlets report after the serious reports.
- The date under the globe moves the whole page to a past week. The heading, the empty texts and the missing box name that week.
- Every row says what, how far, how long ago, who says so and how sure they are, in words.
- No reports never reads as safe. The page says "No report does not mean nothing happened" and names the nearest report.
- A source that failed is named in the missing box. A source that was never connected is listed under "What was checked".
- The town list is `vendor/natural-earth/places.json`. The chosen place stays in this browser. Only a US town's position, rounded to two decimals, goes to the National Weather Service.
- The workspace waits in `<template>` elements in `index.html`, so the first screen loads none of its scripts, styles or data. Keep new workspace parts inside those templates.

## Profile pages

`/profile` uses the first screen's window, so moving between them changes the content and not the place of things: facts on the left, the globe in the middle with the country outlined, reports on the right, the week along the bottom. Rules for the data are in `docs/COUNTRY_PACK.md`.

- Figures sit under the globe as value, year, a line and the starting value. Every line and bar chart has its numbers in a table.
- Charts are one neutral grey. Colour still means severity only.
- A country with no reports shows the closest ones elsewhere, so the list is never a blank that reads as safe.
- On a phone the order is: name, who runs it, conflict, globe, figures, week, reports, the rest.

## One Earth on every map

`src/map/earth-paint.js` owns how the planet looks. The first screen's globe, the flat map (`earth-tiles.js`) and the Cesium globe (`earth-imagery.js`) all paint with its `grade` rules, so changing maps never changes the planet.

- Land is stone lit by its own relief. The sea keeps its floor, because trenches and ridges explain most earthquakes. Both stay dark and nearly colourless so reports are the loudest thing.
- Night falls where the sun is really down at the chosen moment, and NASA's city lights come up there. The lights are a 2016 picture. **Say so wherever they show**: someone may read a dark town as a power cut.
- The bundled pictures (`vendor/earth`) paint every tile at once, so panning never shows a hole. Closer in, Esri and NASA tiles add detail. None needs a key.
- The night fades out between zoom 8 and 13. It is of no use over a street.
- Without WebGL 2, and in the light theme, the ground is Esri's grey canvas.

## Console theme

The workspace and the pages beside it are dark graphite (`sensor.css`, loaded after `chart.css`). It is the one owner of the dark colours, set on the chart tokens under `:root:not(.light)`. The Light/Dark button (`#themeToggle`) adds `html.light` and saves the choice in this browser; `page-theme.js` applies it on the other pages before the first paint.

- `console.css` loads last. From 901px everything is docked: header, tool rail, map, report column, time strip, each divided from the next by one hairline. Only the controls that act on the map float over it.
- **Specialist tools** opens the longer tool list. Views, Layers, Histogram and the main filters remain directly accessible. At desktop widths the key opens in the rail. On a phone the globe's **Map key** button opens the same key in More and Escape returns focus to the button.
- Panels a tool opens take the map's left edge. The map agent takes the report column's place.
- No gradients, glows, coloured side bars, pill badges, dashed boxes or capital-letter labels. A label is a plain word.
- Marks: colour is severity, shape is the kind of report. An earthquake is a ring as wide as its magnitude, so a large one never hides its own aftershocks. A dashed edge means the position is approximate. A cluster is ringed in the colour of its most serious member. The picked report alone leaves its cluster and gets the magenta ring. `mapKeyRows` draws the key from the same styles.
- The Cesium key shows points, numbered groups and the selection ring. The flat map key shows its own symbols. The keys share severity colours and the date of the NASA imagery.
- An open report (`report-brief.js`, `event-detail-drawer.js`) puts place, occurrence time, source and the original link together. Revision and retrieval times stay distinct. Figures, the source's words and nearby reports follow. Nearby counts include every loaded report within 300 km. The rest of the record stays behind one control.
- View modes (Normal, Night vision, Thermal, Scanlines) wait under Tools, Map look. They filter the basemap tiles only. Markers, severity colours and text keep their meaning in every mode.
- Phones (700px wide and below, or landscape phones) have no mode control. The feed's state sits at the map's top left. At 900px and below the theme switch is the last item in the Tools menu. A feed or basemap error card replaces the map title while it shows.
- The 2D map never zooms out past the point where the world fills its height, and panning stops at the poles, so no empty band shows above or below the tiles. Zoom moves in quarter steps so the world view fits the free map area.
- Colours that sit on `--chart-ink` use `--chart-sheet` for text, never a fixed light hex, so they keep contrast in both themes.
- Magenta stays for the picked report and keyboard focus; in the dark theme it is `#ff5aa8`. The current tab is underlined in ink.

## Status and evidence

- Status always combines an icon, a word and a tint (`.chart-state`). Colour alone never carries meaning.
- Only a healthy, current provider may use the `ok` state. Waiting for setup, switched off, delayed and failing each have their own state.
- Severity, confidence, verification and source labels keep their words. Severity colours appear only as a small marker beside the word.

## Type

- Overpass for headings, tabs and report titles. It descends from US highway signage, so it reads quickly at small sizes.
- Atkinson Hyperlegible for body text and controls.
- Overpass Mono for times, counts and scores.
- Nothing below 12px.
- Numbers that rank (score, confidence, completeness) get a native `<meter>` bar beside them. Under 50% the bar takes the warning tint; the number stays the primary reading.

All three are self-hosted from `vendor/fonts` under the SIL Open Font License. Icons are Phosphor regular, inlined in `chart-tokens.css`.

## Layout

- The offline fallback basemap follows the same chart language: land in `--chart-buff`, coast in survey ink, a dotted 30 degree graticule.
- Signature: the Earth as it is lit now, tied to the time control.
- Square corners on docked panels, 4px on controls.
- Phones (700px wide and below, and landscape phones) use one shell (`src/ui/phone-shell.js`, rules at the end of the phone section in `chart.css`): a 56px top bar, the map, and a 56px bottom tab bar (Map, Reports, Filters, More) plus the safe-area inset. At most one sheet is open, `min(62dvh, 100dvh - 168px)` tall, over a dimmed map. Reports and Filters are the existing drawers shown as sheets; More receives the section tabs, scope row, map title box, map key and map buttons, moved from their usual places and moved back when the window widens, never copied. Opening a sheet moves focus into it; Escape, the dimmed map or the same tab closes it and returns focus to the tab.
- Tablets (701 to 900px wide and taller than 600px) keep the two-row header, scope row and Map/Reports tabs above the map; a report's detail takes the lower half of the screen.
- On the country and source pages, phones show the list first and open a detail as its own screen (`src/ui/detail-sheet.js`).
- Touch targets are at least 44px at 900px wide and below.
- Motion is limited to the loading highlight, which passes over skeletons shaped like the content they stand in for, and the phone sheets sliding up; both stop under reduced motion.
