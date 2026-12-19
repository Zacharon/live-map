// Radar, satellite and forecast imagery on the Cesium globe, when getGlobe() returns a live handle.
// A spec is a Web Mercator URL template ({z}/{x}/{y}, or WMS {westProjected}... tags), or, with
// `single: true`, one whole-world image with an optional [west, south, east, north] rectangle.
// The globe can appear or be rebuilt at any time, so every change goes through sync().

export function createGlobeImagery(getGlobe) {
  const specs = new Map(); // key -> { url, maxLevel, alpha, credit, order }
  const applied = new Map(); // key -> { layer, url, viewer }
  let lastOrderKey = "";
  let lastViewer = null;

  function handle() {
    try {
      const globe = getGlobe?.();
      return globe && globe.ok && globe.viewer && globe.Cesium ? globe : null;
    } catch {
      return null;
    }
  }

  function removeApplied(key) {
    const entry = applied.get(key);
    if (!entry) return;
    try {
      if (!entry.viewer.isDestroyed?.()) entry.viewer.imageryLayers.remove(entry.layer, true);
    } catch {
      // The viewer was torn down with its layers; nothing left to remove.
    }
    applied.delete(key);
  }

  function sync() {
    if (globalThis.document?.hidden) return false;
    const globe = handle();
    let changed = false;
    for (const [key, entry] of applied) {
      if (!globe || entry.viewer !== globe.viewer || !specs.has(key)) {
        removeApplied(key);
        changed = true;
      }
    }
    if (!globe) {
      lastOrderKey = "";
      lastViewer = null;
      return false;
    }
    const { viewer, Cesium } = globe;
    if (lastViewer !== viewer) {
      lastViewer = viewer;
      lastOrderKey = "";
    }
    const ordered = [...specs.entries()].sort((a, b) => a[1].order - b[1].order);
    for (const [key, spec] of ordered) {
      const entry = applied.get(key);
      if (entry && entry.url === spec.url) {
        if (entry.layer.alpha !== spec.alpha) {
          entry.layer.alpha = spec.alpha;
          changed = true;
        }
        continue;
      }
      let layer;
      if (spec.single) {
        // One whole-world image (a forecast field drawn to an equirectangular canvas).
        const [west, south, east, north] = spec.rectangle || [-180, -90, 180, 90];
        const provider = Cesium.SingleTileImageryProvider.fromUrl(spec.url, { rectangle: Cesium.Rectangle.fromDegrees(west, south, east, north), credit: new Cesium.Credit(spec.credit) });
        layer = Cesium.ImageryLayer.fromProviderAsync(provider, {});
        viewer.imageryLayers.add(layer);
      } else {
        const provider = new Cesium.UrlTemplateImageryProvider({
          url: spec.url,
          tilingScheme: new Cesium.WebMercatorTilingScheme(),
          maximumLevel: spec.maxLevel,
          credit: new Cesium.Credit(spec.credit),
        });
        layer = viewer.imageryLayers.addImageryProvider(provider);
      }
      layer.alpha = spec.alpha;
      // Swap after adding so the globe never flashes empty between frames.
      if (entry) removeApplied(key);
      applied.set(key, { layer, url: spec.url, viewer });
      changed = true;
    }
    const orderKey = ordered.map(([key]) => key).join(",");
    const orderChanged = orderKey !== lastOrderKey;
    if (changed || orderChanged) {
      // Keep the stacking order stable however the layers arrived: satellite under radar.
      for (const [key] of ordered) {
        const entry = applied.get(key);
        if (entry) viewer.imageryLayers.raiseToTop(entry.layer);
      }
      lastOrderKey = orderKey;
      viewer.scene?.requestRender?.();
    }
    return true;
  }

  return {
    set(key, spec) {
      if (spec) specs.set(key, spec);
      else specs.delete(key);
      return sync();
    },
    sync,
    active: () => [...applied.keys()],
    destroy() {
      specs.clear();
      for (const key of applied.keys()) removeApplied(key);
      lastOrderKey = "";
      lastViewer = null;
    },
  };
}
