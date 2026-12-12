import {segments} from '../moving-objects/contact-history.js';

export function createOrbitDesk(map, getGlobe) {
  const panel = document.querySelector('#orbitDesk');
  const slider = panel.querySelector('input[type=range]');
  const file = panel.querySelector('input[type=file]');
  const pick = panel.querySelector('select');
  const status = panel.querySelector('output');
  const layer = L.layerGroup();
  let rows = [], track, enabled, point;
  let revision = 0;

  function draw() {
    const index = Number(slider.value);
    const fix = track?.[index];
    if (!fix || !enabled) return;
    point.setLatLng([fix.latitude,fix.longitude]);
    status.textContent = new Date(fix.observedAt).toISOString().slice(0,19).replace('T',' ') +
      ' UTC · '+Math.round(fix.altitude/1000)+' km · '+fix.latitude.toFixed(2)+'°, '+fix.longitude.toFixed(2)+'°';
    getGlobe()?.setOrbit?.(track,index);
  }
  function clear() {
    track = null;
    layer.clearLayers();
    getGlobe()?.setOrbit?.(null);
    slider.disabled = true;
  }
  async function solve() {
    const request = ++revision;
    clear();
    status.textContent = 'Computing ground track…';
    try {
      const mod = await import('./orbit.js');
      if (request!==revision || !enabled) return;
      track = mod.solveTrack(rows[pick.selectedIndex-1]);
      for (const arc of segments(track)) {
        L.polyline(arc.map(p=>[p.latitude,p.longitude]),{color:'#62e7dc',weight:2,dashArray:'6 5',interactive:false}).addTo(layer);
      }
      point = L.circleMarker([0,0],{radius:6,weight:2,color:'#fff',fillColor:'#0b948c',fillOpacity:1})
        .bindTooltip(pick.selectedOptions[0].textContent.replace(/[^a-zA-Z0-9 .#()-]/g,''),{permanent:true,direction:'top'}).addTo(layer);
      slider.value = '45';
      slider.disabled = false;
      draw();
    } catch {
      clear();
      status.textContent = 'Could not calculate a track. Check the orbital elements.';
    }
  }
  pick.addEventListener('change',solve);
  slider.addEventListener('input',draw);
  file.addEventListener('change',async()=>{
    const selected = file.files[0];
    if (!selected) return;
    file.value = '';
    const request = ++revision;
    clear();
    try {
      if (selected.size>512000) throw new Error('Too large');
      const mod = await import('./orbit.js');
      const data = mod.importElements(await selected.text());
      if (request!==revision || !enabled) return;
      rows = data;
      pick.length = 1;
      for (const row of rows) pick.add(new Option('#'+row.NORAD_CAT_ID+' '+String(row.OBJECT_NAME||'').slice(0,36)));
      pick.selectedIndex = 1;
      solve();
    } catch {
      if (request===revision) status.textContent = 'Choose a valid OMM JSON file with up to 100 objects and 500 KB.';
    }
  });
  return active=>{
    if (enabled!==active) {
      enabled = active;
      panel.hidden = !active;
      if (active) { layer.addTo(map); solve(); }
      else { revision++; layer.remove(); clear(); }
    }
    if (active && track) getGlobe()?.setOrbit?.(track,Number(slider.value));
  };
}
