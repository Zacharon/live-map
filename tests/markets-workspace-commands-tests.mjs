import test from "node:test";
import assert from "node:assert/strict";
import { createCommands } from "../src/agent/commands.js";
import { mountMarketsWorkspace } from "../src/markets/index.js";
import { LAYOUT_KEY } from "../src/markets/layout.js";
import { NOTES_KEY, PORTFOLIO_KEY } from "../src/markets/widgets-local.js";

const memory = (blocked = false) => { const data = new Map(); return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { if (blocked) return false; data.set(k, v); return true; } }; };
const setup = ({ storage = memory(), fetchJson = async () => { throw new Error("offline"); } } = {}) => {
  const commands = createCommands();
  const workspace = mountMarketsWorkspace({ host: null, commands, storage, fetchJson, getState: () => ({}) });
  return { commands, workspace, storage };
};

test("mounting registers the commands and loads nothing", () => {
  const { commands, workspace, storage } = setup({ fetchJson: async () => assert.fail("no request before open") });
  const names = commands.list().map((c) => c.name).sort();
  const effects0 = () => Object.fromEntries(commands.list().map((c) => [c.name, c.effect]));
  assert.deepEqual(names, ["markets.company", "markets.insiders", "markets.layout.set", "markets.macro", "markets.notes.save", "markets.open", "markets.portfolio.save", "markets.quote", "markets.screen", "markets.study", "markets.widget.add", "markets.widget.remove"]);
  for (const n of ["markets.company", "markets.insiders", "markets.macro", "markets.screen", "markets.study"]) assert.equal(effects0()[n], "read", n);
  assert.equal(storage.data.size, 0, "mounting writes nothing");
  const effects = Object.fromEntries(commands.list().map((c) => [c.name, c.effect]));
  assert.equal(effects["markets.quote"], "read");
  assert.equal(effects["markets.notes.save"], "write");
  assert.equal(effects["markets.portfolio.save"], "write");
  workspace.destroy();
  assert.equal(commands.list().length, 0, "destroy removes the commands");
});

test("widgets can be added and removed by command and the layout is saved", async () => {
  const { commands, storage } = setup();
  const added = await commands.run("markets.widget.add", { type: "crypto" });
  assert.equal(added.ok, true);
  assert.match(added.result.id, /^crypto-\d+$/);
  const saved = JSON.parse(storage.data.get(LAYOUT_KEY));
  assert.ok(saved.tabs[0].items.some((i) => i.id === added.result.id));
  assert.equal((await commands.run("markets.widget.remove", { id: added.result.id })).ok, true);
  assert.ok(!JSON.parse(storage.data.get(LAYOUT_KEY)).tabs[0].items.some((i) => i.id === added.result.id));
  assert.equal((await commands.run("markets.widget.remove", { id: "ghost" })).ok, false);
  assert.equal((await commands.run("markets.widget.add", { type: "nope" })).ok, false);
  assert.equal((await commands.run("markets.widget.add", { type: "fx", extra: 1 })).ok, false);
  assert.equal((await commands.run("markets.widget.add", { type: "fx", tab: "no such tab" })).ok, false);
});

test("layout.set applies a preset and rejects bad input", async () => {
  const { commands, storage } = setup();
  const r = await commands.run("markets.layout.set", { preset: "desk" });
  assert.equal(r.ok, true);
  assert.deepEqual(JSON.parse(storage.data.get(LAYOUT_KEY)).tabs[0].items.map((i) => i.type).sort(), ["backtest", "movers", "portfolio", "watchlist"]);
  assert.equal((await commands.run("markets.layout.set", {})).ok, false);
  assert.equal((await commands.run("markets.layout.set", { preset: "nonsense" })).ok, false);
});

test("a corrupt saved layout does not stop the commands", async () => {
  const storage = memory();
  storage.data.set(LAYOUT_KEY, "{broken");
  const { commands } = setup({ storage });
  const r = await commands.run("markets.widget.add", { type: "notes" });
  assert.equal(r.ok, true);
  assert.equal(JSON.parse(storage.data.get(LAYOUT_KEY)).version, 1, "the damaged value was replaced by a valid layout");
});

test("quote: reference rates, crypto gating, and no invented stock quotes", async () => {
  const fetchJson = async (url) => {
    const u = new URL(url, "https://x.test");
    if (u.searchParams.get("dataset") === "fx-latest") return { data: { asOf: "2026-12-16", rates: { USD: 1.08 }, source: { name: "Frankfurter" }, previous: null } };
    if (u.searchParams.get("dataset") === "crypto") return { data: { disabled: true, needs: ["MARKET_DATA_CRYPTO_ENABLED"], source: { name: "x" } } };
    if (u.pathname === "/api/research" && u.searchParams.get("dataset") === "quotes") return { data: { disabled: true, reason: "needs-setup", needs: ["FINANCE_API_KEY", "FINANCE_QUOTES_PROVIDER", "FINANCE_QUOTES_TERMS_REVIEWED"], source: { name: "No quote provider configured" } } };
    throw new Error("unexpected");
  };
  const { commands } = setup({ fetchJson });
  const fx = (await commands.run("markets.quote", { symbol: "eur/usd" })).result;
  assert.deepEqual([fx.available, fx.value, fx.asOf], [true, 1.08, "2026-12-16"]);
  const crypto = (await commands.run("markets.quote", { symbol: "BTC-USD" })).result;
  assert.equal(crypto.available, false);
  assert.equal(crypto.reason, "needs-setup");
  const stock = (await commands.run("markets.quote", { symbol: "AAPL" })).result;
  assert.equal(stock.available, false);
  assert.deepEqual(stock.needs, ["FINANCE_API_KEY", "FINANCE_QUOTES_PROVIDER", "FINANCE_QUOTES_TERMS_REVIEWED"], "the server's setup list is passed through");
  assert.equal("value" in stock, false, "no number is returned for a stock");
  const missing = (await commands.run("markets.quote", { symbol: "XYZ" })).result;
  assert.equal(missing.available, false, "an unlisted currency is not invented");
});

test("quote reports a failed source instead of a number", async () => {
  const { commands } = setup({ fetchJson: async () => { throw new Error("down"); } });
  const r = (await commands.run("markets.quote", { symbol: "USD" })).result;
  assert.equal(r.available, false);
  assert.equal(r.reason, "source failed");
});

test("saving notes and portfolio is a write: the agent needs approval, a person does not", async () => {
  const { commands, storage } = setup();
  const agent = await commands.run("markets.notes.save", { text: "hi" }, { actor: "agent" });
  assert.equal(agent.needsApproval, true);
  assert.equal(storage.data.has(NOTES_KEY), false);
  assert.equal((await commands.run("markets.notes.save", { text: "hi" }, { actor: "person" })).ok, true);
  assert.equal(storage.data.get(NOTES_KEY), "hi");
  const holdings = [{ symbol: "AAA", quantity: 2, cost: 3, currency: "USD" }];
  assert.equal((await commands.run("markets.portfolio.save", { holdings }, { actor: "agent" })).needsApproval, true);
  assert.equal((await commands.run("markets.portfolio.save", { holdings }, { actor: "agent", approved: true })).ok, true);
  assert.deepEqual(JSON.parse(storage.data.get(PORTFOLIO_KEY)), [{ symbol: "AAA", quantity: 2, cost: 3, currency: "USD" }]);
  assert.equal((await commands.run("markets.portfolio.save", { holdings: [{ symbol: "<x>", quantity: 1 }] }, { actor: "person" })).ok, false);
  assert.equal((await commands.run("markets.notes.save", { text: "x".repeat(20001) }, { actor: "person" })).ok, false);
});

test("a blocked browser storage is reported, not hidden", async () => {
  const { commands } = setup({ storage: memory(true) });
  const notes = await commands.run("markets.notes.save", { text: "hi" }, { actor: "person" });
  assert.equal(notes.ok, false);
  assert.match(notes.error, /storage is blocked/);
  assert.equal((await commands.run("markets.portfolio.save", { holdings: [] }, { actor: "person" })).ok, false);
  const nothing = setup({ storage: null });
  assert.equal((await nothing.commands.run("markets.notes.save", { text: "hi" }, { actor: "person" })).ok, false);
});

test("nothing in the workspace accepts or stores a key", async () => {
  const { commands } = setup();
  for (const c of commands.list()) assert.ok(!/key|token|secret|password/i.test(JSON.stringify(c.input.properties || {})), c.name + " has no credential input");
});
