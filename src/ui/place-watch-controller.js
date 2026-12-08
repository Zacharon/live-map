// Wires the "Watch a place" panel, its map circles and its alerts.
// Everything runs in the page: no server, no push service, no account.
import {
  alertText,
  checkPlaceWatch,
  createPlaceWatch,
  loadPlaceWatches,
  PLACE_WATCH_LIMIT,
  placeWatchEventKey,
  savePlaceWatches,
  validatePlaceWatch,
} from "../alerts/place-watch.js";
import { notificationPermission, placeLabel, renderNotificationStatus, renderPlaceWatchAlerts, renderPlaceWatchList } from "./place-watch-panel.js";

const MAX_NOTIFICATIONS_PER_CHECK = 3;
const MAX_ALERTS_KEPT = 20;

function setMarkup(element, markup) {
  if (!element || element.dataset.renderedMarkup === markup) return;
  element.innerHTML = markup;
  element.dataset.renderedMarkup = markup;
}

export function setupPlaceWatch({ mapController, getEvents = () => [], onOpenEvent = () => {}, scope = globalThis } = {}) {
  const panel = document.getElementById("placeWatchPanel");
  if (!panel) return { checkEvents() {}, refresh() {} };
  const form = document.getElementById("placeWatchForm");
  const nameInput = document.getElementById("placeWatchName");
  const radiusInput = document.getElementById("placeWatchRadius");
  const centerNote = document.getElementById("placeWatchCenter");
  const errorNote = document.getElementById("placeWatchError");
  const notifyHost = document.getElementById("placeWatchNotify");
  const listHost = document.getElementById("placeWatchList");
  const alertsHost = document.getElementById("placeWatchAlerts");
  const badge = document.getElementById("placeWatchBadge");

  let watches = loadPlaceWatches();
  let selectedId = null;
  let unread = 0;
  const alerts = [];

  function updateCenter() {
    const center = mapController.map.getCenter();
    centerNote.textContent = `Uses the center of the map, now ${placeLabel({ lat: center.lat, lon: center.lng })}. Move the map to the place first.`;
  }

  function updateBadge() {
    badge.hidden = unread === 0;
    badge.textContent = unread ? `${unread} new` : "";
  }

  function refresh() {
    setMarkup(notifyHost, renderNotificationStatus(notificationPermission(scope)));
    setMarkup(listHost, renderPlaceWatchList(watches, getEvents(), { selectedId }));
    setMarkup(alertsHost, renderPlaceWatchAlerts(alerts));
    form.querySelector("button[type=submit]").disabled = watches.length >= PLACE_WATCH_LIMIT;
    mapController.renderPlaceWatches(watches, selectedId);
    updateCenter();
    updateBadge();
  }

  function persist() {
    savePlaceWatches(watches);
  }

  function showError(message) {
    errorNote.hidden = !message;
    errorNote.textContent = message || "";
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (watches.length >= PLACE_WATCH_LIMIT) {
      showError(`You can watch up to ${PLACE_WATCH_LIMIT} places. Remove one to add another.`);
      return;
    }
    const center = mapController.map.getCenter();
    const draft = createPlaceWatch({ name: nameInput.value, lat: center.lat, lon: ((center.lng + 540) % 360) - 180, radiusKm: Number(radiusInput.value) });
    const validation = validatePlaceWatch(draft);
    if (!validation.valid) {
      showError(validation.errors.join(" "));
      nameInput.focus();
      return;
    }
    showError("");
    // Prime against what is already loaded, so only later reports alert.
    const { watch } = checkPlaceWatch(draft, getEvents());
    watches = [...watches, watch];
    selectedId = watch.id;
    persist();
    nameInput.value = "";
    refresh();
  });

  panel.addEventListener("toggle", () => {
    if (panel.open) {
      unread = 0;
      updateBadge();
    }
  });

  panel.addEventListener("click", (event) => {
    if (event.target.closest("[data-place-watch-notify]")) {
      const request = scope.Notification?.requestPermission?.();
      Promise.resolve(request).catch(() => {}).finally(refresh);
      return;
    }
    const show = event.target.closest("[data-place-watch-show]");
    if (show) {
      const watch = watches.find((item) => item.id === show.dataset.placeWatchShow);
      selectedId = watch ? watch.id : null;
      if (watch) mapController.fitPlaceWatch(watch);
      refresh();
      return;
    }
    const remove = event.target.closest("[data-place-watch-remove]");
    if (remove) {
      watches = watches.filter((item) => item.id !== remove.dataset.placeWatchRemove);
      if (selectedId === remove.dataset.placeWatchRemove) selectedId = null;
      persist();
      refresh();
      return;
    }
    const alertButton = event.target.closest("[data-place-watch-event]");
    if (alertButton) onOpenEvent(alertButton.dataset.placeWatchEvent);
  });

  // Shows one system notification. Android Chrome refuses the Notification
  // constructor and needs ServiceWorkerRegistration.showNotification, so a
  // registered service worker is used first. Any failure leaves only the
  // in-page alert list, which already has the match. Never rejects.
  async function showSystemNotification(title, options, onClick) {
    try {
      const registration = await scope.navigator?.serviceWorker?.getRegistration?.();
      if (typeof registration?.showNotification === "function") {
        await registration.showNotification(title, options);
        return;
      }
    } catch {
      // Fall through to the page constructor.
    }
    try {
      const notification = new scope.Notification(title, options);
      if (onClick) notification.onclick = () => { onClick(); notification.close?.(); };
    } catch {
      // The browser allows neither route; the in-page alert list stands.
    }
  }

  function notify(watch, match, text) {
    if (notificationPermission(scope) !== "granted") return;
    const options = { body: text.body, tag: `${watch.id}:${placeWatchEventKey(match.event)}`, data: { eventId: match.event.id ?? null } };
    void showSystemNotification(text.title, options, () => {
      scope.focus?.();
      onOpenEvent(match.event.id);
    });
  }

  function checkWatch(watch, events, now) {
    try {
      return checkPlaceWatch(watch, events, now);
    } catch (error) {
      // Alerts are best effort: one bad watch must never fail the feed load.
      console.error(error);
      return { watch, newMatches: [] };
    }
  }

  // Call after each successful live load. Returns the new alerts.
  function checkEvents(events = getEvents(), now = Date.now()) {
    if (!watches.length) return [];
    const fresh = [];
    watches = watches.map((watch) => {
      const result = checkWatch(watch, events, now);
      for (const match of result.newMatches) fresh.push({ watch: result.watch, match });
      return result.watch;
    });
    persist();
    fresh.forEach(({ watch, match }, index) => {
      const text = alertText(watch, match);
      alerts.unshift({ eventId: match.event.id ?? placeWatchEventKey(match.event), watchId: watch.id, title: text.title, body: text.body, at: now });
      if (index < MAX_NOTIFICATIONS_PER_CHECK) notify(watch, match, text);
    });
    if (fresh.length > MAX_NOTIFICATIONS_PER_CHECK && notificationPermission(scope) === "granted") {
      void showSystemNotification(`${fresh.length - MAX_NOTIFICATIONS_PER_CHECK} more reports near your places`, { body: "Open Live Map to see them all.", tag: "place-watch-summary" });
    }
    alerts.splice(MAX_ALERTS_KEPT);
    if (fresh.length && !panel.open) unread += fresh.length;
    refresh();
    return fresh;
  }

  mapController.map.on("moveend", updateCenter);
  refresh();
  return { checkEvents, refresh };
}
