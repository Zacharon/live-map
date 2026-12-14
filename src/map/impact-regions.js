import { RAD, wrap } from "../lib/feeds/geography.js";
import { loadCities } from "../lib/feeds/watch.js";

export function regionalDetail(refresh) {
  let water,
    places,
    started = false;
  return function draw(ctx, view, project, labels, max) {
    const { zoom, w, h, r, flat, lat, lon } = view;
    if (zoom < 3) return;
    if (!started) {
      started = true;
      loadCities().then((rows) => {
        places = rows;
        refresh();
      });
      fetch("/vendor/natural-earth/waterlines.json")
        .then((response) => response.json())
        .then((rows) => {
          water = rows;
          refresh();
        })
        .catch(() => {
          /* Retain the bundled base map. */
        });
    }
    const x = lon / RAD,
      y = lat / RAD;
    const angle = flat
      ? (Math.hypot(w, h) * 45) / r
      : Math.asin(Math.min(1, Math.hypot(w, h) / (2 * r))) / RAD;
    const dx = Math.abs(y) + angle >= 90 ? 180 : Math.min(180, angle / Math.cos((Math.abs(y) + angle) * RAD));
    if (water) {
      ctx.save();
      ctx.globalCompositeOperation = "destination-over";
      if (flat) ctx.globalCompositeOperation = "source-over";
      for (const kind of [0, 1]) {
        ctx.beginPath();
        for (const [west, east, south, north, k, line] of water) {
          if (
            k !== kind ||
            south > y + angle ||
            north < y - angle ||
            Math.abs(wrap((west + east) / 2 - x)) > dx + (east - west) / 2
          )
            continue;
          let last;
          for (const p of line) {
            const pixel = project(p);
            if (pixel) ctx[last && Math.abs(last[0] - pixel[0]) < r ? "lineTo" : "moveTo"](...pixel);
            last = pixel;
          }
        }
        ctx.lineWidth = kind ? 1 : 1.2;
        ctx.strokeStyle = kind ? "#509cba94" : "#86c6daaa";
        ctx.stroke();
      }
      ctx.restore();
    }
    // Place labels yield to all incident callouts and never participate in picking.
    if (!places) return;
    ctx.save();
    ctx.font = "600 12px system-ui";
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#102638";
    ctx.fillStyle = "#d1e4ef";
    const rects = [...labels];
    for (const place of places) {
      if (rects.length >= max) break;
      if (Math.abs(place.point[1] - y) > angle || Math.abs(wrap(place.point[0] - x)) > dx) continue;
      const p = project(place.point);
      if (!p) continue;
      const l = p[0] + 5,
        t = p[1] - 12,
        width = ctx.measureText(place.label).width + 12;
      if (
        l < 10 ||
        l + width > w - 12 ||
        t < 59 ||
        t > h - 45 ||
        (l + width > w - 64 && t > h - 174) ||
        rects.some((a) => l < a.l + a.width + 20 && l + width + 20 > a.l && Math.abs(t - a.t) < 37)
      )
        continue;
      rects.push({ l, t, width });
      ctx.strokeText(place.label, l, t + 15);
      ctx.fillText(place.label, l, t + 15);
      ctx.fillRect(p[0] - 1, p[1] - 1, 3, 3);
    }
    ctx.restore();
  };
}
