// SGP4 ground tracks from mean orbital elements. Every point is an estimate
// computed from elements, never an observed position.
import {twoline2satrec, json2satrec, propagate, eciToGeodetic, gstime, degreesLat, degreesLong} from '../../vendor/satellite-js/satellite.es.js';
import {readElementText, validateOmm, elementAge, epochMs} from './orbit-catalog.js';

export const TRACK_STEPS = 91;
export const TRACK_STEP_MS = 60000;

// Fixed example from satellite.js documentation. Only propagate near the element epoch.
export const HISTORICAL_ISS = Object.freeze({
  line1: '1 25544U 98067A   19156.50900463  .00003075  00000-0  59442-4 0  9992',
  line2: '2 25544  51.6433  59.2583 0008217  16.4489 347.6017 15.51174618173442',
});

export function historicalStation() {
  return twoline2satrec(HISTORICAL_ISS.line1, HISTORICAL_ISS.line2);
}

export function satEpochMs(sat) {
  return Math.round((sat.jdsatepoch - 2440587.5) * 86400000);
}

// 91 one-minute samples centred on centerMs (default: the element epoch).
export function groundTrack(sat, centerMs = satEpochMs(sat)) {
  if (!Number.isFinite(centerMs)) throw new Error('Invalid orbital time');
  const half = (TRACK_STEPS - 1) / 2;
  return Array.from({length: TRACK_STEPS}, (_, i) => {
    const date = new Date(centerMs + (i - half) * TRACK_STEP_MS);
    return positionAt(sat,date);
  });
}

function positionAt(sat,date) {
  const position = propagate(sat, date)?.position;
  if (!position) throw new Error('No orbital solution');
  const point = eciToGeodetic(position, gstime(date));
  const latitude = degreesLat(point.latitude);
  const longitude = degreesLong(point.longitude);
  if (![latitude, longitude, point.height].every(Number.isFinite) || point.height < 0) throw new Error('Invalid position');
  return {latitude, longitude, altitude: point.height * 1000, observedAt: date.getTime()};
}

// Only the validated civil snapshot is eligible for a fleet view. A bad
// solution or an out-of-range epoch cannot remove the other estimates.
export function catalogPositions(rows, instant, skipId) {
  if (!Number.isFinite(instant)) return [];
  const date = new Date(instant);
  const fixes = [];
  for (const row of rows) {
    if (String(row.NORAD_CAT_ID) === String(skipId)) continue;
    try {
      const age = elementAge(row.EPOCH,instant).state;
      if (age === 'refused') continue;
      const sat = json2satrec(validateOmm(row));
      fixes.push({...positionAt(sat,date),age,id:String(row.NORAD_CAT_ID),name:row.OBJECT_NAME});
    } catch {
      // Keep a failed object out of the position set.
    }
  }
  return fixes;
}

// Local OMM JSON or CSV, bounded and validated row by row.
export function importElements(text) {
  return readElementText(text);
}

// Track for one OMM row, or the historical ISS example when row is empty.
// Refuses orbital times beyond the element-age limit instead of drawing them.
export function solveTrack(row, centerMs) {
  if (!row) {
    const sat = historicalStation();
    const epoch = satEpochMs(sat);
    const center = centerMs ?? epoch;
    if (elementAge(new Date(epoch).toISOString(), center).state === 'refused') throw new Error('Elements too old for this time');
    return groundTrack(sat, center);
  }
  const clean = validateOmm(row);
  const center = centerMs ?? epochMs(clean.EPOCH);
  if (elementAge(clean.EPOCH, center).state === 'refused') throw new Error('Elements too old for this time');
  return groundTrack(json2satrec(clean), center);
}
