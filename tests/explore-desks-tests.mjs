import test from 'node:test';
import assert from 'node:assert/strict';
import {readCloses} from '../src/dashboards/closing-prices.js';
import {renderFinanceDashboard} from '../src/dashboards/finance-dashboard.js';

test('daily closes separate venues and currencies and reject ambiguous rows',()=>{
  const csv='date,symbol,venue,currency,close\n';
  const row='2024-01-01,AAA,XNYS,USD,50';
  const series=readCloses(csv+'2024-01-03,AAA,XNYS,USD,50\n'+row+'\n2024-01-01,AAA,XTSX,CAD,65');
  assert.equal(series.size,2);
  const data=series.get('AAA · XNYS · USD');
  assert.equal(data[0].date,'2024-01-01');
  for(const bad of [row+'\n'+row,row.replace('01-01','02-31'),row.replace('AAA','<img>'),row.replace('50','NaN'),row+',0']) assert.throws(()=>readCloses(csv+bad));
});

test('market reports are source-linked without invented quotes or unsafe markup',()=>{
  const result=renderFinanceDashboard({events:[{domain:'finance-markets',title:'<script>',sourceUrl:'javascript:alert(1)'}]});
  assert.doesNotMatch(result,/<script>|javascript:|fixture/i);
  assert.match(result,/&lt;script&gt;/);
  assert.match(renderFinanceDashboard({}),/No financial reports/);
});
