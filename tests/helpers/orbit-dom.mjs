// A minimal DOM, enough to drive the real orbit desk without a browser.
export class FakeNode {
  constructor(tag, text = '') {
    Object.assign(this, {tagName: tag.toUpperCase(), children: [], parent: null, dataset: {}, attributes: {}, style: {}, listeners: {}, hidden: false, disabled: false, ownText: text, value: ''});
  }
  set textContent(value) { this.children = []; this.ownText = String(value); }
  get textContent() { return this.ownText + this.children.map((c) => c.textContent).join(''); }
  append(...nodes) { for (const item of nodes) { const node = typeof item === 'string' ? new FakeNode('#text', item) : item; node.parent = this; this.children.push(node); } }
  replaceChildren(...nodes) { this.ownText = ''; this.children = []; this.append(...nodes); }
  insertSibling(offset, nodes) { const list = this.parent.children; for (const n of nodes) n.parent = this.parent; list.splice(list.indexOf(this) + offset, 0, ...nodes); }
  before(...nodes) { this.insertSibling(0, nodes); }
  after(...nodes) { this.insertSibling(1, nodes); }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  fire(type, extra = {}) { for (const fn of this.listeners[type] || []) fn({preventDefault() {}, ...extra}); }
  all() { return this.children.flatMap((c) => [c, ...c.all()]); }
  matches(part) {
    const [, tag, attr, val] = /^(\w+)(?:\[(\w+)=(\w+)\])?$/.exec(part);
    return this.tagName === tag.toUpperCase() && (!attr || this[attr] === val);
  }
  querySelectorAll(selector) {
    let scope = [this];
    for (const part of selector.split(' ')) scope = scope.flatMap((n) => n.all()).filter((n) => n.matches(part));
    return [...new Set(scope)];
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}
export class FakeSelect extends FakeNode {
  constructor() { super('select'); this.selected = null; }
  options() { return this.querySelectorAll('option'); }
  add(option) { this.append(option); }
  get value() { return (this.selected && this.options().includes(this.selected) ? this.selected : this.options()[0])?.value ?? ''; }
  set value(v) { this.selected = this.options().find((o) => o.value === v) || null; }
}

export const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)); };
