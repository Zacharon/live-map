import { eventMagnitude } from "../alerts/rules.js";
import { PICKED, SEVERITIES } from "../config.js";
import { escapeHtml, relativeTime } from "../events/event-normalizer.js";
import { symbolMarkup, toolKindId } from "./report-symbols.js";

const severityOf = (event) => SEVERITIES[event.severity] || SEVERITIES.unknown;

/** Diameter in pixels. An earthquake grows with its magnitude; every other report with its severity. */
function markSize(event, magnitude) {
  if (magnitude !== null) return Math.round(Math.min(38, Math.max(9, 10 + (magnitude - 3) * 6)));
  return { critical: 26, high: 23, medium: 20 }[event.severity] || 14;
}

export function markerIcon(event, { selected = false, inCluster = false, changeStatus = null, dimmed = false } = {}) {
  const magnitude = event.category === "earthquake" ? eventMagnitude(event) : null;
  const size = markSize(event, magnitude);
  // A small mark keeps a target people can hit.
  const box = Math.max(24, size);
  const classes = ["event-marker", magnitude === null ? "" : "is-ring"];
  if (event.recordKind && event.recordKind !== "event") classes.push("record-marker", `record-${event.recordKind}`);
  if (/approximate|region|city|unknown/i.test(event.coordinateMethod || event.locationPrecision || "unknown")) classes.push("approximate-marker");
  if (selected) classes.push("event-marker-selected");
  if (inCluster) classes.push("event-marker-cluster");
  if (["new", "updated"].includes(changeStatus)) classes.push(`event-marker-${changeStatus}`);
  if (dimmed) classes.push("event-marker-dimmed");
  const symbol = magnitude === null && size > 14 ? symbolMarkup(toolKindId(event)) : "";
  return L.divIcon({
    className: "event-mark",
    html: `<div class="${classes.filter(Boolean).join(" ")}" style="--marker:${severityOf(event).color};--size:${size}px">${symbol}</div>`,
    iconSize: [box, box],
    iconAnchor: [box / 2, box / 2],
  });
}

/** Reports too close together to draw apart: how many, ringed in the colour of the most serious one. */
export function clusterIcon(cluster) {
  const worst = cluster.getAllChildMarkers().map((marker) => marker.options.severity || SEVERITIES.unknown)
    .reduce((top, severity) => (severity.score > top.score ? severity : top), SEVERITIES.unknown);
  const count = cluster.getChildCount();
  const size = count < 10 ? 28 : count < 100 ? 34 : 40;
  return L.divIcon({
    className: "report-cluster",
    html: `<span style="--marker:${worst.color}">${count}</span>`,
    iconSize: [size, size],
  });
}

function geometryStyle(event, { selected = false, inCluster = false, dimmed = false } = {}) {
  const markerColor = severityOf(event).color;
  const weight = selected ? 3 : inCluster ? 2.5 : 1.5;
  const opacity = selected || inCluster ? 1 : 0.8;
  // Soft fills: the line carries the shape, and a solid area would claim more than the source does.
  const fillOpacity = selected ? 0.2 : inCluster ? 0.16 : 0.11;
  const lead = event.recordKind && event.recordKind !== "event";
  return {
    pane: "of-events",
    color: selected || inCluster ? PICKED : markerColor,
    fillColor: markerColor,
    fillOpacity: dimmed ? 0.02 : fillOpacity,
    opacity: dimmed ? 0.16 : opacity,
    weight,
    dashArray: lead ? "4 3" : null,
  };
}

const renderedLayers = new WeakMap();

// Read when the tooltip opens, so "2m ago" is not still there an hour later.
const tooltipText = (event) => `<strong>${escapeHtml(event.title)}</strong><br>${escapeHtml(event.place)} - ${relativeTime(event.occurredAt)}`;

export function renderMarkers(markerLayer, events, onSelect, options = {}) {
  const { selectedEventId = null, clusterMemberIds = null, changeStatusById = null, relatedEventIds = null } = options;
  const memberSet = clusterMemberIds ? new Set(clusterMemberIds) : null;
  const changeLookup = changeStatusById instanceof Map ? changeStatusById : new Map();
  let records = renderedLayers.get(markerLayer);
  if (!records) { records = new Map(); renderedLayers.set(markerLayer, records); }
  const retained = new Set();
  const stats = { created: 0, updated: 0, removed: 0, retained: 0 };
  events.filter((event) => event.geographic !== false && Number.isFinite(event.lat) && Number.isFinite(event.lon)).forEach((event) => {
    retained.add(event.id);
    const selected = event.id === selectedEventId;
    const inCluster = memberSet?.has(event.id) || false;
    const changeStatus = changeLookup.get(event.id) || null;
    const dimmed = relatedEventIds instanceof Set && !relatedEventIds.has(event.id);
    const style = { selected, inCluster, changeStatus, dimmed };
    const signature = JSON.stringify([event.lat, event.lon, event.title, event.place, event.occurredAt, event.coordinateMethod, event.taxonomyColor, event.category, event.recordKind, event.severity, event.metadata?.magnitude, event.geometry, style]);
    let record = records.get(event.id);
    if (record && record.signature === signature) {
      record.event = event; record.onSelect = onSelect;
      stats.retained++;
      return;
    }
    if (!record) {
      record = { event, onSelect, marker: null, geometry: null };
      records.set(event.id, record);
      stats.created++;
    } else { stats.updated++; }
    record.event = event; record.onSelect = onSelect;
    // Only the picked report leaves its group. A group's ring already shows its worst member,
    // and severe weather comes in packs that would otherwise pile up in one spot.
    const targetLayer = options.priorityLayer && selected ? options.priorityLayer : markerLayer;
    if (record.geometry) { record.layer.removeLayer(record.geometry); record.geometry = null; }
    if (event.geometry && event.geometry.type && event.geometry.type !== "Point") {
      record.geometry = L.geoJSON(event.geometry, {
        pane: "of-events",
        style: geometryStyle(event, { selected, inCluster, dimmed }),
      });
      record.geometry.bindTooltip(() => tooltipText(record.event), { direction: "top" });
      record.geometry.on("click", () => record.onSelect(record.event));
      targetLayer.addLayer(record.geometry);
    }
    if (record.marker && record.layer !== targetLayer) record.layer.removeLayer(record.marker);
    const markerOptions = {
      title: event.title,
      alt: `${event.title} · ${event.coordinateMethod || 'precision not supplied'}`,
      pane: "of-events",
      icon: markerIcon(event, { selected, inCluster, changeStatus, dimmed }),
      opacity: dimmed ? 0.28 : 1,
      severity: severityOf(event),
      zIndexOffset: selected ? 800 : changeStatus ? 400 : 0,
    };
    if (!record.marker) {
      record.marker = L.marker([event.lat, event.lon], markerOptions);
      record.marker.on("click", () => record.onSelect(record.event));
      targetLayer.addLayer(record.marker);
    } else {
      record.marker.setLatLng([event.lat, event.lon]);
      record.marker.setIcon(markerOptions.icon);
      record.marker.setOpacity(markerOptions.opacity);
      record.marker.setZIndexOffset(markerOptions.zIndexOffset);
      record.marker.options.title = event.title;
      if (record.marker.options.severity !== markerOptions.severity) {
        record.marker.options.severity = markerOptions.severity;
        targetLayer.refreshClusters?.(record.marker);
      }
      record.marker.options.alt = markerOptions.alt;
      const icon = record.marker.getElement?.();
      if (icon) { icon.title = event.title; icon.setAttribute('aria-label', markerOptions.alt); }
      if (record.layer !== targetLayer) targetLayer.addLayer(record.marker);
    }
    const marker = record.marker;
    marker.bindTooltip(() => `${tooltipText(record.event)}<br>${escapeHtml(record.event.coordinateMethod || 'Geographic precision not supplied')}`, { direction: "top" });
    record.layer = targetLayer;
    record.signature = signature;
  });
  for (const [id, record] of records) {
    if (retained.has(id)) continue;
    record.layer.removeLayer(record.marker);
    if (record.geometry) record.layer.removeLayer(record.geometry);
    records.delete(id); stats.removed++;
  }
  return stats;
}
