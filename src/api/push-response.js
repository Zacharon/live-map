// /api/push: alerts for saved searches while the page is closed. Runs on Cloudflare only, where the
// database and the timer are. Pages on the Netlify copy call it there directly (src/push/site.js).
//
//   GET                              { available, key }: whether alerts work here, and the sender's public key
//   POST { subscription, searches }  replaces what this browser is alerted about; no searches ends it
import { MAX_ALERTS, readSearch } from '../searches/search.js';
import { SUBJECT } from '../push/run.js';
import { PARTNER_ORIGIN, servesAlerts } from '../push/site.js';
import { pushStore } from '../push/store.js';
import { newVapidKey, readSubscription, send, toBase64Url } from '../push/web-push.js';
import { apiBodyLimitBytes, jsonPayloadTooLargeResponse } from './rate-limit.js';
import { BodyTooLargeError, readBoundedText } from './request-body.js';

/** A free Worker sends a few messages a minute, so with more browsers one large event would take hours. */
export const MAX_SUBSCRIPTIONS = 500;
/** New places one internet address may take in a day. */
export const MOST_NEW_A_DAY = 10;

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const refuse = (status, error, message) => json({ error, message }, status);
const full = () => refuse(503, 'full', 'All places for alerts are taken just now.');
const idOf = async (endpoint) => toBase64Url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint)));
/** About ten kilometres: enough for a circle of fifty or more, and not somebody's street. The name is left out: matching never needs it. */
const coarse = (place) => ({ lat: Math.round(place.lat * 10) / 10, lon: Math.round(place.lon * 10) / 10 });

async function vapidKey(store) {
  await store.prepare();
  return await store.setting('vapid') || store.firstSetting('vapid', await newVapidKey());
}

/** One household or company. Behind IPv6 that is a whole block of addresses, so only its first part counts. */
function networkOf(address) {
  if (!address.includes(':')) return address;
  const groups = address.toLowerCase().split('::')[0].split(':');
  return [0, 1, 2].map((n) => parseInt(groups[n] || '0', 16).toString(16)).join(':');
}

/**
 * Counts a new place for the address this request came from. The address itself is not stored: only a hash
 * of it with a random value that is deleted, together with the count, when the day (UTC) is over.
 */
async function mayTake(store, request, now) {
  const day = new Date(now).toISOString().slice(0, 10);
  const salt = await store.firstSetting(`salt:${day}`, toBase64Url(crypto.getRandomValues(new Uint8Array(32))));
  // Cloudflare sets this header itself and overwrites what a visitor sends. No other header is trusted.
  return store.take(day, await idOf(`${salt} ${networkOf(request.headers.get('cf-connecting-ip') || '')}`), MOST_NEW_A_DAY);
}

/** Answers, and lets pages of our Netlify copy read the answer. Pages of any other site cannot. */
export async function createPushResponse(request, env = {}, options = {}) {
  const ours = request.headers.get('origin') === PARTNER_ORIGIN;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { vary: 'origin', ...(ours ? { 'access-control-allow-origin': PARTNER_ORIGIN, 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' } : {}) } });
  const response = await answer(request, env, options);
  response.headers.set('vary', 'origin');
  if (ours) response.headers.set('access-control-allow-origin', PARTNER_ORIGIN); else response.headers.delete('access-control-allow-origin');
  return response;
}

async function answer(request, env, { fetchImpl = fetch, now = Date.now(), store = env.PUSH_DB ? pushStore(env.PUSH_DB) : null }) {
  if (!['GET', 'POST'].includes(request.method)) return new Response(null, { status: 405, headers: { allow: 'GET, POST' } });
  // A preview build has the real database too, so it is turned away before it can touch it.
  if (!store || !servesAlerts(new URL(request.url).hostname)) return request.method === 'GET' ? json({ available: false }) : refuse(503, 'unavailable', 'Alerts are not set up on this site.');
  let vapid;
  try { vapid = await vapidKey(store); } catch { return request.method === 'GET' ? json({ available: false }) : refuse(503, 'unavailable', 'Alerts are not available just now.'); }
  if (request.method === 'GET') return json({ available: true, key: vapid.publicKey });

  // Only a page of this site can send this type without the browser asking us first, and we never say yes.
  if (!/^application\/json\b/i.test(request.headers.get('content-type') || '')) return refuse(415, 'unsupported-media-type', 'Send JSON.');
  let body;
  try { body = JSON.parse(await readBoundedText(request, apiBodyLimitBytes(env))); } catch (error) {
    return error instanceof BodyTooLargeError ? jsonPayloadTooLargeResponse() : refuse(400, 'bad-request', 'Malformed JSON request body.');
  }
  const subscription = readSubscription(body?.subscription);
  if (!subscription) return refuse(400, 'bad-subscription', 'This is not a subscription from a push service we know.');
  const id = await idOf(subscription.endpoint);
  const asked = Array.isArray(body.searches) ? body.searches : null;
  if (!asked || asked.length > MAX_ALERTS) return refuse(400, 'bad-searches', `Send up to ${MAX_ALERTS} searches.`);
  try {
    if (!asked.length) { await store.remove([id]); return json({ ok: true, alerts: 0 }); }
    const searches = asked.map(readSearch);
    if (!searches.every(Boolean)) return refuse(400, 'bad-searches', 'One of the searches could not be read.');
    if (!(await store.has(id))) {
      if (await store.count() >= MAX_SUBSCRIPTIONS) return full();
      if (!(await mayTake(store, request, now))) return refuse(429, 'too-many', 'Too many browsers on your internet connection asked for alerts today. Try again tomorrow.');
      // The first message proves that the address works, to us and to the reader.
      const hello = JSON.stringify({ title: 'Alerts are on', body: 'You will hear about new reports for your saved searches. An alert can be hours late, or not come.', url: '/', tag: 'live-map-on' });
      if (await send(subscription, hello, vapid, { fetchImpl, subject: SUBJECT, now }) !== 'sent') return refuse(502, 'push-failed', 'Your browser’s push service did not take our test message.');
    }
    // The count above only spares a message. This one decides, in one step with the storing.
    if (!(await store.save({ id, ...subscription, searches: searches.map((search) => (search.place ? { ...search, place: coarse(search.place) } : search)), visited: now }, MAX_SUBSCRIPTIONS))) return full();
    return json({ ok: true, alerts: searches.length });
  } catch { return refuse(503, 'unavailable', 'Alerts are not available just now.'); }
}
