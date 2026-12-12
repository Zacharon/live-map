import test from 'node:test';
import assert from 'node:assert/strict';
import {importElements,solveTrack} from '../src/map/orbit.js';
import {readCloses,priceChart} from '../src/dashboards/closing-prices.js';
import {renderFinanceDashboard} from '../src/dashboards/finance-dashboard.js';

test('ISS example stays anchored to its historical epoch, with finite ground positions',()=>{
  const points=solveTrack();
  assert.equal(points.length,91);
  assert.equal(new Date(points[45].observedAt).toISOString().slice(0,10),'2019-06-05');
  assert.ok(points.every(p=>Math.abs(p.latitude)<52&&Math.abs(p.longitude)<=180&&p.altitude>370000&&p.altitude<440000));
  assert.equal(points.at(-1).observedAt-points[0].observedAt,5400000);
});

test('local OMM import bounds object count, validates numbers and propagates at epoch',()=>{
  const row={NORAD_CAT_ID:123,EPOCH:'2025-01-01T00:00:00Z',MEAN_MOTION:15.5,ECCENTRICITY:.0008,INCLINATION:51,RA_OF_ASC_NODE:59,ARG_OF_PERICENTER:16,MEAN_ANOMALY:347,BSTAR:0,MEAN_MOTION_DOT:0,MEAN_MOTION_DDOT:0};
  const [parsed]=importElements(JSON.stringify(row));
  assert.ok(Math.abs(solveTrack(parsed)[45].observedAt-Date.UTC(2025,0,1))<100);
  for(const bad of [[],Array(101).fill(row),{...row,INCLINATION:null},{...row,ECCENTRICITY:1},{...row,EPOCH:'today'}]) assert.throws(()=>importElements(JSON.stringify(bad)));
});

test('daily closes separate venues and currencies and reject ambiguous rows',()=>{
  const csv='date,symbol,venue,currency,close\n';
  const row='2024-01-01,AAA,XNYS,USD,50';
  const series=readCloses(csv+'2024-01-03,AAA,XNYS,USD,50\n'+row+'\n2024-01-01,AAA,XTSX,CAD,65');
  assert.equal(series.size,2);
  const data=series.get('AAA · XNYS · USD');
  assert.equal(data[0].date,'2024-01-01');
  assert.doesNotMatch(priceChart(data),/NaN|Infinity/);
  for(const bad of [row+'\n'+row,row.replace('01-01','02-31'),row.replace('AAA','<img>'),row.replace('50','NaN'),row+',0']) assert.throws(()=>readCloses(csv+bad));
});

test('market reports are source-linked without invented quotes or unsafe markup',()=>{
  const result=renderFinanceDashboard({events:[{domain:'finance-markets',title:'<script>',sourceUrl:'javascript:alert(1)'}]});
  assert.doesNotMatch(result,/<script>|javascript:|fixture/i);
  assert.match(result,/&lt;script&gt;/);
  assert.match(renderFinanceDashboard({}),/No financial reports/);
});
