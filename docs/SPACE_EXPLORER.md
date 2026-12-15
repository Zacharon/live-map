# Space explorer

Space shows where a satellite was or would be, estimated from published mean
orbital elements with the SGP4 model (vendored
[satellite.js](https://github.com/shashwatak/satellite-js)). It never shows live
telemetry, and positions are not observations.

Owner files: `src/map/orbit.js` (propagation), `src/map/orbit-catalog.js`
(validation, provenance, element age, search, civil filter),
`src/map/orbit-desk.js` (the desk inside `#orbitDesk`),
`src/map/orbit-refresh.mjs` (self-host refresh tool) and
`data/orbits/civil-catalog.json` (optional self-hosted snapshot). The 3D view
adds `src/map/celestial-orbit.js` (pure display math),
`src/map/celestial-geography.js` (atlas labels), `src/map/celestial-scene.js`
(Cesium primitives, follow camera) and `orbit-view.css` (desk controls). Tests:
`node --test tests/portal-orbit-tests.mjs tests/reference-globe-tests.mjs`.

## Using it

1. Open Space. The desk starts on the historical ISS example (June 2019) so the
   page works with no catalog at all.
2. Type in the search box to filter by name, NORAD catalog number, COSPAR ID or
   group (`weather`, `science`, `iss`). Press Enter to pick the first match or
   choose from the list.
3. Set the orbital time. **Epoch** centres the track on the element epoch,
   which is the most accurate choice. **Now** centres it on the current minute
   once. The track does not move by itself. The date field sets any UTC minute.
4. Drag the slider to step through 91 one-minute samples, 45 minutes either side
   of the orbital time, or use the playback row: **Play**/**Pause**, **−1 min**,
   **+1 min** and a speed of 1×, 10×, 60× (default: one sample per second) or
   300×. Playback stops at the last computed sample. It never extrapolates past
   the ±45 minute window; Play at the end starts again from the first sample.
5. Camera row: **Follow orbit** keeps the spacecraft centred (globe: 6,500 km
   above it; 2D map: panned). Dragging, zooming or tilting the globe ends follow
   and the button follows suit. Clicking the spacecraft on the globe starts it.
   **Frame orbit** fits the whole computed arc. **Place labels** hides or shows
   the atlas labels on the globe.

Under the slider the desk states the object, its NORAD number, the element
epoch, the element age against the orbital time and where the elements came
from. A facts list gives the estimated altitude, inertial speed (km/s, from two
samples, corrected for the Earth's rotation; spherical Earth), the sub-satellite
point and the NORAD number. A value that cannot be computed shows "Unknown" or
"Not catalogued" rather than a guess. The line below gives catalog coverage and
attribution.

## Immersive globe

With Space open on the 3D globe:

- The arc is drawn at the estimated altitude. Ahead of the spacecraft it is a
  glowing cyan (`#28e5e1`) line for fresh elements, or dashed and dimmer for
  dated and stale ones; the part already flown is a thin pale line. A faint
  dashed ground track lies on the surface and a magenta (`#ff3689`) drop line
  joins the spacecraft to its sub-satellite point.
- The spacecraft is a generic solar-wing glyph with magenta highlight brackets
  and a tag such as `ISS (ZARYA) · 408 km · estimate`. It is not a model of the
  real craft and never claims to be an observation.
- Sunlight, the day/night line and the atmosphere use the orbital time of the
  spacecraft, not the wall clock. Closing Space returns the globe to the current
  time and its usual look.
- Space view shows the star field from the Cesium bundle's local Tycho-2 sky box
  and brightens the atmosphere rim. Nothing is fetched.
- Atlas labels: about 90 cities from Natural Earth `ne_10m_populated_places_simple`
  (public domain, coordinates rounded to 0.001°) and hand-placed ocean and sea
  names. Tier 1 shows from a whole-Earth view (≤ 26,000 km), tier 2 under
  9,500 km and tier 3 under 4,200 km. Labels behind the horizon or near the limb
  are hidden and colliding labels give way to the more important one. The globe
  credit reads "Place labels: Natural Earth (public domain), label positions
  approximate". Label anchors are for reading the map, not boundaries.

Fallbacks: without WebGL or the local Cesium bundle the page uses the 2D map,
where the same desk, playback, Follow (pan) and Frame (fit bounds) still work.
Offline, the ISS example, local files and the labels all work; only the civil
catalog needs its same-origin snapshot.

Integration: the page must link `orbit-view.css`. Every rule in it is scoped to
`#orbitDesk`, with `html.light` variants. All new controls are created inside
`#orbitDesk` by `orbit-desk.js`; no markup or controller change is needed. The
globe handle gains `setOrbit(track, cursor, meta)` (cursor may be fractional),
`setOrbitFollow(on)`, `orbitFollowing()`, `frameOrbit()` and `setGeoLabels(on)`,
and the globe container emits a bubbling `live-map:orbit-follow` event with
`{following, reason}` and the data attributes `globeOrbitFollow`,
`globeOrbitPoints`, `globeOrbitAge`, `globeSunTime`, `globeGeoLabels` and
`globeSpaceView` for checks.

## Element age

Estimates can become less reliable as the orbital time moves further from the element epoch. The following visual styles apply to the 2D view. The globe uses the same age labels and refusal threshold, drawing fresh arcs solid and glowing and dated or stale arcs dashed and dimmed.

| Orbital time vs epoch | Label | Display |
| --- | --- | --- |
| up to 3 days | Fresh elements | dashed line |
| 3 to 14 days | Dated elements, expect growing error | dotted, dimmed |
| 14 to 30 days | Stale elements, position may be far off | dotted, dimmed |
| over 30 days | Refused | no track drawn |

Age is measured in both directions, so elements with a future epoch (CelesTrak
sometimes publishes predicted sets, such as for Chandra) are labelled the same
way. Thresholds live in `ELEMENT_AGE` in `src/map/orbit-catalog.js`.

## The civil catalog

`data/orbits/civil-catalog.json` is a dated snapshot, not a live feed. The page
reads it once from the same origin when Space first opens. It makes no request
to CelesTrak or any other third party.

- Source: [CelesTrak GP data](https://celestrak.org/NORAD/elements/), which
  redistributes public US Space Force general perturbations elements. Attribution
  is shown in the desk and stored in the file.
- Groups: CelesTrak `weather`, `science` and the ISS (`CATNR=25544`). Each
  request records its exact URL, retrieval time and object count.
- The downloaded catalog is excluded from Git. To use it locally, run the refresh
  command below or load your own elements. Check publication rights before serving
  any downloaded file from a public host. Git exclusions do not affect a manual
  upload of the working directory.
- Coverage gaps: this is not a complete catalog. Only these groups are included.
  Objects launched or re-catalogued after retrieval are missing. Decayed or
  manoeuvred objects keep their old elements until the next refresh.
- Excluded: objects operated or sponsored by a military service, or widely
  reported as having a military mission, are removed and listed in the file's
  `excluded` array with a reason. This covers DMSP, EWS-G, WSF-M, Coriolis and
  Shijian-6. A name pattern also drops US military designations (`USA 123`).
  `validateCatalog` refuses a file that contains any of them.
- Validation: every row must pass the OMM bounds in `validateOmm` (NORAD number,
  ISO epoch 1957–2100, finite elements, 0 < mean motion ≤ 18 rev/day,
  0 ≤ eccentricity < 1, angles 0–360°, |B*| < 1). Names are reduced to plain
  text. At most 400 objects and 768,000 bytes.

## Refreshing for a self-host

Run the refresh tool manually from the repository root. Start with `--fetch` on a new
checkout and check the resulting file with `--check`. The site never polls.

```bash
node src/map/orbit-refresh.mjs --check     # validate and print provenance
node src/map/orbit-refresh.mjs --fetch     # one CSV request per fixed group
```

`--fetch` follows the [CelesTrak usage policy](https://celestrak.org/usage-policy.php):

- It refuses to run within 2 hours of the newest recorded retrieval, matching
  CelesTrak's update interval. There is no override.
- The three queries are fixed in `CELESTRAK.groups`. CSV is requested because
  CelesTrak asks automated clients to prefer it. Responses may be compressed.
- Redirects are not followed. The first non-200 response stops the whole run
  with no retry, and the message points to the policy. Read it before you run
  the tool again.
- 20-second timeout, 1 MiB cap per response, the server's `Date` header recorded
  as the retrieval time, and an atomic write of the new file.

Offline alternative: download the files yourself, then build from them, giving the
real download time for each:

```bash
node src/map/orbit-refresh.mjs \
  --input weather=weather.csv --retrieved-at 2026-12-12T22:16:05Z \
  --input science=science.csv --retrieved-at 2026-12-12T22:20:55Z \
  --input iss=iss.csv --retrieved-at 2026-12-12T22:21:05Z
```

After a refresh, run `node src/map/orbit-refresh.mjs --check` to validate the downloaded file. Keep it out of Git. Run `node --test tests/portal-orbit-tests.mjs` to check the software with synthetic orbital values, independently of that file.

## Local files

Load orbital elements accepts OMM JSON (one object or an array) or OMM CSV with
a CelesTrak header, up to 100 objects and 512,000 bytes. Imported rows pass the
same validation, stay in page memory and are labelled "Your local file · not
checked against any source".

## Limits

- Estimates only. No live telemetry, imagery, sensor footprints, pass
  predictions for a ground observer, or statements about behaviour or intent.
- The catalog is civil weather and science satellites plus the ISS. Do not add
  military, intelligence or surveillance groups. Do not add tracking of
  individual objects for military use.
- Redistribution: CelesTrak publishes these elements openly and asks for
  attribution and restrained download rates. Its usage policy does not state
  terms for republishing a snapshot. Operators of a public instance should
  review CelesTrak's and Space-Track's terms before hosting the file.
- The age bands are display rules. They do not guarantee position accuracy.

## Compare satellites at one time

When the optional civil catalog is available, **Show civil catalog at epoch**
starts at the chosen catalog object's epoch, or the catalog ISS if the historical
example is selected. The other dots are independent SGP4 estimates for the
nearest track sample. The map shows subpoints and the globe shows altitude.
Blue dots use fresh elements and tan dots use dated or stale ones. An object
with a refused epoch or failed calculation is omitted. The count includes
objects behind the globe or outside the camera frame.

Select a dot to inspect that object's orbit at the same sample time. Only the
selected object has a full trail. Playback recalculates the other objects once
per simulated minute. Imported files stay separate from the civil catalog.
Use **Hide other satellites** to return to a single estimate.
