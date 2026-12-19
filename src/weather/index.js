// Lane C: weather. Radar frames with a timeline, satellite and precipitation imagery,
// animated GFS wind and NWS warning polygons. Importing this module does nothing;
// mountWeather() builds the panel, and nothing loads until a layer is switched on.

import { createAlertLayer, ALERT_SEVERITY_LEGEND } from "./alerts.js";
import { createFramePlayer, SPEEDS } from "./frames.js";
import { createGlobeImagery } from "./globe.js";
import { ALERTS, RADAR, RADAR_LEGEND, SATELLITE_PRODUCTS, WEATHER_API_PATH, WIND, WIND_LEGEND, gibsTimeValue, radarTileUrl, satelliteProduct, satelliteTileUrl } from "./providers.js";
import { createTileGroup, createTimedTiles, ensurePane } from "./raster.js";
import { RADAR_REGIONS, REGION_SOURCES, geometTemplate, radarRegion, regionMembers, regionSlots, siteTileUrl } from "./regions.js";
import { formatAge, formatLocal, formatUtc, frameAge, frameAtOrBefore, fromUtcInputValue, iemStamp, isoUtc, parseUtc, toUtcInputValue } from "./time.js";
import { checkWindField, describeWind } from "./wind-grid.js";
import { createWindParticles } from "./wind-particles.js";

const PREFS_KEY = "live-map-weather-v1";
const REFRESH = Object.freeze({ regional: 150_000, radar: 150_000, satellite: 600_000, wind: 3_600_000, alerts: 180_000, clock: 30_000 });
const LAYERS = Object.freeze(["radar", "regional", "satellite", "wind", "alerts"]);
const REGION_IDS = RADAR_REGIONS.map((r) => r.id);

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
  return el("a", { href, target: "_blank", rel: "noopener noreferrer", text });
}

function gradient(stops, unitLabel) {
  const bar = el("div", { class: "weather-ramp", role: "img", "aria-label": `Colour scale from ${stops[0][0]} to ${stops.at(-1)[0]} ${unitLabel}` });
  bar.style.background = `linear-gradient(to right, ${stops.map(([, color], i) => `${color} ${Math.round((i / (stops.length - 1)) * 100)}%`).join(", ")})`;
  const ticks = el("div", { class: "weather-ramp-ticks", "aria-hidden": "true" });
  const pick = [stops[0], stops[Math.floor(stops.length / 2)], stops.at(-1)];
  for (const [value] of pick) ticks.append(el("span", { text: String(value) }));
  return el("div", { class: "weather-ramp-wrap" }, bar, ticks, el("p", { class: "weather-unit", text: unitLabel }));
}

/**
 * @param {object} context see docs/EXPANSION_PLAN.md "Module contract"
 */
export function mountWeather({ map, L, getGlobe = () => null, host, getState = () => ({}), commands, announce = () => {}, fetchJson = defaultFetchJson, storage }) {
  if (!map || !L || !host) throw new Error("mountWeather needs map, L and host");
  const prefs = readPrefs();
  const reduceQuery = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
  const reducedMotion = () => Boolean(reduceQuery?.matches) || getState()?.reducedMotion === true;
  const globe = createGlobeImagery(getGlobe);
  const timers = new Map();
  const requests = new Map();
  let built = false;
  let destroyed = false;
  let globeWatch = null;
  let clock = null;
  let dom = null;

  ensurePane(map, "weather-satellite", 330);
  ensurePane(map, "weather-radar", 340);

  // ---------- persistence (preferences only; never keys) ----------
  function readPrefs() {
    try {
      const parsed = JSON.parse(storage?.getItem?.(PREFS_KEY) || "{}");
      return {
        radar: { on: parsed.radar?.on === true, opacity: clampOpacity(parsed.radar?.opacity, 0.75) },
        regional: { regions: Array.isArray(parsed.regional?.regions) ? parsed.regional.regions.filter((id) => REGION_IDS.includes(id)) : [] },
        satellite: { layer: satelliteProduct(parsed.satellite?.layer)?.id || "", opacity: clampOpacity(parsed.satellite?.opacity, 0.7) },
        wind: { on: parsed.wind?.on === true, opacity: clampOpacity(parsed.wind?.opacity, 0.85) },
        alerts: { on: parsed.alerts?.on === true },
        speed: SPEEDS[parsed.speed] ? parsed.speed : "1x",
      };
    } catch {
      return { radar: { on: false, opacity: 0.75 }, regional: { regions: [] }, satellite: { layer: "", opacity: 0.7 }, wind: { on: false, opacity: 0.85 }, alerts: { on: false }, speed: "1x" };
    }
  }
  function clampOpacity(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) && n >= 0.1 && n <= 1 ? n : fallback;
  }
  function savePrefs() {
    try {
      storage?.setItem?.(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // Storage blocked: the choice lasts for this page only.
    }
  }

  // ---------- requests ----------
  async function api(key, query) {
    requests.get(key)?.abort();
    const controller = new AbortController();
    requests.set(key, controller);
    try {
      const body = await fetchJson(`${WEATHER_API_PATH}?${query}`, { signal: controller.signal });
      if (!body || body.ok === false) throw new Error(body?.error || "Weather service returned no data");
      return body;
    } finally {
      if (requests.get(key) === controller) requests.delete(key);
    }
  }
  function isAbort(error) {
    return error?.name === "AbortError";
  }
  function every(key, ms, fn) {
    clearInterval(timers.get(key));
    timers.set(key, setInterval(() => {
      if (!document.hidden) fn();
    }, ms));
  }
  function stopTimer(key) {
    clearInterval(timers.get(key));
    timers.delete(key);
  }

  // ---------- timed imagery (radar and satellite share one controller) ----------
  function createTimedController(kind) {
    let renderer = null;
    let player = null;
    let frames = [];
    let product = null;
    let error = null;
    let lastLoadedAt = null;
    let globeTimer = null;
    const globeKey = kind;
    const coverage = kind === "radar" ? L.rectangle([[RADAR.coverage.south, RADAR.coverage.west], [RADAR.coverage.north, RADAR.coverage.east]], { fill: false, weight: 1.5, dashArray: "6 6", interactive: false, className: "weather-coverage-outline" }) : null;

    function urlFor(time) {
      return kind === "radar" ? radarTileUrl(iemStamp(time)) : satelliteTileUrl(product, gibsTimeValue(product, time));
    }

    function staleAfter() {
      return kind === "radar" ? RADAR.staleAfterMs : product?.staleAfterMs || 3_600_000;
    }

    function pushGlobe(time) {
      clearTimeout(globeTimer);
      globeTimer = null;
      if (time == null) {
        globe.set(globeKey, null);
        return;
      }
      const spec = { url: urlFor(time), maxLevel: kind === "radar" ? RADAR.maxNativeZoom : product.maxNativeZoom, alpha: kind === "radar" ? prefs.radar.opacity : prefs.satellite.opacity, credit: kind === "radar" ? RADAR.attribution : product.attribution, order: kind === "radar" ? 2 : 1 };
      // While playing, only the frame the player settles on reaches the globe.
      if (player?.state().playing) {
        globeTimer = setTimeout(() => {
          globeTimer = null;
          if (!player || destroyed) return;
          globe.set(globeKey, spec);
        }, 900);
      } else globe.set(globeKey, spec);
    }

    function start(selected) {
      stop();
      product = kind === "satellite" ? satelliteProduct(selected) : RADAR;
      if (!product) return;
      error = null;
      renderer = createTimedTiles({
        map,
        L,
        urlFor,
        pane: kind === "radar" ? "weather-radar" : "weather-satellite",
        maxNativeZoom: product.maxNativeZoom,
        large: kind === "radar",
        bounds: kind === "radar" ? L.latLngBounds([RADAR.coverage.south, RADAR.coverage.west], [RADAR.coverage.north, RADAR.coverage.east]) : undefined,
        attribution: product.attribution,
        className: `weather-tiles weather-tiles-${kind}`,
        opacity: kind === "radar" ? prefs.radar.opacity : prefs.satellite.opacity,
      });
      player = createFramePlayer({
        // Tiles take a second or two each way, so playback loads several frames at once.
        playAhead: 6,
        load: (time, signal) => renderer.load(time, signal),
        display: (time) => {
          renderer.display(time);
          pushGlobe(time);
        },
        prune: (keep) => renderer.prune(keep),
        onChange: () => render(),
      });
      player.setSpeed(prefs.speed);
      coverage?.addTo(map);
      refresh();
      every(kind, kind === "radar" ? REFRESH.radar : REFRESH.satellite, refresh);
      render();
    }

    async function refresh() {
      const query = kind === "radar" ? "product=radar" : `product=satellite&layer=${encodeURIComponent(product.id)}`;
      try {
        const body = await api(kind, query);
        if (!player) return;
        const times = (body.frames || []).map(parseUtc).filter((t) => t !== null);
        error = times.length ? null : "The provider listed no frames for the last hours";
        const state = player.state();
        const atLatest = state.index < 0 || state.index === state.frames.length - 1;
        frames = times;
        lastLoadedAt = Date.now();
        player.setFrames(times, { keepTime: !atLatest });
      } catch (err) {
        if (isAbort(err)) return;
        error = `Frame list unavailable: ${String(err?.message || err).slice(0, 160)}`;
      }
      render();
    }

    function stop() {
      stopTimer(kind);
      clearTimeout(globeTimer);
      globeTimer = null;
      requests.get(kind)?.abort();
      player?.destroy();
      renderer?.destroy();
      player = null;
      renderer = null;
      frames = [];
      product = null;
      coverage?.remove();
      globe.set(globeKey, null);
    }

    function describe(now = Date.now()) {
      if (!player) return { on: false };
      const s = player.state();
      const latest = frames.length ? frames.at(-1) : null;
      const age = frameAge(latest, now, staleAfter());
      return {
        on: true,
        product: product.id,
        name: product.name,
        frames: frames.length,
        shown: s.shown != null ? (product.period === "P1D" ? new Date(s.shown).toISOString().slice(0, 10) : isoUtc(s.shown)) : null,
        requested: s.requested != null ? isoUtc(s.requested) : null,
        requestedStatus: s.requestedStatus,
        playing: s.playing,
        speed: s.speed,
        latest: latest != null ? isoUtc(latest) : null,
        age: age.state,
        ageLabel: age.label,
        missingFrames: s.missing.map(isoUtc),
        error,
        listLoadedAt: lastLoadedAt ? isoUtc(lastLoadedAt) : null,
        coverage: kind === "radar" ? RADAR.coverage.label : product.coverage,
        source: { publisher: product.publisher, url: product.sourceUrl, license: product.license, licenseUrl: product.licenseUrl },
      };
    }

    return {
      start,
      stop,
      refresh,
      describe,
      get player() { return player; },
      get product() { return product; },
      get frames() { return frames; },
      setOpacity(value) {
        renderer?.setOpacity(value);
        const s = player?.state();
        if (s?.shown != null) pushGlobe(s.shown);
      },
      goToTime(ms) {
        if (!player || !frames.length) return null;
        const index = frameAtOrBefore(frames, ms);
        if (index < 0) return null;
        player.pause();
        player.goTo(index);
        return frames[index];
      },
    };
  }

  const radar = createTimedController("radar");
  const satellite = createTimedController("satellite");

  // ---------- radar outside the lower 48 (regions.js) ----------
  function createRegionalController() {
    let player = null;
    let group = null;
    let outlines = null;
    let error = null;
    let lastLoadedAt = null;
    let frames = [];
    let globeTimer = null;
    const parts = new Map(); // member key -> { member, renderer }
    const product = { id: "regional", period: "PT10M", name: "Radar outside the lower 48" };

    function globeSpec(member, slot) {
      const scan = member.scanFor(slot);
      if (scan == null) return null;
      const wms = member.region.kind === "wms";
      return { url: wms ? geometTemplate(member.region, scan) : siteTileUrl(member.site.id, scan), maxLevel: wms ? 10 : RADAR.maxNativeZoom, alpha: prefs.radar.opacity, credit: REGION_SOURCES[member.region.kind].attribution, order: 2 };
    }

    function pushGlobe(slot) {
      clearTimeout(globeTimer);
      globeTimer = null;
      const apply = () => { for (const { member } of parts.values()) globe.set(`regional:${member.key}`, slot == null ? null : globeSpec(member, slot)); };
      if (player?.state().playing) {
        globeTimer = setTimeout(() => {
          globeTimer = null;
          if (!player || destroyed) return;
          apply();
        }, 900);
      } else apply();
    }

    function rebuild(loaded) {
      const members = regionMembers(loaded);
      const keep = new Set(members.map((m) => m.key));
      for (const [key, part] of parts) {
        if (keep.has(key)) continue;
        part.renderer.destroy();
        globe.set(`regional:${key}`, null);
        parts.delete(key);
      }
      for (const member of members) {
        const existing = parts.get(member.key);
        if (existing) {
          // New scan lists only add newer scans, so the layers already loaded for older slots stay right.
          existing.member.scanFor = member.scanFor;
          continue;
        }
        const ref = { member };
        const wms = member.region.kind === "wms";
        const b = member.bounds;
        ref.renderer = createTimedTiles({
          map,
          L,
          pane: "weather-radar",
          maxNativeZoom: wms ? 10 : RADAR.maxNativeZoom,
          large: !wms,
          bounds: L.latLngBounds([b.south, b.west], [b.north, b.east]),
          attribution: REGION_SOURCES[member.region.kind].attribution,
          className: "weather-tiles weather-tiles-regional",
          opacity: prefs.radar.opacity,
          urlFor: wms ? undefined : (slot) => siteTileUrl(member.site.id, ref.member.scanFor(slot)),
          wmsFor: wms ? (slot) => ({ url: "https://geo.weather.gc.ca/geomet", params: { layers: member.region.layer, styles: member.region.style, format: "image/png", transparent: true, version: "1.3.0", time: isoUtc(ref.member.scanFor(slot)) } }) : undefined,
        });
        parts.set(member.key, ref);
      }
      group = createTileGroup([...parts.values()].map((ref) => ({ renderer: ref.renderer, has: (slot) => ref.member.scanFor(slot) != null })));
      outlines?.clearLayers();
      for (const member of members) {
        if (member.site) L.circle([member.site.lat, member.site.lon], { radius: 460_000, fill: false, weight: 1.5, dashArray: "6 6", interactive: false, className: "weather-coverage-outline" }).addTo(outlines);
        else L.rectangle([[member.bounds.south, member.bounds.west], [member.bounds.north, member.bounds.east]], { fill: false, weight: 1.5, dashArray: "6 6", interactive: false, className: "weather-coverage-outline" }).addTo(outlines);
      }
    }

    async function refresh() {
      const mine = player;
      const ids = prefs.regional.regions.slice();
      const results = await Promise.allSettled(ids.map((id) => api(`regional:${id}`, `product=radar-region&region=${id}`)));
      if (!player || player !== mine) return;
      const loaded = [];
      const errors = [];
      results.forEach((result, i) => {
        const region = radarRegion(ids[i]);
        if (result.status === "fulfilled") {
          const body = result.value;
          const times = (list) => (list || []).map(parseUtc).filter((t) => t !== null);
          loaded.push({ region, frames: times(body.frames), sites: (body.sites || []).map((site) => ({ ...site, scans: times(site.scans) })), body });
          for (const site of body.sites || []) if (site.error) errors.push(`${region.name} ${site.id}: ${site.error}`);
        } else if (!isAbort(result.reason)) {
          errors.push(`${region.name}: ${String(result.reason?.message || result.reason).slice(0, 120)}`);
        }
      });
      error = errors.length ? `Some radar is unavailable: ${errors.join("; ")}` : null;
      lastLoadedAt = Date.now();
      rebuild(loaded);
      const state = player.state();
      const atLatest = state.index < 0 || state.index === state.frames.length - 1;
      frames = regionSlots(Date.now());
      player.setFrames(frames, { keepTime: !atLatest });
      render();
    }

    function start() {
      stop();
      if (!prefs.regional.regions.length) return;
      outlines = L.layerGroup().addTo(map);
      player = createFramePlayer({
        playAhead: 4,
        load: (slot, signal) => (group ? group.load(slot, signal) : Promise.resolve("missing")),
        display: (slot) => {
          group?.display(slot);
          pushGlobe(slot);
        },
        prune: (keep) => group?.prune(keep),
        onChange: () => render(),
      });
      player.setSpeed(prefs.speed);
      refresh();
      every("regional", REFRESH.regional, refresh);
      render();
    }

    function stop() {
      stopTimer("regional");
      clearTimeout(globeTimer);
      globeTimer = null;
      for (const id of REGION_IDS) requests.get(`regional:${id}`)?.abort();
      player?.destroy();
      player = null;
      for (const [key, part] of parts) {
        part.renderer.destroy();
        globe.set(`regional:${key}`, null);
      }
      parts.clear();
      group = null;
      outlines?.remove();
      outlines = null;
      frames = [];
      error = null;
    }

    function describe(now = Date.now()) {
      if (!player) return { on: false };
      const s = player.state();
      const scans = s.shown == null ? [] : [...parts.values()].map(({ member }) => ({ label: member.label, scan: member.scanFor(s.shown) != null ? isoUtc(member.scanFor(s.shown)) : null }));
      const newest = [...parts.values()].map(({ member }) => member.scanFor(frames.at(-1) ?? now)).filter((t) => t != null);
      const age = frameAge(newest.length ? Math.max(...newest) : null, now, RADAR.staleAfterMs);
      return {
        on: true,
        regions: prefs.regional.regions.slice(),
        frames: frames.length,
        shown: s.shown != null ? isoUtc(s.shown) : null,
        requested: s.requested != null ? isoUtc(s.requested) : null,
        requestedStatus: s.requestedStatus,
        playing: s.playing,
        speed: s.speed,
        latest: frames.length ? isoUtc(frames.at(-1)) : null,
        age: age.state,
        ageLabel: newest.length ? `Newest scan ${age.label}` : "No scans in the last two hours",
        missingFrames: s.missing.map(isoUtc),
        scans,
        error,
        listLoadedAt: lastLoadedAt ? isoUtc(lastLoadedAt) : null,
        coverage: prefs.regional.regions.map((id) => radarRegion(id)?.name).join(", "),
        sources: [...new Set(prefs.regional.regions.map((id) => radarRegion(id)?.kind))].map((kind) => REGION_SOURCES[kind]),
      };
    }

    return {
      start,
      stop,
      refresh,
      describe,
      get player() { return player; },
      get product() { return player ? product : null; },
      get frames() { return frames; },
      setOpacity(value) {
        for (const part of parts.values()) part.renderer.setOpacity(value);
        const s = player?.state();
        if (s?.shown != null) pushGlobe(s.shown);
      },
      goToTime(ms) {
        if (!player || !frames.length) return null;
        const index = frameAtOrBefore(frames, ms);
        if (index < 0) return null;
        player.pause();
        player.goTo(index);
        return frames[index];
      },
    };
  }
  const regional = createRegionalController();

  // ---------- wind ----------
  const wind = {
    particles: null,
    field: null,
    error: null,
    probe: null,
    async start() {
      this.error = null;
      map.on("click", onProbe);
      reduceQuery?.addEventListener?.("change", onMotionChange);
      await this.refresh();
      if (!prefs.wind.on || destroyed) return;
      every("wind", REFRESH.wind, () => this.refresh());
    },
    async refresh() {
      try {
        const body = await api("wind", "product=wind");
        const check = checkWindField(body.field);
        if (!check.valid) throw new Error(`wind field rejected: ${check.errors.join(", ")}`);
        if (body.field.synthetic) throw new Error("synthetic field refused on the live path");
        if (!prefs.wind.on || destroyed) return;
        this.field = body.field;
        this.error = null;
        if (!this.particles) {
          this.particles = createWindParticles({ map, field: this.field, reducedMotion, opacity: prefs.wind.opacity });
          this.particles.start();
        } else {
          this.particles.setField(this.field);
        }
      } catch (err) {
        if (isAbort(err)) return;
        this.error = `Wind unavailable: ${String(err?.message || err).slice(0, 200)}. The layer stays off rather than show invented wind.`;
      }
      render();
    },
    stop() {
      stopTimer("wind");
      requests.get("wind")?.abort();
      map.off("click", onProbe);
      reduceQuery?.removeEventListener?.("change", onMotionChange);
      this.particles?.destroy();
      this.particles = null;
      this.field = null;
      this.probe = null;
    },
    describe(now = Date.now()) {
      if (!prefs.wind.on) return { on: false };
      const f = this.field;
      const valid = f ? parseUtc(f.validTime) : null;
      const run = f ? parseUtc(f.runTime) : null;
      const age = frameAge(run, now, WIND.staleAfterMs);
      return {
        on: true,
        model: f?.model || null,
        runTime: f?.runTime || null,
        validTime: f?.validTime || null,
        forecastLeadHours: f?.forecastLeadHours ?? null,
        validOffset: valid != null ? `${valid >= now ? "in" : ""} ${formatAge(Math.abs(valid - now))}${valid < now ? " ago" : ""}`.trim() : null,
        resolution: f?.gridResolution || null,
        animated: Boolean(this.particles?.isAnimating()),
        reducedMotion: reducedMotion(),
        age: f ? age.state : "missing",
        ageLabel: f ? `Model run ${formatAge(age.ageMs)} old${age.state === "stale" ? " (STALE)" : ""}` : null,
        error: this.error,
        probe: this.probe,
        source: { publisher: WIND.publisher, url: WIND.sourceUrl, license: WIND.license, licenseUrl: WIND.licenseUrl },
      };
    },
  };

  function onProbe(event) {
    if (!wind.particles) return;
    const w = wind.particles.sampleAt(event.latlng.lat, event.latlng.lng);
    if (!w) {
      wind.probe = { lat: event.latlng.lat, lon: event.latlng.lng, text: "No wind value here" };
    } else {
      const d = describeWind(w.u, w.v);
      wind.probe = { lat: event.latlng.lat, lon: event.latlng.lng, speed: Number(d.speed.toFixed(1)), fromDeg: Math.round(d.fromDeg), text: `${d.speed.toFixed(1)} m/s from ${d.fromCompass} (${Math.round(d.fromDeg)}°)` };
    }
    render();
  }

  function onMotionChange() {
    wind.particles?.refreshMotion();
    render();
  }

  // ---------- alerts ----------
  const alertLayer = createAlertLayer({ map, L, formatTime: (value) => {
    const ms = parseUtc(value) ?? Date.parse(value);
    return Number.isFinite(ms) ? `${formatUtc(ms)} (${formatLocal(ms)})` : String(value);
  } });
  const alerts = {
    info: null,
    error: null,
    async start() {
      await this.refresh();
      if (!prefs.alerts.on || destroyed) return;
      every("alerts", REFRESH.alerts, () => this.refresh());
    },
    async refresh() {
      try {
        const body = await api("alerts", "product=alerts");
        if (!prefs.alerts.on || destroyed) return;
        alertLayer.set(body.collection);
        this.info = { total: body.total, drawn: body.collection.features.length, withoutPolygon: body.withoutPolygon, loadedAt: body.generatedAt, stale: body.stale === true, staleSince: body.staleSince || null, refreshError: body.refreshError || null };
        this.error = null;
      } catch (err) {
        if (isAbort(err)) return;
        this.error = `Alerts unavailable: ${String(err?.message || err).slice(0, 160)}`;
      }
      render();
    },
    stop() {
      stopTimer("alerts");
      requests.get("alerts")?.abort();
      alertLayer.clear();
      this.info = null;
    },
  };

  // ---------- switching layers ----------
  function setLayer(name, on, options = {}) {
    if (name === "radar") {
      prefs.radar.on = on;
      if (on && !radar.player) radar.start();
      if (!on) radar.stop();
    } else if (name === "regional") {
      const ids = on ? (options.regions?.length ? options.regions : prefs.regional.regions.length ? prefs.regional.regions : REGION_IDS.filter((id) => id !== "canada")).filter((id) => REGION_IDS.includes(id)) : [];
      const changed = ids.join(",") !== prefs.regional.regions.join(",") || !regional.player;
      prefs.regional.regions = ids;
      if (!ids.length) regional.stop();
      else if (changed) regional.start();
    } else if (name === "satellite") {
      const id = on ? satelliteProduct(options.product || prefs.satellite.layer || SATELLITE_PRODUCTS[0].id)?.id || "" : "";
      const changed = id !== (satellite.product?.id || "");
      prefs.satellite.layer = id;
      if (!id) satellite.stop();
      else if (changed) satellite.start(id);
    } else if (name === "wind") {
      prefs.wind.on = on;
      if (on && !wind.particles && !requests.has("wind")) wind.start();
      if (!on) wind.stop();
    } else if (name === "alerts") {
      prefs.alerts.on = on;
      if (on && !alerts.info && !requests.has("alerts")) alerts.start();
      if (!on) alerts.stop();
    }
    if (dom) {
      // A command or the agent can switch layers too, so the boxes follow the state.
      dom.radarToggle.checked = prefs.radar.on;
      for (const box of dom.regionBoxes) box.checked = prefs.regional.regions.includes(box.value);
      dom.windToggle.checked = prefs.wind.on;
      dom.alertToggle.checked = prefs.alerts.on;
      dom.satSelect.value = prefs.satellite.layer;
    }
    savePrefs();
    updateGlobeWatch();
    updateClock();
    render();
  }

  function anyOn() {
    return prefs.radar.on || prefs.regional.regions.length > 0 || Boolean(prefs.satellite.layer) || prefs.wind.on || prefs.alerts.on;
  }

  // The globe may be created after the panel opens; check now and then while imagery is on.
  function updateGlobeWatch() {
    const need = Boolean(radar.player || satellite.player || regional.player);
    if (need && !globeWatch) globeWatch = setInterval(() => globe.sync(), 3000);
    if (!need && globeWatch) {
      clearInterval(globeWatch);
      globeWatch = null;
    }
  }

  function updateClock() {
    if (anyOn() && !clock) clock = setInterval(() => render(), REFRESH.clock);
    if (!anyOn() && clock) {
      clearInterval(clock);
      clock = null;
    }
  }

  // ---------- DOM ----------
  function timeline(kind, controller) {
    const label = kind === "radar" ? "Radar" : kind === "regional" ? "Regional radar" : "Satellite";
    const range = el("input", { type: "range", min: "0", max: "0", step: "1", value: "0", "aria-label": `${label} frame`, oninput: (e) => controller.player?.goTo(Number(e.target.value)) });
    const play = el("button", { type: "button", class: "weather-play", "aria-pressed": "false", onclick: () => controller.player?.toggle() }, "Play");
    const speed = el("select", { "aria-label": `${label} playback speed`, onchange: (e) => { prefs.speed = e.target.value; savePrefs(); radar.player?.setSpeed(prefs.speed); regional.player?.setSpeed(prefs.speed); satellite.player?.setSpeed(prefs.speed); } });
    for (const key of Object.keys(SPEEDS)) speed.append(el("option", { value: key, text: key, selected: key === prefs.speed }));
    const bar = el("div", { class: "weather-timeline", role: "group", "aria-label": `${label} timeline` },
      el("button", { type: "button", "aria-label": `Previous ${label.toLowerCase()} frame`, onclick: () => { controller.player?.step(-1); announceFrame(kind); } }, "Prev"),
      play,
      el("button", { type: "button", "aria-label": `Next ${label.toLowerCase()} frame`, onclick: () => { controller.player?.step(1); announceFrame(kind); } }, "Next"),
      el("button", { type: "button", "aria-label": `Latest ${label.toLowerCase()} frame`, onclick: () => { controller.player?.pause(); controller.player?.latest(); announceFrame(kind); } }, "Latest"),
      speed,
    );
    const time = el("p", { class: "weather-frame-time" });
    const age = el("p", { class: "weather-age" });
    return { root: el("div", { class: "weather-time-block" }, bar, range, time, age), range, play, speed, time, age };
  }

  function announceFrame(kind) {
    const d = (kind === "radar" ? radar : kind === "regional" ? regional : satellite).describe();
    if (d.shown) announce(`${kind === "radar" ? "Radar" : kind === "regional" ? "Regional radar" : "Satellite"} frame ${formatUtc(parseUtc(d.shown))}`);
  }

  function opacityControl(label, value, onInput) {
    const input = el("input", { type: "range", min: "0.1", max: "1", step: "0.05", value: String(value), oninput: (e) => onInput(Number(e.target.value)) });
    return el("label", { class: "weather-opacity" }, `${label} opacity `, input);
  }

  function build() {
    host.classList.add("weather-host");
    const root = el("section", { class: "weather-panel", "aria-label": "Weather layers" });
    const status = el("p", { class: "weather-summary", role: "status" });

    // Radar
    const radarToggle = el("input", { type: "checkbox", checked: prefs.radar.on, onchange: (e) => setLayer("radar", e.target.checked) });
    const radarTime = timeline("radar", radar);
    const radarCoverage = el("p", { class: "weather-coverage", text: RADAR.coverage.label });
    const radarBody = el("div", { class: "weather-layer-body" }, radarTime.root,
      opacityControl("Radar", prefs.radar.opacity, (v) => { prefs.radar.opacity = v; savePrefs(); radar.setOpacity(v); regional.setOpacity(v); }),
      radarCoverage,
      el("div", { class: "weather-legend" }, gradient(RADAR_LEGEND, "Reflectivity, dBZ (IEM N0Q colour scale)")));
    const radarError = el("p", { class: "weather-error", role: "alert" });
    const radarSection = el("fieldset", { class: "weather-layer" }, el("legend", {}, el("label", {}, radarToggle, " Radar, US NEXRAD (5-min frames)")), radarError, radarBody);

    // Radar outside the lower 48
    const regionBoxes = RADAR_REGIONS.map((region) => el("input", { type: "checkbox", value: region.id, checked: prefs.regional.regions.includes(region.id), onchange: () => setLayer("regional", regionBoxes.some((b) => b.checked), { regions: regionBoxes.filter((b) => b.checked).map((b) => b.value) }) }));
    const regionPicks = el("div", { class: "weather-region-picks", role: "group", "aria-label": "Radar regions" }, ...RADAR_REGIONS.map((region, i) => el("label", { class: "weather-region-pick" }, regionBoxes[i], ` ${region.name}`)));
    const regionTime = timeline("regional", regional);
    const regionScans = el("p", { class: "weather-note" });
    const regionError = el("p", { class: "weather-error", role: "alert" });
    const regionLegend = el("div", { class: "weather-legend" });
    const regionBody = el("div", { class: "weather-layer-body" }, regionTime.root, regionScans,
      opacityControl("Regional radar", prefs.radar.opacity, (v) => { prefs.radar.opacity = v; savePrefs(); radar.setOpacity(v); regional.setOpacity(v); }),
      el("p", { class: "weather-coverage", text: "Each site has its own scan clock. A 10-minute frame shows every site's newest scan at or before it, no more than 10 minutes old. Dashed circles mark each radar's range, and the dashed box Canada's network." }),
      regionLegend);
    const regionSection = el("fieldset", { class: "weather-layer" }, el("legend", {}, "Radar outside the lower 48"), regionPicks, regionError, regionBody);

    // Satellite
    const satSelect = el("select", { "aria-label": "Satellite or precipitation product", onchange: (e) => setLayer("satellite", Boolean(e.target.value), { product: e.target.value }) });
    satSelect.append(el("option", { value: "", text: "Off" }));
    for (const product of SATELLITE_PRODUCTS) satSelect.append(el("option", { value: product.id, text: product.name, selected: product.id === prefs.satellite.layer }));
    const satTime = timeline("satellite", satellite);
    const satInput = el("input", { type: "datetime-local", step: "600", "aria-label": "Satellite time, UTC", onchange: (e) => {
      const ms = fromUtcInputValue(e.target.value);
      const hit = ms != null ? satellite.goToTime(ms) : null;
      satellite.note = hit == null ? "No frame at or before that time in the loaded window." : null;
      render();
    } });
    const satPick = el("label", { class: "weather-datetime" }, "Go to time (UTC) ", satInput);
    const satCoverage = el("p", { class: "weather-coverage" });
    const satLegend = el("div", { class: "weather-legend" });
    const satError = el("p", { class: "weather-error", role: "alert" });
    const satBody = el("div", { class: "weather-layer-body" }, satTime.root, satPick,
      opacityControl("Satellite", prefs.satellite.opacity, (v) => { prefs.satellite.opacity = v; savePrefs(); satellite.setOpacity(v); }),
      satCoverage, satLegend);
    const satSection = el("fieldset", { class: "weather-layer" }, el("legend", {}, el("label", {}, "Satellite and precipitation ", satSelect)), satError, satBody);

    // Wind
    const windToggle = el("input", { type: "checkbox", checked: prefs.wind.on, onchange: (e) => setLayer("wind", e.target.checked) });
    const windMeta = el("p", { class: "weather-frame-time" });
    const windAge = el("p", { class: "weather-age" });
    const windProbe = el("p", { class: "weather-probe", "aria-live": "polite" });
    const windMotion = el("p", { class: "weather-note" });
    const windError = el("p", { class: "weather-error", role: "alert" });
    const windBody = el("div", { class: "weather-layer-body" }, windMeta, windAge, windMotion, windProbe,
      opacityControl("Wind", prefs.wind.opacity, (v) => { prefs.wind.opacity = v; savePrefs(); wind.particles?.setOpacity(v); }),
      el("div", { class: "weather-legend" }, gradient(WIND_LEGEND, "Wind speed at 10 m, m/s")));
    const windSection = el("fieldset", { class: "weather-layer" }, el("legend", {}, el("label", {}, windToggle, " Wind, GFS model at 10 m")), windError, windBody);

    // Alerts
    const alertToggle = el("input", { type: "checkbox", checked: prefs.alerts.on, onchange: (e) => setLayer("alerts", e.target.checked) });
    const alertInfo = el("p", { class: "weather-note" });
    const alertError = el("p", { class: "weather-error", role: "alert" });
    const alertKey = el("ul", { class: "weather-swatches", "aria-label": "Alert outline colours by severity" });
    for (const [name, color] of ALERT_SEVERITY_LEGEND) {
      const swatch = el("span", { class: "weather-swatch", "aria-hidden": "true" });
      swatch.style.borderColor = color;
      alertKey.append(el("li", {}, swatch, name));
    }
    const alertSection = el("fieldset", { class: "weather-layer" }, el("legend", {}, el("label", {}, alertToggle, " NWS warning polygons (US)")), alertError, el("div", { class: "weather-layer-body" }, alertInfo, alertKey));

    // Sources
    const sources = el("details", { class: "weather-sources" }, el("summary", { text: "Sources and licences" }),
      el("ul", {},
        el("li", {}, link(RADAR.sourceUrl, "Radar: NWS NEXRAD composite via Iowa Environmental Mesonet"), ". ", link(RADAR.licenseUrl, RADAR.license), "."),
        el("li", {}, link("https://nasa-gibs.github.io/gibs-api-docs/", "Satellite and IMERG: NASA GIBS (ESDIS)"), ". NASA open data, acknowledgement requested."),
        el("li", {}, link(WIND.sourceUrl, "Wind: NOAA NCEP GFS 1.0°"), " via AWS Open Data, NOMADS fallback. ", link(WIND.licenseUrl, WIND.license), ". Model output, not observations."),
        el("li", {}, link(ALERTS.sourceUrl, "Alerts: NOAA National Weather Service API"), ". ", link(ALERTS.licenseUrl, ALERTS.license), ".")),
      el("p", { class: "weather-note", text: "Informational only. For warnings and safety decisions use the National Weather Service or your national weather service." }));

    root.append(el("h2", { class: "weather-title", text: "Weather" }), status, radarSection, regionSection, satSection, windSection, alertSection, sources);
    host.append(root);
    dom = { root, status, radarToggle, radarTime, radarBody, radarError, regionBoxes, regionTime, regionBody, regionError, regionScans, regionLegend, satSelect, satTime, satInput, satBody, satCoverage, satLegend, satError, windToggle, windMeta, windAge, windProbe, windMotion, windError, windBody, alertToggle, alertInfo, alertError };
    built = true;
  }

  function renderTimed(controller, parts, body, errorEl) {
    const d = controller.describe();
    body.hidden = !d.on;
    errorEl.textContent = d.on && d.error ? d.error : "";
    errorEl.hidden = !errorEl.textContent;
    if (!d.on) return;
    const s = controller.player.state();
    parts.range.max = String(Math.max(0, s.frames.length - 1));
    parts.range.value = String(Math.max(0, s.index));
    parts.range.disabled = s.frames.length < 2;
    parts.range.setAttribute("aria-valuetext", d.shown ? formatUtc(parseUtc(d.shown)) : "no frame shown");
    parts.play.textContent = s.playing ? "Pause" : "Play";
    parts.play.setAttribute("aria-pressed", String(s.playing));
    parts.speed.value = s.speed;
    const shownMs = d.shown ? parseUtc(d.shown) : null;
    const daily = controller.product?.period === "P1D";
    let text;
    if (shownMs == null) text = s.requested != null && s.requestedStatus === "loading" ? "Loading first frame…" : "No frame shown";
    else text = daily ? `Showing ${d.shown} (UTC day)` : `Showing ${formatUtc(shownMs)} · ${formatLocal(shownMs)}`;
    if (s.requested != null && s.requested !== s.shown) {
      if (s.requestedStatus === "loading") text += ` · loading ${daily ? new Date(s.requested).toISOString().slice(0, 10) : formatUtc(s.requested, { date: false })}`;
      else if (s.requestedStatus === "missing") text += ` · frame ${daily ? new Date(s.requested).toISOString().slice(0, 10) : formatUtc(s.requested, { date: false })} is missing from the provider`;
    } else if (d.on && s.shownStatus === "partial") {
      text += " · some tiles failed to load";
    }
    parts.time.textContent = text;
    parts.age.textContent = d.ageLabel + (d.missingFrames.length ? ` · ${d.missingFrames.length} missing frame${d.missingFrames.length === 1 ? "" : "s"} skipped` : "");
    parts.age.dataset.state = d.age;
  }

  function render() {
    if (!built || destroyed) return;
    renderTimed(radar, dom.radarTime, dom.radarBody, dom.radarError);
    renderTimed(satellite, dom.satTime, dom.satBody, dom.satError);
    renderTimed(regional, dom.regionTime, dom.regionBody, dom.regionError);
    const rd = regional.describe();
    if (rd.on) {
      const seen = rd.scans.filter((x) => x.scan);
      dom.regionScans.textContent = rd.shown ? (seen.length ? `Scans in this frame: ${seen.map((x) => `${x.label} ${formatUtc(parseUtc(x.scan), { date: false })}`).join("; ")}.` : "No site scanned in the 10 minutes before this frame.") : "";
      const parts = [];
      if (rd.regions.some((id) => radarRegion(id)?.kind === "nexrad")) parts.push(gradient(RADAR_LEGEND, "US sites: reflectivity, dBZ (IEM colour scale)"));
      if (rd.regions.includes("canada")) parts.push(el("img", { src: radarRegion("canada").legend, alt: "Canada radar colour scale, rain rate in mm/h", loading: "lazy", class: "weather-legend-img" }), el("p", { class: "weather-unit", text: "Canada: rain rate, mm/h. Legend image from MSC GeoMet." }));
      if (dom.regionLegend.dataset.key !== rd.regions.join(",")) {
        dom.regionLegend.dataset.key = rd.regions.join(",");
        dom.regionLegend.replaceChildren(...parts);
      }
    }
    const product = satellite.product;
    dom.satSelect.value = product?.id || "";
    if (product) {
      dom.satCoverage.textContent = `${product.coverage}${satellite.note ? ` ${satellite.note}` : ""}`;
      const legendKey = `${product.id}|${product.legend || ""}|${product.units || ""}`;
      if (dom.satLegend.dataset.key !== legendKey) {
        dom.satLegend.dataset.key = legendKey;
        dom.satLegend.replaceChildren(...(product.legend ? [el("img", { src: product.legend, alt: `Colour scale, ${product.units}`, loading: "lazy", class: "weather-legend-img" }), el("p", { class: "weather-unit", text: `Units: ${product.units}. Legend image from NASA GIBS.` })] : [el("p", { class: "weather-unit", text: `Shows ${product.units}.` })]));
      }
      const frames = satellite.frames;
      if (frames.length) {
        dom.satInput.min = toUtcInputValue(frames[0]);
        dom.satInput.max = toUtcInputValue(frames.at(-1));
        dom.satInput.step = product.period === "P1D" ? "86400" : product.period === "PT30M" ? "1800" : "600";
      }
    }
    const w = wind.describe();
    dom.windBody.hidden = !w.on;
    dom.windError.textContent = w.on && w.error ? w.error : "";
    dom.windError.hidden = !dom.windError.textContent;
    if (w.on) {
      if (w.validTime) {
        const valid = parseUtc(w.validTime);
        dom.windMeta.textContent = `${w.model}, run ${formatUtc(parseUtc(w.runTime))}, forecast +${w.forecastLeadHours} h, valid ${formatUtc(valid)} (${formatLocal(valid)}), ${w.resolution}.`;
      } else {
        dom.windMeta.textContent = w.error ? "" : "Loading the latest GFS run…";
      }
      dom.windAge.textContent = w.ageLabel || "";
      dom.windAge.dataset.state = w.age;
      dom.windMotion.textContent = w.validTime ? (w.reducedMotion ? "Reduced motion is on: static arrows point downwind." : "Moving lines follow the model flow; they illustrate the field, not tracked air.") : "";
      dom.windProbe.textContent = w.probe ? `At ${w.probe.lat.toFixed(2)}, ${w.probe.lon.toFixed(2)}: ${w.probe.text}` : (w.validTime ? "Click the map to read the wind at a point." : "");
    }
    dom.alertError.textContent = prefs.alerts.on && alerts.error ? alerts.error : "";
    dom.alertError.hidden = !dom.alertError.textContent;
    dom.alertInfo.textContent = prefs.alerts.on
      ? (alerts.info ? `${alerts.info.stale ? `STALE: showing the copy from ${formatUtc(parseUtc(alerts.info.staleSince))}; the latest refresh failed (${alerts.info.refreshError}). ` : ""}${alerts.info.drawn} warnings with polygons drawn. ${alerts.info.withoutPolygon} of ${alerts.info.total} active alerts are zone-based with no polygon and are not drawn here; they still appear as reports.` : (alerts.error ? "" : "Loading active alerts…"))
      : "";
    dom.alertInfo.parentElement.hidden = !prefs.alerts.on;
    const on = LAYERS.filter((name) => (name === "satellite" ? Boolean(prefs.satellite.layer) : name === "regional" ? prefs.regional.regions.length > 0 : prefs[name].on));
    const stale = [radar.describe(), regional.describe(), satellite.describe(), w].filter((d) => d.on && d.age === "stale").length;
    dom.status.textContent = on.length ? `On: ${on.join(", ")}.${stale ? ` ${stale} layer${stale === 1 ? " is" : "s are"} stale.` : ""}` : "All weather layers are off.";
    dom.status.dataset.state = stale ? "stale" : "ok";
  }

  // ---------- commands ----------
  function statusReport() {
    return {
      open: built && !host.hidden,
      radar: radar.describe(),
      regional: regional.describe(),
      satellite: satellite.describe(),
      wind: { ...wind.describe(), probe: undefined },
      alerts: prefs.alerts.on ? { on: true, ...alerts.info, error: alerts.error } : { on: false },
      globe: globe.active(),
    };
  }

  const registered = [];
  function register(spec) {
    if (!commands?.register) return;
    const result = commands.register(spec);
    registered.push(typeof result === "function" ? result : null);
  }
  const layerList = { type: "array", items: { type: "string", enum: LAYERS }, uniqueItems: true };
  register({
    name: "weather.show",
    title: "Show weather",
    description: "Open the weather panel and switch on layers: radar (US NEXRAD composite, lower 48), regional (radar for Alaska, Hawaii, Puerto Rico, Guam and Canada; pick with regions), satellite (NASA GIBS product), wind (GFS 10 m) or alerts (NWS polygons). Defaults to radar.",
    input: { type: "object", properties: { layers: layerList, satellite: { type: "string", enum: SATELLITE_PRODUCTS.map((p) => p.id) }, regions: { type: "array", items: { type: "string", enum: REGION_IDS }, uniqueItems: true } }, additionalProperties: false },
    effect: "view",
    run(input = {}) {
      openPanel();
      const layers = input.layers?.length ? input.layers : input.satellite ? ["satellite"] : input.regions?.length ? ["regional"] : ["radar"];
      for (const name of layers) if (LAYERS.includes(name)) setLayer(name, true, { product: input.satellite, regions: input.regions });
      return statusReport();
    },
  });
  register({
    name: "weather.hide",
    title: "Hide weather",
    description: "Switch weather layers off, removing their map layers, timers and requests. Without layers, switches all off.",
    input: { type: "object", properties: { layers: layerList }, additionalProperties: false },
    effect: "view",
    run(input = {}) {
      const layers = input.layers?.length ? input.layers : LAYERS;
      for (const name of layers) if (LAYERS.includes(name)) setLayer(name, false);
      return statusReport();
    },
  });
  register({
    name: "weather.time",
    title: "Set weather time",
    description: "Move radar and/or satellite to the latest frame at or before a UTC time (ISO 8601, e.g. 2026-12-16T18:30Z), or to the newest frame with 'latest'. Never rounds forward.",
    input: { type: "object", properties: { time: { type: "string" }, layer: { type: "string", enum: ["radar", "regional", "satellite", "all"] } }, required: ["time"], additionalProperties: false },
    effect: "view",
    run(input = {}) {
      const targets = input.layer === "radar" ? [radar] : input.layer === "satellite" ? [satellite] : input.layer === "regional" ? [regional] : [radar, regional, satellite];
      const latest = String(input.time).toLowerCase() === "latest";
      const ms = latest ? null : parseUtc(input.time);
      if (!latest && ms == null) return { ok: false, error: "time must be ISO 8601 UTC, for example 2026-12-16T18:30Z" };
      const result = {};
      for (const controller of targets) {
        const key = controller === radar ? "radar" : controller === regional ? "regional" : "satellite";
        if (!controller.player) {
          result[key] = { ok: false, error: "layer is off" };
          continue;
        }
        if (latest) {
          controller.player.pause();
          controller.player.latest();
          result[key] = { ok: true, requested: controller.describe().requested };
          continue;
        }
        const hit = controller.goToTime(ms);
        result[key] = hit == null ? { ok: false, error: "no frame at or before that time in the loaded window" } : { ok: true, requested: isoUtc(hit) };
      }
      render();
      return result;
    },
  });
  register({
    name: "weather.status",
    title: "Weather status",
    description: "Report which weather layers are on, the frame shown, latest frame age and staleness, model run and valid time, missing frames, errors, coverage and sources.",
    input: { type: "object", properties: {}, additionalProperties: false },
    effect: "read",
    run: () => statusReport(),
  });

  function openPanel() {
    if (!built) build();
    host.hidden = false;
    // Layers remembered from last time start only when the panel is opened.
    if (prefs.radar.on && !radar.player) radar.start();
    if (prefs.regional.regions.length && !regional.player) regional.start();
    if (prefs.satellite.layer && !satellite.player) satellite.start(prefs.satellite.layer);
    if (prefs.wind.on && !wind.particles && !requests.has("wind")) wind.start();
    if (prefs.alerts.on && !alerts.info && !requests.has("alerts")) alerts.start();
    updateGlobeWatch();
    updateClock();
    render();
  }

  return {
    open: openPanel,
    close() {
      // Closing the panel keeps switched-on layers on the map; weather.hide switches them off.
      host.hidden = true;
    },
    status: statusReport,
    destroy() {
      if (destroyed) return;
      radar.stop();
      regional.stop();
      satellite.stop();
      wind.stop();
      alerts.stop();
      for (const key of timers.keys()) stopTimer(key);
      for (const controller of requests.values()) controller.abort();
      requests.clear();
      clearInterval(globeWatch);
      clearInterval(clock);
      globe.destroy();
      for (const off of registered) off?.();
      destroyed = true;
      dom?.root.remove();
      host.classList.remove("weather-host");
    },
  };
}
