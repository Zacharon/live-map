import { storylineKey, storylineTokens } from "../../intelligence/storyline-clustering.js";
import { sourceInfo } from "./catalog.js";
import { safeSourceUrl } from "../../sources/source-url.js";
const terms = (value) =>
  String(value)
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const aliases = [
  [
    /\b(?:principle|principal)(?: financial(?: group)?)?\b/g,
    "principal",
    /\bprincipal(?: financial| group| life| retirement| 401k?| s (?:stock|401|retirement|customers))\b|\bpfg\b/,
  ],
  [
    /\b(?:office(?: 365)?|microsoft 365|m365|ms365|office365)\b/g,
    "microsoft 365",
    /\b(?:microsoft 365|office 365|office365|m365|ms365|exchange online|microsoft teams|outlook|sharepoint)\b/,
  ],
];
const textCache = new WeakMap();
function searchText(e) {
  if (textCache.has(e)) return textCache.get(e);
  const meta = sourceInfo(e.provider);
  const value = terms(
    [
      e.id,
      e.title,
      e.source,
      e.provider,
      e.category,
      meta.topic,
      meta.name,
      meta.format,
      ...(e.entities || []),
      ...(e.keywords || []),
      e.rawSummary?.airport,
      e.rawSummary?.tag,
      Number.isFinite(e.timestamp) ? new Date(e.timestamp).toISOString().slice(0, 10) : "",
      safeSourceUrl(e.sourceUrl)?.split("/")[2],
    ].join(" "),
  );
  textCache.set(e, value);
  return value;
}
function fingerprint(e) {
  const gdacs = e.id.match(/^gdacs(?:-rss)?:([A-Z]{2}:[0-9]+)(?::|$)/i);
  if (gdacs) return "gdacs:" + gdacs[1].toUpperCase();
  const url = safeSourceUrl(e.sourceUrl);
  if (!url) return "";
  const u = new URL(url);
  for (const key of Array.from(u.searchParams.keys()).filter((param) =>
    /^(utm_.*|fbclid|gclid)$/i.test(param),
  ))
    u.searchParams.delete(key);
  // Shared dashboards, generic landing pages and tracking URLs aren't story IDs.
  if (
    !["news", "infrastructure"].includes(e.category) ||
    !/\/[^/]{6,}\/?$/.test(u.pathname) ||
    /\/(?:status|dashboard|history|incidents)\/?$/i.test(u.pathname)
  )
    return "";
  return u.href;
}
export function groupReports(records) {
  const byId = new Map(),
    links = new Map(),
    stories = new Map(),
    groups = [];
  for (const e of records) {
    if (!e || e.scope !== "public" || !e.id || !e.title) continue;
    const id = JSON.stringify([e.provider, e.id]);
    const link = fingerprint(e);
    const story =
      e.provider === "gdelt" &&
      e.sourceUrl &&
      Number.isFinite(e.timestamp) &&
      storylineTokens(e.title).length >= 6
        ? storylineKey({ title: e.title, observedAt: e.timestamp })
        : null;
    const peer = story && stories.get(story);
    const found =
      byId.get(id) ||
      (link && links.get(link)) ||
      (peer && peer.source !== e.source && peer.sourceUrl !== e.sourceUrl && peer);
    if (found) {
      if (
        !byId.has(id) &&
        !(found.provider === e.provider && found.sourceUrl === e.sourceUrl && found.title === e.title)
      ) {
        const { related, ...entry } = e;
        (found.related ||= []).push(entry, ...(related || []));
      }
      byId.set(id, found);
      continue;
    }
    const copy =
      link || story || e.related
        ? { ...e, related: (e.related || []).filter((r) => !r.scope || r.scope === "public") }
        : e;
    byId.set(id, copy);
    if (link) links.set(link, copy);
    if (story) stories.set(story, copy);
    groups.push(copy);
  }
  return groups;
}

export function searchHistory(
  records,
  query,
  days = 30,
  now = Date.now(),
  { topic = "", browse = false } = {},
) {
  const required = [];
  let rest = terms(query);
  for (const [alias, , match] of aliases)
    rest = rest.replace(alias, () => {
      required.push(match);
      return " ";
    });
  const words = rest.split(/\s+/).filter(Boolean);
  if (!words.length && !required.length && !browse) return [];
  const matches = (e) => {
    if (e.scope && e.scope !== "public") return false;
    if (topic && sourceInfo(e.provider).topic !== topic) return false;
    if (
      Number.isFinite(e.timestamp) ? e.timestamp > now || (days && e.timestamp < now - days * 86400000) : days
    )
      return false;
    const text = searchText(e);
    return (
      required.every((re) => re.test(text)) &&
      words.every((word) =>
        /^outages?$/.test(word)
          ? /\b(outages?|disruption|unavailable|downtime|down|service issues|sign in errors)\b/.test(text)
          : word.length <= 2
            ? text.split(" ").includes(word)
            : text.includes(word),
      )
    );
  };
  const results = [];
  for (const card of records) {
    if (card?.scope !== "public") continue;
    if (matches(card)) results.push(card);
    else {
      const match = card.related?.find(matches);
      if (match) {
        const { related, ...primary } = card;
        results.push({
          ...match,
          scope: "public",
          related: [primary, ...related.filter((r) => r !== match)],
        });
      }
    }
  }
  return results.sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));
}
