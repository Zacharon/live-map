import { createNormalizedEvent } from "../../events/normalized-event.js";
import { safeSourceUrl } from "../../sources/source-url.js";
import { timestampMs } from "../../events/event-values.js";
import { requireList } from "../../events/value-semantics.js";

export const NWS_ACTIVE_ALERTS_URL = "https://api.weather.gov/alerts/active";

// Many alerts name counties or forecast zones and carry no shape. They stay
// off the map: a made-up point would show an Alaska gale in Kansas.
const NO_POINT = { latitude: null, longitude: null, method: "No location fallback used; alert has no provider geometry" };

// CAP severity sets the band. Platform bands: critical >= 85, high >= 65,
// medium >= 35, low below. Extreme is critical, Severe high, Moderate medium,
// Minor low. Urgency and certainty order alerts inside a band and never move
// an alert across one.
const SEVERITY_SCORE = {
  Extreme: 92,
  Severe: 74,
  Moderate: 50,
  Minor: 25,
  Unknown: 20,
};

// NWS product tiers, highest first: Warning > Watch > Advisory > Statement.
// The cap keeps a lower-tier product below the next band whatever its CAP
// severity: watches top out at high, advisories at medium, statements at low.
const PRODUCT_TIER_CAP = {
  warning: 100,
  watch: 80,
  advisory: 60,
  statement: 30,
};

// A cancelled or past alert no longer describes an active hazard.
const INACTIVE_CAP = 20;

export function nwsProductTier(eventName = "") {
  const value = String(eventName).trim().toLowerCase();
  if (value.endsWith("warning") || value.endsWith("emergency")) return "warning";
  if (value.endsWith("watch")) return "watch";
  if (value.endsWith("advisory")) return "advisory";
  if (value.endsWith("statement")) return "statement";
  return null;
}

const CERTAINTY_BONUS = {
  Observed: 4,
  Likely: 2,
  Possible: 0,
  Unlikely: -6,
  Unknown: -4,
};

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function collectCoordinatePairs(value, output = []) {
  if (!Array.isArray(value)) return output;
  if (
    value.length >= 2 &&
    typeof value[0] === "number" &&
    typeof value[1] === "number" &&
    Math.abs(value[0]) <= 180 &&
    Math.abs(value[1]) <= 90
  ) {
    output.push(value);
    return output;
  }
  value.forEach((item) => collectCoordinatePairs(item, output));
  return output;
}

export function representativeNwsPoint(geometry) {
  const pairs = collectCoordinatePairs(geometry?.coordinates || []);
  if (!pairs.length) return NO_POINT;
  const sum = pairs.reduce(
    (acc, pair) => {
      acc.longitude += pair[0];
      acc.latitude += pair[1];
      return acc;
    },
    { latitude: 0, longitude: 0 }
  );
  return {
    latitude: sum.latitude / pairs.length,
    longitude: sum.longitude / pairs.length,
    method: pairs.length === 1 ? "provider point" : "representative alert geometry centroid",
  };
}

function nwsType(eventName = "") {
  const value = eventName.toLowerCase();
  if (value.includes("tornado")) return "tornado";
  if (value.includes("hurricane")) return "hurricane";
  if (value.includes("tropical")) return "tropical-cyclone";
  if (value.includes("thunderstorm")) return "severe-thunderstorm";
  if (value.includes("winter") || value.includes("snow") || value.includes("ice")) return "winter-storm";
  if (value.includes("heat")) return "heat-wave";
  if (value.includes("cold") || value.includes("freeze")) return "extreme-cold";
  if (value.includes("dust")) return "dust-storm";
  if (value.includes("rain") || value.includes("flood")) return "heavy-rainfall";
  return "weather-warning";
}

function summarizeText(value, maxLength = 420) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1).trim()}...`;
}

function alertTitle(eventName, areaDesc) {
  const areas = String(areaDesc || "").split(";").map((area) => area.trim()).filter(Boolean);
  if (!areas.length) return eventName;
  const more = areas.length - 1;
  return `${eventName}: ${areas[0]}${more ? ` and ${more} more ${more === 1 ? "area" : "areas"}` : ""}`;
}

// An alert clock that does not parse is treated as absent, like the other
// normalizers do: the next reported clock is used, and no time is ever invented.
function reportedClock(value) {
  return timestampMs(value) === null ? null : value;
}

export function nwsSeverityScore(properties = {}) {
  const base = SEVERITY_SCORE[properties.severity] ?? SEVERITY_SCORE.Unknown;
  const urgency = properties.urgency === "Immediate" ? 4 : properties.urgency === "Expected" ? 2 : 0;
  const certainty = CERTAINTY_BONUS[properties.certainty] ?? 0;
  const tier = nwsProductTier(properties.event);
  const inactive = properties.messageType === "Cancel" || properties.urgency === "Past";
  const cap = Math.min(tier ? PRODUCT_TIER_CAP[tier] : 100, inactive ? INACTIVE_CAP : 100);
  return clamp(Math.min(base + urgency + certainty, cap), 0, 100);
}

function nwsSeverityReason(properties) {
  const tier = nwsProductTier(properties.event);
  const inactive = properties.messageType === "Cancel" || properties.urgency === "Past";
  const parts = [`NWS severity ${properties.severity || "Unknown"}, urgency ${properties.urgency || "Unknown"}, certainty ${properties.certainty || "Unknown"}.`];
  if (tier) parts.push(`Product tier: ${tier} (Warning > Watch > Advisory > Statement).`);
  if (inactive) parts.push("Cancelled or past alert; scored low.");
  return parts.join(" ");
}

export function isActualAlert(feature) {
  const status = feature?.properties?.status;
  return !status || String(status).toLowerCase() === "actual";
}

export function normalizeNwsAlert(feature, now = new Date()) {
  const properties = feature?.properties || {};
  const geometry = feature?.geometry || null;
  const point = representativeNwsPoint(geometry);
  const eventName = properties.event || "Weather alert";
  // NWS properties.id can be a URN; the GeoJSON feature id can carry the
  // specific alert's API URL. A collection feed or homepage is not that alert.
  const sourceUrl = properties.web && !safeSourceUrl(properties.web) ? properties.web
    : [properties.web, feature?.id, properties.id].map(safeSourceUrl).find(url =>
      url && !["/", "/alerts", "/alerts/active"].includes(new URL(url).pathname.replace(/\/$/, "") || "/")) || null;
  const severity = nwsSeverityScore(properties);
  const instruction = summarizeText(properties.instruction, 260);
  const description = summarizeText(properties.description, 520);
  const headline = properties.headline || eventName;
  const onset = reportedClock(properties.onset);
  const effective = reportedClock(properties.effective);
  const sent = reportedClock(properties.sent);
  const expires = reportedClock(properties.expires);
  const result = createNormalizedEvent({
    id: `nws-alerts:${properties.id || feature?.id || `${headline}:${properties.sent}`}`,
    provider: "nws-alerts",
    providerEventId: properties.id || feature?.id || null,
    domain: "weather",
    category: "storm",
    type: nwsType(eventName),
    subtype: eventName,
    title: alertTitle(eventName, properties.areaDesc),
    description: [description, instruction ? `Recommended action: ${instruction}` : ""].filter(Boolean).join(" "),
    latitude: point.latitude,
    longitude: point.longitude,
    nonGeographicReason: point.latitude === null ? "The National Weather Service names the area but gives no map shape for this alert." : null,
    countryCode: "US",
    countryName: "United States",
    region: properties.areaDesc || null,
    locationName: properties.areaDesc || properties.senderName || "United States weather alert area",
    startedAt: onset || effective || sent || null,
    updatedAt: sent || effective || null,
    ingestedAt: now,
    severity,
    confidence: properties.certainty === "Observed" ? 92 : properties.certainty === "Likely" ? 86 : 74,
    status: expires && timestampMs(expires) < now.getTime() ? "resolved" : "active",
    sourceName: properties.senderName || "NOAA National Weather Service",
    sourceUrl,
    sourceType: "Official",
    sourcePublishedAt: sent || effective || null,
    lastVerifiedAt: now,
    geometry,
    tags: ["NOAA", "NWS", eventName, properties.severity, properties.urgency, properties.certainty].filter(Boolean),
    metadata: {
      originalCategory: "NWS active alert",
      verificationStatus: "primary-confirmed",
      coordinateMethod: point.method,
      severityReason: nwsSeverityReason(properties),
      details: {
        Event: eventName,
        Headline: headline,
        Severity: properties.severity || "Unknown",
        Urgency: properties.urgency || "Unknown",
        Certainty: properties.certainty || "Unknown",
        Effective: effective || "Not reported",
        Onset: onset || "Not reported",
        Expires: expires || "Not reported",
        Sent: sent || "Not reported",
        "Issuing office": properties.senderName || "NOAA National Weather Service",
        "NWS alert ID": properties.id || feature?.id || "Not reported",
        "Coverage label": "United States NWS active alerts",
      },
    },
  });
  return { event: result.valid ? result.event : null, errors: result.errors };
}

export async function fetchNwsAlerts(context) {
  const data = await context.fetchJson(NWS_ACTIVE_ALERTS_URL, "NOAA/NWS");
  const now = new Date(context.now);
  const normalized = [];
  const rejected = [];
  for (const feature of requireList(data?.features, "NOAA/NWS")) {
    // CAP marks drills and keep-alive messages as Test, Exercise, System or Draft. They are not warnings.
    if (!isActualAlert(feature)) continue;
    const result = normalizeNwsAlert(feature, now);
    if (result.event) normalized.push(result.event);
    else rejected.push({ id: feature?.properties?.id || feature?.id || null, errors: result.errors });
  }
  return { events: normalized, rejected };
}

