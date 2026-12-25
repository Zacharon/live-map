// What the alert service remembers, in Cloudflare D1. Nothing here says who somebody is: an address given
// by their browser's push service, the searches they asked about, and when they last visited. For one day
// it also counts new places per internet address, under a scrambled name (src/api/push-response.js).
const TABLES = [
  'CREATE TABLE IF NOT EXISTS push_settings (name TEXT PRIMARY KEY, value TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS push_subscriptions (id TEXT PRIMARY KEY, endpoint TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, searches TEXT NOT NULL, visited INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS push_seen (feed TEXT NOT NULL, id TEXT NOT NULL, weight INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (feed, id))',
  'CREATE TABLE IF NOT EXISTS push_outbox (n INTEGER PRIMARY KEY, id TEXT NOT NULL, message TEXT NOT NULL, at INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS push_trouble (id TEXT PRIMARY KEY, failures INTEGER NOT NULL, retry INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS push_takers (day TEXT NOT NULL, who TEXT NOT NULL, taken INTEGER NOT NULL, PRIMARY KEY (day, who))',
];
const SET = 'INSERT INTO push_settings (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value';
const LISTED = 'IN (SELECT value FROM json_each(?))';

/** An address that failed this often in a row is dropped. With the waits below that takes at least five hours. */
export const MOST_FAILURES = 6;
/** The wait after a first failure. It doubles with each one that follows. */
export const FIRST_WAIT_MS = 10 * 60000;

// Lists travel as one JSON value, so a run stays a handful of statements however much it writes. What
// belongs together goes into one batch, which D1 writes completely or not at all.
export function pushStore(db) {
  const bound = (sql, ...values) => db.prepare(sql).bind(...values);
  const all = async (sql, ...values) => (await bound(sql, ...values).all()).results;
  const run = (sql, ...values) => bound(sql, ...values).run();
  const dropped = (ids) => ['push_subscriptions', 'push_outbox', 'push_trouble'].map((table) => bound(`DELETE FROM ${table} WHERE id ${LISTED}`, JSON.stringify(ids)));
  return {
    prepare: () => db.batch(TABLES.map((sql) => db.prepare(sql))),
    async setting(name) { const [row] = await all('SELECT value FROM push_settings WHERE name = ?', name); return row ? JSON.parse(row.value) : null; },
    setSetting: (name, value) => run(SET, name, JSON.stringify(value)),
    /** Keeps the first value when two visitors arrive together. */
    async firstSetting(name, value) { await run('INSERT OR IGNORE INTO push_settings (name, value) VALUES (?, ?)', name, JSON.stringify(value)); return this.setting(name); },
    /** True for one run at a time. A run that was cut short holds the lock until its time is up. */
    async lock(now, until) { return (await all(`${SET} WHERE CAST(value AS INTEGER) <= ? RETURNING name`, 'lock', String(until), now)).length > 0; },
    unlock: () => run("DELETE FROM push_settings WHERE name = 'lock'"),

    async count() { return (await all('SELECT COUNT(*) AS n FROM push_subscriptions'))[0].n; },
    async any() { return (await all('SELECT id FROM push_subscriptions LIMIT 1')).length > 0; },
    async has(id) { return (await all('SELECT id FROM push_subscriptions WHERE id = ?', id)).length > 0; },
    /** Counts and stores in one statement, so requests that arrive together cannot pass `most`. False when it is full. */
    async save({ id, endpoint, p256dh, auth, searches, visited }, most) {
      return (await all(`INSERT INTO push_subscriptions (id, endpoint, p256dh, auth, searches, visited) SELECT ?1, ?2, ?3, ?4, ?5, ?6
        WHERE (SELECT COUNT(*) FROM push_subscriptions) < ?7 OR EXISTS (SELECT 1 FROM push_subscriptions WHERE id = ?1)
        ON CONFLICT (id) DO UPDATE SET endpoint = excluded.endpoint, p256dh = excluded.p256dh, auth = excluded.auth, searches = excluded.searches, visited = excluded.visited
        RETURNING id`, id, endpoint, p256dh, auth, JSON.stringify(searches), visited, most)).length > 0;
    },
    /** Counts one new place for an address today. False, and nothing written, when it has had `most`. */
    async take(day, who, most) { return (await all('INSERT INTO push_takers (day, who, taken) VALUES (?, ?, 1) ON CONFLICT (day, who) DO UPDATE SET taken = taken + 1 WHERE taken < ? RETURNING taken', day, who, most)).length > 0; },
    forgetTakers: (day) => db.batch([bound('DELETE FROM push_takers WHERE day <> ?', day), bound("DELETE FROM push_settings WHERE name LIKE 'salt:%' AND name <> ?", `salt:${day}`)]),
    /** The next browsers in a fixed order, so matching can stop anywhere and go on later. */
    async subscribers(after, limit) { return (await all('SELECT id, searches FROM push_subscriptions WHERE id > ? ORDER BY id LIMIT ?', after, limit)).map((row) => ({ ...row, searches: JSON.parse(row.searches) })); },
    remove: (ids) => db.batch(dropped(ids)),
    forget: (before) => db.batch([
      bound('DELETE FROM push_subscriptions WHERE visited < ?', before),
      ...['push_outbox', 'push_trouble'].map((table) => db.prepare(`DELETE FROM ${table} WHERE id NOT IN (SELECT id FROM push_subscriptions)`)),
    ]),

    async seen(feed) { return new Map((await all('SELECT id, weight FROM push_seen WHERE feed = ?', feed)).map((row) => [row.id, row.weight])); },
    /** Notes what a feed held and what is left to match, together. */
    begin: ({ feed, seen, read, todo, at }) => db.batch([
      bound("INSERT OR REPLACE INTO push_seen (feed, id, weight, at) SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'), ? FROM json_each(?)", feed, at, JSON.stringify(seen)),
      bound(SET, `read:${feed}`, JSON.stringify(read)), bound(SET, 'todo', JSON.stringify(todo)),
    ]),
    /** Queues the messages for the browsers matched so far, and where to go on, together. */
    advance: ({ messages, todo, at }) => db.batch([
      bound("INSERT INTO push_outbox (id, message, at) SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), ? FROM json_each(?)", at, JSON.stringify(messages)),
      bound(SET, 'todo', JSON.stringify(todo)),
    ]),
    async dropSeen(feed, before) { await run('DELETE FROM push_seen WHERE feed = ? AND at < ?', feed, before); },

    /** One message per browser, the oldest. Addresses that failed wait their turn and come after the healthy ones. */
    waiting: (limit, now) => all(`SELECT MIN(o.n) AS n, o.id, o.message, s.endpoint, s.p256dh, s.auth FROM push_outbox o
      JOIN push_subscriptions s ON s.id = o.id LEFT JOIN push_trouble t ON t.id = o.id
      WHERE COALESCE(t.retry, 0) <= ? GROUP BY o.id ORDER BY COALESCE(t.failures, 0), MIN(o.n) LIMIT ?`, now, limit),
    /** Writes down how sending went: [{ n, id, result }]. */
    async settle(results, now) {
      const ids = (result) => JSON.stringify(results.filter((one) => one.result === result).map((one) => one.id));
      await db.batch([
        bound(`DELETE FROM push_outbox WHERE n ${LISTED}`, JSON.stringify(results.filter((one) => one.result === 'sent').map((one) => one.n))),
        bound(`DELETE FROM push_trouble WHERE id ${LISTED}`, ids('sent')),
        bound(`INSERT INTO push_trouble (id, failures, retry) SELECT value, 1, ?1 + ?2 FROM json_each(?3) WHERE true
          ON CONFLICT (id) DO UPDATE SET retry = ?1 + (?2 << failures), failures = failures + 1`, now, FIRST_WAIT_MS, ids('failed')),
        ...dropped(results.filter((one) => one.result === 'gone').map((one) => one.id)),
        ...['push_subscriptions', 'push_outbox'].map((table) => bound(`DELETE FROM ${table} WHERE id IN (SELECT id FROM push_trouble WHERE failures >= ?)`, MOST_FAILURES)),
        bound('DELETE FROM push_trouble WHERE failures >= ?', MOST_FAILURES),
      ]);
    },
    /** An alert that waited too long is old news. */
    dropWaiting: (before) => run('DELETE FROM push_outbox WHERE at < ?', before),
  };
}
