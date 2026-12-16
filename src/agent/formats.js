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

const ANTHROPIC_ECHO_TYPES = new Set(['text', 'tool_use', 'thinking', 'redacted_thinking']);

// Assistant content from an earlier response, echoed unchanged so thinking blocks stay valid.
export function safeAnthropicRaw(raw) {
  if (!Array.isArray(raw) || raw.length > 20) return null;
  return raw.every(block => block && typeof block === 'object' && ANTHROPIC_ECHO_TYPES.has(block.type)) ? raw : null;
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
  const text = body.content.filter(block => block?.type === 'text').map(block => block.text).join('\n');
  const toolCalls = body.content.filter(block => block?.type === 'tool_use').slice(0, 8)
    .map((block, index) => call(block.id, block.name, block.input, index));
  return { text, toolCalls, usage: usageOf(body), stop: body.stop_reason || null, raw: safeAnthropicRaw(body.content) };
}

function usageOf(body) {
  return { input: Number(body?.usage?.input_tokens) || 0, output: Number(body?.usage?.output_tokens) || 0 };
}
