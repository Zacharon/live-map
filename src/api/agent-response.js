// Server key mode for the Live Map agent. Off unless the owner sets every gate. Fails closed.
// The route is a stateless relay: the browser runs the loop and every command; this route only
// turns a conversation into one provider request and returns text and tool calls.
//
// Gates, all required for POST:
//   AGENT_SERVER_ENABLED=true, an owner IP list (AGENT_OWNER_IPS) that contains the caller's
//   platform-reported address, a same-site Origin, a provider key, and a provider host on the
//   fixed list or the owner's allowlist.
// Budgets are in memory per function instance: a per-minute cap, a daily request cap and a daily
// token cap. A cold start resets them, so they bound abuse rather than guarantee a bill.
// Prompts, replies and keys are never logged or echoed. Provider error bodies never leave here.
import { apiBodyLimitBytes, apiContentLength } from './rate-limit.js';
import { fromAnthropic, fromOpenAI, safeAnthropicRaw, toAnthropic, toOpenAI } from '../agent/formats.js';
import { ROLE_IDS, systemPrompt } from '../agent/roles.js';

export const AGENT_ENV_NAMES = Object.freeze({
  enabled: 'AGENT_SERVER_ENABLED',
  ownerIps: 'AGENT_OWNER_IPS',
  provider: 'AGENT_PROVIDER',
  model: 'AGENT_MODEL',
  anthropicKey: 'ANTHROPIC_API_KEY',
  openaiKey: 'AGENT_OPENAI_API_KEY',
  openaiBase: 'AGENT_OPENAI_BASE_URL',
  extraHosts: 'AGENT_PROVIDER_HOSTS',
  origins: 'AGENT_ALLOWED_ORIGINS',
  dailyRequests: 'AGENT_DAILY_REQUEST_LIMIT',
  dailyTokens: 'AGENT_DAILY_TOKEN_LIMIT',
  perMinute: 'AGENT_RATE_PER_MINUTE',
  maxOutput: 'AGENT_MAX_OUTPUT_TOKENS',
  timeout: 'AGENT_TIMEOUT_MS',
  effort: 'AGENT_ANTHROPIC_EFFORT',
  fallbacks: 'AGENT_ANTHROPIC_FALLBACKS',
});

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_VERSION = '2026-10-21';
const DEFAULT_ANTHROPIC_MODEL = 'claude-opus-5-5';
const OPENAI_HOSTS = ['api.openai.com', 'openrouter.ai', 'api.groq.com', 'api.mistral.ai', 'api.together.xyz', 'api.deepseek.com', 'api.fireworks.ai'];
const COMMAND_NAME = /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9-]*)+$/;
const MAX_PROVIDER_BYTES = 1024 * 1024;
const LIMITS = { messages: 40, tools: 40, text: 4000, calls: 8, result: 4000, schema: 4000, description: 400 };

const DEFAULT_MAX_OUTPUT_TOKENS = 4096;

const budget = { day: '', requests: 0, tokens: 0, minute: 0, minuteCount: 0 };

export function resetAgentBudgetForTests() {
  Object.assign(budget, { day: '', requests: 0, tokens: 0, minute: 0, minuteCount: 0 });
}

function integer(value, fallback, min, max) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, Math.trunc(parsed))) : fallback;
}

const list = value => String(value || '').split(',').map(item => item.trim()).filter(Boolean);

function providerHost(env) {
  const provider = env.AGENT_PROVIDER === 'openai-compatible' ? 'openai-compatible' : 'anthropic';
  if (provider === 'anthropic') return { provider, url: ANTHROPIC_URL, ok: true };
  let url;
  try { url = new URL(env.AGENT_OPENAI_BASE_URL || 'https://api.openai.com/v1'); } catch { return { provider, ok: false }; }
  const allowed = [...OPENAI_HOSTS, ...list(env.AGENT_PROVIDER_HOSTS).map(host => host.toLowerCase())];
  const ok = url.protocol === 'https:' && !url.username && !url.password && !url.search && allowed.includes(url.hostname.toLowerCase());
  return { provider, ok, url: `${url.origin}${url.pathname.replace(/\/+$/, '')}/chat/completions`, host: url.hostname };
}

// The configuration as names and booleans only. Never a value.
export function agentConfig(env = {}) {
  const host = providerHost(env);
  const missing = [];
  if (env.AGENT_SERVER_ENABLED !== 'true') missing.push(AGENT_ENV_NAMES.enabled);
  if (!list(env.AGENT_OWNER_IPS).length) missing.push(AGENT_ENV_NAMES.ownerIps);
  if (host.provider === 'anthropic' && !env.ANTHROPIC_API_KEY) missing.push(AGENT_ENV_NAMES.anthropicKey);
  if (host.provider === 'openai-compatible') {
    if (!env.AGENT_OPENAI_API_KEY) missing.push(AGENT_ENV_NAMES.openaiKey);
    if (!env.AGENT_MODEL) missing.push(AGENT_ENV_NAMES.model);
    if (!host.ok) missing.push(`${AGENT_ENV_NAMES.openaiBase} (https, on the fixed list or in ${AGENT_ENV_NAMES.extraHosts})`);
  }
  return {
    enabled: missing.length === 0,
    provider: host.provider,
    model: host.provider === 'anthropic' ? env.AGENT_MODEL || DEFAULT_ANTHROPIC_MODEL : env.AGENT_MODEL || null,
    missing,
    limits: {
      dailyRequests: integer(env.AGENT_DAILY_REQUEST_LIMIT, 50, 1, 5000),
      dailyTokens: integer(env.AGENT_DAILY_TOKEN_LIMIT, 200_000, 1000, 50_000_000),
      perMinute: integer(env.AGENT_RATE_PER_MINUTE, 6, 1, 120),
      // Opus 5.5 always thinks, and thinking counts toward this cap, so 1024 could end a turn with no answer.
      maxOutputTokens: integer(env.AGENT_MAX_OUTPUT_TOKENS, DEFAULT_MAX_OUTPUT_TOKENS, 64, 16_000),
      timeoutMs: integer(env.AGENT_TIMEOUT_MS, 25_000, 2000, 60_000),
    },
  };
}

function reply(data, status = 200, { errors = [], headers = {} } = {}) {
  return new Response(JSON.stringify({ data, generatedAt: Date.now(), warnings: [], errors }), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers },
  });
}

const refuse = (status, code, message, extra = {}) => reply({ error: code, ...extra }, status, { errors: [message] });

// Only the platform-reported address (Netlify context.ip) counts. Request headers can be set by a caller.
// X-Forwarded-For is client-controlled and is not used.
function callerIp(context) {
  return String(context?.ip || '').trim();
}

function originAllowed(request, env) {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  const allowed = [new URL(request.url).origin, ...list(env.AGENT_ALLOWED_ORIGINS)];
  return allowed.includes(origin);
}

async function readBody(request, limit) {
  const declared = apiContentLength(request);
  if (declared !== null && declared > limit) return { tooLarge: true };
  if (!request.body) return { value: {} };
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = ''; let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > limit) { await reader.cancel().catch(() => {}); return { tooLarge: true }; }
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();
  try { return { value: JSON.parse(text || '{}') }; } catch { return { malformed: true }; }
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const str = (value, max) => (typeof value === 'string' && value.length <= max ? value : null);

// Rebuilds the conversation from known fields only. Anything else is refused, not ignored.
export function validatePayload(body) {
  if (!isObject(body)) return { error: 'Body must be a JSON object' };
  const role = ROLE_IDS.includes(body.role) ? body.role : null;
  if (!role) return { error: 'Unknown role' };
  if (!Array.isArray(body.messages) || !body.messages.length || body.messages.length > LIMITS.messages) return { error: `messages must hold 1 to ${LIMITS.messages} entries` };
  if (!Array.isArray(body.tools) || body.tools.length > LIMITS.tools) return { error: `tools must hold at most ${LIMITS.tools} entries` };
  const tools = [];
  for (const tool of body.tools) {
    if (!isObject(tool) || !COMMAND_NAME.test(tool.name || '') || !str(tool.description, LIMITS.description) || !isObject(tool.input) || tool.input.type !== 'object') return { error: 'A tool definition is malformed' };
    if (JSON.stringify(tool.input).length > LIMITS.schema) return { error: 'A tool schema is too large' };
    tools.push({ name: tool.name, description: tool.description, input: tool.input });
  }
  const messages = [];
  for (const message of body.messages) {
    if (!isObject(message)) return { error: 'A message is malformed' };
    if (message.role === 'user') {
      const text = str(message.text, LIMITS.text);
      if (text === null || !text.trim()) return { error: 'A user message is empty or too long' };
      messages.push({ role: 'user', text });
    } else if (message.role === 'assistant') {
      const text = message.text === undefined ? '' : str(message.text, LIMITS.text);
      const calls = message.toolCalls === undefined ? [] : message.toolCalls;
      if (text === null || !Array.isArray(calls) || calls.length > LIMITS.calls) return { error: 'An assistant message is malformed' };
      const toolCalls = [];
      for (const item of calls) {
        if (!isObject(item) || !str(item.id, 80) || !COMMAND_NAME.test(item.name || '') || !isObject(item.input)) return { error: 'A tool call is malformed' };
        toolCalls.push({ id: item.id, name: item.name, input: item.input });
      }
      const raw = message.raw === undefined ? undefined : safeAnthropicRaw(message.raw);
      if (message.raw !== undefined && !raw) return { error: 'An assistant message is malformed' };
      messages.push({ role: 'assistant', text, toolCalls, ...(raw ? { raw } : {}) });
    } else if (message.role === 'tool') {
      if (!Array.isArray(message.results) || !message.results.length || message.results.length > LIMITS.calls) return { error: 'A tool result is malformed' };
      const results = [];
      for (const item of message.results) {
        if (!isObject(item) || !str(item.id, 80) || !COMMAND_NAME.test(item.name || '') || str(item.content, LIMITS.result) === null) return { error: 'A tool result is malformed' };
        results.push({ id: item.id, name: item.name, content: item.content, ...(item.isError === true ? { isError: true } : {}) });
      }
      messages.push({ role: 'tool', results });
    } else return { error: 'A message has an unknown role' };
  }
  if (messages[0].role !== 'user') return { error: 'The conversation must start with a person\'s message' };
  return { role, messages, tools };
}

function spend(limits, now) {
  const day = new Date(now).toISOString().slice(0, 10);
  if (budget.day !== day) Object.assign(budget, { day, requests: 0, tokens: 0 });
  const minute = Math.floor(now / 60_000);
  if (budget.minute !== minute) Object.assign(budget, { minute, minuteCount: 0 });
  if (budget.minuteCount >= limits.perMinute) return 'Agent requests per minute reached. Try again shortly.';
  if (budget.requests >= limits.dailyRequests) return 'The daily agent request budget is used up.';
  if (budget.tokens >= limits.dailyTokens) return 'The daily agent token budget is used up.';
  budget.minuteCount += 1; budget.requests += 1;
  return null;
}

async function readProvider(response) {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_PROVIDER_BYTES) throw new Error('oversized');
  const text = await response.text();
  if (text.length > MAX_PROVIDER_BYTES) throw new Error('oversized');
  return JSON.parse(text);
}

function providerRequest(config, env, host, payload) {
  const system = systemPrompt(payload.role);
  if (host.provider === 'anthropic') {
    const wire = toAnthropic({ system, messages: payload.messages, tools: payload.tools });
    const body = { model: config.model, max_tokens: config.limits.maxOutputTokens, system: wire.system, messages: wire.messages, tools: wire.tools, output_config: { effort: ['low', 'medium', 'high'].includes(env.AGENT_ANTHROPIC_EFFORT) ? env.AGENT_ANTHROPIC_EFFORT : 'low' } };
    const headers = { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': ANTHROPIC_VERSION };
    // Refusal fallbacks re-run a declined request on a fallback model the API chooses. The owner can switch it off.
    if (env.AGENT_ANTHROPIC_FALLBACKS !== 'off' && /^claude-(?:opus-5|fable-5|sonnet-5-5)/.test(config.model)) {
      body.fallbacks = 'default';
      headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';
    }
    return { url: host.url, headers, body, parse: fromAnthropic };
  }
  const wire = toOpenAI({ system, messages: payload.messages, tools: payload.tools });
  const body = { model: config.model, messages: wire.messages, tools: wire.tools, stream: false };
  body[host.host === 'api.openai.com' ? 'max_completion_tokens' : 'max_tokens'] = config.limits.maxOutputTokens;
  return { url: host.url, headers: { 'content-type': 'application/json', authorization: `Bearer ${env.AGENT_OPENAI_API_KEY}` }, body, parse: fromOpenAI };
}

// A reply that stopped at the output cap. Its last tool call may be cut off, so no command runs from
// it and its content is not echoed (the next request rebuilds the turn from text alone). The person
// gets a plain message instead of an empty answer.
export function cutShort(result, maxOutputTokens) {
  if (result.stop !== 'max_tokens' && result.stop !== 'length') return null;
  const text = String(result.text || '').trim();
  if (text && !result.toolCalls.length) return null;
  const note = `The model reached its output limit (${maxOutputTokens} tokens) before it ${text ? 'finished a command' : 'wrote an answer'}, so nothing was run. Ask a narrower question, or the owner can raise ${AGENT_ENV_NAMES.maxOutput}.`;
  return { text: text ? `${text}\n\n${note}` : note, toolCalls: [], usage: result.usage, stop: 'max_tokens' };
}

/**
 * @param {Request} request
 * @param {Record<string, string|undefined>} env
 * @param {{ fetchImpl?: typeof fetch, now?: () => number, context?: { ip?: string } }} [options]
 */
export async function createAgentResponse(request, env = {}, { fetchImpl = globalThis.fetch, now = () => Date.now(), context } = {}) {
  const config = agentConfig(env);
  const isOwner = list(env.AGENT_OWNER_IPS).includes(callerIp(context));
  if (request.method === 'GET') {
    // Setup screen: names of missing variables and the limits, nothing secret.
    return reply({ enabled: config.enabled, provider: config.provider, model: config.enabled ? config.model : null, missing: config.missing, ownerAccess: config.enabled ? isOwner : false, limits: config.limits });
  }
  if (request.method !== 'POST') return refuse(405, 'method-not-allowed', 'Use GET for status or POST to run the agent.', {});
  if (!config.enabled) return refuse(503, 'agent-disabled', 'Server agent mode is off on this site.', { missing: config.missing });
  if (!isOwner) return refuse(403, 'owner-only', 'Server agent mode is limited to the site owner.');
  if (!originAllowed(request, env)) return refuse(403, 'origin-refused', 'Requests must come from this site.');
  const host = providerHost(env);
  if (!host.ok) return refuse(503, 'agent-disabled', 'The provider host is not allowed.');

  const parsed = await readBody(request, apiBodyLimitBytes(env));
  if (parsed.tooLarge) return refuse(413, 'payload-too-large', 'Request body is too large.');
  if (parsed.malformed) return refuse(400, 'bad-request', 'Malformed JSON request body.');
  const payload = validatePayload(parsed.value);
  if (payload.error) return refuse(400, 'bad-request', payload.error);

  const overBudget = spend(config.limits, now());
  if (overBudget) return refuse(429, 'agent-budget', overBudget, {});

  const call = providerRequest(config, env, host, payload);
  let response;
  try {
    response = await fetchImpl(call.url, { method: 'POST', headers: call.headers, body: JSON.stringify(call.body), redirect: 'error', signal: AbortSignal.timeout(config.limits.timeoutMs) });
  } catch (error) {
    const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    return refuse(timedOut ? 504 : 502, 'provider-unavailable', timedOut ? 'The model did not answer in time.' : 'The model provider could not be reached.');
  }
  if (!response.ok) {
    await response.body?.cancel?.().catch(() => {});
    const status = response.status === 429 ? 429 : 502;
    return refuse(status, 'provider-error', status === 429 ? 'The model provider is rate limiting this site.' : `The model provider refused the request (status ${response.status}).`);
  }
  let result;
  try { result = call.parse(await readProvider(response)); } catch { return refuse(502, 'provider-error', 'The model provider sent an unreadable reply.'); }
  if (result.error) return refuse(502, 'provider-error', 'The model provider sent no usable reply.');
  budget.tokens += (result.usage?.input || 0) + (result.usage?.output || 0);
  const cut = cutShort(result, config.limits.maxOutputTokens);
  if (cut) return reply(cut);
  return reply({ text: result.text, toolCalls: result.toolCalls, usage: result.usage, stop: result.stop, ...(result.raw ? { raw: result.raw } : {}) });
}
