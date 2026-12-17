import test from "node:test";
import assert from "node:assert/strict";
import {
  COLUMNS, LAYOUT_KEY, MAX_ITEMS, MAX_TABS, PRESETS, addItem, addTab, compact, keyStep, loadLayout, moveItem, normaliseLayout, presetLayout,
  readingOrder, removeItem, settle, removeTab, renameTab, replaceItems, resizeItem, saveLayout, serialiseLayout, swapReading,
} from "../src/markets/layout.js";
import { CATALOG, WIDGETS } from "../src/markets/widgets.js";

const memory = (initial = {}) => { const data = new Map(Object.entries(initial)); return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); return true; } }; };
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const noOverlaps = (items) => items.every((a, i) => items.every((b, j) => i === j || !overlap(a, b)));
const inBounds = (items) => items.every((i) => i.x >= 0 && i.x + i.w <= COLUMNS && i.w >= 1 && i.h >= 1);

test("every preset only names real widgets and loads without overlaps", () => {
  for (const preset of PRESETS) {
    for (const [type] of preset.items) assert.ok(CATALOG[type], preset.id + " names unknown widget " + type);
    const layout = presetLayout(preset.id, CATALOG);
    assert.equal(layout.items.length, preset.items.length, preset.id);
    assert.ok(noOverlaps(layout.items) && inBounds(layout.items), preset.id);
  }
  assert.equal(new Set(WIDGETS.map((w) => w.type)).size, WIDGETS.length);
});

test("a layout survives save and load unchanged", () => {
  const storage = memory();
  const layout = normaliseLayout(null, CATALOG);
  const moved = settle(replaceItems(layout, layout.active, moveItem(layout.tabs[0].items, layout.tabs[0].items[0].id, 3, 7, CATALOG)));
  assert.equal(saveLayout(storage, moved), true);
  const loaded = loadLayout(storage, CATALOG);
  assert.deepEqual(loaded.tabs, moved.tabs);
  assert.equal(loaded.active, moved.active);
  assert.equal(loaded.corrupt, undefined);
});

test("a failing storage reports the failed save instead of throwing", () => {
  assert.equal(saveLayout({ setItem() { throw new Error("denied"); } }, normaliseLayout(null, CATALOG)), false);
  assert.equal(saveLayout(null, normaliseLayout(null, CATALOG)), false);
  assert.equal(loadLayout({ getItem() { throw new Error("denied"); } }, CATALOG).tabs.length, 1);
});

test("corrupt saved layouts fall back to the default and are flagged", () => {
  const bad = ["{not json", "null", "[]", '"text"', "42", JSON.stringify({ version: 99, tabs: [] }), JSON.stringify({ version: 1, tabs: "x" }),
    JSON.stringify({ version: 1, tabs: [] }), JSON.stringify({ version: 1, tabs: [null, 5, "a"] })];
  for (const raw of bad) {
    const layout = loadLayout(memory({ [LAYOUT_KEY]: raw }), CATALOG);
    assert.equal(layout.tabs.length, 1, raw);
    assert.equal(layout.tabs[0].items.length, PRESETS[0].items.length, raw);
    assert.ok(noOverlaps(layout.tabs[0].items), raw);
  }
  assert.equal(loadLayout(memory({ [LAYOUT_KEY]: "{not json" }), CATALOG).corrupt, true);
  assert.equal(loadLayout(memory(), CATALOG).corrupt, undefined, "nothing saved is not corruption");
});

test("a damaged but readable layout is repaired item by item", () => {
  const layout = normaliseLayout({ version: 1, active: "missing", tabs: [
    { id: "a", name: "  <b>Mine</b>\u0001 ", items: [
      { id: "w", type: "fx", x: -5, y: -2, w: 999, h: 0 },
      { id: "w", type: "fx", x: "abc", y: null, w: NaN, h: 3 },
      { id: "z", type: "no-such-widget", x: 0, y: 0, w: 3, h: 3 },
      { type: "notes", x: 11, y: 0, w: 6, h: 3, options: { range: "1M", "bad key": "x", long: "y".repeat(100), nested: { a: 1 } } },
      null, "text",
    ] },
    { id: "a", name: "", items: "nope" },
  ] }, CATALOG);
  assert.equal(layout.active, "a");
  assert.equal(layout.tabs.length, 2);
  assert.equal(layout.tabs[0].name, "bMine/b", "markup characters and controls are stripped");
  assert.notEqual(layout.tabs[1].id, "a", "duplicate tab id is made unique");
  assert.equal(layout.tabs[1].name, "Tab 2");
  const items = layout.tabs[0].items;
  assert.equal(items.length, 3, "unknown widget types and junk are dropped");
  assert.equal(new Set(items.map((i) => i.id)).size, 3);
  assert.ok(noOverlaps(items) && inBounds(items));
  const notes = items.find((i) => i.type === "notes");
  assert.deepEqual(notes.options, { range: "1M" });
});

test("limits: widgets per tab, tabs, rows", () => {
  const many = Array.from({ length: 80 }, () => ({ type: "notes", x: 0, y: 0, w: 3, h: 3 }));
  assert.equal(normaliseLayout({ version: 1, active: "t", tabs: [{ id: "t", name: "t", items: many }] }, CATALOG).tabs[0].items.length, MAX_ITEMS);
  const tabs = Array.from({ length: 30 }, (_, i) => ({ id: "t" + i, name: "n", items: [] }));
  assert.equal(normaliseLayout({ version: 1, active: "t0", tabs }, CATALOG).tabs.length, MAX_TABS);
  let items = [];
  for (let i = 0; i < MAX_ITEMS; i += 1) items = addItem(items, "notes", CATALOG).items;
  assert.ok(addItem(items, "notes", CATALOG).error);
  assert.ok(addItem([], "nope", CATALOG).error);
});

test("move, resize and compaction keep items apart and inside the grid", () => {
  let items = presetLayout("overview", CATALOG).items;
  const id = items[0].id;
  items = moveItem(items, id, 100, 100, CATALOG);
  assert.ok(noOverlaps(items) && inBounds(items));
  items = moveItem(items, id, -4, -4, CATALOG);
  assert.equal(items.find((i) => i.id === id).x, 0);
  items = moveItem(items, id, 5, 0, CATALOG);
  assert.ok(noOverlaps(items));
  const before = items.find((i) => i.id === id);
  items = resizeItem(items, id, 1, 1, CATALOG);
  const small = items.find((i) => i.id === id);
  assert.ok(small.w >= CATALOG[small.type].minW && small.h >= CATALOG[small.type].minH, "minimum size is enforced");
  items = resizeItem(items, id, 50, 3, CATALOG);
  assert.equal(items.find((i) => i.id === id).w, COLUMNS - items.find((i) => i.id === id).x + items.find((i) => i.id === id).x - 0, "cannot exceed the grid");
  assert.ok(noOverlaps(items) && inBounds(items));
  assert.equal(before.id, id);
  assert.deepEqual(moveItem(items, "ghost", 1, 1, CATALOG), items, "an unknown id changes nothing");
});

test("keyboard steps move and resize by one cell", () => {
  const items = [{ id: "a", type: "fx", x: 2, y: 2, w: 5, h: 6 }];
  assert.deepEqual(keyStep(items, "a", "ArrowRight", "move", CATALOG)[0], { id: "a", type: "fx", x: 3, y: 2, w: 5, h: 6 });
  assert.deepEqual(keyStep(items, "a", "ArrowDown", "resize", CATALOG)[0], { id: "a", type: "fx", x: 2, y: 2, w: 5, h: 7 });
  assert.equal(keyStep(items, "a", "ArrowLeft", "resize", CATALOG)[0].w, 4);
  assert.equal(keyStep(items, "a", "Enter", "move", CATALOG), items);
});

test("compact packs upward and leaves the fixed item where it is", () => {
  const packed = compact([{ id: "a", type: "fx", x: 0, y: 9, w: 4, h: 2 }, { id: "b", type: "fx", x: 0, y: 20, w: 4, h: 2 }]);
  assert.deepEqual(packed.map((i) => i.y), [0, 2]);
  const fixed = compact([{ id: "a", type: "fx", x: 0, y: 0, w: 4, h: 2 }, { id: "b", type: "fx", x: 0, y: 5, w: 4, h: 2 }], "b");
  assert.equal(fixed.find((i) => i.id === "b").y, 5);
  assert.equal(fixed.find((i) => i.id === "a").y, 0);
});

test("add and remove widgets; ids stay unique", () => {
  let items = [];
  const ids = [];
  for (let i = 0; i < 3; i += 1) { const r = addItem(items, "fx", CATALOG); items = r.items; ids.push(r.id); }
  assert.equal(new Set(ids).size, 3);
  items = removeItem(items, ids[1]).items;
  assert.equal(items.length, 2);
  assert.equal(addItem(items, "fx", CATALOG).id, ids[1], "a freed id is reused");
  assert.ok(removeItem(items, "ghost").error);
});

test("tabs: add, rename, delete, and always keep one", () => {
  let layout = normaliseLayout(null, CATALOG);
  const added = addTab(layout, "Rates", CATALOG, "rates");
  layout = added.layout;
  assert.equal(layout.tabs.length, 2);
  assert.equal(layout.active, added.id);
  assert.equal(layout.tabs[1].items.length, PRESETS.find((p) => p.id === "rates").items.length);
  layout = renameTab(layout, added.id, "  My rates  ");
  assert.equal(layout.tabs[1].name, "My rates");
  layout = renameTab(layout, added.id, "   ");
  assert.equal(layout.tabs[1].name, "My rates", "blank rename keeps the old name");
  layout = removeTab(layout, added.id).layout;
  assert.equal(layout.tabs.length, 1);
  assert.equal(layout.active, layout.tabs[0].id);
  assert.ok(removeTab(layout, layout.active).error);
  while (!addTab(layout, "x", CATALOG).error) layout = addTab(layout, "x", CATALOG).layout;
  assert.equal(layout.tabs.length, MAX_TABS);
});

test("phone reading order and swapping neighbours", () => {
  const items = [{ id: "a", type: "fx", x: 6, y: 0, w: 5, h: 3 }, { id: "b", type: "fx", x: 0, y: 0, w: 5, h: 3 }, { id: "c", type: "fx", x: 0, y: 3, w: 5, h: 3 }];
  assert.deepEqual(readingOrder(items).map((i) => i.id), ["b", "a", "c"]);
  const swapped = swapReading(items, "c", -1);
  assert.deepEqual(readingOrder(swapped).map((i) => i.id), ["b", "c", "a"]);
  assert.ok(noOverlaps(swapped));
  assert.equal(swapReading(items, "b", -1), items, "first item cannot move up");
});

test("serialised layouts carry no extra fields", () => {
  const layout = { ...normaliseLayout(null, CATALOG), secret: "x" };
  assert.ok(!serialiseLayout(layout).includes("secret"));
  assert.ok(!serialiseLayout(layout).includes("defaulted"));
});
