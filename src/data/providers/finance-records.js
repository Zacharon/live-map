import { timestampMs, confidenceValue } from "../../events/event-values.js";
import { safeSourceUrl } from "../../sources/source-url.js";

function sourceTime(value) {
  return timestampMs(value) === null ? null : value;
}

export function createSeriesObservation(input = {}) {
  return {
    recordKind: "observation",
    domain: input.domain,
    category: input.category,
    type: input.type,
    entityIds: input.entityIds || [],
    instrumentIds: input.instrumentIds || [],
    seriesId: input.seriesId,
    occurredAt: sourceTime(input.occurredAt),
    publishedAt: sourceTime(input.publishedAt),
    updatedAt: sourceTime(input.updatedAt),
    value: input.value,
    previousValue: input.previousValue ?? null,
    change: input.change ?? null,
    changePercent: input.changePercent ?? null,
    units: input.units || null,
    sourceName: input.sourceName,
    sourceUrl: safeSourceUrl(input.sourceUrl),
    verificationStatus: input.verificationStatus || "primary-confirmed",
    confidence: confidenceValue(input.confidence),
    geographic: input.geographic === true,
    geometry: input.geometry || null,
    metadata: input.metadata || {},
  };
}

export function observationNumber(value) {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function numericChange(value, previousValue) {
  const current = observationNumber(value);
  const previous = observationNumber(previousValue);
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return { change: null, changePercent: null };
  const change = current - previous;
  const changePercent = previous === 0 ? null : (change / Math.abs(previous)) * 100;
  return { change, changePercent };
}
