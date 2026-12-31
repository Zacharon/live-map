// Loads the reports a page shows: this week from the live feed and the news file, or a past week from the
// published archive. Both come back in one shape (src/feeds/live-feeds.js).
import { monthsOf, pastBrief, readHistory, readNews, weekEnd, withNews } from './live-feeds.js';

const LIVE_URL = '/api/events?hours=168&fields=brief';

export async function getJson(url, timeoutMs = 20000) {
  const response = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function loadNews() {
  const answer = await getJson('/api/news', 12000).catch(() => null);
  if (!answer?.available) return answer;
  const news = readNews(answer.news);
  return news ? { available: true, news } : null;
}

/** This week. The live feed decides whether the page has an answer; news is added when it came. */
export async function loadWeek(timeoutMs = 20000) {
  const [brief, news] = await Promise.all([getJson(LIVE_URL, timeoutMs), loadNews()]);
  if (!Array.isArray(brief?.events)) throw new Error('unexpected answer');
  return withNews(brief, news);
}

/** The seven days ending at `end`. Fails only when no month could be read at all. */
export async function loadPast(end) {
  const months = await Promise.all(monthsOf(end).map((month) => getJson(`/api/history?month=${month}`).then((answer) => (answer.available ? readHistory(answer.history, month) : null), () => null)));
  if (!months.some(Boolean)) throw new Error('no archive');
  return pastBrief(months, end);
}

/** The week a page address asks for: the end of a past one, or null for now. */
export const askedWeek = () => weekEnd(new URLSearchParams(location.search).get('week'));
export const dayOf = (ms) => { const day = new Date(ms); return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`; };
/** Moves the address to the week that ends on `day`, or back to now, so it can be shared. */
export function setWeek(day) {
  const url = new URL(location.href);
  if (day) url.searchParams.set('week', day); else url.searchParams.delete('week');
  history.pushState(null, '', url);
}
