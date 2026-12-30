// Just enough DOM for createMarkets: every selector gets one node. The browser journey covers the real one.
export function fakeDialog() {
  const nodes = new Map(), inserted = [], attrs = {};
  const node = () => ({
    listeners: {}, innerHTML: '', textContent: '', value: '', hidden: false, files: [], options: [], dataset: {},
    addEventListener(type, listener) { this.listeners[type] = listener; },
    insertAdjacentHTML(_where, html) { inserted.push(html); },
    replaceChildren(...items) { this.options = items; this.value = items[0]?.value ?? ''; },
    add(item) { this.options.push(item); if (this.options.length === 1) this.value = item.value; },
    querySelector() { return null; }, setAttribute() {}, showModal() { dialog.open = true; }, closest() { return node(); },
  });
  const find = (selector) => nodes.get(selector) ?? nodes.set(selector, node()).get(selector);
  const dialog = node();
  dialog.querySelector = find;
  dialog.setAttribute = (key, value) => { attrs[key] = value; };
  const list = node();
  find('[data-financial-events]').querySelector = () => list;
  return { dialog, find, list, inserted, attrs };
}
