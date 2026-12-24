// Local Natural Earth extracts only. No coordinates or queries leave the browser.
const files = new Map();
function load(file) {
  if (!files.has(file)) files.set(file,fetch('./vendor/natural-earth/'+file+'.json')
    .then(response=>response.ok ? response.json() : [])
    .catch(()=>[]));
  return files.get(file);
}

export const places = () => load('places');

export function placeResults(rows, query) {
  const term = query.trim().toLowerCase();
  if (term.length < 2) return [];
  const matches = rows.filter(([, , name])=>name.toLowerCase().startsWith(term));
  matches.sort((a,b)=>Number(b[2].toLowerCase()===term)-Number(a[2].toLowerCase()===term));
  return matches.slice(0,6).map(([longitude,latitude,label,description])=>({
    type:'Cities',label,description,payload:{action:'city',latitude,longitude},
  }));
}

export function addMapContext(group, map, L) {
  const pane = map.getPane('context-labels') || map.createPane('context-labels');
  pane.style.zIndex = '260';
  pane.style.pointerEvents = 'none';
  // City names sit above the report markers and just over their own point, so a marker never covers the name.
  const cityPane = map.getPane('context-cities') || map.createPane('context-cities');
  cityPane.style.zIndex = '610';
  cityPane.style.pointerEvents = 'none';
  const layer = L.layerGroup().addTo(group);
  const renderer = L.canvas({pane:'context-labels',padding:0.1});
  let revision = 0;
  async function draw() {
    const version = ++revision;
    const zoom = map.getZoom();
    const [cities,water] = await Promise.all([places(),zoom >= 5 ? load('waterlines') : []]);
    if (revision !== version || !map.hasLayer(group)) return;
    layer.clearLayers();
    const viewport = map.getBounds().pad(0.05);
    const west = viewport.getWest(), east = viewport.getEast();
    const north = viewport.getNorth(), south = viewport.getSouth();
    const occupied = [];
    const limit = zoom < 3 ? 28 : zoom < 5 ? 250 : cities.length;
    for (let shift = 360*Math.floor((west+180)/360); shift < east+180; shift+=360) {
      for (const [w,e,s,n,kind,points] of water) {
        if (e+shift < west || w+shift > east || n < south || s > north) continue;
        L.polyline(points.map(([lon,lat])=>[lat,lon+shift]),{
          renderer,interactive:false,pane:'context-labels',weight:kind ? 1 : 1.3,
          color:kind ? '#70b9df' : '#afd2d9',opacity:kind ? 0.47 : 0.68,
        }).addTo(layer);
      }
      for (const [lon,lat,name] of cities.slice(0,limit)) {
        const pos = [lat,lon+shift];
        if (!viewport.contains(pos)) continue;
        const point = map.latLngToContainerPoint(pos);
        const radius = Math.max(40,name.length*4);
        if (occupied.some(item=>Math.abs(item.x-point.x)<item.radius+radius && Math.abs(item.y-point.y)<32)) continue;
        occupied.push({x:point.x,y:point.y,radius});
        const label = document.createElement('span');
        label.textContent = name;
        L.marker(pos,{pane:'context-cities',interactive:false,keyboard:false,
          icon:L.divIcon({className:'context-city',html:label,iconSize:[2*radius,18],iconAnchor:[radius,32]})}).addTo(layer);
      }
    }
  }
  map.on('moveend',draw);
  group.once('remove',()=>{
    revision++;
    map.off('moveend',draw);
    if (map.hasLayer(renderer)) map.removeLayer(renderer);
  });
  draw();
}
