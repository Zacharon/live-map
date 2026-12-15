import { readCloses, rangePoints } from "./closing-prices.js";
import { ecbSeries } from "./ecb-reference-rates.js";
import { financialReports, reportSources, reportCount, renderReportList, renderSourceStatus, renderSeriesObservations } from "./finance-reports.js";
import { nextSort, renderWatchlist } from "./finance-watchlist.js";
import { bindReading, instrumentView, providerMarkup, rateKey, rateKeyFor, tapeMarkup, terminalFrame } from "./finance-terminal.js";

export function renderFinanceDashboard({events=[],sourceStatus={},observations=[],demo=false},filter={}) {
  return '<h3>Financial reports</h3>'+renderSourceStatus(sourceStatus,demo)+(demo?'':renderSeriesObservations(observations))+
    '<div data-report-list>'+renderReportList(financialReports(events),filter,demo)+'</div>';
}

const FILTERS='<div data-report-filters><label>Search loaded reports<input type="search" data-report-search placeholder="Company, form, series…"/></label>'+
  '<label>Report source<select data-report-source></select></label><p aria-live="polite" data-report-count></p></div>';

const DEFAULT_RATE='USD';
export const SELECT_RATE_EVENT='live-map-select-rate';

/**
 * Markets terminal inside the existing dialog. Returns the function that opens it.
 * `options.now` fixes the clock for tests; `options.target` receives the rate selection event.
 */
export function createMarkets(dialog,state,options={}) {
  const now=()=>options.now??Date.now();
  // Original controls, taken before the terminal frame adds its own inputs and selects.
  const pick=dialog.querySelector('select');
  const chart=dialog.querySelector('[data-price-chart]');
  const input=dialog.querySelector('input');
  const status=dialog.querySelector('output');
  const remove=dialog.querySelector('[data-remove-closes]');
  const reportBox=dialog.querySelector('[data-financial-events]');
  const title=dialog.querySelector('h2');
  const closeForm=dialog.querySelector('form');
  const split=dialog.querySelector('.market-split');
  const fileSection=input.closest('section');
  const reportSection=reportBox.closest('section');

  chart.insertAdjacentHTML('beforebegin','<div data-watchlist></div>');
  chart.setAttribute('tabindex','-1');
  reportBox.insertAdjacentHTML('beforebegin',FILTERS);
  reportSection.insertAdjacentHTML('afterbegin','<h3 class="mkt-h">Filings and reports</h3>');
  dialog.insertAdjacentHTML('beforeend',terminalFrame());
  // Move the original controls into the frame. The minimal test DOM has no append, so this is optional.
  dialog.querySelector('[data-mkt-brand]').append?.(title);
  dialog.querySelector('[data-mkt-close]').append?.(closeForm);
  fileSection.classList?.add('mkt-panel');
  fileSection.querySelector?.('h3')?.replaceChildren?.('Your watchlist file');
  dialog.querySelector('[data-mkt-rail]').append?.(fileSection);
  dialog.querySelector('[data-mkt-stage]').append?.(chart);
  reportSection.classList?.add('mkt-panel');
  dialog.querySelector('[data-mkt-reports]').append?.(reportSection);
  if (split && !split.children?.length) split.remove?.();
  dialog.setAttribute('data-terminal','');

  const watchlist=dialog.querySelector('[data-watchlist]');
  const publishedList=dialog.querySelector('[data-published-list]');
  const publishedChart=dialog.querySelector('[data-published-chart]');
  const tape=dialog.querySelector('[data-mkt-tape]');
  const providers=dialog.querySelector('[data-provider-state]');
  const announce=dialog.querySelector('[data-mkt-announce]');
  const search=dialog.querySelector('[data-report-search]');
  const sourcePick=dialog.querySelector('[data-report-source]');
  const count=dialog.querySelector('[data-report-count]');
  const published=ecbSeries();
  let series=new Map(), request=0, sort={}, publishedSort={}, publishedKey='', reports=[], range='All', fileName='', active='ecb';
  const strip=document.getElementById('priceStrip');

  function setActive(next) {
    active=next;
    dialog.setAttribute('data-active',next);
  }
  // Re-rendering replaces the buttons, so put focus back on the one that was used.
  function keepFocus(box,attribute,value) {
    box.querySelector('['+attribute+'="'+value+'"]')?.focus({preventScroll:true});
  }
  function showChart(box) {
    box.focus?.({preventScroll:true});
    box.scrollIntoView?.({block:'nearest'});
  }
  function drawProviders() {
    providers.innerHTML=providerMarkup({sourceStatus:state.sourceStatus,demo:state.demo,observations:state.observations,
      file:series.size?{name:fileName,count:series.size}:null,now:now()});
  }
  function draw() {
    const points=series.get(pick.value);
    strip.hidden=!points;
    strip.textContent=points?'File · '+pick.value+' · '+points.at(-1).close+' · '+points.at(-1).date:'';
    watchlist.innerHTML=points?renderWatchlist(series,{sort,selected:pick.value,removable:true,caption:'Your imported watchlist'}):'';
    chart.innerHTML=points?instrumentView(pick.value,points,{source:'file',range,now:now()}):'';
    pick.hidden=!points;
    remove.hidden=!points;
    if (!points && active==='file') setActive('ecb');
    drawProviders();
  }
  function fill(selected) {
    pick.replaceChildren();
    for (const symbol of series.keys()) pick.add(new Option(symbol,symbol));
    if (series.has(selected)) pick.value=selected;
  }
  function clear() {
    series.clear();
    fileName='';
    pick.replaceChildren();
    input.value='';
    status.textContent='';
    draw();
  }
  function drawPublished() {
    publishedList.innerHTML=renderWatchlist(published,{sort:publishedSort,selected:publishedKey,caption:'ECB reference rates',valueLabel:'Rate'});
    tape.innerHTML=tapeMarkup(published,publishedKey);
    const points=published.get(publishedKey);
    publishedChart.innerHTML=points?instrumentView(publishedKey,points,{source:'ecb',range,now:now()}):'';
  }
  function drawReports() {
    const filter={text:search.value||'',source:sourcePick.value||''};
    const list=reportBox.querySelector('[data-report-list]');
    if (list) list.innerHTML=renderReportList(reports,filter,state.demo);
    count.textContent=reportCount(reports,filter);
  }
  function selectRate(key,{focus=false}={}) {
    publishedKey=key;
    setActive('ecb');
    drawPublished();
    announce.textContent=key.split(' · ')[0]+' selected · ECB reference rate';
    if (focus) showChart(publishedChart);
  }

  remove.addEventListener('click',()=>{request++;clear();});
  pick.addEventListener('change',()=>{setActive('file');draw();});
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
      setActive('file');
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
    if (mktSort) {
      publishedSort=nextSort(publishedSort,mktSort);
      drawPublished();
      keepFocus(publishedList,'data-mkt-sort',mktSort);
    } else if (mktOpen) selectRate(mktOpen,{focus:true});
  });
  tape.addEventListener('click',(event)=>{
    const key=event.target.closest('button')?.dataset.mktPick;
    if (!key || !published.has(key)) return;
    selectRate(key);
    keepFocus(tape,'data-mkt-pick',key);
  });
  // One time range for both charts; the buttons sit inside each chart.
  for (const box of [chart,publishedChart]) {
    box.addEventListener('click',(event)=>{
      const id=event.target.closest('button')?.dataset.mktRange;
      if (!id) return;
      range=id;
      draw();
      drawPublished();
      keepFocus(box,'data-mkt-range',id);
    });
  }
  bindReading(chart,()=>series.has(pick.value)?{points:rangePoints(series.get(pick.value),range),column:'Close'}:null);
  bindReading(publishedChart,()=>published.has(publishedKey)?{points:rangePoints(published.get(publishedKey),range),column:'Rate'}:null);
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
      fileName=file.name;
      fill();
      status.textContent='Local file · '+file.name+' · unverified daily closes';
      setActive('file');
      draw();
    } catch(error) {
      if(current===request) status.textContent=error.message;
    }
  });
  // The sitewide ECB ticker opens Markets, then names a currency: {detail:{currency:'USD'}}.
  const target=options.target??(typeof window==='undefined'?null:window);
  target?.addEventListener(SELECT_RATE_EVENT,(event)=>{
    const key=rateKeyFor(event?.detail?.currency,published);
    if (!key) {
      announce.textContent='No ECB reference rate for that currency in the saved copy.';
      return;
    }
    selectRate(key,{focus:Boolean(dialog.open)});
  });
  setActive('ecb');
  drawPublished();
  return ()=>{
    reports=financialReports(state.events);
    const chosen=sourcePick.value;
    sourcePick.replaceChildren(new Option('All sources',''),...reportSources(reports).map(([id,name])=>new Option(name,id)));
    sourcePick.value=reports.some(report=>report.source===chosen)?chosen:'';
    reportBox.innerHTML='<div data-report-list></div>';
    drawReports();
    // Open on a selected instrument straight away.
    if (!publishedKey) publishedKey=rateKey(DEFAULT_RATE);
    drawPublished();
    drawProviders();
    dialog.querySelector('[data-market-mode]').textContent=state.demo?'Synthetic demo reports':'Loaded reports · check source times';
    if (!dialog.open) dialog.showModal();
  };
}
