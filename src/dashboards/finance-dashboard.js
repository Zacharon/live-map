import { escapeHtml } from "../events/event-normalizer.js";
import { readCloses, priceChart } from "./closing-prices.js";
import { ECB_SNAPSHOT, ecbSeries } from "./ecb-reference-rates.js";
import { financialReports, reportSources, reportCount, renderReportList, renderSourceStatus, renderSeriesObservations } from "./finance-reports.js";
import { nextSort, renderWatchlist } from "./finance-watchlist.js";

export function renderFinanceDashboard({events=[],sourceStatus={},observations=[],demo=false},filter={}) {
  return '<h3>Financial reports</h3>'+renderSourceStatus(sourceStatus,demo)+(demo?'':renderSeriesObservations(observations))+
    '<div data-report-list>'+renderReportList(financialReports(events),filter,demo)+'</div>';
}

const external=(url,label)=>'<a href="'+url+'" target="_blank" rel="noopener noreferrer">'+label+' ↗</a>';

function publishedMarkup() {
  const latest=ECB_SNAPSHOT.rows.at(-1)[0];
  return '<section data-published-rates><h3>Published reference rates</h3>'+
    '<p>Euro foreign exchange reference rates from the European Central Bank, per 1 EUR. Saved copy, not live: latest date '+latest+', retrieved '+ECB_SNAPSHOT.retrievedOn+
    '. For information only. Separate from your file. Changes are calculated here from the two latest rates.</p>'+
    '<p><small>Source: ECB statistics. '+external(ECB_SNAPSHOT.pageUrl,'Current rates')+' · '+external(ECB_SNAPSHOT.termsUrl,'Reuse terms')+'</small></p>'+
    '<div data-published-list></div><div data-published-chart tabindex="-1"></div></section>';
}

const FILTERS='<div data-report-filters><label>Search loaded reports<input type="search" data-report-search placeholder="Company, form, series…"/></label>'+
  '<label>Report source<select data-report-source></select></label><p aria-live="polite" data-report-count></p></div>';

export function createMarkets(dialog,state) {
  const pick=dialog.querySelector('select');
  const chart=dialog.querySelector('[data-price-chart]');
  const input=dialog.querySelector('input');
  const status=dialog.querySelector('output');
  const remove=dialog.querySelector('[data-remove-closes]');
  const reportBox=dialog.querySelector('[data-financial-events]');
  chart.insertAdjacentHTML('beforebegin','<div data-watchlist></div>');
  chart.setAttribute('tabindex','-1');
  reportBox.insertAdjacentHTML('beforebegin',FILTERS);
  reportBox.closest('section').insertAdjacentHTML('beforebegin',publishedMarkup());
  const watchlist=dialog.querySelector('[data-watchlist]');
  const publishedList=dialog.querySelector('[data-published-list]');
  const publishedChart=dialog.querySelector('[data-published-chart]');
  const search=dialog.querySelector('[data-report-search]');
  const sourcePick=dialog.querySelector('[data-report-source]');
  const count=dialog.querySelector('[data-report-count]');
  const published=ecbSeries();
  let series=new Map(), request=0, sort={}, publishedSort={}, publishedKey='', reports=[];
  const strip=document.getElementById('priceStrip');

  // Re-rendering replaces the buttons, so put focus back on the one that was used.
  function keepFocus(box,attribute,value) {
    box.querySelector('['+attribute+'="'+value+'"]')?.focus({preventScroll:true});
  }
  function showChart(box) {
    box.focus?.({preventScroll:true});
    box.scrollIntoView?.({block:'nearest'});
  }
  function draw() {
    const points=series.get(pick.value);
    strip.hidden=!points;
    strip.textContent=points?'File · '+pick.value+' · '+points.at(-1).close+' · '+points.at(-1).date:'';
    watchlist.innerHTML=points?renderWatchlist(series,{sort,selected:pick.value,removable:true,caption:'Your imported watchlist'}):'';
    chart.innerHTML=points ? '<p><strong>'+escapeHtml(pick.value)+'</strong> · your file, unverified</p>'+priceChart(points) : '';
    pick.hidden=!points;
    remove.hidden=!points;
  }
  function fill(selected) {
    pick.replaceChildren();
    for (const symbol of series.keys()) pick.add(new Option(symbol,symbol));
    if (series.has(selected)) pick.value=selected;
  }
  function clear() {
    series.clear();
    pick.replaceChildren();
    input.value='';
    status.textContent='';
    draw();
  }
  function drawPublished() {
    publishedList.innerHTML=renderWatchlist(published,{sort:publishedSort,selected:publishedKey,caption:'ECB reference rates',valueLabel:'Rate'});
    const points=published.get(publishedKey);
    publishedChart.innerHTML=points ? '<p><strong>'+escapeHtml(publishedKey)+'</strong> · Source: ECB statistics.</p>'+
      priceChart(points,{noun:'reference rates',column:'Rate'}) : '';
  }
  function drawReports() {
    const filter={text:search.value||'',source:sourcePick.value||''};
    const list=reportBox.querySelector('[data-report-list]');
    if (list) list.innerHTML=renderReportList(reports,filter,state.demo);
    count.textContent=reportCount(reports,filter);
  }

  remove.addEventListener('click',()=>{request++;clear();});
  pick.addEventListener('change',draw);
  search.addEventListener('input',drawReports);
  sourcePick.addEventListener('change',drawReports);
  watchlist.addEventListener('click',(event)=>{
    const button=event.target.closest('button');
    if (!button) return;
    const {mktSort,mktOpen,mktRemove}=button.dataset;
    if (mktSort) {
      sort=nextSort(sort,mktSort);
      draw();
      keepFocus(watchlist,'data-mkt-sort',mktSort);
    } else if (mktOpen) {
      pick.value=mktOpen;
      draw();
      showChart(chart);
    } else if (mktRemove) {
      const selected=pick.value;
      series.delete(mktRemove);
      if (!series.size) {
        clear();
        status.textContent='All imported prices removed.';
        input.focus?.();
        return;
      }
      fill(selected);
      draw();
      status.textContent='Removed '+mktRemove+'.';
      pick.focus?.();
    }
  });
  publishedList.addEventListener('click',(event)=>{
    const button=event.target.closest('button');
    if (!button) return;
    const {mktSort,mktOpen}=button.dataset;
    if (mktSort) publishedSort=nextSort(publishedSort,mktSort);
    else if (mktOpen) publishedKey=mktOpen;
    else return;
    drawPublished();
    if (mktSort) keepFocus(publishedList,'data-mkt-sort',mktSort);
    else showChart(publishedChart);
  });
  input.addEventListener('change',async()=>{
    const file=input.files[0];
    if (!file) return;
    const current=++request;
    clear();
    try {
      if(file.size>512000) throw new Error('Choose a file smaller than 500 KB.');
      const text=await file.text();
      if(current!==request) return;
      series=readCloses(text);
      fill();
      status.textContent='Local file · '+file.name+' · unverified daily closes';
      draw();
    } catch(error) {
      if(current===request) status.textContent=error.message;
    }
  });
  drawPublished();
  return ()=>{
    reports=financialReports(state.events);
    const chosen=sourcePick.value;
    sourcePick.replaceChildren(new Option('All sources',''),...reportSources(reports).map(([id,name])=>new Option(name,id)));
    sourcePick.value=reports.some(report=>report.source===chosen)?chosen:'';
    reportBox.innerHTML=renderFinanceDashboard(state);
    drawReports();
    dialog.querySelector('[data-market-mode]').textContent=state.demo?'Synthetic demo reports':'Loaded reports · check source times';
    dialog.showModal();
  };
}
