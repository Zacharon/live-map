import { osintEvent, HOUR } from "./index.js";
import { arc } from "./geography.js";
// Opt-in illustration or clearly labelled cold-start fallback. No source claims.
export function sample(now) {
  const rows = [];
  function add(category, title, point, fields = {}) {
    const event = osintEvent({
      category,
      title,
      provider: "sample",
      id: "sample-" + rows.length,
      sourceName: "Offline sample · synthetic",
      startedAt: now - (((rows.length * 1.37) % 23) + 0.05) * HOUR,
      longitude: point[0],
      latitude: point[1],
      ...fields,
    });
    rows.push({ ...event, scope: "sample", sourceStatus: "Synthetic" });
  }
  for (const [i, p] of [
    [-70, -27],
    [-96, 16],
    [-153, 58],
    [-65, 18],
    [-24, 64],
    [28, 38],
    [142, 36],
    [121, 14],
    [-79, -4],
    [-122, 40],
    [-177, -21],
  ].entries()) {
    add("earthquake", "M" + (4 + (i % 3) * 0.6).toFixed(1) + " · seismic report", p, {
      severity: i % 3 === 1 ? 78 : 51,
    });
  }
  for (const [i, p] of [
    [-74, 41],
    [-64, 46],
    [-49, 51],
    [-37, 52],
    [-20, 52],
    [-6, 51],
    [3, 48],
    [12, 43],
    [-89, 36],
    [-99, 31],
    [-107, 35],
    [-115, 40],
  ].entries()) {
    add("aircraft", "LM " + (204 + i), p, { heading: i < 6 ? 70 : 240, altitude: 1000 + i * 1200 });
  }
  for (const p of [
    [24, 60],
    [32, 30],
    [56, 26],
    [-79, 9],
    [43, 12],
    [120, 24],
  ])
    add("vessel", "Example vessel", p);
  add("storm", "Coastal weather warning", [-80, 30], {
    severity: 85,
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [-83, 31],
          [-80, 28],
          [-74, 30],
          [-75, 34],
          [-81, 35],
          [-83, 31],
        ],
      ],
    },
  });
  add("satellite", "Orbital example", [-40, 19]);
  rows.at(-1).track = arc([-108, -36], [31, 39]);
  return rows;
}
