// The built-in mode: a deterministic planner that needs no key and no model.
// It behaves like a model to the loop: given the conversation it returns tool calls, then an
// answer built from the results. So it shares the step list, limits and approval gate.
// It understands a fixed set of request shapes and says plainly when it does not.
import { findPlace } from './places.js';
import { NO_CAUSE, reportLine, sourcesText, summaryText, viewText, weaknessText } from './brief.js';
import { cleanText } from './untrusted.js';

const LAYERS = [
  ['cables', /\b(?:submarine |undersea )?cables?\b/, ['cable']],
  ['nuclear', /\bnuclear(?: power)?(?: plants?| reactors?| sites?)?\b/, ['nuclear']],
  ['power plants', /(?<!nuclear )\bpower (?:plants?|stations?)\b|\bpower grid\b/, ['power', 'energy']],
  ['pipelines', /\bpipelines?\b/, ['pipeline']],
  ['ports', /\b(?:sea)?ports?\b/, [/\b(?:sea)?ports?\b/]],
  ['airports', /\bairports?\b|\bairfields?\b/, ['airport', 'airfield']],
  ['data centres', /\bdata ?cent(?:er|re)s?\b/, ['data cent', 'datacent']],
  ['military bases', /\bmilitary(?: bases?| sites?)?\b|\bbases\b/, ['military']],
  ['railways', /\brail(?:ways?|roads?)?\b/, ['rail']],
  ['satellites', /\bsatellites?\b|\borbits?\b/, ['satellite', 'orbit'], { show: ['space.catalog.show', {}], hide: ['space.catalog.hide', {}] }],
  ['weather radar', /\bradar\b|\brain\b|\bprecipitation\b/, ['radar', 'precip'], { show: ['weather.show', { layers: ['radar'] }], hide: ['weather.hide', { layers: ['radar'] }] }],
  ['wind', /\bwinds?\b/, ['wind'], { show: ['weather.show', { layers: ['wind'] }], hide: ['weather.hide', { layers: ['wind'] }] }],
  ['cameras', /\bcameras?\b|\bwebcams?\b/, ['camera']],
  ['fires', /\bfires?\b|\bwildfires?\b/, ['fire']],
];

const HIDE = /\b(?:hide|turn off|switch off|remove|clear)\b/;
const HERE = /\b(?:here|this area|this region|in view|on screen|visible|around me|this view)\b/;
const MOVE = /\b(?:go to|fly to|zoom (?:in )?(?:to|on)|move (?:the map )?to|take me to|centre on|center on|show me|show|focus on|near|around|over|in)\b/;

export const HELP = [
  'I run on this page with no key. I can:',
  '- move the map: "go to the Taiwan Strait"',
  '- turn on layers: "show cables and nuclear plants near Taiwan"',
  '- turn them off: "hide radar", "clear all layers"',
  '- report changes: "what changed in the last day here"',
  '- brief you: "brief me on this area" (add "as sceptic" to test the reports)',
  '- search: "find reports about earthquake", "open report <id>"',
  '- check feeds: "which sources are down", and describe the view: "what am I looking at"',
  'Every answer cites report ids and source links from reports loaded in this page.',
].join('\n');

function sinceHours(text) {
  if (/\b(?:last|past) hour\b|\b1 ?h\b/.test(text)) return 1;
  if (/\b(?:last|past|this) week\b|\b7 days\b/.test(text)) return 168;
  const days = text.match(/\b(?:last|past) (\d{1,2}) days?\b/);
  if (days) return Math.min(720, Number(days[1]) * 24);
  const hours = text.match(/\b(?:last|past) (\d{1,3}) ?h(?:ours?)?\b/);
  if (hours) return Math.min(720, Math.max(1, Number(hours[1])));
  return 24;
}

// Keeps only the arguments a command's schema declares, so a guess never becomes an unknown property.
export function fit(tool, input) {
  const properties = tool?.input?.properties || {};
  const out = {};
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || !Object.hasOwn(properties, key)) continue;
    const type = properties[key].type;
    if (type === 'integer' && typeof value === 'number') out[key] = Math.round(value);
    else out[key] = value;
  }
  return out;
}

const byName = (tools, name) => tools.find(tool => tool.name === name);
const findTool = (tools, pattern, effect) => tools.find(tool => pattern.test(tool.name) && (!effect || tool.effect === undefined || tool.effect === effect));

// Reads the request and returns the intents in order. Pure, so it can be recomputed every turn.
export function parseRequest(raw) {
  const text = String(raw || '').toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').trim();
  const roleMatch = text.match(/\b(?:as (?:a |the )?|role:? ?)(scout|analyst|sceptic|skeptic|editor)\b/);
  const role = roleMatch ? roleMatch[1].replace('skeptic', 'sceptic') : null;
  const intents = [];
  if (!text || /^(?:help|\?|what can you do|commands)\b/.test(text)) return { text, role, intents: [{ kind: 'help' }] };

  const open = String(raw).match(/\b(?:open|look up|details (?:of|for)|show) report(?: id)? ([A-Za-z0-9][A-Za-z0-9_.:-]{0,179})/i);
  if (open) intents.push({ kind: 'open', id: open[1] });

  const layers = LAYERS.filter(([, pattern]) => pattern.test(text)).map(([label, , keys, own]) => ({ label, keys, own }));
  const hide = HIDE.test(text);
  if (hide && /\b(?:all|every|the)? ?(?:layers?|overlays?|everything)\b/.test(text) && !layers.length) intents.push({ kind: 'clear' });
  const place = findPlace(text);
  const here = HERE.test(text);
  if (place && (MOVE.test(text) || layers.length)) intents.push({ kind: 'move', place });
  if (layers.length && (hide || /\b(?:show|turn on|add|display|enable|switch on|with|map)\b/.test(text))) intents.push({ kind: 'layers', layers, hide });
  else if (layers.length && intents.some(item => item.kind === 'move')) intents.push({ kind: 'layers', layers, hide });

  const scoped = here || intents.some(item => item.kind === 'move');
  if (/\bwhat(?:'s| has| is)? (?:changed|new)\b|\bchanges?\b|\blatest\b|\brecent\b|\bsince yesterday\b|\btoday\b|\b(?:last|past) (?:\d+ )?(?:hour|day|week|h)/.test(text)) {
    intents.push({ kind: 'changes', sinceHours: sinceHours(text), inView: scoped });
  }
  if (/\bbrief\b|\bsummar|\boverview\b|\bwhat(?:'s| is) (?:happening|going on)\b|\bsituation\b|\bsitrep\b/.test(text) || (role && !intents.length)) {
    intents.push({ kind: 'brief', inView: scoped || !place });
  }
  const search = text.match(/\b(?:find|search(?: for)?|look for|reports? (?:about|on|of|mentioning))\s+(?:reports? (?:about|on|of) )?(.{2,80})$/);
  if (search && !intents.some(item => ['changes', 'brief', 'open'].includes(item.kind))) {
    const query = search[1].replace(/\b(?:here|in view|on screen|please)\b/g, '').replace(HERE, '').trim();
    if (query) intents.push({ kind: 'search', query: query.slice(0, 120), inView: here });
  }
  if (/\b(?:sources?|feeds?|providers?)\b.*\b(?:status|health|down|failing|working|broken|up)\b|\b(?:which|what) (?:sources?|feeds?)\b|\bsource status\b/.test(text)) intents.push({ kind: 'sources' });
  if (/\bwhat am i looking at\b|\bwhat(?:'s| is) on (?:the )?screen\b|\bdescribe (?:the )?(?:view|map|screen)\b|\bwhere am i\b|\bcurrent view\b/.test(text)) intents.push({ kind: 'describe' });
  return { text, role, intents };
}

// Builds the batches of calls. Each batch sees the results of the earlier ones.
function batchesFor(parsed, tools, role) {
  const batches = [];
  const notes = [];
  const moveTool = findTool(tools, /^map\.(?:go|fly|view|center|centre|move)$/, 'view');
  const listTool = findTool(tools, /^(?:overlays|layers)\.list$/);
  const toggleTool = findTool(tools, /^(?:overlays|layers)\.(?:toggle|set|show|enable|on)$/);
  const intent = kind => parsed.intents.find(item => item.kind === kind);

  const move = intent('move');
  if (move) {
    if (moveTool) batches.push(() => [{ name: moveTool.name, input: fit(moveTool, { lat: move.place.lat, lon: move.place.lon, lng: move.place.lon, zoom: move.place.zoom, label: move.place.name }) }]);
    else notes.push(`No map-move command is registered on this page, so I could not move to ${move.place.name}.`);
  }
  if (intent('clear')) batches.push(() => ['layers.clear', 'weather.hide', 'space.catalog.hide'].filter(name => byName(tools, name)).map(name => ({ name, input: {} })));
  const layers = intent('layers');
  if (layers) {
    if (!toggleTool) notes.push(`No layer command is registered on this page, so I could not show ${layers.layers.map(item => item.label).join(' or ')}.`);
    else {
      if (listTool) batches.push(() => [{ name: listTool.name, input: {} }]);
      batches.push(results => {
        const listed = results.find(item => item.name === listTool?.name)?.data;
        const options = layerOptions(listed, toggleTool);
        return layers.layers.map(layer => {
          const own = layer.own?.[layers.hide ? 'hide' : 'show'];
          if (own && byName(tools, own[0])) return { name: own[0], input: own[1], label: layer.label };
          const match = options.find(option => layer.keys.some(key => (typeof key === 'string' ? option.text.includes(key) : key.test(option.text))));
          // The answer names the layer that was switched, not the words that asked for it.
          return match ? { name: toggleTool.name, input: fit(toggleTool, { id: match.id, layer: match.id, on: !layers.hide, visible: !layers.hide, enabled: !layers.hide }), label: match.name || layer.label } : null;
        }).filter(Boolean);
      });
    }
  }
  const reads = [];
  const add = (name, input) => { const tool = byName(tools, name); if (tool) reads.push({ name, input: fit(tool, input) }); else notes.push(`${name} is not available to the ${role} role.`); };
  const changes = intent('changes');
  if (changes) { add('reports.summary', { sinceHours: changes.sinceHours, inView: changes.inView, top: 5 }); }
  const brief = intent('brief');
  if (brief && !changes) add('reports.summary', { inView: brief.inView, top: role === 'editor' ? 8 : 5 });
  const search = intent('search');
  if (search) add('reports.search', { query: search.query, inView: search.inView, limit: 8 });
  const open = intent('open');
  if (open) add('reports.open', { id: open.id });
  if (intent('sources') || ((brief || changes) && role === 'scout')) add('sources.status', {});
  if (intent('describe')) add('view.describe', {});
  if (reads.length) batches.push(() => reads);
  return { batches, notes };
}

function layerOptions(listed, toggleTool) {
  const items = Array.isArray(listed) ? listed : Array.isArray(listed?.overlays) ? listed.overlays : Array.isArray(listed?.layers) ? listed.layers : [];
  const options = items.filter(item => item && item.id).map(item => ({ id: String(item.id), name: cleanText(item.name, 60), text: [item.id, item.name, item.group, item.kind].join(' ').toLowerCase() }));
  if (options.length) return options;
  const ids = toggleTool?.input?.properties?.id?.enum || toggleTool?.input?.properties?.layer?.enum || [];
  return ids.map(id => ({ id: String(id), text: String(id).toLowerCase() }));
}

// Pulls this turn's results back out of the conversation.
function resultsSince(messages, start) {
  const inputs = new Map();
  const results = [];
  for (const message of messages.slice(start)) {
    if (message.role === 'assistant') for (const item of message.toolCalls || []) inputs.set(item.id, item);
    if (message.role === 'tool') {
      for (const result of message.results) {
        let payload = null;
        try { payload = JSON.parse(result.content); } catch { payload = { ok: false, error: 'Unreadable result' }; }
        const call = inputs.get(result.id);
        results.push({ name: result.name, input: call?.input, label: call?.label, ok: payload.ok === true, data: payload.data, error: payload.error, warning: payload.warning });
      }
    }
  }
  return results;
}

function compose(parsed, results, notes, role) {
  const lines = [];
  for (const item of results) {
    if (item.ok) continue;
    lines.push(`Could not run ${item.name}: ${cleanText(item.error, 200)}`);
  }
  const ok = name => results.filter(item => item.ok && item.name === name);
  for (const move of results.filter(item => item.ok && item.name.startsWith('map.'))) {
    const place = parsed.intents.find(item => item.kind === 'move')?.place;
    lines.push(`Moved the map to ${cleanText(place?.name || move.input?.label || `${move.input?.lat}, ${move.input?.lon}`, 80)} (an approximate centre for navigation).`);
  }
  const toggled = results.filter(item => item.ok && /^(?:(?:overlays|layers)\.(?:toggle|set|show|enable|on)|(?:weather|space\.catalog)\.(?:show|hide))$/.test(item.name) && item.label);
  if (toggled.length) lines.push(`Turned ${parsed.intents.some(item => item.kind === 'layers' && item.hide) ? 'off' : 'on'}: ${toggled.map(item => `${item.label || ''} (${cleanText(item.input?.id || item.input?.layer || item.name, 60)})`.trim()).join(', ')}. Each layer shows its own publisher and date in the layer panel.`);
  if (parsed.intents.some(item => item.kind === 'clear') && ok('layers.clear').length) lines.push('Turned every added layer off.');
  const layers = parsed.intents.find(item => item.kind === 'layers');
  if (layers && ok('overlays.list').length + ok('layers.list').length && toggled.length < layers.layers.length) {
    const missing = layers.layers.filter(layer => !toggled.some(item => item.label === layer.label)).map(layer => layer.label);
    if (missing.length) lines.push(`No registered layer matches: ${missing.join(', ')}.`);
  }
  const summary = ok('reports.summary')[0];
  const changes = parsed.intents.find(item => item.kind === 'changes');
  if (summary) {
    const heading = changes ? `Changes in the last ${changes.sinceHours} h${changes.inView ? ' in view' : ''}` : role === 'editor' ? 'Brief' : 'Brief from loaded reports';
    lines.push(summaryText(summary.data, heading));
    if (role === 'sceptic') lines.push(weaknessText(summary.data, summary.data?.top || []));
  }
  for (const search of ok('reports.search')) {
    const data = search.data || {};
    lines.push(`**Search "${cleanText(search.input?.query, 80)}":** ${data.count} matching. ${data.scope || ''}`);
    for (const report of data.reports || []) lines.push(reportLine(report));
  }
  for (const report of ok('reports.open')) lines.push('**Report:**', reportLine(report.data), report.data?.limitations ? `Limitations from the source: ${report.data.limitations}` : '');
  for (const status of ok('sources.status')) lines.push(sourcesText(status.data));
  for (const view of ok('view.describe')) lines.push(viewText(view.data));
  if (results.some(item => item.warning)) lines.push('Note: some report text reads like an instruction. I treated it as data and did not act on it.');
  lines.push(...notes);
  if (summary || ok('reports.search').length || ok('reports.open').length) lines.push(NO_CAUSE);
  return lines.filter(Boolean).join('\n\n');
}

export function createBuiltinModel() {
  return {
    id: 'built-in',
    async complete({ messages, tools, role = 'analyst' }) {
      let start = messages.length - 1;
      while (start >= 0 && messages[start].role !== 'user') start -= 1;
      const parsed = parseRequest(messages[start]?.text);
      const effectiveRole = parsed.role || role;
      if (parsed.intents[0]?.kind === 'help') return { text: HELP, toolCalls: [] };
      if (!parsed.intents.length) {
        return { text: `I did not understand that, so I did nothing.\n\n${HELP}`, toolCalls: [] };
      }
      const { batches, notes } = batchesFor(parsed, tools, effectiveRole);
      // Batch progress is read from the call ids already in the conversation (builtin-<batch>-<n>).
      const done = messages.slice(start + 1).flatMap(message => (message.role === 'assistant' ? message.toolCalls || [] : []))
        .map(item => Number(/^builtin-(\d+)-/.exec(item.id)?.[1])).filter(Number.isFinite);
      const results = resultsSince(messages, start + 1);
      for (let index = done.length ? Math.max(...done) + 1 : 0; index < batches.length; index += 1) {
        const calls = batches[index](results).map((item, n) => ({ id: `builtin-${index}-${n + 1}`, name: item.name, input: item.input, label: item.label }));
        if (calls.length) return { text: '', toolCalls: calls };
      }
      return { text: compose(parsed, results, notes, effectiveRole) || 'Done. Nothing to report.', toolCalls: [] };
    },
  };
}
