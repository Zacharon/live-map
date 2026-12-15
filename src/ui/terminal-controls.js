import {CATEGORIES} from '../config.js';
import {activity, periodChanges, contactPlots, plot, rateCards, rateMatches} from './terminal-data.js';

const cards = rateCards();
export const searchRates = query => rateMatches(query,cards);

function trace(graph) {
  if (!graph) return '';
  const lines = graph.runs.map(run => run.length === 1
    ? '<circle cx="'+run[0][0]+'" cy="'+run[0][1]+'" r="1.3" fill="currentColor"/>'
    : '<polyline points="'+run.map(pair=>pair.join(',')).join(' ')+'" vector-effect="non-scaling-stroke"/>');
  return '<svg viewBox="-1 0 102 30" preserveAspectRatio="none" aria-hidden="true">'+lines.join('')+'</svg>';
}

export function contactCharts(contact) {
  if (contact.observedTrack?.length < 2) return '';
  return contactPlots(contact).map(([name,unit,graph]) =>
    '<figure class="sample-plot"><figcaption>'+name+' · '+unit+' <span>'+
    Number(graph.min.toFixed(1))+' – '+Number(graph.max.toFixed(1))+'</span></figcaption>'+
    trace(graph)+'</figure>').join('');
}

function rateButton(card) {
  const {currency, display, change, prices, priorDate} = card;
  const graph = plot(prices.slice(-20).map((value,time)=>({value,time})));
  const text = change == null ? 'Unknown' : (change > 0 ? '+' : '') + change.toFixed(2) + '%';
  return '<button type="button" data-rate="'+currency+'" title="ECB reference rate, change since '+
    priorDate+' · 20 published observations"><b>EUR/'+currency+'</b><span>'+display+
    '</span><small class="'+(change < 0 ? 'down' : 'up')+'">'+text+'</small>'+trace(graph)+'</button>';
}

function utc(ms) {
  const iso = new Date(ms).toISOString();
  return iso.slice(5,10)+' '+iso.slice(11,19)+' UTC';
}

function addRateMatrix() {
  const side = document.querySelector('#marketsDialog .mkt-side');
  if (!side || !cards.length) return;
  const rows = cards.map(({currency, prices}) => {
    const values = periodChanges(prices).map(change=>{
      if (change == null) return '<td>—</td>';
      const tone = change > 0 ? 'gain' : change < 0 ? 'loss' : 'flat';
      return '<td class="'+tone+'" style="--tint:'+Math.min(.75,.08+Math.abs(change)*.12)+'">'+
        (change>0?'+':'')+change.toFixed(2)+'</td>';
    }).join('');
    return '<tr><th scope="row"><button type="button" data-compare="'+currency+'">'+currency+'</button></th>'+values+'</tr>';
  });
  side.insertAdjacentHTML('beforeend','<section class="mkt-panel rate-matrix"><h3 class="mkt-h">FX performance · %</h3>'+
    '<table><caption>Units per euro · '+cards[0].date+'</caption><thead><tr><th>ECB</th><th>1</th><th>5</th><th>20</th><th>60</th></tr></thead><tbody>'+
    rows.join('')+'</tbody></table><p>Change over 1, 5, 20 or 60 published observations. Select a currency to open its chart.</p></section>');
  side.addEventListener('click', event=>{
    const button = event.target.closest('[data-compare]');
    if (button) window.dispatchEvent(new CustomEvent('live-map-select-rate',{detail:{currency:button.dataset.compare}}));
  });
}

export function createTerminal({openRate, browse, seek, speed, follow}) {
  addRateMatrix();
  const focus = document.getElementById('focusMap');
  focus.addEventListener('click',()=>{
    const active = document.body.classList.toggle('map-focus');
    focus.setAttribute('aria-pressed',String(active));
    focus.textContent = active ? 'Restore tools' : 'Focus map';
  });
  const nav = document.querySelector('.workspace-presets');
  const overlays = [...nav.querySelectorAll('[data-overlay]')];
  const counts = document.getElementById('categoryBars');
  nav.addEventListener('click', event => {
    const tab = event.target.closest('[data-map-tool]');
    if (tab) {
      nav.querySelectorAll('[data-map-tool]').forEach(button => button.setAttribute('aria-pressed',String(tab === button)));
      nav.querySelectorAll('[data-tool-body]').forEach(panel => { panel.hidden = panel.dataset.toolBody !== tab.dataset.mapTool; });
    }
    const overlay = event.target.closest('[data-overlay]');
    if (overlay) document.getElementById(overlay.dataset.overlay)?.click();
  });
  const ticker = document.getElementById('rateRail');
  const dock = document.getElementById('timeDock');
  const slider = dock.querySelector('input');
  const output = dock.querySelector('output');
  const title = dock.querySelector('strong');
  const bars = dock.querySelector('.time-bars');
  const commands = dock.querySelector('.sample-actions');
  const play = commands.querySelector('[data-command=play]');
  const latest = dock.querySelector('[data-latest]');
  const followButton = commands.querySelector('[data-follow]');
  const clock = document.getElementById('utcClock');
  function tick() {
    if (!document.hidden) clock.textContent = utc(Date.now()).slice(6);
  }
  tick();
  window.setInterval(tick,1000);
  ticker.querySelector('.rate-cards').innerHTML = cards.map(rateButton).join('');
  ticker.querySelector('time').textContent = cards[0]?.date || 'Unavailable';
  ticker.addEventListener('click', event => {
    const pair = event.target.closest('[data-rate]');
    if (pair) openRate(pair.dataset.rate);
  });

  let hours;
  let events;
  let overview;
  let sampleMode = false;
  let times = [];
  let stamp;
  const selectors = {prev:'[data-step="-1"]',next:'[data-step="1"]',play:'[data-track-play]'};
  commands.addEventListener('click', event => {
    const action = event.target.closest('[data-command]')?.dataset.command;
    if (action) document.querySelector(selectors[action])?.click();
    if (event.target.closest('[data-follow]')) follow();
  });
  commands.querySelector('select').addEventListener('change',event=>speed(Number(event.target.value)));
  latest.addEventListener('click',()=>{
    if (sampleMode) document.querySelector('[data-track-end]')?.click();
    else browse(null);
  });
  function showTime() {
    const time = times[Number(slider.value)];
    if (time == null) return;
    output.textContent = utc(time);
    slider.setAttribute('aria-valuetext',output.textContent);
  }
  slider.addEventListener('input',showTime);
  slider.addEventListener('change',()=>{
    if (sampleMode) seek(Number(slider.value));
    else if (times.length) browse(times[Number(slider.value)]);
  });

  return ({state,events:filtered,contact,cursor,playing,following}) => {
    const layers = {aircraftToggle:'aircraft',vesselToggle:'vessels',airportsToggle:'airports',portsToggle:'ports'};
    for (const button of overlays) button.setAttribute('aria-pressed',String(Boolean(state.tracking[layers[button.dataset.overlay]])));
    const tally = new Map();
    for (const event of filtered) tally.set(event.category,(tally.get(event.category) || 0) + 1);
    const peakCount = Math.max(1,...tally.values());
    const histogram = [...tally].sort((a,b)=>b[1]-a[1]).map(([id,count])=>{
      const category = Object.hasOwn(CATEGORIES,id) ? CATEGORIES[id] : null;
      return '<div>'+(category?.label || 'Unclassified')+' <b>'+count+'</b><i style="width:'+
        100*count/peakCount+'%;background:'+(category?.color || '#7eacda')+'"></i></div>';
    }).join('') || '<p>No matching reports</p>';
    if (counts.dataset.last !== histogram) {
      counts.innerHTML = histogram;
      counts.dataset.last = histogram;
    }
    const changed = events !== state.events || hours !== state.hours;
    hours = state.hours;
    if (changed) {
      events = state.events;
      const dated = events.map(item=>item.occurredAt).filter(Number.isFinite);
      const end = dated.reduce((value,time)=>Math.max(value,time),-Infinity);
      overview = activity(events.filter(item=>!Number.isFinite(item.occurredAt) || item.occurredAt >= end - state.hours*3600000));
    }
    const samples = contact?.observedTrack;
    sampleMode = samples?.length > 1;
    commands.hidden = !sampleMode;
    dock.hidden = !sampleMode && !overview && !state.mapView.asOf;
    const asOf = state.mapView.asOf ? Date.parse(state.mapView.asOf) : null;
    const index = overview && asOf !== null ? overview.stops.findIndex(ms=>ms>=asOf) : -1;
    times = sampleMode ? samples.map(p=>p.observedAt) : overview?.stops || [];
    const position = sampleMode ? cursor : index < 0 ? null : index;
    const nextStamp = sampleMode ? times.join(',') : 'events';
    if (changed || stamp !== nextStamp) {
      stamp = nextStamp;
      const values = sampleMode ? times.map(()=>1) : overview?.values || [];
      const peak = Math.max(1,...values);
      bars.innerHTML = values.map(value=>'<i style="height:'+Math.round(100*value/peak)+'%"></i>').join('');
    }
    title.textContent = sampleMode ? 'Track replay' : 'Report timeline';
    dock.title = sampleMode ? 'Step through observed samples. Playback pauses at gaps over ten minutes.' :
      'Latest loaded window by occurrence, before category filters. Drag to end the selected time window. '+
      (overview?.undated || 0)+' undated reports omitted from chart.';
    slider.setAttribute('aria-label',sampleMode ? 'Observed sample' : 'Report window end in UTC');
    slider.disabled = times.length < 2;
    dock.classList.toggle('single-occurrence',times.length < 2);
    slider.max = String(Math.max(0,times.length-1));
    slider.value = String(position ?? times.length-1);
    if (!sampleMode && asOf !== null) {
      output.textContent = utc(asOf);
      slider.setAttribute('aria-valuetext',output.textContent);
    } else showTime();
    latest.disabled = sampleMode ? cursor === null : asOf === null;
    play.textContent = playing ? 'Pause' : 'Play';
    followButton.setAttribute('aria-pressed',String(following));
  };
}
