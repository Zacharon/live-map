// Grid view: places widget shells on a 12-column CSS grid and handles pointer and keyboard
// move and resize. It owns no layout rules. Every change goes out through callbacks to layout.js.
import { COLUMNS, readingOrder } from "./layout.js";
import { STATE_LABELS, clockUtc, esc, link } from "./widget-kit.js";

export const ROW_PX = 60;
export const GAP_PX = 10;

export function createGrid({ host, titleOf, onMove, onResize, onRemove, onKey, onSwap, onRefresh, mountWidget, now = Date.now }) {
  const el = document.createElement("div");
  el.className = "mw-grid";
  el.setAttribute("role", "list");
  host.append(el);
  const shells = new Map();

  function shellFor(item) {
    const title = titleOf(item);
    const shell = document.createElement("article");
    shell.className = "mw-widget";
    shell.dataset.id = item.id;
    shell.dataset.type = item.type;
    shell.setAttribute("role", "listitem");
    shell.innerHTML = '<header class="mw-head"><h3 id="mwt-' + esc(item.id) + '">' + esc(title) + '</h3><span class="mw-tools">' +
      '<button type="button" data-act="move" class="mw-grab" aria-label="Move ' + esc(title) + '. Arrow keys move it, Escape or Tab to finish." title="Drag, or press then use arrow keys">Move</button>' +
      '<button type="button" data-act="resize" aria-label="Resize ' + esc(title) + '. Arrow keys resize it." title="Press then use arrow keys">Size</button>' +
      '<button type="button" data-act="up" class="mw-phone" aria-label="Move ' + esc(title) + ' up">↑</button><button type="button" data-act="down" class="mw-phone" aria-label="Move ' + esc(title) + ' down">↓</button>' +
      '<button type="button" data-act="refresh" aria-label="Refresh ' + esc(title) + '" title="Refresh">↻</button>' +
      '<button type="button" data-act="remove" aria-label="Remove ' + esc(title) + '" title="Remove">×</button></span></header>' +
      '<div class="mw-body" aria-labelledby="mwt-' + esc(item.id) + '"></div>' +
      '<footer class="mw-foot"><span data-src>Source: not yet loaded</span><span data-time></span><span class="mw-chip" data-state="loading">Loading</span></footer>' +
      '<span class="mw-grip" data-act="grip" aria-hidden="true"></span>';
    return shell;
  }

  function place(shell, item, order) {
    shell.style.setProperty("--x", item.x + 1);
    shell.style.setProperty("--y", item.y + 1);
    shell.style.setProperty("--w", item.w);
    shell.style.setProperty("--h", item.h);
    shell.style.setProperty("--order", order);
  }

  function status(shell, info) {
    const chip = shell.querySelector(".mw-chip");
    chip.dataset.state = info.state;
    chip.textContent = STATE_LABELS[info.state] + (info.note ? " · " + info.note : "");
    if (info.source !== undefined) shell.querySelector("[data-src]").innerHTML = "Source: " + (info.source.url ? link(info.source.url, info.source.name) : esc(info.source.name));
    shell.querySelector("[data-time]").textContent = info.asOf ? "Data: " + info.asOf.slice(0, 16).replace("T", " ") + (info.fetchedAt ? " · fetched " + clockUtc(info.fetchedAt) : "") : info.state === "loading" ? "" : info.state === "local" ? "Your own entries, no data time" : "Data time: unknown";
  }

  function sync(items) {
    const ids = new Set(items.map((i) => i.id));
    for (const [id, entry] of shells) if (!ids.has(id)) { entry.destroy?.(); entry.shell.remove(); shells.delete(id); }
    const order = new Map(readingOrder(items).map((item, index) => [item.id, index]));
    for (const item of items) {
      let entry = shells.get(item.id);
      if (!entry) {
        const shell = shellFor(item);
        entry = { shell, destroy: null };
        shells.set(item.id, entry);
        el.append(shell);
        const mounted = mountWidget(item, shell.querySelector(".mw-body"), (info) => status(shell, info));
        entry.destroy = mounted.destroy;
        entry.refresh = mounted.refresh;
      }
      place(entry.shell, item, order.get(item.id));
    }
  }

  const metrics = () => {
    const rect = el.getBoundingClientRect();
    return { col: (rect.width + GAP_PX) / COLUMNS, row: ROW_PX + GAP_PX };
  };

  let drag = null;
  el.addEventListener("pointerdown", (event) => {
    const grip = event.target.closest('[data-act="move"],[data-act="grip"]');
    const shell = event.target.closest(".mw-widget");
    if (!grip || !shell || event.button > 0 || getComputedStyle(el).display !== "grid") return;
    const kind = grip.dataset.act === "grip" ? "resize" : "move";
    event.preventDefault();
    const { col, row } = metrics();
    drag = { id: shell.dataset.id, kind, startX: event.clientX, startY: event.clientY, col, row, last: "" };
    grip.setPointerCapture?.(event.pointerId);
    shell.classList.add("is-dragging");
    drag.item = { x: Number(shell.style.getPropertyValue("--x")) - 1, y: Number(shell.style.getPropertyValue("--y")) - 1, w: Number(shell.style.getPropertyValue("--w")), h: Number(shell.style.getPropertyValue("--h")) };
  });
  el.addEventListener("pointermove", (event) => {
    if (!drag) return;
    const dx = Math.round((event.clientX - drag.startX) / drag.col), dy = Math.round((event.clientY - drag.startY) / drag.row);
    const key = drag.kind + dx + "," + dy;
    if (key === drag.last) return;
    drag.last = key;
    if (drag.kind === "move") onMove(drag.id, drag.item.x + dx, drag.item.y + dy);
    else onResize(drag.id, drag.item.w + dx, drag.item.h + dy);
  });
  const endDrag = () => { if (drag) { shells.get(drag.id)?.shell.classList.remove("is-dragging"); drag = null; onKey("drop"); } };
  el.addEventListener("pointerup", endDrag);
  el.addEventListener("pointercancel", endDrag);

  el.addEventListener("keydown", (event) => {
    const button = event.target.closest('[data-act="move"],[data-act="resize"]');
    if (!button || !event.key.startsWith("Arrow")) return;
    event.preventDefault();
    onKey(event.key, event.target.closest(".mw-widget").dataset.id, button.dataset.act);
  });
  el.addEventListener("click", (event) => {
    const act = event.target.closest("[data-act]")?.dataset.act, id = event.target.closest(".mw-widget")?.dataset.id;
    if (!id) return;
    if (act === "remove") onRemove(id);
    if (act === "refresh") onRefresh(id);
    if (act === "up") onSwap(id, -1);
    if (act === "down") onSwap(id, 1);
  });

  return {
    el, sync, status: (id, info) => { const e = shells.get(id); if (e) status(e.shell, info); },
    focus: (id, act) => shells.get(id)?.shell.querySelector('[data-act="' + act + '"]')?.focus(),
    refreshAll: () => { for (const e of shells.values()) e.refresh?.(); },
    refresh: (id) => shells.get(id)?.refresh?.(),
    destroy() { for (const e of shells.values()) e.destroy?.(); shells.clear(); el.remove(); },
    now,
  };
}
