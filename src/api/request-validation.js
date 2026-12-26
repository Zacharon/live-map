/**
 * Shared request / query validation helpers for public APIs.
 * Body size limits and rate limiting remain in rate-limit.js + Netlify withPublicApiGuard (#36).
 */

export const DEFAULT_HOURS = 168;
export const MIN_HOURS = 24;
export const MAX_HOURS = 720;

const CONTROL_CHARS = /(?=\p{ASCII})\p{Cc}/gu;
const TOKEN_PATTERN = /^[a-z0-9][a-z0-9_.:-]{0,79}$/i;
const COUNTRY_PATTERN = /^[a-z]{2,3}$/i;

export function sanitizeText(value, { maxLength = 120 } = {}) {
  return String(value ?? "").replace(CONTROL_CHARS, " ").trim().slice(0, maxLength);
}

export function sanitizeToken(value, { maxLength = 80, pattern = TOKEN_PATTERN } = {}) {
  const text = sanitizeText(value, { maxLength });
  if (!text || !pattern.test(text)) return "";
  return text;
}

export function sanitizeCountryCode(value) {
  return sanitizeToken(value, { maxLength: 3, pattern: COUNTRY_PATTERN }).toUpperCase();
}

export function allowedValue(value, allowedValues, fallback = "") {
  const list = Array.isArray(allowedValues) ? allowedValues : [...(allowedValues || [])];
  const text = sanitizeToken(value);
  if (!text) return fallback;
  return list.includes(text) ? text : fallback;
}

export function booleanString(value) {
  const text = sanitizeText(value, { maxLength: 5 }).toLowerCase();
  if (text === "true" || text === "false") return text;
  return "";
}

export function clampedInteger(value, { min, max, fallback }) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

/**
 * @param {URLSearchParams} searchParams
 * @param {string[]} [warnings]
 */
export function parseHoursParam(searchParams, warnings = []) {
  const raw = searchParams.get("hours");
  if (raw == null || raw === "") return DEFAULT_HOURS;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    warnings.push("Invalid hours parameter ignored.");
    return DEFAULT_HOURS;
  }
  const clamped = clampedInteger(raw, { min: MIN_HOURS, max: MAX_HOURS, fallback: DEFAULT_HOURS });
  if (clamped !== Math.trunc(parsed)) warnings.push(`Hours parameter clamped to ${clamped}.`);
  return clamped;
}

export function safeJsonArray(raw, { maxItems = 100, maxItemLength = 120 } = {}) {
  try {
    const parsed = JSON.parse(raw || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .slice(0, maxItems)
      .map((item) => String(item).slice(0, maxItemLength))
      .filter(Boolean);
  } catch {
    return [];
  }
}
