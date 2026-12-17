// Same-origin module worker: SGP4 propagation for the satellite catalog in
// slices, so thousands of estimates never block the page. Messages:
//   {type:'load', omms}          build records (replaces any earlier set)
//   {type:'propagate', ms, seq}  reply {type:'positions', seq, ms, buffer}
import {buildSatrecs, propagateSlice} from './catalog.js';

let satrecs = [];
self.onmessage = (event) => {
  const message = event.data || {};
  if (message.type === 'load') {
    satrecs = buildSatrecs(Array.isArray(message.omms) ? message.omms : []);
    self.postMessage({type: 'loaded', count: satrecs.length, failed: satrecs.filter((s) => !s).length});
  } else if (message.type === 'propagate' && Number.isFinite(message.ms)) {
    const out = new Float64Array(satrecs.length * 3);
    propagateSlice(satrecs, message.ms, 0, satrecs.length, out);
    self.postMessage({type: 'positions', seq: message.seq, ms: message.ms, buffer: out.buffer}, [out.buffer]);
  }
};
