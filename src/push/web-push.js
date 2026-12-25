// Web Push without a library: message encryption (RFC 8291 over RFC 8188) and the sender's signed
// identity (VAPID, RFC 8292), with the WebCrypto that Workers, Node and browsers share.
const text = new TextEncoder();
const EC = { name: 'ECDH', namedCurve: 'P-256' };
const RECORD = 4096;
/** Payload that fits one record: 4096 minus the header (86), the tag (16) and the end mark (1). */
export const MAX_PAYLOAD = 3993;

export const toBase64Url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export function fromBase64Url(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+={0,2}$/.test(value)) throw new Error('not base64url');
  return Uint8Array.from(atob(value.replace(/=+$/, '').replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0));
}

const join = (...parts) => { const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0)); let at = 0; for (const part of parts) { out.set(part, at); at += part.length; } return out; };

async function hkdf(salt, secret, info, length) {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

/** Encrypts one message for a subscription, with a new key pair and salt each time. */
export async function encrypt(message, { p256dh, auth }) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const payload = text.encode(message);
  if (payload.length > MAX_PAYLOAD) throw new Error('message too long');
  const theirs = fromBase64Url(p256dh);
  const pair = await crypto.subtle.generateKey(EC, true, ['deriveBits']);
  const ours = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', theirs, EC, false, []) }, pair.privateKey, 256));
  const secret = await hkdf(fromBase64Url(auth), shared, join(text.encode('WebPush: info\0'), theirs, ours), 32);
  const key = await crypto.subtle.importKey('raw', await hkdf(salt, secret, text.encode('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const iv = await hkdf(salt, secret, text.encode('Content-Encoding: nonce\0'), 12);
  // 2 marks the last record.
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, join(payload, Uint8Array.of(2))));
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, RECORD);
  return join(salt, size, Uint8Array.of(ours.length), ours, sealed);
}

/** A new sender key: { publicKey } goes to browsers, { jwk } stays on the server. */
export async function newVapidKey() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return { publicKey: toBase64Url(await crypto.subtle.exportKey('raw', pair.publicKey)), jwk: await crypto.subtle.exportKey('jwk', pair.privateKey) };
}

/** Signs in to one push service. Good for every message to that host for twelve hours. */
export async function vapidHeader(endpoint, vapid, { subject, now = Date.now() }) {
  const part = (value) => toBase64Url(text.encode(JSON.stringify(value)));
  const claim = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })}`;
  const key = await crypto.subtle.importKey('jwk', vapid.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, text.encode(claim));
  return `vapid t=${claim}.${toBase64Url(signature)}, k=${vapid.publicKey}`;
}

// The push services browsers use. A subscription names the address we send to, so it must be one of these:
// otherwise anyone could make the server call any address.
const HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)?push\.apple\.com$/, /^[a-z0-9-]+\.notify\.windows\.com$/];

/** A clean copy of a browser's subscription, or null. */
export function readSubscription(raw) {
  try {
    const url = new URL(raw.endpoint);
    if (raw.endpoint.length > 1000 || url.protocol !== 'https:' || url.port || url.username || url.password || !HOSTS.some((host) => host.test(url.hostname))) return null;
    const { p256dh, auth } = raw.keys;
    const key = fromBase64Url(p256dh);
    // 4 marks a key written out in full, the only form browsers send.
    if (key.length !== 65 || key[0] !== 4 || fromBase64Url(auth).length !== 16) return null;
    return { endpoint: url.href, p256dh, auth };
  } catch { return null; }
}

// One signature serves every message of a run to the same push service.
const signed = new WeakMap();
function headerFor(endpoint, vapid, options) {
  const known = signed.get(vapid) || new Map();
  signed.set(vapid, known);
  const { origin } = new URL(endpoint);
  if (!known.has(origin)) known.set(origin, vapidHeader(endpoint, vapid, options));
  return known.get(origin);
}

/** Sends one message. Answers "sent", "gone" when the subscription no longer exists, or "failed". */
export async function send(subscription, message, vapid, { fetchImpl = fetch, subject, now, ttlSeconds = 6 * 3600 }) {
  try {
    const response = await fetchImpl(subscription.endpoint, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(8000),
      headers: { authorization: await headerFor(subscription.endpoint, vapid, { subject, now }), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: String(ttlSeconds), urgency: 'normal' },
      body: await encrypt(message, subscription),
    });
    await response.body?.cancel();
    return response.ok ? 'sent' : [404, 410].includes(response.status) ? 'gone' : 'failed';
  } catch { return 'failed'; }
}
