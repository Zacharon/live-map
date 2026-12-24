// /api/push: alerts for saved searches while the page is closed. Runs on Cloudflare only, where the
// database and the five-minute timer are. Netlify passes the address on (netlify.toml).
//
//   GET                              { available, key }: whether alerts work here, and the sender's public key
//   POST { subscription, searches }  replaces what this browser is alerted about; no searches ends it
import { MAX_ALERTS, readSearch } from '../searches/search.js';
import { SUBJECT } from '../push/run.js';
import { pushStore } from '../push/store.js';
import { newVapidKey, readSubscription, send, toBase64Url } from '../push/web-push.js';
import { apiBodyLimitBytes, jsonPayloadTooLargeResponse } from './rate-limit.js';
import { BodyTooLargeError, readBoundedText } from './request-body.js';

/** Every run reads every subscription, and a free Worker has little time for it. */
export const MAX_SUBSCRIPTIONS = 500;

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const refuse = (status, error, message) => json({ error, message }, status);
const idOf = async (endpoint) => toBase64Url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint)));
/** About ten kilometres: enough for a circle of fifty or more, and not somebody's street. */
const coarse = (place) => ({ ...place, lat: Math.round(place.lat * 10) / 10, lon: Math.round(place.lon * 10) / 10 });

async function vapidKey(store) {
  const known = await store.setting('vapid').catch(() => null);
  if (known) return known;
  await store.prepare();
  return store.firstSetting('vapid', await newVapidKey());
}

export async function createPushResponse(request, env = {}, { fetchImpl = fetch, now = Date.now(), store = env.PUSH_DB ? pushStore(env.PUSH_DB) : null } = {}) {
  if (!['GET', 'POST'].includes(request.method)) return new Response(null, { status: 405, headers: { allow: 'GET, POST' } });
  if (!store) return request.method === 'GET' ? json({ available: false }) : refuse(503, 'unavailable', 'Alerts are not set up on this site.');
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
      if (await store.count() >= MAX_SUBSCRIPTIONS) return refuse(503, 'full', 'All places for alerts are taken just now.');
      // The first message proves that the address works, to us and to the reader.
      const hello = JSON.stringify({ title: 'Alerts are on', body: 'You will hear about new reports for your saved searches, usually within half an hour.', url: '/', tag: 'live-map-on' });
      if (await send(subscription, hello, vapid, { fetchImpl, subject: SUBJECT, now }) !== 'sent') return refuse(502, 'push-failed', 'Your browser’s push service did not take our test message.');
    }
    await store.save({ id, ...subscription, searches: searches.map((search) => (search.place ? { ...search, place: coarse(search.place) } : search)), visited: now });
    return json({ ok: true, alerts: searches.length });
  } catch { return refuse(503, 'unavailable', 'Alerts are not available just now.'); }
}
