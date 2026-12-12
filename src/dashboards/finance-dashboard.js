import { escapeHtml, safeSourceUrl } from "../events/event-normalizer.js";
import { readCloses, priceChart } from "./closing-prices.js";

export function renderFinanceDashboard({events=[],sourceStatus={}}) {
  const reports = events.filter(e=>e.domain==='finance-markets' || ['sec-edgar','fred','eia'].includes(e.sourceId));
  const status = [['sec-edgar','SEC filings'],['fred','FRED'],['eia','EIA']].map(([id,name])=>
    '<span>'+name+' · '+escapeHtml(sourceStatus[id]?.status || 'unknown')+'</span>').join('');
  const rows=reports.slice(0,25).map(e=>{
    const url=safeSourceUrl(e.sourceUrl);
    const title=escapeHtml(e.title);
    return '<article><strong>'+(url?'<a href="'+escapeHtml(url)+'" target="_blank" rel="noopener noreferrer">'+title+' ↗</a>':title)+'</strong><p>'+escapeHtml(e.sourceName||e.sourceId||'Source unknown')+' · '+escapeHtml(e.publishedAt||e.occurredAt||'Time unknown')+'</p></article>';
  });
  return '<h3>Financial reports</h3><div class="market-status">'+status+'</div>'+
    (rows.join('')||'<p>No financial reports in the loaded window. Check Sources for coverage and provider setup.</p>');
}

export function createMarkets(dialog,state) {
  const pick=dialog.querySelector('select');
  const chart=dialog.querySelector('[data-price-chart]');
  const input=dialog.querySelector('input');
  const status=dialog.querySelector('output');
  let series=new Map(), request=0;
  const strip=document.getElementById('priceStrip');
  function draw() {
    const points=series.get(pick.value);
    strip.hidden=!points;
    strip.textContent=points?'File · '+pick.value+' · '+points.at(-1).close+' · '+points.at(-1).date:'';
    chart.innerHTML=points ? priceChart(points) : '';
    pick.hidden=!points;
    dialog.querySelector('[data-remove-closes]').hidden=!points;
  }
  function clear() {
    series.clear();
    pick.replaceChildren();
    input.value='';
    status.textContent='';
    draw();
  }
  dialog.querySelector('[data-remove-closes]').addEventListener('click',()=>{request++;clear();});
  pick.addEventListener('change',draw);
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
      for (const symbol of series.keys()) pick.add(new Option(symbol,symbol));
      status.textContent='Local file · '+file.name+' · unverified daily closes';
      draw();
    } catch(error) {
      if(current===request) status.textContent=error.message;
    }
  });
  return ()=>{
    dialog.querySelector('[data-financial-events]').innerHTML=renderFinanceDashboard(state);
    dialog.querySelector('[data-market-mode]').textContent=state.demo?'Synthetic demo reports':'Loaded reports · check source times';
    dialog.showModal();
  };
}
