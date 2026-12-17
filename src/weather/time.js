// Weather time handling. Pure functions: no DOM, no network.
// A frame time always comes from the provider's own list. Nothing here invents a time.

const ISO_UTC = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?(Z|[+-]00:?00)?$/;
const COMPACT = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/;

/** Parse an ISO 8601 UTC time ("2026-12-16T19:40Z", "2026-12-16T19:40:00Z", "2026-12-16").
 *  Returns epoch ms or null. A time with a non-UTC offset is refused rather than guessed. */
export function parseUtc(value) {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const text = value.trim();
  const compact = COMPACT.exec(text);
  const match = compact ? [text, compact[1], compact[2], compact[3], compact[4], compact[5], "0", "Z"] : ISO_UTC.exec(text);
  if (!match) return null;
  const [, y, mo, d, h = "0", mi = "0", s = "0", zone] = match;
  // A clock without a zone is ambiguous; only a bare date may omit it.
  if (match[4] !== undefined && !zone) return null;
  const ms = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
  const check = new Date(ms);
  if (check.getUTCFullYear() !== Number(y) || check.getUTCMonth() !== Number(mo) - 1 || check.getUTCDate() !== Number(d)) return null;
  if (Number(h) > 23 || Number(mi) > 59 || Number(s) > 59) return null;
  return ms;
}

/** ISO 8601 duration of the forms GIBS uses: PT10M, PT30M, PT1H, P1D. Returns ms or null. */
export function parseDuration(value) {
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(value || "").trim());
  if (!match || value === "P" || value === "PT") return null;
  const [, d = 0, h = 0, m = 0, s = 0] = match;
  const ms = ((Number(d) * 24 + Number(h)) * 60 + Number(m)) * 60_000 + Number(s) * 1000;
  return ms > 0 ? ms : null;
}

export function isoUtc(ms) {
  return new Date(ms).toISOString().replace(/\.000Z$/, "Z");
}

/** IEM RIDGE tile timestamp: YYYYMMDDHHmm in UTC. */
export function iemStamp(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}`;
}

/** IEM radar list response -> ascending unique frame times (ms). Bad entries are dropped, not repaired. */
export function framesFromIemScans(payload) {
  const scans = Array.isArray(payload?.scans) ? payload.scans : [];
  const times = new Set();
  for (const scan of scans) {
    const ms = parseUtc(scan?.ts);
    if (ms !== null) times.add(ms);
  }
  return [...times].sort((a, b) => a - b);
}

/** Expand a WMTS DescribeDomains time domain ("start/end/PT10M, single, start/end/P1D")
 *  into ascending frame times inside [fromMs, toMs]. Caps the count to keep the newest `limit`. */
export function expandTimeDomain(domain, { fromMs = -Infinity, toMs = Infinity, limit = 48 } = {}) {
  const out = new Set();
  const parts = String(domain || "").split(/[\s,]+/).filter(Boolean);
  for (const part of parts) {
    const pieces = part.split("/");
    if (pieces.length === 1) {
      const ms = parseUtc(pieces[0]);
      if (ms !== null && ms >= fromMs && ms <= toMs) out.add(ms);
      continue;
    }
    if (pieces.length !== 3) continue;
    const start = parseUtc(pieces[0]);
    const end = parseUtc(pieces[1]);
    const step = parseDuration(pieces[2]);
    if (start === null || end === null || step === null || end < start) continue;
    // Walk back from the end so a long range never expands past the cap.
    const lastInWindow = Math.min(end, toMs);
    if (lastInWindow < start) continue;
    const firstStep = Math.floor((lastInWindow - start) / step);
    for (let k = firstStep, n = 0; k >= 0 && n < limit * 2; k -= 1, n += 1) {
      const ms = start + k * step;
      if (ms < fromMs) break;
      out.add(ms);
    }
  }
  return [...out].sort((a, b) => a - b).slice(-limit);
}

/** Latest frame at or before `targetMs`. Returns an index or -1. Never rounds forward. */
export function frameAtOrBefore(frames, targetMs) {
  let found = -1;
  for (let i = 0; i < frames.length; i += 1) {
    if (frames[i] <= targetMs) found = i;
    else break;
  }
  return found;
}

/** Freshness of the newest frame. */
export function frameAge(latestMs, nowMs, staleAfterMs) {
  if (latestMs == null || !Number.isFinite(latestMs)) return { state: "missing", ageMs: null, label: "No frame available" };
  const ageMs = Math.max(0, nowMs - latestMs);
  const label = `Latest frame ${formatAge(ageMs)} old`;
  return ageMs > staleAfterMs ? { state: "stale", ageMs, label: `STALE: ${label.toLowerCase()}` } : { state: "fresh", ageMs, label };
}

export function formatAge(ms) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "under 1 min";
  if (minutes < 90) return `${minutes} min`;
  const hours = ms / 3_600_000;
  if (hours < 48) return `${hours.toFixed(hours < 10 ? 1 : 0)} h`;
  return `${Math.round(hours / 24)} days`;
}

export function formatUtc(ms, { date = true } = {}) {
  const iso = new Date(ms).toISOString();
  return date ? `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC` : `${iso.slice(11, 16)} UTC`;
}

export function formatLocal(ms, locale) {
  try {
    return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", month: "short", day: "numeric", timeZoneName: "short" }).format(new Date(ms));
  } catch {
    return new Date(ms).toString();
  }
}

/** Value for <input type="datetime-local"> holding a UTC clock (the control is labelled UTC). */
export function toUtcInputValue(ms) {
  return new Date(ms).toISOString().slice(0, 16);
}

export function fromUtcInputValue(value) {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(value || "")) ? parseUtc(`${value}Z`) : null;
}
