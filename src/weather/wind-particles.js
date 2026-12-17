// Animated wind particles over Leaflet, drawn from a real, dated GFS field.
// Idea after cambecc/earth (MIT) and mapbox/webgl-wind (ISC): seed particles, move them along the
// interpolated field, fade trails. Written fresh for Canvas 2D; no upstream code is copied.
// Reduced motion draws static arrows instead of moving particles.

import { createGridSampler, screenVelocity } from "./wind-grid.js";
import { WIND_LEGEND } from "./providers.js";

const MAX_PARTICLES = 3500;
const MAX_AGE = 90;

export function speedColor(speed) {
  let color = WIND_LEGEND[0][1];
  for (const [stop, value] of WIND_LEGEND) if (speed >= stop) color = value;
  return color;
}

/**
 * @param {object} options
 * @param {object} options.map Leaflet map
 * @param {object} options.field compact wind field (already validated)
 * @param {() => boolean} options.reducedMotion
 */
export function createWindParticles({ map, field, reducedMotion = () => false, opacity = 0.85 }) {
  const canvas = document.createElement("canvas");
  canvas.className = "weather-wind-canvas";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", `Wind at 10 m from ${field.model}, valid ${field.validTime}. Lines follow the flow.`);
  map.getContainer().append(canvas);
  const ctx = canvas.getContext("2d");
  let sample = createGridSampler(field);
  let particles = [];
  let frame = null;
  let running = false;
  let alpha = opacity;
  let width = 0;
  let height = 0;
  let moving = false;

  function resize() {
    const size = map.getSize();
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    width = size.x;
    height = size.y;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function seed(p) {
    p.x = Math.random() * width;
    p.y = Math.random() * height;
    p.age = Math.floor(Math.random() * MAX_AGE);
    return p;
  }

  function reseed() {
    const count = Math.min(MAX_PARTICLES, Math.round((width * height) / 420));
    particles = Array.from({ length: count }, () => seed({}));
  }

  function clear() {
    ctx.clearRect(0, 0, width, height);
  }

  function drawStatic() {
    clear();
    ctx.globalAlpha = alpha;
    ctx.lineWidth = 1.4;
    const spacing = 46;
    for (let x = spacing / 2; x < width; x += spacing) {
      for (let y = spacing / 2; y < height; y += spacing) {
        const ll = map.containerPointToLatLng([x, y]);
        const w = sample(ll.lat, ll.lng);
        if (!w) continue;
        const speed = Math.hypot(w.u, w.v);
        const angle = Math.atan2(-w.v, w.u);
        const length = Math.min(22, 5 + speed * 1.2);
        const ex = x + Math.cos(angle) * length;
        const ey = y + Math.sin(angle) * length;
        ctx.strokeStyle = speedColor(speed);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(ex, ey);
        ctx.moveTo(ex - 5 * Math.cos(angle - 0.5), ey - 5 * Math.sin(angle - 0.5));
        ctx.lineTo(ex, ey);
        ctx.lineTo(ex - 5 * Math.cos(angle + 0.5), ey - 5 * Math.sin(angle + 0.5));
        ctx.stroke();
      }
    }
  }

  function step() {
    frame = null;
    if (!running || moving) return;
    if (document.hidden) {
      frame = requestAnimationFrame(step);
      return;
    }
    // Fade the previous trails.
    ctx.globalCompositeOperation = "destination-in";
    ctx.globalAlpha = 1;
    ctx.fillStyle = "rgba(0,0,0,0.92)";
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = alpha;
    ctx.lineWidth = 1.2;
    const buckets = new Map();
    for (const p of particles) {
      if (p.age++ > MAX_AGE) {
        seed(p);
        p.age = 0;
      }
      const ll = map.containerPointToLatLng([p.x, p.y]);
      const w = sample(ll.lat, ll.lng);
      if (!w) {
        seed(p);
        continue;
      }
      const { dx, dy } = screenVelocity(w.u, w.v, ll.lat);
      const nx = p.x + dx;
      const ny = p.y + dy;
      const color = speedColor(Math.hypot(w.u, w.v));
      let list = buckets.get(color);
      if (!list) buckets.set(color, (list = []));
      list.push(p.x, p.y, nx, ny);
      p.x = nx;
      p.y = ny;
      if (nx < 0 || ny < 0 || nx > width || ny > height) seed(p);
    }
    for (const [color, list] of buckets) {
      ctx.strokeStyle = color;
      ctx.beginPath();
      for (let i = 0; i < list.length; i += 4) {
        ctx.moveTo(list[i], list[i + 1]);
        ctx.lineTo(list[i + 2], list[i + 3]);
      }
      ctx.stroke();
    }
    frame = requestAnimationFrame(step);
  }

  function restart() {
    if (frame != null) cancelAnimationFrame(frame);
    frame = null;
    if (!running) return;
    resize();
    clear();
    if (reducedMotion()) {
      drawStatic();
      return;
    }
    reseed();
    frame = requestAnimationFrame(step);
  }

  function onMoveStart() {
    moving = true;
    clear();
  }

  function onMoveEnd() {
    moving = false;
    restart();
  }

  return {
    canvas,
    start() {
      if (running) return;
      running = true;
      canvas.hidden = false;
      map.on("movestart zoomstart", onMoveStart);
      map.on("moveend zoomend resize", onMoveEnd);
      restart();
    },
    stop() {
      running = false;
      canvas.hidden = true;
      map.off("movestart zoomstart", onMoveStart);
      map.off("moveend zoomend resize", onMoveEnd);
      if (frame != null) cancelAnimationFrame(frame);
      frame = null;
      clear();
    },
    setField(next) {
      sample = createGridSampler(next);
      canvas.setAttribute("aria-label", `Wind at 10 m from ${next.model}, valid ${next.validTime}. Lines follow the flow.`);
      restart();
    },
    setOpacity(value) {
      alpha = value;
      if (running && reducedMotion()) drawStatic();
    },
    refreshMotion: restart,
    sampleAt: (lat, lon) => sample(lat, lon),
    isAnimating: () => running && frame != null,
    destroy() {
      this.stop();
      canvas.remove();
    },
  };
}
