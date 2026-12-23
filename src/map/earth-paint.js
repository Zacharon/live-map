// How the Earth looks, on every map. One owner for the picture: the first screen's globe and the flat
// map both paint with the same rules, so moving between them never changes the planet.
//
// The picture is graded so that coloured reports stay the loudest thing on it. Land is stone, lit by its
// own relief. The sea keeps its floor, because trenches and ridges are where most earthquakes are. Where
// the sun is really down at the chosen moment the ground goes dark and NASA's city lights come up.
import { sunPosition } from './globe-math.js';

const RAD = Math.PI / 180;
const FOLDER = './vendor/earth/';
export const EARTH_CREDIT = 'Natural Earth · NASA Black Marble 2016';

// Bundled pictures hold sea depth in the dark half of the scale and land relief in the light half.
export const GRADE = `
const float PI = 3.14159265;
void unpack(float value, out float water, out float depth, out float relief) {
  water = 1.0 - smoothstep(0.44, 0.56, value);
  depth = clamp(value / 0.42, 0.0, 1.0);
  // Between sea and land the scale passes through deep shadow, which would ink every coast.
  relief = mix(clamp((value - 0.55) / 0.45, 0.0, 1.0), 0.70, clamp(water * 3.0, 0.0, 1.0));
}
// day: how high the sun is, -1 to 1. dusk: how much of the night to show, 0 to 1.
vec3 grade(float water, float depth, float relief, float glow, float day, float dusk) {
  vec3 sea = mix(vec3(0.016, 0.031, 0.046), vec3(0.082, 0.138, 0.170), depth);
  vec3 land = clamp(0.225 + (relief - 0.70) * 0.62, 0.05, 0.46) * vec3(0.985, 1.0, 0.99);
  vec3 ground = mix(land, sea, water);
  float sunlit = mix(1.0, smoothstep(-0.13, 0.09, day), dusk);
  vec3 night = ground * vec3(0.52, 0.60, 0.73) + vec3(1.0, 0.80, 0.55) * pow(glow, 1.15) * 0.90;
  return mix(night, ground * 1.15, sunlit);
}`;

const pictures = new Map();
/** A bundled picture by name, decoded once and shared. */
export function earthPicture(name) {
  if (!pictures.has(name)) {
    const image = new Image();
    image.src = `${FOLDER}${name}.webp`;
    const ready = image.decode().then(() => image);
    ready.catch(() => pictures.delete(name));
    pictures.set(name, ready);
  }
  return pictures.get(name);
}

export function sunVector(ms) {
  const sun = sunPosition(ms), across = Math.cos(sun.lat * RAD);
  return [across * Math.cos(sun.lon * RAD), across * Math.sin(sun.lon * RAD), Math.sin(sun.lat * RAD)];
}

/** One rectangle and one fragment shader. Returns null when WebGL 2 is missing or the shader is refused. */
export function startShader(canvas, fragment, names, options = {}) {
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, premultipliedAlpha: true, ...options });
  if (!gl) return null;
  const program = gl.createProgram();
  const vertex = `#version 300 es
in vec2 spot;
void main() { gl_Position = vec4(spot, 0.0, 1.0); }`;
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const spot = gl.getAttribLocation(program, 'spot');
  gl.enableVertexAttribArray(spot);
  gl.vertexAttribPointer(spot, 2, gl.FLOAT, false, 0, 0);
  const uniform = Object.fromEntries(names.map((name) => [name, gl.getUniformLocation(program, name)]));
  const textures = [];
  return {
    gl,
    uniform,
    /** Put a picture in a numbered slot. `world` pictures wrap round and carry smaller copies of themselves. */
    texture(slot, picture, world = false) {
      const fresh = !textures[slot];
      textures[slot] ||= gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + slot);
      gl.bindTexture(gl.TEXTURE_2D, textures[slot]);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture);
      if (world) gl.generateMipmap(gl.TEXTURE_2D);
      if (!fresh) return;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, world ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, world ? gl.REPEAT : gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    },
  };
}
