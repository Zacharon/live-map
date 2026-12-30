/**
 * Offline chart-style geographic fallback. Simplified land, not a street tile service.
 * Coordinates are coarse Natural Earth–style continent outlines (public-domain geography).
 */

import {addMapContext} from './context-geography.js';

export const OFFLINE_BASEMAP_CREDIT = "Offline basemap — simplified geography · Natural Earth II";

const LAND = [
  [[-168, 65], [-141, 70], [-130, 55], [-125, 49], [-95, 49], [-83, 44], [-74, 45], [-67, 45], [-80, 25], [-97, 26], [-105, 22], [-117, 32], [-125, 38], [-124, 48], [-135, 57], [-166, 54], [-168, 65]],
  [[-82, 12], [-78, 8], [-62, -5], [-35, -7], [-34, -20], [-40, -22], [-58, -34], [-68, -55], [-75, -50], [-71, -18], [-81, -5], [-77, 8], [-87, 14], [-82, 12]],
  [[-10, 36], [-9, 43], [0, 51], [8, 58], [12, 66], [25, 71], [40, 68], [30, 60], [28, 45], [18, 42], [29, 41], [36, 36], [10, 37], [-5, 36], [-10, 36]],
  [[-17, 15], [-16, 21], [0, 6], [10, 5], [14, -12], [40, -15], [32, 0], [43, 12], [51, 12], [40, -3], [40, -26], [18, -35], [20, -12], [9, 4], [-14, 7], [-17, 15]],
  [[32, 31], [34, 31], [36, 31], [34, 29], [32, 31]],
  [[34, 31], [39, 22], [44, 13], [48, 14], [54, 17], [57, 22], [56, 26], [48, 28], [44, 19], [39, 16], [36, 21], [34, 28], [34, 31]],
  [[44, 37], [48, 37], [52, 27], [57, 27], [61, 25], [66, 25], [62, 30], [61, 37], [50, 40], [44, 40], [44, 37]],
  [[44, 41], [48, 43], [50, 40], [61, 45], [75, 37], [68, 24], [62, 24], [61, 30], [48, 40], [44, 41]],
  [[68, 23], [73, 19], [80, 22], [88, 22], [92, 26], [97, 16], [104, 1], [109, 2], [105, 12], [109, 20], [122, 31], [129, 43], [141, 45], [146, 43], [142, 46], [135, 54], [162, 55], [180, 65], [170, 70], [140, 75], [100, 72], [80, 73], [60, 68], [70, 55], [75, 45], [68, 23]],
  [[113, -10], [131, -12], [153, -27], [151, -34], [146, -39], [115, -35], [114, -22], [113, -10]],
  [[166, -34], [179, -37], [178, -47], [166, -47], [166, -34]],
];

export function landFeatureCollection() {
  return {
    type: "FeatureCollection",
    features: LAND.map((ring, index) => ({
      type: "Feature",
      id: `land-${index}`,
      properties: { kind: "offline-land" },
      geometry: { type: "Polygon", coordinates: [[...ring, ring[0]]] },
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

let atlasPromise = null;
/** The bundled Natural Earth II picture of the whole world, 2048 by 1024, one canvas shared by every map that needs it. */
export function loadAtlas() {
  atlasPromise ||= (() => {
    const atlas = document.createElement('canvas');
    atlas.width = 2048;
    atlas.height = 1024;
    const ctx = atlas.getContext('2d');
    return Promise.all(Array.from({length:32}, (_,i) => {
      const x=i%8, y=Math.floor(i/8);
      const image=new Image();
      image.src='./vendor/cesium/Assets/Textures/NaturalEarthII/2/'+x+'/'+(3-y)+'.jpg';
      return image.decode().then(()=>ctx.drawImage(image,x*256,y*256));
    })).then(()=>atlas);
  })();
  atlasPromise.catch(() => { atlasPromise = null; });
  return atlasPromise;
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
  // The bundled TMS atlas is geographic, Leaflet is Web Mercator.
  // Reproject each scan line instead of stretching latitude at the poles.
  const group = L.layerGroup([land, grid]);
  // Leaflet leaves the renderer and the credit on the map when the shapes go, so take them along.
  group.on('remove', () => { renderer.remove(); map.attributionControl?.removeAttribution(OFFLINE_BASEMAP_CREDIT); });
  loadAtlas().then((atlas)=>{
    if (!map.hasLayer(group)) return;
    const layer = L.gridLayer({pane:'offline-dark',className:'earth-relief',noWrap:false});
    layer.createTile = ({x,y,z}) => {
      const tile = document.createElement('canvas');
      tile.width=256;
      tile.height=256;
      const draw = tile.getContext('2d');
      const width=atlas.width/(2**z);
      const row = j => {
        const mercator = Math.PI*(1-2*(y+j/256)/(2**z));
        return atlas.height*(.5-Math.atan(Math.sinh(mercator))/Math.PI);
      };
      for(let j=0;j<256;j++) {
        draw.drawImage(atlas,x*width,row(j),width,row(j+1)-row(j),0,j,256,1);
      }
      return tile;
    };
    group.removeLayer(land);
    group.addLayer(layer);
    grid.bringToFront();
  }).catch(()=>{
    // The small vector chart is still usable if a local tile fails to decode.
    pane.classList.add('atlas-missing');
  });
  group.addTo(map);
  addMapContext(group,map,L);
  map.attributionControl?.addAttribution(OFFLINE_BASEMAP_CREDIT);
  return group;
}
