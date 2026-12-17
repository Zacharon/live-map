// Markets workspace: a grid of widgets people can add, remove, move, resize, reset and save,
// arranged in named tabs. Nothing loads or polls until open(). close() removes every timer,
// listener and request. See docs/MARKETS_WORKSPACE.md.
import { createDataClient } from "./data-client.js";
import { createGrid } from "./grid.js";
import {
  LAYOUT_KEY, MAX_TABS, PRESETS, addItem, addTab, keyStep, loadLayout, moveItem, normaliseLayout, presetLayout, removeItem, removeTab,
  renameTab, replaceItems, resizeItem, saveLayout, settle, swapReading,
} from "./layout.js";
import { CATALOG, DEFAULT_SOURCES, WIDGET_BY_TYPE } from "./widgets.js";
import { NOTES_KEY, PORTFOLIO_KEY } from "./widgets-local.js";
import { cleanHolding } from "./portfolio.js";
import { esc } from "./widget-kit.js";
import { watchlistRows } from "../dashboards/finance-watchlist.js";
import { withWorldBankSnapshot } from "../research/worldbank-snapshot.js";
import { registerResearchCommands } from "../research/commands.js";
import { QUOTE_SYMBOL } from "../research/quotes.js";

function createSession() {
  const values = new Map(), listeners = new Map();
  return {
    get: (key) => values.get(key),
    set(key, value) { values.set(key, value); for (const fn of Array.from(listeners.get(key) || [])) fn(value); },
    on(key, fn) { if (!listeners.has(key)) listeners.set(key, new Set()); listeners.get(key).add(fn); return () => listeners.get(key).delete(fn); },
  };
}

async function defaultFetchJson(url, { signal } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  signal?.addEventListener("abort", () => controller.abort(), { once: true });
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { accept: "application/json" } });
    if (!response.ok) throw new Error("HTTP " + response.status);
    return await response.json();
  } finally { clearTimeout(timer); }
}

export function mountMarketsWorkspace(context) {
  const { host, getState = () => ({}), commands, announce = () => {}, storage = null } = context;
  const now = context.now || Date.now;
  const session = createSession();
  const client = createDataClient({ fetchJson: (url) => (context.fetchJson || defaultFetchJson)(url, {}), now });
  // A failed World Bank request falls back to the dated static snapshot, labelled as a saved copy.
  const research = withWorldBankSnapshot(createDataClient({ fetchJson: (url) => (context.fetchJson || defaultFetchJson)(url, {}), now, endpoint: "/api/research" }), (url) => (context.fetchJson || defaultFetchJson)(url, {}));
  const env = { getState, fetchJson: context.fetchJson || defaultFetchJson, storage, onEvents: context.onEvents };
  let layout = null, root = null, grid = null, opened = false, saveTimer = null, saved = true, renaming = false;
  const unregister = [];

  const ensureLayout = () => (layout ??= loadLayout(storage, CATALOG));
  const tab = () => ensureLayout().tabs.find((t) => t.id === layout.active);
  const resolveTab = (ref) => (ref ? ensureLayout().tabs.find((t) => t.id === ref || t.name.toLowerCase() === String(ref).toLowerCase()) : tab());

  function persist() {
    clearTimeout(saveTimer);
    layout = settle(ensureLayout());
    saved = saveLayout(storage, layout);
    if (saved && layout.corrupt) layout = { ...layout, corrupt: false };
    if (grid) grid.sync(tab().items);
    paintSaved();
    return saved;
  }
  const persistSoon = () => { clearTimeout(saveTimer); saveTimer = setTimeout(persist, 300); };

  function setItems(items, tabId = layout.active) {
    layout = replaceItems(ensureLayout(), tabId, items);
    if (grid && tabId === layout.active) grid.sync(items);
    persistSoon();
  }

  function mountWidget(item, body, setStatus) {
    const def = WIDGET_BY_TYPE.get(item.type);
    const controller = new AbortController();
    const destroyers = [];
    let force = false;
    let instance = null;
    const api = {
      id: item.id, body, options: item.options || {}, signal: controller.signal, client, research, session, env, commands, now, announce,
      status: setStatus, forceNext: () => { const f = force; force = false; return f; },
      setOption(key, value) { const t = tab(); setItems(t.items.map((i) => (i.id === item.id ? { ...i, options: { ...i.options, [key]: value } } : i))); },
      onDestroy: (fn) => destroyers.push(fn),
      refresh: () => { force = true; return instance?.refresh?.(); },
    };
    setStatus({ state: "loading", source: DEFAULT_SOURCES[item.type] || { name: "This page" } });
    try { instance = def.mount(api); } catch (error) {
      body.innerHTML = '<div class="mw-msg" data-kind="failed" role="alert"><p>This widget failed to start: ' + esc(error?.message || "unknown error") + "</p></div>";
      setStatus({ state: "failed", source: { name: def.title } });
    }
    return {
      refresh: () => { force = true; return instance?.refresh?.(); },
      destroy() { controller.abort(); for (const fn of destroyers) { try { fn(); } catch { /* a widget cleanup must not stop the rest */ } } instance?.destroy?.(); },
    };
  }

  function build() {
    host.replaceChildren();
    root = document.createElement("section");
    root.className = "mw";
    root.setAttribute("aria-label", "Markets workspace");
    root.innerHTML = '<div class="mw-bar"><div class="mw-tabs" role="tablist" aria-label="Workspace tabs"></div><div class="mw-actions">' +
      '<label class="mw-sr" for="mw-add">Widget to add</label><select id="mw-add">' + Object.entries(CATALOG).map(([type, c]) => '<option value="' + type + '">' + esc(c.title) + "</option>").join("") + '</select><button type="button" data-do="add">Add widget</button>' +
      '<label class="mw-sr" for="mw-preset">Preset layout</label><select id="mw-preset">' + PRESETS.map((p) => '<option value="' + p.id + '">' + esc(p.name) + "</option>").join("") + '</select><button type="button" data-do="preset">Apply preset</button>' +
      '<button type="button" data-do="reset">Reset layout</button><button type="button" data-do="save">Save</button><span class="mw-saved" data-saved role="status"></span></div></div>' +
      '<p class="mw-lead">Public data only. Every widget names its source and data time. Nothing here is a quote, a forecast or advice. Your layout, holdings and notes stay in this browser.</p><div class="mw-stage"></div>';
    host.append(root);
    grid = createGrid({
      host: root.querySelector(".mw-stage"), titleOf: (item) => CATALOG[item.type]?.title || item.type, mountWidget,
      onMove: (id, x, y) => setItems(moveItem(tab().items, id, x, y, CATALOG)),
      onResize: (id, w, h) => setItems(resizeItem(tab().items, id, w, h, CATALOG)),
      onRemove: (id) => { const r = removeItem(tab().items, id); if (!r.error) { setItems(r.items); announce("Widget removed."); } },
      onSwap: (id, dir) => setItems(swapReading(tab().items, id, dir)),
      onRefresh: (id) => grid.refresh(id),
      onKey: (key, id, mode) => {
        if (key === "drop") return persist();
        const before = tab().items.find((i) => i.id === id);
        setItems(keyStep(tab().items, id, key, mode, CATALOG));
        const after = tab().items.find((i) => i.id === id);
        announce(mode === "resize" ? "Size " + after.w + " by " + after.h + "." : "Column " + (after.x + 1) + ", row " + (after.y + 1) + (before.x === after.x && before.y === after.y ? " (edge)." : "."));
      },
    });
    root.addEventListener("click", onClick);
    root.addEventListener("keydown", onTabKey);
    paintToolbar();
    grid.sync(tab().items);
  }

  function paintToolbar() {
    if (!root) return;
    const l = ensureLayout();
    const tabs = root.querySelector(".mw-tabs");
    tabs.innerHTML = l.tabs.map((t) => (renaming && t.id === l.active
      ? '<input class="mw-rename" data-rename value="' + esc(t.name) + '" maxlength="24" aria-label="Tab name">'
      : '<button type="button" role="tab" id="mw-tab-' + t.id + '" data-tab="' + t.id + '" aria-selected="' + (t.id === l.active) + '" tabindex="' + (t.id === l.active ? 0 : -1) + '">' + esc(t.name) + "</button>")).join("") +
      (l.tabs.length < MAX_TABS ? '<button type="button" data-do="newtab" aria-label="New tab">+</button>' : "") +
      '<button type="button" data-do="rename" aria-label="Rename this tab">Rename</button>' + (l.tabs.length > 1 ? '<button type="button" data-do="deltab" aria-label="Delete this tab">Delete tab</button>' : "");
    paintSaved();
    const input = tabs.querySelector("[data-rename]");
    if (input) { input.focus(); input.select(); }
  }

  function paintSaved() {
    if (!root) return;
    const l = ensureLayout();
    root.querySelector("[data-saved]").textContent = saved ? (l.corrupt ? "Saved layout was unreadable; showing the default." : "Layout kept in this browser.") : "Could not save: browser storage is blocked. The layout lasts until you leave.";
  }

  function switchTab(id) {
    layout = { ...ensureLayout(), active: id };
    renaming = false;
    paintToolbar();
    grid.sync([]);
    grid.sync(tab().items);
    persistSoon();
  }

  function onClick(event) {
    const t = event.target.closest("[data-tab]")?.dataset.tab;
    if (t) return switchTab(t);
    const act = event.target.closest("[data-do]")?.dataset.do;
    if (!act) return;
    const l = ensureLayout();
    if (act === "add") { const r = addItem(tab().items, root.querySelector("#mw-add").value, CATALOG); if (r.error) announce(r.error); else { setItems(r.items); announce("Widget added."); } }
    if (act === "preset") { const p = presetLayout(root.querySelector("#mw-preset").value, CATALOG); grid.sync([]); setItems(p.items); announce(p.name + " layout applied."); }
    if (act === "reset") { const p = presetLayout("overview", CATALOG); grid.sync([]); setItems(p.items); announce("Layout reset."); }
    if (act === "save") { const ok = persist(); announce(ok ? "Layout saved in this browser." : "Could not save the layout."); }
    if (act === "newtab") { const r = addTab(l, "Tab " + (l.tabs.length + 1), CATALOG, root.querySelector("#mw-preset").value); if (!r.error) { layout = r.layout; paintToolbar(); grid.sync([]); grid.sync(tab().items); persistSoon(); } }
    if (act === "rename") { renaming = true; paintToolbar(); }
    if (act === "deltab") { const r = removeTab(l, l.active); if (!r.error) { layout = r.layout; paintToolbar(); grid.sync([]); grid.sync(tab().items); persistSoon(); } }
  }

  function onTabKey(event) {
    if (event.target.matches("[data-rename]")) {
      if (event.key === "Enter" || event.key === "Escape") {
        event.preventDefault(); // otherwise the Enter press also "clicks" the tab button that receives focus
        if (event.key === "Enter") layout = renameTab(ensureLayout(), layout.active, event.target.value);
        renaming = false; paintToolbar(); persistSoon();
        root.querySelector('[role="tab"][aria-selected="true"]')?.focus();
      }
      return;
    }
    const tabButton = event.target.closest('[role="tab"]');
    if (!tabButton || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    const tabs = ensureLayout().tabs, at = tabs.findIndex((t) => t.id === tabButton.dataset.tab);
    const next = tabs[(at + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length];
    switchTab(next.id);
    root.querySelector('[data-tab="' + next.id + '"]')?.focus();
  }

  const open = () => {
    if (opened) return;
    opened = true;
    ensureLayout();
    build();
  };
  const close = () => {
    if (!opened) return;
    clearTimeout(saveTimer);
    if (layout) saveLayout(storage, settle(layout));
    grid?.destroy(); grid = null;
    root?.remove(); root = null;
    client.clear();
    research.clear();
    opened = false;
  };

  // Commands: people and the agent share these.
  const tabIdsHelp = "Tab id or name; defaults to the active tab.";
  const reg = (command) => unregister.push(commands.register(command));
  const presetIds = PRESETS.map((p) => p.id);
  const widgetTypes = Object.keys(CATALOG);
  const refreshView = () => { if (grid) { paintToolbar(); grid.sync(tab().items); } };
  reg({ name: "markets.open", title: "Open Markets workspace", description: "Open the markets widget workspace, optionally on one tab.", effect: "view",
    input: { type: "object", properties: { tab: { type: "string", maxLength: 40, description: tabIdsHelp } } },
    run({ tab: ref }) { const t = ref ? resolveTab(ref) : null; if (ref && !t) throw new Error("No such tab"); if (t) layout = { ...ensureLayout(), active: t.id }; open(); refreshView(); return { open: true, tab: tab().name, widgets: tab().items.map((i) => i.type) }; } });
  reg({ name: "markets.widget.add", title: "Add a markets widget", description: "Add a widget to a tab. Types: " + widgetTypes.join(", ") + ".", effect: "view",
    input: { type: "object", required: ["type"], properties: { type: { type: "string", enum: widgetTypes }, tab: { type: "string", maxLength: 40 } } },
    run({ type, tab: ref }) { const t = resolveTab(ref); if (!t) throw new Error("No such tab"); const r = addItem(t.items, type, CATALOG); if (r.error) throw new Error(r.error); setItems(r.items, t.id); persist(); return { id: r.id, tab: t.name }; } });
  reg({ name: "markets.widget.remove", title: "Remove a markets widget", description: "Remove a widget by id from a tab.", effect: "write",
    input: { type: "object", required: ["id"], properties: { id: { type: "string", maxLength: 40 }, tab: { type: "string", maxLength: 40 } } },
    run({ id, tab: ref }) { const t = resolveTab(ref); if (!t) throw new Error("No such tab"); const r = removeItem(t.items, id); if (r.error) throw new Error(r.error); setItems(r.items, t.id); persist(); return { removed: id }; } });
  reg({ name: "markets.layout.set", title: "Set markets layout", description: "Apply a preset layout (" + presetIds.join(", ") + ") to a tab, or switch to a tab.", effect: "write",
    input: { type: "object", properties: { preset: { type: "string", enum: presetIds }, tab: { type: "string", maxLength: 40 } } },
    run({ preset, tab: ref }) {
      if (!preset && !ref) throw new Error("Give a preset or a tab");
      const t = resolveTab(ref); if (!t) throw new Error("No such tab");
      layout = { ...ensureLayout(), active: t.id };
      if (preset) { grid?.sync([]); setItems(presetLayout(preset, CATALOG).items, t.id); persist(); }
      refreshView();
      return { tab: tab().name, widgets: tab().items.length };
    } });
  reg({ name: "markets.quote", title: "Read a market value", description: "Read a value the workspace can honestly show: an EUR/xxx reference rate, a crypto pair such as BTC-USD (when enabled on the server), a symbol from the imported closes file, or a stock quote from the operator's own provider key (owner only; otherwise says what setup is missing).", effect: "read",
    input: { type: "object", required: ["symbol"], properties: { symbol: { type: "string", maxLength: 20 } } },
    async run({ symbol }) {
      const s = symbol.trim().toUpperCase();
      const fxMatch = /^(?:EUR\/)?([A-Z]{3})$/.exec(s);
      if (s.includes("-")) {
        const r = await client.load("crypto", { products: s });
        if (r.state === "needs-setup") return { symbol: s, available: false, reason: "needs-setup", needs: r.data.needs };
        const row = r.data?.products?.find((p) => p.id === s);
        return row && !row.error ? { symbol: s, available: true, value: row.last, change24hPercent: row.percent, asOf: r.data.asOf, source: r.data.source.name, state: r.state } : { symbol: s, available: false, reason: r.state === "failed" ? "source failed" : "not found" };
      }
      for (const row of session.get("closes") ? watchlistRows(session.get("closes")) : []) if (row.symbol === s) return { symbol: s, available: true, value: row.close, asOf: row.date, source: "your file, unverified" };
      if (fxMatch) {
        const r = await client.load("fx-latest");
        const value = r.data?.rates?.[fxMatch[1]];
        if (typeof value === "number") return { symbol: "EUR/" + fxMatch[1], available: true, value, asOf: r.data.asOf, source: r.data.source.name, state: r.state };
        if (r.state === "failed") return { symbol: s, available: false, reason: "source failed" };
      }
      if (QUOTE_SYMBOL.test(s)) {
        const r = await research.load("quotes", { symbols: s });
        if (r.state === "needs-setup") return { symbol: s, available: false, reason: r.data.reason, needs: r.data.needs, message: r.data.message };
        const q = r.data?.quotes?.find((x) => x.symbol === s) ?? r.data?.quotes?.[0];
        if (q && Number.isFinite(q.price)) return { symbol: s, available: true, value: q.price, changePercent: q.percent, asOf: q.time, source: r.data.source.name + " (operator's key, owner only)", state: r.state };
        return { symbol: s, available: false, reason: r.state === "failed" ? "source failed" : q?.notFound ? "provider has no such symbol" : "unavailable" };
      }
      return { symbol: s, available: false, reason: "not found", message: "Not an ECB currency, a crypto pair or a symbol in the imported file." };
    } });
  registerResearchCommands({ register: reg, research, client, session });
  reg({ name: "markets.notes.save", title: "Save markets notes", description: "Save the notes text in this browser.", effect: "write",
    input: { type: "object", required: ["text"], properties: { text: { type: "string", maxLength: 20000 } } },
    run({ text }) { if (!storage || storage.setItem(NOTES_KEY, text) === false) throw new Error("Browser storage is blocked"); return { saved: text.length }; } });
  reg({ name: "markets.portfolio.save", title: "Save portfolio holdings", description: "Save portfolio holdings in this browser.", effect: "write",
    input: { type: "object", required: ["holdings"], properties: { holdings: { type: "array", maxItems: 40, items: { type: "object", properties: { symbol: { type: "string", maxLength: 15 }, quantity: { type: "number" }, cost: { type: "number" }, currency: { type: "string", maxLength: 3 } } } } } },
    run({ holdings }) { const clean = holdings.map(cleanHolding); if (clean.some((h) => h === null)) throw new Error("A holding is invalid"); if (!storage || storage.setItem(PORTFOLIO_KEY, JSON.stringify(clean)) === false) throw new Error("Browser storage is blocked"); return { saved: clean.length }; } });

  return {
    open, close,
    destroy() { close(); for (const off of unregister.splice(0)) off(); },
    // For tests and the integrator: current layout without touching the DOM.
    getLayout: () => ensureLayout(),
  };
}

export { LAYOUT_KEY, normaliseLayout };
