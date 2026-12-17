import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fetchJson} from '../src/ui/tool-desk.js';
import worker from '../src/worker.js';

const reply = (body, init) => async () => new Response(body, init);

test('fetchJson parses JSON and refuses error statuses and oversized bodies', async () => {
  assert.deepEqual(await fetchJson('/x', {}, reply('{"a":"é"}')), {a:'é'});
  await assert.rejects(fetchJson('/x', {}, reply('no', {status:503})), error => error.status === 503);
  await assert.rejects(fetchJson('/x', {maxBytes:10}, reply('"'+'x'.repeat(50)+'"')), /too large/);
  await assert.rejects(fetchJson('/x', {maxBytes:10}, reply('1', {headers:{'content-length':'11'}})), /too large/);
});

test('fetchJson stops on the caller signal and on its own timeout', async () => {
  const hang = (url, {signal}) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  // Keeps the process alive: the timeout signal alone does not.
  const alive = setTimeout(() => {}, 5000);
  const controller = new AbortController();
  const pending = fetchJson('/x', {signal:controller.signal}, hang);
  controller.abort();
  await assert.rejects(pending, {name:'AbortError'});
  await assert.rejects(fetchJson('/x', {timeoutMs:20}, hang), {name:'TimeoutError'});
  clearTimeout(alive);
});

test('both pages carry every tool button, and each names the shared panel', async () => {
  for (const page of ['index.html', 'globe.html']) {
    const html = await readFile(new URL('../'+page, import.meta.url), 'utf8');
    const tools = [...html.matchAll(/<button[^>]*data-tool="(\w+)"[^>]*aria-controls="toolDesk"/g)].map(match => match[1]);
    assert.deepEqual(tools, ['layers', 'weather', 'forecast', 'traffic', 'live', 'markets', 'motion', 'draw', 'investigate', 'alerts'], page);
    assert.match(html, /id="toolDesk"/);
    assert.match(html, /data-agent-open/);
  }
});

test('the Worker serves the new data routes, refuses unknown input before any fetch, and has no agent route', async () => {
  const env = {ASSETS:{fetch:async () => new Response('missing', {status:404})}};
  for (const path of ['/api/weather?product=x', '/api/market-data?dataset=x', '/api/live-desk?kind=x', '/api/orbit-catalog?group=x', '/api/forecast?kind=x', '/api/traffic?kind=x', '/api/research?dataset=x']) {
    const response = await worker.fetch(new Request('https://worker.test'+path), env);
    assert.equal(response.status, 400, path);
    assert.match(response.headers.get('content-type'), /json/, path);
  }
  assert.equal((await worker.fetch(new Request('https://worker.test/api/agent'), env)).status, 404);
});
