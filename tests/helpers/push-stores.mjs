// Two stand-ins for the alert service's database: one in memory, and the real SQL on Node's own SQLite
// (Node 22 and later). tests/push-tests.mjs holds both to the same behaviour.
import { pushStore } from "../../src/push/store.js";

export function memoryStore() {
  const settings = new Map(), subscriptions = new Map(), seen = new Map();
  let outbox = [], next = 1;
  const copy = (value) => JSON.parse(JSON.stringify(value));
  return {
    async prepare() {},
    async setting(name) { return settings.has(name) ? copy(settings.get(name)) : null; },
    async setSetting(name, value) { settings.set(name, copy(value)); },
    async firstSetting(name, value) { if (!settings.has(name)) settings.set(name, copy(value)); return this.setting(name); },
    async count() { return subscriptions.size; },
    async has(id) { return subscriptions.has(id); },
    async save(row) { subscriptions.set(row.id, copy(row)); },
    async subscriptions() { return [...subscriptions.values()].map(({ id, endpoint, p256dh, auth, searches }) => copy({ id, endpoint, p256dh, auth, searches })); },
    async remove(ids) { ids.forEach((id) => subscriptions.delete(id)); outbox = outbox.filter((one) => !ids.includes(one.id)); },
    async forget(before) { for (const [id, row] of subscriptions) if (row.visited < before) subscriptions.delete(id); },
    async seen(feed) { return new Map([...(seen.get(feed) || new Map())].map(([id, [weight]]) => [id, weight])); },
    async addSeen(feed, rows, at) { const known = seen.get(feed) || new Map(); rows.forEach(([id, weight]) => known.set(id, [weight, at])); seen.set(feed, known); },
    async dropSeen(feed, before) { for (const [id, [, at]] of seen.get(feed) || []) if (at < before) seen.get(feed).delete(id); },
    async queue(messages, at) { messages.forEach(([id, message]) => { outbox.push({ n: next, id, message, at }); next += 1; }); },
    async waiting(limit) { return outbox.slice(0, limit).map(({ n, id, message }) => ({ n, id, message })); },
    async unqueue(numbers) { outbox = outbox.filter((one) => !numbers.includes(one.n)); },
    async dropWaiting(before) { outbox = outbox.filter((one) => one.at >= before); },
  };
}

/** Cloudflare D1's calls on Node's SQLite. */
export function d1(DatabaseSync, file = ":memory:") {
  const db = new DatabaseSync(file);
  const statement = (sql, values = []) => ({ bind: (...next) => statement(sql, next), all: async () => ({ results: db.prepare(sql).all(...values).map((row) => ({ ...row })) }), run: async () => db.prepare(sql).run(...values) });
  return { prepare: (sql) => statement(sql), batch: (list) => Promise.all(list.map((one) => one.run())) };
}

export async function stores() {
  const sqlite = await import("node:sqlite").catch(() => null);
  return [["memory", memoryStore], ...(sqlite ? [["SQLite", () => pushStore(d1(sqlite.DatabaseSync))]] : [])];
}
