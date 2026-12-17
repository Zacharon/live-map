// The agent loop. Every mode (built in, local model, server key) runs through here, so limits,
// approval and the step list behave the same whatever produces the tool calls.
// Tool calls reach the page only through commands.run with actor 'agent'. The approval decision
// comes from the person through `approve`; nothing the model writes can set it.
import { wrapToolResult } from './untrusted.js';

export const LIMITS = Object.freeze({
  maxSteps: { min: 1, max: 20, fallback: 8 },
  maxMs: { min: 5_000, max: 300_000, fallback: 90_000 },
  maxTokens: { min: 1_000, max: 200_000, fallback: 24_000 },
  callMs: { min: 1_000, max: 120_000, fallback: 45_000 },
});

export function boundedLimits(input = {}) {
  const out = {};
  for (const [key, { min, max, fallback }] of Object.entries(LIMITS)) {
    const value = Number(input[key]);
    out[key] = Number.isFinite(value) ? Math.min(max, Math.max(min, Math.trunc(value))) : fallback;
  }
  return out;
}

// Key order must not matter when spotting a repeated call.
export function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  return JSON.stringify(value ?? null);
}

const estimateTokens = value => Math.ceil(JSON.stringify(value ?? '').length / 4);

function withTimeout(promiseFactory, ms, parentSignal) {
  const controller = new AbortController();
  const onAbort = () => controller.abort(parentSignal.reason);
  if (parentSignal) {
    if (parentSignal.aborted) controller.abort(parentSignal.reason);
    else parentSignal.addEventListener('abort', onAbort, { once: true });
  }
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => { controller.abort(new Error('timeout')); reject(new Error(`No answer within ${Math.round(ms / 1000)} s`)); }, ms);
  });
  const aborted = new Promise((_, reject) => {
    controller.signal.addEventListener('abort', () => reject(new Error(parentSignal?.aborted ? 'Stopped' : 'Timed out')), { once: true });
  });
  return Promise.race([promiseFactory(controller.signal), timeout, aborted]).finally(() => {
    clearTimeout(timer);
    parentSignal?.removeEventListener('abort', onAbort);
  });
}

/**
 * @param {object} options
 * @param {{ complete: Function, id?: string }} options.model  complete({ system, role, messages, tools, signal }) → { text, toolCalls, usage, raw, error }
 * @param {{ list: Function, run: Function }} options.commands  the shared registry
 * @param {string} options.task  the person's request
 * @param {Array} [options.history]  earlier internal messages of this conversation
 * @param {string[]} [options.allow]  command names this role may use; default all registered
 * @param {'ask-writes'|'ask-all'|'never-write'} [options.approval]
 * @param {(request) => Promise<boolean>} [options.approve]  asks the person; resolves true only on their click
 * @param {(call) => void|Promise<void>} [options.beforeView]  lets the dock record an undo point
 * @param {(event) => void} [options.onEvent]
 */
export async function runAgent({ model, commands, task, history = [], system = '', role = 'analyst', allow, approval = 'ask-writes',
  approve = async () => false, beforeView, onEvent = () => {}, limits: rawLimits, signal, now = () => Date.now() }) {
  const limits = boundedLimits(rawLimits);
  const started = now();
  const catalogue = new Map(commands.list().map(item => [item.name, item]));
  const allowed = new Set((allow || [...catalogue.keys()]).filter(name => catalogue.has(name)));
  const tools = [...allowed].map(name => catalogue.get(name)).map(({ name, description, input }) => ({ name, description, input }));
  const messages = [...history, { role: 'user', text: String(task || '').slice(0, 2000) }];
  const steps = [];
  const seen = new Set();
  let stepSeq = 0;
  let tokens = 0;
  let commandCount = 0;

  const emit = event => { try { onEvent(event); } catch { /* a broken listener must not stop the run */ } };
  const finish = (status, answer, reason = '') => {
    const outcome = { status, reason, answer, steps, messages, usage: { tokens, commands: commandCount, ms: now() - started } };
    emit({ type: 'done', outcome });
    return outcome;
  };
  const step = entry => { stepSeq += 1; const item = { seq: stepSeq, at: now(), ...entry }; steps.push(item); emit({ type: 'step', step: item }); return item; };

  for (let turn = 0; turn <= limits.maxSteps; turn += 1) {
    if (signal?.aborted) return finish('stopped', '', 'Stopped by you');
    if (now() - started > limits.maxMs) return finish('limit', '', `Time limit of ${Math.round(limits.maxMs / 1000)} s reached`);
    if (tokens > limits.maxTokens) return finish('limit', '', `Token limit of ${limits.maxTokens} reached`);

    const callStarted = now();
    let reply;
    try {
      const remaining = Math.max(1_000, Math.min(limits.callMs, limits.maxMs - (now() - started)));
      reply = await withTimeout(callSignal => model.complete({ system, role, messages: [...messages], tools, signal: callSignal }), remaining, signal);
    } catch (error) {
      if (signal?.aborted) return finish('stopped', '', 'Stopped by you');
      step({ kind: 'model', ok: false, error: String(error?.message || 'Model failed').slice(0, 200), ms: now() - callStarted });
      return finish('error', '', String(error?.message || 'Model failed').slice(0, 200));
    }
    if (!reply || reply.error) {
      step({ kind: 'model', ok: false, error: String(reply?.error || 'No reply').slice(0, 200), ms: now() - callStarted });
      return finish('error', '', String(reply?.error || 'No reply').slice(0, 200));
    }
    const used = (reply.usage?.input || 0) + (reply.usage?.output || 0);
    tokens += used || estimateTokens(messages.at(-1)) + estimateTokens(reply.text) + estimateTokens(reply.toolCalls);
    const toolCalls = Array.isArray(reply.toolCalls) ? reply.toolCalls : [];
    step({ kind: 'model', ok: true, model: model.id || 'model', text: String(reply.text || '').slice(0, 400), calls: toolCalls.length, ms: now() - callStarted, tokens: used || null });
    messages.push({ role: 'assistant', text: reply.text || '', toolCalls, raw: reply.raw });

    if (!toolCalls.length) return finish('done', String(reply.text || '').trim());
    if (tokens > limits.maxTokens) return finish('limit', String(reply.text || '').trim(), `Token limit of ${limits.maxTokens} reached`);

    const results = [];
    for (const toolCall of toolCalls) {
      const result = await runCall(toolCall);
      if (result.stop) {
        // Answer every pending call so a resumed conversation stays well formed.
        results.push({ id: toolCall.id, name: toolCall.name, content: wrapToolResult(toolCall.name, { ok: false, error: result.stop }), isError: true });
        for (const rest of toolCalls.slice(toolCalls.indexOf(toolCall) + 1)) results.push({ id: rest.id, name: rest.name, content: wrapToolResult(rest.name, { ok: false, error: 'Not run: the run stopped' }), isError: true });
        messages.push({ role: 'tool', results });
        return finish(result.status, '', result.stop);
      }
      results.push({ id: toolCall.id, name: toolCall.name, content: result.content, isError: !result.ok });
    }
    messages.push({ role: 'tool', results });
  }
  return finish('limit', '', `Step limit of ${limits.maxSteps} reached`);

  async function runCall(toolCall) {
    const callStarted = now();
    const { name } = toolCall;
    const input = toolCall.input;
    const record = (ok, error, result, extra = {}) => step({ kind: 'command', name, input, ok, error, result, ms: now() - callStarted, ...extra });
    if (signal?.aborted) return { stop: 'Stopped by you', status: 'stopped' };
    if (toolCall.error || !input || typeof input !== 'object' || Array.isArray(input)) {
      const error = toolCall.error || 'Tool arguments must be a JSON object';
      record(false, error);
      return { ok: false, content: wrapToolResult(name, { ok: false, error }) };
    }
    if (!allowed.has(name)) {
      const error = catalogue.has(name) ? `${name} is not available to the ${role} role` : `Unknown command: ${String(name).slice(0, 80)}`;
      record(false, error);
      return { ok: false, content: wrapToolResult(name, { ok: false, error }) };
    }
    const key = `${name} ${stableJson(input)}`;
    if (seen.has(key)) {
      record(false, 'Repeated an identical call');
      return { stop: 'The model repeated an identical call, so the run stopped', status: 'repeated' };
    }
    seen.add(key);
    if (commandCount >= limits.maxSteps) return { stop: `Step limit of ${limits.maxSteps} reached`, status: 'limit' };
    commandCount += 1;

    const meta = catalogue.get(name);
    let approved = false;
    let pending = null;
    const needsPerson = meta.effect === 'write' || (approval === 'ask-all' && meta.effect === 'view');
    if (meta.effect === 'write' && approval === 'never-write') {
      record(false, 'Writes are switched off in your agent settings');
      return { ok: false, content: wrapToolResult(name, { ok: false, error: 'Writes are switched off by the person. Do not retry.' }) };
    }
    if (needsPerson) {
      pending = record(null, null, null, { waiting: true, effect: meta.effect });
      approved = (await approve({ name, title: meta.title, effect: meta.effect, input, signal })) === true;
      pending.waiting = false;
      if (signal?.aborted) {
        Object.assign(pending, { ok: false, error: 'Stopped by you' });
        emit({ type: 'step', step: pending });
        return { stop: 'Stopped by you', status: 'stopped' };
      }
      if (!approved) {
        pending.ok = false; pending.error = 'Denied by you';
        emit({ type: 'step', step: pending });
        return { ok: false, content: wrapToolResult(name, { ok: false, error: 'The person denied this command. Do not retry it.' }) };
      }
    }
    if (meta.effect === 'view') { try { await beforeView?.({ name, input }); } catch { /* undo point is best effort */ } }
    // approved is true only when the person clicked Approve above.
    const outcome = await commands.run(name, input, { actor: 'agent', approved: meta.effect === 'write' ? approved : false });
    const done = { ok: outcome.ok, error: outcome.ok ? undefined : outcome.error, result: outcome.ok ? outcome.result : undefined, effect: meta.effect, approved: approved || undefined };
    if (pending) { Object.assign(pending, done, { ms: now() - callStarted }); emit({ type: 'step', step: pending }); } else record(done.ok, done.error, done.result, { effect: done.effect, approved: done.approved });
    return { ok: outcome.ok, content: wrapToolResult(name, outcome) };
  }
}
