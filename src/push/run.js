// One run of the alert service, every five minutes: read one feed, find what is new in it, match it with
// everybody's searches, and send. See docs/ALERTS_WHEN_CLOSED.md for the limits this works inside.
import { matches, weightOf } from '../searches/search.js';
import { profileUrl } from '../profiles/profile-model.js';
import { outletCount } from '../ui/near-model.js';
import { feedFor, readFeed } from './feeds.js';
import { send } from './web-push.js';

export const SUBJECT = 'https://github.com/Zacharon/live-map';
/** A free Worker may make 50 requests in a run. Three read a feed. */
const MOST_SENT = 35;
const HOUR = 3600000;
const DAY = 24 * HOUR;
/** After a gap this long nobody was being served, so what is there now is not news. */
const GAP_MS = 6 * HOUR;
export const KEEP_DAYS = 90;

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
  return rows.filter((row) => searches.some((search) => matches(search, row) && !(seen.has(row.id) && seen.get(row.id) >= search.min)));
}

/** @param {ReturnType<typeof import('./store.js').pushStore>} store */
export async function runAlerts(store, { scheduledTime, fetchImpl = fetch, now = Date.now() }) {
  const vapid = await store.setting('vapid').catch(() => null);
  if (!vapid) return { idle: true };
  const subscribers = await store.subscriptions();
  if (!subscribers.length) return { idle: true };

  const feed = feedFor(scheduledTime);
  let found = 0;
  let failed = false;
  try {
    const [rows, seen, last] = [await readFeed(feed, { fetchImpl, now }), await store.seen(feed), await store.setting(`read:${feed}`)];
    const changed = rows.filter((row) => !seen.has(row.id) || weightOf(row) > seen.get(row.id));
    if (last && now - last < GAP_MS) {
      const messages = [];
      for (const one of subscribers) {
        const fresh = freshFor(one.searches, changed, seen);
        if (fresh.length) messages.push([one.id, JSON.stringify(messageFor(fresh))]);
      }
      found = messages.length;
      await store.queue(messages, now);
    }
    // Written after the queue: a run cut short repeats an alert instead of losing it.
    await store.addSeen(feed, changed.map((row) => [row.id, weightOf(row)]), now);
    await store.setSetting(`read:${feed}`, now);
  } catch { failed = true; }

  const waiting = await store.waiting(MOST_SENT);
  const byId = new Map(subscribers.map((one) => [one.id, one]));
  const results = await Promise.all(waiting.map(async (one) => (byId.has(one.id) ? send(byId.get(one.id), one.message, vapid, { fetchImpl, subject: SUBJECT, now }) : 'gone')));
  await store.unqueue(waiting.filter((_, index) => results[index] !== 'failed').map((one) => one.n));
  await store.remove([...new Set(waiting.filter((_, index) => results[index] === 'gone').map((one) => one.id))]);
  // Once a day, at the first run after midnight.
  if (scheduledTime % DAY < 5 * 60000) {
    await store.forget(now - KEEP_DAYS * DAY);
    for (const name of ['quakes', 'news', 'hazards']) await store.dropSeen(name, now - 10 * DAY);
  }
  await store.dropWaiting(now - 6 * HOUR);
  return { feed, failed, found, sent: results.filter((one) => one === 'sent').length };
}
