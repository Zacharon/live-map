import { escapeHtml, safeSourceUrl } from "../events/event-normalizer.js";
import { EIA_DATASETS, FRED_SERIES_ALLOWLIST } from "../data/providers/finance-commodity-config.js";

const SOURCES = [["sec-edgar", "SEC filings"], ["fred", "FRED"], ["eia", "EIA"]];
const SHOWN = 25;

// Live records name their adapter in `provider`; older and fixture records use `sourceId`.
const sourceKey = (event) => String(event.provider || event.sourceId || event.sourceName || "unknown");

const link = (url, label) => {
  const safe = safeSourceUrl(url);
  return safe ? '<a href="' + escapeHtml(safe) + '" target="_blank" rel="noopener noreferrer">' + label + " ↗</a>" : label;
};

function timeOf(value) {
  if (value === null || value === undefined || value === "") return null;
  const time = typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(time) && Math.abs(time) <= 8.64e15 ? time : null;
}

const shortTime = (time) => new Date(time).toISOString().replace("T00:00:00.000Z", "").replace(/:\d\d\.\d{3}Z$/, " UTC").replace("T", " ");

function reportTime(event) {
  const published = timeOf(event.sourcePublishedAt ?? event.publishedAt);
  if (published !== null) return { time: published, label: "Published " + shortTime(published) };
  const occurred = timeOf(event.occurredAt);
  return occurred === null ? { time: null, label: "Time unknown" } : { time: occurred, label: "Dated " + shortTime(occurred) };
}

/** Loaded finance reports, newest first; unknown times last. */
export function financialReports(events = []) {
  return events.filter((event) => event.domain === "finance-markets" || SOURCES.some(([id]) => id === sourceKey(event)))
    .map((event) => ({ event, source: sourceKey(event), ...reportTime(event) }))
    .sort((a, b) => (b.time ?? -Infinity) - (a.time ?? -Infinity) || 0);
}

export function reportSources(reports) {
  return [...new Map(reports.map(({ source, event }) => [source, SOURCES.find(([id]) => id === source)?.[1] || event.sourceName || source]))];
}

export function filterReports(reports, { text = "", source = "" } = {}) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return reports.filter((report) => {
    if (source && report.source !== source) return false;
    const e = report.event, meta = e.metadata || {};
    const haystack = [e.title, e.summary, e.description, e.sourceName, report.source, meta.formType, meta.companyName, meta.cik,
      meta.seriesId, ...(meta.tickerSymbols || []), ...(e.tags || [])].filter(Boolean).join(" ").toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

/** Real SEC identifiers from a loaded filing. Tickers are shown as text, never turned into quote links. */
function filingIds(report, demo) {
  if (report.source !== "sec-edgar" || demo) return "";
  const meta = report.event.metadata || {};
  const parts = [];
  if (meta.formType) parts.push("Form " + escapeHtml(meta.formType));
  const cik = String(meta.cik || "");
  if (/^\d{1,10}$/.test(cik) && Number(cik) > 0) {
    parts.push(link("https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=" + cik, "CIK " + cik.padStart(10, "0")));
  }
  const accession = String(report.event.providerId || report.event.providerEventId || "");
  if (/^\d{10}-\d\d-\d{6}$/.test(accession)) parts.push("Accession " + accession);
  if (meta.tickerSymbols?.length) parts.push("Tickers listed by SEC: " + escapeHtml(meta.tickerSymbols.join(", ")));
  return parts.length ? "<p><small>" + parts.join(" · ") + "</small></p>" : "";
}

export function renderReportList(reports, filter = {}, demo = false) {
  if (!reports.length) return "<p>No financial reports in the loaded window. Check Sources for coverage and provider setup.</p>";
  const matches = filterReports(reports, filter);
  if (!matches.length) return "<p>No loaded reports match this search.</p>";
  return matches.slice(0, SHOWN).map((report) =>
    "<article><strong>" + link(report.event.sourceUrl, escapeHtml(report.event.title)) + "</strong><p>" +
    escapeHtml(report.event.sourceName || report.source) + " · " + escapeHtml(report.label) + "</p>" + filingIds(report, demo) + "</article>").join("");
}

export function reportCount(reports, filter) {
  const matches = filterReports(reports, filter).length;
  if (!reports.length) return "";
  return (matches > SHOWN ? "First " + SHOWN + " of " + matches + " matches" : matches + " shown") + " · " + reports.length + " loaded";
}

function identifiers(id) {
  if (id === "fred") {
    return "<p>Series requested when configured: " + FRED_SERIES_ALLOWLIST.map((series) =>
      link("https://fred.stlouisfed.org/series/" + encodeURIComponent(series.id), escapeHtml(series.id))).join(", ") + "</p>";
  }
  if (id === "eia") {
    return "<p>Datasets requested when configured:</p><ul>" + EIA_DATASETS.map((dataset) =>
      "<li>" + link("https://www.eia.gov/opendata/browser/" + dataset.route, escapeHtml(dataset.id)) +
      " · configured series " + escapeHtml(dataset.seriesId) + "</li>").join("") + "</ul>";
  }
  return "<p>The server holds the issuer (CIK) list. Loaded filings show their own CIK and accession number. " +
    link("https://www.sec.gov/search-filings", "Search EDGAR") + "</p>";
}

export function renderSourceStatus(sourceStatus = {}, demo = false) {
  const lines = SOURCES.map(([id, name]) => {
    const source = sourceStatus[id];
    const label = demo ? "not queried in demo" : String(source?.status || "unknown").replaceAll("-", " ") + (source?.stale ? " · stale" : "");
    return "<span>" + name + " · " + escapeHtml(label) + "</span>";
  }).join("");
  const details = SOURCES.map(([id, name]) => {
    const source = demo ? null : sourceStatus[id];
    const fetched = timeOf(source?.lastSuccessfulAt);
    const facts = [];
    if (source?.message && source.message !== "Live") facts.push(escapeHtml(source.message));
    if (fetched !== null) facts.push("Last successful fetch " + shortTime(fetched));
    return "<h4>" + name + "</h4>" + (facts.length ? "<p>" + facts.join(" · ") + "</p>" : "") + identifiers(id);
  }).join("");
  return '<div class="market-status">' + lines + "</div><details><summary>Source details and identifiers</summary>" + details + "</details>";
}

/** Latest FRED and EIA values from the loaded response. Missing values stay unknown. */
export function renderSeriesObservations(observations = []) {
  const rows = observations.filter((item) => item?.seriesId && /(^Federal Reserve Economic Data|Energy Information Administration$)/.test(item.sourceName || ""));
  if (!rows.length) return "";
  const known = (value) => typeof value === "number" && Number.isFinite(value);
  return "<details><summary>Official series values (" + rows.length + ")</summary><div class=\"mkt-scroll\" style=\"overflow-x:auto\"><table class=\"mkt-table\"><thead><tr><th>Series</th><th>Date</th><th>Value</th><th>Previous</th></tr></thead><tbody>" +
    rows.map((item) => {
      // Older cached EIA observations may predate the series filter. Keep the table conservative.
      const comparable = item.sourceName.startsWith("Federal Reserve");
      return '<tr><th scope="row">' + link(item.sourceUrl, escapeHtml(item.seriesId)) + "</th><td>" + escapeHtml(item.occurredAt || "Unknown") + "</td><td>" +
        (known(item.value) ? escapeHtml(item.value) + (item.units ? "<br><small>" + escapeHtml(item.units) + "</small>" : "") : "Unknown") + "</td><td>" +
        (comparable ? (known(item.previousValue) ? escapeHtml(item.previousValue) : "Unknown") : "Not compared") + "</td></tr>";
    }).join("") + "</tbody></table></div></details>";
}
