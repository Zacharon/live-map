import { severityScore, severityBand } from "./severity.js";
import { sortEvents } from "./feed-organization.js";
import { timestampMs } from "./value-semantics.js";

// A weather warning can start tomorrow and still matter now. A notice dated
// weeks ahead is not something that happened in the chosen window.
const UPCOMING_MS = 48 * 3600000;

// "M5" and "M6.2" are how people write a magnitude; USGS titles say "M 5.4". A whole number finds every
// quake of that magnitude, and a decimal finds that one.
const MAGNITUDE_QUERY = /^m\s*(\d{1,2}(?:\.\d+)?)$/;

export function textMatcher(value) {
  const query = String(value ?? "").trim().toLowerCase();
  if (!query) return () => true;
  const magnitude = query.match(MAGNITUDE_QUERY)?.[1];
  if (!magnitude) return (text) => text.toLowerCase().includes(query);
  const pattern = new RegExp(`\\bm\\s?${magnitude.replace(".", "\\.")}(?!\\d)`, "i");
  return (text) => pattern.test(text);
}

export function filteredEvents(events, filters, hours, sort, referenceAt = null) {
  const end = Number.isFinite(referenceAt) ? referenceAt : Date.now();
  const cutoff = end - hours * 3600000;
  const query = filters.query.trim();
  const matches = textMatcher(query);
  let output = events.filter((event) => {
    const domainMatch = !filters.domains || filters.domains.size === 0 || filters.domains.has(event.domain);
    const recordKindMatch = !filters.recordKinds || filters.recordKinds.size === 0 || filters.recordKinds.has(event.recordKind || "event");
    const occurredAt = timestampMs(event.occurredAt);
    // Undated reports remain inspectable, explicitly labeled unknown; they are
    // never upgraded into a recent event by substituting ingestion time.
    return domainMatch && recordKindMatch && filters.categories.has(event.category) && filters.severities.has(severityBand(severityScore(event))) && (occurredAt === null || (occurredAt >= cutoff && occurredAt <= (referenceAt === null ? end + UPCOMING_MS : end)));
  });
  if (query) {
    output = output.filter((event) => matches(`${event.title} ${event.summary} ${event.country} ${event.place} ${event.sourceName} ${event.sourceType} ${event.verificationStatus} ${event.domainLabel} ${event.typeLabel} ${JSON.stringify(event.details)}`));
  }
  if (sort === "newest" || sort === "severity") {
    return output.sort((a, b) => sort === "newest" ? b.occurredAt - a.occurredAt : (severityScore(b) ?? -1) - (severityScore(a) ?? -1) || b.occurredAt - a.occurredAt);
  }
  return sortEvents(output, sort);
}
