// All Lane B overlay packs, in catalogue order. Pass PACKS to the overlay engine: it takes an array of packs.
// Importing this file loads no data; each layer fetches its snapshot only when it is turned on.
import ENERGY_PACK from './energy.js';
import TRANSPORT_PACK from './transport.js';
import DIGITAL_PACK from './digital.js';
import SECURITY_PACK from './security.js';
import EARTH_PACK from './earth.js';
import LIVE_PACK from './live.js';

export const PACKS = Object.freeze([ENERGY_PACK, TRANSPORT_PACK, DIGITAL_PACK, SECURITY_PACK, EARTH_PACK, LIVE_PACK]);
export { ENERGY_PACK, TRANSPORT_PACK, DIGITAL_PACK, SECURITY_PACK, EARTH_PACK, LIVE_PACK };
export default PACKS;
