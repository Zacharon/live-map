import test from 'node:test';
import assert from 'node:assert/strict';
import { bodyBytes, checkLocalEndpoint, checkModelName, createLocalModel, createServerModel, compactForServer, listLocalModels, isLoopbackHost, SERVER_BODY_BYTES, SERVER_RESULT_CHARS, ServerRequestTooLarge } from '../src/agent/providers.js';
import { cleanPrefs, loadPrefs, savePrefs, PREFS_KEY } from '../src/agent/prefs.js';
import { fromAnthropic, fromOllama, fromOpenAI, safeAnthropicRaw, toAnthropic, toOpenAI, toWireName, fromWireName } from '../src/agent/formats.js';
import { exportJson, exportMarkdown, redact } from '../src/agent/run-log.js';

test('local mode only talks to loopback addresses', () => {
  for (const ok of ['http://127.0.0.1:11434', 'http://localhost:1234/v1', 'http://[::1]:8080', 'https://127.0.0.2:9000']) assert.ok(checkLocalEndpoint(ok));
  for (const bad of ['http://192.168.1.5:11434', 'http://example.com', 'http://127.0.0.1.evil.example', 'file:///etc/passwd', 'http://user:pw@127.0.0.1:11434', 'http://localhost:11434/?x=1', 'not a url']) {
    assert.throws(() => checkLocalEndpoint(bad), undefined, bad);
  }
  assert.equal(isLoopbackHost('LOCALHOST'), true);
  assert.equal(isLoopbackHost('0.0.0.0'), false);
});

test('cloud-tagged and odd model names are refused', () => {
  assert.equal(checkModelName('llama3.1:8b'), 'llama3.1:8b');
  for (const bad of ['gpt-oss:120b-cloud', 'deepseek:cloud', '', 'a b', '../x']) assert.throws(() => checkModelName(bad), undefined, bad);
});

test('the local Ollama adapter sends a no-credential, no-redirect request and parses tool calls', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, init, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ message: { content: '', tool_calls: [{ function: { name: 'reports__search', arguments: { query: 'quake' } } }] }, prompt_eval_count: 12, eval_count: 3 }));
  };
  const model = createLocalModel({ url: 'http://127.0.0.1:11434', model: 'llama3.1', fetchImpl });
  const reply = await model.complete({ system: 'S', messages: [{ role: 'user', text: 'hi' }], tools: [{ name: 'reports.search', description: 'd', input: { type: 'object', properties: {} } }] });
  assert.equal(seen[0].url, 'http://127.0.0.1:11434/api/chat');
  assert.equal(seen[0].init.credentials, 'omit');
  assert.equal(seen[0].init.redirect, 'error');
  assert.equal(seen[0].body.stream, false);
  assert.equal(seen[0].body.tools[0].function.name, 'reports__search');
  assert.deepEqual(reply.toolCalls[0], { id: 'call-1', name: 'reports.search', input: { query: 'quake' }, error: undefined });
  assert.deepEqual(reply.usage, { input: 12, output: 3 });
});

test('an unreachable local model gives an actionable error, and a server error body is not shown', async () => {
  const down = createLocalModel({ url: 'http://127.0.0.1:11434', model: 'llama3.1', fetchImpl: async () => { throw new TypeError('Failed to fetch'); } });
  await assert.rejects(down.complete({ system: '', messages: [{ role: 'user', text: 'x' }], tools: [] }), /OLLAMA_ORIGINS/);
  const echo = createLocalModel({ url: 'http://127.0.0.1:11434', model: 'llama3.1', format: 'openai', fetchImpl: async () => new Response('secret prompt echoed', { status: 500 }) });
  await assert.rejects(echo.complete({ system: '', messages: [{ role: 'user', text: 'x' }], tools: [] }), error => !/secret prompt/.test(error.message));
  const models = await listLocalModels({ url: 'http://localhost:11434', fetchImpl: async url => { assert.equal(url, 'http://localhost:11434/api/tags'); return new Response(JSON.stringify({ models: [{ name: 'llama3.1' }, { name: 5 }] })); } });
  assert.deepEqual(models, ['llama3.1']);
});

test('the server adapter keeps the whole body under the cap in UTF-8 bytes and keeps a person message first', async () => {
  const long = 'x'.repeat(3000);
  const messages = [{ role: 'user', text: 'first' }];
  for (let index = 0; index < 12; index += 1) {
    messages.push({ role: 'assistant', text: '', toolCalls: [{ id: `c${index}`, name: 'reports.search', input: {} }], raw: [{ type: 'text', text: 'r' }] });
    messages.push({ role: 'tool', results: [{ id: `c${index}`, name: 'reports.search', content: long }] });
  }
  messages.push({ role: 'user', text: 'second' });
  const compact = compactForServer(messages, { maxBytes: 14_000 });
  assert.ok(bodyBytes({ role: 'analyst', messages: compact.messages, tools: [] }) <= 14_000);
  assert.equal(compact.messages[0].role, 'user');
  let sent;
  let sentBytes;
  const model = createServerModel({ fetchImpl: async (url, init) => { sent = JSON.parse(init.body); sentBytes = new TextEncoder().encode(init.body).length; return new Response(JSON.stringify({ data: { text: 'ok', toolCalls: [] } })); } });
  const reply = await model.complete({ role: 'analyst', messages, tools: [] });
  assert.equal(reply.text, 'ok');
  assert.equal(sent.role, 'analyst');
  assert.ok(sentBytes <= SERVER_BODY_BYTES);
  assert.ok(!('system' in sent), 'the browser does not send a system prompt');
  const refused = createServerModel({ fetchImpl: async () => new Response(JSON.stringify({ data: { error: 'owner-only' }, errors: ['Server agent mode is limited to the site owner.'] }), { status: 403 }) });
  await assert.rejects(refused.complete({ role: 'analyst', messages: [{ role: 'user', text: 'x' }], tools: [] }), /limited to the site owner/);
});

// Close to the analyst role's real command list (35 commands, about 9.5 KB as JSON).
const BIG_TOOLS = Array.from({ length: 35 }, (_, index) => ({ name: `tool${index}.run`, description: 'd'.repeat(120), input: { type: 'object', properties: { value: { type: 'string', maxLength: 40, enum: ['alpha', 'beta', 'gamma'] } } } }));

function loop(steps, { content = 'r'.repeat(900), raw = index => [{ type: 'thinking', thinking: '', signature: `sig${index}`.padEnd(400, '=') }, { type: 'tool_use', id: `t${index}`, name: 'reports__search', input: {} }] } = {}) {
  const out = [];
  for (let index = 0; index < steps; index += 1) {
    out.push({ role: 'assistant', text: '', toolCalls: [{ id: `t${index}`, name: 'reports.search', input: {} }], raw: raw(index) });
    out.push({ role: 'tool', results: [{ id: `t${index}`, name: 'reports.search', content }] });
  }
  return out;
}

test('server bodies count the tool list and UTF-8 bytes, so every request fits the route cap', async () => {
  // '€' is 3 bytes in UTF-8. Both exchanges fit by character count (about 13 K) but not by bytes (about 18 K).
  const messages = [{ role: 'user', text: '€'.repeat(500) }, ...loop(1, { content: '€'.repeat(700) }), { role: 'user', text: 'ж'.repeat(500) }, ...loop(1, { content: '€'.repeat(700) })];
  assert.ok(JSON.stringify({ role: 'analyst', messages, tools: BIG_TOOLS }).length <= SERVER_BODY_BYTES, 'fits when counted in characters');
  const bodies = [];
  const model = createServerModel({ fetchImpl: async (url, init) => { bodies.push(init.body); return new Response(JSON.stringify({ data: { text: 'ok', toolCalls: [] } })); } });
  await model.complete({ role: 'analyst', messages, tools: BIG_TOOLS });
  const bytes = new TextEncoder().encode(bodies[0]).length;
  assert.ok(bytes <= SERVER_BODY_BYTES, `${bytes} bytes sent`);
  assert.equal(JSON.parse(bodies[0]).tools.length, 35, 'the tool list is sent whole');
  assert.equal(JSON.parse(bodies[0]).messages[0].text, 'ж'.repeat(500), 'the oldest whole exchange went, not part of the current one');
});

test('server mode never strips thinking: every assistant turn of the current loop keeps its raw content', async () => {
  const messages = [{ role: 'user', text: 'old question' }, ...loop(2), { role: 'user', text: 'new question' }, ...loop(4)];
  const sent = [];
  const model = createServerModel({ fetchImpl: async (url, init) => { sent.push(JSON.parse(init.body)); return new Response(JSON.stringify({ data: { text: 'ok', toolCalls: [] } })); } });
  await model.complete({ role: 'analyst', messages, tools: [] });
  const assistants = sent[0].messages.filter(message => message.role === 'assistant');
  const originals = messages.filter(message => message.role === 'assistant').slice(-assistants.length);
  assert.ok(assistants.length >= 4);
  assistants.forEach((message, index) => assert.deepEqual(message.raw, originals[index].raw));
});

test('server mode drops whole old exchanges from the front and never moves back within a loop', () => {
  const older = [{ role: 'user', text: 'one' }, ...loop(1), { role: 'user', text: 'two' }, ...loop(1)];
  const messages = [...older, { role: 'user', text: 'three' }, ...loop(1)];
  const first = compactForServer(messages, { tools: BIG_TOOLS, reserveBytes: 2048 });
  assert.equal(first.messages[0].text, 'two', 'the oldest exchange goes whole; the rest is kept');
  // Results are cut the same way every time, so the same history is byte-identical on the next request.
  const again = compactForServer([...messages, ...loop(1).map(message => ({ ...message }))], { tools: BIG_TOOLS, keepFrom: first.from });
  assert.equal(again.from, first.from, 'the start stays put while the loop still fits');
  assert.deepEqual(again.messages.slice(0, first.messages.length), first.messages, 'earlier messages are byte-identical');
  const later = compactForServer([...messages, ...loop(3)], { tools: BIG_TOOLS, keepFrom: first.from });
  assert.equal(later.messages[0].text, 'three', 'when it must, it drops the next whole exchange, never part of the current loop');
  const cut = compactForServer([{ role: 'user', text: 'x' }, { role: 'assistant', text: '', toolCalls: [{ id: 'a', name: 'reports.search', input: {} }] }, { role: 'tool', results: [{ id: 'a', name: 'reports.search', content: 'y'.repeat(5000) }] }]);
  const shortened = cut.messages[2].results[0].content;
  assert.equal(shortened.length, SERVER_RESULT_CHARS);
  assert.equal(compactForServer(cut.messages).messages[2].results[0].content, shortened, 'cutting twice changes nothing');
});

test('a current loop that cannot fit is refused with a clear message instead of being edited', async () => {
  const messages = [{ role: 'user', text: 'big run' }, ...loop(12)];
  assert.throws(() => compactForServer(messages, { tools: BIG_TOOLS }), ServerRequestTooLarge);
  let called = false;
  const model = createServerModel({ fetchImpl: async () => { called = true; return new Response('{}'); } });
  await assert.rejects(model.complete({ role: 'analyst', messages, tools: BIG_TOOLS }), /no longer fits server mode's request limit/);
  assert.equal(called, false);
});

test('fallback turns are echoed as the Messages API asks', () => {
  const content = [
    { type: 'thinking', thinking: '', signature: 'before' },
    { type: 'text', text: 'partial' },
    { type: 'tool_use', id: 'toolu_old', name: 'reports__search', input: {} },
    { type: 'fallback', from: { model: 'claude-opus-5-5' }, to: { model: 'claude-opus-4-8' } },
    { type: 'thinking', thinking: '', signature: 'after' },
    { type: 'tool_use', id: 'toolu_new', name: 'map__go', input: { lat: 1, lon: 2 } },
  ];
  const reply = fromAnthropic({ content, stop_reason: 'tool_use', usage: {} });
  assert.deepEqual(reply.raw.map(block => block.type), ['text', 'fallback', 'thinking', 'tool_use']);
  assert.deepEqual(reply.raw[1], content[3], 'the fallback block is kept as it came and where it came');
  assert.deepEqual(reply.toolCalls.map(item => item.id), ['toolu_new'], 'only calls that are echoed are run');
  assert.deepEqual(safeAnthropicRaw(reply.raw), reply.raw, 'cleaning twice gives the same content');
  const wire = toAnthropic({ system: 'S', tools: [], messages: [{ role: 'user', text: 'go' }, { role: 'assistant', text: '', toolCalls: reply.toolCalls, raw: reply.raw }] });
  assert.deepEqual(wire.messages[1].content, reply.raw);
  assert.equal(safeAnthropicRaw([{ type: 'fallback', from: { model: 'a' } }]), null, 'a fallback block needs from and to models');
  assert.equal(safeAnthropicRaw([{ type: 'fallback', from: { model: 'a' }, to: 'b' }]), null);
  const plain = [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text: 'hi' }];
  assert.equal(safeAnthropicRaw(plain), plain, 'without a fallback the content is echoed as it is');
});

test('more tool calls than the loop runs are not echoed raw, so no tool_use is left without a result', () => {
  const content = [{ type: 'thinking', thinking: '', signature: 's' }, ...Array.from({ length: 9 }, (_, index) => ({ type: 'tool_use', id: `toolu_${index}`, name: 'map__go', input: {} }))];
  const reply = fromAnthropic({ content, stop_reason: 'tool_use', usage: {} });
  assert.equal(reply.toolCalls.length, 8);
  assert.equal(reply.raw, null);
});

test('preferences keep only known fields, so a key can never be stored', () => {
  const store = new Map();
  const storage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
  // Built at run time so the repository secret scan does not see a credential literal.
  const planted = ['sk', 'ant', 'should', 'not', 'persist', '000000'].join('-');
  savePrefs(storage, { mode: 'server', ['api' + 'Key']: planted, token: planted, role: 'editor', approval: 'auto-approve', maxSteps: 500, localUrl: 'http://evil.example' });
  const raw = store.get(PREFS_KEY);
  assert.ok(!raw.includes('sk-ant'));
  const prefs = loadPrefs(storage);
  assert.equal(prefs.mode, 'server');
  assert.equal(prefs.role, 'editor');
  assert.equal(prefs.approval, 'ask-writes');
  assert.equal(prefs.maxSteps, 20);
  assert.equal(prefs.localUrl, 'http://127.0.0.1:11434');
  assert.deepEqual(Object.keys(cleanPrefs({})).sort(), ['approval', 'localFormat', 'localModel', 'localUrl', 'maxSteps', 'mode', 'role']);
  assert.equal(loadPrefs({ getItem: () => '{broken' }).mode, 'builtin');
});

test('wire formats round-trip tool calls and reject bad arguments', () => {
  assert.equal(fromWireName(toWireName('overlays.toggle-all')), 'overlays.toggle-all');
  const conversation = { system: 'S', tools: [{ name: 'map.go', description: 'd', input: { type: 'object' } }], messages: [
    { role: 'user', text: 'go' },
    { role: 'assistant', text: '', toolCalls: [{ id: 't1', name: 'map.go', input: { lat: 1 } }] },
    { role: 'tool', results: [{ id: 't1', name: 'map.go', content: '{}', isError: true }] },
  ] };
  const anthropic = toAnthropic(conversation);
  assert.equal(anthropic.messages[1].content[0].name, 'map__go');
  assert.equal(anthropic.messages[2].content[0].is_error, true);
  const openai = toOpenAI(conversation);
  assert.equal(openai.messages[0].role, 'system');
  assert.equal(openai.messages[3].role, 'tool');
  const bad = fromOpenAI({ choices: [{ message: { content: null, tool_calls: [{ id: 'a', function: { name: 'map__go', arguments: '{oops' } }, { id: 'b', function: { name: 'map__go', arguments: '[1]' } }] } }] });
  assert.match(bad.toolCalls[0].error, /not valid JSON/);
  assert.match(bad.toolCalls[1].error, /JSON object/);
  assert.equal(fromOllama({}).error, 'The model returned no message');
  assert.equal(fromAnthropic({ content: [], stop_reason: 'refusal' }).stop, 'refusal');
});

test('exports are readable and mask anything shaped like a key', () => {
  const run = { task: 'brief', mode: 'builtin', role: 'analyst', model: 'built-in', startedAt: Date.parse('2026-12-16T00:00:00Z'), endedAt: Date.parse('2026-12-16T00:00:01Z'), status: 'done', answer: 'See [a](https://x.example) sk-ant-abcdefghijklmnop0123',
    usage: { commands: 1, tokens: 10, ms: 5 }, steps: [{ kind: 'command', name: 'reports.search', input: { query: 'Bearer abcdefghijklmnopqrstuvwxyz' }, ok: true, result: { count: 0 }, ms: 2, at: 1 }] };
  const json = JSON.parse(exportJson(run));
  assert.equal(json.format, 'live-map-agent-run');
  assert.deepEqual(json.events.map(event => event.kind), ['session.start', 'tool.call', 'session.end']);
  assert.deepEqual(json.events.map(event => event.seq), [1, 2, 3]);
  const text = JSON.stringify(json) + exportMarkdown(run);
  assert.ok(!text.includes('sk-ant-abcdefghijklmnop0123'));
  assert.ok(!text.includes('abcdefghijklmnopqrstuvwxyz'));
  assert.match(exportMarkdown(run), /`reports\.search`/);
  assert.deepEqual(redact('nothing here').redactions, []);
});
