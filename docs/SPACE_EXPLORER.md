# Space explorer

Space shows where a satellite was or would be, estimated from published mean
orbital elements with the SGP4 model (vendored
[satellite.js](https://github.com/shashwatak/satellite-js)). It never shows live
telemetry, and positions are not observations.

Owner files: `src/map/orbit.js` (propagation), `src/map/orbit-catalog.js`
(validation, provenance, element age, search, civil filter),
`src/map/orbit-desk.js` (the desk inside `#orbitDesk`),
`src/map/orbit-refresh.mjs` (self-host refresh tool) and
`data/orbits/civil-catalog.json` (optional self-hosted snapshot). Tests:
`node --test tests/portal-orbit-tests.mjs`.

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
   of the orbital time.

Under the slider the desk states the object, its NORAD number, the element
epoch, the element age against the orbital time and where the elements came
from. The line below gives catalog coverage and attribution.

## Element age

Estimates can become less reliable as the orbital time moves further from the element epoch. The following visual styles apply to the 2D view. The globe uses the same age labels and refusal threshold.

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
