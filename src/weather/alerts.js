// NWS warning polygons on Leaflet. Display only: the events pipeline already turns NWS alerts
// into reports (src/data/providers/nws.js); this layer just draws the polygons NWS publishes.

const SEVERITY_COLORS = Object.freeze({ Extreme: "#b0103a", Severe: "#d4551c", Moderate: "#c99a06", Minor: "#3f7fbf", Unknown: "#6d7a86" });

export function alertColor(severity) {
  return SEVERITY_COLORS[severity] || SEVERITY_COLORS.Unknown;
}

export const ALERT_SEVERITY_LEGEND = Object.freeze(Object.entries(SEVERITY_COLORS));

function popupFor(props, formatTime) {
  const box = document.createElement("div");
  box.className = "weather-alert-popup";
  const title = document.createElement("strong");
  title.textContent = props.event || "Weather alert";
  box.append(title);
  const lines = [
    props.severity ? `Severity: ${props.severity}${props.urgency ? `, urgency ${props.urgency}` : ""}` : null,
    props.areaDesc ? `Area: ${props.areaDesc}` : null,
    props.expires ? `Expires: ${formatTime(props.expires)}` : null,
    props.senderName ? `Issued by ${props.senderName}` : null,
  ].filter(Boolean);
  for (const line of lines) {
    const p = document.createElement("p");
    p.textContent = line;
    box.append(p);
  }
  if (props.url) {
    const a = document.createElement("a");
    a.href = props.url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.textContent = "Full alert (NWS)";
    box.append(a);
  }
  return box;
}

export function createAlertLayer({ map, L, formatTime }) {
  let layer = null;
  return {
    set(collection) {
      if (layer) map.removeLayer(layer);
      layer = L.geoJSON(collection, {
        style: (feature) => ({ color: alertColor(feature.properties?.severity), weight: 2, opacity: 0.95, fillOpacity: 0.12, className: "weather-alert-shape" }),
        onEachFeature: (feature, shape) => shape.bindPopup(() => popupFor(feature.properties || {}, formatTime)),
      }).addTo(map);
    },
    clear() {
      if (layer) map.removeLayer(layer);
      layer = null;
    },
  };
}
