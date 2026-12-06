// Story feed: turns storyline groups plus their metadata-only observations into
// readable stories (headline, every source, first/last seen, reports).
//
// Places are text matches against the bundled country list in report headlines.
// They are navigation aids ("named in headlines"), never event coordinates, and
// they never turn a discovery lead into a mapped event.
import { COUNTRIES } from "../data/countries.js";
import { safeSourceUrl } from "../sources/source-url.js";

const MAX_STORIES = 30;
const MAX_REPORTS_PER_STORY = 25;

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Two- and three-letter codes ("US", "UK", "USA") are too ambiguous in headlines,
// so only names and aliases of four or more letters are matched. A match must
// start with a capital letter (proper noun), and a name inside a longer matched
// name ("Sudan" inside "South Sudan") is dropped.
const PLACE_NAMES = COUNTRIES.flatMap((country) =>
  [...new Set([country.name, country.shortName, ...(country.aliases || [])]
    .filter((value) => typeof value === "string" && value.replace(/[^a-z]/gi, "").length >= 4))]
    .map((name) => ({ country, pattern: new RegExp(`(^|[^\\p{L}\\p{N}])(${escapeRegExp(name)})(?=[^\\p{L}\\p{N}]|$)`, "giu") })));

export function placesNamedIn(text = "") {
  const value = String(text || "");
  if (!value.trim()) return [];
  const spans = [];
  for (const { country, pattern } of PLACE_NAMES) {
    pattern.lastIndex = 0;
    for (const match of value.matchAll(pattern)) {
      const word = match[2];
      if (word[0] !== word[0].toUpperCase() || word[0] === word[0].toLowerCase()) continue;
      const start = match.index + match[1].length;
      spans.push({ country, start, end: start + word.length });
    }
  }
  const kept = spans.filter((span) => !spans.some((other) => other !== span
    && other.start <= span.start && other.end >= span.end && (other.end - other.start) > (span.end - span.start)));
  const seen = new Set();
  return kept.sort((a, b) => a.start - b.start).map((span) => span.country).filter((country) => {
    if (seen.has(country.iso3)) return false;
    seen.add(country.iso3);
    return true;
  });
}

function timeMs(value) {
  const time = typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

function isoOrNull(ms) {
  return ms === null ? null : new Date(ms).toISOString();
}

export function buildStory(storyline = {}, observationById = new Map()) {
  const observations = (storyline.observationIds || [])
    .map((id) => observationById.get(id))
    .filter(Boolean);
  const times = observations.map((item) => timeMs(item.observedAt)).filter((value) => value !== null);
  const firstSeen = times.length ? Math.min(...times) : timeMs(storyline.latestObservedAt);
  const lastSeen = times.length ? Math.max(...times) : timeMs(storyline.latestObservedAt);

  const sourceMap = new Map();
  for (const item of observations) {
    const key = item.sourceOrganizationId || item.sourceOrganizationName || "unknown-source";
    const entry = sourceMap.get(key) || { id: key, name: item.sourceOrganizationName || item.publisher || "Unknown source", reportCount: 0 };
    entry.reportCount += 1;
    sourceMap.set(key, entry);
  }

  const reports = [...observations]
    .sort((a, b) => (timeMs(b.observedAt) ?? -Infinity) - (timeMs(a.observedAt) ?? -Infinity))
    .slice(0, MAX_REPORTS_PER_STORY)
    .map((item) => ({
      id: item.id,
      title: item.title,
      publisher: item.sourceOrganizationName || item.publisher || "Unknown source",
      url: safeSourceUrl(item.url || item.canonicalUrl || ""),
      observedAt: item.observedAt || null,
      provider: item.provider || null,
    }));

  const placeMap = new Map();
  for (const text of [storyline.title, ...observations.map((item) => item.title)]) {
    for (const country of placesNamedIn(text)) placeMap.set(country.iso3, country);
  }
  const places = [...placeMap.values()].map((country) => ({
    iso3: country.iso3,
    name: country.name,
    lat: country.lat,
    lon: country.lon,
    basis: "named-in-headline",
  }));

  return {
    id: storyline.id,
    title: storyline.title || observations[0]?.title || "Untitled story",
    firstSeenAt: isoOrNull(firstSeen),
    lastSeenAt: isoOrNull(lastSeen),
    reportCount: storyline.observationCount ?? observations.length,
    sources: [...sourceMap.values()].sort((a, b) => b.reportCount - a.reportCount || a.name.localeCompare(b.name)),
    reports,
    hiddenReportCount: Math.max(0, observations.length - reports.length),
    verification: storyline.verification || { state: "unverified", independentSourceCount: sourceMap.size },
    trend: storyline.trend || { state: "normal", observationsPerHour: 0 },
    coverageGaps: storyline.coverageGaps || [],
    places,
  };
}

export function buildStoryFeed(storylines = [], observations = [], { limit = MAX_STORIES } = {}) {
  const observationById = new Map(observations.map((item) => [item.id, item]));
  return storylines.slice(0, limit).map((storyline) => buildStory(storyline, observationById));
}

// One entry per country named in at least one story headline. The map draws
// these as counts at the country's reference point, labelled as headline
// mentions, never as event positions.
export function storyPlaceSummary(stories = []) {
  const byCountry = new Map();
  for (const story of stories) {
    for (const place of story.places || []) {
      const entry = byCountry.get(place.iso3) || { iso3: place.iso3, name: place.name, lat: place.lat, lon: place.lon, storyIds: [] };
      if (!entry.storyIds.includes(story.id)) entry.storyIds.push(story.id);
      byCountry.set(place.iso3, entry);
    }
  }
  return [...byCountry.values()]
    .map((entry) => ({ ...entry, storyCount: entry.storyIds.length }))
    .sort((a, b) => b.storyCount - a.storyCount || a.name.localeCompare(b.name));
}

export function filterStoriesByPlace(stories = [], iso3 = null) {
  if (!iso3) return stories;
  return stories.filter((story) => (story.places || []).some((place) => place.iso3 === iso3));
}
