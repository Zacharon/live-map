import { SEVERITIES } from "../../config.js";
import { symbolMarkup } from "../../map/report-symbols.js";

const row = (mark, words) => `<div class="legend-row"><span class="legend-mark">${mark}</span>${words}</div>`;
const mark = (color, classes = "", inside = "") => `<i class="event-marker ${classes}" style="--marker:${color}">${inside}</i>`;

const group = () => row(`<span class="report-cluster" style="--marker:${SEVERITIES.high.color}" aria-hidden="true"><span>12</span></span>`, "A number groups nearby reports. Zoom in to separate them.");

function flatMarks(leads) {
  const plain = "var(--chart-ink-soft)";
  return [
    row(mark(plain, "is-ring"), "Earthquake, wider for a larger magnitude"),
    row(mark(plain, "", symbolMarkup("storm")), "Any other report, with a symbol for its kind"),
    row(mark(plain, "approximate-marker", symbolMarkup("storm")), "Dashed: the position is approximate"),
    leads ? row(mark(plain, "record-marker", symbolMarkup("other")), "Square: a lead or observation, not a confirmed event") : "",
    group(),
    row(mark(plain, "event-marker-selected"), "The report you picked"),
  ].join("");
}

// The active renderer can change without a new feed, including when WebGL drops out.
// The same disclosure follows the map into More on a phone.
export function mapKeyRows({ leads = false } = {}) {
  const severities = ["critical", "high", "medium", "low", "unknown"].map((id) => SEVERITIES[id])
    .map(({ color, label }) => row(`<i class="legend-swatch" style="--marker:${color}"></i>`, label)).join("");
  const point = (style) => `<i class="atlas-point ${style}" style="--marker:${SEVERITIES.high.color}" aria-hidden="true"></i>`;
  return `<div class="atlas-globe-marks">
    ${row(point(""), "Pick a point for its place, time and source.")}
    ${group()}
    ${row(point("is-selected"), "A pink ring marks the selected report.")}
  </div>
  <div class="atlas-flat-marks">${flatMarks(leads)}</div>
  <h3>Severity</h3><div class="legend-severities">${severities}</div>
  <p>Group colour shows the highest severity in the group.</p>
  <p class="v2-empty">Shading shows night. NASA city lights are from 2016, not live.</p>`;
}

/** The longer guide on the Tools side: severity words, other layers and what "new" means. */
export function renderLegendPanel() {
  const severity = (id, note) => `<div class="v2-legend-row"><span class="severity-tag v2-legend-sev" style="--sev:${SEVERITIES[id].color}">${SEVERITIES[id].label}</span><span class="v2-legend-note">${note}</span></div>`;
  return `<section class="v2-legend" aria-label="Map and severity legend">
    <div class="v2-section-title"><span>Legend</span></div>
    <div class="v2-legend-grid">
      <div class="v2-legend-block">
        <span class="v2-legend-heading">Severity</span>
        ${severity("critical", "The source's highest band")}
        ${severity("high", "Needs attention")}
        ${severity("medium", "Worth watching")}
        ${severity("low", "Background")}
        ${severity("unknown", "The source gave nothing to score")}
      </div>
      <div class="v2-legend-block">
        <span class="v2-legend-heading">Marks</span>
        ${flatMarks(true)}
        <p>Group colour shows the highest severity in the group. City lights are a NASA picture from 2016, not live.</p>
        <p class="v2-empty">No layer shows who controls territory.</p>
      </div>
      <div class="v2-legend-block">
        <span class="v2-legend-heading">Changes</span>
        <div class="v2-legend-row"><span class="v2-change-badge v2-change-badge-new">New</span><span class="v2-legend-note">Since you last marked reports as seen</span></div>
        <div class="v2-legend-row"><span class="v2-change-badge v2-change-badge-updated">Updated</span><span class="v2-legend-note">The source changed the report</span></div>
      </div>
    </div>
  </section>`;
}
