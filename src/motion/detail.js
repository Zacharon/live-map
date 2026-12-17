// Contact detail. Only what the position feed itself carries is shown.
//
// Third-party lookups were reviewed on 2026-12-16 and are off:
// - adsbdb (api.adsbdb.com): code is MIT but the data terms are unclear;
//   aircraft data is credited to PlaneBase with no stated reuse terms, route
//   data "may not be copied, published, or incorporated into other databases"
//   without permission, and it returns registered owners. Off until the data
//   terms are clear.
// - hexdb.io: free tier only for projects that are not public-facing; a public
//   site needs a paid plan. Off (no paid services).
// - Vessel detail by MMSI/IMO: no free, keyless source with clear terms found.
// Owner and operator names are never shown, from any source.

import {plainText} from './text.js';

export const DETAIL_SOURCES = Object.freeze([
  {name: 'adsbdb', status: 'off', reason: 'Data terms unclear (PlaneBase aircraft data, route data not to be republished); returns owner names'},
  {name: 'hexdb.io', status: 'off', reason: 'Free tier excludes public-facing sites; paid plan needed'},
  {name: 'Vessel registries', status: 'off', reason: 'No free source with clear terms found'},
]);

const OWNER_KEYS = /owner|operator|registrant|lessee|company/i;

function text(value, max = 80) {
  return value == null || value === '' ? null : plainText(value, max) || null;
}

/** Rows of [label, value] from the feed record. Unknown values are left out, owners never shown. */
export function contactDetailRows(object) {
  if (!object) return [];
  const ids = object.identifiers || {};
  const meta = object.providerMetadata?.public || object.providerMetadata || {};
  const rows = [
    ['Type', object.objectType === 'vessel' ? 'Vessel' : object.objectType === 'satellite' ? 'Satellite (estimate from elements)' : 'Aircraft'],
    ['Callsign', text(ids.callsign)],
    ['ICAO 24-bit address', text(ids.icao24)],
    ['MMSI', text(ids.mmsi)],
    ['NORAD number', text(ids.norad)],
    ['Status', text(object.status)],
    ['Position method', text(meta.positionMethod)],
    ['Source', text(object.sourceName)],
    ['Licence', text(meta.licenseId)],
    ['Coverage', text(meta.coverage, 120)],
  ];
  return rows.filter(([label, value]) => value != null && !OWNER_KEYS.test(label));
}
