// Fixed example from satellite.js documentation. Only propagate near the element epoch.
import {twoline2satrec, json2satrec, propagate, eciToGeodetic, gstime, degreesLat, degreesLong} from '../../vendor/satellite-js/satellite.es.js';

export function historicalStation() {
  return twoline2satrec(
    '1 25544U 98067A   19156.50900463  .00003075  00000-0  59442-4 0  9992',
    '2 25544  51.6433  59.2583 0008217  16.4489 347.6017 15.51174618173442'
  );
}

export function groundTrack(sat) {
  const epoch = Math.round((sat.jdsatepoch-2440587.5)*86400000);
  return Array.from({length:91},(_,i)=>{
    const date = new Date(epoch+(i-45)*60000);
    const position = propagate(sat,date)?.position;
    if (!position) throw new Error('No orbital solution');
    const point = eciToGeodetic(position,gstime(date));
    const latitude = degreesLat(point.latitude);
    const longitude = degreesLong(point.longitude);
    if (![latitude,longitude,point.height].every(Number.isFinite) || point.height<0) throw new Error('Invalid position');
    return {latitude,longitude,altitude:point.height*1000,observedAt:date.getTime()};
  });
}

export function importElements(text) {
  const raw = JSON.parse(text);
  const list = Array.isArray(raw) ? raw : [raw];
  if (!list.length || list.length>100) throw new Error('Choose 1–100 objects');
  return list.map(row=>{
    const fields = ['MEAN_MOTION','ECCENTRICITY','INCLINATION','RA_OF_ASC_NODE','ARG_OF_PERICENTER','MEAN_ANOMALY','BSTAR','MEAN_MOTION_DOT','MEAN_MOTION_DDOT'];
    if (!row || !/^\d{1,9}$/.test(String(row.NORAD_CAT_ID)) || typeof row.EPOCH!=='string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z?$/.test(row.EPOCH) ||
      !Number.isFinite(Date.parse(row.EPOCH.replace(/Z$/,'')+'Z')) ||
      !fields.every(k=>typeof row[k]==='number' && Number.isFinite(row[k])) ||
      row.MEAN_MOTION<=0 || row.MEAN_MOTION>18 || row.ECCENTRICITY<0 || row.ECCENTRICITY>=1 ||
      row.INCLINATION<0 || row.INCLINATION>180) throw new Error('Invalid OMM fields');
    return {...row,EPOCH:row.EPOCH.replace(/Z$/,'')};
  });
}

export function solveTrack(row) {
  return groundTrack(row ? json2satrec(row) : historicalStation());
}
