import { findPlaces, loadCities, orderFeed } from "./lib/feeds/watch.js";
import { insightViews } from "./ui/impact-insights.js";
import { visits, incidentJournal, incident } from "./lib/impact-engine/insights.js";
import { inView, trackingBox } from "./lib/feeds/viewport.js";
import { formats, publishers, sourceInfo } from "./lib/feeds/catalog.js";
import { searchHistory, groupReports } from "./lib/feeds/history.js";
import { scene } from "./map/impact-scene.js";
import { feeds, readFeed, replayBuffer, HOUR } from "./lib/feeds/index.js";
import { arc, distance, offset } from "./lib/feeds/geography.js";
import { catalog, orbits } from "./lib/feeds/orbits.js";
import { sample } from "./lib/feeds/sample.js";
import { match, passages, scenario, airports } from "./lib/impact-engine/index.js";
import { setupVault } from "./ui/impact-vault.js";
import { safeSourceUrl } from "./sources/source-url.js";

const $ = (id) => document.getElementById(id);
const node = (tag, txt = "", cls = "") => {
  const el = document.createElement(tag);
  el.textContent = txt;
  el.className = cls;
  return el;
};
function button(txt, action, cls = "") {
  const b = node("button", txt, cls);
  b.onclick = action;
  return b;
}
const utc = (t) =>
  t == null ? "Unknown" : new Date(t).toISOString().slice(5, 16).replace("T", " · ") + " UTC";
const short = (t) => (t == null ? "Undated" : new Date(t).toISOString().slice(11, 16) + " UTC");
const groups = ["Hazards", "Aviation", "Maritime", "Orbit", "Infrastructure", "Open reports"];
function layer(e) {
  if (
    [
      "earthquake",
      "storm",
      "weather",
      "wildfire",
      "volcano",
      "flood",
      "drought",
      "tsunami",
      "landslide",
      "ice",
      "snow",
      "natural",
      "zone",
    ].includes(e.category)
  )
    return 0;
  if (["aircraft", "airspace"].includes(e.category)) return 1;
  if (["passage", "vessel", "maritime"].includes(e.category)) return 2;
  if (["satellite", "space-weather"].includes(e.category)) return 3;
  if (["cyber", "infrastructure", "notice"].includes(e.category)) return 4;
  if (["eonet", "gdacs", "nws-alerts", "usgs"].includes(e.provider)) return 0;
  return 5;
}
const hiddenTypes = new Set();
const positionTypes = new Set(["satellite", "aircraft", "vessel", "passage"]);
let incidentsOnly = false;
function focusIncidents(value) {
  incidentsOnly = value;
  $("incidentsOnly").setAttribute("aria-pressed", String(value));
  $("focusHelp").hidden = !value;
  if (value && selected && positionTypes.has(selected.category)) selected = null;
}
$("incidentsOnly").onclick = () => {
  focusIncidents(!incidentsOnly);
  render();
};
function typeVisible(type) {
  return !hiddenTypes.has(type) && !(incidentsOnly && positionTypes.has(type));
}
function active(e) {
  return enabled.has(groups[layer(e)]) && typeVisible(e.category);
}
let typeKey = "";
function updateTypes(base) {
  const counts = new Map(),
    byLayer = groups.map(() => 0);
  for (const e of base) {
    counts.set(e.category, (counts.get(e.category) || 0) + 1);
    if (typeVisible(e.category)) byLayer[layer(e)]++;
  }
  layers.forEach((b, i) => {
    b.setAttribute("aria-pressed", enabled.has(groups[i]));
    b.lastChild.textContent = byLayer[i];
  });
  const key = JSON.stringify([incidentsOnly, ...counts, ...hiddenTypes]);
  if (key === typeKey) return;
  typeKey = key;
  const focus = document.activeElement?.dataset.kind;
  $("kinds").replaceChildren();
  for (const [type, n] of [...counts].sort(([a], [b]) => a.localeCompare(b))) {
    const b = button(type + " · " + n, () => {
      if (incidentsOnly && positionTypes.has(type)) {
        focusIncidents(false);
        hiddenTypes.delete(type);
      } else if (hiddenTypes.has(type)) hiddenTypes.delete(type);
      else hiddenTypes.add(type);
      if (selected?.category === type) selected = null;
      render();
    });
    b.dataset.kind = type;
    b.setAttribute("aria-pressed", typeVisible(type));
    $("kinds").append(b);
    if (focus === type) b.focus({ preventScroll: true });
  }
}
const enabled = new Set(groups),
  buffer = replayBuffer(900);
const layers = groups.map((name, i) => {
  const b = button(
    name,
    () => {
      if (enabled.has(name)) enabled.delete(name);
      else enabled.add(name);
      if (selected && layer(selected) === i) selected = null;
      render();
    },
    "layer",
  );
  b.append(node("span"));
  $("layers").append(b);
  return b;
});
const globe = scene(
  $("earth"),
  $("overlay"),
  inspect,
  (msg) => {
    $("engine").textContent = msg;
  },
  cameraChanged,
);
let profile = null,
  personal = false,
  selected = null,
  sim = null,
  offline = false,
  playing = false,
  cursor = null;
let trackingFootprint = null;
let orbitCache = "";
let rows = [],
  matches = [],
  movement = [],
  sats = [],
  fire = [],
  table = false,
  limit = 50,
  lastPaint = 0,
  publicState = "Starting",
  lastRead;
let sampleRows = sample(Date.now()),
  sampleMode = false,
  reading = false,
  groupId = 0,
  areaId = 0;
const snapshots = new Map();
const publicOnly =
  !["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) ||
  new URLSearchParams(location.search).get("public") === "1";
const test = !publicOnly && new URLSearchParams(location.search).get("benchmark") === "10000";
$("sandbox").hidden = $("simBtn").hidden = publicOnly;
$("publicInfo").hidden = !publicOnly;
$("sourceInfo").onclick = () => $("health").click();
$("openHistory").onclick = () => {
  $("mine").click();
  $("keywords").focus();
};
const metrics = { start: performance.now(), refreshMs: null };
const activeTime = () => cursor ?? Date.now();
const mobile = () => innerWidth <= 1100;
function panel(id) {
  for (const side of ["drawer", "controls"]) $(side).classList.toggle("open", side === id);
}
function openDrawer() {
  $("explore").hidden = true;
  panel("drawer");
  $("drawer").hidden = false;
}
function inspect(e) {
  selected = e;
  openDrawer();
  $("list").scrollTop = 0;
  if (e.point && active(e)) globe.focus(e.point, Math.max(globe.viewport().zoom, e.hit ? 1.6 : 2.6));
  render();
}
function inspector(e) {
  const box = node("section", "", "inspector");
  const summary = e.rawSummary || {};
  box.append(
    node("span", e.scope === "simulation" ? "SIMULATION" : e.category.toUpperCase(), "micro"),
    node("h3", e.title),
  );
  const dl = node("dl");
  const field = (k, v) => dl.append(node("dt", k), node("dd", String(v)));
  field("Source", e.source);
  field("Status", (e.stale ? "Stale · " : "") + e.sourceStatus);
  if (e.scope !== "reference") {
    field(e.provider === "gdacs-bulletins" ? "Bulletin time" : "Time", dateLabel(e));
    if (e.scope === "public") {
      field("Format", sourceInfo(e.provider).format);
      field(
        "Map",
        !e.point
          ? "No mapped position"
          : !active(e)
            ? "Layer hidden"
            : !rows.some((r) => r.id === e.id)
              ? "Outside current map window"
              : "In current view",
      );
    }
    if (e.expires) field("Expires", utc(e.expires));
    field("Severity", e.severity == null ? "Unscored" : e.severity + " / 100");
    field("Confidence", e.confidence == null ? "Unknown" : e.confidence + " / 100");
  }
  if (e.point)
    field(
      e.geometry?.type?.includes("Polygon") ? "First vertex" : "Lat, lon",
      e.point[1].toFixed(4) + ", " + e.point[0].toFixed(4),
    );
  if (e.altitude != null) field("Altitude", Math.round(e.altitude) + " m");
  if (e.heading != null) field("Heading", e.heading + "°");
  if (e.speed != null) field("Speed", e.speed + (e.provider === "digitraffic-ais" ? " kn" : " m/s"));
  if (summary.magnitude != null) field("Magnitude", summary.magnitude);
  if (summary.depthKm != null) field("Depth", summary.depthKm + " km");
  if (summary.intensity != null) field("Peak MMI", summary.intensity);
  if (summary.motion) field("Motion", summary.motion.heading + " degrees at " + summary.motion.knots + " kt");
  if (summary.window) field("Window", summary.window);
  if (e.category === "passage") {
    const close = rows.filter((r) => r.category === "vessel" && r.point && distance(e.point, r.point) < 60);
    field("Within 60 km", close.length ? close.length + " loaded contacts" : "Coverage unknown");
  }
  box.append(dl);
  if (
    e.point &&
    e.scope === "public" &&
    !sim &&
    !offline &&
    !sampleMode &&
    !e.geometry?.type?.includes("Polygon")
  )
    box.append(button("Watch this location", () => watch(e.point), "small"));

  if (incident(e) && cursor && cursor < buffer.since && !sampleMode && !offline)
    box.append(
      node(
        "p",
        "Event time only. This report predates the first capture. Its earlier wording and timeline are unavailable.",
      ),
    );
  else if (incident(e) && !offline && !sampleMode) {
    const full =
      !cursor &&
      archiveCards().find(
        (a) => a.provider === e.provider && a.id === e.id && a.related?.length > (e.related?.length || 0),
      );
    insights.history(box, full || e, journal, activeTime());
  } else if (e.scope === "public" || e.sourceUrl) evidence(box, e);
  if (e.rawSummary) {
    const d = node("details");
    d.append(node("summary", "Source fields"), node("pre", JSON.stringify(summary, null, 2)));
    box.append(d);
  }
  box.append(node("h3", "Check personal impact"));
  const hits = matches.filter((m) => m.event.id === e.id);
  box.append(
    node(
      "p",
      hits.length
        ? hits.map((m) => m.asset.name + " · " + m.reason).join(" ")
        : !profile && !sim
          ? "Unlock your profile to check saved dependencies."
          : "No matching rule in this window. Coverage is incomplete.",
    ),
  );
  box.append(
    button("Back to queue", () => {
      selected = null;
      render();
    }),
  );
  return box;
}
let browse = false,
  historyRows = [],
  otherRows = [],
  orbitalRows = [],
  historyStatus = "Checking publishers…",
  readAt = 0;
let archive = [],
  archiveInputs = [];
function archiveCards() {
  const next = [...snapshots.values(), otherRows, historyRows, movement, fire];
  if (next.length !== archiveInputs.length || next.some((r, i) => archiveInputs[i] !== r)) {
    archiveInputs = next;
    archive = groupReports(next.flat());
  }
  return archive;
}
function search(q, days = 0, topic = "") {
  return searchHistory([...archiveCards(), ...orbitalRows], q, days, Date.now(), { topic, browse: true });
}
function dateLabel(e) {
  if (!Number.isFinite(e.timestamp)) return "Undated";
  const iso = new Date(e.timestamp).toISOString();
  return e.dateOnly ? iso.slice(0, 10) : iso.slice(0, 16).replace("T", " ") + " UTC";
}
function countLabel(e) {
  return e.related?.length ? " · " + (e.related.length + 1) + " reports" : "";
}
function evidence(box, e) {
  const records = [e, ...(e.related || [])];
  if (records.length > 1) {
    box.append(
      node("h3", records.length + " linked reports"),
      node("p", "Related coverage can repeat a single announcement. Check each source and date."),
    );
  }
  for (const item of records) {
    const link = safeSourceUrl(item.sourceUrl);
    const source = node("article", "", "evidence");
    const title = link ? node("a", item.source + " ↗") : node("b", item.source);
    if (link) {
      title.href = link;
      title.target = "_blank";
      title.rel = "noopener noreferrer";
    }
    source.append(
      title,
      node(
        "small",
        dateLabel(item) + " · " + (item.stale ? "Stale · " : "") + (item.provider || item.sourceStatus),
      ),
    );
    if (records.length > 1) source.append(node("span", item.title));
    box.append(source);
  }
}
async function loadStories() {
  if (Date.now() - readAt < 300000 || offline) return;
  readAt = Date.now();
  try {
    const result = await readFeed(feeds.extra, "?group=history");
    recordStatus("history", result.status);
    historyRows = result.events;
    if (!reading) sourceSnapshot();
    historyStatus = Object.values(result.status).some((s) => !s.ok)
      ? "Partial publisher coverage"
      : "Publisher feeds checked";
  } catch {
    historyRows = historyRows.map((e) => ({ ...e, stale: true }));
    historyStatus = "Publisher refresh unavailable";
    readAt = Date.now() - 240000;
  }
  if (!selected) list();
}
function stories(box, context) {
  const q = $("keywords").value.trim();
  const results = search(q, Number($("dateRange").value), $("topic").value).filter(
    (e) => !$("linked").checked || e.related?.length,
  );
  context.append(node("p", results.length + " cards · " + historyStatus));
  if (!results.length)
    box.append(node("p", "No matches in the loaded records. Try a broader date range or fewer words."));
  for (const e of results.slice(0, limit)) {
    const row = button("", () => inspect({ ...e, fromSearch: true }), "report");
    const date = node("time", dateLabel(e));
    if (Number.isFinite(e.timestamp)) date.dateTime = new Date(e.timestamp).toISOString();
    row.append(
      date,
      node("span", e.title),
      node(
        "small",
        (e.stale ? "Stale · " : "") + e.source + " · " + sourceInfo(e.provider).topic + countLabel(e),
        e.related?.length ? "count" : "",
      ),
    );
    box.append(row);
  }
  if (results.length > limit)
    box.append(
      button(
        "Show more (" + (results.length - limit) + ")",
        () => {
          limit += 50;
          list();
        },
        "small",
      ),
    );
}
for (const name of [...new Set([...formats, ...publishers].map((p) => p.topic))].sort()) {
  if (name !== "Reference") $("topic").add(new Option(name, name));
}
$("keywords").oninput = () => {
  limit = 50;
  $("list").scrollTop = 0;
  list();
};
$("linked").onchange =
  $("topic").onchange =
  $("dateRange").onchange =
    () => {
      browse = true;
      $("keywords").oninput();
    };
$("browse").onclick = () => {
  browse = true;
  $("keywords").oninput();
};
$("clearTopic").onclick = () => {
  browse = false;
  $("keywords").value = "";
  $("linked").checked = false;
  $("topic").value = "";
  $("dateRange").value = "0";
  $("keywords").oninput();
};
function cameraChanged() {
  const [lon, lat] = globe.viewport().center;
  $("centerNote").textContent =
    lat.toFixed(2) +
    "°, " +
    lon.toFixed(2) +
    "° · " +
    (profile ? "Review before saving" : "Temporary until you close this tab");

  if (insights.mode === "coverage" && !selected) {
    list();
    return;
  }
  if (
    insights.mode !== "feed" ||
    personal ||
    selected ||
    ($("viewScope").value === "all" && $("feedOrder").value !== "distance")
  )
    return;
  limit = 50;
  $("list").scrollTop = 0;
  list();
}
function screenScope(camera) {
  const mode = $("viewScope").value;
  return mode === "screen" || (mode === "auto" && camera.zoom > 1.1);
}
let visibleCount = 0;
let visitStore;
try {
  visitStore = window.localStorage;
} catch {
  visitStore = null;
}
const changes = visits(visitStore),
  journal = incidentJournal();
function markReports() {
  if (cursor || offline || sampleMode || reading || !combined.length) return;
  changes.mark(combined);
  changes.remember(combined, Date.now());
  $("feedChanges").value = "";
  list();
}
const insights = insightViews({
  globe,
  node,
  button,
  inspect,
  open: openDrawer,
  render,
  utc,
  dateLabel,
  mark: markReports,
});

let sourceKey = "";
function filterFeed(events, camera) {
  const source = $("feedSource"),
    order = $("feedOrder").value;
  const canTrack = !cursor && !offline && !sampleMode;
  const { at, change } = changes.compare(combined);
  const sources = new Map();
  for (const e of events)
    for (const report of [e, ...(e.related || [])])
      if (report.provider) sources.set(report.provider, report.source || report.provider);
  if (source.value && !sources.has(source.value)) sources.set(source.value, source.selectedOptions[0].text);
  const options = [...sources].sort((a, b) => a[1].localeCompare(b[1]));
  const key = JSON.stringify(options);
  if (key !== sourceKey) {
    const old = source.value;
    source.replaceChildren(
      new Option("All sources", ""),
      ...options.map(([id, name]) => new Option(name, id)),
    );
    source.value = old;
    sourceKey = key;
  }
  const delta = $("feedChanges");
  if (canTrack && at) {
    let added = 0,
      revised = 0;
    for (const row of events) {
      if (
        source.value &&
        row.provider !== source.value &&
        !row.related?.some((r) => r.provider === source.value)
      )
        continue;
      const value = change(row);
      if (value === "new") added++;
      if (value === "updated") revised++;
    }
    delta.options[1].text = "New · " + added;
    delta.options[2].text = "Revised · " + revised;
  } else {
    delta.options[1].text = "New";
    delta.options[2].text = "Revised";
  }
  delta.disabled = !canTrack || !at;
  for (const option of [...delta.options].slice(1)) option.disabled = delta.disabled;
  const status = delta.disabled ? "" : delta.value;
  $("markRead").disabled = !canTrack || reading || !combined.length;
  $("markRead").textContent = at ? "Mark read" : "Track changes";
  $("readNote").textContent = !canTrack
    ? "Change tracking resumes at live time."
    : (at ? "Comparing with " + short(at) + ". " : "") +
      "Marks loaded public incidents in this tab. Moving positions are excluded.";
  $("reportFilterLabel").textContent =
    status || source.value || order !== "default" ? "Feed filters active" : "Sort & filter";
  return {
    change: canTrack ? change : () => null,
    visible: orderFeed(
      events.filter(
        (e) =>
          (!source.value ||
            e.provider === source.value ||
            e.related?.some((r) => r.provider === source.value)) &&
          (!status || change(e) === status),
      ),
      order,
      camera.center,
    ),
  };
}
function showPlaces(box, q) {
  const places = findPlaces(q);
  if (!places.length) return;
  box.append(node("h3", "Go to a place"));
  for (const p of places) {
    const b = button(
      "",
      () => {
        $("search").value = "";
        $("viewScope").value = "auto";
        $("reportFilters").open = false;
        if (mobile()) panel(null);
        globe.focus(p.point, p.zoom);
        list();
      },
      "placeResult",
    );
    b.append(node("span", p.label), node("small", p.description + " ↗"));
    box.append(b);
  }
  box.append(node("h3", "Reports"));
}

function list() {
  const box = $("list"),
    context = $("context");
  box.replaceChildren();
  context.replaceChildren();
  $("storySearch").hidden = !personal || !!sim || !!selected;
  $("reportFilters").hidden =
    $("scopeNote").hidden =
    $("find").hidden =
    $("mapFilter").hidden =
      personal || !!selected;
  $("title").textContent = selected ? "Evidence" : personal ? "Personal impact" : "Situation feed";
  const live = !cursor && !offline && !sampleMode;
  const analysis = insights.update({
    rows,
    personal,
    selected,
    demo: offline || sampleMode,
    benchmark: test,
    time: activeTime(),
    profile,
    live,
    footprint:
      live && trackingFootprint && active({ category: trackingFootprint.kind }) ? trackingFootprint : null,
    baseline:
      insights.mode === "briefing" && live ? { ...changes.compare(combined), stored: changes.stored } : null,
    canMark: live && !reading && combined.length > 0,
  });
  box.hidden = analysis;
  if (analysis) {
    for (const id of ["reportFilters", "scopeNote", "find", "mapFilter"]) $(id).hidden = true;
    return;
  }
  $("table").textContent = table ? "Cards" : "Table";
  if (selected) {
    box.append(inspector(selected));
    return;
  }
  if (personal) {
    if (!sim && (browse || $("keywords").value.trim())) {
      stories(box, context);
      return;
    }
    const who = sim?.profile || profile;
    context.append(
      node(
        "p",
        sim
          ? "Sample profile · simulated events"
          : who
            ? who.zones.length +
              (who.zones.length === 1 ? " zone · " : " zones · ") +
              who.flights.length +
              (who.flights.length === 1 ? " flight · " : " flights · ") +
              who.dependencies.length +
              (who.dependencies.length === 1 ? " dependency" : " dependencies")
            : "Search reports without signing in, or save your own places and services.",
      ),
    );
    if (sim && sim.events.length > 1) {
      const steps = node("div", "", "row");
      for (const [i, e] of sim.events.entries())
        steps.append(
          button(
            i + 1 + " / " + short(e.timestamp),
            () => {
              playing = false;
              cursor = e.timestamp;
              render();
            },
            "small",
          ),
        );
      context.append(steps);
    }
    if (!who) context.append(button("Manage profile", () => $("profile").click(), "primary"));
    if (!sim && who?.zones.length) {
      const places = node("details");
      places.append(node("summary", "My watched places · " + who.zones.length));
      for (const z of who.zones)
        places.append(
          button(
            z.name + " · " + z.radius + " km",
            () => {
              enabled.add("Hazards");
              hiddenTypes.delete("zone");
              globe.focus(z.point, Math.min(60, Math.max(2, 4000 / z.radius)));
              if (mobile()) panel(null);
              render();
            },
            "placeResult",
          ),
        );
      box.append(places);
    }
    if (!matches.length)
      box.append(
        node(
          "p",
          !sim && cursor && cursor < buffer.since
            ? "Before capture. Public impact checks resume at " + utc(buffer.since) + "."
            : who
              ? "No matches in this window. Coverage is incomplete."
              : "Try a company or product name above.",
        ),
      );
    for (const m of matches) {
      const e = m.event,
        b = button("", () => inspect({ ...e, hit: true }), "report hit");
      const head = node("div", "", "row");
      head.append(
        node("b", e.severity == null ? "Unscored" : "Severity " + e.severity),
        node("span", short(e.timestamp)),
      );
      b.append(
        head,
        node("h3", e.title),
        node(
          "strong",
          "↳ " +
            m.asset.name +
            " · " +
            (m.asset.entity || (m.asset.from && m.asset.from + " → " + m.asset.to) || "Watch zone"),
        ),
      );
      if (m.kind === "flight") b.append(node("small", "Departs " + utc(m.asset.start)));
      b.append(node("small", m.reason), node("small", e.rawSummary?.window || e.source));
      box.append(b);
    }
    return;
  }
  const q = $("search").value.trim().toLowerCase();
  const searching = q && !cursor && !offline && !sampleMode;
  const candidates = searching
    ? search(q)
    : q
      ? rows.filter((e) =>
          [e.title, e.source, e.category, ...(e.entities || [])].join(" ").toLowerCase().includes(q),
        )
      : rows;
  const camera = globe.viewport(),
    local = screenScope(camera);
  const pool = local && searching ? new Set(rows.map((e) => JSON.stringify([e.provider, e.id]))) : null;
  const scoped = local
    ? candidates.filter(
        (e) => (!pool || pool.has(JSON.stringify([e.provider, e.id]))) && active(e) && inView(e, camera),
      )
    : $("mappedOnly").checked
      ? candidates.filter((e) => e.point)
      : candidates;
  const { visible, change } = filterFeed(
    incidentsOnly ? scoped.filter((e) => !positionTypes.has(e.category)) : scoped,
    camera,
  );
  visibleCount = visible.length;
  if (q.length >= 2) showPlaces(box, q);
  $("mappedOnly").disabled = local;
  $("scopeNote").textContent =
    visible.length + " · " + (local ? "On screen" : searching ? "Worldwide search" : "Worldwide");
  if (searching && !local) context.append(node("p", "All loaded sources · " + historyStatus));
  const open = (e) => inspect(searching ? { ...e, fromSearch: true } : e);
  const grid = node("table");
  if (table) {
    const header = node("tr");
    header.append(node("th", "Entity"), node("th", "Time"), node("th", "Score"));
    grid.append(header);
    box.append(grid);
  }
  for (const e of visible.slice(0, limit)) {
    if (table) {
      const tr = node("tr"),
        td = node("td");
      td.append(button(e.title, () => open(e), "small"));
      tr.append(td, node("td", short(e.timestamp)), node("td", e.severity ?? "—"));
      grid.append(tr);
    } else {
      const b = button("", () => open(e), "report"),
        head = node("div", "", "row");
      head.append(
        node(
          "b",
          e.category + (change(e) === "updated" ? " · revised" : change(e) === "new" ? " · new" : ""),
        ),
        node("span", e.scope === "reference" ? "Reference" : searching ? dateLabel(e) : short(e.timestamp)),
      );
      b.append(
        head,
        node("span", e.title),
        node("small", (e.stale ? "Stale · " : "") + e.source + countLabel(e)),
      );
      box.append(b);
    }
  }
  if (!visible.length)
    box.append(
      node(
        "p",
        reading && !lastRead
          ? "Checking public feeds…"
          : local
            ? "No located reports in view. Zoom out or select Worldwide."
            : "No matching reports. Check the time, search and layer filters.",
      ),
    );
  if (visible.length > limit)
    box.append(
      button(
        "Show more (" + (visible.length - limit) + ")",
        () => {
          limit += 50;
          list();
        },
        "small",
      ),
    );
}
function render() {
  const t = activeTime(),
    demo = offline || sampleMode;
  const retrospective = cursor != null && t < buffer.since;
  if (movement.length && !cursor) {
    const pending = movement.filter((e) => e.timestamp > t).length;
    $("clockNote").textContent = pending
      ? pending + " awaiting their observation time. Showing only reports dated up to now."
      : "";
  } else $("clockNote").textContent = "";
  const current = demo ? sampleRows.filter((e) => e.timestamp <= t) : buffer.at(t, retrospective);
  $("publicCount").textContent =
    reading && !lastRead
      ? "Checking sources…"
      : current.length +
        " reports · " +
        current.filter((e) => e.point).length +
        " located · " +
        sats.length +
        " orbital elements";
  const drawOrbit = active({ category: "satellite" }) && (insights.mode !== "coverage" || !!selected);
  if (demo || !sats.length) orbitalRows = [];
  else if (drawOrbit || !orbitalRows.length) {
    const orbitKey = [groupId, Math.floor(t / 5000), selected?.id].join(":");
    if (orbitKey !== orbitCache || !orbitalRows.length) {
      orbitalRows = orbits(sats, t, selected?.id, $("orbit").value === "satnogs" ? "satnogs" : "celestrak");
      orbitCache = orbitKey;
    }
  }
  const base = [...current, ...orbitalRows, ...passages, ...(!demo && !cursor ? fire : [])];
  const events = sim ? sim.events.filter((e) => e.timestamp <= t) : [];
  matches = sim
    ? match(sim.profile, events, t)
    : profile
      ? match(profile, demo || retrospective ? [] : base, t)
      : [];
  const visibleMatches = matches.filter((m) => active(m.event));
  const highlights = new Set(personal ? visibleMatches.map((m) => m.event.id) : []);
  const lines = [];
  const extra = [];
  if (personal) {
    const p = sim?.profile || profile;
    for (const f of p?.flights || []) {
      const a = airports.get(f.from),
        b = airports.get(f.to);
      if (active({ category: "airspace" }) && a && b && f.end >= t && f.start <= t + p.lookahead * HOUR) {
        const hit = visibleMatches.some(
          (m) => m.kind === "flight" && m.asset.name === f.name && m.asset.start === f.start,
        );
        lines.push({ coords: arc(a, b), hit });
        for (const [name, point] of [
          [f.from, a],
          [f.to, b],
        ])
          extra.push({
            id: "airport-" + name,
            title: name,
            point,
            category: "airspace",
            source: "Airport reference",
            sourceStatus: "Reference",
            scope: "reference",
            hit,
          });
      }
    }
    for (const z of p?.zones || [])
      extra.push({
        id: "zone-" + extra.length,
        title: z.name,
        category: "zone",
        point: z.point,
        radius: z.radius,
        hit: visibleMatches.some((m) => m.kind === "zone" && m.asset.name === z.name),
        source: "Local profile",
        sourceStatus: "Private",
        scope: "reference",
      });
    for (const m of visibleMatches)
      if (m.kind === "zone" && active({ category: "zone" })) lines.push({ coords: m.coords, hit: true });
  }
  rows = base
    .filter(active)
    .sort((a, b) => (b.severity ?? -1) - (a.severity ?? -1) || (b.timestamp ?? 0) - (a.timestamp ?? 0));
  const mapped = [...events.filter(active), ...extra.filter(active), ...rows]
    .filter((e) => e.point)
    .map((e) => {
      const out = { ...e, hit: highlights.has(e.id) || e.hit };
      if (e.category === "wildfire")
        out.label = e.provider?.includes("firms") ? "Thermal detection" : e.title;
      if (e.category === "storm") {
        out.label = e.title.split(" issued")[0];
        const m = e.rawSummary?.motion;
        if (m) out.track = [m.point, offset(m.point, (m.knots * 1.852) / 2, m.heading)];
      }
      if (e.category === "aircraft" && e.heading != null)
        out.label = e.title + " / " + (e.altitude == null ? "Unknown" : Math.round(e.altitude) + " m");
      if (e.category === "earthquake" && e.rawSummary?.magnitude != null)
        out.label = "M" + e.rawSummary.magnitude + " · Quake";
      if (e.category === "aircraft" && e.point && e.heading != null)
        out.track = [e.point, offset(e.point, 40, e.heading)];
      return out;
    });
  if (selected && !selected.fromSearch) {
    selected =
      mapped.find((e) => e.id === selected.id) ||
      rows.find((e) => e.id === selected.id) ||
      matches.find((m) => m.event.id === selected.id)?.event ||
      null;
  }
  globe.update(mapped, lines, selected?.id, t);
  const asset = visibleMatches.find((m) => m.kind === "asset" && !m.event.point);
  $("assetLink").hidden = !personal || !asset;
  $("assetLink").replaceChildren();
  if (personal && asset)
    $("assetLink").append(
      node("span", sim ? "SIMULATED · NO LOCATION" : "NON-GEOGRAPHIC", "micro"),
      node("b", asset.event.title),
      node("strong", "↓"),
      node("b", asset.asset.name),
      node("p", asset.asset.entity + " · " + asset.event.source),
    );
  updateTypes([...base, ...extra, ...events]);
  $("global").setAttribute("aria-pressed", !personal);
  $("mine").setAttribute("aria-pressed", personal);
  $("badge").textContent = matches.length || "";
  $("time").textContent = utc(t);
  $("history").textContent = cursor
    ? t < buffer.since && !demo
      ? "Event times only"
      : "Replay"
    : "24h window";
  $("scrub").value = cursor ? Math.round((cursor - Date.now()) / 1000) : 0;
  $("play").textContent = playing ? "Ⅱ" : "▶";
  $("play").setAttribute("aria-label", playing ? "Pause replay" : "Play replay");
  $("health").textContent = offline
    ? "Offline sample · synthetic"
    : sampleMode
      ? "Sample · " + publicState
      : publicState;
  $("health").setAttribute("aria-label", $("health").textContent + " · View data sources");
  $("health").classList.toggle(
    "limited",
    sampleMode || offline || publicState.startsWith("Partial") || publicState.startsWith("Unavailable"),
  );
  $("banner").hidden = !sim && !offline && !test;
  $("scenarioTitle").textContent = test
    ? "Benchmark · 10,000 synthetic"
    : sim
      ? "Simulation · " + sim.label
      : "Offline · synthetic";
  const stats = globe.stats();
  $("engine").textContent =
    " · " +
    stats.renderer +
    ($("power").value === "auto" && stats.renderer === "WebGL2"
      ? " · Auto " + Math.round(stats.renderScale * 100) + "%"
      : "");
  const focusIndex = Array.from($("list").querySelectorAll("button")).indexOf(document.activeElement);
  const top = $("list").scrollTop;
  const expanded = $("list").querySelector("details")?.open;
  list();
  if (expanded && $("list").querySelector("details")) $("list").querySelector("details").open = true;
  $("list").scrollTop = top;
  if (focusIndex >= 0) $("list").querySelectorAll("button")[focusIndex]?.focus({ preventScroll: true });
}
function reset() {
  insights.clear();
  sim = null;
  offline = false;
  playing = false;
  cursor = null;
  selected = null;
  personal = false;
  $("search").value = "";
  $("keywords").value = "";
  $("drawer").hidden = false;
  for (const b of document.querySelectorAll("[data-case]")) b.setAttribute("aria-pressed", "false");
  panel(null);
  globe.reset();
  render();
}
for (const b of document.querySelectorAll("[data-case]"))
  b.onclick = () => {
    if (publicOnly) return;
    if (sim?.name === b.dataset.case) {
      reset();
      return;
    }
    reset();
    personal = true;
    const name = b.dataset.case;
    sim = { ...scenario(name, Date.now()), name, label: b.childNodes[1].textContent.trim() };
    b.setAttribute("aria-pressed", "true");
    openDrawer();
    if (name === "jfk") globe.focus([-97, 39], 1.8);
    if (name === "quake") globe.focus([-122.4, 37.77], 23);
    if (name === "hormuz") globe.focus(passages[0].point, 12);
    render();
  };
$("global").onclick = reset;
$("mine").onclick = () => {
  if (!sim && !reading) loadStories();
  personal = true;
  selected = null;
  openDrawer();
  render();
};
$("clear").onclick = () => {
  if (test) location.replace("/impact.html");
  else reset();
};
$("demo").onclick = () => {
  if (publicOnly) return;
  reset();
  offline = true;
  sampleRows = sample(Date.now());
  render();
};
$("table").onclick = () => {
  table = !table;
  list();
};
$("search").onfocus = () =>
  loadCities().then(() => {
    if (!personal && !selected && $("search").value) list();
  });
$("markRead").onclick = markReports;
function resetFilters() {
  $("feedSource").value = $("feedChanges").value = "";
  $("feedOrder").value = "default";
}
$("clearFeed").onclick = () => {
  resetFilters();
  $("mappedOnly").checked = false;
  $("viewScope").value = "auto";
  $("search").value = "";
  limit = 50;
  list();
};
$("feedSource").onchange =
  $("feedOrder").onchange =
  $("feedChanges").onchange =
  $("viewScope").onchange =
  $("mappedOnly").onchange =
  $("search").oninput =
    () => {
      limit = 50;
      list();
    };
$("close").onclick = () => {
  if (selected) {
    selected = null;
    render();
  } else if (mobile()) panel(null);
  else {
    $("drawer").hidden = true;
    $("explore").hidden = false;
  }
};
$("layersBtn").onclick = () => panel($("controls").classList.contains("open") ? null : "controls");
$("simBtn").onclick = () => {
  panel("controls");
  $("scenarios").scrollIntoView({ block: "nearest" });
};
$("reportsBtn").onclick = () => {
  if ($("drawer").classList.contains("open")) panel(null);
  else openDrawer();
};
$("explore").onclick = () => {
  openDrawer();
  $("explore").hidden = true;
};
$("all").onclick = () => {
  focusIncidents(false);
  hiddenTypes.clear();
  resetFilters();
  $("mappedOnly").checked = false;
  groups.forEach((g) => enabled.add(g));
  render();
};
$("plus").onclick = () => globe.scale(1.6);
$("minus").onclick = () => globe.scale(0.625);
$("reset").onclick = () => globe.reset();
$("power").onchange = () => {
  globe.mode($("power").value);
  render();
};
$("scrub").oninput = () => {
  playing = false;
  cursor = Number($("scrub").value) ? Date.now() + Number($("scrub").value) * 1000 : null;
  render();
};
$("now").onclick = () => {
  playing = false;
  cursor = null;
  render();
};
let tick = 0;
document.addEventListener("visibilitychange", () => {
  tick = Date.now();
});
$("play").onclick = () => {
  if (!cursor) cursor = Date.now() - (sim ? 25 * 60000 : 24 * HOUR);
  playing = !playing;
  tick = Date.now();
  render();
};
document.addEventListener("keydown", (e) => {
  if ($("vault").open || $("sourcesPanel").open || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === "Escape") {
    selected = null;
    panel(null);
    $("search").blur();
    render();
    return;
  }
  if (e.target.matches("input,select,textarea")) return;
  if (e.key === "/") {
    e.preventDefault();
    if (personal && !sim) {
      selected = null;
      openDrawer();
      render();
      $("keywords").focus();
      return;
    }
    if (sim) reset();
    personal = false;
    selected = null;
    openDrawer();
    insights.clear();
    render();
    $("search").focus();
  }
  if (/^[1-6]$/.test(e.key)) layers[Number(e.key) - 1].click();
  if (e.code === "Space" && !e.target.matches("button")) {
    e.preventDefault();
    $("play").click();
  }
  if (e.key.toLowerCase() === "r") globe.reset();
});
const watch = setupVault(
  (p) => {
    profile = p;
    cameraChanged();
    if (!sim) selected = null;
    render();
  },
  (events) => {
    fire = events;
    render();
  },
  () => {
    reset();
    $("mine").click();
  },
);
$("watchCenter").onclick = () => watch(globe.viewport().center);
const sourceGroups = new Map();
const friendly = {
  usgs: "USGS earthquakes",
  eonet: "NASA EONET",
  "nws-alerts": "NWS alerts",
  "noaa-swpc": "NOAA space weather",
  "nhc-current-storms": "NOAA tropical storms",
  "firms-open": "NASA FIRMS · public",
  "nasa-firms": "NASA FIRMS · keyed",
  donki: "NASA DONKI",
  aws: "AWS Health",
  gcp: "Google Cloud",
  "cisa-kev": "CISA KEV",
  gdacs: "GDACS",
  faa: "FAA ground stops",
  statuspage: "Status pages",
  "official-rss": "Official news",
  satnogs: "SatNOGS DB · CC BY-SA 4.0",
  stations: "CelesTrak · stations",
  "gps-ops": "CelesTrak · GPS",
  starlink: "CelesTrak · Starlink",
  weather: "CelesTrak · weather",
};
const captures = [];
function sourceSnapshot() {
  captures.unshift({ at: Date.now(), list: new Map(sourceGroups) });
  if (captures.length > 48) captures.pop();
  const previous = $("captures").value;
  $("captures").replaceChildren(
    new Option("Latest checks", ""),
    ...captures.map(
      ({ at }) =>
        new Option(
          "Checked " + new Date(at).toISOString().slice(5, 19).replace("T", " ") + " UTC",
          String(at),
        ),
    ),
  );
  if (captures.some((c) => String(c.at) === previous)) $("captures").value = previous;
}
$("captures").onchange = showSources;
function showSources() {
  const box = $("sourceList");
  const view = captures.find((c) => String(c.at) === $("captures").value)?.list || sourceGroups;
  const records = new Map([...view.values()].flatMap((status) => Object.entries(status)));
  const headings = ["Reporting", "Limited or unavailable", "Optional · off", "On demand"];
  const sections = headings.map(() => []);
  const catalogIds = [...formats.flatMap((f) => f.ids), ...publishers.map((p) => p.id)];
  for (const id of catalogIds) {
    if (records.has(id) || ["chokepoints", "celestrak", "opensky-network"].includes(id)) continue;
    records.set(id, {
      status: [
        "satnogs",
        "stations",
        "weather",
        "gps-ops",
        "starlink",
        "adsb-lol",
        "digitraffic-ais",
      ].includes(id)
        ? "on demand"
        : "not checked",
    });
  }
  for (const [id, status] of records) {
    const type = sourceInfo(id);
    const level = ["configuration-required", "disabled", "license-required", "review-required"].includes(
      status.status,
    )
      ? 2
      : ["on demand", "not checked"].includes(status.status)
        ? 3
        : status.ok && !status.stale && !["degraded", "cached"].includes(status.status)
          ? 0
          : 1;
    const row = node("details", "", "sourceDetail");
    const title = node("summary", "", "row providerRow");
    const name = node("span", type.name || friendly[id] || id.replaceAll("-", " "));
    const seen = typeof status.fetchedAt === "string" ? Date.parse(status.fetchedAt) : status.fetchedAt;
    const next = typeof status.next === "string" ? Date.parse(status.next) : status.next;
    const count = Number.isFinite(status.count) ? " · " + status.count + " records" : "";
    name.append(node("small", type.topic + " · " + type.format + count));
    if (Number.isFinite(seen)) name.append(node("small", "Last success " + utc(seen)));
    title.append(
      name,
      node(
        "b",
        status.stale
          ? "stale"
          : status.cached && status.ok && level === 0
            ? "cached"
            : status.status || "unknown",
      ),
    );
    row.append(title, node("p", type.fields));
    if (status.observations)
      row.append(node("p", status.observations + " publisher observations before grouping."));
    if (Number.isFinite(next)) row.append(node("p", "Next eligible check " + utc(next)));
    if (status.budget)
      row.append(
        node(
          "p",
          "Local request budget · " +
            status.budget.usedRequests +
            " / " +
            status.budget.allowedRequests +
            " today · " +
            status.budget.status,
        ),
      );
    if (type.url) {
      const a = node("a", "Publisher feed ↗");
      a.href = type.url;
      a.rel = "noopener noreferrer";
      a.target = "_blank";
      row.append(a);
    }
    sections[level].push(row);
  }
  $("coverageNote").textContent =
    "Open a source to see how its records become cards. Counts precede grouping and map filters. Check history lasts for this tab.";
  const openIds = new Set([...box.querySelectorAll(".sourceDetail[open]")].map((el) => el.dataset.feed));
  const openSections = [...box.children].filter((el) => el.open).map((el) => el.dataset.level);
  const first = !box.childElementCount;
  box.replaceChildren();
  for (const [i, title] of headings.entries()) {
    if (!sections[i].length) continue;
    const section = node("details");
    section.dataset.level = i;
    section.open = first ? i === 0 : openSections.includes(String(i));
    for (const row of sections[i]) {
      row.dataset.feed = row.querySelector("span").firstChild.textContent;
      row.open = openIds.has(row.dataset.feed);
    }
    section.append(node("summary", title + " · " + sections[i].length), ...sections[i]);
    box.append(section);
  }
}
function recordStatus(key, status) {
  if (status) sourceGroups.set(key, status);
  else sourceGroups.delete(key);
  if ($("sourcesPanel").open) showSources();
}
$("health").onclick = () => {
  showSources();
  $("sourcesPanel").showModal();
};
$("closeSources").onclick = () => $("sourcesPanel").close();
// Reuse immutable records across reads. The replay ring only owns a new
// object when a public field (including geometry or freshness) changed.
const versions = new Map();
function reuseRows(k, events) {
  const old = versions.get(k),
    next = new Map();
  const batch = events.map((event) => {
    const key = JSON.stringify([event.provider, event.id]);
    const prior = old?.get(key),
      signature = JSON.stringify(event);
    const saved = prior?.signature === signature ? prior : { event, signature };
    next.set(key, saved);
    return saved.event;
  });
  versions.set(k, next);
  return batch;
}
let mapInputs = [],
  combined = [];
function snapshot() {
  const at = Date.now();
  const batches = [...snapshots.values()];
  if (mapInputs.length !== batches.length || batches.some((batch, i) => batch !== mapInputs[i])) {
    mapInputs = batches;
    combined = groupReports(batches.flat());
  }
  buffer.add(at, combined.concat(movement));
}
async function refresh() {
  if (reading) return;
  reading = true;
  $("refresh").disabled = true;
  const start = performance.now();
  publicState = "Checking sources";
  render();
  const failed = [];
  await Promise.all(
    ["public", "extra"].map(async (k) => {
      try {
        const result = await readFeed(feeds[k]);
        recordStatus(k, result.status);
        const bad = Object.values(result.status).filter((s) =>
          ["unavailable", "degraded", "cached", "rate-limited"].includes(s.status),
        );
        if (bad.length) failed.push(k);
        if (k === "public") otherRows = result.search;
        snapshots.set(k, reuseRows(k, result.events));
        sampleMode = false;
        if (!lastRead) {
          snapshot();
          render();
        }
      } catch {
        failed.push(k);
        if (k === "public") otherRows = otherRows.map((e) => ({ ...e, stale: true }));
        recordStatus(k, {
          [k === "public" ? "Public reports" : "Supplemental feeds"]: {
            status: snapshots.has(k) ? "cached" : "unavailable",
          },
        });
        if (snapshots.has(k))
          snapshots.set(
            k,
            snapshots.get(k).map((e) => ({ ...e, stale: true })),
          );
      }
    }),
  );
  const unavailable = failed.length === 2 && ![...snapshots.values()].some((batch) => batch.length);
  if (unavailable && !publicOnly) sampleMode = true;
  snapshot();
  lastRead = Date.now();
  if (!sampleMode && !offline) {
    journal.capture(combined, lastRead);
    if (!unavailable && snapshots.size === 2) changes.remember(combined, lastRead);
  }
  sourceSnapshot();
  metrics.refreshMs = Math.round(performance.now() - start);
  publicState =
    (unavailable ? "Unavailable" : failed.length ? "Partial coverage" : "Updated") + " · " + short(lastRead);
  reading = false;
  $("refresh").disabled = false;
  render();
}
$("refresh").onclick = refresh;
let groupNext = 0,
  regionRead = 0;
async function loadGroup() {
  groupNext = Date.now() + 7200000;
  const group = $("orbit").value,
    id = ++groupId;
  sats = [];
  orbitalRows = [];
  render();
  $("space").textContent = group ? "Checking elements…" : "Orbit off";
  recordStatus("orbit", null);
  if (!group) return;
  try {
    const response = await fetch("/api/impact-feeds?group=" + group, { signal: AbortSignal.timeout(12000) });
    const data = await response.json();
    if (id !== groupId) return;
    recordStatus("orbit", data.sourceStatus || { [group]: { status: "unavailable" } });
    sats = catalog(data.data?.elements || "");
    const status = data.sourceStatus?.[group];
    if (Number.isFinite(status?.next)) groupNext = Math.max(Date.now() + 60000, status.next);
    $("space").textContent = sats.length
      ? sats.length + " orbital element sets · " + data.sourceStatus[group].status
      : "No orbital data · " + (data.sourceStatus?.[group]?.status || "unavailable");
  } catch {
    if (id === groupId) {
      if (group === "satnogs") groupNext = Date.now() + 600000;
      recordStatus("orbit", { [group]: { status: "unavailable" } });
      $("space").textContent = "Orbit data unavailable";
    }
  }
  render();
}
$("orbit").onchange = loadGroup;
let regionCenter = null;
const regions = {
  mao: [-60.02, -3.12],
  bel: [-48.5, -1.45],
  hel: [24.9, 60.2],
  nyc: [-73.8, 40.7],
  lon: [-0.45, 51.47],
};
async function loadRegion(auto = false) {
  regionRead = Date.now();
  const key = $("area").value,
    id = ++areaId;
  if (!auto) {
    trackingFootprint = null;
    movement = [];
    recordStatus("movement", null);
    snapshot();
    render();
  }
  if (!key) {
    $("tracking").textContent = "";
    return;
  }
  const kind = key === "hel" || key === "view-sea" ? "vessel" : "aircraft";
  if (!auto) regionCenter = regions[key] || globe.viewport().center;
  if (!regionCenter) return;
  const [x, y] = regionCenter;
  if (!auto) {
    focusIncidents(false);
    enabled.add(groups[layer({ category: kind })]);
    hiddenTypes.delete(kind);
    globe.focus([x, y], kind === "vessel" ? 43 : 23);
  }
  $("tracking").textContent = "Checking viewport…";
  try {
    const query = "?type=" + kind + "&limit=1000&bbox=" + trackingBox([x, y], kind).join(",");
    const result = await readFeed(feeds.movement, query);
    if (id !== areaId) return;
    recordStatus("movement", result.status);
    trackingFootprint = {
      bounds: trackingBox([x, y], kind),
      kind,
      at: Date.now(),
      ok: Object.values(result.status).some((s) => s.ok === true && s.status === "live"),
      count: result.events.length,
    };
    movement = [
      ...new Map(result.events.sort((a, b) => a.timestamp - b.timestamp).map((e) => [e.id, e])).values(),
    ];
    snapshot();
    $("tracking").textContent = movement.length
      ? movement.length +
        " reported contacts near " +
        y.toFixed(1) +
        ", " +
        x.toFixed(1) +
        (Object.values(result.status).some((s) => s.status === "degraded") ? " / degraded" : "") +
        " · incomplete coverage"
      : "No positions returned · " +
        [...new Set(Object.values(result.status).map((s) => s.status))].join(", ");
  } catch {
    if (id === areaId) {
      trackingFootprint = { bounds: trackingBox([x, y], kind), kind, at: Date.now(), ok: false };
      movement = movement.map((e) => ({ ...e, stale: true }));
      snapshot();
      recordStatus("movement", { Tracking: { status: "unavailable" } });
      $("tracking").textContent = "Tracking unavailable";
    }
  }
  render();
}
$("area").onchange = () => loadRegion();
$("scanRegion").onclick = () => {
  if (!$("area").value) $("area").value = "view-air";
  loadRegion();
};
Object.defineProperty(window, "__LIVE_MAP__", {
  get: () =>
    Object.freeze({
      layers: [...enabled],
      incidentsOnly,
      situationView: insights.mode,
      coverageCells: insights.cells,
      hiddenTypes: [...hiddenTypes],
      indexed: archiveCards().length + orbitalRows.length,
      mappedTypes: [...new Set(rows.filter((r) => r.point).map((r) => r.category))],
      count: rows.length,
      feedCount: personal || selected || insights.mode !== "feed" ? null : visibleCount,
      feedScope: screenScope(globe.viewport()) ? "screen" : "world",
      selectedId: selected?.scope === "public" ? selected.id : null,
      matches: matches.map((m) => ({ kind: m.kind, severity: m.event.severity })),
      scenario: sim?.name,
      mode: personal ? "personal" : "global",
      sample: offline || sampleMode,
      metrics: { ...metrics },
      ...globe.stats(),
    }),
});
if (test) globe.benchmark(10000);
render();
document.body.dataset.liveMapReady = "1";
requestAnimationFrame(() => {
  metrics.firstFrameMs = Math.round(performance.now());
});
refresh().then(loadStories);
loadGroup();
if (location.hash === "#history") $("openHistory").click();
setInterval(() => {
  if (document.hidden) return;
  const now = Date.now();
  if (playing) {
    cursor += (now - tick) * parseInt($("speed").value, 10);
    tick = now;
    if (cursor >= now) {
      cursor = null;
      playing = false;
    }
    render();
  } else if (!cursor && now - lastPaint > 4900) {
    lastPaint = now;
    render();
  }
  if (!reading && !offline && now - lastRead > 120000) refresh();
  const region = $("area").value;
  if (
    !offline &&
    !cursor &&
    region &&
    regionCenter &&
    inView({ point: regionCenter }, globe.viewport()) &&
    active({ category: ["hel", "view-sea"].includes(region) ? "vessel" : "aircraft" }) &&
    now - regionRead > (["hel", "view-sea"].includes(region) ? 65000 : 200000)
  )
    loadRegion(true);
  if (!offline && !cursor && $("orbit").value && active({ category: "satellite" }) && now >= groupNext)
    loadGroup();
  if (!offline && !reading && now - readAt >= 300000) loadStories();
}, 500);
