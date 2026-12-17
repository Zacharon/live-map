/**
 * Cesium layer for the immersive globe: atlas labels, the estimated orbit arc,
 * the spacecraft glyph, follow camera and orbital-time sunlight.
 * Uses primitives (not entities) so per-frame playback stays cheap, and only
 * same-origin assets (the Cesium bundle's own star box). No network requests.
 */

import { GEO_CITIES, GEO_LABEL_CREDIT, GEO_WATER, declutter, labelMaxHeight, waterLabelText } from "./celestial-geography.js";
import { FOLLOW_OFFSET_M, ORBIT_FOLLOW_EVENT, ageStyle, frameOrbitView, orbitFacts, spacecraftLabel, splitTrack } from "./celestial-orbit.js";

export const ORBIT_COLORS = Object.freeze({ cyan: "#28e5e1", highlight: "#ff3689", surface: "#070d15", ink: "#f4f7fb" });
const SPACECRAFT_ID = Object.freeze({ liveMapOrbit: "spacecraft" });

function canvas(size) {
  const element = document.createElement("canvas");
  const ratio = Math.min(2, globalThis.devicePixelRatio || 1);
  element.width = Math.ceil(size * ratio);
  element.height = Math.ceil(size * ratio);
  const context = element.getContext("2d");
  context.scale(ratio, ratio);
  return { element, context };
}

/** Solar-wing spacecraft drawn on a canvas: a generic glyph, not a model of any one craft. */
export function drawSpacecraftGlyph(size = 40) {
  const { element, context: g } = canvas(size);
  const c = size / 2;
  g.translate(c, c);
  g.rotate(-Math.PI / 7);
  const wingW = size * 0.3;
  const wingH = size * 0.17;
  for (const side of [-1, 1]) {
    const x = side < 0 ? -size * 0.11 - wingW : size * 0.11;
    g.fillStyle = "rgba(22, 64, 112, 0.96)";
    g.fillRect(x, -wingH / 2, wingW, wingH);
    g.strokeStyle = "rgba(170, 225, 255, 0.95)";
    g.lineWidth = 1;
    g.strokeRect(x + 0.5, -wingH / 2 + 0.5, wingW - 1, wingH - 1);
    g.beginPath();
    for (let k = 1; k < 4; k += 1) { g.moveTo(x + (wingW * k) / 4, -wingH / 2); g.lineTo(x + (wingW * k) / 4, wingH / 2); }
    g.stroke();
  }
  g.strokeStyle = "#dfe8f2";
  g.lineWidth = 1.5;
  g.beginPath(); g.moveTo(-size * 0.11, 0); g.lineTo(size * 0.11, 0); g.stroke();
  g.fillStyle = "#e9eef5";
  g.fillRect(-size * 0.07, -size * 0.09, size * 0.14, size * 0.18);
  g.fillStyle = ORBIT_COLORS.cyan;
  g.fillRect(-size * 0.025, -size * 0.13, size * 0.05, size * 0.05);
  return element;
}

/** Highlight brackets around the selected spacecraft. */
export function drawReticle(size = 54) {
  const { element, context: g } = canvas(size);
  const arm = size * 0.24;
  const inset = 2;
  g.strokeStyle = ORBIT_COLORS.highlight;
  g.lineWidth = 2;
  g.lineCap = "square";
  for (const [x, y, dx, dy] of [[inset, inset, 1, 1], [size - inset, inset, -1, 1], [inset, size - inset, 1, -1], [size - inset, size - inset, -1, -1]]) {
    g.beginPath(); g.moveTo(x, y + dy * arm); g.lineTo(x, y); g.lineTo(x + dx * arm, y); g.stroke();
  }
  return element;
}

export function createCelestialScene(Cesium, viewer, container, hooks = {}) {
  const { scene, camera } = viewer;
  const color = (css, alpha) => {
    const value = Cesium.Color.fromCssColorString(css);
    return alpha == null ? value : value.withAlpha(alpha);
  };
  const atSurface = (lon, lat, height = 0) => Cesium.Cartesian3.fromDegrees(lon, lat, height);
  const fixPosition = (fix, ground = false) => atSurface(fix.longitude, fix.latitude, ground ? 0 : Math.max(10, fix.altitude));

  // ---------- Atlas labels ----------
  const geoPoints = scene.primitives.add(new Cesium.PointPrimitiveCollection());
  const geoText = scene.primitives.add(new Cesium.LabelCollection({ scene }));
  const geoItems = [];
  for (const place of [...GEO_CITIES, ...GEO_WATER]) {
    const position = atSurface(place.lon, place.lat);
    const city = place.kind === "city";
    const label = geoText.add({
      position,
      text: city ? place.name : waterLabelText(place.name),
      font: city ? "500 13px Inter, 'Segoe UI', system-ui, sans-serif" : "italic 500 11px Inter, 'Segoe UI', system-ui, sans-serif",
      fillColor: city ? color(ORBIT_COLORS.ink) : color("#a9d6ee", 0.78),
      outlineColor: color("#02060c", 0.9),
      outlineWidth: city ? 3 : 2,
      style: Cesium.LabelStyle.FILL_AND_OUTLINE,
      horizontalOrigin: city ? Cesium.HorizontalOrigin.LEFT : Cesium.HorizontalOrigin.CENTER,
      verticalOrigin: Cesium.VerticalOrigin.CENTER,
      pixelOffset: new Cesium.Cartesian2(city ? 8 : 0, 0),
      // Horizon culling below decides visibility; depth tests would clip text into the ellipsoid.
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
      show: false,
    });
    const point = city ? geoPoints.add({
      position,
      pixelSize: place.tier === 1 ? 5 : 4,
      color: color(ORBIT_COLORS.ink),
      outlineColor: color("#02060c", 0.85),
      outlineWidth: 1.5,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
      show: false,
    }) : null;
    const textWidth = (city ? 7.2 : 7.6) * label.text.length + (city ? 12 : 0);
    geoItems.push({ place, position, label, point, w: Math.min(260, textWidth), h: city ? 16 : 14 });
  }
  let labelsOn = true;
  let creditAdded = false;

  function updateGeoLabels() {
    const width = viewer.canvas.clientWidth;
    const height = viewer.canvas.clientHeight;
    const cameraHeight = camera.positionCartographic?.height;
    const candidates = [];
    if (labelsOn && width && height && Number.isFinite(cameraHeight)) {
      for (const item of geoItems) {
        if (cameraHeight > labelMaxHeight(item.place)) continue;
        const outward = Cesium.Cartesian3.normalize(item.position, new Cesium.Cartesian3());
        const toCamera = Cesium.Cartesian3.subtract(camera.positionWC, item.position, new Cesium.Cartesian3());
        // Keep a margin from the limb, where text would pile up edge-on.
        if (Cesium.Cartesian3.dot(outward, Cesium.Cartesian3.normalize(toCamera, toCamera)) < 0.12) continue;
        const screen = Cesium.SceneTransforms.worldToWindowCoordinates(scene, item.position);
        if (!screen || screen.x < 0 || screen.y < 0 || screen.x > width || screen.y > height) continue;
        const city = item.place.kind === "city";
        candidates.push({ id: item.place.id, tier: item.place.tier + (city ? 0 : 0.5), x: city ? screen.x + item.w / 2 : screen.x, y: screen.y, w: item.w, h: item.h });
      }
    }
    // The spacecraft and its tag outrank every place name.
    const craft = tag && tag.text ? Cesium.SceneTransforms.worldToWindowCoordinates(scene, tag.position) : null;
    if (craft) {
      const w = 7.4 * tag.text.length + 16;
      candidates.push({ id: "orbit:craft", tier: 0, x: craft.x, y: craft.y, w: 60, h: 60 }, { id: "orbit:tag", tier: 0, x: craft.x + 30 + w / 2, y: craft.y - 26 - 11, w, h: 24 });
    }
    const shown = declutter(candidates);
    shown.delete("orbit:craft");
    shown.delete("orbit:tag");
    let changed = false;
    for (const item of geoItems) {
      const show = shown.has(item.place.id);
      if (item.label.show !== show) { item.label.show = show; changed = true; }
      if (item.point && item.point.show !== show) item.point.show = show;
    }
    container.dataset.globeGeoLabels = String(shown.size);
    if (shown.size && !creditAdded) {
      creditAdded = true;
      viewer.creditDisplay?.addStaticCredit?.(new Cesium.Credit(GEO_LABEL_CREDIT));
    }
    if (changed) scene.requestRender();
  }

  // ---------- Orbit ----------
  const orbitLines = scene.primitives.add(new Cesium.PolylineCollection());
  const orbitPoints = scene.primitives.add(new Cesium.PointPrimitiveCollection());
  const orbitGlyphs = scene.primitives.add(new Cesium.BillboardCollection({ scene }));
  const orbitText = scene.primitives.add(new Cesium.LabelCollection({ scene }));
  const peers = scene.primitives.add(new Cesium.PointPrimitiveCollection());
  let lastPeers;
  function setPeers(fixes) {
    if (lastPeers === fixes) return;
    lastPeers = fixes;
    peers.removeAll();
    for (const fix of fixes || []) {
      peers.add({id:'civil:'+fix.id, position:fixPosition(fix),pixelSize:6,
        color:color(fix.age === 'fresh' ? '#8ce4ff' : '#ded2aa',.94),
        outlineColor:color('#09253b'),outlineWidth:1});
    }
    if (fixes) container.dataset.globeCivilCount = String(fixes.length);
    else delete container.dataset.globeCivilCount;
  }
  let track = null;
  let meta = {};
  let cursor = 0;
  let lines = null;
  let spacecraft = null;
  let reticle = null;
  let tag = null;
  let subPoint = null;
  let following = false;
  let spaceView = false;
  let labelIndex = null;
  const baseLook = {
    skyBox: scene.skyBox?.show ?? false,
    brightness: scene.skyAtmosphere?.brightnessShift ?? 0,
    saturation: scene.skyAtmosphere?.saturationShift ?? 0,
  };

  function lineMaterial(style, css, alpha) {
    if (style.glow > 0) return Cesium.Material.fromType("PolylineGlow", { color: color(css, alpha), glowPower: style.glow, taperPower: 1 });
    if (style.dashed) return Cesium.Material.fromType("PolylineDash", { color: color(css, alpha), dashLength: 14 });
    return Cesium.Material.fromType("Color", { color: color(css, alpha) });
  }

  function clearOrbitPrimitives() {
    orbitLines.removeAll();
    orbitPoints.removeAll();
    orbitGlyphs.removeAll();
    orbitText.removeAll();
    lines = spacecraft = reticle = tag = subPoint = null;
    labelIndex = null;
  }

  function setSpaceView(on) {
    if (spaceView === on) return;
    spaceView = on;
    // Stars come from the Cesium bundle's local Tycho-2 sky box.
    if (scene.skyBox) scene.skyBox.show = on || baseLook.skyBox;
    if (scene.skyAtmosphere) {
      scene.skyAtmosphere.brightnessShift = on ? 0.06 : baseLook.brightness;
      scene.skyAtmosphere.saturationShift = on ? 0.12 : baseLook.saturation;
    }
    container.dataset.globeSpaceView = on ? "on" : "off";
  }

  function buildOrbit() {
    clearOrbitPrimitives();
    const style = ageStyle(meta.ageState);
    const all = track.map((fix) => fixPosition(fix));
    lines = {
      ground: orbitLines.add({ positions: track.map((fix) => fixPosition(fix, true)), width: 1.5, material: lineMaterial({ dashed: true, glow: 0 }, ORBIT_COLORS.cyan, 0.35 * style.alpha) }),
      past: orbitLines.add({ positions: all.slice(0, 2), width: 2, material: lineMaterial({ ...style, glow: 0 }, "#cfe7f5", 0.55 * style.alpha) }),
      future: orbitLines.add({ positions: all.slice(0, 2), width: style.glow > 0 ? 9 : 2.5, material: lineMaterial(style, ORBIT_COLORS.cyan, style.alpha) }),
      drop: orbitLines.add({ positions: all.slice(0, 2), width: 1, material: lineMaterial({ dashed: true, glow: 0 }, ORBIT_COLORS.highlight, 0.7) }),
    };
    subPoint = orbitPoints.add({ position: all[0], pixelSize: 6, color: color(ORBIT_COLORS.cyan), outlineColor: color(ORBIT_COLORS.surface), outlineWidth: 2 });
    spacecraft = orbitGlyphs.add({ position: all[0], image: drawSpacecraftGlyph(40), width: 40, height: 40, id: SPACECRAFT_ID, disableDepthTestDistance: Number.POSITIVE_INFINITY });
    reticle = orbitGlyphs.add({ position: all[0], image: drawReticle(54), width: 54, height: 54, id: SPACECRAFT_ID, disableDepthTestDistance: Number.POSITIVE_INFINITY });
    tag = orbitText.add({
      position: all[0],
      text: "",
      font: "600 13px Inter, 'Segoe UI', system-ui, sans-serif",
      fillColor: color(ORBIT_COLORS.ink),
      showBackground: true,
      backgroundColor: color(ORBIT_COLORS.surface, 0.86),
      backgroundPadding: new Cesium.Cartesian2(8, 5),
      horizontalOrigin: Cesium.HorizontalOrigin.LEFT,
      verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
      pixelOffset: new Cesium.Cartesian2(30, -26),
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    });
    container.dataset.globeOrbitPoints = String(track.length);
    container.dataset.globeOrbitAge = meta.ageState || "unknown";
  }

  function placeSpacecraft() {
    const { past, future, fix } = splitTrack(track, cursor);
    if (!fix) return;
    const position = fixPosition(fix);
    const ground = fixPosition(fix, true);
    lines.past.positions = (past.length > 1 ? past : [fix, fix]).map((p) => fixPosition(p));
    lines.future.positions = (future.length > 1 ? future : [fix, fix]).map((p) => fixPosition(p));
    lines.drop.positions = [position, ground];
    subPoint.position = ground;
    spacecraft.position = position;
    reticle.position = position;
    tag.position = position;
    const facts = orbitFacts(track, cursor, meta);
    tag.text = spacecraftLabel(facts);
    // Sunlight and the day/night line follow the orbital time, not the wall clock.
    viewer.clock.currentTime = Cesium.JulianDate.fromDate(new Date(fix.observedAt));
    container.dataset.globeSunTime = new Date(fix.observedAt).toISOString();
    container.dataset.globeOrbitCursor = String(Math.round(cursor * 100) / 100);
    // Re-check label collisions once per sample, not every frame.
    if (Math.round(cursor) !== labelIndex) { labelIndex = Math.round(cursor); updateGeoLabels(); }
    if (following) followTo(fix);
  }

  function followTo(fix) {
    camera.setView({
      destination: atSurface(fix.longitude, fix.latitude, fix.altitude + FOLLOW_OFFSET_M),
      orientation: { heading: 0, pitch: Cesium.Math.toRadians(-90), roll: 0 },
    });
  }

  function announceFollow(reason) {
    container.dataset.globeOrbitFollow = following ? "on" : "off";
    try {
      container.dispatchEvent(new CustomEvent(ORBIT_FOLLOW_EVENT, { bubbles: true, detail: { following, reason } }));
    } catch {
      /* Older engines without CustomEvent keep the data attribute only. */
    }
  }

  function setFollow(on, reason = "control") {
    const next = Boolean(on) && Boolean(track);
    if (next === following) { announceFollow(reason); return following; }
    following = next;
    if (following) {
      camera.cancelFlight();
      placeSpacecraft();
    } else if (reason !== "view" && reason !== "cleared") {
      // A programmed view change already reports its own target.
      hooks.onFollowEnd?.();
    }
    announceFollow(reason);
    scene.requestRender();
    return following;
  }

  /** Dragging, zooming or tilting the globe hands the camera back to the user. */
  const input = new Cesium.ScreenSpaceEventHandler(scene.canvas);
  const release = () => { if (following) setFollow(false, "camera"); };
  for (const type of ["LEFT_DOWN", "RIGHT_DOWN", "MIDDLE_DOWN", "WHEEL", "PINCH_START"]) {
    if (Cesium.ScreenSpaceEventType[type] != null) input.setInputAction(release, Cesium.ScreenSpaceEventType[type]);
  }

  function setOrbit(nextTrack, nextCursor = 0, nextMeta = {}) {
    setPeers(nextTrack?.length ? nextMeta?.peers : undefined);
    if (!nextTrack?.length) {
      if (track) {
        track = null;
        clearOrbitPrimitives();
        if (following) setFollow(false, "cleared");
        viewer.clock.currentTime = Cesium.JulianDate.now();
        delete container.dataset.globeOrbitPoints;
        delete container.dataset.globeOrbitAge;
        delete container.dataset.globeOrbitCursor;
        delete container.dataset.globeSunTime;
      }
      setSpaceView(false);
      scene.requestRender();
      return;
    }
    const metaChanged = (nextMeta?.key ?? null) !== (meta?.key ?? null) || nextMeta?.ageState !== meta?.ageState;
    if (nextTrack !== track || metaChanged || !lines) {
      track = nextTrack;
      meta = { ...nextMeta };
      buildOrbit();
    }
    setSpaceView(true);
    cursor = Number.isFinite(Number(nextCursor)) ? Number(nextCursor) : 0;
    placeSpacecraft();
    scene.requestRender();
  }

  function frameOrbit() {
    const view = frameOrbitView(track);
    if (!view) return false;
    // The flight's own moveEnd reports the new view.
    if (following) setFollow(false, "view");
    camera.flyTo({
      destination: atSurface(view.lon, view.lat, view.height),
      orientation: { heading: 0, pitch: Cesium.Math.toRadians(-90), roll: 0 },
      duration: 1.4,
    });
    return true;
  }

  function setLabels(on) {
    labelsOn = Boolean(on);
    container.dataset.globeGeoLabelsOn = labelsOn ? "on" : "off";
    updateGeoLabels();
    scene.requestRender();
  }

  container.dataset.globeGeoLabelsOn = "on";
  container.dataset.globeOrbitFollow = "off";
  container.dataset.globeSpaceView = "off";

  return {
    updateGeoLabels,
    setLabels,
    setOrbit,
    setFollow,
    frameOrbit,
    isFollowing: () => following,
    selectPeer(picked) {
      if (typeof picked?.id !== 'string' || !picked.id.startsWith('civil:')) return false;
      const id = picked.id.slice(6);
      if (!lastPeers?.some(fix=>fix.id===id)) return false;
      meta.selectPeer?.(id);
      return true;
    },
    isSpacecraft: (picked) => picked?.id === SPACECRAFT_ID,
    destroy() {
      setPeers(undefined);
      input.destroy();
      clearOrbitPrimitives();
      for (const collection of [geoPoints, geoText, orbitLines, orbitPoints, orbitGlyphs, orbitText, peers]) scene.primitives.remove(collection);
      for (const key of ["globeGeoLabels", "globeGeoLabelsOn", "globeOrbitFollow", "globeSpaceView", "globeOrbitPoints", "globeOrbitAge", "globeOrbitCursor", "globeSunTime"]) delete container.dataset[key];
    },
  };
}
