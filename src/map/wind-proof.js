// Synthetic mathematical field; never imported into the ordinary data path.
export function windVector(lat, lon) { return { u: 12 * Math.cos(lat*Math.PI/180), v: 5 * Math.sin(lon*Math.PI/90) }; }
