// Missing evidence stays nullable. Coercion must never turn blanks, booleans or
// containers into coordinates, scores or clocks; numeric zero is legitimate.
export function finiteNumber(value) {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && !value.trim()) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function timestampMs(value) {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  const numeric = finiteNumber(value);
  if (numeric !== null) return Number.isFinite(new Date(numeric).getTime()) ? numeric : null;
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function nullableScore(value) {
  const score = finiteNumber(value);
  return score === null ? null : Math.max(0, Math.min(100, score));
}

// Clocks differ between devices. A time this little ahead is now, not later.
export const CLOCK_DRIFT_MS = 300_000;

// A quiet source sends an empty list. An answer without its list is a fault, never "0 reports".
export function requireList(value, source) {
  if (!Array.isArray(value)) throw new Error(`${source} answered without its list of reports`);
  return value;
}

/** Runs one source's normalizer over its records: the events it accepts, and why the others were rejected. */
export function normalizeAll(records, normalize, idOf) {
  const events = [], rejected = [];
  records.forEach((record, index) => {
    const result = normalize(record, index);
    if (result.event) events.push(result.event);
    else rejected.push({ id: idOf(record) || null, errors: result.errors });
  });
  return { events, rejected };
}

export function validCoordinates(latitude, longitude) {
  const lat = finiteNumber(latitude), lon = finiteNumber(longitude);
  return lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
}
