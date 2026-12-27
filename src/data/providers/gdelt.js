import { createNormalizedEvent, stableStringHash } from "../../events/normalized-event.js";
import { requireList } from "../../events/value-semantics.js";
import { applyPublicationPolicy, DISCOVERY_PUBLICATION_POLICY } from "./publication-policy.js";
import { GDELT_QUERY_PACKS } from "./gdelt-query-packs.js";
import { clusterDiscoveryLeads, canonicalizeUrl } from "./news-clustering.js";
import { evaluateLeadPromotion } from "./discovery-promotion.js";
import { createSourceObservation } from "../../intelligence/source-observations.js";

export const GDELT_DOC_API_URL = "https://api.gdeltproject.org/api/v2/doc/doc";

function gdeltEnabled(context) {
  return String((context.env ?? globalThis?.process?.env ?? {}).GDELT_ENABLED || "").toLowerCase() === "true";
}

export function gdeltDocUrl(pack, maxRecords = 6) {
  const params = new URLSearchParams({
    query: pack.query,
    mode: "artlist",
    format: "json",
    sort: "datedesc",
    maxrecords: String(maxRecords),
  });
  return `${GDELT_DOC_API_URL}?${params}`;
}

function publisherFromUrl(value = "") {
  try {
    return new URL(value).hostname.replace(/^www\./, "");
  } catch {
    return "Unknown publisher";
  }
}

// GDELT writes 20261225T093000Z, which Date.parse does not read.
const seenAt = (article) => String(article.seendate || article.date || "").replace(/^(\d{4})(\d\d)(\d\d)T?(\d\d)(\d\d)(\d\d)Z?$/, "$1-$2-$3T$4:$5:$6Z") || null;

export function normalizeGdeltArticle(article = {}, pack = {}, now = new Date()) {
  const url = article.url || null;
  if (!url || !article.title) return { event: null, errors: ["missing title or url"] };
  const publisher = article.domain || article.sourceCountry || publisherFromUrl(url);
  const publishedAt = seenAt(article);
  const description = applyPublicationPolicy(article.socialimage ? article.title : article.title, DISCOVERY_PUBLICATION_POLICY);
  const result = createNormalizedEvent({
    id: `gdelt:${stableStringHash(canonicalizeUrl(url))}`,
    provider: "gdelt",
    providerEventId: canonicalizeUrl(url),
    recordKind: "discovery-lead",
    domain: pack.domain || "major-news",
    category: pack.category || "other",
    type: pack.type || "news-discovery",
    subtype: pack.id || null,
    title: article.title,
    description,
    geographic: false,
    mapDisplayStatus: "not-mapped",
    nonGeographicReason: "GDELT articles are discovery leads unless an independent source provides verified event coordinates.",
    startedAt: publishedAt,
    updatedAt: publishedAt,
    ingestedAt: now,
    severity: 35,
    confidence: 35,
    status: "monitoring",
    sourceName: "GDELT DOC API",
    sourceUrl: url,
    sourceType: "Discovery",
    sourceTier: "tier-5-discovery-only",
    publisher,
    language: article.language || null,
    sourcePublishedAt: publishedAt,
    verification: {
      state: "unverified",
      evidenceLevel: "discovery-only",
      independentSourceCount: 1,
      promoted: false,
    },
    publicationPolicy: DISCOVERY_PUBLICATION_POLICY,
    tags: ["GDELT", "discovery-lead", pack.id],
    metadata: {
      verificationStatus: "unverified",
      coordinateMethod: "not applicable",
      severityReason: "Discovery lead only; no severity claim is made.",
      copyrightPolicy: DISCOVERY_PUBLICATION_POLICY.recordText,
      publisher,
      queryPack: pack.id,
      language: article.language || null,
      socialImageAvailable: Boolean(article.socialimage),
      details: {
        Publisher: publisher,
        "Query pack": pack.id || "unknown",
        "Record kind": "Discovery lead",
      },
    },
  });
  return { event: result.valid ? result.event : null, errors: result.errors };
}

export function observationFromGdeltArticle(article = {}, pack = {}, now = new Date()) {
  return createSourceObservation({
    provider: "gdelt",
    observationType: "news",
    externalId: article.url,
    url: article.url,
    title: article.title,
    excerpt: article.title,
    publishedAt: seenAt(article),
    sourceOrganizationId: article.domain || publisherFromUrl(article.url),
    sourceOrganizationName: article.domain || publisherFromUrl(article.url),
    publisher: article.domain || publisherFromUrl(article.url),
    language: article.language,
    sourceTier: "tier-5-discovery-only",
    verificationState: "unverified",
    provenance: `gdelt-query-pack:${pack.id || "unknown"}`,
  }, now);
}

export async function fetchGdeltDiscoveryLeads(context = {}) {
  if (!gdeltEnabled(context)) {
    return {
      events: [],
      rejected: [],
      status: "configuration-required",
      warnings: ["GDELT_ENABLED=true is required before discovery queries run."],
      safeError: "GDELT discovery is implemented but disabled until explicitly enabled.",
      requestAttempted: false,
    };
  }

  const now = new Date(context.now);
  const events = [];
  const observations = [];
  const rejected = [];
  let receivedCount = 0;
  for (const pack of (context.gdeltQueryPacks || GDELT_QUERY_PACKS).slice(0, 3)) {
    const payload = await context.fetchJson(gdeltDocUrl(pack, 6), "GDELT DOC API");
    // GDELT answers {} when nothing matches.
    const nothingFound = payload !== null && typeof payload === "object" && !Array.isArray(payload) && Object.keys(payload).length === 0;
    const articles = nothingFound ? [] : requireList(payload?.articles, "GDELT DOC API");
    receivedCount += articles.length;
    for (const article of articles) {
      const result = normalizeGdeltArticle(article, pack, now);
      if (result.event) events.push(result.event);
      if (article?.url && article?.title) observations.push(observationFromGdeltArticle(article, pack, now));
      else rejected.push({ id: article?.url || null, errors: result.errors });
    }
  }

  const clusters = clusterDiscoveryLeads(events);
  for (const cluster of clusters) {
    const promotion = evaluateLeadPromotion(cluster);
    for (const event of cluster.leads) {
      event.clusterId = cluster.id;
      event.independentSourceCount = promotion.independentSourceCount || 1;
      event.verification = { ...event.verification, ...promotion };
      event.metadata = { ...event.metadata, clusterId: cluster.id, promotion };
    }
  }

  return {
    events,
    observations,
    rejected,
    receivedCount,
    recordsClustered: clusters.length,
    recordsPromoted: 0,
    warnings: ["GDELT records are discovery leads only and are not promoted automatically."],
  };
}
