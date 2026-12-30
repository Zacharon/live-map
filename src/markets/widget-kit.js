// Shared helpers for widgets: formatting that never turns unknown into zero, data age, and the
// load -> state -> render flow every data widget follows.
import { escapeHtml, safeSourceUrl } from "../events/event-normalizer.js";

export const esc = escapeHtml;
export const link = (url, label) => {
  const safe = safeSourceUrl(url);
  return safe ? '<a href="' + esc(safe) + '" target="_blank" rel="noopener noreferrer">' + esc(label) + "</a>" : esc(label);
};

/** A number to fixed places, or "Unknown". Never "0" for a missing value. */
export function fmt(value, places = 2) {
  return typeof value === "number" && Number.isFinite(value) ? value.toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places }) : "Unknown";
}
export function fmtSigned(value, places = 2, suffix = "") {
  if (typeof value !== "number" || !Number.isFinite(value)) return "Unknown";
  return (value > 0 ? "+" : "") + value.toFixed(places) + suffix;
}
export const dirOf = (value) => (typeof value !== "number" || !Number.isFinite(value) ? "unknown" : value > 0 ? "up" : value < 0 ? "down" : "flat");

const DAY = 864e5;
/** True when a data date is more than `days` days before `now`. An unknown date counts as stale. */
export function isStale(asOf, now, days) {
  const time = typeof asOf === "number" ? asOf : Date.parse(asOf);
  if (!Number.isFinite(time)) return true;
  return now - time > days * DAY;
}

export function ageText(asOf, now) {
  const time = Date.parse(asOf);
  if (!Number.isFinite(time)) return "age unknown";
  const hours = (now - time) / 36e5;
  if (hours < 0) return "dated in the future";
  if (hours < 1) return "under an hour old";
  if (hours < 48) return Math.round(hours) + " h old";
  return Math.round(hours / 24) + " days old";
}

export const clockUtc = (time) => new Date(time).toISOString().slice(11, 16) + " UTC";

export const STATE_LABELS = { loading: "Loading", ok: "Current", stale: "Stale", empty: "Empty", failed: "Failed", "needs-setup": "Needs setup", local: "Local" };

/** Fills a widget body with a message state. */
export function messageHtml(kind, text, { names = [], retry = false } = {}) {
  const chips = names.length ? '<p class="mw-vars">' + names.map((n) => '<button type="button" class="mw-copy" data-copy="' + esc(n) + '" title="Copy variable name"><code>' + esc(n) + "</code></button>").join(" ") + "</p>" : "";
  return '<div class="mw-msg" data-kind="' + kind + '" role="' + (kind === "failed" ? "alert" : "status") + '"><p>' + esc(text) + "</p>" + chips +
    (retry ? '<p><button type="button" data-retry>Try again</button></p>' : "") + "</div>";
}

// The newest load per widget body. Research widgets pass a copy of their api, so the body is the stable key.
const newestLoad = new WeakMap();

/**
 * Standard data flow. An answer that a newer load has overtaken is dropped.
 * spec: {dataset, params, render(data, result), fallback(), isEmpty(data), staleDays, emptyText}
 * api.client.load returns {state: 'ok'|'stale'|'failed'|'needs-setup', data, error, fetchedAt}.
 */
export async function loadInto(api, spec) {
  api.status({ state: "loading" });
  api.body.innerHTML = '<p class="mw-loading" role="status">Loading</p>';
  const load = {};
  newestLoad.set(api.body, load);
  const result = await api.client.load(spec.dataset, spec.params || {}, { force: api.forceNext() });
  if (api.signal.aborted || newestLoad.get(api.body) !== load) return;
  const source = result.data?.source;
  if (result.state === "needs-setup") {
    api.body.innerHTML = messageHtml("needs-setup", result.data?.message || "This source needs server setup.", { names: result.data?.needs || [] });
    api.status({ state: "needs-setup", source });
    return;
  }
  if (result.state === "failed") {
    const fb = spec.fallback?.();
    if (fb) {
      api.body.innerHTML = '<p class="mw-warn" role="alert">The live source did not answer (' + esc(result.error) + "). " + esc(fb.note) + "</p>" + fb.html;
      api.status({ state: "stale", source: fb.source, asOf: fb.asOf, note: "saved copy" });
      spec.after?.(fb);
      return;
    }
    api.body.innerHTML = messageHtml("failed", "The source did not answer: " + result.error + ". Nothing is shown rather than a guess.", { retry: true });
    api.status({ state: "failed", source });
    return;
  }
  const data = result.data;
  if (spec.isEmpty?.(data)) {
    api.body.innerHTML = messageHtml("empty", spec.emptyText || "The source returned no data for this request.");
    api.status({ state: "empty", source, asOf: data.asOf });
    return;
  }
  const html = spec.render(data, result);
  if (typeof html === "string") api.body.innerHTML = html;
  const stale = result.state === "stale" || (spec.staleDays !== undefined && isStale(data.asOf, api.now(), spec.staleDays));
  api.status({ state: stale ? "stale" : "ok", source, asOf: data.asOf, fetchedAt: result.fetchedAt, note: result.state === "stale" ? data.staleReason : undefined });
  spec.after?.(data);
}
