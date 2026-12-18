// The traffic filter's map hook. The map renderer is shared, so this file only holds the current predicate.
// The renderer reads trafficMapPredicate() when it draws contacts and redraws on the window event
// 'live-map-traffic-filter'. Importing this file does nothing.
import {contactPredicate} from './contacts.js';

export const TRAFFIC_FILTER_EVENT = 'live-map-traffic-filter';
export const SELECT_CONTACT_EVENT = 'live-map-select-contact';
let predicate = null;

/** null shows every contact; otherwise (object) => boolean, true keeps the contact on the map. */
export function trafficMapPredicate() {
  return predicate;
}

/** Turns map hiding on with a filter, or off with null, and asks the map to redraw. */
export function setTrafficMapFilter(filter, {now, target = globalThis} = {}) {
  predicate = filter ? contactPredicate(filter, now) : null;
  if (typeof target?.dispatchEvent === 'function' && typeof globalThis.CustomEvent === 'function') {
    target.dispatchEvent(new CustomEvent(TRAFFIC_FILTER_EVENT, {detail: {active: Boolean(predicate)}}));
  }
  return Boolean(predicate);
}
