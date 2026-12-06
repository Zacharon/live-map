import { escapeHtml, relativeTime } from "../events/event-normalizer.js";
import { eventsInPlaceWatch, PLACE_WATCH_LIMIT } from "../alerts/place-watch.js";

export function notificationPermission(scope = globalThis) {
  if (!scope || typeof scope.Notification !== "function") return "unsupported";
  return scope.Notification.permission || "default";
}

export function renderNotificationStatus(permission) {
  if (permission === "granted") return `<p><span class="chart-state" data-state="ok">Browser notifications on</span></p>`;
  if (permission === "denied") return `<p><span class="chart-state" data-state="off">Notifications blocked</span> Your browser settings block them, so alerts show here instead.</p>`;
  if (permission === "unsupported") return `<p><span class="chart-state" data-state="off">No browser notifications</span> This browser can't show them, so alerts show here instead.</p>`;
  return `<p class="panel-help">Alerts show here. You can also get them as browser notifications.</p><button type="button" class="chart-btn" data-place-watch-notify>Turn on browser notifications</button>`;
}

function formatCoordinate(value, positive, negative) {
  const number = Number(value);
  return `${Math.abs(number).toFixed(2)}° ${number >= 0 ? positive : negative}`;
}

export function placeLabel(watch) {
  return `${formatCoordinate(watch.lat, "N", "S")}, ${formatCoordinate(watch.lon, "E", "W")}`;
}

export function renderPlaceWatchList(watches = [], events = [], { selectedId = null } = {}) {
  if (!watches.length) return `<p class="empty">No places watched yet.</p>`;
  const rows = watches.map((watch) => {
    const count = eventsInPlaceWatch(watch, events).length;
    const selected = watch.id === selectedId;
    return `<li class="place-watch-row${selected ? " selected" : ""}">
      <div><strong>${escapeHtml(watch.name)}</strong><span class="place-watch-meta">Within ${Number(watch.radiusKm)} km of ${escapeHtml(placeLabel(watch))}</span><span class="place-watch-meta">${count} mapped report${count === 1 ? "" : "s"} in range now</span></div>
      <div class="place-watch-actions"><button type="button" class="chart-btn" data-place-watch-show="${escapeHtml(watch.id)}" aria-pressed="${selected}">Show</button><button type="button" class="chart-btn" data-place-watch-remove="${escapeHtml(watch.id)}" aria-label="Stop watching ${escapeHtml(watch.name)}">Remove</button></div>
    </li>`;
  }).join("");
  const limit = watches.length >= PLACE_WATCH_LIMIT ? `<p class="panel-help">You can watch up to ${PLACE_WATCH_LIMIT} places. Remove one to add another.</p>` : "";
  return `<ul class="place-watch-list">${rows}</ul>${limit}`;
}

export function renderPlaceWatchAlerts(alerts = [], now = Date.now()) {
  if (!alerts.length) return "";
  const items = alerts.slice(0, 5).map((alert) => `<li><button type="button" class="place-watch-alert" data-place-watch-event="${escapeHtml(alert.eventId)}"><strong>${escapeHtml(alert.title)}</strong><span>${escapeHtml(alert.body)}</span><time>${escapeHtml(relativeTime(alert.at, now))}</time></button></li>`).join("");
  return `<div class="place-watch-alerts"><h3>New near your places</h3><ul>${items}</ul></div>`;
}
