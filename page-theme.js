// The pages beside the map open in the theme chosen on it, before the first paint. The key is THEME_KEY in
// src/ui/sensor-view.js; a module there would load too late to stop a flash.
(function () {
  try { document.documentElement.classList.toggle("light", localStorage.getItem("liveMap.theme") === "light"); } catch { /* storage blocked: the dark theme */ }
})();
