# Expansion plan

Started 2026-12-16 on `feature/contest-map-20261212`. Goal: close the gaps against the reference
products using free sources and openly licensed code. Every layer has a toggle. Local branch only:
merging, deploying and paid services stay with the owner.

## Lanes

Each lane owns its files. The integrator owns every shared file listed below.

| Lane | Delivers | Owns |
| --- | --- | --- |
| A. Overlay engine | Layer panel with groups, search, opacity, legend and inspector. One renderer contract for the 2D map and the globe. | `src/overlays/*.js`, `overlays.css` |
| B. Overlay data | Energy, transport, cables, data centers, space, military, nuclear and mapped camera datasets | `src/overlays/packs/`, `data/overlays/`, `scripts/overlays/` |
| C. Weather | Radar frames with a timeline, satellite imagery, precipitation and animated wind | `src/weather/`, `weather.css` |
| D. Markets workspace | Widgets to add, move, resize and save. Public rates, crypto, calendars and market hours. | `src/markets/`, `markets-workspace.css` |
| E. Agent | One command registry for people and agents. A dock that works without a key, with a local model or with a server key. | `src/agent/`, `agent.css` |
| F. Live desk | Official news streams, public cameras and incident feeds for more cities | `src/live/`, `live-desk.css` |
| G. Motion and investigation | Cockpit and director cameras, full satellite catalog, durable track history, drawing, measuring and geofences | `src/motion/`, `src/annotate/`, `motion.css` |

Each lane also owns `tests/<lane>-*-tests.mjs`, `docs/<LANE>.md`, its own new
`src/api/<name>-response.js` and `netlify/functions/<name>.mjs`, and its own `vendor/<package>/`.

Shared files, integrator only: `index.html`, `globe.html`, `app.js`, `src/app-controller.js`,
`src/state.js`, `src/config.js`, `src/worker.js`, `src/security-headers.js`, `src/map/**`, `src/ui/**`,
`src/data/**`, `src/sources/**`, `src/dashboards/**`, `src/local/**`, `netlify.toml`, `package.json`,
`golden/**`, `scripts/*.mjs`, existing CSS, existing docs and existing tests.

## Module contract

Each lane exports one mount function from `src/<lane>/index.js`:

```js
export function mountX({ map, L, getGlobe, host, getState, commands, announce, fetchJson, storage }) {
  return { open(), close(), destroy() };
}
```

- `map` is the Leaflet map and `L` is Leaflet. `getGlobe()` returns the Cesium handle
  (`{ ok, viewer, Cesium, applyView, currentBbox }`) or null. It can be null now and present later.
- `host` is an empty element the lane fills. Build the DOM in JavaScript. Scope CSS under a lane class.
- `getState()` is read-only. `announce(text)` writes to the polite live region.
- `fetchJson(url, { signal })` has a timeout and a byte cap. `storage` is the `workspaceStorage`
  wrapper. Never put keys in it.
- `commands.register({ name, title, description, input, effect, run })` adds a command. `input` is a JSON
  Schema object. `effect` is `read`, `view` or `write`. Buttons call `commands.run(name, input)`, so
  people and the agent use the same code.
- An import must have no side effects. Nothing loads or polls until the feature is opened or toggled on.
- Turning a feature off removes its layers, timers, listeners and requests.

Overlay definition, exported by packs as an array:

```js
{ id, group, name, kind: 'point' | 'line' | 'area' | 'raster', color, icon,
  minZoom, coverage, asOf, sensitivity: 'normal' | 'sensitive',
  source: { name, url, license, licenseUrl, attribution },
  load({ bbox, signal }) /* GeoJSON FeatureCollection */ }
```

Feature properties: `id`, `name`, `type`, optional `operator`, `country`, `status`, `sourceUrl`,
`observedAt`. Leave an unknown value out. Never invent one.

## Rules for every lane

1. Copy code only from MIT, ISC, BSD, Apache-2.0, CC0 or public-domain projects. Keep the license text and
   the pinned revision under `vendor/<package>/`. World Monitor, Fincept Terminal and Open-Meteo's server
   are AGPL-3.0: do not open or copy their source.
2. Data licenses are separate from code licenses. Exclude NonCommercial data, including TeleGeography
   cables. ODbL data stays in its own files with its notice.
3. Free access only, with no signup on the owner's behalf. A source needing a key stays off and shows
   as needing setup.
4. Show publisher, data time and coverage limits. Failure is visible. Absence of data is not zero.
5. Keys stay in server environment variables. No key entry is stored in the browser.
6. Sensitive layers start off. Publish only what the public source already maps, at the source's
   precision. No owner names for private aircraft, no people, no live military unit tracking.
7. No disable comments, skipped tests or new npm dependencies. Plain ES modules, no build step.
   Do not run git commands that change the index, and do not commit.
8. Keyboard and 390 px phone use work. Honour reduced motion and both themes.

## Integration order

Overlay engine and data, weather, markets, live desk, motion, then agent, which drives the rest. After each:
wire it, run focused tests and a browser check, then commit. Final pass: all golden paths, lint, guard,
security scans, desktop and phone walkthroughs and an independent review.
