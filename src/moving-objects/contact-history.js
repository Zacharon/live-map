// Session only. Position time is independent of receiver contact and retrieval.
const HOUR = 3600000;
export const GAP_MS = 600000;

export function sample(record) {
  const {latitude,longitude,observedAt,speed,heading,altitude} = record;
  return {latitude,longitude,observedAt,speed,heading,altitude};
}

export function contactState(previous, objects, id, now, reason = 'No newer report') {
  if (!id) return null;
  const prior = previous?.id === id && previous.observedAt >= now-HOUR ? previous : null;
  const fresh = objects.find(o => o.id === id && (!prior || prior.providerId === o.providerId)
    && Number.isFinite(o.observedAt) && o.observedAt >= now-HOUR && o.observedAt <= now);
  if (!fresh || (prior && fresh.observedAt < prior.observedAt)) {
    return prior ? {...prior,stale:true,gap:reason,
      observedTrack:prior.observedTrack.filter(p=>p.observedAt >= now-HOUR)} : null;
  }
  const latest = new Map();
  for (const p of [...(prior?.observedTrack || []),...(fresh.observedTrack || []),sample(fresh)]) {
    if (p.observedAt >= now-HOUR && p.observedAt <= fresh.observedAt) latest.set(p.observedAt,p);
  }
  const lastContactAt = Math.max(prior?.lastContactAt || 0,fresh.lastContactAt || 0) || null;
  return {...fresh,lastContactAt,observedTrack:[...latest.values()].sort((a,b)=>a.observedAt-b.observedAt).slice(-120)};
}

export function atSample(contact, index) {
  const point = contact?.observedTrack?.[index];
  if (!point) return contact;
  return {...contact,...point,observedTrack:contact.observedTrack.slice(0,index+1),replay:true,lastContactAt:null};
}

export function segments(points = []) {
  const lines = [];
  for (const p of points) {
    const last = lines.at(-1)?.at(-1);
    if (!last || p.observedAt-last.observedAt > GAP_MS || Math.abs(p.longitude-last.longitude)>180) lines.push([]);
    lines.at(-1).push(p);
  }
  return lines;
}

export function speedInKnots(record) {
  const meta = record.providerMetadata?.public || record.providerMetadata;
  const unit = meta?.sogUnit || meta?.speedUnit || (record.providerId === 'opensky' ? 'm/s' : null);
  if (!Number.isFinite(record.speed) || record.speed < 0 || !['m/s','knots','kn'].includes(unit)) return null;
  return unit === 'm/s' ? record.speed / (1852/3600) : record.speed;
}

// One color per observed leg, using the speed reported at its endpoint.
// Each scale is local to the selected track. Gray means no reported speed.
export function speedScale(record) {
  const read = point => speedInKnots({...record,speed:point.speed});
  const values = (record.observedTrack || []).map(read).filter(Number.isFinite);
  const min = values.length ? Math.min(...values) : null;
  const max = values.length ? Math.max(...values) : null;
  const colors = ['#60ddff','#5ea3ff','#9e88ff','#ea77c9','#ff7770'];
  function color(point) {
    const value = read(point);
    if (value === null || min === null) return '#adb9c5';
    return colors[Math.round((value-min)/(max-min || 1)*(colors.length-1))];
  }
  return {min,max,colors,color};
}

export function speedLabel(record) {
  const knots = speedInKnots(record);
  if (knots === null) return 'Unknown';
  return (knots > 0 && knots < 0.05 ? '<0.1' : String(Number(knots.toFixed(1)))) + ' kn';
}

// Why there are no positions, when it is not a matter of waiting for a source.
export const NO_TRACKING_HERE = 'Aircraft and vessel positions are not available on this copy of the site.';
export const TRACKING_FAILED = 'Tracking service unavailable';

export function trackingSummary(status,objects,tracking,problem = '') {
  if (problem === NO_TRACKING_HERE) return problem;
  const groups = [['aircraft','aircraft',['adsb-lol','opensky']],['vessels','vessel',['digitraffic-ais','aishub','global-fishing-watch']]];
  return groups.filter(([flag])=>tracking[flag]).map(([,type,ids])=>{
    const rows = ids.filter(id=>status[id]);
    const count = objects.filter(o=>o.objectType===type).length;
    const coverage = rows.map(key=>key+' '+String(status[key].status || (status[key].ok?'reporting':'unknown')).replaceAll('-',' ')).join(' · ');
    const label = type === 'aircraft' ? 'aircraft' : 'vessel'+(count===1?'':'s');
    return (rows.some(key=>status[key].ok) ? count+' '+label+' in view' : label+' coverage unknown')+' · '+(coverage||problem||'Awaiting source');
  }).join('. ');
}
