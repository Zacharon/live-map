import test from 'node:test';
import assert from 'node:assert/strict';
import {speedScale} from '../src/moving-objects/contact-history.js';
import {placeResults} from '../src/map/context-geography.js';
import {activity, periodChanges, contactPlots, rateCards, rateMatches, plot} from '../src/ui/terminal-data.js';

test('published EUR rates preserve supplied precision and date, appear in search', () => {
  const cards = rateCards();
  assert.equal(cards.length,7);
  assert.equal(cards[0].prices.length,65);
  assert.equal(rateMatches('eur / jpy',cards)[0].payload.currency,'JPY');
  assert.equal(rateMatches('',cards).length,0);
  assert.match(rateMatches('USD',cards)[0].description,/ECB reference · \d{4}-\d{2}-\d{2}/u);
});

test('no comparison against missing prices or a zero denominator', () => {
  const sample = {currencies:['USD','JPY','CAD'],rows:[['day1',2,0,''],['day2','3.000',3,5]]};
  assert.deepEqual(rateCards(sample).map(c=>c.change),[50,null,null]);
  assert.equal(rateCards(sample)[0].display,'3.000');
  assert.equal(rateCards({...sample, rows:[]}).length,0);
});

test('time bin boundaries are inclusive, missing occurrence times stay distinct', () => {
  const data = activity([0,5,5,6,10,null].map(occurredAt=>({occurredAt})),2);
  assert.deepEqual(data.values,[3,2]);
  assert.deepEqual(data.stops,[5,10]);
  assert.equal(data.undated,1);
  assert.equal(activity([]),null);
  assert.deepEqual(activity([{occurredAt:0}]).stops,[0]);
});

test('measured zero survives, gaps break the path, time controls sample spacing', () => {
  const observedTrack = [0,5,20,25,700000].map((observedAt,i)=>({observedAt,speed:[0,1,2,null,3][i]}));
  const [speed] = contactPlots({observedTrack,providerId:'opensky'});
  assert.equal(speed[2].min,0);
  assert.equal(speed[2].max,3/(1852/3600));
  assert.equal(speed[2].runs.length,2);
  assert.deepEqual(contactPlots({observedTrack}),[]);
  assert.deepEqual(plot([{time:0,value:0},{time:1,value:3},{time:4,value:3}]).runs[0][1],[25,3]);
  assert.equal(plot([{time:0,value:0},{time:100,value:1}],99).runs.length,2);
  assert.equal(plot([{time:0,value:null}]),null);
});

test('market matrix uses publication offsets and preserves unavailable periods',()=>{
  assert.deepEqual(periodChanges([8,null,2,4],[1,2,3,4]),[100,null,-50,null]);
});

test('place lookup prioritizes exact names and preserves latitude and longitude',()=>{
  const cities = [[10,25,'Parisville','A'],[2,48,'Paris','B']];
  assert.deepEqual(placeResults(cities,' paris ')[0].payload,{action:'city',latitude:48,longitude:2});
  assert.deepEqual(placeResults(cities,''),[]);
});

test('track color is relative to the selected observations and gray for unknown speed',()=>{
  const observedTrack = [0,null,10].map(speed=>({speed}));
  const scale = speedScale({observedTrack,providerMetadata:{sogUnit:'knots'}});
  assert.equal(scale.color(observedTrack[0]),scale.colors[0]);
  assert.equal(scale.color(observedTrack[2]),scale.colors.at(-1));
  assert.equal(scale.color(observedTrack[1]),'#adb9c5');
  assert.equal(speedScale({observedTrack}).min,null);
});
