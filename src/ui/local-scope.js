import {inViewport} from '../map/attention-policy.js';

export const cityCenters = Object.freeze({
  seattle: {lat:47.606, lon:-122.332},
  chicago: {lat:41.88, lon:-87.63},
});

export function mappedInArea(event, box) {
  return Boolean(box && event.geographic !== false && inViewport(event.lat,event.lon,box));
}

// A city button chooses a reference point. The map still filters by viewport,
// not by a municipal boundary. Panning away must retire city-specific totals.
export function localScope(selection, box, reports) {
  if (!selection || !box) return {city:null,events:[]};
  const center = Object.hasOwn(cityCenters,selection) ? cityCenters[selection] : null;
  const city = center && inViewport(center.lat,center.lon,box) ? selection : 'here';
  return {city,events:reports.filter(report=>mappedInArea(report,box))};
}
