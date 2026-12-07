# God's Eye View reuse

Reviewed 2026-09-09 at upstream revision `759652207fd1279ece97f0f19af566feb9a82146`.

## Integrated in this milestone

- Nearby aircraft/vessel contact roster: nearest 30 within 250 km and the visible viewport, drawn only from already fetched, bounded observations.
- Click a contact or marker to center it, inspect source/time/heading, and show up to 20 recorded track samples. Return to previous view restores the entry camera center and zoom. No following or inferred positions.
- Distinct north-facing SVG aircraft and vessel silhouettes with heading rotation; upstream's wrapped-angle stabilization prevents sub-degree jitter across 0/360 degrees.
- MIT license and pinned provenance retained under `vendor/gods-eye-view`. No runtime dependency or build step added.

## Fork and license refresh, 2026-12-07

- The owner's fork is at https://github.com/Zacharon/gods-eye-view. It was re-reviewed at revision `e4f7698012d547885ca7a2f344e150b1a652bcae`, and `vendor/gods-eye-view/LICENSE` is now a verbatim copy of the fork's `LICENSE` at that revision. No other upstream file was copied.
- The code is MIT. The MIT grant does not cover the data and assets bundled with it, and none of them are in Live Map: TeleGeography submarine cables (CC BY-NC-SA 3.0), the datacenter and dam extracts (ODbL 1.0), the Bhote Koshi imagery and river centerline (CC BY-NC 4.0), and NASA's ISS model `public/models/iss.glb`.
- The heading stabilizer Live Map adapted (`stabilizeScreenRotation`) now lives upstream in `src/data/screenRotation.js`; `src/data/iconOrientation.js` re-exports it.

## Borrowed ideas, 2026-12-07

- Sensor view modes (night vision, thermal, scanlines) and the map-first console layout follow God's Eye View's look. They are reimplemented as CSS filters on the basemap in `sensor.css` and `src/ui/sensor-view.js`; no upstream code or assets were copied.
- The phone shell (one bottom tab bar, one sheet at a time, sheet height `min(62dvh, 100dvh - 168px)`) follows God's Eye View's mobile shell. It is written from scratch in `src/ui/phone-shell.js` and `chart.css`; no upstream code was copied.

## Feature transfer map

| Upstream feature | Live Map treatment |
| --- | --- |
| Contacts + context return | Implemented above on Leaflet |
| Composable layers, saved/shareable view | Implemented in the foundation, with existing Live Map filters and URL contracts |
| Aircraft and AIS tracks | Existing server adapters remain opt-in; UI proved with clearly synthetic observations |
| Earthquakes and fires | Existing Live Map event adapters and source statuses retained |
| Satellite catalog/orbits | Future separate layer: orbit positions must be labeled calculated from dated orbital elements; source review and budget needed |
| Launch timelines | Future separate adapter; preserve scheduled/actual/reconstructed distinctions |
| 3D cities, cockpit, shaders | Not ported: conflicts with this milestone's retained Leaflet/static architecture and may require licensed imagery |
| CCTV, traffic, radio, bike share | Not activated; individual licenses, coverage/privacy, retention and source adapters need review |
| Submarine cables | Not imported: upstream specifies CC BY-NC-SA 3.0; commercial permission cannot be inferred from MIT |
| Datacenters/dams | Not imported: upstream specifies ODbL attribution/share-alike obligations for data |
| Voice agent | Not imported; adds paid API and credential requirements |

Source code permission does not activate provider access. This work does not add keys, buy services, provision hosting, or publish the app.

Sources: [upstream license](https://github.com/bilawalsidhu/gods-eye-view/blob/759652207fd1279ece97f0f19af566feb9a82146/LICENSE), [data sources](https://github.com/bilawalsidhu/gods-eye-view/blob/759652207fd1279ece97f0f19af566feb9a82146/DATA_SOURCES.md), [orientation helper](https://github.com/bilawalsidhu/gods-eye-view/blob/759652207fd1279ece97f0f19af566feb9a82146/src/data/iconOrientation.js).
