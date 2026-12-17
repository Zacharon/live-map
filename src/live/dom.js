// Tiny DOM builder. Text always goes in as text nodes, never as HTML, so feed content cannot inject markup.
export function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === false || value === null || value === undefined) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}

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
