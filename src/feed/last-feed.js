// The last feed this browser received, kept for when the live request fails.
// A week of reports is over 5 MB of text, more than localStorage may hold, so
// the answer itself goes into Cache Storage. Best effort: without it the
// workspace still runs, it only has nothing to show while the feed is down.
const STORE = "live-map-last-feed-v1";
const KEY = "/last-feed";
/** Where earlier versions kept it. */
const OLD_KEY = "live-map-last-successful-events-v2";

/** @param {Response} response an unread copy of a good answer */
export async function saveLastFeed(response, scope = globalThis) {
  try {
    await (await scope.caches.open(STORE)).put(KEY, response);
    scope.localStorage?.removeItem(OLD_KEY);
  } catch { /* no storage, or it is full */ }
}

/**
 * The saved answer as an outage may show it: its reports keep their sources, but nothing in it is live now,
 * so no "operational" or healthy status is carried over.
 */
export function keptFeed(saved) {
  return {
    ...saved,
    mode: "browser-cache",
    systemStatus: "browser-cache",
    sourceStatus: Object.fromEntries(Object.entries(saved.sourceStatus || {}).map(([id, source]) => [id, { ...source, ok: false, stale: true, status: "cached" }])),
    providerResults: (saved.providerResults || []).map((row) => ({ ...row, stale: true, status: "cached" })),
    errors: ["Showing last successful browser cache because live requests failed."],
  };
}

/** Says so when the saved answer covers a shorter time than the page asks for. */
export const keptFeedLabel = (saved, hours) => `Showing last successful cached data${saved.hours < hours ? `, for the last ${saved.hours} hours only` : ""}`;

/** @returns {Promise<any>} the saved answer, or null */
export async function readLastFeed(scope = globalThis) {
  try {
    const saved = await (await scope.caches.open(STORE)).match(KEY);
    const feed = saved ? await saved.json() : null;
    return Array.isArray(feed?.events) ? feed : null;
  } catch { return null; }
}
