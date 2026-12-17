// Timed tile layers on Leaflet. One tile layer per frame time; hidden layers preload at opacity 0.
// Removing a layer makes Leaflet abort its in-flight tile requests, which is how stale frames are cancelled.

const LOAD_TIMEOUT_MS = 8_000;

export function ensurePane(map, name, zIndex) {
  const pane = map.getPane(name) || map.createPane(name);
  pane.style.zIndex = String(zIndex);
  pane.style.pointerEvents = "none";
  return pane;
}

/**
 * @param {object} options
 * @param {object} options.map Leaflet map
 * @param {object} options.L Leaflet
 * @param {(time:number) => string} options.urlFor
 */
export function createTimedTiles({ map, L, urlFor, pane, maxNativeZoom, attribution, className, opacity = 0.75, large = false, bounds }) {
  const layers = new Map(); // time -> layer
  let shown = null;
  let alpha = opacity;
  // The radar server draws tiles on request, so one large tile replaces four small ones there.
  const size = large ? { tileSize: 512, zoomOffset: -1, minNativeZoom: 1, maxNativeZoom: maxNativeZoom + 1 } : { maxNativeZoom };
  if (bounds) size.bounds = bounds;

  function remove(time) {
    const layer = layers.get(time);
    if (!layer) return;
    // Remove through Leaflet only: layer.off() would also drop Leaflet's own attribution bookkeeping.
    map.removeLayer(layer);
    layers.delete(time);
  }

  return {
    load(time, signal) {
      return new Promise((resolve) => {
        if (signal.aborted) return resolve("missing");
        let layer = layers.get(time);
        if (!layer) {
          layer = L.tileLayer(urlFor(time), { pane, opacity: 0, ...size, maxZoom: 19, attribution, className, keepBuffer: 1, updateWhenIdle: true });
          layers.set(time, layer);
          layer.addTo(map);
        }
        let ok = 0;
        let failed = 0;
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          layer.off("tileload", onLoad);
          layer.off("tileerror", onError);
          layer.off("load", finish);
          signal.removeEventListener("abort", onAbort);
          resolve(failed === 0 ? "ready" : ok > 0 ? "partial" : "missing");
        };
        const onLoad = () => { ok += 1; };
        const onError = () => { failed += 1; };
        const onAbort = () => {
          settled = true;
          clearTimeout(timer);
          remove(time);
          resolve("missing");
        };
        const timer = setTimeout(() => {
          // Slow tiles: count what never arrived as failed so the frame is not called complete.
          if (ok === 0) failed += 1;
          else failed = Math.max(failed, 1);
          finish();
        }, LOAD_TIMEOUT_MS);
        layer.on("tileload", onLoad);
        layer.on("tileerror", onError);
        layer.on("load", finish);
        signal.addEventListener("abort", onAbort, { once: true });
        // A layer whose tiles were all loaded before (or that needs none) will not fire "load" again.
        const outside = bounds && !map.getBounds().intersects(bounds);
        if (outside || (!layer.isLoading?.() && layer._tiles && Object.keys(layer._tiles).length > 0)) finish();
      });
    },
    display(time) {
      shown = time;
      for (const [t, layer] of layers) layer.setOpacity(t === time ? alpha : 0);
    },
    prune(keep) {
      for (const time of layers.keys()) if (!keep.has(time)) remove(time);
    },
    setOpacity(value) {
      alpha = value;
      if (shown != null) layers.get(shown)?.setOpacity(alpha);
    },
    destroy() {
      for (const time of layers.keys()) remove(time);
      shown = null;
    },
  };
}
