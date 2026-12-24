// What the alert service remembers, in Cloudflare D1. Nothing here says who somebody is: an address given
// by their browser's push service, the searches they asked about, and when they last visited.
const TABLES = [
  'CREATE TABLE IF NOT EXISTS push_settings (name TEXT PRIMARY KEY, value TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS push_subscriptions (id TEXT PRIMARY KEY, endpoint TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, searches TEXT NOT NULL, visited INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS push_seen (feed TEXT NOT NULL, id TEXT NOT NULL, weight INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (feed, id))',
  'CREATE TABLE IF NOT EXISTS push_outbox (n INTEGER PRIMARY KEY, id TEXT NOT NULL, message TEXT NOT NULL, at INTEGER NOT NULL)',
];

// Lists travel as one JSON value, so a run stays a handful of statements however much it writes.
export function pushStore(db) {
  const all = async (sql, ...values) => (await db.prepare(sql).bind(...values).all()).results;
  const run = (sql, ...values) => db.prepare(sql).bind(...values).run();
  return {
    prepare: () => db.batch(TABLES.map((sql) => db.prepare(sql))),
    async setting(name) { const [row] = await all('SELECT value FROM push_settings WHERE name = ?', name); return row ? JSON.parse(row.value) : null; },
    setSetting: (name, value) => run('INSERT INTO push_settings (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value', name, JSON.stringify(value)),
    /** Keeps the first value when two visitors arrive together. */
    async firstSetting(name, value) { await run('INSERT OR IGNORE INTO push_settings (name, value) VALUES (?, ?)', name, JSON.stringify(value)); return this.setting(name); },
    async count() { return (await all('SELECT COUNT(*) AS n FROM push_subscriptions'))[0].n; },
    async has(id) { return (await all('SELECT id FROM push_subscriptions WHERE id = ?', id)).length > 0; },
    save: ({ id, endpoint, p256dh, auth, searches, visited }) => run('INSERT OR REPLACE INTO push_subscriptions (id, endpoint, p256dh, auth, searches, visited) VALUES (?, ?, ?, ?, ?, ?)', id, endpoint, p256dh, auth, JSON.stringify(searches), visited),
    async subscriptions() { return (await all('SELECT id, endpoint, p256dh, auth, searches FROM push_subscriptions')).map((row) => ({ ...row, searches: JSON.parse(row.searches) })); },
    async remove(ids) {
      if (!ids.length) return;
      await run('DELETE FROM push_subscriptions WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(ids));
      await run('DELETE FROM push_outbox WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(ids));
    },
    forget: (before) => run('DELETE FROM push_subscriptions WHERE visited < ?', before),
    async seen(feed) { return new Map((await all('SELECT id, weight FROM push_seen WHERE feed = ?', feed)).map((row) => [row.id, row.weight])); },
    async addSeen(feed, rows, at) { if (rows.length) await run("INSERT OR REPLACE INTO push_seen (feed, id, weight, at) SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'), ? FROM json_each(?)", feed, at, JSON.stringify(rows)); },
    async dropSeen(feed, before) { await run('DELETE FROM push_seen WHERE feed = ? AND at < ?', feed, before); },
    async queue(messages, at) { if (messages.length) await run("INSERT INTO push_outbox (id, message, at) SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), ? FROM json_each(?)", at, JSON.stringify(messages)); },
    waiting: (limit) => all('SELECT n, id, message FROM push_outbox ORDER BY n LIMIT ?', limit),
    async unqueue(numbers) { if (numbers.length) await run('DELETE FROM push_outbox WHERE n IN (SELECT value FROM json_each(?))', JSON.stringify(numbers)); },
    /** An alert that waited too long is old news. */
    dropWaiting: (before) => run('DELETE FROM push_outbox WHERE at < ?', before),
  };
}
