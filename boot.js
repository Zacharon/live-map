// Chooses the page before the first paint, so neither version loads the other's files.
//
//   near   the bare address, or a past week (?week=2026-11-12): what happened near one place (src/ui/near-page.js)
//   tools  any address with a view, filter or hash, and the globe page: the full workspace
//
// The workspace's stylesheets, markup and scripts wait in <template> elements in
// index.html. Nothing inside a template is fetched or run until it is copied out here.
(function () {
  const root = document.documentElement;
  const globe = document.querySelector('meta[name="live-map-page"][content="globe"]');
  // Links from mail and social sites add most of these, and a past week is part of this screen.
  // None asks for the workspace.
  const tracking = /^(utm_|fbclid$|gclid$|msclkid$|mc_|week$)/i;
  const asked = Array.from(new URLSearchParams(location.search).keys()).some(function (key) { return !tracking.test(key); });
  const tools = Boolean(globe) || asked || location.hash.length > 1;
  root.dataset.page = tools ? "tools" : "near";

  function addScript(attributes) {
    const script = document.createElement("script");
    Object.keys(attributes).forEach(function (name) { script.setAttribute(name, attributes[name]); });
    script.async = false; // inserted scripts run in order only when this is off
    document.body.append(script);
  }

  if (!tools) {
    document.head.append(document.importNode(document.getElementById("nearModules").content, true));
    // This week's reports are asked for now, not after the scripts have loaded. src/feeds/load.js uses the same address.
    if (!new URLSearchParams(location.search).has("week")) {
      const feed = document.createElement("link");
      Object.entries({ rel: "preload", as: "fetch", crossorigin: "anonymous", href: "/api/events?hours=168&fields=brief" }).forEach(function (pair) { feed.setAttribute(pair[0], pair[1]); });
      document.head.append(feed);
    }
    document.addEventListener("DOMContentLoaded", function () { addScript({ type: "module", src: "src/ui/near-page.js" }); });
    return;
  }

  const styles = document.importNode(document.getElementById("workspaceStyles").content, true);
  const waiting = Array.from(styles.querySelectorAll("link")).map(function (link) {
    return new Promise(function (done) { link.onload = done; link.onerror = done; });
  });
  document.head.append(styles);

  document.addEventListener("DOMContentLoaded", function () {
    const page = document.importNode(document.getElementById("workspacePage").content, true);
    const scripts = Array.from(page.querySelectorAll("script"));
    scripts.forEach(function (script) { script.remove(); });
    document.getElementById("nearPage").remove();
    document.body.className = "map-workspace";
    document.body.append(page);
    // The map measures its box as it starts, so the layout has to be in place first.
    Promise.all(waiting).then(function () {
      root.dataset.page = "tools-ready";
      scripts.forEach(function (script) {
        const attributes = {};
        Array.from(script.attributes).forEach(function (attribute) { attributes[attribute.name] = attribute.value; });
        addScript(attributes);
      });
    });
  });
})();
