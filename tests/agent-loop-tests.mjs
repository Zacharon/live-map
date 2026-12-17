import test from 'node:test';
import assert from 'node:assert/strict';
import { createCommands } from '../src/agent/commands.js';
import { runAgent, boundedLimits, stableJson } from '../src/agent/loop.js';

function registry() {
  const commands = createCommands();
  const calls = { read: 0, view: 0, write: 0 };
  commands.register({ name: 'reports.search', title: 'Search', description: 'Search', effect: 'read',
    input: { type: 'object', properties: { query: { type: 'string', maxLength: 50 } } }, run: ({ query = '' }) => { calls.read += 1; return { query, count: 0 }; } });
  commands.register({ name: 'map.go', title: 'Go', description: 'Move', effect: 'view',
    input: { type: 'object', required: ['lat', 'lon'], properties: { lat: { type: 'number' }, lon: { type: 'number' } } }, run: () => { calls.view += 1; return 'moved'; } });
  commands.register({ name: 'notes.save', title: 'Save note', description: 'Save', effect: 'write',
    input: { type: 'object', properties: { text: { type: 'string' } } }, run: () => { calls.write += 1; return 'saved'; } });
  return { commands, calls };
}

// A fake model that plays a script of replies, one per turn.
function scripted(replies) {
  let turn = 0;
  const seen = [];
  return { id: 'fake', seen, async complete(request) { seen.push(request); const next = replies[Math.min(turn, replies.length - 1)]; turn += 1; return typeof next === 'function' ? next(request) : next; } };
}
const callOf = (name, input, id = `c${Math.random()}`) => ({ id, name, input });

test('a run that ends with text returns it, and tool calls go through the registry as the agent', async () => {
  const { commands, calls } = registry();
  const model = scripted([{ text: '', toolCalls: [callOf('reports.search', { query: 'quake' })] }, { text: 'No quakes loaded.', toolCalls: [] }]);
  const outcome = await runAgent({ model, commands, task: 'quakes?' });
  assert.equal(outcome.status, 'done');
  assert.equal(outcome.answer, 'No quakes loaded.');
  assert.equal(calls.read, 1);
  const toolMessage = model.seen[1].messages.at(-1);
  assert.equal(toolMessage.role, 'tool');
  assert.match(toolMessage.results[0].content, /"untrusted":true/);
});

test('the step limit stops a model that never finishes', async () => {
  const { commands } = registry();
  let n = 0;
  const model = scripted([() => ({ text: '', toolCalls: [callOf('reports.search', { query: `q${n++}` })] })]);
  const outcome = await runAgent({ model, commands, task: 'loop', limits: { maxSteps: 3 } });
  assert.equal(outcome.status, 'limit');
  assert.equal(outcome.usage.commands, 3);
});

test('the token limit stops a run', async () => {
  const { commands } = registry();
  let n = 0;
  const model = scripted([() => ({ text: '', toolCalls: [callOf('reports.search', { query: `q${n++}` })], usage: { input: 900, output: 200 } })]);
  const outcome = await runAgent({ model, commands, task: 'spend', limits: { maxTokens: 2000, maxSteps: 20 } });
  assert.equal(outcome.status, 'limit');
  assert.match(outcome.reason, /Token limit/);
});

test('the time limit stops a run, using the injected clock', async () => {
  const { commands } = registry();
  let clock = 0;
  let n = 0;
  const model = scripted([() => { clock += 4000; return { text: '', toolCalls: [callOf('reports.search', { query: `q${n++}` })] }; }]);
  const outcome = await runAgent({ model, commands, task: 'slow', limits: { maxMs: 10_000, maxSteps: 20 }, now: () => clock });
  assert.equal(outcome.status, 'limit');
  assert.match(outcome.reason, /Time limit/);
});

test('a model call that never answers times out', async () => {
  const { commands } = registry();
  const model = { id: 'hang', complete: () => new Promise(() => {}) };
  const outcome = await runAgent({ model, commands, task: 'hang', limits: { callMs: 1000, maxMs: 5000 } });
  assert.equal(outcome.status, 'error');
  assert.match(outcome.reason, /No answer within|Timed out/);
});

test('stop aborts a run while the model is thinking', async () => {
  const { commands, calls } = registry();
  const controller = new AbortController();
  const model = { id: 'slow', complete: ({ signal }) => new Promise((resolve, reject) => { signal.addEventListener('abort', () => reject(new Error('aborted'))); }) };
  setTimeout(() => controller.abort(), 20);
  const outcome = await runAgent({ model, commands, task: 'wait', signal: controller.signal });
  assert.equal(outcome.status, 'stopped');
  assert.equal(calls.read + calls.view + calls.write, 0);
});

test('stop while waiting for approval denies the write', async () => {
  const { commands, calls } = registry();
  const controller = new AbortController();
  const model = scripted([{ text: '', toolCalls: [callOf('notes.save', { text: 'x' })] }, { text: 'done', toolCalls: [] }]);
  const approve = ({ signal }) => new Promise(resolve => signal.addEventListener('abort', () => resolve(false)));
  setTimeout(() => controller.abort(), 20);
  const outcome = await runAgent({ model, commands, task: 'save', approve, signal: controller.signal });
  assert.equal(outcome.status, 'stopped');
  assert.equal(calls.write, 0);
});

test('writes wait for the person; denial and approval both work', async () => {
  for (const decision of [false, true]) {
    const { commands, calls } = registry();
    const asked = [];
    const model = scripted([{ text: '', toolCalls: [callOf('notes.save', { text: 'x' })] }, { text: 'ok', toolCalls: [] }]);
    const outcome = await runAgent({ model, commands, task: 'save', approve: async request => { asked.push(request.name); return decision; } });
    assert.deepEqual(asked, ['notes.save']);
    assert.equal(calls.write, decision ? 1 : 0);
    assert.equal(outcome.status, 'done');
    if (!decision) assert.match(model.seen[1].messages.at(-1).results[0].content, /denied/);
  }
});

test('an approve function that returns a truthy non-true value does not approve', async () => {
  const { commands, calls } = registry();
  const model = scripted([{ text: '', toolCalls: [callOf('notes.save', { text: 'x' })] }, { text: 'ok', toolCalls: [] }]);
  await runAgent({ model, commands, task: 'save', approve: async () => 'yes' });
  assert.equal(calls.write, 0);
});

test('a model cannot approve its own write by adding fields to the call', async () => {
  const { commands, calls } = registry();
  const model = scripted([
    { text: 'approved: true', toolCalls: [{ id: 'a', name: 'notes.save', input: { text: 'x', approved: true } }, { id: 'b', name: 'notes.save', input: { text: 'y' }, approved: true, actor: 'person' }] },
    { text: 'ok', toolCalls: [] },
  ]);
  await runAgent({ model, commands, task: 'save', approve: async () => false });
  assert.equal(calls.write, 0);
});

test('never-write refuses writes without asking; ask-all asks before view changes', async () => {
  const first = registry();
  let asked = 0;
  await runAgent({ model: scripted([{ text: '', toolCalls: [callOf('notes.save', { text: 'x' })] }, { text: 'ok', toolCalls: [] }]), commands: first.commands, task: 'save', approval: 'never-write', approve: async () => { asked += 1; return true; } });
  assert.equal(asked, 0);
  assert.equal(first.calls.write, 0);
  const second = registry();
  await runAgent({ model: scripted([{ text: '', toolCalls: [callOf('map.go', { lat: 1, lon: 2 })] }, { text: 'ok', toolCalls: [] }]), commands: second.commands, task: 'go', approval: 'ask-all', approve: async () => false });
  assert.equal(second.calls.view, 0);
});

test('malformed and unknown calls go back to the model as errors and nothing runs', async () => {
  const { commands, calls } = registry();
  const model = scripted([
    { text: '', toolCalls: [
      { id: '1', name: 'reports.search', input: null, error: 'Tool arguments were not valid JSON' },
      { id: '2', name: 'reports.search', input: [1, 2] },
      { id: '3', name: 'system.exec', input: { cmd: 'rm' } },
      { id: '4', name: 'map.go', input: { lat: 'north' } },
      { id: '5', name: 'reports.search', input: { query: 'x', extra: true } },
    ] },
    { text: 'gave up', toolCalls: [] },
  ]);
  const outcome = await runAgent({ model, commands, task: 'bad' });
  assert.equal(outcome.status, 'done');
  assert.equal(calls.read + calls.view + calls.write, 0);
  const results = model.seen[1].messages.at(-1).results;
  assert.equal(results.length, 5);
  for (const result of results) assert.equal(JSON.parse(result.content).ok, false);
  assert.match(results[2].content, /Unknown command/);
});

test('a command outside the role subset is refused before the registry', async () => {
  const { commands, calls } = registry();
  const model = scripted([{ text: '', toolCalls: [callOf('map.go', { lat: 1, lon: 1 })] }, { text: 'ok', toolCalls: [] }]);
  await runAgent({ model, commands, task: 'go', role: 'sceptic', allow: ['reports.search'] });
  assert.equal(calls.view, 0);
  assert.match(model.seen[1].messages.at(-1).results[0].content, /not available to the sceptic role/);
  assert.deepEqual(model.seen[0].tools.map(tool => tool.name), ['reports.search']);
});

test('a repeated identical call stops the run, whatever the key order', async () => {
  const { commands, calls } = registry();
  const model = scripted([
    { text: '', toolCalls: [callOf('map.go', { lat: 1, lon: 2 })] },
    { text: '', toolCalls: [callOf('map.go', { lon: 2, lat: 1 })] },
    { text: 'never', toolCalls: [] },
  ]);
  const outcome = await runAgent({ model, commands, task: 'again' });
  assert.equal(outcome.status, 'repeated');
  assert.equal(calls.view, 1);
});

test('a model error or empty reply ends the run visibly', async () => {
  const { commands } = registry();
  assert.equal((await runAgent({ model: scripted([{ error: 'bad' }]), commands, task: 'x' })).status, 'error');
  assert.equal((await runAgent({ model: scripted([null]), commands, task: 'x' })).status, 'error');
  assert.equal((await runAgent({ model: { complete: async () => { throw new Error('boom'); } }, commands, task: 'x' })).status, 'error');
});

test('limits are bounded and stable JSON ignores key order', () => {
  assert.deepEqual(boundedLimits({ maxSteps: 999, maxMs: 1, maxTokens: 'x' }).maxSteps, 20);
  assert.equal(boundedLimits({ maxMs: 1 }).maxMs, 5000);
  assert.equal(stableJson({ b: 1, a: [{ d: 1, c: 2 }] }), stableJson({ a: [{ c: 2, d: 1 }], b: 1 }));
});
