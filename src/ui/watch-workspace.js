import { eventMagnitude } from "../alerts/rules.js";
import { CATEGORIES, SEVERITIES } from "../config.js";
import { escapeHtml, exactTime, relativeTime, safeSourceUrl } from "../events/event-normalizer.js";
import { normalizeVerificationStatus } from "../events/event-quality.js";
import { symbolMarkup, toolKindId } from "../map/report-symbols.js";

export function verificationLabel(value) {
  return {
    "primary-confirmed": "Primary confirmed", corroborated: "Corroborated",
    "single-source": "Single source", reported: "Reported", observed: "Observed",
    disputed: "Disputed", corrected: "Corrected", retracted: "Retracted",
    unverified: "Unverified",
  }[normalizeVerificationStatus(value)];
}

/** One report as a row: what kind, how serious, what happened, how long ago, who says so. */
export function renderWatchEventCard(event, { cardMode = "compact", selectedEventId = null, changeStatus = null } = {}) {
  const expanded = cardMode === "expanded";
  const category = event.domainLabel || (CATEGORIES[event.category] || CATEGORIES.other).label;
  const severity = SEVERITIES[event.severity] || SEVERITIES.unknown;
  const sourceUrl = safeSourceUrl(event.sourceUrl);
  const source = escapeHtml(event.sourceName || "Unknown source");
  const confidence = Number.isFinite(event.confidence) ? `${Math.round(event.confidence)}%` : "Not scored";
  const selected = String(event.id) === String(selectedEventId);
  const changed = ["new", "updated"].includes(changeStatus) ? changeStatus : "";
  const magnitude = event.category === "earthquake" ? eventMagnitude(event) : null;
  const named = event.place || event.country || "";
  const place = event.geographic === false ? "Not placed on the map" : !named ? "Location unknown" : event.title?.includes(named) ? "" : named;
  const words = `${severity === SEVERITIES.unknown ? "Severity unknown" : severity.label}, ${category}`;
  return `<article class="event-card ${expanded ? "expanded" : "compact"} record-${escapeHtml(event.recordKind || "event")}${selected ? " is-selected" : ""}${changed ? ` is-${changed}` : ""}" data-id="${escapeHtml(event.id)}" style="--sev:${severity.color}" ${selected ? 'aria-current="true"' : ""}>
    <span class="event-mark-cell" role="img" aria-label="${escapeHtml(words)}" title="${escapeHtml(words)}">${magnitude === null ? symbolMarkup(toolKindId(event)) : `<b>${magnitude.toFixed(1)}</b>`}</span>
    <div class="event-body">
      <div class="event-head"><h2><button type="button" class="event-title-button" data-event-detail="${escapeHtml(event.id)}">${escapeHtml(event.title)}</button></h2><time title="Happened ${escapeHtml(exactTime(event.occurredAt))}">${event.occurredAt == null ? "Time unknown" : escapeHtml(relativeTime(event.occurredAt))}</time></div>
      ${place ? `<p class="event-place">${escapeHtml(place)}</p>` : ""}
      ${expanded ? `<p class="event-summary">${escapeHtml(event.summary || "No summary supplied.")}</p><dl class="event-facts"><div><dt>Occurred</dt><dd>${escapeHtml(exactTime(event.occurredAt))}</dd></div><div><dt>Published</dt><dd>${escapeHtml(exactTime(event.firstReportedAt))}</dd></div><div><dt>Confidence</dt><dd>${confidence}</dd></div></dl>` : ""}
      <p class="event-origin">${changed ? `<span class="change-badge change-badge-${changed}">${changed === "new" ? "New" : "Updated"}</span>` : ""}<span class="event-severity">${escapeHtml(severity === SEVERITIES.unknown ? "Severity unknown" : severity.label)}</span>${sourceUrl ? `<a href="${escapeHtml(sourceUrl)}" target="_blank" rel="noopener noreferrer">${source} ↗</a>` : `<span>${source}</span>`}<span class="verification-label" data-verification="${escapeHtml(event.verificationStatus || "unverified")}">${verificationLabel(event.verificationStatus)}</span></p>
    </div>
  </article>`;
}

// What a person loses when a feed is missing, in words. Other ids are shown as they are.
const SOURCE_LABELS = {
  usgs: 'earthquakes (USGS)', 'nws-alerts': 'US weather warnings', eonet: 'natural events (NASA)', gdacs: 'disaster alerts (GDACS)',
  'nasa-firms': 'satellite fires (NASA)', reliefweb: 'humanitarian reports', bluesky: 'Bluesky posts', 'nhc-current-storms': 'hurricanes (NHC)',
};
const sourceLabel = (id) => SOURCE_LABELS[id] || (id.endsWith('-rss') ? `${id.slice(0, -4)} news` : id);

export function workspaceCoverage({ demo, dataMode, sourceStatus = {}, apiStatus, apiFailure,localPreview }) {
  if (demo || dataMode === "mixed") return { label: "Synthetic demo", detail: "Invented map reports. Historical measurements are labeled separately.", status: "synthetic" };
  if (apiStatus === "loading") return { label: "Loading coverage", detail: "Awaiting the event API. No coverage claim yet.", status: "loading" };
  if (apiFailure && apiFailure.kind !== 'offline-preview') return { label: "Data unavailable", detail: "The API failed. Retained records are cached; current coverage is unknown.", status: "unavailable" };
  if (localPreview) {
    const rows=localPreview.sources||[],good=rows.filter(s=>s.status==='healthy'&&!s.stale).length;
    return {label:good===rows.length?'Public sources retrieved':`${good}/${rows.length} sources current`,detail:rows.map(s=>s.coverage).join(' ')+(localPreview.cacheOnly?' Saved public reads; no new upstream retrieval.':' Other domains are not connected in this local preview.'),status:good===rows.length?'available':'partial'};
  }
  const providers = Object.values(sourceStatus);
  if (dataMode === "public" && !providers.length) return { label: "Historical snapshots", detail: "Saved public extracts; current operating conditions and unreported areas remain unknown.", status: "historical" };
  if (!providers.length) return { label: "Coverage unknown", detail: "No source diagnostics are available. Loaded records do not establish current coverage.", status: "unknown" };
  const { live, partial, down, off } = coverageCounts(providers);
  // Say what is missing, by name when it is one source. The rest is in the popover and on /diagnostics.
  const named = (bucket) => Object.entries(sourceStatus).filter(([, item]) => sourceBucket(item) === bucket).map(([id, item]) => item.name || sourceLabel(id));
  const gone = named('down'), thin = named('partial');
  const list = (names) => names.length === 1 ? names[0] : `${names.length} sources`;
  const label = gone.length ? `Missing: ${list(gone)}` : thin.length ? `Incomplete: ${list(thin)}` : live ? (live === 1 ? '1 source answered' : `All ${live} sources answered`) : 'No sources switched on';
  const names = [gone.length && `No reports from ${gone.join(', ')}.`, thin.length && `Older or incomplete reports from ${thin.join(', ')}.`].filter(Boolean).join(' ');
  return { label, detail: `${names ? names + ' ' : ''}${live} reporting, ${partial} partial (some feeds failed, or older cached data shown), ${down} down, ${off} switched off or awaiting setup. Unreported areas are coverage gaps, not evidence of safety.`, status: partial || down ? "partial" : live ? "available" : "unknown" };
}

// Each source lands in exactly one bucket. Switched-off sources are a setup choice, not a fault, so they
// never make the summary read as partial. A source that still returned records (fresh or cached) after a
// failure is partial, as "delayed or partial" on /diagnostics; one with nothing to show is down.
function sourceBucket(item) {
  if (['configuration-required', 'disabled'].includes(item.status)) return 'off';
  if (item.ok && !item.stale && !['degraded', 'unavailable', 'stale'].includes(item.status)) return 'live';
  return item.ok || item.stale ? 'partial' : 'down';
}

export function coverageCounts(providers) {
  const counts = { live: 0, partial: 0, down: 0, off: 0 };
  for (const item of providers) counts[sourceBucket(item)] += 1;
  return counts;
}

// The map draws the most serious reports first and keeps the rest for closer zoom.
export function shownCount(shown, total) {
  if (!total) return 'No reports to draw here';
  if (shown >= total) return `Showing all ${total} ${total === 1 ? 'report' : 'reports'} in view`;
  return `Showing the ${shown} most serious of ${total} reports in view. Zoom in for the rest.`;
}

export function renderWorkspaceSummary(container, { state, events, band }) {
  if (!container) return;
  const coverage = workspaceCoverage(state);
  const scope = state.selectedCountryIso3 ? state.selectedCountryIso3+' reports' : state.watchSource ? state.watchSource+' reports' : state.mapView.viewportOnly ? "Map area" : "All loaded regions";
  const undated = events.filter((event) => event.occurredAt === null).length;
  const end = workspaceWindowEnd(state);
  const date = new Date(end).toISOString().slice(0,10);
  const markup = `<div class="scope-fact"><span>${scope}</span><strong>${events.length} reports<small> · ${band.toLowerCase()}${undated ? ` · ${undated} undated` : ""}</small></strong></div><div class="scope-time"><span>${state.mapView.asOf ? 'Historical window' : state.demo ? 'Demo window' : 'Loaded data window'}</span><strong>Ends ${date} · UTC</strong></div><details class="coverage-summary" data-coverage="${coverage.status}"><summary><span>${escapeHtml(coverage.label)}</span></summary><div class="coverage-popover"><p>${escapeHtml(coverage.detail)}</p><a href="/diagnostics">See each source’s status</a></div></details>`;
  // Preserve an open coverage explanation while the camera changes.
  if (container.dataset.markup !== markup) {
    const wasOpen = container.querySelector('details')?.open;
    container.innerHTML = markup;
    container.dataset.markup = markup;
    if (wasOpen) container.querySelector('details').open = true;
  }
}

export function workspaceWindowEnd(state) {
  const asOf = state.mapView?.asOf ? Date.parse(state.mapView.asOf) : NaN;
  if (Number.isFinite(asOf)) return asOf;
  if (state.demo) return Date.now();
  const dates = (state.events || []).map(e => e.occurredAt).filter(t => typeof t === 'number' && Number.isFinite(t));
  // Saved extracts anchor to their available occurrence range, never retrieval time.
  return !Object.keys(state.sourceStatus || {}).length && dates.length ? Math.max(...dates) : Date.now();
}

export function renderLensGuide(container, state) {
  if (!container) return;
  const lens = state.spaceLens ? 'space' : state.selectedPreset;
  const descriptions = {
    weather: ['Weather desk', '<div class="weather-desk-head"><span>WEATHER MAP</span><strong>Available reports</strong></div><p>Report locations, not radar or a continuous forecast field. Event occurrence and source revision are available in each inspector.</p><div class="weather-key"><span style="--key:#86bfe5">Storm</span><span style="--key:#32c8df">Flood</span><span style="--key:#ff843d">Wildfire</span></div><dl class="weather-frame"><div><dt>Valid time</dt><dd>Per report · UTC</dd></div><div><dt>Radar / forecast field</dt><dd>Not connected</dd></div><div><dt>Wind frame</dt><dd>Synthetic proof only</dd></div></dl><p>Wind arrows point toward flow. The proof uses the 2D map; it has no current meteorological validity.</p><a href="https://www.weather.gov/forecastmaps/" target="_blank" rel="noopener noreferrer">NWS forecast maps ↗</a><a href="https://earth.nullschool.net/" target="_blank" rel="noopener noreferrer">Current wind · Earth Nullschool ↗</a><a href="https://www.windy.com/" target="_blank" rel="noopener noreferrer">Current wind · Windy ↗</a>'+ (state.demo ? '<button type="button" data-wind-proof-toggle>Toggle synthetic wind · 2D map</button>' : '')],
    flights: ['Air desk', '<p>Aircraft observations appear at local scale. Select a nearby contact to see its position time, source and observed track. Airports are reference locations.</p><p>Coverage is incomplete. Delayed positions stay labeled; no global fleet polling.</p><button type="button" data-open-contacts>Open nearby contacts</button>'],
    ships: ['Sea desk', '<p>Vessel observations appear at local scale. Ports and passages are reference context. Position data does not establish cargo, intent or operating conditions.</p><p>Coverage is incomplete. The PortWatch series is a separate historical transit-call estimate.</p><button type="button" data-open-contacts>Open nearby contacts</button>'],
    space: ['Space · calculated orbit', '<p>Use the satellite panel to explore a historical orbit or load your own elements. The basemap is static Natural Earth imagery.</p>'],

  };
  const spec = descriptions[lens];
  container.hidden = !spec;
  if (!spec) return;
  container.querySelector('summary').textContent = spec[0];
  const content=container.querySelector('div');
  if(content.innerHTML !== spec[1]) content.innerHTML=spec[1];
}
