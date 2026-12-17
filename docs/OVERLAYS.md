# Overlays

The overlay engine puts data layers on the map and the globe and lets people turn each one on or off.
It lives in `src/overlays/` with styles in `overlays.css`. Layer data comes from packs (Lane B); the
engine does not import pack files itself.

## What a person sees

- A **Layers** panel with groups, a search box, and an "N of M on" count per group.
- Each layer has a switch, a shape-and-colour swatch, a status, an opacity slider (when on) and an
  **About this layer** section: coverage, source, licence, as-of date and credit.
- Status is always shown in words: Loading, Updating, "1,204 in view · 380 grouped", "Nothing mapped in
  this area", "Zoom in to see · from zoom 8" (with a Zoom in button), or Failed with a short reason
  and a Retry button. Nothing mapped is not the same as zero, and the panel never says zero.
- **Turn all off**, **Turn group off** and **Copy link**. The link carries the chosen layer ids in
  `?layers=a,b`; an empty `?layers=` opens with everything off.
- A **Key** lists only the layers that are on.
- Clicking the map shows the feature: name, type, operator, country, status, data date, coordinates,
  source link, licence and source id. Values the source left out are left out. When several features
  share a spot, a list appears first.
- Sensitive layers are off by default, carry a "Sensitive" badge and a one-line note, and otherwise
  work like any other layer.

## How layers stay apart

- Fixed order by kind, bottom to top: raster tiles, areas, lines, points. On the 2D map these are
  panes at z-index 355, 362, 378 and 436: above countries (350), below the app's report markers (450).
  The panes take no pointer events, so they never block the app's own layers.
- Each point layer has its own shape (circle, square, triangle, diamond, star and so on), set by the
  definition's `icon` or by catalogue order. Line and area layers get distinct dash patterns.
- Points are grouped in screen space: points in the same grid cell become one glyph with a count. When
  glyphs from different layers share a cell, they fan out around it. A click lists everything under
  the pointer; a group of more than 40 zooms in instead.
- The cell size grows when many busy layers are on, so the glyph count stays bounded. In a test with
  38 layers and 35,311 points on screen, a full redraw took about 20 ms (first draw about 100 ms).

## Loading rules

- Nothing loads until a layer is turned on. Turning it off aborts its request and frees its data.
- `load({ bbox, bboxes, zoom, signal, fetchJson })` receives the view padded by a quarter.
  `bbox` is `{ west, south, east, north }` in degrees; `west > east` means it crosses the
  antimeridian. `bboxes` is the same area split into boxes that do not cross it.
- A layer reloads only when the view leaves the box it last loaded, never below its `minZoom`, and
  never if it is `static: true` or last loaded the whole world. A newer request aborts the older one,
  and late answers are dropped.
- A load that takes over 20 seconds is aborted and shown as failed. A failed layer waits for Retry
  rather than calling a failing source on every pan.
- Features are checked against the layer kind. Bad geometry is counted and skipped. Feature
  properties kept: `id`, `name`, `type`, `operator`, `country`, `status`, `observedAt`, and
  `sourceUrl` if it is an http(s) URL. Up to 60,000 features per layer.

## Definition fields beyond the contract

All optional: `static` (load once), `description`, `sensitiveNote`, and for rasters
`tiles: { url, maxNativeZoom, minNativeZoom, tileSize, subdomains }`. A raster must give an https tile
template; raster layers have no `load()`. A load result may carry `asOf` for the data date.

## Commands

`layers.list` (read; returns `[{ id, name, group, on, ... }]`, optional `query` and `active`),
`layers.set` (view: `id` or `ids`, with `on`, `opacity` or both), `layers.clear` (view) and
`layers.inspect` (read: `id`, optional `featureId`). The panel's buttons call these too.

## Saved choice

The chosen ids and any opacity below 100% are saved under `live-map.overlays.v1` through the
workspace storage wrapper. A shared link overrides the saved choice. No features or coordinates are
saved.

## Known limits

- Polygons on the globe are capped at 3,000 per layer and line parts at 6,000.
- Globe clicks are skipped when the app's own report or contact is on top, so only one inspector opens.
- On the 2D map, a click that lands on the app's DOM markers is left to the app. A click on an app
  path drawn on canvas can also open the overlay inspector.
- The 2D canvas hides during the zoom animation and redraws when it ends.
