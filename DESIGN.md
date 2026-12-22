# Live Map design system

Live Map is drawn as a printed hydrographic chart: a sheet with a neatline and a title block, laid on a plotting table. The person using it wants to know what has been reported, where, by whom, and whether they can reach the original source.

Tokens live in `chart-tokens.css`. Components live in `chart.css`, which loads last on every page and maps the older stylesheets onto these tokens.

## Colour

| Token | Value | Use |
| --- | --- | --- |
| `--chart-paper` | `#edf3f3` | Page background |
| `--chart-sheet` | `#fafcfb` | Panels and controls |
| `--chart-shoal` | `#d3e6ea` | Hover and selected surfaces |
| `--chart-buff` | `#eadfbe` | Change badges and text selection |
| `--chart-ink` | `#12304a` | Text, primary actions, the neatline |
| `--chart-overprint` | `#a1125e` | Selection and keyboard focus only |
| `--chart-sounding` | `#0e5a82` | Links |

Magenta is the overprint colour on real charts. Keep it for "you are here": the current tab, the selected record and the focus ring. Never use it for a severity or a status.

## First screen: near a place

The bare address (`/`) answers one question: what happened near a place I care about, how sure are we, and what is missing. `boot.js` picks it before the first paint. Any address with a view, filter or hash, and the globe page, opens the full workspace instead; tracking tags such as `utm_source` do not count. The door is one link, **All tools** (`/?view=explore`).

- Code: `src/ui/near-model.js` (words, sorting and distances, no page access), `src/ui/near-page.js` (the page), `near.css`. It uses the light chart theme.
- Order: the place, one headline, one sentence, any weather warning in force, one box saying what is missing, the list, then the map. The map repeats the list: the same numbers, a dot for the place and a ring for the distance.
- Every row says what, how far, how long ago, who says so and how sure they are, in words.
- No reports never reads as safe. The page says "No report does not mean nothing happened" and names the nearest report.
- A source that failed is named in the missing box. A source that was never connected is listed under "What was checked".
- The town list is `vendor/natural-earth/places.json`. The chosen place stays in this browser. Only a US town's position, rounded to two decimals, goes to the National Weather Service.
- The workspace waits in `<template>` elements in `index.html`, so the first screen loads none of its scripts, styles or data. Keep new workspace parts inside those templates.

## Sensor console theme

The full workspace opens in a dark sensor theme (`sensor.css`, loaded after `chart.css`). It overrides the chart tokens under `:root:not(.light)`, so every component that already uses tokens turns dark with no new rules. The Light/Dark button (`#themeToggle`) adds `html.light` to return to the chart theme and saves the choice in this browser.

- On desktop the map fills the window and every panel floats over it as glass (`--glass`, `--glass-edge`). Labels in panels use the data font in upper case, in `--hud`.
- View modes (Normal, Night vision, Thermal, Scanlines) are decoration and wait under Tools, Map look. The saved exchange rates wait there too. The modes filter the basemap tiles only. Markers, severity colours and text keep their meaning in every mode.
- The corner frame and scanlines are decoration: `aria-hidden`, no pointer events, hidden under forced colours.
- Phones (700px wide and below, or landscape phones) have no mode control and no frame, and the basemap stays in Normal there, so nothing floats over the markers. At 900px and below the theme switch is the last item in the Tools menu. A feed or basemap error card replaces the map title box while it shows.
- The 2D map never zooms out past the point where the world fills its height, and panning stops at the poles, so no empty band shows above or below the tiles. Zoom moves in quarter steps so the world view fits the free map area.
- Colours that sit on `--chart-ink` use `--chart-sheet` for text, never a fixed light hex, so they keep contrast in both themes.
- Magenta stays for selection and focus; in the dark theme it is `#ff5aa8`.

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
- Signature: the alternating neatline around the map (light theme only; the dark theme uses the corner frame instead), repeated as a thin band under the header of every other page.
- The map title block is the only floating panel with a double rule.
- Square corners on the chart, 4px on controls.
- Phones (700px wide and below, and landscape phones) use one shell (`src/ui/phone-shell.js`, rules at the end of the phone section in `chart.css`): a 56px top bar, the map, and a 56px bottom tab bar (Map, Reports, Filters, More) plus the safe-area inset. At most one sheet is open, `min(62dvh, 100dvh - 168px)` tall, over a dimmed map. Reports and Filters are the existing drawers shown as sheets; More receives the section tabs, scope row, map title box, map key and map buttons, moved from their usual places and moved back when the window widens, never copied. Opening a sheet moves focus into it; Escape, the dimmed map or the same tab closes it and returns focus to the tab.
- Tablets (701 to 900px wide and taller than 600px) keep the two-row header, scope row and Map/Reports tabs above the map; a report's detail takes the lower half of the screen.
- On the country and source pages, phones show the list first and open a detail as its own screen (`src/ui/detail-sheet.js`).
- Touch targets are at least 44px at 900px wide and below.
- Motion is limited to the loading highlight, which passes over skeletons shaped like the content they stand in for, and the phone sheets sliding up; both stop under reduced motion.
