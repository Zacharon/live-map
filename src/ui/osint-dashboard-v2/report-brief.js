// The top of an open report: the few numbers that matter for its kind, who checked it, and what else
// happened around the same place. Everything here is counted from reports already loaded, and says so.
import { SEVERITIES } from "../../config.js";
import { escapeHtml, relativeTime } from "../../events/event-normalizer.js";
import { timestampMs } from "../../events/event-values.js";
import { eventCoordinates, haversineKm } from "../../alerts/place-watch.js";
import { howSure } from "../near-model.js";

const AROUND_KM = 300;
const HOUR = 3600000;

const detail = (event, name) => {
  const value = event.details?.[name] ?? event.metadata?.details?.[name];
  return value === undefined || value === null || value === "" ? null : String(value);
};
export const magnitudeOf = (event) => {
  const value = Number.parseFloat(event.magnitude ?? detail(event, "Magnitude"));
  return Number.isFinite(value) ? value : null;
};

function until(ms, now) {
  const minutes = Math.round((ms - now) / 60000);
  if (minutes <= 0) return "Ended";
  if (minutes < 90) return `in ${minutes} min`;
  if (minutes < 48 * 60) return `in ${Math.round(minutes / 60)} h`;
  return `in ${Math.round(minutes / 1440)} days`;
}

/** Up to three label and value pairs. A value the source did not give is left out, not filled in. */
export function keyFigures(event, now = Date.now()) {
  const magnitude = magnitudeOf(event), figures = [];
  const add = (label, value) => { if (value) figures.push({ label, value }); };
  if (event.category === "earthquake") {
    add("Magnitude", magnitude === null ? null : magnitude.toFixed(1));
    const depth = Number.parseFloat(detail(event, "Depth"));
    add("Depth", Number.isFinite(depth) ? `${Math.round(depth)} km` : null);
  } else if (event.provider === "nws-alerts") {
    const ends = timestampMs(detail(event, "Expires"));
    add("Warning ends", ends === null ? null : until(ends, now));
    add("Certainty", detail(event, "Certainty"));
  } else if (event.category === "cyber") {
    add("Fix due", detail(event, "Remediation due"));
    add("Used by ransomware", detail(event, "Ransomware use"));
  } else {
    add("Status", detail(event, "Status"));
  }
  const at = timestampMs(event.occurredAt);
  add("When", at === null ? "Unknown" : relativeTime(at));
  return figures.slice(0, 3);
}

/** Reports of the same kind within 300 km, biggest first. Null when this report has no position. */
export function aroundReport(event, allEvents = []) {
  const here = eventCoordinates(event);
  if (!here) return null;
  const rows = [];
  for (const other of allEvents) {
    if (other.id === event.id || other.category !== event.category) continue;
    const point = eventCoordinates(other), at = timestampMs(other.occurredAt);
    if (!point || at === null) continue;
    const km = haversineKm(here, point);
    if (km <= AROUND_KM) rows.push({ event: other, km, at, magnitude: magnitudeOf(other) });
  }
  const weight = (row) => row.magnitude ?? SEVERITIES[row.event.severity]?.score ?? 0;
  return rows.sort((a, b) => weight(b) - weight(a) || b.at - a.at);
}

function apart(ms) {
  const hours = Math.abs(ms) / HOUR;
  const long = hours < 1 ? `${Math.max(1, Math.round(hours * 60))} min` : hours < 48 ? `${Math.round(hours)} h` : `${Math.round(hours / 24)} days`;
  return `${long} ${ms < 0 ? "before" : "after"}`;
}

/** When and how strong: one dot per earthquake, this one ringed. */
function sequence(event, rows) {
  const own = { at: timestampMs(event.occurredAt), magnitude: magnitudeOf(event) };
  const points = rows.filter((row) => row.magnitude !== null);
  if (own.at === null || own.magnitude === null || points.length < 3) return "";
  const times = [own.at, ...points.map((row) => row.at)], sizes = [own.magnitude, ...points.map((row) => row.magnitude)];
  const first = Math.min(...times), last = Math.max(...times);
  if (last - first < HOUR) return "";
  const low = Math.floor(Math.min(...sizes)), high = Math.ceil(Math.max(...sizes) + 0.01);
  const left = (at) => (2 + 96 * (at - first) / (last - first)).toFixed(1), bottom = (size) => (100 * (size - low) / (high - low)).toFixed(1);
  const dot = (at, size, severity, ringed = false) => `<i${ringed ? ' class="is-own"' : ""} style="left:${left(at)}%;bottom:${bottom(size)}%;--sev:${SEVERITIES[severity]?.color || SEVERITIES.unknown.color}"></i>`;
  const lines = [];
  for (let size = low; size <= high; size += high - low > 4 ? 2 : 1) lines.push(`<span style="bottom:${bottom(size)}%">${size}</span>`);
  const day = (ms) => new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return `<figure class="report-sequence"><div role="img" aria-label="${points.length + 1} earthquakes by time and magnitude, from magnitude ${Math.min(...sizes).toFixed(1)} to ${Math.max(...sizes).toFixed(1)}">${lines.join("")}${points.map((row) => dot(row.at, row.magnitude, row.event.severity)).join("")}${dot(own.at, own.magnitude, event.severity, true)}</div><figcaption><span>${day(first)}</span><span>Magnitude over time</span><span>${day(last)}</span></figcaption></figure>`;
}

function aroundText(event, rows) {
  const quakes = event.category === "earthquake", magnitude = magnitudeOf(event);
  const things = quakes ? (rows.length === 1 ? "other earthquake" : "other earthquakes") : (rows.length === 1 ? "other report like this" : "other reports like this");
  if (!rows.length) return `No ${things} within ${AROUND_KM} km in the reports loaded now.`;
  const count = `${rows.length} ${things} within ${AROUND_KM} km in the reports loaded now.`;
  if (!quakes || magnitude === null || rows[0].magnitude === null) return count;
  if (rows[0].magnitude < magnitude) return `${count} This is the strongest.`;
  return rows[0].magnitude === magnitude ? `${count} None was stronger.` : `${count} The strongest was magnitude ${rows[0].magnitude.toFixed(1)}.`;
}

export function renderKeyFigures(event, now) {
  const figures = keyFigures(event, now).map(({ label, value }) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("");
  return `<dl class="report-figures" style="--sev:${SEVERITIES[event.severity]?.color || SEVERITIES.unknown.color}">${figures}</dl>`;
}

export function renderAround(event, allEvents) {
  const rows = aroundReport(event, allEvents);
  if (rows === null) return `<section class="report-around" aria-label="On the map"><h3>Not on the map</h3><p>The source gave no point for this report, so there is nothing to mark.</p></section>`;
  const at = timestampMs(event.occurredAt);
  const list = rows.slice(0, 4).map((row) => `<li><button type="button" data-v2-timeline-event="${escapeHtml(row.event.id)}">${row.magnitude === null ? "" : `<b style="--sev:${SEVERITIES[row.event.severity]?.color || SEVERITIES.unknown.color}">${row.magnitude.toFixed(1)}</b>`}<span>${escapeHtml(row.magnitude === null ? row.event.title : String(row.event.title).replace(/^M\s*[\d.]+\s*-\s*/, ""))}</span><small>${Math.round(row.km)} km away${at === null ? "" : `, ${apart(row.at - at)}`}</small></button></li>`).join("");
  return `<section class="report-around" aria-label="Around here"><h3>Around here</h3><p>${escapeHtml(aroundText(event, rows))}</p>${sequence(event, rows)}${list ? `<ol>${list}</ol>` : ""}</section>`;
}

export const checkedText = (event) => howSure({ provider: event.provider, review: detail(event, "Status") }).text;
