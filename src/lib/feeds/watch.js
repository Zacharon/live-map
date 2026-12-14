import { buildGlobalSearchResults } from "../../search/global-search.js";
import {
  buildChangeStatusMap,
  buildSnapshotFromEvents,
  computeChangeSummary,
} from "../../events/change-awareness.js";
import { distance } from "./geography.js";

const fold = (value) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
let cityIndex = [],
  cityRead;
export function loadCities() {
  return (cityRead ??= fetch("/vendor/natural-earth/places.json")
    .then((r) => r.json())
    .then((rows) => {
      cityIndex = rows.map(([x, y, label, country]) => ({
        label,
        key: fold(label),
        description: country,
        point: [x, y],
        zoom: 15,
      }));
      return cityIndex;
    })
    .catch(() => []));
}
export function findPlaces(query) {
  const q = fold(query.trim());
  if (q.length < 2) return [];
  const matches = buildGlobalSearchResults(query).flatMap(({ label, description, payload: p }) => {
    const point = [p.lon ?? p.longitude, p.lat ?? p.latitude];
    return point.every(Number.isFinite)
      ? [
          {
            label,
            description,
            point,
            zoom: p.action === "country" ? 3.4 : p.action === "chokepoint" ? 10 : 24,
            key: fold(label),
          },
        ]
      : [];
  });
  const cities = cityIndex.filter((c) => c.key.includes(q));
  const rank = (p) =>
    p.key === q || fold(p.description || "").split(" / ")[0] === q ? 0 : p.key.startsWith(q) ? 1 : 2;
  return matches
    .concat(cities)
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, 5);
}

// Watch's revision contract, scoped to public reports loaded in this tab.
// A changing satellite clock, aircraft heading or stale flag is not a new incident.
const key = (e) => JSON.stringify([e.provider, e.id]);
function signatures(reports, identify, at = Date.now()) {
  return reports
    .filter((e) => e.scope === "public" && !["satellite", "aircraft", "vessel"].includes(e.category))
    .map((e) => ({
      ...e,
      id: identify(key(e)),
      occurredAt: e.timestamp,
      lon: e.point?.[0],
      lat: e.point?.[1],
      summary: JSON.stringify([
        e.resolved,
        e.expires,
        e.geometry,
        e.rawSummary,
        e.related
          ?.filter(
            (r) => (!r.scope || r.scope === "public") && Number.isFinite(r.timestamp) && r.timestamp <= at,
          )
          .map((r) => JSON.stringify([key(r), r.title, r.timestamp, r.severity, r.resolved, r.sourceUrl]))
          .sort(),
      ]),
    }));
}
export function watchChanges(initial = null, identify = (id) => id) {
  const snapshot = (reports, at) => buildSnapshotFromEvents(signatures(reports, identify, at), [], at);
  let baseline = initial,
    previous = null,
    statuses = new Map();
  return {
    snapshot,
    mark(reports) {
      baseline = snapshot(reports);
      previous = null;
    },
    compare(reports) {
      if (baseline && previous !== reports) {
        previous = reports;
        statuses = buildChangeStatusMap(computeChangeSummary(signatures(reports, identify), baseline));
      }
      return { at: baseline?.savedAt, change: (e) => statuses.get(identify(key(e))) };
    },
  };
}
export function orderFeed(events, order, center) {
  if (order === "time")
    return [...events].sort((a, b) => (b.timestamp ?? -Infinity) - (a.timestamp ?? -Infinity));
  if (order !== "distance") return events;
  const ranges = new Map(events.map((e) => [e, e.point ? distance(center, e.point) : Infinity]));
  return [...events].sort((a, b) => ranges.get(a) - ranges.get(b));
}
