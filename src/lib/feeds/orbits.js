import {
  twoline2satrec,
  propagate,
  gstime,
  eciToGeodetic,
  degreesLat,
  degreesLong,
} from "../../../vendor/satellite-js/satellite.es.js";
import { osintEvent, HOUR, coordinate } from "./index.js";
export function catalog(text) {
  const lines = text.trim().split(/\r?\n/);
  const result = [];
  const valid = (line) =>
    line.length === 69 &&
    Array.from(line.slice(0, 68)).reduce((n, c) => n + (c === "-" ? 1 : Number(c) || 0), 0) % 10 ===
      Number(line[68]);
  for (let i = 0; i + 2 < lines.length && result.length < 12000; i += 3) {
    const [name, a, b] = lines.slice(i, i + 3).map((l) => l.trim());
    if (
      !a.startsWith("1 ") ||
      !b.startsWith("2 ") ||
      a.slice(2, 7) !== b.slice(2, 7) ||
      !valid(a) ||
      !valid(b)
    )
      continue;
    try {
      const sat = twoline2satrec(a, b);
      const epoch = (sat.jdsatepoch - 2440587.5) * 86400000;
      if (!sat.error && Number.isFinite(epoch)) result.push({ sat, epoch, name });
    } catch {
      /* Discard malformed element sets. */
    }
  }
  return result;
}
export function orbits(sats, ms, chosen, source = "celestrak") {
  const events = [];
  // Catalog positions share one observation time and sidereal angle.
  const current = new Date(ms),
    angle = gstime(current);
  function position(sat, t) {
    const date = t === ms ? current : new Date(t);
    const state = propagate(sat, date);
    if (!state?.position) return null;
    const geo = eciToGeodetic(state.position, t === ms ? angle : gstime(date));
    return [degreesLong(geo.longitude), degreesLat(geo.latitude), geo.height * 1000];
  }
  for (const { sat, epoch, name } of sats) {
    if (Math.abs(epoch - ms) > 30 * 24 * HOUR) continue;
    try {
      const p = position(sat, ms);
      if (!coordinate(p)) continue;
      const id = "orbit-" + sat.satnum;
      const e = osintEvent({
        id,
        objectType: "satellite",
        displayName: name,
        providerId: source,
        sourceName: source === "satnogs" ? "SatNOGS DB · SGP4 estimate" : "CelesTrak · SGP4 estimate",
        sourceUrl:
          source === "satnogs"
            ? "https://db.satnogs.org/api/tle/?norad_cat_id=" + sat.satnum
            : "https://celestrak.org/NORAD/elements/",
        longitude: p[0],
        latitude: p[1],
        altitude: p[2],
        observedAt: ms,
        stale: Math.abs(epoch - ms) > 3 * 24 * HOUR,
      });
      e.sourceStatus = "Estimated · elements " + new Date(epoch).toISOString().slice(0, 10);
      if (id === chosen || !events.length)
        e.track = Array.from({ length: 91 }, (_, i) => position(sat, ms + (i - 45) * 60000)).filter(
          coordinate,
        );
      events.push(e);
    } catch {
      /* Invalid propagation is not a zero position. */
    }
  }
  return events;
}
