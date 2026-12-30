/**
 * Conversions between Leaflet zoom, ground scale and Cesium camera height, and the Auto renderer choice.
 */

export function metersPerPixelFromLeafletZoom(zoom, latitude = 0) {
  const z = Number(zoom);
  if (!Number.isFinite(z)) return null;
  return 156543.03392 * Math.cos((latitude * Math.PI) / 180) / 2 ** z;
}

export function leafletZoomFromMetersPerPixel(metersPerPixel, latitude = 0) {
  if (!(metersPerPixel > 0)) return null;
  const cos = Math.cos((latitude * Math.PI) / 180);
  if (!(cos > 0)) return 2;
  return Math.log2(156543.03392 * cos / metersPerPixel);
}

export function metersPerPixelFromCamera({ heightMeters, fovDegrees = 60, viewportWidthPx = 1280, latitude = 0 } = {}) {
  if (!(heightMeters > 0) || !(viewportWidthPx > 0)) return null;
  const fov = (fovDegrees * Math.PI) / 180;
  const groundWidth = 2 * heightMeters * Math.tan(fov / 2) / Math.max(0.2, Math.cos((latitude * Math.PI) / 180));
  return groundWidth / viewportWidthPx;
}

export function cameraHeightFromLeafletZoom(zoom, { latitude = 0, fovDegrees = 60, viewportWidthPx = 1280 } = {}) {
  const mpp = metersPerPixelFromLeafletZoom(zoom, latitude);
  if (mpp == null) return null;
  const fov = (fovDegrees * Math.PI) / 180;
  const groundWidth = mpp * viewportWidthPx;
  const cos = Math.max(0.2, Math.cos((latitude * Math.PI) / 180));
  return (groundWidth * cos) / (2 * Math.tan(fov / 2));
}

export function autoRenderer(zoom, { webgl = true, previous = "leaflet", hysteresis = 0.5 } = {}) {
  if (!webgl) return "leaflet";
  const z = Number(zoom);
  if (previous === "cesium") return z >= 4 + hysteresis ? "leaflet" : "cesium";
  return z <= 4 - hysteresis ? "cesium" : "leaflet";
}
