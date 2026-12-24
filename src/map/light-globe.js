// The first screen's globe: one shaded rectangle and one drawing canvas, no map library.
//
// The full map's globe is Cesium, which needs several megabytes before it shows anything.
// This one has a single job, showing a week of reports on a real Earth, and it opens with the
// page. It has no tiles and no streets. Choosing a place hands over to Leaflet.
//
// Below: WebGL paints the Earth of earth-paint.js, lit by where the sun really was at the chosen time. Above: a 2D canvas draws borders, reports and names. Without
// WebGL the Earth is a plain disc and everything on it still works. Frames are drawn only when
// something changes.
import { GRADE, earthPicture, startShader, sunVector } from './earth-paint.js';
import { between, clampLat, project, unproject, wrapLon } from './globe-math.js';
import { kindOf } from './report-symbols.js';

const BORDERS_URL = 'vendor/natural-earth/ne_110m_admin_0_boundary_lines_land.json';
const RAD = Math.PI / 180;
const MIN_ZOOM = 1, MAX_ZOOM = 5;

const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 middle; uniform float radius; uniform vec2 view; uniform vec3 sun; uniform float across;
uniform sampler2D world; uniform sampler2D worldLights;
out vec4 colour;
${GRADE}
void main() {
  vec2 p = (gl_FragCoord.xy - middle) / radius;
  float r = length(p);
  float edge = 1.0 / radius;
  float c0 = cos(view.y), s0 = sin(view.y), c1 = cos(view.x), s1 = sin(view.x);
  vec3 lit = vec3(-s1 * sun.x + c1 * sun.y, -s0 * c1 * sun.x - s0 * s1 * sun.y + c0 * sun.z, c0 * c1 * sun.x + c0 * s1 * sun.y + s0 * sun.z);
  // A thin shell of air, there only where the sun reaches it.
  float air = smoothstep(-0.30, 0.75, dot(normalize(p + 1e-5), lit.xy));
  if (r > 1.0) {
    float haze = exp(-(r - 1.0) * 85.0) * (0.05 + 0.42 * air);
    colour = vec4(vec3(0.50, 0.68, 0.84) * haze, haze);
    return;
  }
  float z = sqrt(1.0 - r * r);
  float lat = asin(clamp(p.y * c0 + z * s0, -1.0, 1.0));
  float lon = view.x + atan(p.x, z * c0 - p.y * s0);
  vec2 uv = vec2(lon / (2.0 * PI) + 0.5, 0.5 - lat / PI);
  float lod = max(0.0, log2(across / (2.0 * PI * radius * max(z, 0.12))));
  float water, depth, relief;
  unpack(textureLod(world, uv, lod).r, water, depth, relief);
  float glow = min(1.0, textureLod(worldLights, uv, lod).r * (1.0 + 0.5 * max(0.0, log2(4096.0 / (2.0 * PI * radius)))));
  float day = dot(vec3(p, z), lit);
  vec3 seen = grade(water, depth, relief, glow, day, 1.0);
  // Sunlight glancing off open water, and air thickening towards the edge.
  seen += vec3(0.30, 0.36, 0.40) * water * pow(max(0.0, dot(vec3(p, z), normalize(lit + vec3(0.0, 0.0, 1.0)))), 60.0) * 0.45;
  seen += vec3(0.40, 0.58, 0.74) * pow(1.0 - z, 3.2) * (0.04 + 0.52 * smoothstep(-0.10, 0.40, day));
  float cover = 1.0 - smoothstep(1.0 - 1.5 * edge, 1.0, r);
  colour = vec4(seen * cover, cover);
}`;

function startEarth(canvas) {
  const shader = startShader(canvas, FRAGMENT, ['middle', 'radius', 'view', 'sun', 'across', 'world', 'worldLights']);
  if (!shader) return null;
  const { gl, uniform } = shader;
  gl.uniform1i(uniform.world, 0);
  gl.uniform1i(uniform.worldLights, 1);
  const blank = document.createElement('canvas');
  blank.width = blank.height = 1;
  shader.texture(1, blank, true);
  let across = 0;
  return {
    setRelief(picture) {
      if (picture.width <= across) return;
      across = picture.width;
      shader.texture(0, picture, true);
    },
    setLights(picture) { shader.texture(1, picture, true); },
    draw({ x, y, radius, view, time }) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (!across || gl.isContextLost()) return false;
      gl.uniform2f(uniform.middle, x, canvas.height - y);
      gl.uniform1f(uniform.radius, radius);
      gl.uniform1f(uniform.across, across);
      gl.uniform2f(uniform.view, view.lon * RAD, view.lat * RAD);
      gl.uniform3f(uniform.sun, ...sunVector(time));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return true;
    },
  };
}

/** Radius on screen. Earthquakes grow with magnitude, because that is what a reader wants to compare. */
export function markerSize(row) {
  // News has no rating. Its symbol has to be readable, and the size says only how widely it is reported.
  if (row.news) return row.news.outlets >= 3 ? 7.5 : 6;
  if (row.magnitude !== null) return Math.max(2.5, 2.2 * 1.42 ** (row.magnitude - 2.5));
  return { critical: 9, high: 9, medium: 6 }[row.severity] || 2.5;
}

/**
 * @param {HTMLElement} box  an element with a size; the globe fills it
 * @param {{onPick:(id:string|null)=>void, colours:Record<string,string>, maxZoom?:number}} options
 */
export function createGlobe(box, { onPick, colours, maxZoom = MAX_ZOOM }) {
  const ground = document.createElement('canvas'), marks = document.createElement('canvas');
  ground.className = marks.className = 'globe-canvas';
  box.append(ground, marks);
  const earth = startEarth(ground);
  const pen = marks.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const glyphs = new Map();
  let view = { lat: 18, lon: 20 }, zoom = 1, time = Date.now(), rows = [], lines = [], shape = [], picked = null, hovered = null, home = null;
  let width = 0, height = 0, scale = 1, frame = 0, flight = 0, spots = [], sharpened = false;

  const radius = () => Math.min(width, height) * 0.46 * zoom;
  const place = (lat, lon) => {
    const at = project(view, lat, lon);
    return at.z <= 0.02 ? null : { x: width / 2 + at.x * radius(), y: height / 2 - at.y * radius(), z: at.z };
  };
  const ask = () => { frame ||= requestAnimationFrame(draw); };

  function stroke(points, colour, weight, fill = '') {
    pen.beginPath();
    let down = false;
    for (let i = 0; i < points.length; i += 2) {
      const at = place(points[i + 1], points[i]);
      if (!at) { down = false; continue; }
      if (down) pen.lineTo(at.x, at.y); else pen.moveTo(at.x, at.y);
      down = true;
    }
    if (fill) { pen.fillStyle = fill; pen.fill(); }
    pen.strokeStyle = colour;
    pen.lineWidth = weight;
    pen.stroke();
  }

  function glyph(row, at, size) {
    const kind = kindOf(row.kind);
    if (!glyphs.has(kind.id)) glyphs.set(kind.id, new Path2D(kind.path));
    pen.save();
    pen.translate(at.x - size * 0.68, at.y - size * 0.68);
    pen.scale((size * 1.36) / 16, (size * 1.36) / 16);
    pen.fillStyle = pen.strokeStyle = colours.ground;
    pen.lineWidth = 2;
    if (kind.line) pen.stroke(glyphs.get(kind.id)); else pen.fill(glyphs.get(kind.id));
    pen.restore();
  }

  function mark(row, at) {
    const size = markerSize(row), colour = colours[row.severity];
    pen.globalAlpha = Math.min(1, 0.35 + at.z);
    pen.beginPath();
    pen.arc(at.x, at.y, size, 0, 7);
    if (row.kind === 'earthquake' && size > 4) {
      // A ring, not a disc: big quakes cover their own aftershocks otherwise.
      pen.fillStyle = `${colour}33`;
      pen.fill();
      pen.lineWidth = row.severity === 'high' || row.severity === 'critical' ? 2 : 1.25;
      pen.strokeStyle = colour;
      pen.stroke();
      pen.beginPath();
      pen.arc(at.x, at.y, 1.75, 0, 7);
      pen.fillStyle = colour;
      pen.fill();
    } else {
      pen.fillStyle = colour;
      pen.fill();
      if (size >= 6) glyph(row, at, size);
    }
    pen.globalAlpha = 1;
  }

  function name(row, at, taken, forced) {
    const text = row.short;
    pen.font = `600 13px ${colours.font}`;
    const wide = pen.measureText(text).width, gap = markerSize(row) + (forced ? 12 : 7);
    for (const x of [at.x + gap, at.x - gap - wide]) {
      const area = [x - 4, at.y - 10, x + wide + 4, at.y + 10];
      if (!forced && (area[0] < 8 || area[2] > width - 8 || taken.some((other) => area[0] < other[2] && area[2] > other[0] && area[1] < other[3] && area[3] > other[1]))) continue;
      taken.push(area);
      pen.lineWidth = 4;
      pen.lineJoin = 'round';
      pen.strokeStyle = colours.ground;
      pen.strokeText(text, x, at.y + 4.5);
      pen.fillStyle = forced ? colours.picked : colours.ink;
      pen.fillText(text, x, at.y + 4.5);
      return;
    }
  }

  function draw() {
    frame = 0;
    if (!width) return;
    // Past the point where the small picture would blur, fetch the large one.
    if (earth && !sharpened && radius() * scale * Math.PI > 1500) { sharpened = true; load('relief-4096', earth.setRelief); load('lights-4096', earth.setLights); }
    const painted = earth?.draw({ x: (width / 2) * scale, y: (height / 2) * scale, radius: radius() * scale, view, time });
    pen.setTransform(scale, 0, 0, scale, 0, 0);
    pen.clearRect(0, 0, width, height);
    if (!painted) {
      pen.beginPath();
      pen.arc(width / 2, height / 2, radius(), 0, 7);
      pen.fillStyle = colours.plain;
      pen.fill();
      pen.strokeStyle = colours.line;
      pen.lineWidth = 1;
      pen.stroke();
    }
    for (let lon = -180; lon < 180; lon += 30) stroke(Array.from({ length: 33 }, (_, i) => [lon, i * 5 - 80]).flat(), 'rgb(255 255 255 / 6%)', 1);
    for (let lat = -60; lat <= 60; lat += 30) stroke(Array.from({ length: 73 }, (_, i) => [i * 5 - 180, lat]).flat(), 'rgb(255 255 255 / 6%)', 1);
    for (const line of lines) stroke(line, 'rgb(235 242 246 / 26%)', 0.8);
    // A far view of many countries would turn white, so the line gets quieter with distance.
    for (const ring of shape) stroke(ring, `rgb(238 240 240 / ${zoom < 1.6 ? 50 : 85}%)`, zoom < 1.6 ? 0.8 : 1.25, 'rgb(238 240 240 / 7%)');

    spots = [];
    const loud = [];
    // Least serious first, so nothing small hides something large.
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      const row = rows[i];
      if (row.at > time) continue;
      const at = place(row.lat, row.lon);
      if (!at) continue;
      mark(row, at);
      spots.push({ row, ...at });
      if (row.named) loud.push([row, at]);
    }
    const taken = [];
    const chosen = spots.find((spot) => spot.row.id === (picked ?? hovered)) || null;
    const under = hovered && hovered !== picked ? spots.find((spot) => spot.row.id === hovered) : null;
    for (const spot of [chosen, under]) {
      if (!spot) continue;
      pen.beginPath();
      pen.arc(spot.x, spot.y, markerSize(spot.row) + 5, 0, 7);
      pen.strokeStyle = colours.picked;
      pen.lineWidth = 2;
      pen.stroke();
      name(spot.row, spot, taken, true);
    }
    for (const [row, at] of loud.reverse()) if (row.id !== chosen?.row.id && row.id !== under?.row.id && at.z > 0.25) name(row, at, taken, false);
    if (home) {
      const at = place(home.lat, home.lon);
      if (at) { pen.beginPath(); pen.arc(at.x, at.y, 4, 0, 7); pen.fillStyle = colours.picked; pen.fill(); }
    }
  }

  function resize() {
    const size = box.getBoundingClientRect();
    width = size.width;
    height = size.height;
    scale = Math.min(2, devicePixelRatio || 1);
    for (const canvas of [ground, marks]) {
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
    }
    // Setting a size clears a canvas, so draw now rather than leaving one empty frame.
    draw();
  }

  function flyTo(target, wantedZoom = zoom) {
    const from = view, startZoom = zoom, token = ++flight, began = performance.now();
    const aim = { lat: clampLat(target.lat, 75), lon: target.lon };
    if (still.matches) { view = aim; zoom = wantedZoom; ask(); return; }
    const step = (now) => {
      if (token !== flight) return;
      const part = Math.min(1, Math.max(0, now - began) / 900), eased = 1 - (1 - part) ** 3;
      view = between(from, aim, eased);
      zoom = startZoom + (wantedZoom - startZoom) * eased;
      ask();
      if (part < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function zoomBy(factor) {
    flight += 1;
    zoom = Math.max(MIN_ZOOM, Math.min(maxZoom, zoom * factor));
    ask();
  }

  function turn(dx, dy) {
    flight += 1;
    const perPixel = 1 / (radius() * RAD);
    view = { lat: clampLat(view.lat + dy * perPixel, 80), lon: wrapLon(view.lon - dx * perPixel / Math.max(0.35, Math.cos(view.lat * RAD))) };
    ask();
  }

  function nearest(event, reach) {
    const area = marks.getBoundingClientRect(), x = event.clientX - area.left, y = event.clientY - area.top;
    let best = null, least = Infinity;
    for (const spot of spots) {
      const distance = Math.hypot(spot.x - x, spot.y - y) - markerSize(spot.row);
      // Between overlapping marks the later one in the array is the more serious one.
      if (distance <= reach && distance <= Math.max(0, least)) { best = spot.row; least = distance; }
    }
    return best;
  }

  let drag = null;
  marks.addEventListener('pointerdown', (event) => {
    if (event.button) return;
    drag = { x: event.clientX, y: event.clientY, moved: 0 };
    marks.setPointerCapture(event.pointerId);
  });
  marks.addEventListener('pointermove', (event) => {
    if (!drag) {
      const over = nearest(event, 5)?.id ?? null;
      if (over !== hovered) { hovered = over; marks.style.cursor = over ? 'pointer' : ''; ask(); }
      return;
    }
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    drag.moved += Math.abs(dx) + Math.abs(dy);
    if (drag.moved > 4) turn(dx, event.pointerType === 'touch' ? 0 : dy);
    drag.x = event.clientX;
    drag.y = event.clientY;
  });
  marks.addEventListener('pointerup', (event) => {
    if (drag && drag.moved <= 4) onPick(nearest(event, event.pointerType === 'touch' ? 18 : 6)?.id ?? null);
    drag = null;
  });
  marks.addEventListener('pointercancel', () => { drag = null; });
  marks.addEventListener('pointerleave', () => { if (hovered) { hovered = null; ask(); } });
  marks.addEventListener('wheel', (event) => { event.preventDefault(); zoomBy(Math.exp(-event.deltaY * 0.0012)); }, { passive: false });
  box.addEventListener('keydown', (event) => {
    const move = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] }[event.key];
    if (move && event.target === box) { event.preventDefault(); turn(...move); }
  });
  new ResizeObserver(resize).observe(box);

  const load = (file, use) => earthPicture(file).then((picture) => { use(picture); ask(); }).catch(() => { /* the plain disc, or the smaller picture, stays */ });
  if (earth) load('relief-2048', earth.setRelief).then(() => load('lights-2048', earth.setLights));
  ground.addEventListener('webglcontextlost', ask);
  // A page with finer outlines hands them over through setLines instead.
  let finer = false;
  fetch(BORDERS_URL).then((response) => (response.ok ? response.json() : null)).then((data) => { if (!finer) lines = data?.lines || []; ask(); }).catch(() => { /* borders are extra */ });

  return {
    /** Rows most serious first. A row with `named` gets its `short` text beside it where there is room. */
    setReports(next) { rows = next; ask(); },
    setTime(ms) { time = ms; ask(); },
    select(id) { picked = id; ask(); },
    hover(id) { hovered = id; ask(); },
    setHome(point) { home = point; ask(); },
    /** Borders to draw in place of the coarse ones, each a flat [lon, lat, ...] list. */
    setLines(next) { finer = true; lines = next; ask(); },
    /** Outlines to pick out: the country or countries a page is about. */
    setShape(rings) { shape = rings; ask(); },
    /** Turns to a place and comes close enough for `reach` degrees around it to fill most of the view. */
    show({ lat, lon, reach }) { flyTo({ lat, lon }, Math.max(MIN_ZOOM, Math.min(maxZoom, 0.86 / Math.sin(Math.min(90, reach) * RAD)))); },
    flyTo,
    zoomBy,
    centre: () => unproject(view, 0, 0),
  };
}
