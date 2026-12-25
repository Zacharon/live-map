// /api/mcp: Live Map for AI agents, over the Model Context Protocol. Read-only and without memory: each
// POST carries one JSON-RPC message and gets one JSON answer. The tools are in src/mcp/tools.js.
//
// Two generations of the protocol are answered. Since 2026-07-28 every request names its version and
// nothing comes before the first question. Earlier clients say "initialize" first. (docs/MCP.md)
import { withNews } from '../feeds/live-feeds.js';
import { INSTRUCTIONS, TOOLS, ToolError, runTool, toolCalled } from '../mcp/tools.js';
import { packFile } from './country-pack-response.js';
import { newsFile, readMonth } from './feeds-response.js';
import { apiBodyLimitBytes, jsonPayloadTooLargeResponse } from './rate-limit.js';
import { BodyTooLargeError, readBoundedText } from './request-body.js';
import { readPack } from '../profiles/pack.js';
import { readShapes } from '../profiles/locate.js';

const MODERN = ['2026-07-28'];
const EARLIER = ['2025-11-25', '2025-06-18', '2025-03-26'];
const SERVER = { name: 'live-map', title: 'Live Map', version: '2.1.0' };
const META = 'io.modelcontextprotocol/';
const WEEK_FEED = '/api/events?hours=168&fields=brief';

const CODES = { parse: -32700, request: -32600, method: -32601, params: -32602, internal: -32603, header: -32020, version: -32022 };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const failed = (id, code, message, status = 400, data) => json({ jsonrpc: '2.0', id: id ?? null, error: { code: CODES[code], message, ...(data ? { data } : {}) } }, status);
const answered = (id, result) => json({ jsonrpc: '2.0', id, result });

/** A browser names the page that sent a request. Only our own may, so no other site can use a visitor's browser to ask. */
function strangeOrigin(request) {
  const origin = request.headers.get('origin');
  return origin !== null && origin !== new URL(request.url).origin;
}

/** Checks the version and header rules of the current protocol. Null when all is well. */
function modernProblem(request, { id, method, params }) {
  const header = request.headers.get('mcp-protocol-version');
  const meta = params?._meta;
  const named = meta?.[`${META}protocolVersion`];
  const version = named ?? header;
  if (!MODERN.includes(version)) return failed(id, 'version', 'This protocol version is not supported.', 400, { supported: [...MODERN, ...EARLIER], requested: String(version).slice(0, 40) });
  if (typeof named !== 'string' || !meta[`${META}clientCapabilities`] || typeof meta[`${META}clientCapabilities`] !== 'object') return failed(id, 'params', `params._meta needs ${META}protocolVersion and ${META}clientCapabilities.`);
  if (header !== named) return failed(id, 'header', 'The MCP-Protocol-Version header must match the version in the message.');
  if (request.headers.get('mcp-method') !== method) return failed(id, 'header', 'The Mcp-Method header must match the method in the message.');
  if (method === 'tools/call' && request.headers.get('mcp-name') !== params.name) return failed(id, 'header', 'The Mcp-Name header must match the tool in the message.');
  return null;
}

/** Where the tools get their data: the same files and feed the pages use. */
function sourcesFor({ events, asset }, options) {
  return {
    async week() {
      const [response, news] = await Promise.all([events(WEEK_FEED), newsFile.get(options)]);
      const brief = response.ok ? await response.json() : null;
      if (!Array.isArray(brief?.events)) throw new ToolError('The reports did not load. That says nothing about the world. Try again in a minute.');
      return withNews(brief, news.value ? { available: true, news: news.value } : { available: false, reason: news.published ? 'unreachable' : 'not-published' }, options.now);
    },
    month: async (month) => (await readMonth(month, options)).value,
    // The published pack when there is one, else the copy that ships with the site.
    pack: async () => (await packFile.get(options)).value || readPack(await asset('/data/profiles/pack.json')),
    shapes: async () => readShapes(await asset('/data/overlays/countries.json')),
  };
}

// Feeds are other people's text. Invisible characters in it could hide words from a reader or reorder them.
const HIDDEN = /[\p{Cf}\p{Zl}\p{Zp}]/gu;
const plain = (key, value) => (typeof value === 'string' ? value.replace(/\p{Cc}+/gu, ' ').replace(HIDDEN, '') : value);

async function callTool(message, sources, modern, now) {
  const { id, params } = message;
  const tool = toolCalled(params?.name);
  if (!tool) return failed(id, 'params', 'There is no such tool. tools/list has them all.', modern ? 400 : 200);
  const done = (value, isError) => answered(id, { ...(modern ? { resultType: 'complete' } : {}), content: [{ type: 'text', text: typeof value === 'string' ? plain('', value) : JSON.stringify(value, plain) }], isError });
  try { return done(await runTool(tool, params.arguments, sources, now), false); } catch (error) {
    return done(error instanceof ToolError ? error.message : 'Live Map could not answer just now. Try again in a minute.', true);
  }
}

/**
 * @param {Request} request
 * @param {{events:(path:string)=>Promise<Response>, asset:(path:string)=>Promise<any>, env?:Record<string, unknown>}} site how to reach the live feed and the site's own files
 */
export async function createMcpResponse(request, { events, asset, env = {} }, options = {}) {
  if (strangeOrigin(request)) return failed(null, 'request', 'Web pages on other sites cannot use this address.', 403);
  // There is nothing to listen to and no session to end.
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } });
  if (!/^application\/json\b/i.test(request.headers.get('content-type') || '')) return failed(null, 'request', 'Send JSON.', 415);
  let message;
  try { message = JSON.parse(await readBoundedText(request, apiBodyLimitBytes(env))); } catch (error) {
    return error instanceof BodyTooLargeError ? jsonPayloadTooLargeResponse() : failed(null, 'parse', 'The message is not JSON.');
  }
  if (!message || Array.isArray(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') return failed(null, 'request', 'Send one JSON-RPC 2.0 request.');
  const { id, method, params } = message;
  if (params !== undefined && (!params || typeof params !== 'object' || Array.isArray(params))) return failed(null, 'params', 'params must be an object.');
  if (id === undefined) return new Response(null, { status: 202 });
  if (typeof id !== 'string' && !Number.isInteger(id)) return failed(null, 'request', 'The id must be text or a whole number.');

  const now = options.now ?? Date.now();
  const sources = sourcesFor({ events, asset }, { ...options, now });
  const header = request.headers.get('mcp-protocol-version');
  const earlier = method === 'initialize' || (!params?._meta?.[`${META}protocolVersion`] && (header === null || EARLIER.includes(header)) && method !== 'server/discover');
  if (earlier) {
    if (method === 'initialize') return answered(id, { protocolVersion: EARLIER.includes(params?.protocolVersion) ? params.protocolVersion : EARLIER[0], capabilities: { tools: {} }, serverInfo: SERVER, instructions: INSTRUCTIONS });
    if (method === 'ping') return answered(id, {});
    if (method === 'tools/list') return answered(id, { tools: TOOLS });
    if (method === 'tools/call') return callTool(message, sources, false, now);
    return failed(id, 'method', 'This server has tools only.', 200);
  }
  const problem = modernProblem(request, message);
  if (problem) return problem;
  const lasting = { resultType: 'complete', ttlMs: 3600000, cacheScope: 'public' };
  if (method === 'server/discover') return answered(id, { ...lasting, supportedVersions: [...MODERN, ...EARLIER], capabilities: { tools: {} }, instructions: INSTRUCTIONS, _meta: { [`${META}serverInfo`]: SERVER } });
  if (method === 'tools/list') return answered(id, { ...lasting, tools: TOOLS });
  if (method === 'tools/call') return callTool(message, sources, true, now);
  return failed(id, 'method', 'This server has tools only.', 404);
}
