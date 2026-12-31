import { h } from '../alerts/dom.js';

export { h };

export function externalLink(url, label, className = '') {
  const safe = (() => { try { const u = new URL(url); return u.protocol === 'https:' || u.protocol === 'http:' ? (u.username || u.password ? null : u.href) : null; } catch { return null; } })();
  if (!safe) return h('span', { class: `${className} ld-unavailable`, text: `${label} (link unavailable)` });
  return h('a', { class: className, href: safe, target: '_blank', rel: 'noopener noreferrer', text: `${label} \u2197` });
}

export function clock(iso, { seconds = false } = {}) {
  const ms = Date.parse(iso || '');
  if (!Number.isFinite(ms)) return '';
  return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}), month: 'short', day: 'numeric' }).format(ms);
}
