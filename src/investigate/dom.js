export { clear, download, h, svg } from '../alerts/dom.js';

export function safeFileName(name, fallback = 'case') {
  return String(name || '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || fallback;
}

export function reducedMotion(getState) {
  return Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) || getState?.()?.reducedMotion === true;
}
