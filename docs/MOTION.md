# Motion

Lane G. Cockpit and director cameras, the full satellite catalog and durable track history.
Entry point: `mountMotion(context)` in `src/motion/index.js`, styled by `motion.css`
(scoped to `.lm-motion`).

| File | Owns |
| --- | --- |
| `src/motion/track-math.js` | Interpolation between reports, gaps, hold, dwell and graph series |
| `src/motion/cockpit.js`, `camera-host.js` | Cockpit camera; pose read/apply/save/restore on globe or map |
| `src/motion/director.js` | Keyframes, easing, sampling, JSON import/export, presets, intro |
| `src/motion/catalog.js`, `catalog-layer.js`, `catalog-worker.js` | Catalog decoding, orbit class, SGP4 slices, Cesium points |
| `src/api/orbit-catalog-response.js`, `netlify/functions/orbit-catalog.mjs` | `GET /api/orbit-catalog?group=` |
| `src/motion/track-store.js`, `graph.js` | Opt-in IndexedDB history, limits, export; SVG graphs |
| `src/motion/detail.js` | Contact detail from the feed only; third-party lookups off |

Tests: `node --test tests/motion-*-tests.mjs`.

## Cockpit

The camera rides with an aircraft or vessel from its reported positions. It replays one
report behind the latest, so it always moves between two real reports, along the great
circle, and the readout says so. At the newest report it holds and shows how long ago that
was. It never extrapolates. Across a gap of more than 10 minutes it jumps instead of drawing
a path. Altitude, speed and heading come from reports. A value a report lacks shows as
Unknown; an unknown heading keeps the camera north-up. Satellites are SGP4 estimates from
dated elements, labelled as estimates, with the heading computed from the estimate.
Escape or Exit returns the view that was there before.

## Director

Record the current view as keyframes, then rename, retime (0.5–60 s), set easing, reorder,
delete and play them. Height eases in log space. Longitude and heading take the short way,
including across 180°. Export and import use `live-map-director/1` JSON: at most 64 KB and
40 keyframes, every field range-checked. The original presets are Three straits, Pole to
pole and Across the date line. The optional intro is off by default. Escape skips it, and it
never plays under reduced motion. With reduced motion on, playback cuts between keyframes
instead of flying. The sequence is saved in workspace storage under `liveMapDirector`.

## Satellite catalog

`GET /api/orbit-catalog?group=<name>` fetches one fixed CelesTrak group as CSV, server-side.
The group list is `ORBIT_CATALOG_GROUPS` in the response module.

CelesTrak's [usage policy](https://celestrak.org/usage-policy.php) was checked on 2026-12-16:

- Data changes at most every 2 hours.
- A repeat download of unchanged data returns 403.
- No more than 50 HTTP errors are allowed in 2 hours.
- After a 500 or 503, wait at least 15 minutes.

The proxy therefore:

- Fetches each group upstream at most once per 2 hours per instance, and sends `s-maxage` up
  to that 2-hour mark so the CDN shares the copy.
- Does not retry a 403, 404 or redirect for 2 hours.
- Backs off 15 minutes after any other failure.
- Times out after 20 s, caps the response at 8 MiB and 20,000 objects, and refuses redirects.
- Runs behind `withPublicApiGuard`.

On a failure it serves the earlier copy with a warning, or a JSON 503 with no positions.

The proxy leaves out military, radar, analyst and armed-service navigation groups (GPS,
GLONASS, BeiDou). Rows are filtered by `militaryReason()` plus a name pattern. This is best
effort and is shown as a count. Attribution reads "Orbital elements: CelesTrak". Downloaded
data is never written to the repository.

In the browser, `decodeGroup` refuses elements more than 30 days from now and labels the rest
fresh, dated or stale using `ELEMENT_AGE`. Filters work by group, orbit class (LEO, MEO, GEO,
HEO, from mean motion and eccentricity) and name or NORAD number. Points are drawn in one
Cesium `PointPrimitiveCollection`. A same-origin module worker running the vendored
satellite.js recomputes them every 2 s; without a worker, the work runs in 1,500-object
slices on the main thread. A failed solution hides its point. Picking a point offers
"Ride with this satellite". The catalog needs the 3D globe.

## Track history

History is off until the person ticks "Save observed tracks in this browser". Retention is 1,
3, 7 (default) or 30 days. What is stored:

- Only observed fields: position, time, altitude, speed in knots and heading, plus name,
  type and source. An unstated speed unit stores null.
- The data lives in IndexedDB `live-map-track-history`.
- Limits: 4,000 reports per contact, 300 contacts, 60,000 reports and about 6 MB in total.
  The oldest reports go first.

The person can delete one contact or all, and export everything as JSON. Recording reads
`getState().movingObjects` every 20 s while switched on. It makes no extra requests.

The history view shows altitude and speed graphs, broken at gaps. A stop is "Reported
stationary": consecutive reports within 150 m (vessels) or 300 m, with no gap, for at least
10 minutes. Any gap of more than 10 minutes between reports is "No data", even if both ends
are in the same place. The reason a signal stopped is never inferred.

## Contact detail

Detail rows show only what the feed carries. No owner or operator is ever shown. The
external lookups below were reviewed on 2026-12-16 and are off:

- **adsbdb.** The data terms are unclear: aircraft data comes from PlaneBase, route data may
  not be republished, and responses include registered owners.
- **hexdb.io.** The free tier excludes public-facing sites, and the project adds no paid
  plans.
- **Vessel registries.** No free source with clear terms was found.

## Provenance

The pose interpolation in `director.js` was adapted from God's Eye View
`src/director/timeline.js`. The shortest-arc heading step in `track-math.js` was adapted
from `src/cockpitMath.js`. Both are MIT, revision `e4f7698012d547885ca7a2f344e150b1a652bcae`,
licence in `vendor/gods-eye-view/LICENSE`. No upstream data, models or imagery were copied.
