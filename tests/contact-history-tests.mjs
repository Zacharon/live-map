import assert from 'node:assert/strict';
import { contactState, atSample, NO_TRACKING_HERE, segments, speedLabel, TRACKING_FAILED, trackingSummary } from '../src/moving-objects/contact-history.js';
import { renderContactDetail } from '../src/map/contact-roster.js';
import { selectMovingObjects } from '../src/map/attention-policy.js';
const now = Date.UTC(2026, 11, 12, 14, 0);
const fix = {id:'vessel:1', providerId:'digitraffic-ais', objectType:'vessel', latitude:60, longitude:25, observedAt:now, speed:12, providerMetadata:{sogUnit:'knots'}};
const stopped = {...fix, speed:0, observedAt:now+120000,lastContactAt:now+240000};
const selection = selectMovingObjects([fix, stopped], {vessels:true, now:now+240000, bbox:{north:61,south:59,east:26,west:24}});
const active = contactState(null, selection, fix.id, now+240000);
assert.equal(atSample(active,0).speed,12);
assert.equal(speedLabel(active),'0 kn');
assert.equal(speedLabel({...active,speed:null}),'Unknown');
const lost = contactState(active, [], fix.id, now+300000, 'Source unavailable');
assert.equal(lost.observedAt, stopped.observedAt);
assert.equal(lost.lastContactAt, stopped.lastContactAt);
assert.equal(lost.stale,true);
assert.equal(lost.gap,'Source unavailable');
assert.equal(contactState(lost,[fix],fix.id,now+300000).observedAt,stopped.observedAt);
assert.equal(contactState(lost,[],null,now),null);
assert.equal(contactState(lost,[],fix.id,now+4000000),null);
assert.equal(contactState(lost,[{...stopped,providerId:'other'}],fix.id,now+300000).providerId,fix.providerId);
const back = contactState(lost,[{...fix,observedAt:now+1200000}],fix.id,now+1200000);
assert.equal(back.gap,undefined);
assert.deepEqual(segments(back.observedTrack).map(s=>s.length),[2,1]);
assert.equal(segments([fix,{...stopped,longitude:-170}]).length,2);
assert.match(trackingSummary({'digitraffic-ais':{ok:true}},selection,{vessels:true}),/1 vessel/);
// "Awaiting source" only while an answer can still come.
assert.match(trackingSummary({},[],{aircraft:true,vessels:true}),/aircraft coverage unknown · Awaiting source\. vessels coverage unknown · Awaiting source/);
assert.equal(trackingSummary({},[],{aircraft:true},TRACKING_FAILED),'aircraft coverage unknown · Tracking service unavailable');
assert.equal(trackingSummary({},[],{aircraft:true,vessels:true},NO_TRACKING_HERE),NO_TRACKING_HERE);
// The legend sits above the replay buttons, so it must be there at every sample or they move under the pointer.
const slowStart = {...active,observedTrack:[{...fix,speed:null},fix,stopped]};
for (const [index,range] of [[0,['Unknown','Unknown']],[1,['12.0','12.0']],[2,['0.0','12.0']]]) {
  const legend = renderContactDetail(atSample(slowStart,index),slowStart,index,true).match(/class="track-scale">.*?<span>(.*?)<\/span><span>(.*?)<\/span>/);
  assert.deepEqual(legend?.slice(1),range,`legend at sample ${index}`);
}
assert.doesNotMatch(renderContactDetail(fix),/track-scale/,'one sample has no track and no legend');
console.log('Contact history, gaps, replay, units and provider visibility passed.');
