// Two stand-ins for the alert service's database: one in memory, and the real SQL on Node's own SQLite
// (Node 22 and later). tests/push-tests.mjs holds both to the same behaviour.
import { FIRST_WAIT_MS, MOST_FAILURES, pushStore } from "../../src/push/store.js";

export function memoryStore() {
  const settings = new Map(), subscriptions = new Map(), seen = new Map(), trouble = new Map(), takers = new Map();
  let outbox = [], next = 1, locked = 0;
  const copy = (value) => JSON.parse(JSON.stringify(value));
  const drop = (ids) => { ids.forEach((id) => { subscriptions.delete(id); trouble.delete(id); }); outbox = outbox.filter((one) => !ids.includes(one.id)); };
  return {
    async prepare() {},
    async setting(name) { return settings.has(name) ? copy(settings.get(name)) : null; },
    async setSetting(name, value) { settings.set(name, copy(value)); },
    async firstSetting(name, value) { if (!settings.has(name)) settings.set(name, copy(value)); return this.setting(name); },
    async lock(now, until) { if (locked > now) return false; locked = until; return true; },
    async unlock() { locked = 0; },
    async count() { return subscriptions.size; },
    async any() { return subscriptions.size > 0; },
    async has(id) { return subscriptions.has(id); },
    async save(row, most) { if (subscriptions.size >= most && !subscriptions.has(row.id)) return false; subscriptions.set(row.id, copy(row)); return true; },
    async take(day, who, most) { const key = `${day} ${who}`; const taken = takers.get(key) || 0; if (taken >= most) return false; takers.set(key, taken + 1); return true; },
    async forgetTakers(day) { for (const key of takers.keys()) if (!key.startsWith(day)) takers.delete(key); for (const name of settings.keys()) if (name.startsWith("salt:") && name !== `salt:${day}`) settings.delete(name); },
    async subscribers(after, limit) { return [...subscriptions.values()].filter((row) => row.id > after).sort((a, b) => (a.id < b.id ? -1 : 1)).slice(0, limit).map(({ id, searches }) => copy({ id, searches })); },
    async remove(ids) { drop(ids); },
    async forget(before) { drop([...subscriptions.values()].filter((row) => row.visited < before).map((row) => row.id)); },
    async seen(feed) { return new Map([...(seen.get(feed) || new Map())].map(([id, [weight]]) => [id, weight])); },
    async begin({ feed, seen: rows, read, todo, at }) { const known = seen.get(feed) || new Map(); rows.forEach(([id, weight]) => known.set(id, [weight, at])); seen.set(feed, known); settings.set(`read:${feed}`, copy(read)); settings.set("todo", copy(todo)); },
    async advance({ messages, todo, at }) { messages.forEach(([id, message]) => { outbox.push({ n: next, id, message, at }); next += 1; }); settings.set("todo", copy(todo)); },
    async dropSeen(feed, before) { for (const [id, [, at]] of seen.get(feed) || []) if (at < before) seen.get(feed).delete(id); },
    async waiting(limit, now) {
      const failures = (id) => trouble.get(id)?.failures || 0;
      const first = outbox.filter((one, index) => outbox.findIndex((other) => other.id === one.id) === index && subscriptions.has(one.id) && (trouble.get(one.id)?.retry || 0) <= now);
      return first.sort((a, b) => failures(a.id) - failures(b.id) || a.n - b.n).slice(0, limit).map(({ n, id, message }) => { const { endpoint, p256dh, auth } = subscriptions.get(id); return { n, id, message, endpoint, p256dh, auth }; });
    },
    async settle(results, now) {
      for (const { n, id, result } of results) {
        if (result === "sent") { outbox = outbox.filter((one) => one.n !== n); trouble.delete(id); }
        if (result === "failed") { const failures = trouble.get(id)?.failures || 0; trouble.set(id, { failures: failures + 1, retry: now + FIRST_WAIT_MS * 2 ** failures }); }
        if (result === "gone" || trouble.get(id)?.failures >= MOST_FAILURES) drop([id]);
      }
    },
    async dropWaiting(before) { outbox = outbox.filter((one) => one.at >= before); },
  };
}

/** Cloudflare D1's calls on Node's SQLite. A batch is one transaction, as on D1. */
export function d1(DatabaseSync, file = ":memory:") {
  const db = new DatabaseSync(file);
  const statement = (sql, values = []) => ({ bind: (...next) => statement(sql, next), all: async () => ({ results: db.prepare(sql).all(...values).map((row) => ({ ...row })) }), run: async () => db.prepare(sql).run(...values), now: () => db.prepare(sql).run(...values) });
  return {
    prepare: (sql) => statement(sql),
    async batch(list) { db.exec("BEGIN"); try { const done = list.map((one) => one.now()); db.exec("COMMIT"); return done; } catch (error) { db.exec("ROLLBACK"); throw error; } },
  };
}

export async function stores() {
  const sqlite = await import("node:sqlite").catch(() => null);
  return [["memory", memoryStore], ...(sqlite ? [["SQLite", () => pushStore(d1(sqlite.DatabaseSync))]] : [])];
}
