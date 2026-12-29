import { requireList } from "../../events/value-semantics.js";
import { createSourceObservation } from "../../intelligence/source-observations.js";

const ENABLE_FLAGS = {
  youtube: "YOUTUBE_ENABLED",
  bluesky: "BLUESKY_ENABLED",
  mastodon: "MASTODON_ENABLED",
  "hacker-news": "HACKER_NEWS_ENABLED",
  wikimedia: "WIKIMEDIA_ENABLED",
  twitch: "TWITCH_ENABLED",
  kick: "KICK_ENABLED",
};

function enabled(context, providerId) {
  return String((context.env ?? globalThis?.process?.env ?? {})[ENABLE_FLAGS[providerId]] || "").toLowerCase() === "true";
}

export function normalizeOpenSignal(record = {}, provider = {}, now = new Date()) {
  const url = record.url || record.uri || record.link;
  return createSourceObservation({
    provider: provider.id,
    observationType: provider.observationType || "social",
    externalId: record.id || record.uri || record.url,
    url,
    title: record.title || record.text || record.content || "Untitled signal",
    excerpt: record.description || record.summary || record.text || record.content || "",
    publishedAt: record.publishedAt || record.created_at || record.createdAt || record.time,
    sourceOrganizationId: record.sourceOrganizationId || record.channelId || record.author?.did || record.account?.acct || record.by || provider.id,
    sourceOrganizationName: record.sourceOrganizationName || record.channelTitle || record.author?.displayName || record.account?.display_name || record.by || provider.name,
    publisher: record.publisher || record.channelTitle || record.author?.handle || record.account?.acct || record.by || provider.name,
    language: record.lang || record.language || "und",
    authorHandle: record.author?.handle || record.account?.acct || record.by || null,
    channelId: record.channelId || record.author?.did || null,
    engagement: record.score || record.likeCount || record.favourites_count || null,
    sourceTier: provider.sourceTier,
    verificationState: "unverified",
  }, now);
}

// Bluesky refuses unauthenticated keyword search (app.bsky.feed.searchPosts) with 403 and
// asks that it not be used for monitoring. Author feeds of named accounts stay public, so
// the provider reads a short reviewed list of official, Bluesky-verified agency accounts.
export const BLUESKY_OFFICIAL_ACCOUNTS = Object.freeze(["nws.noaa.gov", "who.int"]);

export function blueskyAuthorFeedUrl(handle) {
  return `https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(handle)}&limit=10&filter=posts_no_replies`;
}

// Turns an author-feed item into the flat shape normalizeOpenSignal reads. Reposts are
// skipped so each record is the official account's own post.
export function flattenBlueskyFeedItem(item = {}) {
  const post = item.post || {};
  if (item.reason || !post.uri || !post.author?.handle) return null;
  const rkey = String(post.uri).split("/").pop();
  return {
    id: post.uri,
    uri: post.uri,
    url: `https://bsky.app/profile/${encodeURIComponent(post.author.handle)}/post/${encodeURIComponent(rkey)}`,
    text: post.record?.text || "",
    createdAt: post.record?.createdAt || post.indexedAt,
    lang: Array.isArray(post.record?.langs) ? post.record.langs[0] : undefined,
    likeCount: post.likeCount,
    author: post.author,
  };
}

async function fetchBlueskyOfficialPosts(context, provider) {
  const results = await Promise.allSettled(
    BLUESKY_OFFICIAL_ACCOUNTS.map(async (handle) => requireList((await context.fetchJson(blueskyAuthorFeedUrl(handle), provider.name))?.feed, provider.name)),
  );
  const fulfilled = results.filter((result) => result.status === "fulfilled");
  if (!fulfilled.length) throw results[0]?.reason || new Error(`${provider.name} returned no data`);
  const posts = fulfilled
    .flatMap((result) => result.value)
    .map(flattenBlueskyFeedItem)
    .filter(Boolean)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const failed = results.length - fulfilled.length;
  return { posts, status: failed ? "degraded" : undefined, warnings: failed ? [`${failed} of ${results.length} official Bluesky accounts could not be read.`] : [] };
}

// These three name their fields differently, so each record is put in the flat shape first. The site is the
// source organization, not the person who posted: two people sharing one link are not two independent reports.
export function flattenHackerNewsHit(hit = {}) {
  const page = `https://news.ycombinator.com/item?id=${encodeURIComponent(hit.objectID)}`;
  return { id: hit.objectID, url: hit.url || page, title: hit.title, createdAt: hit.created_at, score: hit.points, author: { handle: hit.author }, publisher: "Hacker News" };
}

export function flattenWikimediaChange(change = {}) {
  const page = `https://en.wikipedia.org/wiki/${encodeURIComponent(String(change.title || "").replace(/ /g, "_"))}`;
  return { id: change.rcid, url: change.revid ? `https://en.wikipedia.org/w/index.php?diff=${change.revid}` : page, title: change.title, createdAt: change.timestamp, author: { handle: change.user }, publisher: "Wikipedia" };
}

export function flattenYoutubeResult(item = {}) {
  const { videoId } = item.id || {};
  return { ...item.snippet, id: videoId, url: videoId ? `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}` : null };
}

function recordsForPayload(provider, payload) {
  if (provider.id === "hacker-news") return requireList(Array.isArray(payload) ? payload : payload?.hits, provider.name).map(flattenHackerNewsHit);
  if (provider.id === "mastodon") return requireList(Array.isArray(payload) ? payload : payload?.statuses, provider.name);
  if (provider.id === "wikimedia") return requireList(payload?.query?.recentchanges, provider.name).map(flattenWikimediaChange);
  return requireList(payload?.items, provider.name).map(flattenYoutubeResult);
}

function endpointFor(provider, context) {
  const watch = (context.watchlist || ["global risk"]).slice(0, 3).join(" ");
  if (provider.id === "hacker-news") return `https://hn.algolia.com/api/v1/search_by_date?query=${encodeURIComponent(watch)}&tags=story&hitsPerPage=20`;
  if (provider.id === "youtube") return `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=20&order=date&q=${encodeURIComponent(watch)}&key=${encodeURIComponent(context.env?.YOUTUBE_API_KEY || "")}`;
  if (provider.id === "mastodon") return `${context.env?.MASTODON_INSTANCE_URL || ""}/api/v2/search?q=${encodeURIComponent(watch)}&type=statuses&limit=20`;
  if (provider.id === "wikimedia") return `https://en.wikipedia.org/w/api.php?action=query&format=json&list=recentchanges&rclimit=20&rcprop=title|timestamp|ids|user`;
  return null;
}

export async function fetchOpenNewsSocialSignals(context = {}) {
  const provider = context.provider || {};
  const flag = ENABLE_FLAGS[provider.id];
  const missingKey = provider.id === "youtube" && !context.env?.YOUTUBE_API_KEY;
  const missingInstance = provider.id === "mastodon" && !context.env?.MASTODON_INSTANCE_URL;
  if (!enabled(context, provider.id) || missingKey || missingInstance) {
    const needs = [flag && `${flag}=true`, missingKey && "YOUTUBE_API_KEY", missingInstance && "MASTODON_INSTANCE_URL"].filter(Boolean).join(" and ");
    return { events: [], observations: [], rejected: [], status: "configuration-required", requestAttempted: false, safeError: `${provider.name} is implemented but requires ${needs || "approved server-side configuration"}.` };
  }
  if (["twitch", "kick"].includes(provider.id)) {
    return { events: [], observations: [], rejected: [], status: "configuration-required", requestAttempted: false, safeError: `${provider.name} has an approved configuration boundary but no polling is enabled without a reviewed channel allowlist.` };
  }
  if (provider.id === "bluesky") {
    const { posts, status, warnings } = await fetchBlueskyOfficialPosts(context, provider);
    const observations = posts.slice(0, 25).map((item) => normalizeOpenSignal(item, provider, new Date(context.now)));
    return {
      events: [],
      observations,
      rejected: [],
      receivedCount: observations.length,
      status,
      warnings: [...warnings, "Bluesky posts come from official agency accounts and remain metadata-only observations."],
    };
  }
  const endpoint = endpointFor(provider, context);
  if (!endpoint) return { events: [], observations: [], rejected: [], status: "configuration-required", requestAttempted: false, safeError: "No approved endpoint is configured." };
  const payload = await context.fetchJson(endpoint, provider.name);
  const observations = recordsForPayload(provider, payload).slice(0, 25).map((item) => normalizeOpenSignal(item, provider, new Date(context.now)));
  return { events: [], observations, rejected: [], receivedCount: observations.length, warnings: ["Open news and social records remain metadata-only observations; trend volume does not establish verification."] };
}
