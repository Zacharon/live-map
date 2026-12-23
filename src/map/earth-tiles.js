// The flat map's ground: the Earth of earth-paint.js, drawn tile by tile for Leaflet.
//
// Every tile is painted at once from the bundled world picture, so panning never shows a hole. From zoom 5
// the detail comes over the network and the tile is painted again: Esri's ocean map and hillshade down to
// zoom 9, Esri's grey canvas with roads and hillshade closer than that, and NASA's city lights to zoom 8.
// None of these needs a key. The night fades out as the map closes in, where a street has no use for it.
import { GRADE, earthPicture, startShader, sunVector } from './earth-paint.js';

const ESRI = 'https://services.arcgisonline.com/ArcGIS/rest/services/';
const LIGHTS = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/';
const BUNDLED_TO = 4, OCEAN_TO = 9, LIGHTS_TO = 8;
const REPAINT_EVERY = 5 * 60000;

const FRAGMENT = `#version 300 es
precision highp float;
uniform vec3 tile; uniform float size; uniform vec3 sun; uniform float dusk; uniform int detail; uniform vec3 lamps;
uniform sampler2D world; uniform sampler2D worldLights; uniform sampler2D base; uniform sampler2D hills; uniform sampler2D lights;
out vec4 colour;
${GRADE}
void main() {
  vec2 at = vec2(gl_FragCoord.x, size - gl_FragCoord.y) / size;
  float lon = (tile.x + at.x) / tile.z * 2.0 * PI - PI;
  float lat = atan(sinh(PI * (1.0 - 2.0 * (tile.y + at.y) / tile.z)));
  vec2 uv = vec2(lon / (2.0 * PI) + 0.5, 0.5 - lat / PI);
  float water, depth, relief;
  unpack(texture(world, uv).r, water, depth, relief);
  // Enlarged past its own detail the relief turns to blotches, so it calms down until the detail arrives.
  relief = mix(relief, 0.70, clamp((log2(tile.z) - 4.0) * 0.28, 0.0, 0.85));
  // Seen from far off a city is less than a pixel, so its light is raised to stay visible.
  float glow = min(1.0, texture(worldLights, uv).r * (1.0 + 0.7 * max(0.0, 4.0 - log2(tile.z))));
  if (detail > 0) {
    vec3 raw = texture(base, at).rgb;
    float shade = dot(raw, vec3(0.3, 0.55, 0.15));
    float slope = texture(hills, at).r;
    if (detail == 1) {
      water = smoothstep(0.05, 0.12, raw.b - raw.r);
      depth = smoothstep(0.40, 0.90, shade) * 0.92;
      relief = 0.73 - (1.0 - slope) * 0.95;
    } else {
      water = 1.0 - smoothstep(0.150, 0.185, shade);
      depth = 0.72;
      relief = 0.74 - (1.0 - slope) * 0.75 + (shade - 0.235) * 1.6 * (1.0 - water);
    }
  }
  if (lamps.z > 0.0) {
    vec3 lit = texture(lights, lamps.xy + at * lamps.z).rgb;
    glow = pow(smoothstep(0.30, 1.0, max(lit.r, max(lit.g, lit.b))), 1.9) * 0.85;
  }
  // Close in, the lights would cover the streets and names they lie under.
  glow *= mix(1.0, 0.5, smoothstep(5.0, 9.0, log2(tile.z)));
  float day = dot(vec3(cos(lat) * cos(lon), cos(lat) * sin(lon), sin(lat)), sun);
  colour = vec4(grade(water, depth, relief, glow, day, dusk), 1.0);
}`;

/** How much of the night to show at a zoom: all of it over a region, none of it over a street. */
export const duskAt = (zoom) => Math.max(0, Math.min(1, (13 - zoom) / 5));

/** Where a tile's pictures are. Pure, so the choice of source is tested without a browser. */
export function tileSources({ x, y, z }) {
  const column = ((x % 2 ** z) + 2 ** z) % 2 ** z;
  if (z <= BUNDLED_TO) return { detail: 0, base: null, hills: null, lights: null, lamps: [0, 0, 0] };
  const ocean = z <= OCEAN_TO;
  const deep = Math.max(0, z - LIGHTS_TO), span = 2 ** deep;
  const up = [Math.floor(column / span), Math.floor(y / span)];
  return {
    detail: ocean ? 1 : 2,
    base: `${ESRI}${ocean ? 'Ocean/World_Ocean_Base' : 'Canvas/World_Dark_Gray_Base'}/MapServer/tile/${z}/${y}/${column}`,
    hills: `${ESRI}Elevation/World_Hillshade/MapServer/tile/${z}/${y}/${column}`,
    lights: duskAt(z) > 0 ? `${LIGHTS}${z - deep}/${up[1]}/${up[0]}.png` : null,
    lamps: [column / span - up[0], y / span - up[1], 1 / span],
  };
}

let painter;
function createPainter() {
  const canvas = document.createElement('canvas');
  const shader = startShader(canvas, FRAGMENT, ['tile', 'size', 'sun', 'dusk', 'detail', 'lamps', 'world', 'worldLights', 'base', 'hills', 'lights']);
  if (!shader) return null;
  const { gl, uniform } = shader;
  ['world', 'worldLights', 'base', 'hills', 'lights'].forEach((name, slot) => gl.uniform1i(uniform[name], slot));
  const blank = document.createElement('canvas');
  blank.width = blank.height = 1;
  shader.texture(0, blank, true);
  shader.texture(1, blank, true);
  for (const slot of [2, 3, 4]) shader.texture(slot, blank);
  const world = Promise.all([
    earthPicture('relief-4096').then((picture) => shader.texture(0, picture, true)),
    earthPicture('lights-4096').then((picture) => shader.texture(1, picture, true)),
  ]);
  world.catch(() => { /* each map says so itself when it asks */ });
  return {
    world,
    lost: () => gl.isContextLost(),
    paint(tile, { x, y, z, detail, lamps, base, hills, lights }, time) {
      const size = tile.width;
      if (canvas.width !== size) canvas.width = canvas.height = size;
      gl.viewport(0, 0, size, size);
      if (base && hills) { shader.texture(2, base); shader.texture(3, hills); }
      if (lights) shader.texture(4, lights);
      gl.uniform3f(uniform.tile, x, y, 2 ** z);
      gl.uniform1f(uniform.size, size);
      gl.uniform3f(uniform.sun, ...sunVector(time));
      gl.uniform1f(uniform.dusk, duskAt(z));
      gl.uniform1i(uniform.detail, base && hills ? detail : 0);
      gl.uniform3f(uniform.lamps, lamps[0], lamps[1], lights ? lamps[2] : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      tile.getContext('2d').drawImage(canvas, 0, 0);
    },
  };
}

function fetchPicture(url) {
  if (!url) return Promise.resolve(null);
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.src = url;
  return image.decode().then(() => image);
}

const sharedPainter = () => {
  painter ??= createPainter() || false;
  return painter && !painter.lost() ? painter : null;
};

/** Resolves to true once the bundled world pictures are ready to paint with. */
export const earthReady = async () => {
  const ready = sharedPainter();
  if (!ready) return false;
  await ready.world;
  return true;
};

/** One finished tile as a canvas, for maps that ask for pictures instead of drawing layers. */
export async function earthTile(coords, time, size = 256) {
  const tile = document.createElement('canvas');
  tile.width = tile.height = size;
  const { detail, lamps, ...urls } = tileSources(coords);
  const [base, hills, lights] = await Promise.all([urls.base, urls.hills, urls.lights].map((url) => fetchPicture(url).catch(() => null)));
  sharedPainter()?.paint(tile, { ...coords, detail, lamps, base, hills, lights }, time);
  return tile;
}

/** A Leaflet layer of the Earth as it is lit now, or null where WebGL 2 is missing. */
export function createEarthTiles(L, { onLoad, onError } = {}) {
  if (!sharedPainter()) return null;
  const live = new Map();
  let time = null, timer = 0, following = null;
  const sharp = Math.min(2, Math.ceil(globalThis.devicePixelRatio || 1));
  const paint = (tile, state) => painter.paint(tile, state, time ?? Date.now());
  const Layer = L.GridLayer.extend({
    createTile(coords) {
      const tile = document.createElement('canvas');
      tile.width = tile.height = 256 * sharp;
      if (coords.y < 0 || coords.y >= 2 ** coords.z) return tile;
      const wanted = tileSources(coords);
      const state = { x: coords.x, y: coords.y, z: coords.z, detail: wanted.detail, lamps: wanted.lamps, base: null, hills: null, lights: null };
      live.set(tile, state);
      paint(tile, state);
      if (!wanted.base) { onLoad?.(); return tile; }
      Promise.all([fetchPicture(wanted.base), fetchPicture(wanted.hills)]).then(([base, hills]) => {
        if (!live.has(tile)) return;
        Object.assign(state, { base, hills });
        paint(tile, state);
        onLoad?.();
      }).catch(() => { if (live.has(tile)) onError?.(); });
      // The lights are extra: without them the night is only dark.
      fetchPicture(wanted.lights).then((lights) => {
        if (!lights || !live.has(tile)) return;
        state.lights = lights;
        paint(tile, state);
      }).catch(() => {});
      return tile;
    },
  });
  const layer = new Layer({ maxZoom: 19, maxNativeZoom: 16, className: 'earth-tiles' });
  const repaint = () => { for (const [tile, state] of live) paint(tile, state); };
  layer.on('tileunload', ({ tile }) => live.delete(tile));
  layer.on('add', () => {
    timer = setInterval(() => { if (time === null && !document.hidden) repaint(); }, REPAINT_EVERY);
    painter.world.then(repaint, () => onError?.());
  });
  layer.on('remove', () => { clearInterval(timer); cancelAnimationFrame(following); live.clear(); });
  /** Light the map for a moment in time, or for now when given null. */
  layer.setTime = (ms) => {
    if (ms === time) return;
    time = ms;
    cancelAnimationFrame(following);
    following = requestAnimationFrame(repaint);
  };
  return layer;
}
