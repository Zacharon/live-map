import { LAND } from "../../vendor/natural-earth/land.js";
/**
 * Offline chart-style geographic fallback. Simplified land, not a street tile service.
 * Coordinates are simplified Natural Earth 1:110m polygons (public-domain geography).
 */

export const OFFLINE_BASEMAP_CREDIT = "Offline basemap — simplified geography · Natural Earth";

export function landFeatureCollection() {
  return {
    type: "FeatureCollection",
    features: LAND.map((coordinates, index) => ({
      type: "Feature",
      id: `land-${index}`,
      properties: { kind: "offline-land" },
      geometry: { type: "Polygon", coordinates },
    })),
  };
}

// 30 degree graticule, drawn like the ruled lines on a printed chart.
export function graticuleFeatureCollection(step = 30) {
  const features = [];
  for (let lon = -180; lon <= 180; lon += step) {
    features.push({ type: "Feature", properties: { kind: "graticule" }, geometry: { type: "LineString", coordinates: [[lon, -85], [lon, 85]] } });
  }
  for (let lat = -60; lat <= 60; lat += step) {
    features.push({ type: "Feature", properties: { kind: "graticule" }, geometry: { type: "LineString", coordinates: [[-180, lat], [180, lat]] } });
  }
  return { type: "FeatureCollection", features };
}

export function addOfflineDarkLayer(map, L) {
  const pane = map.getPane("offline-dark") || map.createPane("offline-dark");
  pane.style.zIndex = "250";
  pane.style.pointerEvents = "none";
  const renderer = L.svg({ pane: "offline-dark", padding: 0.5 });
  const grid = L.geoJSON(graticuleFeatureCollection(), {
    pane: "offline-dark",
    renderer,
    interactive: false,
    style: { color: "#64808d", weight: 0.6, opacity: 0.45, dashArray: "2 4" },
  });
  // Land is the chart's buff tint with a survey-ink coastline, so the pins and the title block stay the loudest marks.
  const land = L.geoJSON(landFeatureCollection(), {
    pane: "offline-dark",
    renderer,
    interactive: false,
    style: {
      color: "#12304a",
      weight: 0.9,
      fillColor: "#eadfbe",
      fillOpacity: 1,
    },
  });
  const group = L.layerGroup([grid, land]);
  group.addTo(map);
  map.attributionControl?.addAttribution(OFFLINE_BASEMAP_CREDIT);
  return group;
}
