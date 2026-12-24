import { segments as contactSegments, speedScale } from '../moving-objects/contact-history.js';
import { getGlobeHandle } from "./globe-controller.js";
import { stabilizeScreenRotation } from './contact-orientation.js';
import { escapeHtml } from '../events/event-normalizer.js';
import { inViewport } from './attention-policy.js';
import { createCanvasTiles } from './canvas-tiles.js';
import { clusterIcon } from './marker-renderer.js';
import { PICKED } from '../config.js';
import { addOfflineDarkLayer, OFFLINE_BASEMAP_CREDIT } from "./offline-basemap.js";
export function createMapController(options = {}) {
  const mapElement = document.getElementById("map");
  const health = {
    mapInitialized: false,
    containerWidth: 0,
    containerHeight: 0,
    selectedBasemap: "satellite",
    tileStatus: "loading",
    requestedTiles: 0,
    loadedTiles: 0,
    failedTiles: 0,
    lastSuccessfulTileAt: null,
    lastTileErrorAt: null,
    lastResizeAt: null,
    safeMessage: "Map is initializing.",
  };
  const notifyHealth = () => options.onHealthChange?.({ ...health });
  const updateSizeHealth = () => {
    const rect = mapElement.getBoundingClientRect();
    health.containerWidth = Math.round(rect.width);
    health.containerHeight = Math.round(rect.height);
    health.lastResizeAt = new Date().toISOString();
  };
  let invalidateTimer = null;
  const invalidateMapSize = () => {
    if (invalidateTimer) return;
    invalidateTimer = window.setTimeout(() => {
      invalidateTimer = null;
      updateSizeHealth();
      if (health.containerWidth > 0 && health.containerHeight > 0) {
        const center = map.getCenter();
        const zoom = map.getZoom();
        const before = map.getSize();
        map.invalidateSize({ pan: false });
        // setView always fires moveend, and moveend redraws the page, which asks for this check again.
        // Recentre only after a real size change, or the page redraws and reloads contacts without end.
        if (!map.getSize().equals(before)) map.setView(center, zoom, { animate: false });
        const globe = getGlobeHandle();
        globe?.viewer?.resize?.();
        globe?.viewer?.scene?.requestRender?.();
        health.mapInitialized = true;
        health.safeMessage = health.tileStatus === "unavailable" ? health.safeMessage : "Map layout is stable.";
      } else {
        health.safeMessage = "Map container is waiting for a visible layout.";
      }
      notifyHealth();
    }, 120);
  };

  const view = options.view || { lat:22,lon:10,zoom:2,basemap:'dark' };
  const map = L.map("map", { zoomControl: false, minZoom: 1, maxZoom: 19, zoomSnap: 0.25, worldCopyJump: true, preferCanvas: true }).setView([view.lat, view.lon], view.zoom);
  L.control.zoom({ position: "bottomright" }).addTo(map);
  map.attributionControl?.setPrefix?.('<a href="https://leafletjs.com">Leaflet</a>');
  // Below the zoom where the world fills the map's height, empty bands show above and below the tiles. The zoom
  // floor follows the map's height and panning stops at the poles; longitude still wraps. Quarter-step zoom
  // (zoomSnap) lets the world view fit the free map area instead of jumping a whole level past it.
  const keepWorldFilled = () => { const height = map.getSize().y; if (height > 0) map.setMinZoom(Math.max(1, Math.log2(height / 256))); };
  map.options.maxBoundsViscosity = 1;
  map.setMaxBounds([[-85.05, -1e4], [85.05, 1e4]]);
  keepWorldFilled();
  map.on("resize", keepWorldFilled);

  // Visual grammar panes (bottom → top). See docs/wayfinder-61-map-visual-grammar.md
  const paneDefs = [
    ["of-country", 350],
    ["of-reference", 370],
    ["of-chokepoint", 400],
    ["of-events", 450],
    ["of-moving", 470],
    ["of-highlight", 490],
  ];
  paneDefs.forEach(([name, zIndex]) => {
    map.createPane(name);
    map.getPane(name).style.zIndex = String(zIndex);
    // Keep SVG/canvas panes clickable where expected
    map.getPane(name).style.pointerEvents = "auto";
  });

  const basemaps = {
    satellite: L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
      maxZoom: 19,
      attribution: "Tiles (c) Esri - Source: Esri, Maxar, Earthstar Geographics, and contributors",
    }),
    labels: L.tileLayer("https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}", {
      maxZoom: 19,
      attribution: "Labels (c) Esri",
      pane: "overlayPane",
    }),
    street: L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "(c) OpenStreetMap contributors" }),
  };
  let activeBase = "satellite";
  let offlineLayer = null;
  let canvasTiles = null;
  let sunTime = null;

  function resetTileHealth(name) {
    health.selectedBasemap = name;
    health.tileStatus = "loading";
    health.requestedTiles = 0;
    health.loadedTiles = 0;
    health.failedTiles = 0;
    health.lastSuccessfulTileAt = null;
    health.lastTileErrorAt = null;
    health.safeMessage = "Loading map tiles.";
    notifyHealth();
  }

  function updateTileStatus() {
    if (health.loadedTiles > 0) {
      health.tileStatus = health.failedTiles > Math.max(5, health.loadedTiles) ? "degraded" : "operational";
      health.safeMessage = health.tileStatus === "degraded" ? "Some map tiles failed, but the basemap is usable." : "Map tiles are loading normally.";
    } else if (health.failedTiles >= 3) {
      health.tileStatus = "unavailable";
      health.safeMessage = "This basemap is not loading. Markers and event data are still available.";
    } else {
      health.tileStatus = "loading";
      health.safeMessage = "Loading map tiles.";
    }
    notifyHealth();
  }

  Object.entries(basemaps).forEach(([name, layer]) => {
    layer.on("loading", () => {
      if (name !== activeBase && !(activeBase === "satellite" && name === "labels")) return;
      health.tileStatus = "loading";
      notifyHealth();
    });
    layer.on("tileloadstart", () => {
      if (name !== activeBase && !(activeBase === "satellite" && name === "labels")) return;
      health.requestedTiles += 1;
      updateTileStatus();
    });
    layer.on("tileload", () => {
      if (name !== activeBase && !(activeBase === "satellite" && name === "labels")) return;
      health.loadedTiles += 1;
      health.lastSuccessfulTileAt = new Date().toISOString();
      updateTileStatus();
    });
    layer.on("tileerror", () => {
      if (name !== activeBase && !(activeBase === "satellite" && name === "labels")) return;
      health.failedTiles += 1;
      health.lastTileErrorAt = new Date().toISOString();
      updateTileStatus();
    });
    layer.on("load", updateTileStatus);
  });

  const initialBase = options.offlineDemo || view.basemap === "local-earth" ? "local-earth" : view.basemap;

  // Events stay above chokepoints/reference (grammar stack §1)
  const markerLayer = typeof L.markerClusterGroup === "function"
    ? L.markerClusterGroup({
        showCoverageOnHover: false,
        // Wider radius reduces spaghetti at world scale; spiderfy when zoomed in
        maxClusterRadius: 52,
        spiderfyOnMaxZoom: true,
        disableClusteringAtZoom: 8,
        polygonOptions: { weight: 1, color: "#c9cfd2", opacity: 0.4, fillOpacity: 0.04 },
        iconCreateFunction: clusterIcon,
      }).addTo(map)
    : L.layerGroup({ pane: "of-events" }).addTo(map);
  const clusterHighlightLayer = L.layerGroup({ pane: "of-highlight" }).addTo(map);
  const priorityLayer = L.layerGroup().addTo(map);
  const ciiLayer = L.layerGroup({ pane: "of-country" }).addTo(map);
  const countryLayer = L.layerGroup({ pane: "of-country" }).addTo(map);
  const movingObjectLayer = L.layerGroup({ pane: "of-moving" }).addTo(map);
  const referenceLayer = L.layerGroup({ pane: "of-reference" }).addTo(map);
  const chokepointLayer = L.layerGroup({ pane: "of-chokepoint" }).addTo(map);
  const graphLayer = L.layerGroup({ pane: "of-reference" }).addTo(map);
  const densityLayer = L.layerGroup({ pane: "of-reference" }).addTo(map);
  const storyPlaceLayer = L.layerGroup({ pane: "of-country" }).addTo(map);
  const placeWatchLayer = L.layerGroup({ pane: "of-reference" }).addTo(map);

  function restackAttentionLayers() {
    // Events and selection must remain readable over infrastructure/chokepoints
    if (typeof markerLayer.bringToFront === "function") markerLayer.bringToFront();
    if (typeof movingObjectLayer.bringToFront === "function") movingObjectLayer.bringToFront();
    if (typeof clusterHighlightLayer.bringToFront === "function") clusterHighlightLayer.bringToFront();
  }

  function clearOffline() {
    if (offlineLayer) {
      map.removeLayer(offlineLayer);
      offlineLayer = null;
    }
  }

  function showOfflineDark(reason) {
    clearOffline();
    [...Object.values(basemaps), canvasTiles].forEach((layer) => layer && map.hasLayer(layer) && map.removeLayer(layer));
    offlineLayer = addOfflineDarkLayer(map, L);
    health.tileStatus = "offline-fallback";
    health.safeMessage = `${OFFLINE_BASEMAP_CREDIT}. ${reason}`;
    notifyHealth();
    const note = document.getElementById("mapHealth");
    if (note) note.dataset.offlineDark = "1";
  }

  function switchBase(name) {
    [...Object.values(basemaps), canvasTiles].forEach((layer) => layer && map.hasLayer(layer) && map.removeLayer(layer));
    clearOffline();
    activeBase = name;
    // Lets the stylesheet tint street tiles for the dark sensor theme.
    mapElement.dataset.basemap = name;
    resetTileHealth(name);
    if (name === "satellite") {
      basemaps.satellite.addTo(map);
      basemaps.labels.addTo(map);
    } else if (name === "dark" || name === "dark-online") {
      // Follows the page theme, so a light page never holds a dark map.
      canvasTiles = createCanvasTiles(L, {
        light: document.documentElement?.classList.contains("light") ?? false,
        onLoad: () => {
          health.loadedTiles += 1;
          health.tileStatus = "operational";
          health.safeMessage = "Plain map tiles loaded from Esri.";
          notifyHealth();
        },
        onFail: () => { if (map.hasLayer(canvasTiles)) showOfflineDark("The plain map tiles did not load (blocked or no network)."); },
      });
      canvasTiles.setTime(sunTime);
      canvasTiles.addTo(map);
    } else if (name === "local-earth" || name === "dark-offline") {
      showOfflineDark("Requested offline geography.");
    } else if (basemaps[name]) {
      basemaps[name].addTo(map);
    }
    restackAttentionLayers();
    invalidateMapSize();
  }

  document.addEventListener("livemap:theme", () => {
    if (map.hasLayer(canvasTiles)) switchBase(activeBase);
  });

  function currentBbox() {
    const bounds = map.getBounds();
    return {
      south: bounds.getSouth(),
      west: bounds.getWest(),
      north: bounds.getNorth(),
      east: bounds.getEast(),
    };
  }

  function worldPadTop() {
    const context = document.querySelector(".map-context");
    return context ? Math.min(220, Math.max(16, Math.round(context.getBoundingClientRect().bottom - mapElement.getBoundingClientRect().top) + 8)) : 16;
  }
  function worldPadRight() {
    const drawer = document.getElementById("eventDrawer");
    if (!drawer || !drawer.classList.contains("open") || window.innerWidth <= 900) return 16;
    const covered = mapElement.getBoundingClientRect().right - drawer.getBoundingClientRect().left;
    return covered > 0 ? Math.min(560, covered + 16) : 16;
  }

  function fitEvents(events) {
    const geographicEvents = events.filter((event) => event.geographic !== false && Number.isFinite(event.lat) && Number.isFinite(event.lon));
    if (geographicEvents.length) map.fitBounds(geographicEvents.map((event) => [event.lat, event.lon]), { padding: [40, 40], maxZoom: 7 });
  }

  function renderCountryRisk(scores, visible) {
    ciiLayer.clearLayers();
    if (!visible) return;
    scores.filter((score) => score.coordinates).slice(0, 30).forEach((score) => {
      const circle = L.circleMarker([score.coordinates.lat, score.coordinates.lon], {
        pane: "of-country",
        radius: 8 + score.score / 12,
        color: score.color,
        fillColor: score.color,
        fillOpacity: 0.18,
        weight: 2,
      });
      circle.bindTooltip(`<strong>${score.countryName}</strong><br>CII ${score.score} - ${score.levelLabel}<br>${score.confidence}% confidence`);
      ciiLayer.addLayer(circle);
    });
  }

  function renderCountryBoundaries(countries = [], scores = [], selectedIso3 = null, onSelect = null) {
    countryLayer.clearLayers();
    const scoreByIso3 = Object.fromEntries(scores.map((score) => [score.iso3, score]));
    countries.forEach((country) => {
      if (!country.bounds) return;
      const score = scoreByIso3[country.iso3];
      const selected = selectedIso3 === country.iso3;
      const bounds = [[country.bounds.south, country.bounds.west], [country.bounds.north, country.bounds.east]];
      const rectangle = L.rectangle(bounds, {
        pane: "of-country",
        color: selected ? PICKED : score?.color || "#8d969b",
        weight: selected ? 3 : 1,
        opacity: selected ? 0.9 : 0.28,
        fillColor: score?.color || "#8fb3c7",
        fillOpacity: selected ? 0.1 : 0.02,
        interactive: true,
      });
      rectangle.bindTooltip(`<strong>${country.name}</strong><br>CII ${score?.score ?? "-"} - ${score?.levelLabel || "unknown"}`);
      rectangle.on("click", () => onSelect?.(country));
      rectangle.addTo(countryLayer);
    });
    restackAttentionLayers();
  }

  function selectCountry(country) {
    if (!country?.bounds) return;
    map.fitBounds([[country.bounds.south, country.bounds.west], [country.bounds.north, country.bounds.east]], { padding: [42, 42], maxZoom: 6 });
  }

  const contactRotations = new Map();
  function renderMovingObjects(objects = [], onSelect = null, selectedId = null) {
    movingObjectLayer.clearLayers();
    const retainedIds=new Set(objects.map(object=>object.id));
    for(const id of contactRotations.keys()) if(!retainedIds.has(id)) contactRotations.delete(id);
    objects.filter(object => inViewport(object.latitude,object.longitude,currentBbox())).slice(0,500).reverse().forEach((object) => {
      const color = object.objectType === "aircraft" ? "#ffcf47" : "#26e3db";
      const rotation=stabilizeScreenRotation(contactRotations.get(object.id),Number.isFinite(object.heading)?object.heading*Math.PI/180:null);
      if(rotation!==null) contactRotations.set(object.id,rotation);
      const symbol=object.objectType==='aircraft' ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1l2 8 8 5v3l-8-2v5l3 2v1l-5-1-5 1v-1l3-2v-5l-8 2v-3l8-5z"/></svg>' : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1l7 11-2 10H7L5 12z"/></svg>';
      const marker = L.marker([object.latitude, object.longitude], {
        pane:'of-moving',title:object.displayName,alt:`${object.objectType}: ${object.displayName}, ${object.stale?'stale':'observed'} position`,
        icon:L.divIcon({className:'moving-symbol'+(object.id===selectedId?' selected':''),html:`<span class="${object.stale?'stale':''}" style="color:${color};transform:rotate(${(rotation??0)*180/Math.PI}deg)">${symbol}</span>`,iconSize:[20,20],iconAnchor:[10,10]}),
      });
      if (object.id !== selectedId) marker.bindTooltip(`<strong>${escapeHtml(object.displayName)}</strong><br>${escapeHtml(object.objectType)} · ${object.stale ? 'Stale position' : 'Observed position'}<br>${escapeHtml(new Date(object.observedAt).toISOString())}`);
      marker.on("click", () => onSelect?.(object));
      if (object.id === selectedId) marker.bindTooltip(escapeHtml(object.displayName), {
        permanent:true, direction:'top', offset:[0,-12], className:'contact-tag',
      });
      marker.addTo(movingObjectLayer);
      if(object.id===selectedId && object.observedTrack?.length>1) {
        const scale = speedScale(object);
        for (const line of contactSegments(object.observedTrack)) {
          line.forEach((point,index)=>{
            const xy = [point.latitude,point.longitude];
            const tint = scale.color(point);
            if (index) {
              const prev = line[index-1];
              L.polyline([[prev.latitude,prev.longitude],xy],{
                pane:'of-moving',color:tint,weight:3,opacity:.92,interactive:false,
              }).addTo(movingObjectLayer);
            }
            L.circleMarker(xy,{pane:'of-moving',radius:3,weight:1,color:'#081624',
              fillOpacity:1,fillColor:tint,interactive:false}).addTo(movingObjectLayer);
          });
        }
      }
    });
  }

  function renderReferencePoints({ airports = [], ports = [] } = {}) {
    referenceLayer.clearLayers();
    const zoom = map.getZoom();
    // Grammar: hide infrastructure pins at world scale to reduce clutter
    if (zoom < 4) return;
    const cap = zoom < 6 ? 24 : 50;
    airports.filter(p => inViewport(p.latitude,p.longitude,currentBbox())).slice(0, cap).forEach((airport) => {
      L.circleMarker([airport.latitude, airport.longitude], {
        pane: "of-reference",
        radius: 3.5,
        color: "#93c5fd",
        fillOpacity: 0.28,
        weight: 1,
        opacity: 0.75,
      })
        .bindTooltip(`<strong>${airport.iata || airport.icao}</strong><br>${airport.name}`)
        .addTo(referenceLayer);
    });
    ports.filter(p => inViewport(p.latitude,p.longitude,currentBbox())).slice(0, cap).forEach((port) => {
      L.circleMarker([port.latitude, port.longitude], {
        pane: "of-reference",
        radius: 3.5,
        color: "#2dd4bf",
        fillOpacity: 0.28,
        weight: 1,
        opacity: 0.75,
      })
        .bindTooltip(`<strong>${port.unlocode}</strong><br>${port.name}`)
        .addTo(referenceLayer);
    });
    restackAttentionLayers();
  }

  function renderChokepoints(chokepoints = [], assessments = [], selectedId = null, onSelect = null) {
    chokepointLayer.clearLayers();
    const assessmentById = new Map(assessments.map((assessment) => [assessment.chokepointId, assessment]));
    // Condition palette (orthogonal to event category colors) — not territorial control
    const colors = { normal: "#7d9aa8", watch: "#f6c453", disrupted: "#fb923c", "severely-disrupted": "#f97316", closed: "#fb7185", unknown: "#94a3b8" };
    const zoom = map.getZoom();
    const worldSoft = zoom <= 3;
    const labelBudget = worldSoft ? 12 : 16;
    let labels = 0;
    chokepoints.filter((item) => item.enabled && item.center).forEach((chokepoint) => {
      const assessment = assessmentById.get(chokepoint.id) || { status: "unknown", activeEventCount: 0 };
      const selected = chokepoint.id === selectedId;
      const color = colors[assessment.status] || colors.unknown;
      const marker = L.circleMarker([chokepoint.center.lat, chokepoint.center.lon], {
        pane: "of-chokepoint",
        radius: selected ? 8 : worldSoft ? 4 : 5,
        color,
        fillColor: color,
        fillOpacity: selected ? 0.9 : 0.55,
        weight: selected ? 2 : 1,
        className: "chokepoint-symbol",
      });
      marker.bindTooltip(`${chokepoint.shortName} · context, not an incident`, { permanent: selected || (labels < labelBudget && zoom >= 3), direction: "right", className: "chokepoint-label", opacity: selected ? 1 : 0.85 });
      if (!selected && zoom >= 3 && labels < labelBudget) labels += 1;
      marker.on("click", () => onSelect?.(chokepoint));
      marker.addTo(chokepointLayer);
      if (selected && chokepoint.geometry && chokepoint.geometryType !== "point") {
        L.geoJSON(chokepoint.geometry, {
          pane: "of-chokepoint",
          interactive: false,
          style: { color, weight: 2, dashArray: "4 6", fillOpacity: 0.04, opacity: 0.7 },
        }).addTo(chokepointLayer);
      }
    });
    // Do not raise chokepoints above events — restack keeps markers on top
    restackAttentionLayers();
  }

  function renderGraph(neighborhoodGraph) {
    graphLayer.clearLayers();
    if (!neighborhoodGraph?.edges?.length) return;
    const byId = new Map((neighborhoodGraph.nodes || []).map((node) => [node.id, node]));
    for (const edge of neighborhoodGraph.edges) {
      const from = byId.get(edge.fromId);
      const to = byId.get(edge.toId);
      if (!from?.geographic || !to?.geographic) continue;
      const dash = edge.heuristic ? "4 6" : null;
      const color = edge.edgeType === "contradicts" ? "#efbb73" : "#9bc5ee";
      const split = Math.abs(from.lon - to.lon) > 180;
      const segments = split
        ? [ [[from.lat, from.lon], [ (from.lat+to.lat)/2, from.lon > 0 ? 180 : -180 ]], [[(from.lat+to.lat)/2, from.lon > 0 ? -180 : 180], [to.lat, to.lon]] ]
        : [ [[from.lat, from.lon], [to.lat, to.lon]] ];
      for (const latlngs of segments) {
        L.polyline(latlngs, { pane: "of-reference", color, weight: 2, dashArray: dash, opacity: 0.75 }).bindTooltip(`${edge.edgeType} · ${edge.assertionClass}${edge.heuristic ? " · heuristic" : ""}`).addTo(graphLayer);
      }
    }
  }

  function renderDensity(cells = [], meta = {}) {
    densityLayer.clearLayers();
    if (!cells.length) return;
    cells.forEach((cell) => {
      L.circleMarker([cell.lat, cell.lon], { pane: "of-reference", radius: 4 + (cell.value || 0) * 6, color: "#7dd3fc", fillOpacity: 0.25, weight: 1 })
        .bindTooltip(`${meta.title || "SYNTHETIC FORMAT FIXTURE — NOT SOURCE MEASUREMENTS"}`)
        .addTo(densityLayer);
    });
  }

  function fitChokepoint(chokepoint) {
    if (!chokepoint?.geometry) return;
    const layer = L.geoJSON(chokepoint.geometry);
    const bounds = layer.getBounds();
    if (bounds.isValid()) map.fitBounds(bounds, { padding: [48, 48], maxZoom: chokepoint.geometryType === "point" ? 7 : 5 });
  }

  const resizeObserver = "ResizeObserver" in window ? new ResizeObserver(invalidateMapSize) : null;
  resizeObserver?.observe(mapElement);
  const globeStage = document.getElementById("globeStage");
  if (globeStage) resizeObserver?.observe(globeStage);
  window.addEventListener("resize", invalidateMapSize, { passive: true });
  window.addEventListener("orientationchange", invalidateMapSize, { passive: true });
  window.requestAnimationFrame(invalidateMapSize);
  switchBase(initialBase);

  function clearClusterHighlight() {
    clusterHighlightLayer.clearLayers();
  }

  // Story places are headline mentions drawn at a country's reference point.
  // They are counts, labelled as such, and never event positions.
  function renderStoryPlaces(places = [], onSelect = null, selectedIso3 = null) {
    storyPlaceLayer.clearLayers();
    places.slice(0, 40).forEach((place) => {
      if (!Number.isFinite(place.lat) || !Number.isFinite(place.lon)) return;
      const selected = place.iso3 === selectedIso3;
      const label = `${place.storyCount} ${place.storyCount === 1 ? "story" : "stories"}`;
      const marker = L.marker([place.lat, place.lon], {
        pane: "of-country",
        keyboard: true,
        title: `${place.name}: ${label} name this country`,
        icon: L.divIcon({
          className: "",
          html: `<span class="story-place-marker${selected ? " selected" : ""}"><strong>${escapeHtml(String(place.storyCount))}</strong><span>${escapeHtml(place.name)}</span></span>`,
          iconSize: null,
        }),
      });
      marker.bindTooltip(`<strong>${escapeHtml(place.name)}</strong><br>Named in ${escapeHtml(label)}.<br>Headline mention, not an event location.`);
      marker.on("click", () => onSelect?.(place));
      marker.addTo(storyPlaceLayer);
    });
  }

  function renderPlaceWatches(watches = [], selectedId = null) {
    placeWatchLayer.clearLayers();
    watches.forEach((watch) => {
      const selected = watch.id === selectedId;
      L.circle([watch.lat, watch.lon], {
        pane: "of-reference",
        radius: Number(watch.radiusKm) * 1000,
        color: selected ? PICKED : "#c9d0d4",
        weight: selected ? 2 : 1.5,
        dashArray: "6 5",
        fill: true,
        fillOpacity: 0.04,
        interactive: false,
      }).addTo(placeWatchLayer);
      L.circleMarker([watch.lat, watch.lon], { pane: "of-reference", radius: 4, color: "#15181b", fillColor: "#c9d0d4", fillOpacity: 1, weight: 2 })
        .bindTooltip(`<strong>${escapeHtml(watch.name)}</strong><br>Watching within ${escapeHtml(String(watch.radiusKm))} km`)
        .addTo(placeWatchLayer);
    });
  }

  function fitPlaceWatch(watch) {
    if (!watch) return;
    const bounds = L.latLng(watch.lat, watch.lon).toBounds(Number(watch.radiusKm) * 2000);
    map.fitBounds(bounds, { padding: [24, 24], maxZoom: 11 });
  }

  return {
    map,
    markerLayer,
    priorityLayer,
    clusterHighlightLayer,
    clearClusterHighlight,
    switchBase,
    // Fit the inhabited world to whatever part of the map is not covered by the report panel.
    fitWorld: () => map.fitBounds([[-56, -168], [72, 178]], { paddingTopLeft: [16, worldPadTop()], paddingBottomRight: [worldPadRight(), 16], animate: false }),
    fitEvents,
    renderCountryRisk,
    renderCountryBoundaries,
    selectCountry,
    renderMovingObjects,
    renderReferencePoints,
    renderChokepoints,
    renderGraph,
    renderDensity,
    fitChokepoint,
    renderStoryPlaces,
    renderPlaceWatches,
    fitPlaceWatch,
    currentBbox,
    invalidateMapSize,
    health: () => ({ ...health }),
    activeBase: () => activeBase,
    /** Light the plain map for a past moment, or for now when given null. */
    setSunTime: (ms) => { sunTime = ms; canvasTiles?.setTime(ms); },
  };
}
