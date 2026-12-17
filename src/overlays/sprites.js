// Glyphs are drawn once into small canvases and then stamped, which is far cheaper than tracing a
// path and text for each of thousands of glyphs on every redraw. Shared by the map and the globe.
import { compactCount, drawGlyph } from './shapes.js';
import { glyphRadius } from './cluster.js';

const cache = new Map();
const LIMIT = 800;

export function glyphSprite(shape, color, count, ratio = 1) {
  const label = count > 1 ? compactCount(count) : '';
  // Group radius by label so near counts share a sprite.
  const key = `${shape}|${color}|${label}|${ratio}`;
  let sprite = cache.get(key);
  if (sprite) return sprite;
  const r = glyphRadius(count);
  const size = Math.ceil((r + 5) * 2);
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(size * ratio);
  canvas.height = Math.ceil(size * ratio);
  const ctx = canvas.getContext('2d');
  ctx.scale(ratio, ratio);
  drawGlyph(ctx, { shape, color, x: size / 2, y: size / 2, r, count });
  sprite = { key, canvas, size, r };
  if (cache.size >= LIMIT) cache.clear();
  cache.set(key, sprite);
  return sprite;
}
