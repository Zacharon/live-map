// For a DOM-free mount: any property a fake node does not know is a no-op method, so a panel can build and render.
export function fake(extra = {}) {
  const own = { dataset: {}, style: {}, classList: { add() {}, remove() {} }, hidden: false, parentElement: { hidden: false }, ...extra };
  return new Proxy(own, { get: (o, k) => (k in o ? o[k] : typeof k === "symbol" ? undefined : () => fake()), set: (o, k, v) => { o[k] = v; return true; } });
}
