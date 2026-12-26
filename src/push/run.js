// One run of the alert service, every minute: read one feed when its turn has come, match what is new in
// it with everybody's searches, and send. What does not fit into a run waits for the next one.
// See docs/ALERTS_WHEN_CLOSED.md for the limits this works inside.
import { matches, textOf } from '../searches/search.js';
import { profileUrl } from '../profiles/profile-model.js';
import { outletCount } from '../ui/near-model.js';
import { feedFor, readFeed, turnOf } from './feeds.js';
import { send } from './web-push.js';

export const SUBJECT = 'https://github.com/Zacharon/live-map';
const HOUR = 3600000;
const DAY = 24 * HOUR;
/** After a gap this long nobody was being served, so what is there now is not news. An alert this old is not either. */
const GAP_MS = 6 * HOUR;
export const KEEP_DAYS = 90;
/** Longer than any run lasts. */
const LOCK_MS = 5 * 60000;

// A free Worker is stopped after 10 ms of processor time, and its clock stands still while it computes. So
// a run cannot measure itself: it adds up what its work costs, in milliseconds as measured, and stops at MOST_MS.
const MOST_MS = 8;
const PRICE = { quakes: 3, hazards: 5, news: 8, browser: 0.01, search: 0.004, pair: 0.00012, send: 0.8 };
/** New reports taken from a feed at once. The rest is still new at its next turn. */
const MOST_NEW = 100;
const PAGE = 50;
/** A Worker keeps six connections open at a time. */
const TOGETHER = 6;

const who = (row) => (row.news ? `${row.news.outlets === 1 ? 'Headline' : 'Headlines'} from ${outletCount(row)}. Not checked by us.` : `${row.source}. ${row.text}.`);
const cut = (value, max) => (value.length > max ? `${value.slice(0, max - 1)}…` : value);

/** One notification for everything new, so a busy hour is one buzz and not ten. */
export function messageFor(rows) {
  const [first] = rows;
  if (rows.length === 1) return { title: cut(first.short, 90), body: cut(`${first.news ? `${first.title}. ` : ''}${who(first)}`, 300), url: profileUrl('event', first.id), tag: first.id };
  return { title: `${rows.length} new reports`, body: rows.slice(0, 4).map((row) => cut(row.short, 80)).join('\n'), url: '/', tag: 'live-map-many' };
}

/**
 * Rows somebody should hear about: not seen before, or seen as less serious than their search asks for
 * and now serious enough, such as an earthquake that was corrected upwards.
 */
export function freshFor(searches, rows, seen) {
  return rows.filter((row) => searches.some((search) => !(seen.has(row.id) && seen.get(row.id) >= search.min) && matches(search, row)));
}

/** The part of a row that matching and the message need. It is kept until everybody has been matched. */
const slim = (row) => ({ id: row.id, kind: row.kind, severity: row.severity, title: row.title, short: row.short, text: row.text, source: row.source, lat: row.lat, lon: row.lon, folded: textOf(row), ...(row.news ? { news: { outlets: row.news.outlets } } : {}) });

/** Reads a feed and writes down what is new in it. Answers the matching this leaves to do, or null. */
async function takeNew(store, feed, { fetchImpl, now }) {
  const last = await store.setting(`read:${feed}`);
  const { builtAt, entries, rows } = await readFeed(feed, { fetchImpl, now, builtAt: last?.builtAt });
  const seen = entries.length ? await store.seen(feed) : new Map();
  const fresh = entries.filter((one) => !(seen.get(one.id) >= one.weight));
  const serving = Boolean(last) && now - last.at < GAP_MS;
  const taken = serving ? fresh.sort((a, b) => b.weight - a.weight).slice(0, MOST_NEW) : fresh;
  const full = serving ? rows(taken).map(slim) : [];
  const todo = full.length ? { at: now, after: '', rows: full, was: taken.filter((one) => seen.has(one.id)).map((one) => [one.id, seen.get(one.id)]) } : null;
  // An edition counts as read only when nothing of it is left.
  await store.begin({ feed, seen: taken.map((one) => [one.id, one.weight]), read: { at: now, builtAt: taken.length === fresh.length ? builtAt : null }, todo, at: now });
  return todo;
}

/** Matches browsers until the work is done or `left` is used up, and always at least one. */
async function matchSome(store, todo, left, now) {
  const was = new Map(todo.was);
  const messages = [];
  let { after } = todo;
  let done = false;
  while (left > 0 && !done) {
    const page = await store.subscribers(after, PAGE);
    for (const one of page) {
      const fresh = freshFor(one.searches, todo.rows, was);
      if (fresh.length) messages.push([one.id, JSON.stringify(messageFor(fresh))]);
      after = one.id;
      left -= PRICE.browser + one.searches.length * (PRICE.search + todo.rows.length * PRICE.pair);
      if (left <= 0) break;
    }
    done = !page.length || (page.length < PAGE && after === page.at(-1).id);
  }
  await store.advance({ messages, todo: done ? null : { ...todo, after }, at: now });
  return { found: messages.length, left };
}

/** Sends waiting messages. Each group is written down before the next, so a run cut short repeats six at most. */
async function sendSome(store, vapid, most, { fetchImpl, now }) {
  const waiting = most > 0 ? await store.waiting(most, now) : [];
  let sent = 0;
  for (let at = 0; at < waiting.length; at += TOGETHER) {
    const results = await Promise.all(waiting.slice(at, at + TOGETHER).map(async (one) => ({ n: one.n, id: one.id, result: await send(one, one.message, vapid, { fetchImpl, subject: SUBJECT, now }) })));
    await store.settle(results, now);
    sent += results.filter((one) => one.result === 'sent').length;
  }
  return sent;
}

async function tidy(store, now) {
  const today = new Date(now).toISOString().slice(0, 10);
  await store.dropWaiting(now - GAP_MS);
  if (await store.setting('tidied') === today) return;
  // Also makes the tables a newer version added.
  await store.prepare();
  await store.forgetTakers(today);
  await store.forget(now - KEEP_DAYS * DAY);
  for (const feed of ['quakes', 'news', 'hazards']) await store.dropSeen(feed, now - 10 * DAY);
  await store.setSetting('tidied', today);
}

/** @param {ReturnType<typeof import('./store.js').pushStore>} store */
export async function runAlerts(store, { scheduledTime, fetchImpl = fetch, now = Date.now() }) {
  const vapid = await store.setting('vapid').catch(() => null);
  if (!vapid) return { idle: true };
  await tidy(store, now);
  if (!(await store.any())) return { idle: true };
  if (!(await store.lock(now, now + LOCK_MS))) return { busy: true };
  try {
    const result = { feed: null, failed: false, found: 0, sent: 0 };
    let left = MOST_MS;
    let todo = await store.setting('todo');
    if (todo && now - todo.at >= GAP_MS) todo = null;
    if (!todo && await store.setting('turn') !== turnOf(scheduledTime)) {
      // Written first: a feed that breaks a run is not tried again before its next turn.
      await store.setSetting('turn', turnOf(scheduledTime));
      result.feed = feedFor(scheduledTime);
      left -= PRICE[result.feed];
      try { todo = await takeNew(store, result.feed, { fetchImpl, now }); } catch { result.failed = true; }
    }
    if (todo && left > 0) ({ found: result.found, left } = await matchSome(store, todo, left, now));
    result.sent = await sendSome(store, vapid, Math.floor(left / PRICE.send), { fetchImpl, now });
    return result;
  } finally { await store.unlock(); }
}
