// The agent dock. Opened by its button or Alt+A (/ and Ctrl/Cmd+K belong to search).
// Three modes share one loop: built in (no key), local model (loopback only) and server key.
// Importing this file has no side effects; nothing runs or fetches until the dock is used.
import { runAgent } from './loop.js';
import { createBuiltinModel } from './planner.js';
import { createLocalModel, createServerModel, listLocalModels, serverStatus } from './providers.js';
import { registerReadCommands } from './read-commands.js';
import { installExternalInterface } from './external.js';
import { ROLES, roleCommands, systemPrompt } from './roles.js';
import { APPROVALS, loadPrefs, savePrefs } from './prefs.js';
import { exportJson, exportMarkdown } from './run-log.js';
import { cleanText } from './untrusted.js';

const SUGGESTIONS = [
  'show cables and nuclear plants near Taiwan',
  'what changed in the last day here',
  'brief me on this area',
  'brief me on this area as sceptic',
  'which sources are down',
  'what am I looking at',
];
const MODE_LABELS = { builtin: 'Built in (no key)', local: 'Local model', server: 'Server key' };
const APPROVAL_LABELS = { 'ask-writes': 'Ask before saving or changing data', 'ask-all': 'Ask before every map change too', 'never-write': 'Never save or change data' };

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) node.append(child);
  return node;
}

// Renders answer text without innerHTML: **bold** and [label](http-url) only. Everything else is text.
export function renderRich(text) {
  const fragment = document.createDocumentFragment();
  for (const block of String(text || '').split(/\n{2,}/)) {
    const paragraph = el('div', { class: 'lm-agent-para' });
    block.split('\n').forEach((line, index) => {
      if (index) paragraph.append(el('br'));
      const pattern = /\*\*([^*]+)\*\*|\[([^\]]{1,200})\]\((https?:\/\/[^\s)]+)\)/g;
      let last = 0; let match;
      while ((match = pattern.exec(line))) {
        paragraph.append(line.slice(last, match.index));
        if (match[1]) paragraph.append(el('strong', { text: match[1] }));
        else {
          let href = null;
          try { const url = new URL(match[3]); if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) href = url.href; } catch { href = null; }
          paragraph.append(href ? el('a', { href, target: '_blank', rel: 'noopener noreferrer', text: match[2] }) : match[0]);
        }
        last = pattern.lastIndex;
      }
      paragraph.append(line.slice(last));
    });
    fragment.append(paragraph);
  }
  return fragment;
}

const short = value => { const text = JSON.stringify(value ?? {}); return text.length > 160 ? `${text.slice(0, 159)}…` : text; };

export function mountAgent({ map, host, getState, commands, announce = () => {}, storage, fetchImpl = globalThis.fetch, exposeWindow = true } = {}) {
  if (!host || !commands) throw new Error('mountAgent needs host and commands');
  let prefs = loadPrefs(storage);
  let running = null;            // { controller }
  let history = [];               // internal messages for model modes
  let lastRun = null;
  const undoStack = [];
  const pendingApprovals = new Set();
  const cleanups = [];

  // Read commands are shared with people and outside agents. Skip any the integrator already registered.
  try { cleanups.push(registerReadCommands(commands, { getState, map })); } catch (error) { if (!/already registered/.test(error.message)) throw error; }

  const status = el('span', { class: 'lm-agent-status', role: 'status' });
  const log = el('div', { class: 'lm-agent-log', role: 'log', 'aria-live': 'polite', 'aria-label': 'Conversation' });
  const stepsList = el('ol', { class: 'lm-agent-steps' });
  const stepsBox = el('details', { class: 'lm-agent-steps-box', open: true, hidden: true }, el('summary', { text: 'Steps' }), stepsList);
  const approvals = el('div', { class: 'lm-agent-approvals', 'aria-live': 'assertive' });
  const input = el('textarea', { class: 'lm-agent-input', rows: 2, maxlength: 2000, placeholder: 'Ask about the map, or tell it what to show', 'aria-label': 'Message to the map agent' });
  const send = el('button', { type: 'submit', class: 'lm-agent-primary', text: 'Send' });
  const stop = el('button', { type: 'button', text: 'Stop', disabled: true, onclick: () => stopRun('Stopped by you') });
  const undo = el('button', { type: 'button', text: 'Undo view', disabled: true, title: 'Undo the agent\'s last map change', onclick: () => undoLast() });
  const form = el('form', { class: 'lm-agent-form', onsubmit: event => { event.preventDefault(); submit(input.value); } }, input, el('div', { class: 'lm-agent-actions' }, send, stop, undo));
  input.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); submit(input.value); } });
  const suggestions = el('div', { class: 'lm-agent-suggestions', role: 'group', 'aria-label': 'Suggested requests' },
    SUGGESTIONS.map(text => el('button', { type: 'button', text, onclick: () => submit(text) })));

  const setup = el('section', { class: 'lm-agent-setup', hidden: true, 'aria-label': 'Agent setup' });
  const exportMenu = el('div', { class: 'lm-agent-export' },
    el('button', { type: 'button', text: 'Export JSON', onclick: () => download('json') }),
    el('button', { type: 'button', text: 'Export Markdown', onclick: () => download('md') }));
  const titleId = `lm-agent-title-${Math.random().toString(36).slice(2, 8)}`;
  const dock = el('section', { class: 'lm-agent-dock', role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': titleId, hidden: true },
    el('header', { class: 'lm-agent-head' },
      el('h2', { id: titleId, text: 'Map agent' }), status,
      el('div', { class: 'lm-agent-head-actions' },
        el('button', { type: 'button', text: 'Setup', 'aria-expanded': 'false', onclick: event => toggleSetup(event.currentTarget) }),
        el('button', { type: 'button', text: 'Clear', onclick: () => clearAll() }),
        el('button', { type: 'button', class: 'lm-agent-close', 'aria-label': 'Close agent', text: '×', onclick: () => close() }))),
    setup, log, approvals, suggestions, stepsBox, exportMenu, form);
  const launcher = el('button', { type: 'button', class: 'lm-agent-launcher', 'aria-expanded': 'false', 'aria-keyshortcuts': 'Alt+A', title: 'Map agent (Alt+A)', onclick: () => toggle() },
    el('span', { 'aria-hidden': 'true', text: '◆ ' }), 'Agent');
  const root = el('div', { class: 'lm-agent' }, launcher, dock);
  host.append(root);

  const onKey = event => {
    if (event.altKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyA') { event.preventDefault(); toggle(); }
    else if (event.key === 'Escape' && !dock.hidden && dock.contains(event.target)) close();
  };
  document.addEventListener('keydown', onKey);
  cleanups.push(() => document.removeEventListener('keydown', onKey));

  if (exposeWindow && typeof window !== 'undefined') cleanups.push(installExternalInterface(window, commands, { requestApproval: request => askPerson(request) }));

  renderStatus();
  say('agent', 'Ask about what is on the map. Built-in mode works with no key; answers cite the reports loaded in this page.');

  let opener = null;
  function toggle() { if (dock.hidden) open(); else close(); }

  function open() {
    opener = document.activeElement;
    dock.hidden = false; launcher.setAttribute('aria-expanded', 'true');
    input.focus();
    if (prefs.mode !== 'builtin') refreshModeStatus();
  }
  function close() {
    dock.hidden = true; launcher.setAttribute('aria-expanded', 'false');
    (opener?.isConnected && opener !== document.body ? opener : launcher).focus();
  }

  function renderStatus(extra = '') {
    const busy = running ? 'Working' : 'Ready';
    status.textContent = `${MODE_LABELS[prefs.mode]} · ${ROLES[prefs.role].name} · ${extra || busy}`;
    status.dataset.mode = prefs.mode;
  }

  function say(who, text, meta = '') {
    const item = el('div', { class: `lm-agent-msg lm-agent-${who}` },
      el('span', { class: 'lm-agent-who', text: who === 'person' ? 'You' : who === 'agent' ? 'Agent' : 'Note' }));
    item.append(who === 'agent' ? renderRich(text) : el('div', { class: 'lm-agent-para', text }));
    if (meta) item.append(el('div', { class: 'lm-agent-meta', text: meta }));
    log.append(item);
    log.scrollTop = log.scrollHeight;
  }

  function renderStep(step) {
    stepsBox.hidden = false;
    let row = stepsList.querySelector(`[data-seq="${Number(step.seq)}"]`);
    if (!row) { row = el('li', { 'data-seq': Number(step.seq) }); stepsList.append(row); }
    row.replaceChildren();
    row.dataset.state = step.waiting ? 'waiting' : step.ok ? 'ok' : 'error';
    if (step.kind === 'model') {
      row.append(el('strong', { text: 'Model' }), ` ${step.model || ''} · ${step.ok ? `${step.calls} call(s)` : cleanText(step.error, 200)} · ${step.ms} ms`);
      return;
    }
    row.append(el('code', { text: step.name }), ` ${step.effect ? `(${step.effect}) ` : ''}`,
      el('span', { class: 'lm-agent-io', text: `input ${short(step.input)}` }),
      el('span', { class: 'lm-agent-io', text: step.waiting ? 'waiting for you' : step.ok ? `result ${short(step.result)}` : `error ${cleanText(step.error, 200)}` }),
      el('span', { class: 'lm-agent-ms', text: `${step.ms ?? 0} ms${step.approved ? ' · approved by you' : ''}` }));
  }

  // The only path to approval: a person presses Approve. The model never sees or sets this.
  function askPerson({ title, effect, input: args, from = 'agent', signal }) {
    if (dock.hidden) open();
    return new Promise(resolve => {
      const done = value => { pendingApprovals.delete(entry); card.remove(); resolve(value); };
      const entry = { deny: () => done(false) };
      pendingApprovals.add(entry);
      signal?.addEventListener('abort', () => done(false), { once: true });
      const card = el('div', { class: 'lm-agent-approval', role: 'alertdialog', 'aria-label': `Approve ${title}` },
        el('p', {}, el('strong', { text: `${from === 'agent' ? 'The agent' : 'An external agent'} wants to run ${title}` }), ` (${effect}).`),
        el('pre', { text: JSON.stringify(args ?? {}, null, 2).slice(0, 1200) }),
        el('div', { class: 'lm-agent-actions' },
          el('button', { type: 'button', class: 'lm-agent-primary', text: 'Approve', onclick: () => done(true) }),
          el('button', { type: 'button', text: 'Deny', onclick: () => done(false) })));
      approvals.append(card);
      card.querySelector('button')?.focus();
      announce(`Approval needed: ${title}`);
    });
  }

  function snapshotView() {
    try {
      const center = map?.getCenter?.();
      return center ? { lat: center.lat, lon: center.lng, zoom: map.getZoom() } : null;
    } catch { return null; }
  }

  async function beforeView({ name, input: args }) {
    const view = snapshotView();
    let layers = null;
    const listCommand = commands.list().find(item => /^(?:overlays|layers)\.list$/.test(item.name));
    if (listCommand && /^(?:overlays|layers)\./.test(name)) {
      const listed = await commands.run(listCommand.name, {}, { actor: 'person' });
      const items = Array.isArray(listed.result) ? listed.result : listed.result?.overlays || listed.result?.layers || [];
      layers = new Map(items.filter(item => item?.id && typeof (item.on ?? item.visible ?? item.enabled) === 'boolean').map(item => [String(item.id), item.on ?? item.visible ?? item.enabled]));
    }
    undoStack.push({ name, input: args, view, layers });
    if (undoStack.length > 20) undoStack.shift();
    undo.disabled = false;
  }

  async function undoLast() {
    const entry = undoStack.pop();
    undo.disabled = !undoStack.length;
    if (!entry) return;
    const catalogue = commands.list();
    let message = 'Nothing to undo.';
    if (/^(?:overlays|layers)\./.test(entry.name) && entry.layers) {
      const toggler = catalogue.find(item => /^(?:overlays|layers)\.(?:toggle|set|show|enable|on)$/.test(item.name));
      const id = entry.input?.id || entry.input?.layer;
      if (toggler && id && entry.layers.has(String(id))) {
        const props = toggler.input.properties || {};
        const value = entry.layers.get(String(id));
        const args = { ...(props.id ? { id } : { layer: id }), ...(props.on ? { on: value } : props.visible ? { visible: value } : props.enabled ? { enabled: value } : {}) };
        const outcome = await commands.run(toggler.name, args, { actor: 'person' });
        message = outcome.ok ? `Restored layer ${id}.` : `Could not restore layer ${id}: ${outcome.error}`;
      } else message = 'The earlier layer state is not known, so that layer change cannot be undone here. Use the layer panel.';
    } else if (entry.view && map?.setView) {
      map.setView([entry.view.lat, entry.view.lon], entry.view.zoom);
      message = 'Moved the map back.';
    }
    say('note', message);
    announce(message);
  }

  function stopRun(reason) {
    if (!running) return;
    running.controller.abort(new Error(reason));
    for (const entry of Array.from(pendingApprovals)) entry.deny();
  }

  function clearAll() {
    stopRun('Cleared');
    history = []; lastRun = null; undoStack.length = 0; undo.disabled = true;
    log.replaceChildren(); stepsList.replaceChildren(); stepsBox.hidden = true;
    say('agent', 'Cleared. Ask a new question.');
  }

  function download(kind) {
    if (!lastRun) { say('note', 'Run something first, then export it.'); return; }
    const text = kind === 'json' ? exportJson(lastRun) : exportMarkdown(lastRun);
    const blob = new Blob([text], { type: kind === 'json' ? 'application/json' : 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const link = el('a', { href: url, download: `live-map-agent-run-${new Date(lastRun.startedAt).toISOString().replace(/[:.]/g, '-')}.${kind}` });
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function modelFor() {
    if (prefs.mode === 'local') {
      if (!prefs.localModel) throw new Error('Choose a local model in Setup first.');
      return createLocalModel({ url: prefs.localUrl, model: prefs.localModel, format: prefs.localFormat, fetchImpl });
    }
    if (prefs.mode === 'server') return createServerModel({ fetchImpl });
    return createBuiltinModel();
  }

  async function submit(raw) {
    const task = String(raw || '').trim().slice(0, 2000);
    if (!task || running) return;
    input.value = '';
    say('person', task);
    let model;
    try { model = modelFor(); } catch (error) { say('note', error.message); return; }
    const controller = new AbortController();
    running = { controller };
    send.disabled = true; stop.disabled = false;
    renderStatus();
    stepsList.replaceChildren();
    const catalogue = commands.list();
    const run = { task, mode: prefs.mode, role: prefs.role, model: model.id, startedAt: Date.now(), steps: [] };
    lastRun = run;
    try {
      const outcome = await runAgent({
        model, commands, task, role: prefs.role, system: systemPrompt(prefs.role),
        history: prefs.mode === 'builtin' ? [] : history.slice(-16),
        allow: roleCommands(prefs.role, catalogue), approval: prefs.approval,
        approve: request => askPerson({ ...request, signal: controller.signal }),
        beforeView, limits: { maxSteps: prefs.maxSteps }, signal: controller.signal,
        onEvent: event => { if (event.type === 'step') renderStep(event.step); },
      });
      Object.assign(run, { steps: outcome.steps, status: outcome.status, reason: outcome.reason, answer: outcome.answer, usage: outcome.usage, endedAt: Date.now() });
      if (prefs.mode !== 'builtin') history = outcome.status === 'done' ? outcome.messages : history;
      const meta = `${outcome.status}${outcome.reason ? `: ${outcome.reason}` : ''} · ${outcome.usage.commands} command(s) · ${outcome.usage.ms} ms`;
      if (outcome.answer) say('agent', outcome.answer, meta);
      else say('note', outcome.reason || 'The run ended without an answer.', meta);
      announce(outcome.status === 'done' ? 'Agent answered' : `Agent ${outcome.status}`);
    } finally {
      running = null; send.disabled = false; stop.disabled = true;
      renderStatus();
    }
  }

  // ---- Setup ----

  const modeStatus = {};
  function toggleSetup(button) {
    setup.hidden = !setup.hidden;
    dock.classList.toggle('lm-agent-setup-open', !setup.hidden);
    button.setAttribute('aria-expanded', String(!setup.hidden));
    if (!setup.hidden) { renderSetup(); refreshModeStatus(); }
  }

  async function refreshModeStatus() {
    if (prefs.mode === 'server' || !setup.hidden) {
      const server = await serverStatus({ fetchImpl });
      modeStatus.server = server.enabled
        ? (server.ownerAccess ? `Ready: ${server.provider}, ${server.model}` : 'Configured, but this connection is not on the owner list.')
        : `Off.${server.missing?.length ? ` Missing server variables: ${server.missing.join(', ')}.` : ` ${server.reason || ''}`}`;
    }
    if (prefs.mode === 'local' || !setup.hidden) {
      try {
        const names = await listLocalModels({ url: prefs.localUrl, format: prefs.localFormat, fetchImpl, signal: AbortSignal.timeout(4000) });
        modeStatus.local = `Connected: ${names.length} model(s).`;
        modeStatus.localModels = names;
      } catch (error) { modeStatus.local = `Not connected. ${error.message}`; modeStatus.localModels = []; }
    }
    modeStatus.builtin = 'Ready. No key, no network: plans from your words and summarises loaded reports.';
    if (!setup.hidden) renderSetup();
    renderStatus(prefs.mode === 'builtin' ? '' : (modeStatus[prefs.mode] || '').split('.')[0]);
  }

  function update(patch) {
    prefs = savePrefs(storage, { ...prefs, ...patch });
    renderStatus();
    renderSetup();
  }

  function renderSetup() {
    const modes = el('fieldset', {}, el('legend', { text: 'Mode' }),
      Object.entries(MODE_LABELS).map(([mode, label]) => el('label', { class: 'lm-agent-mode' },
        el('input', { type: 'radio', name: 'lm-agent-mode', value: mode, checked: prefs.mode === mode, onchange: () => { update({ mode }); refreshModeStatus(); } }),
        el('span', { text: label }), el('small', { text: modeStatus[mode] || (mode === 'builtin' ? 'Ready.' : 'Not checked yet.') }))));
    const role = el('label', {}, 'Role ', el('select', { onchange: event => update({ role: event.target.value }) },
      Object.values(ROLES).map(item => el('option', { value: item.id, selected: prefs.role === item.id, text: `${item.name}: ${item.purpose}` }))));
    const approval = el('label', {}, 'Approval ', el('select', { onchange: event => update({ approval: event.target.value }) },
      APPROVALS.map(value => el('option', { value, selected: prefs.approval === value, text: APPROVAL_LABELS[value] }))));
    const steps = el('label', {}, 'Step limit ', el('input', { type: 'number', min: 1, max: 20, value: prefs.maxSteps, onchange: event => update({ maxSteps: Number(event.target.value) }) }));
    const models = modeStatus.localModels || [];
    const local = el('fieldset', { class: 'lm-agent-local' }, el('legend', { text: 'Local model (this computer only, no key)' }),
      el('label', {}, 'Address ', el('input', { type: 'url', value: prefs.localUrl, spellcheck: 'false', onchange: event => update({ localUrl: event.target.value }) })),
      el('label', {}, 'Format ', el('select', { onchange: event => update({ localFormat: event.target.value }) },
        el('option', { value: 'ollama', selected: prefs.localFormat === 'ollama', text: 'Ollama (/api/chat)' }),
        el('option', { value: 'openai', selected: prefs.localFormat === 'openai', text: 'OpenAI-compatible (/v1/chat/completions)' }))),
      el('label', {}, 'Model ', models.length
        ? el('select', { onchange: event => update({ localModel: event.target.value }) }, el('option', { value: '', text: 'Choose…' }), models.map(name => el('option', { value: name, selected: prefs.localModel === name, text: name })))
        : el('input', { type: 'text', value: prefs.localModel, placeholder: 'for example llama3.1', spellcheck: 'false', onchange: event => update({ localModel: event.target.value }) })),
      el('button', { type: 'button', text: 'Check connection', onclick: () => refreshModeStatus() }),
      el('p', { class: 'lm-agent-hint', text: 'A page served over the internet needs the model server to allow its origin (OLLAMA_ORIGINS) and the site to allow loopback in its content security policy. Your browser may ask to allow access to local devices.' }));
    const server = el('p', { class: 'lm-agent-hint', text: 'Server key mode uses a key the site owner keeps in server variables. This page never asks for, accepts or stores a key.' });
    setup.replaceChildren(modes, role, approval, steps, local, server);
  }

  return {
    open, close,
    destroy() {
      stopRun('Closed');
      for (const fn of cleanups.splice(0)) { try { fn(); } catch { /* keep tearing down */ } }
      root.remove();
    },
  };
}
