// /api/news and /api/history: news by town and past months, from the files CAIRN publishes every two hours
// (docs/NEWS_AND_HISTORY.md). `reason` says why there is none: nobody published it, or GitHub did not answer.
import { HISTORY_MAX_BYTES, NEWS_MAX_BYTES, readHistory, readNews } from '../feeds/live-feeds.js';
import { publicJson, publishedFile, wrongMethod } from './published-file.js';

export const newsFile = publishedFile({ path: 'live-feeds/news.json', maxBytes: NEWS_MAX_BYTES, read: readNews, freshMs: 15 * 60000, retryMs: 5 * 60000 });

// A visitor looks at one or two months at a time, and a Worker has little memory.
const KEEP_MONTHS = 6;
const months = new Map();
function monthFile(month) {
  let file = months.get(month);
  if (!file) {
    file = publishedFile({ path: `live-feeds/history-${month}.json`, maxBytes: HISTORY_MAX_BYTES, read: (raw) => readHistory(raw, month), freshMs: 60 * 60000 });
    if (months.size >= KEEP_MONTHS) months.delete(months.keys().next().value);
  } else months.delete(month);
  months.set(month, file);
  return file;
}
export function clearFeedCaches() { newsFile.clear(); months.clear(); }

const none = (published) => publicJson({ available: false, reason: published ? 'unreachable' : 'not-published' }, 300);

export async function createNewsResponse(request, options = {}) {
  const refused = wrongMethod(request);
  if (refused) return refused;
  const { value, published } = await newsFile.get(options);
  return value ? publicJson({ available: true, news: value }, 600) : none(published);
}

/** One month from the published archive, or null values. Shared with the MCP server. */
export const readMonth = (month, options = {}) => monthFile(month).get(options);

export async function createHistoryResponse(request, options = {}) {
  const refused = wrongMethod(request);
  if (refused) return refused;
  const month = new URL(request.url).searchParams.get('month') || '';
  const today = new Date(options.now ?? Date.now()).toISOString().slice(0, 7);
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month) || month > today) return publicJson({ error: 'invalid-month', message: 'Ask for one past month as ?month=YYYY-MM.' }, 300, 400);
  const { value, published } = await readMonth(month, options);
  return value ? publicJson({ available: true, history: value }, 3600) : none(published);
}
