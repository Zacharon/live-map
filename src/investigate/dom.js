// Tiny DOM helpers for the investigation panel. Text is always set with textContent; nothing from a
// feed is ever parsed as HTML.
const SVG = 'http://www.w3.org/2000/svg';

function apply(node, attrs) {
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue;
    if (key === 'class') node.setAttribute('class', value);
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, String(value));
  }
  return node;
}

function append(node, children) {
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    node.append(typeof child === 'object' ? child : document.createTextNode(String(child)));
  }
  return node;
}

export const h = (tag, attrs = {}, ...children) => append(apply(document.createElement(tag), attrs), children);
export const svg = (tag, attrs = {}, ...children) => append(apply(document.createElementNS(SVG, tag), attrs), children);

export function clear(node) {
  while (node.firstChild) node.firstChild.remove();
  return node;
}

export function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function safeFileName(name, fallback = 'case') {
  return String(name || '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || fallback;
}

export function reducedMotion(getState) {
  return Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) || getState?.()?.reducedMotion === true;
}
