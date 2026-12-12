import assert from 'node:assert/strict';
import { test } from 'node:test';
import { numericChange } from '../src/data/providers/finance-records.js';
import { normalizeFredObservation } from '../src/data/providers/fred.js';
import { fetchEiaEvents, normalizeEiaRecord } from '../src/data/providers/eia.js';
import { EIA_DATASETS } from '../src/data/providers/finance-commodity-config.js';

const current = { period:'2026-12-04', series:'WCESTUS1', value:'470000', units:'MBBL' };
const prior = { ...current, period:'2026-11-27', value:'450000' };
const series = { id:'FEDFUNDS', materialChange:0.25 };
const fred = (value, previous) => normalizeFredObservation(series, { date:current.period, value }, { date:prior.period, value:previous });

test('missing values never turn into zero or trigger threshold events', () => {
  for (const gap of [null, undefined, '.', '', '  ', false, NaN]) {
    for (const pair of [[gap,'5'],['5',gap]]) {
      assert.deepEqual(numericChange(...pair), {change:null, changePercent:null});
      const result = fred(...pair);
      assert.equal(result.event, null);
      assert.equal(result.observation.change, null);
      assert.equal(result.observation.changePercent, null);
    }
    const eia = normalizeEiaRecord(EIA_DATASETS[0], {...current,value:gap}, prior);
    assert.equal(eia.observation.value,null);
    assert.equal(eia.event,null);
  }
  assert.deepEqual(numericChange('0','5'),{change:-5,changePercent:-100});
  assert.deepEqual(numericChange(5,0),{change:5,changePercent:null});
  assert.ok(fred('0','5').event);
});

test('different EIA series, units and unordered periods cannot establish a change', () => {
  for (const override of [{series:'OTHER'}, {units:'BBL'}, {period:current.period}, {period:'2026-12-11'}]) {
    const result = normalizeEiaRecord(EIA_DATASETS[0],current,{...prior,...override});
    assert.equal(result.observation.previousValue,null);
    assert.equal(result.event,null);
  }
  assert.ok(normalizeEiaRecord(EIA_DATASETS[0],current,prior).event);
});

const load = (dataset, data, check) => fetchEiaEvents({
  now:Date.UTC(2026,11,12), env:{EIA_API_KEY:'fixture'}, eiaDatasets:[dataset],
  fetchJson:async url => {
    const params = new URL(url).searchParams;
    check?.(params);
    return {response:{data}};
  },
});

test('EIA requests one series, verifies returned identifiers and prevents unrelated fallback', async () => {
  for (const dataset of EIA_DATASETS.slice(0,3)) {
    const result = await load(dataset,[{...current,series:dataset.seriesId},{...prior,series:'OTHER'}], params => {
      assert.equal(params.get('facets[series][]'),dataset.seriesId);
      assert.equal(params.get('sort[0][column]'),'period');
      assert.equal(params.get('sort[0][direction]'),'desc');
    });
    assert.equal(result.observations.length,1);
    assert.equal(result.observations[0].previousValue,null);
    assert.equal(result.events.length,0);
    const unrelated = await load(dataset,[{...current,series:'OTHER'}]);
    assert.equal(unrelated.observations.length,0);
    assert.equal(unrelated.rejected.length,1);
    const anonymous = await load(dataset,[{period:current.period,value:'470000'}, {period:prior.period,value:'400000'}]);
    assert.equal(anonymous.observations.length,0);
    assert.equal(anonymous.events.length,0);
  }
});

test('daily electricity matches the configured area, measurement and timezone together', async () => {
  const dataset = EIA_DATASETS.find(item=>item.id==='electricity-generation');
  const record = { period:current.period, value:'3000', respondent:'US48', type:'NG', timezone:'Eastern' };
  const result = await load(dataset,[record,{...record,period:prior.period,type:'D',value:'100'}], params => {
    for (const key of ['respondent','type','timezone']) assert.equal(params.get('facets['+key+'][]'),record[key]);
  });
  assert.equal(result.observations.length,1);
  assert.equal(result.observations[0].previousValue,null);
  assert.equal(result.events.length,0);
});
