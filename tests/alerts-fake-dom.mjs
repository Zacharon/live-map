// A very small DOM, enough to mount the alerts tool and the palette in Node without a browser.
// It supports what those modules touch: elements, attributes, events that bubble, simple selectors,
// focus and a dialog with showModal and close. It is a test helper, not a browser.

const SELECTOR_PART = /\[([\w-]+)(?:=(?:"([^"]*)"|([^\]]*)))?\]|\.([\w-]+)|#([\w-]+)|:not\(((?:[^()]|\([^)]*\))*)\)/g;

function matchesCompound(node, compound) {
  const tagMatch = /^[a-z][a-z0-9]*/i.exec(compound);
  if (tagMatch && node.tagName.toLowerCase() !== tagMatch[0].toLowerCase()) return false;
  const rest = tagMatch ? compound.slice(tagMatch[0].length) : compound;
  for (const part of rest.matchAll(SELECTOR_PART)) {
    const [, attr, quoted, bare, className, id, negated] = part;
    if (attr) {
      const value = node.getAttribute(attr);
      const wanted = quoted ?? bare;
      if (value === null || (wanted !== undefined && value !== wanted)) return false;
    } else if (className) {
      if (!node.className.split(/\s+/).includes(className)) return false;
    } else if (id) {
      if (node.getAttribute('id') !== id) return false;
    } else if (negated !== undefined && matchesCompound(node, negated)) return false;
  }
  return true;
}
export const matches = (node, selector) => selector.split(/,(?![^[]*\])/).some((part) => matchesCompound(node, part.trim()));

export class FakeNode {
  constructor(tagName, doc) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = doc;
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.listeners = new Map();
    this.className = '';
    this._text = '';
    this.open = false;
    this.value = '';
    this.checked = false;
    this.dataset = {};
    this.tabIndex = 0;
    this.type = '';
  }
  get hidden() { return this.attributes.has('hidden'); }
  set hidden(value) { if (value) this.attributes.set('hidden', ''); else this.attributes.delete('hidden'); }
  get disabled() { return this.attributes.has('disabled'); }
  set disabled(value) { if (value) this.attributes.set('disabled', ''); else this.attributes.delete('disabled'); }
  get isConnected() { let node = this; while (node.parentNode) node = node.parentNode; return node === this.ownerDocument; }
  get textContent() { return this.children.length ? this.children.map((child) => (typeof child === 'string' ? child : child.textContent)).join('') : this._text; }
  set textContent(value) { this.children = []; this._text = String(value); }
  setAttribute(name, value) {
    const text = String(value);
    this.attributes.set(name, text);
    if (name === 'class') this.className = text;
    if (name === 'value') this.value = text;
    if (name === 'checked') this.checked = true;
    if (name === 'type') this.type = text;
    if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-(\w)/g, (_, c) => c.toUpperCase())] = text;
  }
  getAttribute(name) { if (name === 'class' && this.className) return this.className; return this.attributes.has(name) ? this.attributes.get(name) : null; }
  removeAttribute(name) { this.attributes.delete(name); }
  append(...nodes) { for (const node of nodes) { if (typeof node === 'string') { const t = new FakeNode('#text', this.ownerDocument); t._text = node; t.isText = true; t.parentNode = this; this.children.push(t); } else { node.parentNode?.children.splice(node.parentNode.children.indexOf(node), 1); node.parentNode = this; this.children.push(node); } } }
  replaceChildren(...nodes) { for (const child of this.children) child.parentNode = null; this.children = []; this._text = ''; this.append(...nodes); }
  cloneNode() { const copy = new FakeNode(this.tagName, this.ownerDocument); copy._text = this._text; copy.isText = this.isText; for (const [key, value] of this.attributes) copy.setAttribute(key, value); copy.append(...this.children.map((child) => child.cloneNode())); return copy; }
  remove() { if (this.parentNode) { this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); this.parentNode = null; } }
  contains(node) { for (let n = node; n; n = n.parentNode) if (n === this) return true; return false; }
  closest(selector) { for (let n = this; n && n.tagName; n = n.parentNode) if (!n.isText && matches(n, selector)) return n; return null; }
  descendants() { const out = []; for (const child of this.children) { if (child.isText) continue; out.push(child, ...child.descendants()); } return out; }
  querySelectorAll(selector) { return this.descendants().filter((node) => matches(node, selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  addEventListener(type, fn) { if (!this.listeners.has(type)) this.listeners.set(type, []); this.listeners.get(type).push(fn); }
  removeEventListener(type, fn) { const list = this.listeners.get(type); if (list) list.splice(list.indexOf(fn), 1); }
  dispatchEvent(event) {
    event.target ??= this;
    event.defaultPrevented ??= false;
    event.preventDefault ??= () => { event.defaultPrevented = true; };
    let stopped = false;
    event.stopPropagation = () => { stopped = true; };
    for (let node = this; node && !stopped; node = node.parentNode || (node === this.ownerDocument.body ? this.ownerDocument : null)) {
      for (const fn of (node.listeners?.get(event.type) || []).slice()) fn(event);
    }
    return !event.defaultPrevented;
  }
  focus() { if (!this.disabled) this.ownerDocument.activeElement = this; }
  click() { this.dispatchEvent({ type: 'click' }); }
  scrollIntoView() {}
  showModal() { this.open = true; }
  close() { if (this.open) { this.open = false; this.dispatchEvent({ type: 'close' }); } }
}

export function createFakeDom() {
  const doc = new FakeNode('#document', null);
  doc.ownerDocument = doc;
  doc.body = new FakeNode('body', doc);
  doc.body.parentNode = doc;
  doc.children.push(doc.body);
  doc.createElement = (tag) => new FakeNode(tag, doc);
  doc.activeElement = doc.body;
  doc.defaultView = {
    CustomEvent: class { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } },
    intervals: new Map(),
    nextInterval: 1,
    setInterval(fn) { const id = this.nextInterval++; this.intervals.set(id, fn); return id; },
    clearInterval(id) { this.intervals.delete(id); },
    timeouts: new Map(),
    setTimeout(fn) { const id = this.nextInterval++; this.timeouts.set(id, fn); return id; },
    clearTimeout(id) { this.timeouts.delete(id); },
    navigator: {},
    focus() {},
  };
  doc.querySelectorAll = (selector) => doc.body.querySelectorAll(selector);
  doc.querySelector = (selector) => doc.body.querySelector(selector);
  const host = doc.createElement('div');
  doc.body.append(host);
  return { doc, win: doc.defaultView, host };
}

export const press = (node, key, extra = {}) => { const event = { type: 'keydown', key, ...extra }; node.dispatchEvent(event); return event; };

// Run a callback with document and CSS stubs, because the modules build elements through the global document.
export async function withDom(run) {
  const dom = createFakeDom();
  const saved = { document: globalThis.document, CSS: globalThis.CSS };
  globalThis.document = dom.doc;
  globalThis.CSS = { escape: (value) => String(value) };
  try { return await run(dom); } finally { globalThis.document = saved.document; globalThis.CSS = saved.CSS; }
}

// An in-memory stand-in for localStorage; `data` is the map behind it.
export function memoryStorage() {
  const data = new Map();
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => { data.set(key, value); return true; }, data };
}
