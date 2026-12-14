import { coverageGrid, cellAt, delayed, recent } from "../lib/feeds/coverage.js";
import { near } from "../lib/impact-engine/index.js";
import { findPlaces, loadCities } from "../lib/feeds/watch.js";
import { briefing, comparePlaces, timeline } from "../lib/impact-engine/insights.js";
import { safeSourceUrl } from "../sources/source-url.js";
const $ = (id) => document.getElementById(id);
const titles = {
  coverage: "Coverage heatmap",
  briefing: "Intelligence briefing",
  compare: "Compare locations",
};
const coords = ([x, y]) => y.toFixed(2) + "°, " + x.toFixed(2) + "°";
export function insightViews({ globe, node, button, inspect, open, render, utc, dateLabel, mark }) {
  let lastInputs = [],
    footprint,
    mode = "feed",
    picked = null,
    grid,
    previous = [],
    lastStep,
    sourceRows = [],
    now,
    hours,
    canMark,
    baseline,
    profile,
    live;
  const windows = $("analysisWindow"),
    tabs = [...$("insightTabs").querySelectorAll("button")];
  function choose(id) {
    mode = id;
    picked = null;
    lastInputs = [];
    $("insights").scrollTop = 0;
    for (const b of tabs) b.setAttribute("aria-pressed", b.dataset.view === mode);
    if (id === "compare") loadCities();
    open();
    render();
  }
  for (const b of tabs) b.onclick = () => choose(b.dataset.view);
  $("exitCoverage").onclick = () => choose("feed");
  windows.onchange = render;
  $("gridSize").onchange = render;
  $("centerCell").onclick = () => {
    picked = null;
    showCell();
  };
  function report(e, tag) {
    const b = button("", () => inspect(e), "insightReport");
    b.append(
      node("small", [tag, delayed(e) ? "Stale" : "", e.source, dateLabel(e)].filter(Boolean).join(" · ")),
      node("strong", e.title),
    );
    if (mode === "coverage" && e.geometry?.type === "Point")
      b.append(node("small", coords(e.point), "micro"));
    return b;
  }
  function metric(value, label) {
    const m = node("div");
    m.append(node("strong", value), node("small", label));
    return m;
  }
  function reportList(box, events) {
    let start = 0;
    const more = button("Show more", append, "small");
    function append() {
      more.remove();
      for (const e of events.slice(start, start + 10)) box.append(report(e));
      start += 10;
      if (events.length > start) box.append(more);
    }
    append();
  }
  function showCell() {
    const p = picked || globe.viewport().center;
    globe.locate(p, footprint);
    const cell = cellAt(grid, p);
    const area = grid.areas.filter((e) => near(p, e, 0));
    const list = $("cellDetails");
    $("areaLabel").textContent = picked ? "Selected cell" : "Map center";
    list.replaceChildren(node("div", coords(p), "micro"));
    if (area.length) {
      list.append(
        node("h3", area.length + (area.length === 1 ? " alert" : " alerts") + " covering this point"),
      );
      reportList(list, area);
    }
    if (cell) {
      list.append(
        node(
          "h3",
          cell.rows.length + (cell.rows.length === 1 ? " observation" : " observations") + " in this cell",
        ),
      );
      reportList(list, cell.rows);
    } else list.append(node("p", "No point observations here. Local conditions are unknown."));
    const busiest = [...grid.cells.values()].sort((a, b) => b.rows.length - a.rows.length).slice(0, 6);
    if (busiest.length) list.append(node("h3", "Most reported cells"));
    for (const c of busiest) {
      const center = [c.west + grid.step / 2, c.north - grid.step / 2];
      const b = button(
        "",
        () => {
          picked = center;
          globe.focus(center, Math.min(40, 16 / grid.step));
          showCell();
          $("areaLabel").scrollIntoView({ block: "start" });
        },
        "cellButton",
      );
      b.append(node("span", coords(center)), node("b", c.rows.length + " ↗"));
      list.append(b);
    }
  }
  function heat(rows) {
    const step = Number($("gridSize").value);
    const records = rows.filter((e) => e.point && e.category !== "satellite" && recent(e, now, hours));
    if (
      lastStep !== step ||
      previous.length !== records.length ||
      records.some((e, i) => previous[i] !== e)
    ) {
      previous = records;
      lastStep = step;
      grid = coverageGrid(records, now, hours, step);
    }
    globe.coverage(grid, (p) => {
      picked = p;
      open();
      showCell();
      $("areaLabel").scrollIntoView({ block: "start" });
    });
    const hint = $("observedRegion");
    hint.hidden = !footprint;
    if (footprint) {
      const outdated = now - footprint.at > 600000;
      hint.textContent =
        "Dashed outline · " +
        footprint.kind +
        " query at " +
        utc(footprint.at) +
        " · " +
        (outdated
          ? "Older check"
          : !footprint.ok
            ? "Limited or unavailable"
            : footprint.count + " positions returned") +
        ". Receiver coverage is incomplete.";
    }
    const stats = $("coverageStats");
    stats.className = "insightMetrics";
    stats.replaceChildren(
      metric(grid.cells.size, "Cells"),
      metric(grid.total, "Points"),
      metric(grid.areas.length, "Areas"),
    );
    showCell();
  }
  function update(state) {
    resetPlaces(state.profile);
    const { personal, selected, demo, rows } = state;
    const available = !personal && !demo && !state.benchmark;
    if (!available) {
      mode = "feed";
      picked = null;
    }
    const visible = available && !selected && mode !== "feed";
    if (!visible || mode !== "compare") globe.compare([]);
    footprint = state.footprint;
    $("insightTabs").hidden = !available || !!selected;
    $("insights").hidden = !visible;
    $("drawer").dataset.view = visible ? mode : "feed";
    $("exitCoverage").hidden = !visible || mode !== "coverage";
    if (!visible || mode !== "coverage") {
      globe.coverage(undefined);
      grid = lastStep = undefined;
      previous = [];
    }
    for (const b of tabs) b.setAttribute("aria-pressed", b.dataset.view === mode);
    if (!visible) {
      lastInputs = [];
      return false;
    }
    $("title").textContent = titles[mode];
    for (const key of Object.keys(titles)) $(key + "Pane").hidden = mode !== key;
    const windowHours = Number(windows.value);
    const records = rows.filter(
      (e) =>
        recent(e, state.time, windowHours) &&
        !["satellite", "passage"].includes(e.category) &&
        (mode === "coverage" || !["aircraft", "vessel"].includes(e.category)),
    );
    const inputs = [
      mode,
      windowHours,
      $("gridSize").value,
      state.live,
      state.live ? Math.floor(state.time / 60000) : state.time,
      state.profile,
      state.baseline?.at,
      state.canMark,
      footprint,
      mode === "coverage" && !picked ? coords(globe.viewport().center) : null,
      ...records,
    ];
    if (inputs.length === lastInputs.length && inputs.every((v, i) => lastInputs[i] === v)) return true;
    lastInputs = inputs;
    now = state.time;
    hours = windowHours;
    sourceRows = records;
    profile = state.profile;
    canMark = state.canMark;
    baseline = state.baseline;
    live = state.live;
    if (mode === "coverage") heat(records);
    if (mode === "briefing") showBriefing();
    if (mode === "compare") showComparison();
    return true;
  }

  let briefFilter = "all";
  function showBriefing() {
    const box = $("briefingPane"),
      summary = briefing(sourceRows, now, hours, live ? baseline : null);
    const prior = live && baseline?.at;
    const totals = node("div", "", "insightMetrics");
    if (prior) totals.append(metric(summary.added, "New"), metric(summary.revised, "Revised"));
    else totals.append(metric(summary.total, "Reports"));
    totals.append(metric(summary.stale, "Stale"));
    const overline = node(
      "div",
      prior ? "Since " + utc(prior) : live ? "First look" : "Replay · " + utc(now),
      "micro",
    );
    const markButton = button("Mark read", mark, "small");
    markButton.disabled = !canMark;
    const row = node("div", "", "row");
    row.append(overline);
    if (live) row.append(markButton);
    const headline = prior
      ? summary.items.length
        ? summary.items.length +
          (summary.items.length === 1 ? " change" : " changes") +
          " across " +
          summary.total +
          " reports"
        : "No changes in this window"
      : "Latest public reports";
    box.replaceChildren(row, node("h3", headline), totals);
    if (live)
      box.append(
        node(
          "p",
          baseline.stored
            ? "Changes are compared with the last visit on this device for up to 24 hours. Mark read starts a new comparison."
            : "Visit storage unavailable. Mark read compares reports in this tab.",
        ),
      );
    box.append(
      node(
        "p",
        "Worldwide · Enabled incident layers. Stale reports appear last. Missing reports may reflect a feed gap.",
      ),
    );
    if (prior) {
      const filters = node("div", "", "scopeButtons");
      for (const [key, label] of [
        ["all", "All changes"],
        ["new", "New"],
        ["updated", "Revised"],
      ]) {
        const b = button(
          label,
          () => {
            briefFilter = key;
            showBriefing();
          },
          "small",
        );
        b.setAttribute("aria-pressed", briefFilter === key);
        filters.append(b);
      }
      box.append(filters);
    }
    const shown = summary.items.filter((v) => !prior || briefFilter === "all" || briefFilter === v.change);
    if (!shown.length) {
      box.append(node("p", "No matching changes. Check other windows or return to Feed."));
      if (summary.total) {
        box.append(node("h3", "Still in view"));
        for (const { e } of briefing(sourceRows, now, hours, null).items.slice(0, 4)) box.append(report(e));
      }
    } else {
      const top = shown[0].e;
      const topic = top.category.replaceAll("-", " ");
      const count = shown.filter((v) => v.e.category === top.category).length;
      box.append(
        node(
          "p",
          count +
            " " +
            topic +
            " " +
            (count === 1 ? "report" : "reports") +
            " in this selection. Highest ranked from " +
            top.source +
            ".",
          "briefLead",
        ),
      );
    }
    let n = 0;
    const more = button("Show more", append, "small");
    function append() {
      more.remove();
      for (const { e, change } of shown.slice(n, n + 12))
        box.append(report(e, change === "updated" ? "Revised" : change === "new" ? "New" : e.category));
      n += 12;
      if (n < shown.length) box.append(more);
    }
    append();
  }

  let places = [],
    bucket = -1,
    lastProfile;
  const finder = $("compareQuery"),
    options = $("compareOptions"),
    select = $("intervalSelect");
  select.onchange = () => {
    bucket = Number(select.value);
    showComparison();
  };
  function add(zone) {
    if (places.length === 3) return;
    if (
      !places.some(
        (z) => z.point[0] === zone.point[0] && z.point[1] === zone.point[1] && z.radius === zone.radius,
      )
    )
      places.push({ ...zone, point: [...zone.point] });
    finder.value = "";
    options.replaceChildren();
    bucket = -1;
    showComparison();
  }
  function resetPlaces(p) {
    if (lastProfile === p) return;
    lastProfile = p;
    profile = p;
    sourceRows = [];
    lastInputs = [];
    globe.compare([]);
    places = [];
    bucket = -1;
    finder.value = "";
    options.replaceChildren();
    $("comparisons").replaceChildren();
    $("zoneChoices").replaceChildren();
  }
  function suggestions() {
    options.replaceChildren();
    if (!finder.value.trim()) return;
    const matches = findPlaces(finder.value);
    for (const place of matches)
      options.append(
        button(
          place.label + " · " + place.description,
          () => add({ name: place.label, point: place.point, radius: 100 }),
          "placeResult",
        ),
      );
    if (!matches.length) options.append(node("p", "Try a city, country or airport code."));
  }
  finder.oninput = suggestions;
  finder.onfocus = () => loadCities().then(suggestions);
  $("compareCenter").onclick = () => add({ name: "Map center", point: globe.viewport().center, radius: 100 });
  windows.addEventListener("change", () => {
    bucket = -1;
    if (mode === "compare") showComparison();
  });
  function showComparison() {
    const box = $("comparisons"),
      choices = $("zoneChoices");
    choices.replaceChildren();
    finder.disabled = $("compareCenter").disabled = places.length >= 3;
    if (places.length < 3)
      for (const z of profile?.zones || []) choices.append(button("+ " + z.name, () => add(z), "small"));
    const groups = comparePlaces(sourceRows, places, now, hours);
    const max = Math.max(1, ...groups.flatMap((g) => g.bars)),
      size = (hours * 3600000) / 12,
      start = now - 12 * size;
    box.replaceChildren();
    if (places.length < 2)
      box.append(
        node(
          "p",
          places.length
            ? "Add another place to compare."
            : "Choose up to three places. Each starts with a 100 km radius or your saved watch radius. Searches stay on this device.",
        ),
      );
    globe.compare(places);
    select.hidden = !places.length;
    if (!places.length) return;
    select.replaceChildren(
      new Option("All intervals", "-1"),
      ...Array.from(
        { length: 12 },
        (_, i) => new Option(utc(start + i * size) + " – " + utc(start + (i + 1) * size), String(i)),
      ),
    );
    select.value = String(bucket);
    const row = node("div", "", "row");
    row.append(
      node(
        "small",
        bucket < 0
          ? "12 intervals · " + utc(start) + " – " + utc(now)
          : utc(start + size * bucket) + " – " + utc(start + size * (bucket + 1)),
      ),
    );
    if (bucket >= 0)
      row.append(
        button(
          "All times",
          () => {
            bucket = -1;
            showComparison();
          },
          "small",
        ),
      );
    box.append(row);
    const columns = node("div", "", "compareColumns");
    for (const { zone, events, bars, stale, sources } of groups) {
      const col = node("section", "", "placeColumn");
      const remove = button(
        "×",
        () => {
          places = places.filter((p) => p !== zone);
          showComparison();
        },
        "small",
      );
      remove.setAttribute("aria-label", "Remove " + zone.name);
      const name = button(
        zone.name,
        () => globe.focus(zone.point, Math.min(50, 1800 / zone.radius)),
        "small",
      );
      name.title = "Locate on map";
      const head = node("div", "", "row");
      head.append(name, remove);
      const radius = node("select");
      radius.setAttribute("aria-label", zone.name + " radius");
      for (const km of [...new Set([25, 50, 100, 250, 500, 1000, zone.radius])].sort((a, b) => a - b))
        radius.add(new Option(km + " km", km, false, km === zone.radius));
      radius.onchange = () => {
        zone.radius = Number(radius.value);
        showComparison();
      };
      col.append(head, node("small", coords(zone.point)), radius);
      const hist = node("div", "", "compareBars");
      for (const [i, value] of bars.entries()) {
        const bar = button("", () => {
          bucket = bucket === i ? -1 : i;
          showComparison();
        });
        bar.title = utc(start + i * size) + " · " + value + " reports";
        bar.setAttribute("aria-label", zone.name + " " + bar.title);
        bar.setAttribute("aria-pressed", bucket === i);
        const fill = node("span");
        fill.style.height = value ? Math.max(6, (value * 100) / max) + "%" : "2px";
        if (!value) fill.className = "empty";
        bar.append(fill);
        hist.append(bar);
      }
      col.append(
        metric(events.length, "Reports"),
        node("small", sources + (sources === 1 ? " feed · " : " feeds · ") + stale + " stale"),
        hist,
      );
      const shown = events.filter(
        (e) => bucket < 0 || Math.min(11, Math.floor((e.timestamp - start) / size)) === bucket,
      );
      if (!shown.length) col.append(node("p", "No reports here. Coverage unknown."));
      else reportList(col, shown);
      columns.append(col);
    }
    box.append(
      columns,
      node(
        "p",
        "Select a bar to filter all lists. Totals cover the whole window. Overlapping areas may share reports. Routine tracks are excluded.",
      ),
    );
  }

  let reverse = false;
  function history(box, event, journal, until) {
    const entries = timeline(event, journal, until);
    const reports = entries.filter((v) => v.kind === "report").length;
    const top = node("div", "", "row"),
      stream = node("div", "", "evidenceStream");
    const order = button(
      reverse ? "Newest first" : "Oldest first",
      () => {
        reverse = !reverse;
        draw();
      },
      "small",
    );
    function draw() {
      order.textContent = reverse ? "Newest first" : "Oldest first";
      stream.replaceChildren();
      for (const item of reverse ? [...entries].reverse() : entries) {
        const row = node("article", "", "historyStep " + item.kind);
        const meta = node("small", item.detail + " · " + dateLabel({ ...item, timestamp: item.at }));
        row.append(meta);
        const url = safeSourceUrl(item.sourceUrl);
        const link = node(url ? "a" : "strong", item.source + (url ? " ↗" : ""));
        if (url) {
          link.href = url;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
        }
        row.append(link);
        if (item.detail !== "First seen here") row.append(node("p", item.title));
        stream.append(row);
      }
    }
    top.append(node("h3", "Incident timeline"), order);
    box.append(
      top,
      node(
        "p",
        reports +
          (reports === 1 ? " source report" : " linked reports") +
          " · Source dates and changes observed in this tab. Repeated reports may share an origin.",
      ),
      stream,
    );
    draw();
  }
  return {
    update,
    history,
    choose,
    resetPlaces,
    clear() {
      mode = "feed";
      picked = null;
    },
    get mode() {
      return mode;
    },
    get cells() {
      return grid?.cells.size || 0;
    },
  };
}
