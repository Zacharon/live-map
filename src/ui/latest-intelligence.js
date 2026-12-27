import { escapeHtml, relativeTime } from "../events/event-normalizer.js";
import { buildStoryFeed, filterStoriesByPlace, storyPlaceSummary } from "../intelligence/story-feed.js";

// Verification words come from the storyline, never from report volume.
const VERIFICATION_LABELS = {
  "primary-confirmed": { state: "ok", label: "Confirmed by a primary source" },
  corroborated: { state: "ok", label: "Corroborated" },
  unverified: { state: "warn", label: "Unverified" },
};

function verificationChip(verification = {}) {
  const entry = VERIFICATION_LABELS[verification.state] || { state: "warn", label: String(verification.state || "unverified").replace(/-/g, " ") };
  return `<span class="chart-state" data-state="${entry.state}">${escapeHtml(entry.label)}</span>`;
}

function timeLabel(iso, now) {
  if (!iso) return "Time unknown";
  return relativeTime(Date.parse(iso), now);
}

function exactTime(iso) {
  return iso ? `${iso.slice(0, 16).replace("T", " ")} UTC` : "Time unknown";
}

function timeMarkup(iso, now) {
  return `<time datetime="${escapeHtml(iso || "")}" title="${escapeHtml(exactTime(iso))}">${escapeHtml(timeLabel(iso, now))}</time>`;
}

function renderReport(report, now) {
  const title = escapeHtml(report.title);
  const titleMarkup = report.url
    ? `<a href="${escapeHtml(report.url)}" target="_blank" rel="noopener noreferrer">${title}</a>`
    : `<span title="Original link unavailable">${title} (link unavailable)</span>`;
  return `<li class="story-report"><span class="story-report-source">${escapeHtml(report.publisher)}</span>${titleMarkup}${timeMarkup(report.observedAt, now)}</li>`;
}

function renderStory(story, { now, expanded }) {
  const independent = Number(story.verification.independentSourceCount ?? story.sources.length);
  const sourceNames = story.sources.map((source) => source.reportCount > 1 ? `${source.name} (${source.reportCount})` : source.name);
  const places = story.places.length
    ? `<div class="story-places" aria-label="Places named in the headlines">${story.places.map((place) => `<button type="button" class="chart-btn story-place" data-story-place="${escapeHtml(place.iso3)}" title="Show ${escapeHtml(place.name)} on the map. Named in a headline, not an exact event location.">${escapeHtml(place.name)}</button>`).join("")}</div>`
    : `<p class="story-no-place">No place is named in the headlines, so this story is not on the map.</p>`;
  const reportList = story.reports.map((report) => renderReport(report, now)).join("");
  const hidden = story.hiddenReportCount ? `<p class="panel-help">${story.hiddenReportCount} older report${story.hiddenReportCount === 1 ? "" : "s"} not shown.</p>` : "";
  return `<article class="latest-storyline story-card" data-story-id="${escapeHtml(story.id)}">
    <div class="latest-storyline-meta">${verificationChip(story.verification)}<span>${independent} independent source${independent === 1 ? "" : "s"}</span>${story.trend.state === "trending" ? '<span class="category-pill">Trending</span>' : ""}</div>
    <h2>${escapeHtml(story.title)}</h2>
    <dl class="story-facts">
      <div><dt>Reports</dt><dd>${Number(story.reportCount) || 0}</dd></div>
      <div><dt>Outlets</dt><dd>${story.sources.length}</dd></div>
      <div><dt>First seen</dt><dd>${timeMarkup(story.firstSeenAt, now)}</dd></div>
      <div><dt>Last seen</dt><dd>${timeMarkup(story.lastSeenAt, now)}</dd></div>
    </dl>
    <p class="story-sources"><strong>Reported by</strong> ${escapeHtml(sourceNames.join(", ") || "Unknown sources")}</p>
    ${places}
    ${story.coverageGaps.length ? `<p class="latest-gap">Coverage gap: ${escapeHtml(story.coverageGaps.join(" "))}</p>` : ""}
    <details class="story-reports"${expanded ? " open" : ""}>
      <summary>Read the ${story.reports.length} report${story.reports.length === 1 ? "" : "s"}</summary>
      <ol>${reportList}</ol>
      ${hidden}
    </details>
  </article>`;
}

export function renderLatestIntelligence(storylines = [], observations = [], options = {}) {
  if (!storylines.length) return `<section class="latest-intelligence"><h2>Stories</h2><p class="empty">No stories to show. They appear here once news and social reports have loaded. This site may have those sources switched off.</p></section>`;
  const now = options.now ?? Date.now();
  const stories = buildStoryFeed(storylines, observations);
  const placeFilter = options.placeIso3 || null;
  const visible = filterStoriesByPlace(stories, placeFilter);
  const placeName = placeFilter ? storyPlaceSummary(stories).find((place) => place.iso3 === placeFilter)?.name || placeFilter : null;
  const filterNote = placeFilter
    ? `<div class="story-filter" role="status"><span>${visible.length} ${visible.length === 1 ? "story names" : "stories name"} ${escapeHtml(placeName)}</span><button type="button" class="chart-btn" data-story-place-clear>Show all stories</button></div>`
    : "";
  const cards = visible.map((story) => renderStory(story, { now, expanded: story.id === options.expandedStoryId })).join("")
    || `<p class="empty">No current story names this place.</p>`;
  return `<section class="latest-intelligence"><div class="section-title"><span>Stories</span></div><p class="panel-help">Reports from different outlets, grouped into stories. They are open-web signals with headlines and links only. More reports do not make a story verified. Places come from headline text and are not exact event locations.</p>${filterNote}<div class="latest-storyline-list">${cards}</div></section>`;
}
