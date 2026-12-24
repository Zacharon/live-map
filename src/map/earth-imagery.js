// The same painted Earth for the Cesium globe: one imagery layer whose tiles come from earth-tiles.js.
// The night is part of the picture, so the globe's own lighting is switched off while this layer is up.
import { EARTH_CREDIT } from './earth-paint.js';
import { earthTile, earthReady } from './earth-tiles.js';

const REPAINT_EVERY = 10 * 60000;
const SWAP_AFTER = 4000;

function provider(Cesium, time) {
  const tilingScheme = new Cesium.WebMercatorTilingScheme();
  return {
    tilingScheme,
    rectangle: tilingScheme.rectangle,
    tileWidth: 256,
    tileHeight: 256,
    minimumLevel: 0,
    maximumLevel: 16,
    hasAlphaChannel: false,
    errorEvent: new Cesium.Event(),
    credit: new Cesium.Credit(`${EARTH_CREDIT} · Esri, HERE, Garmin, © OpenStreetMap contributors`),
    getTileCredits: () => undefined,
    pickFeatures: () => undefined,
    requestImage: (x, y, level) => earthTile({ x, y, z: level }, time),
  };
}

/** Adds the painted Earth above the globe's bundled base. Resolves to null where WebGL 2 is missing. */
export async function addEarthImagery(Cesium, viewer) {
  if (!(await earthReady().catch(() => false)) || viewer.isDestroyed()) return null;
  const { imageryLayers, scene } = viewer;
  const add = (index) => imageryLayers.addImageryProvider(provider(Cesium, Date.now()), index);
  let layer = add(1);
  scene.globe.enableLighting = false;
  // Cesium's daylight haze would wash over the painted night.
  scene.globe.showGroundAtmosphere = false;
  scene.requestRender();
  const timer = setInterval(() => {
    if (document.hidden) return;
    // The new picture loads above the old one before the old one goes, so the globe never blinks.
    const old = layer;
    layer = add(imageryLayers.indexOf(old) + 1);
    scene.requestRender();
    setTimeout(() => { if (!viewer.isDestroyed()) imageryLayers.remove(old, true); }, SWAP_AFTER);
  }, REPAINT_EVERY);
  return { stop: () => clearInterval(timer) };
}
