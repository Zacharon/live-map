import { adaptiveQuality } from "./impact-quality.js";
import { paintGrid, unproject } from "../lib/feeds/coverage.js";
import { regionalDetail } from "./impact-regions.js";
import { projectPoint } from "../lib/feeds/viewport.js";
import { gpu } from "./impact-gpu.js";
import { borderLines } from "./globe-style.js";
import { RAD, wrap, circle } from "../lib/feeds/geography.js";
import { polygons } from "../lib/feeds/index.js";

const cyan = "#56e3ff",
  red = "#ff5268",
  amber = "#ffb850";
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
function color(e) {
  if (e.hit) return red;
  if (e.category === "aircraft")
    return e.altitude == null
      ? "#b6c4cc"
      : e.altitude < 3000
        ? "#61f7c4"
        : e.altitude < 8500
          ? cyan
          : "#bcadff";
  if (e.category === "satellite") return cyan;
  if (e.category === "vessel" || e.category === "passage") return "#4ee1c1";
  return e.severity == null ? "#b5c5d5" : e.severity >= 75 ? "#ff784e" : amber;
}

async function geography(texture, changed) {
  const c = texture.getContext("2d", { willReadFrequently: true });
  c.fillStyle = "#10263a";
  c.fillRect(0, 0, 2048, 1024);
  changed();
  const tiles = await Promise.all(
    Array.from({ length: 32 }, async (_, i) => {
      const img = new Image();
      img.src =
        "/vendor/cesium/Assets/Textures/NaturalEarthII/2/" + (i % 8) + "/" + (3 - Math.floor(i / 8)) + ".jpg";
      await img.decode();
      return img;
    }),
  );
  tiles.forEach((tile, i) => c.drawImage(tile, (i % 8) * 256, Math.floor(i / 8) * 256));
  const pixels = c.getImageData(0, 0, 2048, 1024),
    d = pixels.data;
  for (let i = 0; i < d.length; i += 4) {
    const sea = d[i + 2] - d[i] > 12 && d[i + 2] > d[i + 1];
    const l = (d[i] + d[i + 1] + d[i + 2]) / 765;
    d[i] = sea ? 5 + 12 * l : 17 + 42 * l;
    d[i + 1] = sea ? 16 + 23 * l : 43 + 63 * l;
    d[i + 2] = sea ? 32 + 34 * l : 57 + 66 * l;
  }
  c.putImageData(pixels, 0, 0);
  c.strokeStyle = "#7dc3de32";
  c.lineWidth = 1;
  c.beginPath();
  for (let i = 0; i <= 24; i++) {
    const x = (i * 2048) / 24;
    c.moveTo(x, 0);
    c.lineTo(x, 1024);
    c.moveTo(0, x);
    c.lineTo(2048, x);
  }
  c.stroke();
  changed();
  const borders = await fetch("/vendor/natural-earth/ne_110m_admin_0_boundary_lines_land.json").then((r) =>
    r.json(),
  );
  c.beginPath();
  for (const line of borderLines(borders)) {
    line.forEach(([x, y], i) =>
      c[i ? "lineTo" : "moveTo"](((x + 180) * 2048) / 360, ((90 - y) * 1024) / 180),
    );
  }
  c.strokeStyle = "#9ad8ef88";
  c.stroke();
  changed();
}

export function scene(canvas, overlay, select, report, changed = () => {}) {
  let gl;
  try {
    gl = gpu(canvas);
  } catch {
    gl = null;
  }
  const terrain = document.getElementById("terrain"),
    background = terrain.getContext("2d");
  let earthKey = "",
    textureRevision = 0;
  const ctx = overlay.getContext("2d");
  const texture = document.createElement("canvas");
  texture.width = 2048;
  texture.height = 1024;
  let flat = !gl,
    power = "auto",
    zoom = 1,
    lon = -46 * RAD,
    lat = 23 * RAD,
    view;
  let coverage,
    gridTexture,
    pickCell,
    probe,
    compareZones = [],
    footprint;
  let rows = [],
    paths = [],
    points = [],
    labels = [],
    selected,
    dirty = true,
    clockTime = Date.now(),
    transition,
    bench = 0,
    uploadedBenchmark = 0;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const pointers = new Map();
  const sizes = () => ({ w: overlay.clientWidth, h: overlay.clientHeight });
  const qualityControl = adaptiveQuality();
  const tier = () => (power === "auto" ? qualityControl.tier : 0);
  const low = () =>
    power === "low" || (power === "auto" && (innerWidth < 800 || reduce.matches || tier() === 2));
  let cameraTimer,
    moving = false,
    animate = false;
  let backgroundPasses = 0,
    retainedPasses = 0;
  // Coalesce bursts of pointer input. The full resolution HUD is shared
  // between motion and rest, only the transient GL surface changes size.
  function resize() {
    const { w, h } = sizes();
    const quality = low()
      ? tier() === 2
        ? 0.62
        : 0.72
      : tier() === 1
        ? 0.84
        : Math.min(1.4, devicePixelRatio);
    const dpr = moving
      ? Math.min(quality, low() ? (tier() === 2 ? 0.46 : 0.52) : tier() === 1 ? 0.58 : 0.68)
      : quality;
    for (const el of [canvas, terrain, overlay]) {
      const ratio =
        el === overlay ? Math.max(1, Math.min(1.4, devicePixelRatio)) : el === terrain ? quality : dpr;
      if (el.width !== Math.round(w * ratio) || el.height !== Math.round(h * ratio)) {
        el.width = Math.round(w * ratio);
        el.height = Math.round(h * ratio);
        if (el !== overlay) earthKey = "";
      }
    }
    const hud = Math.max(1, Math.min(1.4, devicePixelRatio));
    ctx.setTransform(hud, 0, 0, hud, 0, 0);
    view = { w, h, dpr, lat, lon, zoom, flat, moving, bottom: h, r: Math.min(w, h) * 0.445 * zoom };
    dirty = true;
    clearTimeout(cameraTimer);
    cameraTimer = setTimeout(settle, 115);
  }
  function settle() {
    if (transition) return;
    if (moving) {
      moving = false;
      resize();
      clearTimeout(cameraTimer);
    }
    changed();
  }
  function move() {
    if (!moving && !flat && !reduce.matches) {
      moving = true;
      resize();
    } else {
      view.lon = lon;
      view.lat = lat;
      view.zoom = zoom;
      view.r = Math.min(view.w, view.h) * 0.445 * zoom;
      dirty = true;
      clearTimeout(cameraTimer);
      cameraTimer = setTimeout(settle, 115);
    }
  }
  new ResizeObserver(resize).observe(overlay);
  resize();
  geography(texture, () => {
    gl?.texture(texture);
    textureRevision++;
    dirty = true;
  }).catch(() => report("Local terrain unavailable"));
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    gl = null;
    moving = false;
    flat = true;
    resize();
    report("2D fallback");
  });
  const project = (p) => projectPoint(p, view);
  function line(coords, stroke, width = 1.4, fill = false) {
    ctx.beginPath();
    let last,
      whole = true;
    for (const p of coords) {
      const xy = project(p);
      if (!xy) {
        whole = false;
        last = null;
        continue;
      }
      if (last && Math.abs(last[0] - xy[0]) < view.r) ctx.lineTo(...xy);
      else {
        if (last) whole = false;
        ctx.moveTo(...xy);
      }
      last = xy;
    }
    if (fill && whole) {
      ctx.fillStyle = stroke + "26";
      ctx.fill("evenodd");
    }
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke();
  }
  const regions = regionalDetail(() => {
    dirty = true;
  });
  function rebuild() {
    dirty = false;
    const { w, h, r } = view;
    ctx.clearRect(0, 0, w, h);
    canvas.hidden = flat;
    view.direct = moving;
    terrain.hidden = flat || moving;
    animate = Boolean(bench);
    if (flat) {
      ctx.imageSmoothingEnabled = true;
      for (const image of coverage ? [texture, gridTexture] : [texture]) {
        ctx.imageSmoothingEnabled = image === texture;
        for (const i of [-1, 0, 1])
          ctx.drawImage(
            image,
            w / 2 - (2 + lon / RAD / 90 + 4 * i) * r,
            h / 2 - (1 - lat / RAD / 90) * r,
            4 * r,
            2 * r,
          );
      }
    }
    if (coverage && footprint) {
      const [s, west, n, e] = footprint.bounds;
      const span = wrap(e - west);
      const edge = Array.from({ length: 17 }, (_, i) => [wrap(west + (i * span) / 16), s]);
      ctx.setLineDash([5, 4]);
      line(
        [
          ...edge,
          ...edge
            .slice()
            .reverse()
            .map(([x]) => [x, n]),
          edge[0],
        ],
        footprint.ok ? "#acd9ff" : "#eba951",
        1.5,
      );
      ctx.setLineDash([]);
    }
    if (coverage && probe) {
      const pin = project(probe);
      if (pin) {
        ctx.strokeStyle = "#0a1725";
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(...pin, 8, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
    for (const [i, zone] of compareZones.entries()) {
      const zoneColor = ["#7de5f3", "#f6ca80", "#c9a3ff"][i];
      line(circle(zone.point, zone.radius), zoneColor, 2, true);
      const xy = project(zone.point);
      if (xy) {
        ctx.beginPath();
        ctx.arc(...xy, 4, 0, Math.PI * 2);
        ctx.fillStyle = zoneColor;
        ctx.fill();
      }
    }
    for (const path of paths) {
      ctx.shadowBlur = path.hit ? 8 : 0;
      ctx.shadowColor = red;
      line(path.coords, path.hit ? red : cyan, path.hit ? 2.5 : 1.25);
    }
    ctx.shadowBlur = 0;
    points = [];
    labels = [];
    const bins = new Map(),
      instances = [];
    for (const e of coverage ? [] : rows) {
      if (!e.point) continue;
      const xy = project(e.point);
      const visible = xy && xy[0] >= -12 && xy[0] <= w + 12 && xy[1] >= -12 && xy[1] <= h + 12;
      if (!visible && !e.track && !e.radius && !e.geometry?.type?.includes("Polygon")) continue;
      const c = color(e);
      for (const polygon of polygons(e.geometry))
        for (const ring of polygon) line(ring, c, 1.4, polygon.length === 1);
      if (e.track) line(e.track, c + "b0");
      if (e.rawSummary?.intensity != null && e.category === "earthquake") {
        if (visible) {
          ctx.beginPath();
          ctx.arc(xy[0], xy[1], 6 + e.rawSummary.intensity, 0, Math.PI * 2);
          ctx.strokeStyle = c;
          ctx.stroke();
        }
      }
      if (e.radius) line(circle(e.point, e.radius), c, 1.8, true);
      if (!visible) continue;
      const priority =
        e.id === selected
          ? 600
          : e.hit
            ? e.id.startsWith("airport-")
              ? 520
              : 500
            : e.category === "passage"
              ? 110
              : (e.severity ?? 0);
      const key =
        e.hit || e.id === selected || zoom > 4
          ? e.id
          : [e.category, Math.floor(xy[0] / 17), Math.floor(xy[1] / 17)].join(":");
      const old = bins.get(key);
      if (old && old.priority >= priority) {
        old.count++;
        continue;
      }
      bins.set(key, { e, c, xy, priority, count: (old?.count || 0) + 1 });
    }
    points = [...bins.values()].sort((a, b) => b.priority - a.priority);
    const impact = rows.some((e) => e.hit);
    const max = impact ? (w < 560 ? 3 : 6) : w < 560 ? 5 : 10;
    const repeats = new Map();
    for (const {
      xy: [x, y],
      e,
      c,
      count,
      priority,
    } of points) {
      const kind =
        e.hit || e.id === selected
          ? 3
          : e.category === "aircraft"
            ? 1
            : ["passage", "vessel", "satellite"].includes(e.category)
              ? 2
              : 0;
      if (kind === 0 || kind === 3) animate = true;
      const dim = e.category === "satellite" && points.length > 300 && kind !== 3 ? 0.62 : 1;
      const rgb = parseInt(c.slice(1), 16),
        channelScale = dim / 255;
      instances.push(
        e.point[0] * RAD,
        e.point[1] * RAD,
        (e.heading || 0) * RAD,
        0,
        (rgb >> 16) * channelScale,
        ((rgb >> 8) & 255) * channelScale,
        (rgb & 255) * channelScale,
        kind,
      );
      if (flat) {
        ctx.beginPath();
        ctx.arc(x, y, kind === 3 ? 8 : 3, 0, Math.PI * 2);
        ctx.fillStyle = c;
        ctx.fill();
      }
      if (labels.length >= max || (impact && !e.hit && e.id !== selected)) continue;
      if ((repeats.get(e.category) || 0) >= 2 && !e.hit && e.id !== selected) continue;
      if (priority < 62 && zoom < 2 && !["satellite", "aircraft"].includes(e.category)) continue;
      const name = e.label || e.title;
      const cap = w < 560 ? 17 : 24;
      const txt =
        (name.length > cap ? name.slice(0, cap - 1) + "..." : name) + (count > 1 ? " +" + (count - 1) : "");
      ctx.font = "600 11px system-ui";
      const width = ctx.measureText(txt).width + 16;
      const l = x + 14 + width > w - 10 ? x - width - 14 : x + 14,
        t = y - 12;
      if (
        l < 6 ||
        t < (impact ? 88 : 52) ||
        t > h - 50 ||
        (l + width > w - 64 && t > h - 174) ||
        labels.some((a) => l < a.l + a.width + 6 && l + width + 6 > a.l && Math.abs(t - a.t) < 30)
      )
        continue;
      repeats.set(e.category, (repeats.get(e.category) || 0) + 1);
      labels.push({ e, l, t, width });
      ctx.fillStyle = "#081726e8";
      ctx.strokeStyle = c + "82";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(l, t, width, 23, 5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = c;
      ctx.fillText(txt, l + 8, t + 15);
    }
    regions(ctx, view, project, labels, max);
    if (bench) {
      if (bench === uploadedBenchmark) return;
      uploadedBenchmark = bench;
      instances.length = 0;
      for (let i = 0; i < bench; i++)
        instances.push(i * 2.4, Math.asin((2 * i) / bench - 1), i, 0.025 + (i % 10) * 0.001, 0.2, 0.78, 1, 1);
    }
    gl?.upload(new Float32Array(instances));
    overlay.dataset.instances = String(instances.length / 8);
  }
  let nextFrame = 0,
    last = -100,
    frames = [];
  let raf;
  document.addEventListener("visibilitychange", () => {
    last = -100;
    qualityControl.sample(performance.now(), false);
    cancelAnimationFrame(raf);
    if (!document.hidden) raf = requestAnimationFrame(draw);
  });
  function draw(now) {
    if (document.hidden) return;
    raf = requestAnimationFrame(draw);
    if (!view.w || !view.h) return;
    if (
      power === "auto" &&
      !flat &&
      !reduce.matches &&
      qualityControl.sample(now, !!transition || moving || animate)
    ) {
      resize();
    }
    if (transition) {
      const t = clamp((now - transition.start) / 620, 0, 1);
      const f = 1 - (1 - t) ** 3;
      lon = transition.lon + transition.dx * f;
      lat = transition.lat + transition.dy * f;
      zoom = transition.zoom + transition.dz * f;
      if (t === 1) transition = null;
      move();
    }
    if (!dirty && (!animate || flat || (reduce.matches && !bench) || now < nextFrame - 1)) return;
    if (last > 0 && now > last) {
      frames.push(now - last);
      if (frames.length > 240) frames.shift();
    }
    // Keep the cadence independent of missed display ticks. Never catch up in a burst.
    const interval = low() ? 1000 / 32 : power === "full" ? 0 : 1000 / 60;
    nextFrame = Math.max(nextFrame + interval, now + interval * 0.45);
    last = now;
    if (dirty) rebuild();
    if (!flat) {
      const key = [
        view.w,
        view.h,
        lon,
        lat,
        view.r,
        view.dpr,
        textureRevision,
        Math.floor(clockTime / 60000),
      ].join("/");
      const retain = !moving && earthKey !== key;
      if (view.direct || retain) backgroundPasses++;
      if (retain) {
        retainedPasses++;
      }
      gl.draw(view, reduce.matches && !bench ? 0.7 : now / 1000, clockTime, retain ? background : null);
      earthKey = moving ? "" : key;
    }
  }
  raf = requestAnimationFrame(draw);
  function focus([x, y], z = 2) {
    if (reduce.matches) {
      lon = x * RAD;
      lat = y * RAD;
      zoom = z;
      resize();
      return;
    }
    transition = {
      lon,
      lat,
      zoom,
      start: performance.now(),
      dx: wrap(x - lon / RAD) * RAD,
      dy: y * RAD - lat,
      dz: z - zoom,
    };
  }
  function scale(f) {
    transition = null;
    zoom = clamp(zoom * f, 0.76, 80);
    move();
  }
  overlay.onwheel = (e) => {
    e.preventDefault();
    scale(Math.exp(-e.deltaY * 0.001));
  };
  let dragged = false;
  const pinch = () =>
    Math.hypot(
      ...["clientX", "clientY"].map((k) => [...pointers.values()][0][k] - [...pointers.values()][1][k]),
    );
  overlay.onpointerdown = (e) => {
    overlay.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, e);
    dragged = pointers.size > 1;
    transition = null;
  };
  overlay.onpointermove = (e) => {
    const old = pointers.get(e.pointerId);
    if (!old) return;
    const before = pointers.size === 2 ? pinch() : 0;
    const dx = e.clientX - old.clientX,
      dy = e.clientY - old.clientY;
    if (!dragged && Math.hypot(dx, dy) < 4) return;
    dragged = true;
    pointers.set(e.pointerId, e);
    if (before) scale(pinch() / before);
    else {
      lon = wrap((lon - dx / view.r) / RAD) * RAD;
      lat = clamp(lat + dy / view.r, -1.56, 1.56);
      move();
    }
  };
  overlay.onpointercancel = (e) => pointers.delete(e.pointerId);
  overlay.onpointerup = (e) => {
    pointers.delete(e.pointerId);
    if (dragged) return;
    const x = e.offsetX,
      y = e.offsetY;
    if (coverage) {
      const p = unproject([x, y], view);
      if (p) pickCell(p);
      return;
    }
    const hit =
      labels.find((a) => x >= a.l && x <= a.l + a.width && y >= a.t && y <= a.t + 23) ||
      points.find((a) => Math.hypot(a.xy[0] - x, a.xy[1] - y) < 15);
    if (hit) select(hit.e);
  };
  return {
    compare(zones) {
      if (compareZones.length || zones.length) {
        compareZones = zones;
        dirty = true;
      }
    },
    locate(point, area) {
      probe = point;
      footprint = area;
      dirty = true;
    },
    coverage(grid, pick) {
      pickCell = pick;
      if (coverage === grid) return;
      coverage = grid;
      if (grid) {
        if (!gridTexture) {
          gridTexture = document.createElement("canvas");
          gridTexture.width = 1440;
          gridTexture.height = 720;
        }
        paintGrid(gridTexture, grid);
      }
      gl?.coverage(grid ? gridTexture : null);
      earthKey = "";
      dirty = true;
    },
    viewport() {
      const pane = document.getElementById("drawer").getBoundingClientRect();
      const bounds = overlay.getBoundingClientRect();
      const current = { ...view, center: [wrap(view.lon / RAD), view.lat / RAD] };
      if (pane.width && pane.top < bounds.bottom && pane.left < bounds.right && pane.right > bounds.left) {
        if (pane.width > view.w * 0.8) current.bottom = Math.max(0, pane.top - bounds.top);
        else current.right = Math.max(0, pane.left - bounds.left);
      }
      return current;
    },
    update(data, lines, id, time) {
      rows = data;
      paths = lines;
      selected = id;
      clockTime = time;
      dirty = true;
    },
    focus,
    scale,
    reset() {
      focus([-46, 23], 1);
    },
    mode(value) {
      moving = false;
      power = value;
      qualityControl.reset();
      earthKey = "";
      flat = !gl || value === "flat";
      frames = [];
      nextFrame = 0;
      last = -100;
      resize();
    },
    benchmark(n) {
      bench = n;
      frames = [];
      dirty = true;
    },
    stats() {
      return {
        renderer: flat ? "2D" : "WebGL2",
        moving,
        adaptiveTier: tier(),
        renderScale: view.dpr,
        backgroundPasses,
        retainedPasses,
        labels: labels.length,
        paths: paths.length,
        markerTypes: [...new Set(points.map((p) => p.e.category))],
        instances: Number(overlay.dataset.instances),
        frames: [...frames],
      };
    },
  };
}
