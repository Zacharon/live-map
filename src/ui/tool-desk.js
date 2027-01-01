// One panel for the map tools: layers, weather, live desk, market widgets, motion and drawing.
// Each tool keeps its own code and state. This file only loads them, shows one at a time and
// gives them the same context, so buttons and the agent run the same commands.
import {createCommands} from '../agent/commands.js';

const MAX_BYTES = 4 * 1024 * 1024;

// Commands that only make sense with their panel on screen, such as the agent opening the live desk.
const SHOWS_PANEL = new Set(['live.open','markets.open','forecast.open']);

const TOOLS = [
  {id:'layers', title:'Data layers', load:async context=>{
    const [{mountOverlays},{PACKS}] = await Promise.all([import('../overlays/index.js'),import('../overlays/packs/index.js')]);
    return context.setOverlays(mountOverlays({...context,packs:PACKS}));
  }},
  {id:'weather', title:'Radar & wind', load:async context=>(await import('../weather/index.js')).mountWeather(context)},
  {id:'forecast', title:'Forecast', load:async context=>(await import('../forecast/index.js')).mountForecast(context)},
  {id:'traffic', title:'Flights & ships', load:async context=>(await import('../traffic/index.js')).mountTraffic(context)},
  {id:'live', title:'Live desk', wide:true, load:async context=>(await import('../live/index.js')).mountLiveDesk(context)},
  {id:'markets', title:'Market widgets', wide:true, load:async context=>(await import('../markets/index.js')).mountMarketsWorkspace(context)},
  {id:'motion', title:'Cockpit & space', load:async context=>(await import('../motion/index.js')).mountMotion(context)},
  {id:'draw', title:'Draw & measure', load:async context=>(await import('../annotate/index.js')).mountAnnotate(context)},
  {id:'investigate', title:'Investigate', wide:true, load:async context=>(await import('../investigate/index.js')).mountInvestigate(context)},
  {id:'alerts', title:'Alerts', load:async context=>(await import('../alerts/index.js')).mountAlerts(context)},
];

// Timeout, byte cap and JSON parsing in one place. Callers may pass a smaller cap.
export async function fetchJson(url, {signal, maxBytes = MAX_BYTES, timeoutMs = 20000} = {}, fetchImpl = globalThis.fetch) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const response = await fetchImpl(url, {signal:signal ? AbortSignal.any([signal,timeout]) : timeout});
  if (!response.ok) {
    const error = new Error('Request failed with status '+response.status);
    error.status = response.status;
    throw error;
  }
  if (Number(response.headers.get('content-length')) > maxBytes) throw new Error('Response is too large');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  for (;;) {
    const {done,value} = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxBytes) {
      await reader.cancel();
      throw new Error('Response is too large');
    }
    text += decoder.decode(value,{stream:true});
  }
  return JSON.parse(text + decoder.decode());
}

function registerMapCommands(commands, {map, getGlobe, openTool}) {
  commands.register({name:'map.go', title:'Move the map', description:'Center the map on a latitude and longitude, with an optional zoom from 1 to 18.', effect:'view',
    input:{type:'object',required:['lat','lon'],properties:{lat:{type:'number',minimum:-85,maximum:85},lon:{type:'number',minimum:-180,maximum:180},zoom:{type:'number',minimum:1,maximum:18}}},
    run({lat,lon,zoom = map.getZoom()}) {
      map.setView([lat,lon],zoom,{animate:false});
      const globe = getGlobe();
      if (globe?.ok) globe.applyView({lat,lon,zoom},{animate:true});
      return {lat,lon,zoom};
    }});
  commands.register({name:'tools.open', title:'Open a tool', description:'Open one of the tool panels: '+TOOLS.map(tool=>tool.id).join(', ')+'.', effect:'view',
    input:{type:'object',required:['tool'],properties:{tool:{type:'string',enum:TOOLS.map(tool=>tool.id)}}},
    run:({tool})=>openTool(tool)});
}

export function createToolDesk({map, L, getGlobe, getState, storage, announce, openReport}) {
  const panel = document.getElementById('toolDesk');
  const title = panel.querySelector('h2');
  const body = panel.querySelector('.tool-desk-body');
  const commands = createCommands();
  const mounted = new Map();
  const hosts = new Map();
  let current = null;
  let opener = null;

  const buttons = () => document.querySelectorAll('button[data-tool][aria-controls=toolDesk]');
  let overlays = null;
  const context = {map,L,getGlobe,getState,commands,announce,storage,fetchJson,openReport,getOverlays:()=>overlays};

  function mount(tool) {
    if (!mounted.has(tool.id)) {
      // Tools show and hide their own host. The frame is the desk's, so two tools never share the panel.
      const frame = document.createElement('div');
      const host = document.createElement('div');
      frame.hidden = true;
      frame.append(host);
      body.append(frame);
      hosts.set(tool.id,frame);
      const toolCommands = {...commands,register:command=>commands.register(SHOWS_PANEL.has(command.name)
        ? {...command,run:async(input,from)=>{ await open(tool.id); return command.run(input,from); }}
        : command)};
      const pending = tool.load({...context,host,commands:toolCommands,setOverlays:instance=>(overlays = instance)}).catch(error=>{
        mounted.delete(tool.id);
        frame.remove();
        throw error;
      });
      mounted.set(tool.id,pending);
    }
    return mounted.get(tool.id);
  }

  function close() {
    if (!current) return;
    const id = current;
    current = null;
    panel.hidden = true;
    delete document.body.dataset.openTool;
    for (const button of buttons()) button.setAttribute('aria-expanded','false');
    mounted.get(id)?.then(tool=>{ if (current !== id) tool.close(); },()=>{});
    if (hosts.get(id)) hosts.get(id).hidden = true;
    if (opener?.isConnected) {
      // A phone has already closed More, so its tool buttons are no longer visible.
      const more = opener.closest('#moreSheet') && document.querySelector('[data-phone-sheet=more]');
      (more || opener).focus({preventScroll:true});
    }
    opener = null;
  }

  async function open(id) {
    const tool = TOOLS.find(item=>item.id === id);
    if (current !== id) {
      const from = opener;
      close();
      opener = from;
    }
    current = id;
    panel.hidden = false;
    panel.classList.toggle('wide',Boolean(tool.wide));
    document.body.dataset.openTool = id;
    title.textContent = tool.title;
    for (const button of buttons()) button.setAttribute('aria-expanded',String(button.dataset.tool === id));
    panel.dataset.state = 'loading';
    try {
      const instance = await mount(tool);
      if (current !== id) return {tool:id,open:false};
      hosts.get(id).hidden = false;
      instance.open();
      panel.dataset.state = 'ready';
      return {tool:id,open:true};
    } catch (error) {
      if (current === id) panel.dataset.state = 'failed';
      throw new Error(tool.title+' could not load',{cause:error});
    }
  }

  registerMapCommands(commands,{map,getGlobe,openTool:open});
  document.addEventListener('click',event=>{
    const button = event.target.closest?.('button[data-tool][aria-controls=toolDesk]');
    if (!button) return;
    if (current === button.dataset.tool) {
      close();
      return;
    }
    const focused = button;
    open(button.dataset.tool).then(result=>{ if (!result.open) return; opener = focused; title.focus({preventScroll:true}); },error=>announce(error.message));
  });
  panel.querySelector('[data-tool-close]').addEventListener('click',close);
  panel.querySelector('[data-tool-retry]').addEventListener('click',()=>open(current).catch(error=>announce(error.message)));
  panel.addEventListener('keydown',event=>{
    if (event.key === 'Escape' && !event.defaultPrevented) {
      // Only the active panel should close. The workspace also listens for Escape.
      event.stopPropagation();
      close();
    }
  });

  // Saved layers, recording and geofences resume after the first reports are drawn. Each tool decides
  // what to resume, and mounting alone makes no network request unless the person left a layer on.
  async function start() {
    const results = await Promise.allSettled(TOOLS.map(mount));
    const failed = TOOLS.filter((tool,index)=>results[index].status === 'rejected').map(tool=>tool.title);
    if (failed.length) announce(failed.join(', ')+' could not load. Open it again to retry.');
    // Each of these mounts on its own: one failing import must not stop the others.
    const others = [
      ['Map agent',async()=>{
        const {mountAgent} = await import('../agent/index.js');
        const agent = mountAgent({...context,host:document.getElementById('agentHost')});
        document.addEventListener('click',event=>{ if (event.target.closest?.('[data-agent-open]')) agent.open(); });
      }],
      ['Alert inbox',async()=>{
        const [{onAlert,toInboxAlert},{pushAlert}] = await Promise.all([import('../traffic/alert-bus.js'),import('../alerts/index.js')]);
        onAlert(alert=>pushAlert(toInboxAlert(alert),{silent:true}));
      }],
      ['Command palette',async()=>{
        const {mountPalette} = await import('../palette/index.js');
        mountPalette({...context,host:document.getElementById('paletteHost')});
      }],
    ];
    const settled = await Promise.allSettled(others.map(([,run])=>run()));
    const down = others.filter((entry,index)=>settled[index].status === 'rejected').map(([name])=>name);
    if (down.length) announce(down.join(', ')+' could not start.');
    document.body.dataset.tools = failed.length || down.length ? 'partial' : 'ready';
  }

  return {commands,open,close,start};
}
