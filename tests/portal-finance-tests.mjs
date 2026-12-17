import test from 'node:test';
import assert from 'node:assert/strict';
import {readCloses,priceChart} from '../src/dashboards/closing-prices.js';
import {watchlistRows,sortRows,nextSort,renderWatchlist} from '../src/dashboards/finance-watchlist.js';
import {ECB_SNAPSHOT,ecbSeries} from '../src/dashboards/ecb-reference-rates.js';
import {financialReports,filterReports,reportSources,renderReportList,renderSourceStatus,renderSeriesObservations} from '../src/dashboards/finance-reports.js';
import {createMarkets,renderFinanceDashboard} from '../src/dashboards/finance-dashboard.js';
import {normalizeSecFiling} from '../src/data/providers/sec-edgar.js';
import {normalizeEiaRecord} from '../src/data/providers/eia.js';
import {EIA_DATASETS} from '../src/data/providers/finance-commodity-config.js';
import {toLegacyEvent} from '../src/events/normalized-event.js';
import {normalizeEvent} from '../src/events/event-normalizer.js';

const HEADER='date,symbol,venue,currency,close\n';
const CSV=HEADER+[
  '2024-01-01,AAA,XNYS,USD,10','2024-01-02,AAA,XNYS,USD,12',
  '2024-01-01,BBB,XTSE,CAD,0.3','2024-01-05,BBB,XTSE,CAD,0.1',
  '2024-01-03,NEW,XNAS,USD,5',
  '2024-01-01,FLAT,XNAS,USD,7','2024-01-02,FLAT,XNAS,USD,7',
].join('\n');

// The same route a live record takes from an adapter to the browser.
const asBrowserEvent=(event)=>normalizeEvent(toLegacyEvent(event));
const filing=()=>asBrowserEvent(normalizeSecFiling(
  {accessionNumber:'0000320193-26-000001',form:'8-K',items:'5.02',filingDate:'2026-12-01',primaryDocument:'a.htm'},
  {cik:'0000320193',companyName:'Example Issuer',tickerSymbols:['EXM']}).event);
const inventory=()=>asBrowserEvent(normalizeEiaRecord(EIA_DATASETS[0],
  {period:'2026-12-04',value:'100000',series:'WCESTUS1'},{period:'2026-11-27',value:'90000',series:'WCESTUS1'}).event);

test('watchlist changes use the previous close and leave missing history unknown',()=>{
  const rows=Object.fromEntries(watchlistRows(readCloses(CSV)).map(row=>[row.symbol,row]));
  assert.deepEqual([rows.AAA.change,rows.AAA.percent,rows.AAA.previousDate],[2,20,'2024-01-01']);
  assert.equal(rows.BBB.change,-0.2);
  assert.equal(rows.FLAT.change,0);
  assert.deepEqual([rows.NEW.change,rows.NEW.percent,rows.NEW.previousDate],[null,null,null]);
  const html=renderWatchlist(readCloses(CSV),{removable:true,caption:'Your imported watchlist'});
  assert.match(html,/Unknown/);
  assert.match(html,/vs 2024-01-01/);
  assert.match(html,/data-mkt-remove="NEW · XNAS · USD"/);
  assert.doesNotMatch(html,/NaN|Infinity|undefined|<a /);
});

test('watchlist sorting keeps unknown changes last in both directions',()=>{
  const rows=watchlistRows(readCloses(CSV));
  const order=(by,direction)=>sortRows(rows,{by,direction}).map(row=>row.symbol);
  assert.deepEqual(order('percent',1),['BBB','FLAT','AAA','NEW']);
  assert.deepEqual(order('percent',-1),['AAA','FLAT','BBB','NEW']);
  assert.deepEqual(order('symbol',1),['AAA','BBB','FLAT','NEW']);
  assert.equal(order('date',-1)[0],'BBB');
  assert.deepEqual(nextSort({},'symbol'),{by:'symbol',direction:-1});
  assert.deepEqual(nextSort({},'percent'),{by:'percent',direction:-1});
  assert.deepEqual(nextSort({by:'percent',direction:-1},'percent'),{by:'percent',direction:1});
});

test('the ECB snapshot is dated, attributed and complete',()=>{
  const series=ecbSeries();
  assert.equal(series.size,ECB_SNAPSHOT.currencies.length);
  for (const points of series.values()) {
    assert.equal(points.length,ECB_SNAPSHOT.rows.length);
    points.forEach((point,i)=>{
      assert.match(point.date,/^\d{4}-\d\d-\d\d$/);
      assert.ok(point.date<=ECB_SNAPSHOT.retrievedOn && (i===0 || point.date>points[i-1].date));
      assert.ok(point.close>0 && Number(point.text)===point.close);
    });
  }
  for (const url of [ECB_SNAPSHOT.fileUrl,ECB_SNAPSHOT.pageUrl,ECB_SNAPSHOT.termsUrl]) assert.match(url,/^https:\/\/www\.ecb\.europa\.eu\//);
  assert.match(priceChart(series.values().next().value,{noun:'reference rates',column:'Rate'}),/reference rates · low/);
});

test('live-shaped SEC and EIA records appear with readable dates and real identifiers',()=>{
  const events=[inventory(),filing()];
  assert.equal(events[0].sourceId,undefined);
  const reports=financialReports(events);
  assert.deepEqual(reports.map(report=>report.source),['eia','sec-edgar']);
  assert.deepEqual(reportSources(reports),[['eia','EIA'],['sec-edgar','SEC filings']]);
  const html=renderReportList(reports);
  assert.match(html,/Published 2026-12-04/);
  assert.doesNotMatch(html,/· \d{13}<\/p>/);
  assert.match(html,/CIK=320193/);
  assert.match(html,/CIK 0000320193/);
  assert.match(html,/Accession 0000320193-26-000001/);
  assert.match(html,/Tickers listed by SEC: EXM/);
  assert.doesNotMatch(html,/href="[^"]*EXM/);
  assert.doesNotMatch(renderReportList(reports,{},true),/CIK=|Accession/);
});

test('report search combines words and source, and unknown dates stay unknown',()=>{
  const reports=financialReports([filing(),inventory(),
    {domain:'finance-markets',title:'<img src=x>',sourceName:'Desk',sourceUrl:'javascript:alert(1)'},
    {domain:'conflict',title:'Not financial'}]);
  assert.equal(reports.length,3);
  assert.equal(reports.at(-1).label,'Time unknown');
  assert.deepEqual(filterReports(reports,{text:'example 8-k'}).map(r=>r.source),['sec-edgar']);
  assert.deepEqual(filterReports(reports,{text:'WCESTUS1'}).map(r=>r.source),['eia']);
  assert.equal(filterReports(reports,{text:'example',source:'eia'}).length,0);
  assert.match(renderReportList(reports,{text:'zzz'}),/No loaded reports match/);
  assert.doesNotMatch(renderReportList(reports),/<img|javascript:/);
  const many=financialReports(Array.from({length:40},(_,i)=>({domain:'finance-markets',title:'Report '+i,occurredAt:Date.UTC(2026,0,1,0,i)})));
  assert.equal(renderReportList(many).match(/<article>/g).length,25);
  assert.match(renderReportList(many,{text:'report 3'}),/Report 3</);
});

test('source status never reports more than the response says',()=>{
  const html=renderSourceStatus({
    'sec-edgar':{status:'healthy',message:'no SEC_CIKS allowlist was supplied'},
    fred:{status:'cached',stale:true,lastSuccessfulAt:'2026-12-10T08:30:00.000Z'},
  });
  assert.match(html,/SEC filings · healthy/);
  assert.match(html,/no SEC_CIKS allowlist/);
  assert.match(html,/FRED · cached · stale/);
  assert.match(html,/Last successful fetch 2026-12-10 08:30 UTC/);
  assert.match(html,/EIA · unknown/);
  assert.match(html,/fred\.stlouisfed\.org\/series\/DGS10/);
  assert.match(html,/opendata\/browser\/petroleum\/stoc\/wstk\/data/);
  assert.match(renderSourceStatus({},true),/FRED · not queried in demo/);
});

test('official series values keep gaps unknown and skip unsafe EIA comparisons',()=>{
  const fred={seriesId:'DGS10',sourceName:'Federal Reserve Economic Data (FRED)',occurredAt:'2026-12-10',value:null,previousValue:4.1};
  const eia=normalizeEiaRecord(EIA_DATASETS[0],{period:'2026-12-04',value:'100000'},{value:'90000'}).observation;
  const html=renderSeriesObservations([fred,eia,{seriesId:'x',sourceName:'Some news feed'}]);
  assert.match(html,/Official series values \(2\)/);
  assert.match(html,/Unknown/);
  assert.match(html,/Not compared/);
  assert.doesNotMatch(html,/90000/);
  assert.equal(renderSeriesObservations([]),'');
  assert.doesNotMatch(renderFinanceDashboard({demo:true,observations:[fred]}),/Official series values/);
});

// Just enough DOM for createMarkets; the browser journey covers the real one.
function fakeDialog() {
  const nodes=new Map(), inserted=[];
  const node=()=>({listeners:{},innerHTML:'',textContent:'',value:'',hidden:false,files:[],options:[],dataset:{},
    addEventListener(type,listener){this.listeners[type]=listener;},
    insertAdjacentHTML(_where,html){inserted.push(html);},
    replaceChildren(...items){this.options=items;this.value=items[0]?.value??'';},
    add(item){this.options.push(item);if(this.options.length===1)this.value=item.value;},
    querySelector(){return null;},setAttribute(){},showModal(){},
    closest(){return node();}});
  const find=(selector)=>nodes.get(selector) ?? nodes.set(selector,node()).get(selector);
  const dialog=node();
  dialog.querySelector=find;
  const list=node();
  find('[data-financial-events]').querySelector=()=>list;
  return {dialog,find,list,inserted};
}
const click=(box,dataset)=>box.listeners.click({target:{closest:()=>({dataset})}});

test('import, chart, remove and clear keep the file apart from published rates',async(context)=>{
  const {dialog,find,list,inserted}=fakeDialog();
  const strip={hidden:true,textContent:''};
  const had={document:globalThis.document,Option:globalThis.Option};
  globalThis.document={getElementById:()=>strip};
  globalThis.Option=class {constructor(text,value){this.text=text;this.value=value;}};
  context.after(()=>Object.assign(globalThis,had));
  const state={events:[filing(),inventory()],sourceStatus:{},observations:[],demo:false};
  const open=createMarkets(dialog,state);
  const watchlist=find('[data-watchlist]'), chart=find('[data-price-chart]');
  const published=find('[data-published-list]'), publishedChart=find('[data-published-chart]');
  assert.match(inserted.join(''),/Source: ECB statistics\./);
  assert.match(published.innerHTML,/EUR\/USD/);
  assert.equal(publishedChart.innerHTML,'');

  open();
  assert.match(list.innerHTML,/Example Issuer/);
  find('[data-report-search]').value='inventory';
  find('[data-report-search]').listeners.input();
  assert.doesNotMatch(list.innerHTML,/Example Issuer/);
  assert.match(find('[data-report-count]').textContent,/1 shown · 2 loaded/);

  const input=find('input');
  input.files=[{name:'mine.csv',size:CSV.length,text:async()=>CSV}];
  await input.listeners.change();
  assert.match(watchlist.innerHTML,/BBB/);
  assert.doesNotMatch(watchlist.innerHTML,/EUR\//);
  assert.doesNotMatch(published.innerHTML,/AAA/);

  click(watchlist,{mktOpen:'BBB · XTSE · CAD'});
  assert.match(chart.innerHTML,/BBB · XTSE · CAD<\/strong> · your file/);
  assert.match(strip.textContent,/BBB/);
  click(published,{mktOpen:'EUR/GBP · ECB · GBP'});
  assert.match(publishedChart.innerHTML,/Source: ECB statistics/);
  assert.match(chart.innerHTML,/BBB/);

  click(watchlist,{mktRemove:'BBB · XTSE · CAD'});
  assert.doesNotMatch(watchlist.innerHTML,/BBB/);
  assert.doesNotMatch(chart.innerHTML,/BBB/);
  assert.equal(find('select').options.length,3);
  find('[data-remove-closes]').listeners.click();
  assert.equal(watchlist.innerHTML,'');
  assert.equal(chart.innerHTML,'');
  assert.equal(strip.hidden,true);
  assert.match(published.innerHTML,/EUR\/USD/);
});
