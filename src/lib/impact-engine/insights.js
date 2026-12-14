import { recent, delayed } from "../feeds/coverage.js";
import { near } from "./index.js";
import { HOUR } from "../feeds/index.js";
import { safeSourceUrl } from "../../sources/source-url.js";
import { stableStringHash } from "../../events/normalized-event.js";
import { watchChanges } from "../feeds/watch.js";

const storageKey = "live-map:public-brief:v1";
export const incident = (e) =>
  e.scope === "public" && !["satellite", "aircraft", "vessel", "passage"].includes(e.category);
// Public snapshot fingerprints only. Never persist the report, a search, matched zones or movement.
const digest = (id) => stableStringHash(id) + "-" + stableStringHash([...id].reverse().join(""));
export function visits(storage, now = Date.now()) {
  let restored = null,
    available = !!storage;
  try {
    const data = JSON.parse(storage?.getItem(storageKey) || "null");
    if (
      data &&
      Number.isFinite(data.at) &&
      data.at <= now &&
      now - data.at <= 24 * HOUR &&
      Array.isArray(data.keys) &&
      data.keys.length <= 12000
    ) {
      const events = Object.create(null);
      for (const [key, signature, seenAt] of data.keys) {
        if (!Number.isFinite(seenAt) || seenAt > now || now - seenAt > 24 * HOUR) continue;
        if (typeof key !== "string" || typeof signature !== "string" || !/^[a-z0-9]+-[a-z0-9]+$/.test(key))
          throw Error("Invalid fingerprint");
        events[key] = { signature };
      }
      if (Object.keys(events).length) restored = { savedAt: data.at, events };
    }
  } catch {
    restored = null;
  }
  const changes = watchChanges(restored, digest);
  const eligible = (reports, at) => reports.filter((e) => incident(e) && recent(e, at, 24));
  return {
    compare: changes.compare,
    mark(reports) {
      changes.mark(eligible(reports, Date.now()));
    },
    get stored() {
      return available;
    },
    remember(reports, at) {
      if (!reports.length) return;
      const snapshot = changes.snapshot(eligible(reports, at), at);
      const keys = Object.entries(snapshot.events).map(([id, row]) => [id, row.signature, at]);
      if (!keys.length || keys.length > 12000) return;
      try {
        if (storage) {
          const current = storage.getItem(storageKey);
          let prior;
          try {
            prior = JSON.parse(current);
          } catch {
            prior = null;
          }
          if (prior?.at > at && prior.at <= Date.now()) return;
          // A temporary provider gap must not turn returning reports into new ones.
          if (Array.isArray(prior?.keys)) {
            const ids = new Set(keys.map((row) => row[0]));
            for (const record of prior.keys) {
              if (keys.length === 12000) break;
              if (!Array.isArray(record)) continue;
              const [key, signature, when] = record;
              if (
                typeof key === "string" &&
                /^[a-z0-9]+-[a-z0-9]+$/.test(key) &&
                typeof signature === "string" &&
                /^[a-z0-9]{1,7}$/.test(signature) &&
                Number.isFinite(when) &&
                when <= at &&
                at - when <= 24 * HOUR &&
                !ids.has(key)
              )
                keys.push([key, signature, when]);
            }
          }
          storage.setItem(storageKey, JSON.stringify({ at, keys }));
          available = true;
        }
      } catch {
        available = false;
      }
    },
  };
}
export function briefing(rows, time, hours, baseline) {
  const events = rows.filter((e) => incident(e) && recent(e, time, hours));
  let added = 0,
    revised = 0;
  const items = [];
  for (const e of events) {
    const change = baseline?.at ? baseline.change(e) : null;
    if (change === "new") added++;
    if (change === "updated") revised++;
    if (!baseline?.at || change) items.push({ e, change });
  }
  items.sort(
    (a, b) =>
      Number(!!delayed(a.e)) - Number(!!delayed(b.e)) ||
      (b.e.severity ?? -1) - (a.e.severity ?? -1) ||
      b.e.timestamp - a.e.timestamp,
  );
  return { items, added, revised, total: events.length, stale: events.filter(delayed).length };
}

// All columns share the same end time and bucket edges, including the endpoint.
// A report can intersect more than one zone. It counts once in each of them.
export function comparePlaces(rows, zones, time, hours) {
  const candidates = rows.filter((e) => incident(e) && recent(e, time, hours) && e.point);
  const start = time - hours * HOUR;
  return zones.map((zone) => {
    const events = candidates
      .filter((e) => near(zone.point, e, zone.radius))
      .sort((a, b) => b.timestamp - a.timestamp);
    const bars = Array(12).fill(0);
    for (const e of events) bars[Math.min(11, Math.floor((12 * (e.timestamp - start)) / (time - start)))]++;
    return {
      zone,
      events,
      bars,
      stale: events.filter(delayed).length,
      sources: new Set(
        events.flatMap((e) =>
          [e, ...(e.related || [])]
            .filter(
              (r) =>
                (!r.scope || r.scope === "public") &&
                Number.isFinite(r.timestamp) &&
                r.timestamp <= time &&
                r.timestamp >= start,
            )
            .map((r) => r.provider),
        ),
      ).size,
    };
  });
}

const identity = (e) => JSON.stringify([e.provider, e.id]);
function entry(e) {
  return {
    id: e.id,
    provider: e.provider,
    source: e.source,
    sourceUrl: safeSourceUrl(e.sourceUrl),
    title: e.title,
    timestamp: e.timestamp,
    dateOnly: e.dateOnly,
    severity: e.severity,
    stale: e.stale,
    resolved: e.resolved,
  };
}
// Only track observed revisions, never infer a resolution from a missing row.
export function incidentJournal() {
  const known = new Map();
  function capture(events, at) {
    for (const [id, history] of known) if (history.at(-1).at < at - 24 * HOUR) known.delete(id);
    for (const event of events) {
      if (!incident(event)) continue;
      for (const e of [event, ...(event.related || [])]) {
        if (!e.id || !e.provider || (e.scope && e.scope !== "public") || e.timestamp > at) continue;
        const id = identity(e),
          history = known.get(id) || [];
        const signature = JSON.stringify([
          e.title,
          e.timestamp,
          e.severity,
          e.resolved,
          e.expires,
          e.sourceUrl,
        ]);
        if (history.at(-1)?.signature === signature) continue;
        const prev = history.at(-1)?.item;
        const detail = !prev
          ? "First seen here"
          : e.resolved && !prev.resolved
            ? "Reported resolved"
            : prev.severity !== e.severity
              ? "Score " + (prev.severity ?? "unknown") + " → " + (e.severity ?? "unknown")
              : "Report revised";
        history.push({ signature, at, item: entry(e), detail });
        known.delete(id);
        known.set(id, history.filter((v) => at - v.at <= 24 * HOUR).slice(-16));
        if (known.size > 6000) known.delete(known.keys().next().value);
      }
    }
  }
  return { capture, read: (e) => known.get(identity(e)) || [] };
}
export function timeline(event, journal, until) {
  const items = [],
    seen = new Set();
  for (const e of [event, ...(event.related || [])]) {
    if ((e.scope && e.scope !== "public") || !e.id || seen.has(identity(e))) continue;
    seen.add(identity(e));
    const history = journal.read(e);
    if (history.length && history[0].at > until) continue;
    const versions = history.filter((v) => v.at <= until && until - v.at <= 24 * HOUR);
    const original = history[0]?.item || entry(e);
    if (original.timestamp == null || original.timestamp <= until)
      items.push({ ...original, at: original.timestamp, detail: "Source report", kind: "report" });
    for (const v of versions)
      items.push({ ...v.item, at: v.at, dateOnly: false, detail: v.detail, kind: "capture" });
  }
  return items.sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
}
