// Lane W: forecast. GFS forecast maps on a time slider, waves, click-to-read values and a
// point forecast for anywhere, with NWS text for US points. Importing this module does nothing;
// mountForecast() builds the panel, and nothing loads until a map layer is switched on or a
// point forecast is asked for.

import { safeSourceUrl } from "../sources/source-url.js";
import { createFramePlayer, SPEEDS } from "../weather/frames.js";
import { createGlobeImagery } from "../weather/globe.js";
import { ensurePane } from "../weather/raster.js";
import { buildPointChart, buildPointTable } from "./chart.js";
import { createSampler, decodeField } from "./field.js";
import { createFieldLayer, equirectDataUrl } from "./render.js";
import { FORECAST_API_PATH, FORECAST_STEPS, FORECAST_VARIABLES, forecastVariable, formatValue, legendStops, unitFor } from "./variables.js";

const PREFS_KEY = "live-map-forecast-v1";
const RUN_REFRESH_MS = 30 * 60_000;
const FIELD_CACHE = 12;
const GLOBE_KEY = "forecast";
// Rough boxes for the US and its territories, only to decide whether to offer NWS text.
const NWS_BOXES = [[24, -125, 50, -66], [51, -180, 72, -129], [18.5, -161, 22.5, -154], [17.5, -68, 18.7, -64.5], [13, 144, 21, 146.5], [-15, -171, -14, -169]];

async function defaultFetchJson(url, { signal } = {}) {
  const response = await fetch(url, { signal, headers: { accept: "application/json" } });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) throw new Error(body?.error || `HTTP ${response.status}`);
  return body;
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  for (const child of children) if (child != null) node.append(child);
  return node;
}

function link(href, text) {
  const url = safeSourceUrl(href);
  return url ? el("a", { href: url, target: "_blank", rel: "noopener noreferrer", text }) : el("span", { text });
}

const MAX_TIME_MS = 8.64e15;
function isValidTimeMs(ms) {
  return Number.isFinite(ms) && Math.abs(ms) <= MAX_TIME_MS;
}
const utc = (ms) => (isValidTimeMs(ms) ? `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC` : "unknown time");
function local(ms) {
  return isValidTimeMs(ms) ? new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(ms) : "unknown time";
}

export function inNwsArea(lat, lon) {
  return NWS_BOXES.some(([s, w, n, e]) => lat >= s && lat <= n && lon >= w && lon <= e);
}

/** Index of the step to open on: the latest valid time at or before now, else the first. */
export function stepAtOrBefore(times, ms) {
  let found = 0;
  times.forEach((t, i) => {
    if (t <= ms) found = i;
  });
  return found;
}

/**
 * @param {object} context see docs/EXPANSION_PLAN.md "Module contract"
 */
export function mountForecast({ map, L, getGlobe = () => null, host, getState = () => ({}), commands, announce = () => {}, fetchJson = defaultFetchJson, storage }) {
  if (!map || !L || !host) throw new Error("mountForecast needs map, L and host");
  const prefs = readPrefs();
  const reduceQuery = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
  const reducedMotion = () => Boolean(reduceQuery?.matches) || getState()?.reducedMotion === true;
  const globe = createGlobeImagery(getGlobe);
  const requests = new Map();
  const fields = new Map(); // `${var}:${run}:${fh}` -> decoded field
  let built = false;
  let destroyed = false;
  let dom = null;
  let run = null; // /api/forecast?product=run body
  let player = null;
  let layer = null;
  let shown = null; // decoded field on screen
  let probe = null;
  let error = null;
  let runTimer = null;
  let globeTimer = null;
  let globeWatch = null;
  let themeWatch = null;
  let picking = false;
  let lastChartState = null;
  let lastNwsState = null;
  const point = { series: null, nws: null, error: null, loading: false, nwsError: null };

  ensurePane(map, "forecast-field", 335);

  function readPrefs() {
    try {
      const parsed = JSON.parse(storage?.getItem?.(PREFS_KEY) || "{}");
      return {
        variable: forecastVariable(parsed.variable)?.id || "",
        units: parsed.units === "us" ? "us" : "metric",
        opacity: Number(parsed.opacity) >= 0.2 && Number(parsed.opacity) <= 1 ? Number(parsed.opacity) : 0.7,
        shadePressure: parsed.shadePressure === true,
        speed: SPEEDS[parsed.speed] ? parsed.speed : "1x",
      };
    } catch {
      return { variable: "", units: "metric", opacity: 0.7, shadePressure: false, speed: "1x" };
    }
  }
  function savePrefs() {
    try {
      storage?.setItem?.(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // Storage blocked: the choice lasts for this page only.
    }
  }

  const theme = () => (document.documentElement.dataset.theme === "light" ? "light" : "sensor");
  const variable = () => forecastVariable(prefs.variable);

  // ---------- requests ----------
  async function api(key, query) {
    requests.get(key)?.abort();
    const controller = new AbortController();
    requests.set(key, controller);
    try {
      const body = await fetchJson(`${FORECAST_API_PATH}?${query}`, { signal: controller.signal });
      if (!body || body.ok === false) throw new Error(body?.error || "Forecast service returned no data");
      return body;
    } finally {
      if (requests.get(key) === controller) requests.delete(key);
    }
  }
  const isAbort = (e) => e?.name === "AbortError";
  const message = (e) => String(e?.message || e).slice(0, 200);

  // ---------- map layer ----------
  function stepOf(time) {
    return run ? Math.round((time - Date.parse(run.runTime)) / 3_600_000) : null;
  }

  async function loadFrame(time, signal) {
    const v = variable();
    const fh = stepOf(time);
    if (!v || fh == null) return "missing";
    const key = `${v.id}:${run.run}:${fh}`;
    if (fields.has(key)) return "ready";
    try {
      const body = await fetchJson(`${FORECAST_API_PATH}?product=field&var=${v.id}&run=${run.run}&fh=${fh}`, { signal });
      if (!body || body.ok === false) throw new Error(body?.error || "no field");
      const decoded = decodeField(body);
      if (decoded.run !== run.run || decoded.fh !== fh || decoded.var !== v.id) throw new Error("field does not match the request");
      fields.set(key, decoded);
      while (fields.size > FIELD_CACHE) fields.delete(fields.keys().next().value);
      error = null;
      return "ready";
    } catch (err) {
      if (!isAbort(err)) error = `Forecast step +${fh} h unavailable: ${message(err)}`;
      return "missing";
    }
  }

  function contourLabel(level) {
    return prefs.units === "us" ? unitFor("hPa", "us").to(level).toFixed(2) : String(Math.round(level));
  }

  function displayFrame(time) {
    const v = variable();
    if (time == null || !v || !run) {
      shown = null;
      layer?.set(null);
      globe.set(GLOBE_KEY, null);
      render();
      return;
    }
    shown = fields.get(`${v.id}:${run.run}:${stepOf(time)}`) || null;
    const spec = shown ? { field: shown, variable: v, theme: theme(), label: contourLabel, fill: v.contours == null || prefs.shadePressure } : null;
    layer?.set(spec);
    if (probe) probe = readAt(probe.lat, probe.lon);
    pushGlobe(spec);
    render();
  }

  function pushGlobe(spec) {
    clearTimeout(globeTimer);
    const handle = getGlobe?.();
    if (!spec || !handle?.ok) {
      globe.set(GLOBE_KEY, null);
      return;
    }
    // Drawing the world image costs a few tens of milliseconds: only for the frame that stays.
    const apply = () => globe.set(GLOBE_KEY, { single: true, url: equirectDataUrl(spec), alpha: prefs.opacity, credit: "Forecast: NOAA GFS model output", order: 3 });
    if (player?.state().playing) globeTimer = setTimeout(apply, 900);
    else apply();
  }

  function onMapClick(event) {
    const { lat, lng } = event.latlng;
    const lon = ((((lng + 180) % 360) + 360) % 360) - 180;
    if (picking) {
      picking = false;
      map.getContainer().classList.remove("forecast-picking");
      loadPoint(lat, lon);
      return;
    }
    if (!shown) return;
    probe = readAt(lat, lon);
    announce(probe.text);
    render();
  }

  function readAt(lat, lon) {
    const v = variable();
    const value = shown && v ? createSampler(shown)(lat, lon) : null;
    const where = `${lat.toFixed(2)}, ${lon.toFixed(2)}`;
    return { lat, lon, value, text: `${v?.short || "Value"} at ${where}: ${value == null ? "no value here" : formatValue(value, v.base, prefs.units)}` };
  }

  function watchTheme() {
    if (themeWatch || typeof MutationObserver !== "function") return;
    themeWatch = new MutationObserver(() => {
      const s = player?.state();
      if (s?.shown != null) displayFrame(s.shown);
      if (point.series) render();
    });
    themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
  }

  async function refreshRun() {
    try {
      const body = await api("run", "product=run");
      if (!player) return;
      const changed = !run || run.run !== body.run;
      const previous = player.state().shown;
      run = body;
      error = null;
      if (changed) {
        const times = body.steps.map((s) => Date.parse(s.validTime));
        // A new run keeps the same valid time where it can; the first load opens at now.
        player.setFrames(times, { keepTime: false, startAt: previous ?? Date.now() });
      }
    } catch (err) {
      if (!isAbort(err)) error = `Forecast run unavailable: ${message(err)}`;
    }
    render();
  }

  function startLayer(id) {
    const v = forecastVariable(id);
    if (!v) return;
    const switching = Boolean(player);
    const keepTime = player?.state().shown;
    if (prefs.variable !== id) probe = null;
    prefs.variable = id;
    savePrefs();
    if (!layer) {
      layer = createFieldLayer({ map, L, pane: "forecast-field", opacity: prefs.opacity });
      layer.add();
      map.on("click", onMapClick);
      watchTheme();
    }
    player?.destroy();
    player = createFramePlayer({
      preload: 1,
      playAhead: 3,
      load: loadFrame,
      display: displayFrame,
      onChange: () => render(),
    });
    // Steps change in place without movement; with reduced motion, playback never runs faster than 0.5x.
    player.setSpeed(reducedMotion() ? "0.5x" : prefs.speed);
    if (switching && run) player.setFrames(run.steps.map((s) => Date.parse(s.validTime)), { keepTime: false, startAt: keepTime ?? Date.now() });
    else refreshRun();
    clearInterval(runTimer);
    runTimer = setInterval(() => { if (!document.hidden) refreshRun(); }, RUN_REFRESH_MS);
    if (!globeWatch) globeWatch = setInterval(() => globe.sync(), 3000);
    render();
  }

  function stopLayer() {
    prefs.variable = "";
    savePrefs();
    player?.destroy();
    player = null;
    requests.get("run")?.abort();
    clearInterval(runTimer);
    runTimer = null;
    clearInterval(globeWatch);
    globeWatch = null;
    clearTimeout(globeTimer);
    globe.set(GLOBE_KEY, null);
    layer?.remove();
    layer = null;
    if (!picking) map.off("click", onMapClick);
    themeWatch?.disconnect();
    themeWatch = null;
    fields.clear();
    shown = null;
    run = null; // the next layer must load frames again, even in the same model run
    probe = null;
    error = null;
    render();
  }

  // ---------- point forecast ----------
  async function loadPoint(lat, lon) {
    // An earlier point's NWS text must not land on this one, even when this point has no NWS request of its own.
    requests.get("nws")?.abort();
    const mine = { lat, lon };
    point.loading = true;
    point.error = null;
    point.nws = null;
    point.nwsError = null;
    point.at = mine;
    render();
    const q = `lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`;
    const nws = inNwsArea(lat, lon)
      ? api("nws", `product=nws&${q}`).then((body) => { if (point.at === mine) point.nws = body; }, (err) => { if (!isAbort(err) && point.at === mine) point.nwsError = `NWS text unavailable: ${message(err)}`; })
      : Promise.resolve();
    try {
      const series = await api("point", `product=point&${q}`);
      if (point.at !== mine) return null;
      point.series = series;
      announce(`Point forecast ready for ${lat.toFixed(2)}, ${lon.toFixed(2)}: ${point.series.steps.length} steps from the GFS run of ${utc(Date.parse(point.series.runTime))}.`);
    } catch (err) {
      if (isAbort(err) || point.at !== mine) return null;
      point.series = null;
      point.error = `Point forecast unavailable: ${message(err)}`;
      announce(point.error);
    } finally {
      // A newer request owns the loading flag while it runs.
      if (point.at === mine) point.loading = false;
    }
    await nws;
    if (!picking && !layer) map.off("click", onMapClick);
    render();
    return point.series;
  }

  function startPicking() {
    picking = true;
    map.off("click", onMapClick);
    map.on("click", onMapClick);
    map.getContainer().classList.add("forecast-picking");
    announce("Click the map to choose the point for the forecast. Press Escape to cancel.");
    render();
  }
  function stopPicking() {
    if (!picking) return;
    picking = false;
    map.getContainer().classList.remove("forecast-picking");
    if (!layer) map.off("click", onMapClick);
    render();
  }

  function clearPoint() {
    requests.get("point")?.abort();
    requests.get("nws")?.abort();
    Object.assign(point, { series: null, nws: null, error: null, loading: false, nwsError: null, at: null });
    render();
  }

  // ---------- DOM ----------
  function build() {
    host.classList.add("forecast-host");
    const root = el("section", { class: "forecast-panel", "aria-label": "Forecast" });
    const note = el("p", { class: "forecast-note", text: "Model forecasts from NOAA GFS, not observations. Every map shows the model run and the time it is valid for." });

    const select = el("select", { id: "forecast-variable", onchange: (e) => (e.target.value ? startLayer(e.target.value) : stopLayer()) });
    select.append(el("option", { value: "", text: "Off" }));
    for (const v of FORECAST_VARIABLES) select.append(el("option", { value: v.id, text: v.label }));
    const unitButtons = ["metric", "us"].map((id) => el("button", { type: "button", "aria-pressed": "false", "data-units": id, onclick: () => setUnits(id) }, id === "metric" ? "Metric" : "US"));
    const controls = el("div", { class: "forecast-row" }, el("label", { class: "forecast-field", for: "forecast-variable" }, "Map layer"), select, el("div", { class: "forecast-units", role: "group", "aria-label": "Units" }, ...unitButtons));

    const range = el("input", { type: "range", min: "0", max: String(FORECAST_STEPS.length - 1), step: "1", value: "0", "aria-label": "Forecast time", oninput: (e) => player?.goTo(Number(e.target.value)) });
    const play = el("button", { type: "button", class: "forecast-play", "aria-pressed": "false", onclick: () => player?.toggle() }, "Play");
    const speed = el("select", { "aria-label": "Playback speed", onchange: (e) => { prefs.speed = e.target.value; savePrefs(); player?.setSpeed(reducedMotion() ? "0.5x" : prefs.speed); } });
    for (const key of Object.keys(SPEEDS)) speed.append(el("option", { value: key, text: key, selected: key === prefs.speed }));
    const timeline = el("div", { class: "forecast-timeline", role: "group", "aria-label": "Forecast timeline" },
      el("button", { type: "button", "aria-label": "Previous forecast step", onclick: () => { player?.step(-1); announceStep(); } }, "Prev"),
      play,
      el("button", { type: "button", "aria-label": "Next forecast step", onclick: () => { player?.step(1); announceStep(); } }, "Next"),
      el("button", { type: "button", "aria-label": "Forecast step for now", onclick: () => goNow() }, "Now"),
      speed);
    const valid = el("p", { class: "forecast-valid", "aria-live": "polite" });
    const runLine = el("p", { class: "forecast-run" });
    const legend = el("div", { class: "forecast-legend" });
    const opacity = el("label", { class: "forecast-opacity" }, "Opacity ", el("input", { type: "range", min: "0.2", max: "1", step: "0.05", value: String(prefs.opacity), oninput: (e) => { prefs.opacity = Number(e.target.value); savePrefs(); layer?.setOpacity(prefs.opacity); const s = player?.state(); if (s?.shown != null && shown) pushGlobe({ field: shown, variable: variable(), theme: theme(), label: contourLabel, fill: variable()?.contours == null || prefs.shadePressure }); } }));
    const shade = el("label", { class: "forecast-check" }, el("input", { type: "checkbox", checked: prefs.shadePressure, onchange: (e) => { prefs.shadePressure = e.target.checked; savePrefs(); const s = player?.state(); if (s?.shown != null) displayFrame(s.shown); } }), " Shade pressure as well as isobars");
    const probeLine = el("p", { class: "forecast-probe", "aria-live": "polite" });
    const derived = el("p", { class: "forecast-note" });
    const layerError = el("p", { class: "forecast-error", role: "alert" });
    const layerBody = el("div", { class: "forecast-body" }, timeline, range, valid, runLine, legend, opacity, shade, probeLine, derived);

    const pointHead = el("h3", { class: "forecast-subtitle", text: "Forecast for a point" });
    const centre = el("button", { type: "button", onclick: () => { const c = map.getCenter(); loadPoint(c.lat, ((((c.lng + 180) % 360) + 360) % 360) - 180); } }, "Map centre");
    const pick = el("button", { type: "button", "aria-pressed": "false", onclick: () => (picking ? stopPicking() : startPicking()) }, "Pick on map");
    const clear = el("button", { type: "button", onclick: clearPoint }, "Clear");
    const pointStatus = el("p", { class: "forecast-note", "aria-live": "polite" });
    const pointError = el("p", { class: "forecast-error", role: "alert" });
    const chartHost = el("div", { class: "forecast-chart-host" });
    const nwsHost = el("div", { class: "forecast-nws" });
    const pointSection = el("section", { class: "forecast-point", "aria-label": "Point forecast" }, pointHead, el("div", { class: "forecast-row" }, centre, pick, clear), pointStatus, pointError, chartHost, nwsHost);

    const sources = el("details", { class: "forecast-sources" }, el("summary", { text: "Sources and licences" }),
      el("ul", {},
        el("li", {}, link("https://registry.opendata.aws/noaa-gfs-bdp-pds/", "NOAA GFS on AWS Open Data"), ": maps from the 1.0° files, cut by byte range. NOAA open data, attribution requested. Not endorsed by NOAA."),
        el("li", {}, link("https://nomads.ncep.noaa.gov/", "NOAA NOMADS grib filter"), ": point forecasts (0.25°) and GFS-Wave heights. US Government public domain."),
        el("li", {}, link("https://www.weather.gov/documentation/services-web-api", "NWS API"), ": forecast text for US points. US Government public domain.")),
      el("p", { class: "forecast-note", text: "Informational only. For warnings and safety decisions use the National Weather Service or your national weather service." }));

    root.append(el("h2", { class: "forecast-title", text: "Forecast" }), note, controls, layerError, layerBody, pointSection, sources);
    host.append(root);
    dom = { root, select, unitButtons, range, play, speed, valid, runLine, legend, shade, probeLine, derived, layerError, layerBody, pick, clear, pointStatus, pointError, chartHost, nwsHost };
    root.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && picking) {
        e.preventDefault();
        stopPicking();
      }
    });
    built = true;
  }

  function setUnits(id) {
    prefs.units = id === "us" ? "us" : "metric";
    savePrefs();
    const s = player?.state();
    if (s?.shown != null) displayFrame(s.shown);
    render();
  }

  function announceStep() {
    const s = player?.state();
    if (s?.requested != null) announce(`Forecast valid ${utc(s.requested)}`);
  }

  function goNow() {
    if (!player || !run) return null;
    const times = player.state().frames;
    player.pause();
    player.goTo(stepAtOrBefore(times, Date.now()));
    announceStep();
    return times[player.state().index];
  }

  function legendNode(v) {
    const stops = legendStops(v, theme());
    const unit = unitFor(v.base, prefs.units);
    const min = stops[0][0];
    const max = stops.at(-1)[0];
    const bar = el("div", { class: "forecast-ramp", role: "img", "aria-label": `Colour scale from ${formatValue(min, v.base, prefs.units)} to ${formatValue(max, v.base, prefs.units)}` });
    bar.style.background = `linear-gradient(to right, ${stops.map(([value, color]) => `${color} ${(((value - min) / (max - min)) * 100).toFixed(1)}%`).join(", ")})`;
    const ticks = el("div", { class: "forecast-ramp-ticks", "aria-hidden": "true" });
    const picks = [stops[0], stops[Math.floor(stops.length / 2)], stops.at(-1)];
    for (const [value] of picks) ticks.append(el("span", { text: unit.to(value).toFixed(unit.digits > 1 ? 1 : unit.digits) }));
    const extra = v.below ? ` Below ${formatValue(min, v.base, prefs.units)} is not coloured.` : "";
    return [bar, ticks, el("p", { class: "forecast-unit", text: `${v.label}, ${unit.label}.${extra}` })];
  }

  function render() {
    if (!built || destroyed) return;
    const v = variable();
    dom.select.value = v?.id || "";
    for (const b of dom.unitButtons) b.setAttribute("aria-pressed", String(b.dataset.units === prefs.units));
    dom.layerBody.hidden = !v;
    dom.layerError.textContent = v && error ? error : "";
    dom.layerError.hidden = !dom.layerError.textContent;
    if (v) {
      const s = player?.state();
      dom.range.max = String(Math.max(0, (s?.frames.length || 1) - 1));
      dom.range.value = String(Math.max(0, s?.index ?? 0));
      dom.range.disabled = !s || s.frames.length < 2;
      dom.range.setAttribute("aria-valuetext", s?.requested != null ? `valid ${utc(s.requested)}` : "loading");
      dom.play.textContent = s?.playing ? "Pause" : "Play";
      dom.play.setAttribute("aria-pressed", String(Boolean(s?.playing)));
      dom.speed.value = s?.speed || prefs.speed;
      if (shown) {
        const validMs = Date.parse(shown.validTime);
        let text = `Valid ${utc(validMs)} · ${local(validMs)} your time · +${shown.fh} h`;
        if (s?.requested != null && s.requested !== s.shown) text += s.requestedStatus === "missing" ? ` · step ${utc(s.requested)} could not be loaded` : ` · loading ${utc(s.requested)}`;
        dom.valid.textContent = text;
      } else {
        dom.valid.textContent = run ? (s?.requestedStatus === "missing" ? "This step could not be loaded." : "Loading forecast step…") : (error ? "" : "Finding the newest GFS run…");
      }
      const runMs = run ? Date.parse(run.runTime) : null;
      const ageH = runMs ? Math.round((Date.now() - runMs) / 3_600_000) : null;
      dom.runLine.textContent = run ? `${shown?.model || "NOAA GFS"} run ${utc(runMs)} (${ageH} h ago). Model output, not observations.` : "";
      dom.runLine.dataset.state = ageH != null && ageH > 18 ? "stale" : "ok";
      dom.legend.replaceChildren(...legendNode(v));
      dom.shade.hidden = v.contours == null;
      dom.derived.textContent = `How it is made: ${v.derived}`;
      dom.probeLine.textContent = probe ? probe.text : shown ? "Click the map to read the value at a point." : "";
    }
    dom.pick.setAttribute("aria-pressed", String(picking));
    dom.pick.textContent = picking ? "Cancel picking" : "Pick on map";
    dom.clear.hidden = !point.series && !point.error;
    dom.pointError.textContent = point.error || "";
    dom.pointError.hidden = !point.error;
    if (point.loading) dom.pointStatus.textContent = `Building the forecast for ${point.at.lat.toFixed(2)}, ${point.at.lon.toFixed(2)}. The first time for a place takes a few seconds.`;
    else if (picking) dom.pointStatus.textContent = "Click the map to choose a point. Escape cancels.";
    else if (point.series) {
      const s = point.series;
      const gaps = s.missing?.length ? ` ${s.missing.length} step${s.missing.length === 1 ? "" : "s"} could not be read and are left out.` : "";
      dom.pointStatus.textContent = `${s.lat.toFixed(2)}, ${s.lon.toFixed(2)}: ${s.model}, run ${utc(Date.parse(s.runTime))}. Times in your time zone.${gaps}`;
    } else dom.pointStatus.textContent = "Use the map centre or pick a point for a five-day chart.";
    const chartChanged = !lastChartState || lastChartState.series !== point.series || lastChartState.loading !== point.loading || lastChartState.units !== prefs.units;
    if (chartChanged) {
      lastChartState = { series: point.series, loading: point.loading, units: prefs.units };
      if (point.series && !point.loading) {
        const table = buildPointTable(point.series, { units: prefs.units });
        dom.chartHost.replaceChildren(buildPointChart(point.series, { units: prefs.units }), el("details", { class: "forecast-table-wrap" }, el("summary", { text: "Show the numbers as a table" }), table), el("p", { class: "forecast-note", text: point.series.derived }));
      } else if (!point.series) dom.chartHost.replaceChildren();
    }
    renderNws();
  }

  function renderNws() {
    const n = point.nws;
    const nwsChanged = !lastNwsState || lastNwsState.nws !== n || lastNwsState.nwsError !== point.nwsError || lastNwsState.loading !== point.loading;
    if (!nwsChanged) return;
    lastNwsState = { nws: n, nwsError: point.nwsError, loading: point.loading };
    if (point.nwsError) {
      dom.nwsHost.replaceChildren(el("p", { class: "forecast-error", text: point.nwsError }));
      return;
    }
    if (!n || point.loading) {
      dom.nwsHost.replaceChildren();
      return;
    }
    if (!n.available) {
      dom.nwsHost.replaceChildren(el("p", { class: "forecast-note", text: n.reason }));
      return;
    }
    const list = el("dl", { class: "forecast-nws-list" });
    for (const p of n.periods.slice(0, 6)) list.append(el("dt", { text: p.name }), el("dd", { text: p.detailedForecast || p.shortForecast || "" }));
    dom.nwsHost.replaceChildren(el("details", { class: "forecast-nws-details" },
      el("summary", { text: `NWS forecast text${n.place ? ` near ${n.place}` : ""}` }),
      el("p", { class: "forecast-note", text: `Written by the NWS ${n.office || ""} office${n.updated ? `, updated ${utc(Date.parse(n.updated))}` : ""}. This is the forecasters' text, separate from the GFS chart above.` }),
      list,
      link(n.link, "Full forecast at weather.gov")));
  }

  // ---------- commands ----------
  function statusReport() {
    const s = player?.state();
    const v = variable();
    return {
      open: built && !host.hidden,
      layer: v ? { id: v.id, label: v.label, units: prefs.units } : null,
      run: run ? { run: run.run, runTime: run.runTime } : null,
      shown: shown ? { validTime: shown.validTime, fh: shown.fh, model: shown.model, min: shown.min, max: shown.max, base: shown.base } : null,
      requested: s?.requested != null ? new Date(s.requested).toISOString() : null,
      playing: Boolean(s?.playing),
      missingSteps: s ? s.missing.map((t) => new Date(t).toISOString()) : [],
      probe: probe ? { lat: probe.lat, lon: probe.lon, value: probe.value, text: probe.text } : null,
      error,
      point: point.series ? { lat: point.series.lat, lon: point.series.lon, runTime: point.series.runTime, steps: point.series.steps.length, missing: point.series.missing.length } : null,
      globe: globe.active(),
    };
  }

  const registered = [];
  function register(spec) {
    if (!commands?.register) return;
    const off = commands.register(spec);
    registered.push(typeof off === "function" ? off : null);
  }
  const ids = FORECAST_VARIABLES.map((v) => v.id);
  register({
    name: "forecast.open",
    title: "Open the forecast",
    description: "Open the forecast panel: GFS forecast maps on a 5-day time slider, waves, and point forecasts.",
    input: { type: "object", properties: {}, additionalProperties: false },
    effect: "view",
    run() {
      openPanel();
      return statusReport();
    },
  });
  register({
    name: "forecast.show",
    title: "Show a forecast map",
    description: `Show a GFS forecast map layer (${ids.join(", ")}), or 'off' to remove it. Optional units: metric or us.`,
    input: { type: "object", required: ["layer"], properties: { layer: { type: "string", enum: [...ids, "off"] }, units: { type: "string", enum: ["metric", "us"] } }, additionalProperties: false },
    effect: "view",
    run(input) {
      openPanel();
      if (input.units) setUnits(input.units);
      if (input.layer === "off") stopLayer();
      else startLayer(input.layer);
      return statusReport();
    },
  });
  register({
    name: "forecast.time",
    title: "Set the forecast time",
    description: "Move the forecast map to a valid time: an ISO 8601 UTC time (the latest step at or before it), 'now', or hours ahead of now with 'hours'. Steps are 3 h apart, up to 120 h after the run.",
    input: { type: "object", properties: { time: { type: "string", maxLength: 40 }, hours: { type: "number", minimum: 0, maximum: 120 } }, additionalProperties: false },
    effect: "view",
    run(input = {}) {
      if (!player || !run) return { ok: false, error: "No forecast layer is on. Run forecast.show first." };
      const times = player.state().frames;
      let target;
      if (input.hours != null) target = Date.now() + input.hours * 3_600_000;
      else if (!input.time || String(input.time).toLowerCase() === "now") target = Date.now();
      else {
        target = Date.parse(input.time);
        if (!Number.isFinite(target) || !/Z$|[+-]\d\d:?\d\d$/.test(input.time)) return { ok: false, error: "time must be ISO 8601 with a zone, for example 2026-12-18T12:00Z" };
      }
      if (target < times[0]) return { ok: false, error: `The forecast starts at ${new Date(times[0]).toISOString()}` };
      player.pause();
      player.goTo(stepAtOrBefore(times, target));
      const requested = player.state().requested;
      return { ok: true, requested: new Date(requested).toISOString(), fh: stepOf(requested) };
    },
  });
  register({
    name: "forecast.point",
    title: "Forecast for a point",
    description: "Build a five-day GFS forecast for a point (default: the map centre): temperature, wind, gust, precipitation, cloud and pressure, plus NWS forecast text for US points. Takes a few seconds the first time.",
    input: { type: "object", properties: { lat: { type: "number", minimum: -90, maximum: 90 }, lon: { type: "number", minimum: -180, maximum: 180 } }, additionalProperties: false },
    effect: "read",
    async run(input = {}) {
      openPanel();
      const c = map.getCenter();
      const lat = input.lat ?? c.lat;
      const lon = input.lon ?? ((((c.lng + 180) % 360) + 360) % 360) - 180;
      const series = await loadPoint(lat, lon);
      if (!series) return { ok: false, error: point.error || "Point forecast unavailable" };
      const first = series.steps[0];
      return {
        ok: true,
        lat: series.lat,
        lon: series.lon,
        model: series.model,
        runTime: series.runTime,
        steps: series.steps.map((s) => ({ validTime: s.validTime, temp: s.temp, wind: s.wind, windFrom: s.windFrom, gust: s.gust, precip: s.precip, precipHours: s.precipHours, cloud: s.cloud, pressure: s.pressure })),
        units: series.units,
        summary: first ? `At ${first.validTime}: ${formatValue(first.temp, "C", prefs.units)}, wind ${formatValue(first.wind, "ms", prefs.units)}` : null,
        nws: point.nws?.available ? { place: point.nws.place, periods: point.nws.periods.slice(0, 4).map((p) => ({ name: p.name, text: p.shortForecast })) } : null,
      };
    },
  });
  register({
    name: "forecast.status",
    title: "Forecast status",
    description: "Report the forecast layer, model run, valid time shown, missing steps, the last map reading and the point forecast.",
    input: { type: "object", properties: {}, additionalProperties: false },
    effect: "read",
    run: () => statusReport(),
  });

  function openPanel() {
    if (!built) build();
    host.hidden = false;
    // A layer remembered from last time starts only when the panel is opened.
    if (prefs.variable && !player) startLayer(prefs.variable);
    render();
  }

  return {
    open: openPanel,
    close() {
      // Closing the panel keeps the map layer; forecast.show with 'off' removes it.
      stopPicking();
      host.hidden = true;
    },
    status: statusReport,
    destroy() {
      if (destroyed) return;
      const remembered = prefs.variable;
      stopLayer();
      prefs.variable = remembered;
      savePrefs();
      stopPicking();
      map.off("click", onMapClick);
      for (const controller of requests.values()) controller.abort();
      requests.clear();
      globe.destroy();
      for (const off of registered) off?.();
      destroyed = true;
      dom?.root.remove();
      host.classList.remove("forecast-host");
    },
  };
}
