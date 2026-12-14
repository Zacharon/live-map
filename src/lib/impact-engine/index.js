import { AIRPORTS } from "../../data/airports.js";
import { CHOKEPOINT_BY_ID } from "../../data/strategic-chokepoints.js";
import { coordinate, polygons, osintEvent, HOUR } from "../feeds/index.js";
import { arc, distance, wrap, RAD } from "../feeds/geography.js";

export const airports = new Map(AIRPORTS.map((a) => [a.iata, [a.longitude, a.latitude]]));
export const passages = [
  "strait-of-hormuz",
  "suez-canal",
  "bab-el-mandeb",
  "panama-canal",
  "taiwan-strait",
].map((key) => {
  const item = CHOKEPOINT_BY_ID.get(key);
  return {
    id: key,
    title: item.name,
    point: [item.center.lon, item.center.lat],
    radius: 60,
    category: "passage",
    source: "Live Map · approximate reference",
    sourceUrl: item.sourceLinks[0]?.url,
    sourceStatus: "Reference only",
    scope: "reference",
  };
});
function check(ok, message = "Invalid profile entry.") {
  if (!ok) throw Error(message);
}
function text(v, max = 80) {
  check(
    typeof v === "string" && v.trim() && v.length <= max && Array.from(v).every((c) => c.charCodeAt(0) >= 32),
    "Enter a short label.",
  );
  return v.trim();
}
function instant(value) {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string" && /(Z|[+-]\d\d:\d\d)$/.test(value)
        ? Date.parse(value)
        : NaN;
  check(Number.isFinite(new Date(n).getTime()), "Include the time and UTC offset.");
  return n;
}
function list(rows, parse) {
  check(Array.isArray(rows) && rows.length <= 60, "Use up to 60 entries per section.");
  return rows.map(parse);
}
export function profile(input = {}) {
  check(
    input &&
      typeof input === "object" &&
      !Array.isArray(input) &&
      Object.keys(input).every((k) =>
        ["zones", "flights", "dependencies", "notices", "lookahead"].includes(k),
      ),
    "Unsupported profile fields.",
  );
  const lookahead = input.lookahead ?? 72;
  check(
    Number.isInteger(lookahead) && lookahead >= 1 && lookahead <= 168,
    "Choose a window from 1 to 168 hours.",
  );
  return {
    lookahead,
    zones: list(input.zones ?? [], (z) => {
      check(
        coordinate(z.point) && Number.isFinite(z.radius) && z.radius > 0 && z.radius <= 1000,
        "Check coordinates and radius (up to 1000 km).",
      );
      return { name: text(z.name), point: z.point.slice(0, 2), radius: z.radius };
    }),
    flights: list(input.flights ?? [], (f) => {
      const from = text(f.from, 3).toUpperCase(),
        to = text(f.to, 3).toUpperCase();
      const start = instant(f.start),
        end = instant(f.end);
      check(
        /^[A-Z]{3}$/.test(from) &&
          /^[A-Z]{3}$/.test(to) &&
          from !== to &&
          end > start &&
          end - start <= 48 * HOUR,
        "Check the airport codes and flight window.",
      );
      return { name: text(f.name), from, to, start, end };
    }),
    dependencies: list(input.dependencies ?? [], (d) => ({ name: text(d.name), entity: text(d.entity) })),
    notices: list(input.notices ?? [], (n) => {
      check(n.severity == null || (Number.isFinite(n.severity) && n.severity >= 0 && n.severity <= 100));
      return {
        title: text(n.title, 160),
        entity: text(n.entity),
        at: instant(n.at),
        severity: n.severity ?? null,
      };
    }),
  };
}

export function calendar(content) {
  check(typeof content === "string" && content.length <= 256000, "Calendar is too large.");
  const flights = [];
  for (const block of content.replace(/\r?\n[ \t]/g, "").matchAll(/BEGIN:VEVENT([\s\S]*?)END:VEVENT/g)) {
    const fields = Object.fromEntries(
      block[1]
        .trim()
        .split(/\r?\n/)
        .map((line) => [line.split(":")[0], line.slice(line.indexOf(":") + 1)]),
    );
    if (fields.STATUS === "CANCELLED") continue;
    const codes = fields.SUMMARY?.match(
      /\b([A-Z0-9]{2,3}\s?\d{1,4})\s+([A-Z]{3})\s*(?:-|→|to|–|>)\s*([A-Z]{3})\b/i,
    );
    if (!codes) continue;
    check(!fields.RRULE, "Import individual flights without recurrence.");
    const iso = (s) => {
      check(/^\d{8}T\d{6}Z$/.test(s), "Use UTC calendar flight times with start and end.");
      return s.replace(/(....)(..)(..)T(..)(..)(..)Z/, "$1-$2-$3T$4:$5:$6Z");
    };
    flights.push({
      name: codes[1],
      from: codes[2],
      to: codes[3],
      start: iso(fields.DTSTART),
      end: iso(fields.DTEND),
    });
  }
  check(flights.length, "No flights found. Use a summary like AA123 JFK-LAX and UTC times.");
  return profile({ flights });
}

function inRing([x, y], ring) {
  let inside = false;
  for (let i = 1; i < ring.length; i++) {
    const [x1, y1] = ring[i - 1],
      [x2, y2] = ring[i];
    if (y1 > y === y2 > y) continue;
    const a = wrap(x1 - x),
      b = wrap(x2 - x);
    if (Math.abs(a - b) > 180) continue;
    if (a + ((b - a) * (y - y1)) / (y2 - y1) > 0) inside = !inside;
  }
  return inside;
}
function bearing([x, y], [a, b]) {
  const dx = (a - x) * RAD;
  return Math.atan2(
    Math.sin(dx) * Math.cos(b * RAD),
    Math.cos(y * RAD) * Math.sin(b * RAD) - Math.sin(y * RAD) * Math.cos(b * RAD) * Math.cos(dx),
  );
}
function segment(p, a, b) {
  const angle = distance(a, p) / 6371,
    diff = bearing(a, p) - bearing(a, b);
  const along = 6371 * Math.atan2(Math.sin(angle) * Math.cos(diff), Math.cos(angle));
  if (along <= 0 || along >= distance(a, b)) return Math.min(distance(p, a), distance(p, b));
  return Math.abs(6371 * Math.asin(Math.sin(angle) * Math.sin(diff)));
}
export function near(p, e, radius) {
  if (!e.point) return false;
  if (e.geometry?.type === "Point") return distance(p, e.point) <= radius;
  return polygons(e.geometry).some(
    (part) =>
      (inRing(p, part[0]) && !part.slice(1).some((r) => inRing(p, r))) ||
      part.some((r) => r.some((b, i) => i && segment(p, r[i - 1], b) <= radius)),
  );
}
const words = (s) =>
  " " +
  s
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim() +
  " ";
const aliases = { aws: ["amazon web services"], gcp: ["google cloud"], azure: ["microsoft azure"] };
function mentions(e, name) {
  const key = words(name).trim();
  if (!key) return false;
  const names = [key, ...(Object.hasOwn(aliases, key) ? aliases[key] : [])];
  return names.some(
    (n) =>
      e.entities.some((entity) => words(entity) === words(n)) ||
      (n.length >= 3 && words(e.title).includes(words(n))),
  );
}
export function match(input, reports, now) {
  const p = profile(input),
    hits = [];
  const flights = p.flights.filter((f) => f.end >= now && f.start <= now + p.lookahead * HOUR);
  const routes = new Map();
  for (const flight of flights) {
    const a = airports.get(flight.from),
      b = airports.get(flight.to);
    if (a && b) routes.set(flight, { coords: arc(a, b), samples: arc(a, b, Math.ceil(distance(a, b) / 20)) });
  }
  const notices = p.notices.map((n, i) => ({
    ...osintEvent({
      id: "private-" + i,
      provider: "private",
      sourceName: "Private notice",
      category: "notice",
      title: n.title,
      entities: [n.entity],
      startedAt: n.at,
      severity: n.severity,
    }),
    scope: "private",
  }));
  for (const e of [...reports, ...notices]) {
    if (
      e.timestamp == null ||
      e.timestamp > now ||
      e.timestamp < now - 24 * HOUR ||
      e.resolved ||
      (e.expires != null && e.expires <= now)
    )
      continue;
    const add = (kind, asset, reason, coords) => hits.push({ event: e, kind, asset, reason, coords });
    if (["earthquake", "storm", "wildfire", "flood", "airspace", "weather", "volcano"].includes(e.category)) {
      for (const z of p.zones)
        if (near(z.point, e, z.radius))
          add("zone", z, "Inside your " + z.radius + " km watch area. Check local advisories.", [
            e.point,
            z.point,
          ]);
      for (const f of flights) {
        const a = airports.get(f.from),
          b = airports.get(f.to);
        if (e.expires != null && e.expires < f.start) continue;
        const code = [f.from, f.to].find(
          (c) =>
            e.rawSummary.airport === c ||
            e.entities.includes(c) ||
            (airports.has(c) && near(airports.get(c), e, 40)),
        );
        if (code === f.to && e.expires != null && e.expires < f.end) continue;
        if (code === f.from && f.start < now) continue;
        const route = routes.get(f);
        // Sample the geodesic every 20 km for polygons. Test point reports
        // against the continuous great-circle segment.
        const corridor =
          !code &&
          route &&
          e.point &&
          (e.geometry.type === "Point"
            ? segment(e.point, a, b) <= 40
            : route.samples.some((q) => near(q, e, 40)));
        if (code || corridor)
          add(
            "flight",
            f,
            (code ? code + " airport" : "Approximate flight corridor") +
              " · possible delay. Check the carrier for your flight.",
            route?.coords,
          );
      }
    }
    for (const d of p.dependencies)
      if (mentions(e, d.entity)) {
        const evidence =
          e.provider === "cisa-kev"
            ? "Technology advisory. No evidence of an account incident."
            : e.provider === "private"
              ? "Imported notice. Verify with your provider."
              : e.scope === "simulation"
                ? "Simulated dependency exposure only."
                : ["statuspage", "aws", "azure", "gcp"].includes(e.provider)
                  ? "Vendor status report. Your individual service may differ."
                  : "Name mentioned. No account impact verified.";
        add("asset", d, evidence);
      }
  }
  return hits.sort(
    (a, b) =>
      (b.event.severity ?? -1) - (a.event.severity ?? -1) ||
      (a.asset.start ?? now) - (b.asset.start ?? now) ||
      b.event.timestamp - a.event.timestamp,
  );
}

export function scenario(name, now) {
  const base = now - 20 * 60000,
    events = [];
  const emit = (title, category, severity, fields = {}) => {
    const e = osintEvent({
      provider: "simulation",
      sourceName: "Simulation · synthetic evidence",
      id: "sim-" + name + "-" + events.length,
      title,
      category,
      severity,
      startedAt: base + events.length * 10 * 60000,
      ...fields,
    });
    events.push({ ...e, scope: "simulation", sourceStatus: "Simulated" });
  };
  let data;
  if (name === "jfk") {
    data = { flights: [{ name: "LM 204", from: "JFK", to: "LAX", start: now + HOUR, end: now + 7 * HOUR }] };
    emit("Severe convective weather at JFK", "storm", 82, {
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [-74.6, 40.2],
            [-73.9, 39.9],
            [-72.8, 40.6],
            [-73.4, 41.3],
            [-74.6, 40.2],
          ],
        ],
      },
    });
    emit("FAA ground stop at JFK", "airspace", 94, {
      geometry: { type: "Point", coordinates: airports.get("JFK") },
      expires: now + 2 * HOUR,
      metadata: { airport: "JFK", window: "Two-hour stop · departure falls inside window" },
    });
  } else if (name === "principal") {
    data = { dependencies: [{ name: "Retirement · 401(k)", entity: "Principal" }] };
    emit("Principal reports a service incident", "cyber", 70, { entities: ["Principal"] });
    emit("Principal · temporary account freeze", "cyber", 96, {
      entities: ["Principal"],
      metadata: { window: "Simulated restriction · recovery time unknown" },
    });
  } else if (name === "quake") {
    data = { zones: [{ name: "Family home", point: [-122.42, 37.77], radius: 50 }] };
    emit("M6.4 earthquake near family home", "earthquake", 89, {
      longitude: -122.27,
      latitude: 37.81,
      metadata: { magnitude: 6.4 },
    });
    emit("Utility outage watch · no outage confirmed", "earthquake", 60, {
      longitude: -122.42,
      latitude: 37.77,
    });
  } else if (name === "hormuz") {
    data = { dependencies: [{ name: "Energy & shipping watchlist", entity: "Strait of Hormuz" }] };
    emit("Strait of Hormuz · transit disruption", "maritime", 84, {
      entities: ["Strait of Hormuz"],
      geometry: { type: "Point", coordinates: passages[0].point },
    });
  } else throw Error("Unknown simulation");
  return { profile: profile(data), events };
}
