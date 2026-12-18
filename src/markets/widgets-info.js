// Widgets that read schedules, already loaded events and server setup metadata.
import { financialReports, renderReportList, renderSeriesObservations, renderSourceStatus, reportCount, reportSources } from "../dashboards/finance-reports.js";
import { CALENDAR_RETRIEVED_ON, CALENDAR_SOURCES, HOLIDAY_COVERAGE, upcomingEvents } from "./calendar-data.js";
import { MARKETS, formatCountdown, marketStatus } from "./market-hours.js";
import { esc, link, messageHtml } from "./widget-kit.js";

const STATE_TEXT = { open: "Open", closed: "Closed", break: "Lunch break", holiday: "Holiday", weekend: "Weekend" };

export const hoursWidget = {
  type: "hours", title: "Market hours", w: 4, h: 5, minW: 3, minH: 3,
  mount(api) {
    const paint = () => {
      const now = api.now();
      const rows = MARKETS.map((m) => marketStatus(m, now));
      api.body.innerHTML = '<div class="mw-scroll"><table class="mw-table"><thead><tr><th scope="col">Exchange</th><th scope="col">Status</th><th scope="col">Local time</th><th scope="col">Next</th></tr></thead><tbody>' +
        rows.map((r) => '<tr><th scope="row">' + esc(r.name) + '<small> ' + esc(r.mic) + "</small></th><td><span class=\"mw-pill\" data-open=\"" + (r.state === "open") + '">' + STATE_TEXT[r.state] + (r.early ? ", early close" : "") + (r.holidayKnown ? "" : " (regular hours)") + "</span>" + (r.reason && r.state === "holiday" ? "<small> " + esc(r.reason) + "</small>" : "") + "</td><td>" + esc(r.localTime) + "</td><td>" +
          (r.changesAt ? r.changesTo + " in " + formatCountdown(r.changesAt - now) : "Unknown") + "</td></tr>").join("") + "</tbody></table></div>" +
        '<p class="mw-note">Regular sessions only, in each exchange\'s own time zone, so daylight saving is handled. Holidays and early closes are loaded for NYSE and Nasdaq only (' + link(HOLIDAY_COVERAGE.XNYS.url, "NYSE calendar") + ", " + HOLIDAY_COVERAGE.XNYS.from + " to " + HOLIDAY_COVERAGE.XNYS.to +
        "). For the other exchanges a local public holiday is not known here and the status may be wrong on those days. Hours other than NYSE are not checked against each exchange this session. Pre-market, after-hours and futures sessions are not shown.</p>";
      api.status({ state: "ok", source: { name: "Exchange regular hours and NYSE calendar", url: HOLIDAY_COVERAGE.XNYS.url }, asOf: new Date(now).toISOString(), note: "computed in your browser" });
    };
    paint();
    const timer = setInterval(paint, 30000);
    api.onDestroy(() => clearInterval(timer));
    return { refresh: paint };
  },
};

export const calendarWidget = {
  type: "calendar", title: "Economic calendar", w: 4, h: 5, minW: 3, minH: 3,
  mount(api) {
    const paint = () => {
      const today = new Date(api.now()).toISOString().slice(0, 10);
      const { list, lastKnown, coverageEnds } = upcomingEvents(today, { limit: 14 });
      api.body.innerHTML = list.length ? '<ul class="mw-list">' + list.map((e) => '<li><time datetime="' + esc(e.date) + '">' + esc(e.date) + "</time> <span>" + esc(e.title) + (e.time ? " <small>" + esc(e.time) + " New York</small>" : "") + "</span><small>" + link(CALENDAR_SOURCES[e.source].url, CALENDAR_SOURCES[e.source].name) + (e.note ? " · " + esc(e.note) : "") + "</small></li>").join("") + "</ul>" +
          '<p class="mw-note">Official calendars of the Federal Reserve, ECB and US BLS (CPI, employment), copied ' + CALENDAR_RETRIEVED_ON + ". Other releases are not listed, so a gap does not mean nothing is scheduled.</p>"
        : messageHtml("empty", coverageEnds ? "The saved schedule ends " + lastKnown + ". It needs a refresh from the publishers' calendars." : "No upcoming events in the saved schedule.");
      api.status({ state: coverageEnds ? "stale" : "ok", source: { name: "Fed, ECB and BLS official calendars" }, asOf: CALENDAR_RETRIEVED_ON, note: "saved copy" });
    };
    paint();
    return { refresh: paint };
  },
};

export const filingsWidget = {
  type: "filings", title: "Filings and official series", w: 7, h: 7, minW: 4, minH: 4,
  mount(api) {
    let text = "", source = "";
    const paint = () => {
      const state = api.env.getState() || {};
      const reports = financialReports(state.events || []);
      api.body.innerHTML = '<div class="mw-form"><label>Search<input type="search" data-q value="' + esc(text) + '"></label><label>Source<select data-src><option value="">All</option>' + reportSources(reports).map(([id, name]) => '<option value="' + esc(id) + '"' + (id === source ? " selected" : "") + ">" + esc(name) + "</option>").join("") + "</select></label></div>" +
        '<p class="mw-note">' + esc(reportCount(reports, { text, source })) + '</p><div class="mw-reports">' + renderReportList(reports, { text, source }) + "</div>" + renderSeriesObservations((state.events || []).filter((e) => e.seriesId)) + renderSourceStatus(state.sourceStatus || {});
      api.status({ state: reports.length ? "ok" : "empty", source: { name: "SEC EDGAR, FRED, EIA through Live Map" }, note: "already loaded events" });
    };
    api.body.addEventListener("input", (e) => { if (e.target.matches("[data-q]")) { text = e.target.value; const pos = e.target.selectionStart; paint(); const q = api.body.querySelector("[data-q]"); q.focus(); q.setSelectionRange(pos, pos); } });
    api.body.addEventListener("change", (e) => { if (e.target.matches("[data-src]")) { source = e.target.value; paint(); } });
    api.onDestroy(api.env.onEvents?.(paint) || (() => {}));
    paint();
    return { refresh: paint };
  },
};

const NEWS_DOMAINS = new Set(["finance-markets", "commodity-supply-chain"]);
const NEWS_WORDS = /\b(market|markets|stocks?|bond|yield|inflation|central bank|interest rate|rates?|oil|gas|opec|tariff|trade|currency|econom\w+|gdp|jobs|recession)\b/i;
const RECORDS = new Set(["sec-edgar", "fred", "eia"]);

/** Loaded events that read as market news, newest first. Filing and series records are in Filings. */
export function marketNews(events = []) {
  return events.filter((e) => e && typeof e.title === "string" && !RECORDS.has(String(e.provider || e.sourceId || "")) && !e.seriesId &&
    (NEWS_DOMAINS.has(e.domain) || (e.domain === "major-news" && NEWS_WORDS.test(e.title + " " + (e.summary || "")))))
    .map((e) => ({ e, time: Date.parse(e.sourcePublishedAt ?? e.publishedAt ?? e.occurredAt) })).sort((a, b) => (Number.isFinite(b.time) ? b.time : -Infinity) - (Number.isFinite(a.time) ? a.time : -Infinity)).slice(0, 20);
}

export const newsWidget = {
  type: "news", title: "Market news (loaded events)", w: 4, h: 5, minW: 3, minH: 3,
  mount(api) {
    const paint = () => {
      const items = marketNews((api.env.getState() || {}).events);
      api.body.innerHTML = items.length ? '<ul class="mw-list">' + items.map(({ e, time }) => "<li><time>" + (Number.isFinite(time) ? esc(new Date(time).toISOString().slice(0, 16).replace("T", " ")) + " UTC" : "Time unknown") + "</time> <span>" + link(e.sourceUrl, e.title) + "</span><small>" + esc(e.sourceName || "Source unknown") + "</small></li>").join("") + "</ul>" +
        '<p class="mw-note">Headlines from the events the map has already loaded (finance, commodity and market-related major news). No separate news fetch. Not a complete market news feed.</p>'
        : messageHtml("empty", "No market-related events in the loaded window. Widen the map's time window or check the source status.");
      api.status({ state: items.length ? "ok" : "empty", source: { name: "Live Map loaded events" }, note: "no separate fetch" });
    };
    api.onDestroy(api.env.onEvents?.(paint) || (() => {}));
    paint();
    return { refresh: paint };
  },
};

const PROVIDER_STATUS_WORDS = [[/config|disabled|missing|required/, "missing"], [/live|operational|ok|monitoring|partial/, "configured"]];
export function setupStatus(status) {
  if (!status) return "unknown";
  for (const [pattern, label] of PROVIDER_STATUS_WORDS) if (pattern.test(String(status).toLowerCase())) return label;
  return "unknown";
}

export const setupWidget = {
  type: "setup", title: "Provider setup", w: 4, h: 5, minW: 3, minH: 3,
  mount(api) {
    const paint = async () => {
      api.status({ state: "loading" });
      let rows = [];
      try {
        const { MASTER_SOURCE_REGISTRY } = await import("../sources/master-source-registry.js");
        const { providerSetup } = await import("../sources/provider-setup.js");
        const status = (api.env.getState() || {}).sourceStatus || {};
        rows = MASTER_SOURCE_REGISTRY.filter((s) => s.implemented && (s.environmentVariables || []).some((v) => /^(FRED_|EIA_|SEC_)/.test(v)))
          .map((s) => ({ name: s.name, id: s.id, status: (status[s.adapterId] ?? status[s.id])?.status, variables: providerSetup(s).variables.filter((v) => v.role !== "unread") }));
      } catch { rows = []; }
      const crypto = await api.client.load("crypto");
      const cryptoOn = crypto.state !== "needs-setup" && crypto.state !== "failed";
      rows.push({ name: "Crypto prices (public exchange)", id: "crypto", status: crypto.state === "failed" ? undefined : cryptoOn ? "live" : "disabled", variables: [{ name: "MARKET_DATA_CRYPTO_ENABLED", role: "switch" }, { name: "MARKET_DATA_CRYPTO_TERMS_REVIEWED", role: "confirm" }] });
      const research = api.research ? await api.research.load("status") : null;
      const server = research?.state === "ok" ? research.data : null;
      rows.push({ name: "SEC company research (financials, screener, Form 4)", id: "sec-research", status: server ? (server.sec.configured ? "live" : "missing") : undefined, variables: [{ name: "SEC_CONTACT_EMAIL", role: "credential" }] });
      rows.push({ name: "Stock quotes (your own provider key; owner only)", id: "quotes", status: server ? (server.quotes.configured ? "live" : "missing") : undefined,
        note: server?.quotes.configured ? (server.quotes.ownerAccess ? "Enabled, and this address is on the owner list." : "Configured. This address is not on the owner list, so quotes are hidden here.") : "Provider: finnhub or twelvedata. Their free terms allow personal use only.",
        variables: ["FINANCE_API_KEY", "FINANCE_QUOTES_PROVIDER", "FINANCE_QUOTES_TERMS_REVIEWED", "FINANCE_QUOTES_OWNER_IPS"].map((name) => ({ name, role: "setting" })) });
      if (api.signal.aborted) return;
      api.body.innerHTML = rows.map((r) => { const st = setupStatus(r.status); return '<section class="mw-prov"><h4>' + esc(r.name) + ' <span class="mw-pill" data-setup="' + st + '">' + st + "</span></h4>" + (r.note ? '<p class="mw-note">' + esc(r.note) + "</p>" : "") +
        '<p class="mw-vars">' + r.variables.map((v) => '<button type="button" class="mw-copy" data-copy="' + esc(v.name) + '" title="Copy variable name"><code>' + esc(v.name) + "</code></button>").join(" ") + "</p></section>"; }).join("") +
        '<p class="mw-note">Names and status only. This page never asks for, stores or shows a key. Set values in your hosting provider\'s server environment, then redeploy. Status comes from what the server reports for each source; "unknown" means it did not say.</p><p class="mw-sr" data-copied role="status"></p>';
      api.status({ state: "ok", source: { name: "Live Map source registry and server status" }, asOf: new Date(api.now()).toISOString() });
    };
    api.body.addEventListener("click", async (e) => {
      const name = e.target.closest("[data-copy]")?.dataset.copy;
      if (!name) return;
      let ok = false;
      try { await navigator.clipboard.writeText(name); ok = true; } catch { ok = false; }
      api.announce(ok ? name + " copied" : "Copy is blocked here. Select the name to copy it.");
      const live = api.body.querySelector("[data-copied]"); if (live) live.textContent = ok ? name + " copied" : "Copy blocked; select the name.";
    });
    paint();
    return { refresh: paint };
  },
};
