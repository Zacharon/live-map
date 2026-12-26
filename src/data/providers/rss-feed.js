import { safeSourceUrl } from "../../sources/source-url.js";
import { createNormalizedEvent, stableStringHash } from "../../events/normalized-event.js";
import { OFFICIAL_FEED_REGISTRY } from "./feed-registry.js";
import { applyPublicationPolicy } from "./publication-policy.js";
import { assertSafeFetchUrl, assertSafeRedirect } from "./ssrf-protection.js";
import { createSourceObservation } from "../../intelligence/source-observations.js";
import { abortError, createLinkedSignal } from "./fetch-timeout.js";

const METADATA_ONLY_NOTE = "Official RSS, Atom, and JSON Feed records are metadata-only observations unless promoted by corroboration rules.";

const NOT_A_FEED = "The answer is not a feed";

const PROVIDER_ENABLE_FLAGS = {
  "security-rss": "SECURITY_RSS_ENABLED",
  "weather-rss": "WEATHER_RSS_ENABLED",
  "health-rss": "HEALTH_RSS_ENABLED",
  "positive-rss": "POSITIVE_RSS_ENABLED",
};

const XML_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'" };

// One pass, so each entity is decoded exactly once. Decoding "&amp;" in an earlier
// pass than the others turned "&amp;lt;" (the text "&lt;") into "<".
function decodeEntities(value = "") {
  return String(value)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&(amp|lt|gt|quot|#39|apos);/g, (match, name) => XML_ENTITIES[name]);
}

function tagValue(xml, tag) {
  const match = String(xml).match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i"));
  return match ? decodeEntities(match[1]).trim() : "";
}

function linkValue(xml) {
  const href = String(xml).match(/<link[^>]+href=["']([^"']+)["'][^>]*>/i)?.[1];
  return decodeEntities(href || tagValue(xml, "link"));
}

export function parseFeedItems(xml = "") {
  const text = String(xml);
  const rssItems = [...text.matchAll(/<item[\s\S]*?<\/item>/gi)].map((match) => match[0]);
  const atomEntries = [...text.matchAll(/<entry[\s\S]*?<\/entry>/gi)].map((match) => match[0]);
  const chunks = rssItems.length ? rssItems : atomEntries;
  return chunks.map((chunk) => ({
    title: tagValue(chunk, "title"),
    link: linkValue(chunk),
    guid: tagValue(chunk, "guid") || tagValue(chunk, "id") || linkValue(chunk),
    publishedAt: tagValue(chunk, "pubDate") || tagValue(chunk, "published") || tagValue(chunk, "updated"),
    updatedAt: tagValue(chunk, "updated") || tagValue(chunk, "pubDate") || tagValue(chunk, "published"),
    summary: tagValue(chunk, "description") || tagValue(chunk, "summary") || tagValue(chunk, "content"),
  }));
}

export function parseFeedDocument(body = "") {
  const text = String(body).trim();
  if (text.startsWith("{") || text.startsWith("[")) {
    let items = null;
    try { items = JSON.parse(text).items; } catch { /* Not JSON either: reported on the next line. */ }
    if (!Array.isArray(items)) throw new Error(NOT_A_FEED);
    return items.map((item) => ({ title: item.title || item.content_text || item.summary || "", link: item.url || item.external_url || "", guid: item.id || item.url || "", publishedAt: item.date_published || item.date_modified || "", updatedAt: item.date_modified || item.date_published || "", summary: item.summary || item.content_text || "" }));
  }
  // A quiet feed is still a feed. An error page is not one.
  if (!/<(?:\w+:)?(?:rss|feed|rdf)[\s>]/i.test(text)) throw new Error(NOT_A_FEED);
  return parseFeedItems(text);
}

export function observationFromFeedItem(item, feed, now = new Date()) {
  return createSourceObservation({ provider: feed.providerId, observationType: "feed", externalId: `${feed.id}:${item.guid || item.link}`, url: item.link, title: item.title, excerpt: item.summary, publishedAt: item.publishedAt || item.updatedAt, sourceOrganizationId: feed.sourceOrganizationId || feed.id, sourceOrganizationName: feed.name, publisher: feed.name, sourceTier: feed.sourceTier, verificationState: feed.verificationState || "unverified" }, now);
}

async function readBoundedFeedText(response, maxBytes) {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel();
    throw new Error("Feed response exceeds byte limit");
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parts = [];
  let bytes = 0;
  let finished = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        finished = true;
        break;
      }
      bytes += value.byteLength;
      // Check decoded-response bytes before retaining or decoding this chunk.
      // Content-Length may be absent, incorrect, or refer to compressed bytes.
      if (bytes > maxBytes) throw new Error("Feed response exceeds byte limit");
      parts.push(decoder.decode(value, { stream: true }));
    }
    parts.push(decoder.decode());
    return parts.join("");
  } finally {
    if (!finished) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function fetchTextWithSafety(url, options = {}) {
  let current = assertSafeFetchUrl(url).href;
  for (let redirect = 0; redirect < 3; redirect += 1) {
    if (options.signal?.aborted) throw abortError("Feed fetch timed out.");
    const linked = createLinkedSignal(options.signal, options.timeoutMs || 12000);
    try {
      const response = await fetch(current, {
        signal: linked.signal,
        redirect: "manual",
        headers: {
          accept: "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9",
          "user-agent": options.userAgent || "LiveWorldMap/1.0 (+https://liveworldmap.netlify.app/)",
          ...options.headers,
        },
      });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        current = assertSafeRedirect(current, response.headers.get("location") || "").href;
        continue;
      }
      if (!response.ok) throw new Error(`Feed returned ${response.status}`);
      return await readBoundedFeedText(response, options.maxBytes || 1024 * 1024);
    } catch (error) {
      if (error?.name === "AbortError" || options.signal?.aborted) throw abortError("Feed fetch timed out.");
      throw error;
    } finally {
      linked.clear();
    }
  }
  throw new Error("Too many feed redirects");
}

export function normalizeFeedItem(item, feed, now = new Date()) {
  if (!item?.title || !item?.link) return { event: null, errors: ["missing title or link"] };
  if (!safeSourceUrl(item.link)) return { event: null, errors: ["source URL rejected: absolute HTTP(S) URL without credentials required"] };
  const startedAt = item.publishedAt || null;
  const result = createNormalizedEvent({
    id: `${feed.providerId}:${feed.id}:${stableStringHash(item.guid || item.link || item.title)}`,
    provider: feed.providerId,
    providerEventId: `${feed.id}:${item.guid || item.link}`,
    recordKind: "discovery-lead",
    domain: feed.domain,
    category: feed.category,
    type: feed.type,
    title: item.title,
    description: applyPublicationPolicy(item.summary || item.title, feed.publicationPolicy),
    geographic: false,
    mapDisplayStatus: "not-mapped",
    nonGeographicReason: "Official feed item has no verified event coordinates.",
    startedAt,
    updatedAt: item.updatedAt || null,
    ingestedAt: now,
    severity: feed.domain === "technology-cyber" ? 42 : 35,
    confidence: feed.sourceTier === "tier-1-primary-official" ? 78 : 55,
    status: "monitoring",
    sourceName: feed.name,
    sourceUrl: item.link,
    sourceType: "Official feed",
    sourceTier: feed.sourceTier,
    publisher: feed.name,
    sourcePublishedAt: startedAt,
    verification: {
      state: feed.verificationState || "reported",
      evidenceLevel: "official-feed-metadata",
      independentSourceCount: 1,
    },
    publicationPolicy: feed.publicationPolicy,
    tags: ["official-feed", feed.id, feed.domain],
    metadata: {
      verificationStatus: feed.verificationState || "reported",
      coordinateMethod: "not applicable",
      copyrightPolicy: feed.publicationPolicy?.recordText || "metadata-only",
      feedId: feed.id,
      details: {
        Feed: feed.name,
        "Record kind": "Discovery lead",
      },
    },
  });
  return { event: result.valid ? result.event : null, errors: result.errors };
}

export async function fetchOfficialFeedEvents(context = {}) {
  const flag = PROVIDER_ENABLE_FLAGS[context.provider?.id];
  if (flag && String((context.env ?? globalThis?.process?.env ?? {})[flag] || "").toLowerCase() !== "true") {
    return {
      events: [],
      rejected: [],
      status: "configuration-required",
      warnings: [`${flag}=true is required before ${context.provider.id} fetches run.`],
      safeError: `${context.provider.name || context.provider.id} is implemented but disabled until ${flag}=true is configured.`,
      requestAttempted: false,
    };
  }
  const now = new Date(context.now);
  const events = [];
  const rejected = [];
  let receivedCount = 0;
  const registry = context.feedRegistry || OFFICIAL_FEED_REGISTRY;
  const providerId = context.provider?.id || "official-rss";
  const selectedFeeds = registry.filter((feed) => feed.providerId === providerId).slice(0, 8);
  const timeoutMs = Math.min(context.provider?.timeoutMs || context.schedule?.requestTimeoutMs || 12000, context.deadlineMs || context.provider?.timeoutMs || context.schedule?.requestTimeoutMs || 12000);
  const feedResults = await Promise.allSettled(selectedFeeds.map(async (feed) => {
    const xml = await fetchTextWithSafety(feed.url, {
      timeoutMs,
      userAgent: context.provider?.userAgent,
      signal: context.signal,
    });
    return { feed, items: parseFeedDocument(xml).slice(0, 8) };
  }));
  const failed = [];
  let timedOut = false;
  for (const [index, item] of feedResults.entries()) {
    if (item.status === "rejected") {
      timedOut = timedOut || item.reason?.name === "AbortError";
      failed.push(`${selectedFeeds[index].name || selectedFeeds[index].id} (${feedFailureReason(item.reason)})`);
      continue;
    }
    receivedCount += item.value.items.length;
    for (const entry of item.value.items) {
      const result = normalizeFeedItem(entry, item.value.feed, now);
      if (result.event) events.push(result.event);
      else rejected.push({ id: entry.guid || entry.link || null, errors: result.errors });
    }
  }
  if (!events.length && failed.length) throw timedOut || context.signal?.aborted ? abortError("Official feed fetch timed out.") : new Error("Official feeds unavailable.");
  const observations = events.map((event) => observationFromFeedItem({ title: event.title, link: event.sourceUrl, guid: event.providerEventId, publishedAt: event.sourcePublishedAt, updatedAt: event.updatedAt, summary: event.description }, registry.find((feed) => feed.id === event.metadata?.feedId) || { providerId, id: providerId, name: event.sourceName, sourceTier: event.sourceTier }, now));
  // A failed feed is a real partial result, so the provider stays degraded and the failure is the
  // first warning (it becomes the status message). The metadata-only rule is a standing limitation.
  const warnings = [
    ...(failed.length ? [`${failed.length} of ${selectedFeeds.length} feeds unavailable: ${failed.join(", ")}.`] : []),
    METADATA_ONLY_NOTE,
  ];
  return { events, observations, rejected, receivedCount, status: failed.length ? "degraded" : undefined, warnings };
}

// Public, sanitized reason only: the HTTP status, a timeout, an answer that is not a feed, a refused redirect, or "unreachable".
function feedFailureReason(error) {
  if (error?.name === "AbortError") return "timed out";
  const message = String(error?.message || "");
  const status = message.match(/^Feed returned (\d{3})$/)?.[1];
  if (status) return `HTTP ${status}`;
  if (message === NOT_A_FEED) return "not a feed";
  if (/redirect/i.test(message)) return "redirect refused";
  if (/byte limit/i.test(message)) return "too large";
  return "unreachable";
}

