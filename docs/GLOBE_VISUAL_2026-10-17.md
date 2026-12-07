# 3D globe visual pass (2026-10-17, local only)

The owner said the globe "is still just base Cesium". This pass gives it a styled look and makes it more useful. It uses no new keys, no paid services and no Cesium ion. Nothing was deployed.

## What changed

| Area | Before | After |
| --- | --- | --- |
| Basemap | Natural Earth II raster as shipped (bright, flat) | "Night atlas" restyle of the same local raster: darker, higher contrast, deep navy oceans. `basemap=natural` (or `globeStyle: "natural"`) keeps the original look |
| Sky / atmosphere | Black background, no sky box | Local Cesium star sky box, sky and ground atmosphere, sun-lit day/night terminator at global scale. Lighting fades out below about 6,000 km camera height, so regional views stay evenly lit |
| Reference | None | 30° graticule with a brighter equator, drawn as non-pickable polylines |
| Borders | None | Natural Earth 1:110m land boundary lines from `vendor/natural-earth/ne_110m_admin_0_boundary_lines_land.json` (vendored 2026-10-19, 37 KB, public domain; provenance in `vendor/natural-earth/README.md`). If the file is missing, the globe skips borders without error. They are simplified and are not legal boundaries |
| Event markers | Flat points | Canvas billboards: the core keeps the category colour used by the 2D map key, the ring carries severity, size grows with severity, and high/critical records get a halo. Lead records are drawn at half opacity. The selected record gets a cyan ring and a title label |
| Decluttering | None | Entity clustering (34 px). Badges show the count and are ringed in the most severe member's colour, never an average. Clicking a badge flies to its members. The selected record never joins a cluster |
| Camera | Instant jumps | Feed or globe selection, Focus selection and Global view use smooth flights (0.7–2.2 s, eased, scaled by distance). Initial load and resize preservation stay instant |

Code: `src/map/globe-style.js` holds the pure rules (style choice, marker and cluster specs, graticule, border parsing, flight timing). `src/map/cesium-adapter.js` handles rendering. Tests: `tests/globe-style-tests.mjs`, wired into `npm run test:platform`.

The 2D Leaflet map, the WebGL/Cesium fallback card (`?failWebgl=1`, `?failCesium=1`), all `/api/*` routes, and picking ids (`event:<id>`) are unchanged. Runtime attributes include `data-globe-style`, `data-globe-graticule`, `data-globe-border-lines`, `data-globe-last-flight`, `data-globe-last-pick="cluster:<n>"`, `data-globe-tiles-loading`, and `data-globe-tiles-cached`.

## Tile placeholders (2026-10-27)

The night grade itself is unchanged. Unloaded terrain was drawing `#050b16`, which read as black cubes and bars against the graded ocean, especially while `requestRenderMode` held a frame after the camera stopped. The placeholder is now `#123044`. Fog is on again and still only affects cameras below Cesium's 800 km cutoff. The globe keeps a single imagery layer. A second copy of the same pyramid raised the measured tile-queue peak from 25 to 63 and did not shorten time to an empty queue. The 42 local JPEG tiles are decoded while Cesium loads and then served from memory, so a later camera move does not wait on another fetch of those files. Screen-space error is 4: on the same local runs the queue peak fell from 25 to 17 and the empty-queue time from 6937 ms to 6065 ms. Error 8 lowered the peak again and did not shorten that wait. `data-globe-tiles-loading` is the terrain queue length. `data-globe-tiles-cached` is how many of those JPEGs were decoded.

## CSP implications

- **No new origins.** The imagery, sky box, star textures, border file and marker canvases are all same-origin, or canvas objects passed directly to Cesium. The existing `img-src 'self' data: blob:` and `connect-src 'self'` cover them.
- **Production CSP (resolved by owner choice, 2026-10-17): separate globe page.** Cesium 1.145 bundles Knockout 3.5.1, which calls `eval("this")` when the module loads. `/globe.html` now gets `'unsafe-eval'` in `netlify.toml`; every other page keeps `script-src 'self' 'wasm-unsafe-eval'`. On other pages the 3D fallback card links to the globe page. See [Frontend Stability and CSP](FRONTEND_STABILITY_AND_CSP.md). The rejected options were adding `'unsafe-eval'` site-wide, and a Knockout-free Cesium build.

## Evidence

Screenshots were saved to `artifacts/globe-visual-2026-10-17/`. Since 2026-12-07 that folder is local only, like the rest of `artifacts/`: the site publishes the repository root, so tracked screenshots were being served. The files are in git history at commit `2084c70` (`before-*.png` and `after-*.png` at 1440×900 for global, selected and Hormuz, plus 390×844 mobile, and `after-cluster-probe-synthetic.png`). They were captured in headless Edge against `node scripts/preview-foundation.mjs 8770` with the synthetic `?demo=foundation` data, using `node scripts/capture-globe-visual.mjs before|after`. Browser exception logs were empty for both runs.

An interaction check in the same browser covered:
- Clicking a globe marker selects it, opens the inspector and starts a 0.92 s flight.
- Global view and Focus selection fly smoothly.
- `?failWebgl=1` shows the 2D fallback.
- `mapMode=2d` renders Leaflet.
- No exceptions were thrown.

The data is synthetic. This is not live-feed evidence, and owner visual acceptance is still pending.
