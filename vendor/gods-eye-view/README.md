# gods-eye-view attribution

Upstream: https://github.com/bilawalsidhu/gods-eye-view

Owner's fork: https://github.com/Zacharon/gods-eye-view

Reviewed revision: `e4f7698012d547885ca7a2f344e150b1a652bcae` (2026-12-07). `LICENSE` in this folder is a verbatim copy of the fork's `LICENSE` at that revision. The code was first adapted at `759652207fd1279ece97f0f19af566feb9a82146` (2026-09-09).

Copyright (c) 2026 Bilawal Sidhu. Source code is MIT licensed; the full upstream license and its third-party exclusions are retained in `LICENSE`.

`src/map/contact-orientation.js` adapts `stabilizeScreenRotation`, taken from upstream `src/data/iconOrientation.js` at the first revision. At the reviewed revision the function lives in `src/data/screenRotation.js`, and `iconOrientation.js` re-exports it. The default constant is expressed without Cesium. Only heading stabilization is reused; no 3D projection, movement prediction, or datasets are imported.

`src/map/contact-roster.js` and the controller's inspect/return interaction are original Leaflet implementations inspired by upstream's nearby contacts and context restoration UX. They filter already fetched observations within the current viewport and 250 km of its center; they do not load a global fleet or claim complete coverage.
