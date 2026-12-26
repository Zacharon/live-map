import { createNormalizedEvent } from "../../events/normalized-event.js";
import { requireList } from "../../events/value-semantics.js";

/**
 * NOAA SWPC — Space Weather Prediction Center alerts (public JSON).
 * https://services.swpc.noaa.gov/
 *
 * Governance: open public NOAA product, attribution required, no API key.
 * Non-geographic by default (planetary / multi-region space weather).
 */

export const SWPC_ALERTS_URL = "https://services.swpc.noaa.gov/products/alerts.json";

function limitedText(value, max = 480) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

// By NOAA scale: 0 is a message without one, then 1 minor, 2 moderate, 3 strong, 4 severe, 5 extreme.
const SCALE_SEVERITY = [32, 36, 48, 60, 72, 72];

// Only the scale counts. The words around it mislead: every message lists "minor" effects somewhere, and
// a "warning" is a forecast of any strength.
function swpcSeverity(message) {
  const levels = [...String(message || "").matchAll(/\b[GSR]([1-5])\b/g)].map(([, level]) => Number(level));
  return SCALE_SEVERITY[Math.max(0, ...levels)];
}

// NOAA writes "2026-12-26 05:01:35.787" and means UTC. Without a zone, Date.parse reads local time.
const utc = (time) => (/^\d{4}-\d\d-\d\d \d\d:\d\d(:\d\d(\.\d+)?)?$/.test(time) ? `${time.replace(" ", "T")}Z` : time);

export function normalizeSwpcAlert(item, index = 0, now = new Date()) {
  const message = limitedText(item?.message || item?.issue_message || item?.product_id || "");
  const productId = item?.product_id || item?.issue || `alert-${index}`;
  const issueTime = item?.issue_datetime || item?.issue_time || item?.time || null;
  if (!message && !productId) return { event: null, errors: ["empty SWPC alert"] };

  // Each message opens with a code, a serial number and a time. Its headline comes after them, as "ALERT: ...".
  const headline = String(item?.message || "").split(/\r?\n/).map((line) => line.trim()).find((line) => /^(?:[A-Z]+ )*(?:ALERT|WARNING|WATCH|SUMMARY):/.test(line));
  const titleSource = headline || message.split(/[.\n]/)[0] || String(productId);
  const title = limitedText(titleSource, 140) || `Space weather alert: ${productId}`;
  const cancelled = /^CANCEL\b/.test(headline || "");
  const issuedAt = issueTime && utc(String(issueTime));

  const result = createNormalizedEvent({
    id: `swpc:${productId}:${String(issueTime)}`,
    provider: "noaa-swpc",
    providerEventId: `${productId}:${issueTime}`,
    recordKind: "event",
    domain: "weather",
    category: "storm",
    type: "space-weather-alert",
    subtype: String(productId || "space-weather"),
    title: title.startsWith("Space weather") ? title : `Space weather: ${title}`,
    description:
      limitedText(message, 420) ||
      "NOAA Space Weather Prediction Center alert. See source for full product text.",
    geographic: false,
    mapDisplayStatus: "not-mapped",
    nonGeographicReason: "Space weather products are planetary / multi-region and lack a single verified ground location.",
    startedAt: issuedAt,
    updatedAt: issuedAt,
    ingestedAt: now,
    severity: cancelled ? SCALE_SEVERITY[0] : swpcSeverity(item?.message),
    confidence: 90,
    status: cancelled ? "resolved" : "active",
    sourceName: "NOAA Space Weather Prediction Center",
    sourceUrl: "https://www.swpc.noaa.gov/",
    sourceType: "Official",
    sourcePublishedAt: issuedAt,
    tags: ["NOAA", "SWPC", "space-weather", String(productId)].filter(Boolean),
    metadata: {
      verificationStatus: "primary-confirmed",
      coordinateMethod: "not applicable",
      severityReason: "From the NOAA scale (G, S or R, 1 to 5) in the message. A message without a scale, or a cancelled one, counts as low.",
      productId,
      details: {
        Product: String(productId),
        Issued: String(issueTime || "Not given"),
        Source: "NOAA SWPC alerts.json",
      },
    },
  });
  return { event: result.valid ? result.event : null, errors: result.errors };
}

export async function fetchSwpcEvents(context) {
  const data = await context.fetchJson(SWPC_ALERTS_URL, "NOAA SWPC");
  const now = new Date(context.now);
  const items = requireList(Array.isArray(data) ? data : data?.alerts, "NOAA SWPC");
  const normalized = [];
  const rejected = [];
  // Keep newest first; cap to avoid feed noise
  const slice = items.slice(0, 40);
  slice.forEach((item, index) => {
    const result = normalizeSwpcAlert(item, index, now);
    if (result.event) normalized.push(result.event);
    else rejected.push({ id: item?.product_id || null, errors: result.errors });
  });
  return {
    events: normalized,
    rejected,
    receivedCount: items.length,
    warnings: items.length > 40 ? [`Showing latest 40 of ${items.length} SWPC alerts.`] : [],
  };
}
