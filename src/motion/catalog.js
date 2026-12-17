// Full satellite catalog: decode the /api/orbit-catalog payload, classify
// orbits, apply element-age refusal and filters, and propagate positions.
// Every position is an SGP4 estimate from dated mean elements, never an
// observation. Propagation is shared by the worker and the main-thread fallback.

import {json2satrec, propagate, gstime, eciToEcf, eciToGeodetic} from '../../vendor/satellite-js/satellite.es.js';
import {elementAge, ELEMENT_AGE} from '../map/orbit-catalog.js';

export const CATALOG_ENDPOINT = '/api/orbit-catalog';
export const ORBIT_CLASSES = Object.freeze({LEO: 'Low Earth orbit', MEO: 'Medium Earth orbit', GEO: 'Geosynchronous', HEO: 'Highly elliptical'});
const MU = 398600.4418; // km^3/s^2
const EARTH_KM = 6378.137;
const REQUIRED = ['NORAD_CAT_ID', 'OBJECT_NAME', 'EPOCH', 'MEAN_MOTION', 'ECCENTRICITY', 'INCLINATION', 'RA_OF_ASC_NODE', 'ARG_OF_PERICENTER', 'MEAN_ANOMALY', 'BSTAR', 'MEAN_MOTION_DOT', 'MEAN_MOTION_DDOT'];

/** Orbit class from mean motion (rev/day) and eccentricity. */
export function orbitClass(meanMotion, eccentricity) {
  if (!(meanMotion > 0) || !(eccentricity >= 0 && eccentricity < 1)) return null;
  const n = (meanMotion * 2 * Math.PI) / 86400;
  const a = Math.cbrt(MU / (n * n));
  const perigee = a * (1 - eccentricity) - EARTH_KM;
  const apogee = a * (1 + eccentricity) - EARTH_KM;
  if (eccentricity >= 0.25) return 'HEO';
  if (apogee < 2000) return 'LEO';
  const period = 1440 / meanMotion;
  if (Math.abs(period - 1436.1) < 30 && eccentricity < 0.05) return 'GEO';
  if (perigee >= 2000 && apogee < 35000) return 'MEO';
  return apogee >= 35000 ? 'GEO' : 'MEO';
}

/**
 * Turns one group payload into objects with age and class. Objects whose
 * elements are beyond the refusal age at `now` are counted, not kept.
 */
export function decodeGroup(payload, now = Date.now()) {
  if (!payload || !Array.isArray(payload.fields) || !Array.isArray(payload.rows)) throw new Error('Catalog response has an unexpected shape');
  const index = Object.fromEntries(payload.fields.map((key, i) => [key, i]));
  if (!REQUIRED.every((key) => Object.hasOwn(index, key))) throw new Error('Catalog response is missing orbital fields');
  const objects = [];
  let refused = 0;
  for (const row of payload.rows) {
    if (!Array.isArray(row)) continue;
    const omm = {};
    for (const key of payload.fields) omm[key] = row[index[key]];
    if (!REQUIRED.slice(3).every((key) => typeof omm[key] === 'number' && Number.isFinite(omm[key]))) continue;
    const age = elementAge(String(omm.EPOCH), now);
    if (age.state === 'refused') { refused++; continue; }
    objects.push({
      id: String(omm.NORAD_CAT_ID),
      name: String(omm.OBJECT_NAME || '').slice(0, 64),
      group: payload.group,
      orbitClass: orbitClass(omm.MEAN_MOTION, omm.ECCENTRICITY),
      ageState: age.state,
      ageDays: age.days,
      omm,
    });
  }
  return {group: payload.group, label: payload.label, retrievedAt: payload.retrievedAt, source: payload.source, excludedMilitary: payload.excludedMilitary || 0,
    rejected: payload.rejected || 0, truncated: Boolean(payload.truncated), refused, warnings: payload.warnings || [], objects};
}

/** Filters by group and orbit class; de-duplicates objects listed in several groups. */
export function filterObjects(groups, {classes = Object.keys(ORBIT_CLASSES), query = ''} = {}) {
  const wanted = new Set(classes);
  const terms = String(query).toLowerCase().split(/\s+/).filter(Boolean).slice(0, 4);
  const seen = new Set();
  const out = [];
  for (const group of groups) {
    for (const object of group.objects) {
      if (seen.has(object.id) || !wanted.has(object.orbitClass)) continue;
      if (terms.length && !terms.every((t) => `${object.name.toLowerCase()} ${object.id}`.includes(t))) continue;
      seen.add(object.id);
      out.push(object);
    }
  }
  return out;
}

export function ageSummary(objects) {
  const counts = {fresh: 0, dated: 0, stale: 0};
  for (const o of objects) counts[o.ageState] = (counts[o.ageState] || 0) + 1;
  return `${counts.fresh} fresh, ${counts.dated} dated, ${counts.stale} stale elements · older than ${ELEMENT_AGE.maxDays} days refused`;
}

/** Builds SGP4 records once; failures become null and are skipped later. */
export function buildSatrecs(omms) {
  return omms.map((omm) => {
    try { return json2satrec(omm); } catch { return null; }
  });
}

/**
 * Propagates records [start, end) to `ms` and writes Earth-fixed metres into
 * `out` (x, y, z per object). Failed solutions write NaN so the caller hides
 * that point instead of drawing a guess.
 */
export function propagateSlice(satrecs, ms, start, end, out) {
  const date = new Date(ms);
  const gmst = gstime(date);
  for (let i = start; i < end; i++) {
    const rec = satrecs[i];
    let ok = false;
    if (rec) {
      try {
        const position = propagate(rec, date)?.position;
        if (position && Number.isFinite(position.x)) {
          const ecf = eciToEcf(position, gmst);
          const r = Math.hypot(ecf.x, ecf.y, ecf.z);
          if (r > EARTH_KM && r < 500000) {
            out[i * 3] = ecf.x * 1000; out[i * 3 + 1] = ecf.y * 1000; out[i * 3 + 2] = ecf.z * 1000;
            ok = true;
          }
        }
      } catch {
        ok = false;
      }
    }
    if (!ok) { out[i * 3] = NaN; out[i * 3 + 1] = NaN; out[i * 3 + 2] = NaN; }
  }
  return out;
}

/** Geodetic (WGS84) estimate for one object, for the cockpit and the detail line. */
export function geodeticEstimate(satrec, ms) {
  const date = new Date(ms);
  const position = propagate(satrec, date)?.position;
  if (!position || !Number.isFinite(position.x)) return null;
  const g = eciToGeodetic(position, gstime(date));
  if (![g.latitude, g.longitude, g.height].every(Number.isFinite) || g.height < 0) return null;
  return {latitude: g.latitude * 180 / Math.PI, longitude: g.longitude * 180 / Math.PI, altitude: g.height * 1000, observedAt: ms};
}

export async function fetchGroup(fetchJson, group, {signal} = {}) {
  const url = `${CATALOG_ENDPOINT}?group=${encodeURIComponent(group)}`;
  const payload = await fetchJson(url, {signal});
  if (payload?.error) throw new Error(payload.message || 'Catalog unavailable');
  return payload;
}
