// The plain map under the reports. Dark: the Earth as it is lit now (earth-tiles.js). Light, or without
// WebGL 2: Esri's grey canvas. Neither needs a key. CARTO's dark tiles, used before, now come back with
// "API KEY REQUIRED" printed across them while still answering 200.
import { EARTH_CREDIT } from './earth-paint.js';
import { createEarthTiles } from './earth-tiles.js';

const CANVAS = 'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_';
export const CANVAS_CREDIT = 'Esri, HERE, Garmin, © OpenStreetMap contributors, GIS user community';

/** The ground with place names on top. `onFail` runs each time `failAfter` pictures in a row do not load, `onLoad` for each that does. */
export function createCanvasTiles(L, { light = false, onLoad, onFail, failAfter = 3 } = {}) {
  // Esri draws this map down to zoom 16. Closer than that, the same picture is enlarged.
  const options = { maxZoom: 19, maxNativeZoom: 16 };
  const shade = light ? 'Light_Gray_' : 'Dark_Gray_';
  let failed = 0;
  const loaded = () => { failed = 0; onLoad?.(); };
  const missed = () => { failed += 1; if (failed === failAfter) onFail?.(); };
  const names = L.tileLayer(`${CANVAS}${shade}Reference/MapServer/tile/{z}/{y}/{x}`, { ...options, zIndex: 2 });
  const earth = light ? null : createEarthTiles(L, { onLoad: loaded, onError: missed });
  const land = earth || L.tileLayer(`${CANVAS}${shade}Base/MapServer/tile/{z}/{y}/{x}`, options);
  if (!earth) { land.on('tileload', loaded); land.on('tileerror', missed); }
  land.getAttribution = () => (earth ? `${EARTH_CREDIT} · ${CANVAS_CREDIT}` : CANVAS_CREDIT);
  const group = L.layerGroup([land, names]);
  group.setTime = (ms) => earth?.setTime(ms);
  return group;
}
