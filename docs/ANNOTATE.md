# Annotate

Lane G. Drawing, measuring, boards, links and geofences.

- Entry point: `mountAnnotate(context)` in `src/annotate/index.js`.
- Styles: `motion.css`, scoped to `.lm-annotate`.
- Pure logic, written for Live Map with no copied code:
  - `model.js`: features, boards, undo/redo and GeoJSON.
  - `geometry.js`: geodesy.
  - `geofence.js`: fence checks.
  - `links.js`: the link graph.

Tests: `node --test tests/annotate-*-tests.mjs`.

## Drawing and editing

The toolbar offers Select, Point, Line, Polygon, Circle, Text and Measure. Every button is
at least 44 px, so the toolbar works on touch.

- **Lines and polygons.** Tap to add vertices. Finish, a double-tap or Enter on the map
  completes the shape.
- **Circles.** Tap the centre, then a point on the edge.
- **Keyboard.** "Add at map centre" adds a vertex without a pointer. "Remove last" and
  Escape undo vertices while drawing.
- **Entities.** An entity is a geometry-free annotation, such as a company, used for links.
- **Editing.** Select a shape to edit its name, note and colour, drag its vertices or circle
  radius ("Edit vertices"), zoom to it or delete it.
- **Undo and redo.** The buttons, Ctrl+Z and Ctrl+Y inside the panel undo and redo up to 50
  steps.

Drawing happens on the Leaflet map. When the globe is live, shapes are mirrored there.

## Measuring

Distances and areas are spherical (mean Earth radius, within about 0.5%). They are for
reading a map, not for survey or navigation work. Longitudes are unwrapped, so shapes
across 180° measure correctly. The annotate.measure command takes an id or raw coordinates.

## Boards, import and export

Boards are named and saved in workspace storage under `liveMapAnnotateBoards`. Limits:

- 20 boards.
- 500 annotations, 800 links and 50,000 positions per board.
- 1 MB in total.

A damaged board is dropped on load rather than loaded half-valid.

GeoJSON import accepts a FeatureCollection, a single Feature or a bare geometry. Rules:

- At most 1 MB, 500 features and 5,000 positions per feature.
- Geometry must be Point, LineString, Polygon or null. Multi-geometries are refused.
- Coordinates must be finite numbers within range. Rings are closed automatically.
- Only `name`, `note`, `color`, `radiusM` and `geofence` are kept from properties.
- Text is reduced to plain text and rendered with `textContent`.

Export writes standard GeoJSON. A circle is a Point with `radiusM`. A `links` member is
included and round-trips.

## Links

Links ("calls at", "run by"...) join two annotations. The graph view takes its bounded
2-hop neighbourhood from `neighborhood()` in `src/intelligence/knowledge-graph.js`. Links
are the person's own notes, not evidence, and the view says so.

## Geofences

Any polygon or circle can be ticked "Use as geofence", up to 50 per board. A polygon around
a pole is refused; use a circle there.

Checks run every 15 s against `getState()`. They make no network requests:

- **Moving objects.** Only fresh observed positions count (under 15 minutes old, not
  replays). The first check primes silently. After that, a contact that moves in or out
  raises an enter or exit alert. A contact that stops reporting gets one "no longer
  reported" note, never an exit, and no reason is given.
- **Mapped reports.** A new report inside a fence alerts once. Unmapped records never match.

Alerts go to `announce()` and to the panel. They work only while the page is open.

The priming rule, report keys and coordinate rules are reused from
`src/alerts/place-watch.js`. Fence shapes stay on the board instead of in a second alert
store, because place-watch storage holds only circles (at most 10) and would drop a
polygon. Inside and seen state is kept in page memory only.
