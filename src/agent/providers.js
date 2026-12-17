// Model adapters for the browser. Each returns { id, complete({ system, role, messages, tools, signal }) }.
// - Local: an Ollama or OpenAI-compatible server on this computer's loopback address. No key.
// - Server: this site's /api/agent route, which holds any key in server variables.
// The browser never asks for, accepts or stores a provider key.
//
// Loopback and cloud-model checks port the rules in Privacy_Gateway_20261213
// privacy_gateway/config.py (is_loopback_host, validate_local_model; the owner's own project,
// no licence file, not a git repository).
import { fromOllama, fromOpenAI, toOllama, toOpenAI } from './formats.js';

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
export const DEFAULT_LOCAL_URL = 'http://127.0.0.1:11434';

export function isLoopbackHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  return host === 'localhost' || host === '::1' || /^127(?:\.\d{1,3}){3}$/.test(host);
}

// Returns a normalised base URL or throws with a reason a person can act on.
export function checkLocalEndpoint(value) {
  let url;
  try { url = new URL(String(value || '').trim()); } catch { throw new Error('Enter a full address such as http://127.0.0.1:11434'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('The address must start with http:// or https://');
  if (url.username || url.password) throw new Error('The address must not contain a user name or password');
  if (!isLoopbackHost(url.hostname)) throw new Error('Local mode only talks to this computer (127.0.0.1, localhost or ::1). Use server mode for anything else.');
  if (url.search || url.hash) throw new Error('The address must not contain ? or #');
  return url.href.replace(/\/+$/, '');
}

// Ollama models tagged "cloud" run on Ollama's servers, so the request would leave the computer.
export function checkModelName(value) {
  const name = String(value || '').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/.test(name)) throw new Error('Choose a model name made of letters, digits and . _ : / -');
  if (/(?:^|[:\-_/])cloud(?:$|[:\-_/])/i.test(name)) throw new Error('This model runs in the cloud, not on this computer. Pick a local model.');
  return name;
}

async function readJson(response) {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) throw new Error('The model sent too much data');
  const text = await response.text();
  if (text.length > MAX_RESPONSE_BYTES) throw new Error('The model sent too much data');
  try { return JSON.parse(text); } catch { throw new Error('The model did not return JSON'); }
}

const FETCH_OPTIONS = { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store' };

function unreachable(base) {
  return new Error(`Could not reach ${base}. Check the model server is running and allows this page's origin (for Ollama set OLLAMA_ORIGINS), and that the page's content security policy allows it. See docs/AGENT.md.`);
}

function openAIPath(base, path) {
  return base.endsWith('/v1') ? `${base}${path}` : `${base}/v1${path}`;
}

export async function listLocalModels({ url, format = 'ollama', fetchImpl = globalThis.fetch, signal }) {
  const base = checkLocalEndpoint(url);
  const target = format === 'ollama' ? `${base}/api/tags` : openAIPath(base, '/models');
  let response;
  try { response = await fetchImpl(target, { ...FETCH_OPTIONS, method: 'GET', signal }); } catch (error) {
    if (signal?.aborted) throw error;
    throw unreachable(base);
  }
  if (!response.ok) throw new Error(`The model server answered ${response.status}`);
  const body = await readJson(response);
  const names = format === 'ollama' ? (body.models || []).map(item => item?.name) : (body.data || []).map(item => item?.id);
  return names.filter(name => typeof name === 'string').slice(0, 200);
}

export function createLocalModel({ url, model, format = 'ollama', maxOutputTokens = 1024, fetchImpl = globalThis.fetch }) {
  const base = checkLocalEndpoint(url);
  const name = checkModelName(model);
  return {
    id: `local:${name}`,
    async complete({ system, messages, tools, signal }) {
      const isOllama = format === 'ollama';
      const wire = isOllama ? toOllama({ system, messages, tools }) : toOpenAI({ system, messages, tools });
      const body = isOllama
        ? { model: name, messages: wire.messages, tools: wire.tools, stream: false, options: { num_predict: maxOutputTokens } }
        : { model: name, messages: wire.messages, tools: wire.tools, max_tokens: maxOutputTokens, stream: false };
      let response;
      try {
        response = await fetchImpl(isOllama ? `${base}/api/chat` : openAIPath(base, '/chat/completions'), {
          ...FETCH_OPTIONS, method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal,
        });
      } catch (error) {
        if (signal?.aborted) throw error;
        throw unreachable(base);
      }
      if (!response.ok) {
        // Never show the server's body: it can echo the prompt.
        throw new Error(response.status === 404 ? `Model ${name} was not found on ${base}` : `The model server answered ${response.status}`);
      }
      return (isOllama ? fromOllama : fromOpenAI)(await readJson(response));
    },
  };
}

// Server mode must fit the route's body cap (API_MAX_BODY_BYTES, 16 KiB by default), measured in UTF-8
// bytes over the whole body: role, messages and the tool list together.
// History is append-only, because Claude's thinking blocks are checked against everything before them:
// - every assistant turn keeps its raw content unchanged;
// - each tool result is cut to the same fixed size every time, so a result never changes between requests;
// - when the body is too big, whole exchanges (a person's message and everything after it, up to the next
//   one) are dropped from the front. The current exchange, the tool loop now running, is never cut.
export const SERVER_BODY_BYTES = 16 * 1024;
export const SERVER_RESULT_CHARS = 1500;
export const SERVER_MAX_MESSAGES = 40;
// Room kept free for the tool loop when a new exchange starts, so old history is not dropped mid-loop.
export const SERVER_LOOP_RESERVE_BYTES = 6 * 1024;
const SHORTENED = '…(shortened)';
const encoder = new TextEncoder();

export const bodyBytes = value => encoder.encode(JSON.stringify(value)).length;

function capResult(content) {
  const text = String(content ?? '');
  if (text.length <= SERVER_RESULT_CHARS) return text;
  // The result has exactly SERVER_RESULT_CHARS characters, so cutting it again leaves it as it is.
  let head = text.slice(0, SERVER_RESULT_CHARS - SHORTENED.length);
  if (/[\uD800-\uDBFF]$/.test(head)) head = `${head.slice(0, -1)} `;
  return head + SHORTENED;
}

export class ServerRequestTooLarge extends Error {
  constructor(bytes, maxBytes) {
    super(`This run no longer fits server mode's request limit (${bytes} of ${maxBytes} bytes with the command list). Start a new question, or use a role with fewer commands.`);
    this.name = 'ServerRequestTooLarge';
  }
}

/**
 * Picks the messages to send. Returns { messages, from }: from is the index in `messages` where the sent part starts.
 * keepFrom: never start earlier than this index (the start used earlier in the same tool loop).
 * reserveBytes: room to leave free when choosing where a new exchange starts.
 */
export function compactForServer(messages, { tools = [], role = 'analyst', maxBytes = SERVER_BODY_BYTES, keepFrom = 0, reserveBytes = 0 } = {}) {
  const list = messages.map(message => (message.role === 'tool'
    ? { ...message, results: message.results.map(result => ({ ...result, content: capResult(result.content) })) }
    : message));
  const starts = list.flatMap((message, index) => (message.role === 'user' && index >= keepFrom ? [index] : []));
  if (!starts.length) throw new Error('The conversation must start with a person\'s message');
  const fits = (from, budget) => list.length - from <= SERVER_MAX_MESSAGES && bodyBytes({ role, messages: list.slice(from), tools }) <= budget;
  const from = starts.find(start => fits(start, maxBytes - reserveBytes)) ?? starts.find(start => fits(start, maxBytes));
  if (from === undefined) throw new ServerRequestTooLarge(bodyBytes({ role, messages: list.slice(starts.at(-1)), tools }), maxBytes);
  return { messages: list.slice(from), from };
}

export function createServerModel({ endpoint = '/api/agent', fetchImpl = globalThis.fetch, maxBytes = SERVER_BODY_BYTES }) {
  // Where the sent history starts. It stays put for the whole tool loop and only moves forward.
  let cut = { exchange: -1, from: 0 };
  return {
    id: 'server',
    async complete({ role, messages, tools, signal }) {
      const exchange = messages.map(message => message.role).lastIndexOf('user');
      const sameLoop = exchange === cut.exchange && cut.from <= exchange;
      const picked = compactForServer(messages, { tools, role, maxBytes, keepFrom: sameLoop ? cut.from : 0, reserveBytes: sameLoop ? 0 : SERVER_LOOP_RESERVE_BYTES });
      cut = { exchange, from: picked.from };
      const payload = { role, messages: picked.messages, tools };
      let response;
      try {
        response = await fetchImpl(endpoint, { method: 'POST', credentials: 'same-origin', redirect: 'error', cache: 'no-store', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), signal });
      } catch (error) {
        if (signal?.aborted) throw error;
        throw new Error('Could not reach the server agent route');
      }
      const body = await readJson(response).catch(() => ({}));
      if (!response.ok) throw new Error(body?.errors?.[0] || body?.message || `The server answered ${response.status}`);
      const data = body?.data;
      if (!data || typeof data !== 'object') return { error: 'The server sent no reply' };
      return { text: String(data.text || ''), toolCalls: Array.isArray(data.toolCalls) ? data.toolCalls : [], usage: data.usage || {}, raw: data.raw || undefined };
    },
  };
}

export async function serverStatus({ endpoint = '/api/agent', fetchImpl = globalThis.fetch, signal } = {}) {
  try {
    const response = await fetchImpl(endpoint, { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal });
    const body = await readJson(response);
    return body?.data && typeof body.data === 'object' ? body.data : { enabled: false, reason: 'No status returned' };
  } catch {
    return { enabled: false, reason: 'The server agent route is not reachable on this host.' };
  }
}
