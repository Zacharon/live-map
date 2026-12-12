import test from 'node:test';
import assert from 'node:assert/strict';
import {localScope} from '../src/ui/local-scope.js';

const seattle = {west:-122.75,east:-122,south:47,north:48};
const chicago = {west:-88,east:-87,south:41,north:42};
const events = [
  {id:'a',lat:47.61,lon:-122.3},
  {id:'b',lat:41.88,lon:-87.62},
  {id:'c',geographic:false,lat:47.61,lon:-122.3},
  {id:'d',lat:null,lon:null},
];

test('Local includes only mapped reports inside the camera, even with unfiltered input',()=>{
  assert.deepEqual(localScope('seattle',seattle,events),{city:'seattle',events:[events[0]]});
  assert.deepEqual(localScope('chicago',chicago,events),{city:'chicago',events:[events[1]]});
  assert.deepEqual(localScope('here',chicago,events),{city:'here',events:[events[1]]});
});

test('panning away drops the selected city and a missing camera never shows worldwide results',()=>{
  assert.deepEqual(localScope('seattle',chicago,events),{city:'here',events:[events[1]]});
  assert.deepEqual(localScope('chicago',null,events),{city:null,events:[]});
  assert.deepEqual(localScope(null,seattle,events),{city:null,events:[]});
  assert.deepEqual(localScope('toString',seattle,events),{city:'here',events:[events[0]]});
});
