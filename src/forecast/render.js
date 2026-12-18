// Drawing a forecast field: a canvas over the Leaflet map (Web Mercator) and a whole-world
// equirectangular image for the Cesium globe. Both colour through a 256-entry lookup table.
//
// Mercator on a north-up Leaflet map is separable: longitude depends only on the screen x and
// latitude only on y. So one latitude per row and one longitude per column are enough, which
// also handles world copies and the dateline (the sampler wraps longitude).

import { contourLevels, contourSegments, createSampler } from "./field.js";
import { buildLut, lutIndex } from "./variables.js";

const CELL = 3; // screen pixels per sample; the image is smoothed up to full size
const CONTOUR_CELL = 8;

function paint(field, variable, theme, width, height, latFor, lonFor) {
  const sample = createSampler(field);
  const { lut, min, max } = buildLut(variable, theme);
  const image = new ImageData(width, height);
  const px = image.data;
  for (let y = 0; y < height; y += 1) {
    const lat = latFor(y);
    for (let x = 0; x < width; x += 1) {
      const k = lutIndex(sample(lat, lonFor(x)), variable, min, max) * 4;
      const o = (y * width + x) * 4;
      px[o] = lut[k];
      px[o + 1] = lut[k + 1];
      px[o + 2] = lut[k + 2];
      px[o + 3] = k === 0 ? 0 : lut[k + 3];
    }
  }
  return image;
}

function contourStyle(theme) {
  return theme === "light" ? { line: "rgba(20, 34, 48, 0.85)", halo: "rgba(255, 255, 255, 0.85)" } : { line: "rgba(240, 244, 248, 0.9)", halo: "rgba(10, 16, 24, 0.85)" };
}

/** Isobars: sample the field on a coarse grid, run marching squares, stroke, then label. */
function drawContours(ctx, { field, variable, theme, width, height, cell, latFor, lonFor, label }) {
  const sample = createSampler(field);
  const w = Math.ceil(width / cell) + 1;
  const h = Math.ceil(height / cell) + 1;
  const values = new Float32Array(w * h);
  let lo = Infinity;
  let hi = -Infinity;
  for (let y = 0; y < h; y += 1) {
    const lat = latFor(y * cell);
    for (let x = 0; x < w; x += 1) {
      const v = sample(lat, lonFor(x * cell));
      values[y * w + x] = v == null ? Number.NaN : v;
      if (v != null) {
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
  }
  const style = contourStyle(theme);
  const segments = contourSegments(values, w, h, contourLevels(lo, hi, variable.contours));
  ctx.save();
  ctx.lineJoin = "round";
  for (const [level, list] of segments) {
    if (!list.length) continue;
    const major = level % 20 === 0;
    ctx.beginPath();
    for (const [x0, y0, x1, y1] of list) {
      ctx.moveTo(x0 * cell, y0 * cell);
      ctx.lineTo(x1 * cell, y1 * cell);
    }
    ctx.strokeStyle = style.line;
    ctx.lineWidth = major ? 1.6 : 1;
    ctx.stroke();
  }
  // One label per level per 160 px block, so lines are named without clutter.
  ctx.font = "11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = 3;
  const used = new Set();
  for (const [level, list] of segments) {
    for (let i = 0; i < list.length; i += 7) {
      const [x0, y0, x1, y1] = list[i];
      const x = ((x0 + x1) / 2) * cell;
      const y = ((y0 + y1) / 2) * cell;
      if (x < 16 || y < 10 || x > width - 16 || y > height - 10) continue;
      const block = `${level}:${Math.floor(x / 160)}:${Math.floor(y / 160)}`;
      if (used.has(block)) continue;
      used.add(block);
      const text = label(level);
      ctx.strokeStyle = style.halo;
      ctx.strokeText(text, x, y);
      ctx.fillStyle = style.line;
      ctx.fillText(text, x, y);
    }
  }
  ctx.restore();
}

/**
 * A Leaflet layer that draws one field. The canvas sits in a map pane, so it moves with the map
 * while panning and is redrawn when the move ends. Hidden during zoom animation.
 */
export function createFieldLayer({ map, L, pane, opacity = 0.7 }) {
  const canvas = document.createElement("canvas");
  canvas.className = "forecast-field-canvas leaflet-zoom-hide";
  canvas.setAttribute("aria-hidden", "true");
  const small = document.createElement("canvas");
  let state = null; // { field, variable, theme, label }
  let alpha = opacity;
  let attached = false;
  let frame = null;

  function draw() {
    frame = null;
    if (!attached) return;
    const size = map.getSize();
    if (!size || size.x <= 0 || size.y <= 0) return;
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    L.DomUtil.setPosition(canvas, map.containerPointToLayerPoint([0, 0]));
    canvas.width = Math.round(size.x * dpr);
    canvas.height = Math.round(size.y * dpr);
    canvas.style.width = `${size.x}px`;
    canvas.style.height = `${size.y}px`;
    canvas.style.opacity = String(alpha);
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.x, size.y);
    if (!state) return;
    const rowLat = (sy) => map.containerPointToLatLng([0, sy]).lat;
    const colLon = (sx) => map.containerPointToLatLng([sx, 0]).lng;
    const w = Math.ceil(size.x / CELL);
    const h = Math.ceil(size.y / CELL);
    const lats = Float64Array.from({ length: h }, (_, y) => rowLat(y * CELL + CELL / 2));
    const lons = Float64Array.from({ length: w }, (_, x) => colLon(x * CELL + CELL / 2));
    if (state.variable.contours == null || state.fill) {
      small.width = w;
      small.height = h;
      small.getContext("2d").putImageData(paint(state.field, state.variable, state.theme, w, h, (y) => lats[y], (x) => lons[x]), 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(small, 0, 0, w * CELL, h * CELL);
    }
    if (state.variable.contours != null) {
      drawContours(ctx, { ...state, width: size.x, height: size.y, cell: CONTOUR_CELL, latFor: rowLat, lonFor: colLon });
    }
  }

  function schedule() {
    if (frame == null) frame = requestAnimationFrame(draw);
  }

  return {
    canvas,
    add() {
      if (attached) return;
      map.getPane(pane).append(canvas);
      map.on("moveend zoomend resize viewreset", schedule);
      attached = true;
      schedule();
    },
    set(next) {
      state = next;
      schedule();
    },
    setOpacity(value) {
      alpha = value;
      canvas.style.opacity = String(value);
    },
    redraw: schedule,
    remove() {
      if (frame != null) cancelAnimationFrame(frame);
      frame = null;
      map.off("moveend zoomend resize viewreset", schedule);
      canvas.remove();
      attached = false;
      state = null;
    },
  };
}

/**
 * The same field as a 720 x 360 equirectangular image (-180..180, 90..-90), with isobars,
 * for Cesium's SingleTileImageryProvider. Returns a PNG data URL.
 */
export function equirectDataUrl({ field, variable, theme, label, fill }, width = 720, height = 360) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  const latFor = (y) => 90 - ((y + 0.5) / height) * 180;
  const lonFor = (x) => -180 + ((x + 0.5) / width) * 360;
  if (variable.contours == null || fill) ctx.putImageData(paint(field, variable, theme, width, height, latFor, lonFor), 0, 0);
  if (variable.contours != null) drawContours(ctx, { field, variable, theme, width, height, cell: 2, latFor: (y) => 90 - (y / height) * 180, lonFor: (x) => -180 + (x / width) * 360, label });
  return canvas.toDataURL("image/png");
}
