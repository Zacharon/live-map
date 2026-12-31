// Small DOM builder. Text always goes in as textContent, never as markup, because feed text is untrusted.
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
    node.append(typeof child === 'object' ? child : String(child));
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

let counter = 0;
export const uid = (prefix) => `${prefix}-${(counter += 1).toString(36)}`;
