import { createLinkedSignal } from "./fetch-timeout.js";

// Fixed-host, bounded public read shared by the optional tracking/current-storm adapters.
const hosts={'digitraffic-ais':'meri.digitraffic.fi','adsb-lol':'api.adsb.lol','nhc-current-storms':'www.nhc.noaa.gov'};
const cache=new Map(),pending=new Map(),lastAttempt=new Map();
const waits=new Map();
const aircraftAttempts=[];
function reserveRead(providerId,now){
  if(now<(waits.get(providerId)||0))throw Error("Provider retry budget paused");
  if(providerId!=="adsb-lol")return;
  // Leave headroom below 500 anonymous requests. Count failed requests too.
  while(aircraftAttempts.length && aircraftAttempts[0]<=now-86400000) aircraftAttempts.shift();
  if(aircraftAttempts.length>=450)throw Error("Daily aircraft request budget exhausted");
  aircraftAttempts.push(now);
}
export function viewportCircle(bbox) {
  if (!bbox) return null;
  const { south, west, north, east } = bbox;
  if (![south, west, north, east].every(Number.isFinite) || south >= north ||
      south < -90 || north > 90 || Math.abs(west) > 180 || Math.abs(east) > 180 ||
      Boolean(bbox.antimeridian) !== (east < west)) return null;
  // Unwrap the short crossing once. Neither the credit budget nor the provider
  // receives a second query for the opposite side of the date line.
  const width = east - west + (east < west ? 360 : 0);
  if (width <= 0 || width >= 360 || width * (north - south) > 400) return null;
  const latitude = (south + north) / 2;
  const mid = west + width / 2;
  const longitude = mid > 180 ? mid - 360 : mid;
  const rad = Math.PI / 180;
  // Use the farthest pair of corners (towards the equator).
  const edge = latitude >= 0 ? south : north;
  const a = Math.sin((north - south) * rad / 4) ** 2 +
    Math.cos(latitude * rad) * Math.cos(edge * rad) * Math.sin(width * rad / 4) ** 2;
  const radiusKm = Math.ceil(12742 * Math.asin(Math.sqrt(Math.min(1, a))) * 10) / 10;
  return { latitude, longitude, radiusKm };
}
export function withinBbox({latitude, longitude}, bbox) {
  return latitude >= bbox.south && latitude <= bbox.north && (bbox.antimeridian
    ? longitude >= bbox.west || longitude <= bbox.east
    : longitude >= bbox.west && longitude <= bbox.east);
}
export async function fetchBoundedPublicJson(url,{providerId,fetchImpl=fetch,now=Date.now(),cacheMs=60000,maxBytes=2*1024*1024,signal}={}) {
  const target=new URL(url);
  if(target.protocol!=='https:'||target.hostname!==hosts[providerId]||target.username||target.password)throw Error('Unsupported provider URL');
  const key=target.href,cached=cache.get(key);
  if(cached&&now-cached.fetchedAt>=0&&now-cached.fetchedAt<cacheMs)return {...cached,cached:true};
  if(pending.has(key))return pending.get(key);
  if(lastAttempt.has(providerId)&&now-lastAttempt.get(providerId)<60000)throw Error('Local provider request budget exhausted');
  reserveRead(providerId,now);
  lastAttempt.set(providerId,now);
  const work=(async()=>{
    const linked=createLinkedSignal(signal,12000);
    try {
    const response=await fetchImpl(target,{redirect:'error',signal:linked.signal,headers:{accept:'application/json','accept-encoding':'gzip','Digitraffic-User':'LiveMap/LocalReview','user-agent':'LiveMap/LocalReview'}});
    if(!response.ok){
      if(response.status===429 || response.status===503){
        const retry=response.headers.get("retry-after");
        const at=retry && Number.isFinite(Number(retry)) ? now+Number(retry)*1000 : Date.parse(retry);
        waits.set(providerId,Math.max(now+60000,Number.isFinite(at)?at:now+300000));
      }
      await response.body?.cancel();
      throw Error("Provider HTTP "+response.status);
    }
    if(Number(response.headers.get('content-length'))>maxBytes)throw Error('Provider response exceeds byte limit');
    const reader=response.body.getReader();let size=0;const chunks=[];
    try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>maxBytes){await reader.cancel();throw Error('Provider response exceeds byte limit');}chunks.push(value);}}finally{reader.releaseLock();}
    const bytes=new Uint8Array(size);let at=0;for(const c of chunks){bytes.set(c,at);at+=c.byteLength;}
    const result={data:JSON.parse(new TextDecoder().decode(bytes)),fetchedAt:now,cached:false};
    cache.set(key,result);while(cache.size>128)cache.delete(cache.keys().next().value);return result;
    } finally { linked.clear(); }
  })().finally(()=>pending.delete(key));pending.set(key,work);return work;
}
