// One internal conversation shape, converted to and from three wire formats.
// Shared by the browser (local model) and the server route, so both build the same requests.
//
// Internal messages:
//   { role: 'user', text }
//   { role: 'assistant', text, toolCalls: [{ id, name, input }], raw? }   raw = provider content to echo back
//   { role: 'tool', results: [{ id, name, content }] }                     content is a string
// Tools: [{ name, description, input }] where name is a registry command name such as reports.search.

const WIRE_NAME = /^[a-zA-Z0-9_-]{1,64}$/;

// Command names use dots; provider tool names may not. Registry names never contain "_", so this is reversible.
export const toWireName = name => String(name).replace(/\./g, '__');
export const fromWireName = name => String(name).replace(/__/g, '.');

function parseArguments(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return { input: value };
  if (typeof value !== 'string') return { input: null, error: 'Tool arguments must be a JSON object' };
  if (!value.trim()) return { input: {} };
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? { input: parsed } : { input: null, error: 'Tool arguments must be a JSON object' };
  } catch {
    return { input: null, error: 'Tool arguments were not valid JSON' };
  }
}

function call(id, wireName, rawArguments, index) {
  const { input, error } = parseArguments(rawArguments);
  const name = typeof wireName === 'string' && WIRE_NAME.test(wireName) ? fromWireName(wireName) : String(wireName || '').slice(0, 80);
  return { id: typeof id === 'string' && id ? id.slice(0, 80) : `call-${index + 1}`, name, input, error };
}

// ---- OpenAI-compatible chat completions (also Ollama /v1 and most local servers) ----

export function toOpenAI({ system, messages, tools }) {
  const out = [{ role: 'system', content: system }];
  for (const message of messages) {
    if (message.role === 'user') out.push({ role: 'user', content: message.text });
    else if (message.role === 'assistant') {
      const entry = { role: 'assistant', content: message.text || '' };
      if (message.toolCalls?.length) entry.tool_calls = message.toolCalls.map(item => ({ id: item.id, type: 'function', function: { name: toWireName(item.name), arguments: JSON.stringify(item.input ?? {}) } }));
      out.push(entry);
    } else if (message.role === 'tool') {
      for (const result of message.results) out.push({ role: 'tool', tool_call_id: result.id, content: result.content });
    }
  }
  return {
    messages: out,
    tools: tools.map(tool => ({ type: 'function', function: { name: toWireName(tool.name), description: tool.description, parameters: tool.input } })),
  };
}

export function fromOpenAI(body) {
  const choice = body?.choices?.[0];
  const message = choice?.message;
  if (!message) return { error: 'The model returned no message' };
  const toolCalls = (Array.isArray(message.tool_calls) ? message.tool_calls : []).slice(0, 8)
    .map((item, index) => call(item?.id, item?.function?.name, item?.function?.arguments, index));
  return {
    text: typeof message.content === 'string' ? message.content : '',
    toolCalls,
    usage: { input: Number(body.usage?.prompt_tokens) || 0, output: Number(body.usage?.completion_tokens) || 0 },
    stop: choice.finish_reason || null,
  };
}

// ---- Ollama native /api/chat ----

export function toOllama({ system, messages, tools }) {
  const out = [{ role: 'system', content: system }];
  for (const message of messages) {
    if (message.role === 'user') out.push({ role: 'user', content: message.text });
    else if (message.role === 'assistant') {
      const entry = { role: 'assistant', content: message.text || '' };
      if (message.toolCalls?.length) entry.tool_calls = message.toolCalls.map(item => ({ function: { name: toWireName(item.name), arguments: item.input ?? {} } }));
      out.push(entry);
    } else if (message.role === 'tool') {
      for (const result of message.results) out.push({ role: 'tool', tool_name: toWireName(result.name), content: result.content });
    }
  }
  return {
    messages: out,
    tools: tools.map(tool => ({ type: 'function', function: { name: toWireName(tool.name), description: tool.description, parameters: tool.input } })),
  };
}

export function fromOllama(body) {
  const message = body?.message;
  if (!message) return { error: 'The model returned no message' };
  const toolCalls = (Array.isArray(message.tool_calls) ? message.tool_calls : []).slice(0, 8)
    .map((item, index) => call(item?.id, item?.function?.name, item?.function?.arguments, index));
  return {
    text: typeof message.content === 'string' ? message.content : '',
    toolCalls,
    usage: { input: Number(body.prompt_eval_count) || 0, output: Number(body.eval_count) || 0 },
    stop: body.done_reason || null,
  };
}

// ---- Anthropic Messages API ----

const ANTHROPIC_ECHO_TYPES = new Set(['text', 'tool_use', 'thinking', 'redacted_thinking', 'fallback']);
// Block types the API wants left out when they come before the last fallback block of a turn.
const OMIT_BEFORE_FALLBACK = new Set(['thinking', 'redacted_thinking', 'tool_use']);
const MAX_TOOL_CALLS = 8;

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const modelRef = value => isPlainObject(value) && typeof value.model === 'string' && value.model.length > 0 && value.model.length <= 100;

function echoableBlock(block) {
  if (!isPlainObject(block) || !ANTHROPIC_ECHO_TYPES.has(block.type)) return false;
  // A fallback block marks where a declined model handed over: { type, from: { model }, to: { model } }.
  return block.type !== 'fallback' || (modelRef(block.from) && modelRef(block.to));
}

// Assistant content from an earlier response, echoed so thinking blocks stay valid. Blocks are never
// rewritten. After a server-side fallback, thinking, redacted_thinking and tool_use blocks that come
// before the last fallback block are left out and the fallback block stays where it appeared, as the
// Messages API asks for echoed fallback turns. Applying this twice gives the same result.
export function safeAnthropicRaw(raw) {
  if (!Array.isArray(raw) || raw.length > 20 || !raw.every(echoableBlock)) return null;
  const boundary = raw.findLastIndex(block => block.type === 'fallback');
  return boundary < 0 ? raw : raw.filter((block, index) => index >= boundary || !OMIT_BEFORE_FALLBACK.has(block.type));
}

export function toAnthropic({ system, messages, tools }) {
  const out = [];
  for (const message of messages) {
    if (message.role === 'user') out.push({ role: 'user', content: [{ type: 'text', text: message.text }] });
    else if (message.role === 'assistant') {
      const raw = safeAnthropicRaw(message.raw);
      if (raw) { out.push({ role: 'assistant', content: raw }); continue; }
      const content = [];
      if (message.text) content.push({ type: 'text', text: message.text });
      for (const item of message.toolCalls || []) content.push({ type: 'tool_use', id: item.id, name: toWireName(item.name), input: item.input ?? {} });
      if (content.length) out.push({ role: 'assistant', content });
    } else if (message.role === 'tool') {
      // Every result of one assistant turn goes back in a single user message.
      out.push({ role: 'user', content: message.results.map(result => ({ type: 'tool_result', tool_use_id: result.id, content: result.content, ...(result.isError ? { is_error: true } : {}) })) });
    }
  }
  return {
    system,
    messages: out,
    tools: tools.map(tool => ({ name: toWireName(tool.name), description: tool.description, input_schema: tool.input })),
  };
}

export function fromAnthropic(body) {
  if (!Array.isArray(body?.content)) return { error: 'The model returned no content' };
  if (body.stop_reason === 'refusal') return { text: 'The model declined this request.', toolCalls: [], usage: usageOf(body), stop: 'refusal' };
  let raw = safeAnthropicRaw(body.content);
  // Tool calls come from the content that is echoed back, so every echoed tool_use gets a result.
  const blocks = raw || body.content;
  const text = blocks.filter(block => block?.type === 'text').map(block => block.text).join('\n');
  const uses = blocks.filter(block => block?.type === 'tool_use');
  // More calls than the loop runs would leave a tool_use without a result; echo a rebuilt turn instead.
  if (uses.length > MAX_TOOL_CALLS) raw = null;
  const toolCalls = uses.slice(0, MAX_TOOL_CALLS).map((block, index) => call(block.id, block.name, block.input, index));
  return { text, toolCalls, usage: usageOf(body), stop: body.stop_reason || null, raw };
}

function usageOf(body) {
  return { input: Number(body?.usage?.input_tokens) || 0, output: Number(body?.usage?.output_tokens) || 0 };
}
