// Layout model for the Markets workspace: a 12-column grid, named tabs and presets.
// Pure functions only. Every function returns new data, and anything read from storage goes
// through normaliseLayout(), so a corrupt or old saved layout can never break the page.
export const COLUMNS = 12;
export const MAX_TABS = 8;
export const MAX_ITEMS = 24;
export const MAX_ROWS = 60;
export const LAYOUT_KEY = "live-map.markets.layout.v1";
export const LAYOUT_VERSION = 1;

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const int = (value, fallback) => (Number.isFinite(Number(value)) && value !== null && value !== "" ? Math.round(Number(value)) : fallback);
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** catalog: {type: {minW, minH, w, h}}. */
export function sizeFor(catalog, type) {
  const def = catalog[type];
  return def ? { w: def.w, h: def.h, minW: def.minW ?? 2, minH: def.minH ?? 2 } : null;
}

/** Packs items upward. The `fixed` item keeps its own position; the rest settle around it. */
export function compact(items, fixedId = null) {
  const order = [...items].sort((a, b) => (a.id === fixedId ? -1 : b.id === fixedId ? 1 : a.y - b.y || a.x - b.x || a.id.localeCompare(b.id)));
  const placed = [];
  for (const item of order) {
    const next = { ...item };
    if (item.id !== fixedId) {
      next.y = 0;
      while (placed.some((other) => overlaps(next, other)) && next.y < MAX_ROWS) next.y += 1;
    }
    placed.push(next);
  }
  const byId = new Map(placed.map((item) => [item.id, item]));
  return items.map((item) => byId.get(item.id));
}

function fit(item, size) {
  const w = clamp(int(item.w, size.w), size.minW, COLUMNS);
  const h = clamp(int(item.h, size.h), size.minH, 24);
  return { ...item, w, h, x: clamp(int(item.x, 0), 0, COLUMNS - w), y: clamp(int(item.y, 0), 0, MAX_ROWS) };
}

export function normaliseItems(raw, catalog) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const items = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object" || typeof entry.type !== "string" || !Object.hasOwn(catalog, entry.type)) continue;
    let id = typeof entry.id === "string" && /^[a-z0-9-]{1,40}$/.test(entry.id) ? entry.id : entry.type + "-" + (items.length + 1);
    while (seen.has(id)) id += "x";
    seen.add(id);
    items.push(fit({ id, type: entry.type, x: entry.x, y: entry.y, w: entry.w, h: entry.h, ...(typeof entry.options === "object" && entry.options && !Array.isArray(entry.options) ? { options: cleanOptions(entry.options) } : {}) }, sizeFor(catalog, entry.type)));
    if (items.length >= MAX_ITEMS) break;
  }
  return compact(items);
}

// Options are small user choices such as a symbol or a range. Only short strings and numbers survive.
function cleanOptions(options) {
  const out = {};
  for (const [key, value] of Object.entries(options).slice(0, 8)) {
    if (!/^[a-zA-Z]{1,20}$/.test(key)) continue;
    if (typeof value === "string" && value.length <= 40) out[key] = value;
    else if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
  }
  return out;
}

const tabName = (value, fallback) => {
  const text = Array.from(String(value ?? "")).filter((ch) => ch.codePointAt(0) >= 32 && ch !== "<" && ch !== ">").join("").trim().slice(0, 24);
  return text || fallback;
};

export function presetLayout(id, catalog) {
  const preset = PRESETS.find((p) => p.id === id) ?? PRESETS[0];
  return { id: preset.id, name: preset.name, items: normaliseItems(preset.items.map(([type, x, y, w, h]) => ({ type, x, y, w, h })), catalog) };
}

/** Always returns a valid layout. `defaulted` says the saved value could not be used. */
export function normaliseLayout(raw, catalog) {
  const fallback = () => ({ version: LAYOUT_VERSION, active: "overview", tabs: [presetLayout("overview", catalog)], defaulted: true });
  if (!raw || typeof raw !== "object" || raw.version !== LAYOUT_VERSION || !Array.isArray(raw.tabs)) return fallback();
  const ids = new Set();
  const tabs = [];
  for (const tab of raw.tabs.slice(0, MAX_TABS)) {
    if (!tab || typeof tab !== "object") continue;
    let id = typeof tab.id === "string" && /^[a-z0-9-]{1,40}$/.test(tab.id) ? tab.id : "tab-" + (tabs.length + 1);
    while (ids.has(id)) id += "x";
    ids.add(id);
    tabs.push({ id, name: tabName(tab.name, "Tab " + (tabs.length + 1)), items: normaliseItems(tab.items, catalog) });
  }
  if (!tabs.length) return fallback();
  const active = tabs.some((t) => t.id === raw.active) ? raw.active : tabs[0].id;
  return { version: LAYOUT_VERSION, active, tabs, defaulted: false };
}

/** Packs every tab upward, as a reload would. Called before saving so what you see is what comes back. */
export function settle(layout) {
  return { ...layout, tabs: layout.tabs.map((t) => ({ ...t, items: compact(t.items) })) };
}

export function serialiseLayout(layout) {
  return JSON.stringify({ version: LAYOUT_VERSION, active: layout.active, tabs: layout.tabs.map((t) => ({ id: t.id, name: t.name, items: t.items })) });
}

export function loadLayout(storage, catalog) {
  let text = null;
  try { text = storage?.getItem(LAYOUT_KEY) ?? null; } catch { text = null; }
  let raw = null;
  try { raw = text === null ? null : JSON.parse(text); } catch { raw = null; }
  const layout = normaliseLayout(raw, catalog);
  // Something was saved but could not be used: say so instead of silently replacing it.
  if (layout.defaulted && text !== null) layout.corrupt = true;
  return layout;
}

/** Returns true when the write went through. */
export function saveLayout(storage, layout) {
  if (!storage) return false;
  try { return storage.setItem(LAYOUT_KEY, serialiseLayout(layout)) !== false; } catch { return false; }
}

export function nextId(items, type) {
  const used = new Set(items.map((i) => i.id));
  for (let n = 1; ; n += 1) if (!used.has(type + "-" + n)) return type + "-" + n;
}

export function addItem(items, type, catalog) {
  const size = sizeFor(catalog, type);
  if (!size) return { error: "Unknown widget type" };
  if (items.length >= MAX_ITEMS) return { error: "A tab holds at most " + MAX_ITEMS + " widgets." };
  const bottom = items.reduce((m, i) => Math.max(m, i.y + i.h), 0);
  const item = { id: nextId(items, type), type, x: 0, y: bottom, w: size.w, h: size.h };
  return { items: compact([...items, item]), id: item.id };
}

export function removeItem(items, id) {
  if (!items.some((i) => i.id === id)) return { error: "No such widget" };
  return { items: compact(items.filter((i) => i.id !== id)) };
}

export function moveItem(items, id, x, y, catalog) {
  const item = items.find((i) => i.id === id);
  if (!item) return items;
  const moved = fit({ ...item, x, y }, sizeFor(catalog, item.type));
  return compact(items.map((i) => (i.id === id ? moved : i)), id);
}

export function resizeItem(items, id, w, h, catalog) {
  const item = items.find((i) => i.id === id);
  if (!item) return items;
  const resized = fit({ ...item, w, h }, sizeFor(catalog, item.type));
  return compact(items.map((i) => (i.id === id ? resized : i)), id);
}

/** One step by keyboard. */
export function keyStep(items, id, key, mode, catalog) {
  const item = items.find((i) => i.id === id);
  if (!item) return items;
  const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
  if (!d) return items;
  return mode === "resize" ? resizeItem(items, id, item.w + d[0], item.h + d[1], catalog) : moveItem(items, id, item.x + d[0], item.y + d[1], catalog);
}

/** Reading order, used for one column on a phone. */
export const readingOrder = (items) => [...items].sort((a, b) => a.y - b.y || a.x - b.x);

export function addTab(layout, name, catalog, presetId = "blank") {
  if (layout.tabs.length >= MAX_TABS) return { error: "At most " + MAX_TABS + " tabs." };
  const id = nextId(layout.tabs, "tab");
  const preset = presetId === "blank" ? { items: [] } : presetLayout(presetId, catalog);
  return { layout: { ...layout, active: id, tabs: [...layout.tabs, { id, name: tabName(name, "Tab " + (layout.tabs.length + 1)), items: preset.items }] }, id };
}

export function removeTab(layout, id) {
  if (layout.tabs.length <= 1) return { error: "Keep at least one tab." };
  const tabs = layout.tabs.filter((t) => t.id !== id);
  return { layout: { ...layout, tabs, active: layout.active === id ? tabs[0].id : layout.active } };
}

export function renameTab(layout, id, name) {
  return { ...layout, tabs: layout.tabs.map((t) => (t.id === id ? { ...t, name: tabName(name, t.name) } : t)) };
}

export function replaceItems(layout, id, items) {
  return { ...layout, tabs: layout.tabs.map((t) => (t.id === id ? { ...t, items } : t)) };
}

// [type, x, y, w, h] on the 12-column grid. The rows are about 60 px each.
export const PRESETS = [
  { id: "overview", name: "Overview", items: [["hours", 0, 0, 4, 4], ["fx", 4, 0, 5, 6], ["treasury", 9, 0, 3, 6], ["official-rates", 0, 4, 4, 4], ["calendar", 0, 8, 4, 5], ["news", 4, 6, 4, 5], ["setup", 8, 6, 4, 5]] },
  { id: "rates", name: "Rates and FX", items: [["treasury", 0, 0, 6, 6], ["official-rates", 6, 0, 6, 4], ["fx", 0, 6, 8, 7], ["fx-chart", 8, 4, 4, 5]] },
  { id: "markets", name: "Crypto and futures", items: [["crypto", 0, 0, 5, 5], ["commodities", 5, 0, 7, 6], ["quotes", 0, 5, 5, 4], ["heatmap", 5, 6, 7, 5]] },
  { id: "research", name: "Research", items: [["filings", 0, 0, 7, 7], ["news", 7, 0, 5, 7], ["calendar", 0, 7, 6, 5], ["notes", 6, 7, 6, 5]] },
  { id: "fundamentals", name: "Fundamentals", items: [["company", 0, 0, 8, 8], ["insiders", 8, 0, 4, 8], ["screener", 0, 8, 7, 8], ["macro", 7, 8, 5, 8]] },
  { id: "studies", name: "Charts and studies", items: [["study", 0, 0, 8, 9], ["quotes", 8, 0, 4, 5], ["fx", 8, 5, 4, 6], ["scenario", 0, 9, 8, 7]] },
  { id: "desk", name: "My desk", items: [["watchlist", 0, 0, 6, 6], ["movers", 6, 0, 6, 6], ["portfolio", 0, 6, 6, 6], ["backtest", 6, 6, 6, 7]] },
];

/** Swap a widget with its neighbour in reading order (used for one column on a phone). */
export function swapReading(items, id, direction) {
  const order = readingOrder(items);
  const at = order.findIndex((i) => i.id === id);
  const other = order[at + direction];
  if (at < 0 || !other) return items;
  const a = order[at];
  const swapped = items.map((i) => (i.id === a.id ? { ...i, x: other.x, y: other.y } : i.id === other.id ? { ...i, x: a.x, y: a.y } : i));
  return compact(swapped, a.id);
}
