import { sourceLink } from "./sources/source-url.js";
import { BUILD_STATES, KEY_NEEDS, PRICES, filterBySetup, providerSetup, setupPanelHtml } from "./sources/provider-setup.js";
import { DOMAIN_LABELS, IMPLEMENTATION_STATUSES, MASTER_SOURCE_REGISTRY, SOURCE_ACCESS_CLASSIFICATIONS, SOURCE_DOMAINS, SOURCE_QUALITY_TIERS, filterSources, sourceById, sourceRegistryStats } from "./sources/master-source-registry.js";
import { resourceById } from "./intelligence/resource-catalog.js";
import { escapeHtml, relativeTime } from "./events/event-normalizer.js";
import { allowedParam, safeSearchParams, textParam, tokenParam } from "./url-params.js";
import { createDetailSheet, foldFiltersOnPhones } from "./ui/detail-sheet.js";

const els = {
  search: document.getElementById("sourceSearch"),
  domain: document.getElementById("domainFilter"),
  access: document.getElementById("accessFilter"),
  statusFilter: document.getElementById("statusFilter"),
  tierFilter: document.getElementById("tierFilter"),
  official: document.getElementById("officialFilter"),
  implemented: document.getElementById("implementedFilter"),
  key: document.getElementById("keyFilter"),
  price: document.getElementById("priceFilter"),
  quickPicks: document.getElementById("quickPicks"),
  summary: document.getElementById("sourceSummary"),
  list: document.getElementById("sourceList"),
  detail: document.getElementById("sourceDetail"),
  status: document.getElementById("sourceExplorerStatus"),
  retry: document.getElementById("sourceRetry"),
  backToMap: document.getElementById("backToMap"),
};

const state = {
  sources: MASTER_SOURCE_REGISTRY,
  stats: sourceRegistryStats(MASTER_SOURCE_REGISTRY),
  generatedAt: null,
  requestId: "",
  registryVersion: "local-fallback",
  warnings: [],
  errors: [],
  loading: false,
  apiFailed: false,
  selectedId: "",
  lastSuccessfulLoadAt: null,
};

function title(text) {
  return String(text || "").replace(/-/g, " ").replace(/\b\w/g, (char) => char.toUpperCase())
    .replace(/\bApi\b/g, "API").replace(/\bOsint\b/g, "OSINT").replace(/\bRss\b/g, "RSS");
}

const linkedSource = new URLSearchParams(location.search).get("source") || "";
let openLinkedDetail = Boolean(linkedSource);
// Back to the chosen card; if the filters hide it, to the first card, so keyboard focus never drops to the page.
const sheet = createDetailSheet({ panel: els.detail, restoreFocus: () => (els.list.querySelector(".source-card.active") || els.list.querySelector(".source-card"))?.focus() });

// Connection status is always a word plus an icon, and only "live" reads as working.
function statusBadge(status) {
  const value = String(status || "unknown");
  const tone = value === "live" ? "ok"
    : ["delayed", "partial", "degraded"].includes(value) ? "warn"
      : ["unavailable", "failed", "error", "blocked"].includes(value) ? "down"
        : ["disabled", "retired", "deprecated"].includes(value) ? "off" : "setup";
  return `<span class="source-badge chart-state ${escapeHtml(value)}" data-state="${tone}">${escapeHtml(title(value))}</span>`;
}

function optionList(select, values, labels = {}) {
  select.innerHTML = `<option value="">Any</option>${values.map((value) => `<option value="${escapeHtml(value)}">${escapeHtml(labels[value] || title(value))}</option>`).join("")}`;
}

function readFilters() {
  return {
    q: els.search.value.trim(),
    domain: els.domain.value,
    accessMode: els.access.value,
    status: els.statusFilter.value,
    sourceTier: els.tierFilter.value,
    official: els.official.value,
    implemented: els.implemented.value,
    key: els.key.value,
    price: els.price.value,
  };
}

function queryFromControls(selectedId = state.selectedId) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(readFilters())) {
    if (!value) continue;
    params.set(key === "accessMode" ? "access" : key, value);
  }
  if (selectedId) params.set("source", selectedId);
  return params;
}

function syncUrl(selectedId = state.selectedId, mode = "replace") {
  const params = queryFromControls(selectedId);
  const nextUrl = `${location.pathname}${params.toString() ? `?${params}` : ""}`;
  if (nextUrl === `${location.pathname}${location.search}`) return;
  history[mode === "push" ? "pushState" : "replaceState"]({ source: selectedId }, "", nextUrl);
}

function readUrl() {
  const params = safeSearchParams(location.search);
  els.search.value = textParam(params, "q", "", 120);
  els.domain.value = allowedParam(params, "domain", SOURCE_DOMAINS, "");
  els.access.value = allowedParam(params, "access", SOURCE_ACCESS_CLASSIFICATIONS, "")
    || allowedParam(params, "accessMode", SOURCE_ACCESS_CLASSIFICATIONS, "");
  els.statusFilter.value = allowedParam(params, "status", IMPLEMENTATION_STATUSES, "");
  els.tierFilter.value = allowedParam(params, "sourceTier", SOURCE_QUALITY_TIERS, "");
  els.official.value = ["true", "false"].includes(params.get("official") || "") ? params.get("official") : "";
  els.implemented.value = ["true", "false"].includes(params.get("implemented") || "") ? params.get("implemented") : "";
  els.key.value = allowedParam(params, "key", Object.keys(KEY_NEEDS), "");
  els.price.value = allowedParam(params, "price", Object.keys(PRICES), "");
  state.selectedId = tokenParam(params, "source", "");
}

function badge(value, className = "") {
  return `<span class="source-badge ${escapeHtml(className)}">${escapeHtml(title(value))}</span>`;
}

function renderStatus() {
  const loaded = state.lastSuccessfulLoadAt ? `Updated ${relativeTime(state.lastSuccessfulLoadAt)}.` : "Live registry not reached.";
  const issue = state.apiFailed ? "Showing the saved copy of the registry." : state.warnings[0] || "Registry loaded.";
  const detail = state.apiFailed ? "The source service did not respond, so this list may be out of date." : `${loaded} Registry version ${state.registryVersion}.`;
  els.status.dataset.tone = state.apiFailed ? "warn" : "";
  els.status.title = state.requestId ? `Request ${state.requestId}` : "";
  els.status.innerHTML = `<strong>${escapeHtml(issue)}</strong><span>${escapeHtml(detail)}</span>`;
  els.retry.hidden = !state.apiFailed;
}

// Each pick sets the two setup filters; counts are over the whole registry.
const QUICK_PICKS = [
  { id: "any", label: "Any setup", key: "", price: "" },
  { id: "none", label: KEY_NEEDS.none, key: "none", price: "" },
  { id: "byok", label: KEY_NEEDS.byok, key: "byok", price: "" },
  { id: "free", label: PRICES.free, key: "", price: "free" },
];

function renderQuickPicks() {
  els.quickPicks.innerHTML = QUICK_PICKS.map((pick) => `<button type="button" data-quick-pick="${pick.id}">${escapeHtml(pick.label)} <span>${filterBySetup(MASTER_SOURCE_REGISTRY, pick).length}</span></button>`).join("");
}

// Buttons are built once and only re-marked, so keyboard focus stays on the one pressed.
function markQuickPicks() {
  for (const button of els.quickPicks.querySelectorAll("[data-quick-pick]")) {
    const pick = QUICK_PICKS.find((item) => item.id === button.dataset.quickPick);
    button.setAttribute("aria-pressed", String(pick.key === els.key.value && pick.price === els.price.value));
  }
}

function sourceCard(sourceRecord, selectedId) {
  const setup = providerSetup(sourceRecord);
  return `<button class="source-card ${sourceRecord.id === selectedId ? "active" : ""}" type="button" role="option" aria-selected="${sourceRecord.id === selectedId ? "true" : "false"}" data-source-id="${escapeHtml(sourceRecord.id)}">
    <span class="source-card-head">
      <span class="source-title">${escapeHtml(sourceRecord.name)}</span>
      ${statusBadge(sourceRecord.status)}
    </span>
    <span class="source-description">${escapeHtml(sourceRecord.description)}</span>
    <span class="source-card-setup">${escapeHtml(`${KEY_NEEDS[setup.keyNeed]} · ${PRICES[setup.price]} · ${BUILD_STATES[setup.build]}`)}</span>
    <span class="source-card-meta">
      ${badge(DOMAIN_LABELS[sourceRecord.domain] || sourceRecord.domain)}
      ${badge(sourceRecord.accessMode)}
      ${badge(sourceRecord.sourceTier.replace("tier-", "tier "))}
    </span>
  </button>`;
}

function renderSummary(filtered) {
  const stats = state.stats || sourceRegistryStats(state.sources);
  els.summary.innerHTML = `
    <article><span>Registered</span><strong>${stats.total}</strong></article>
    <article><span>Showing</span><strong>${filtered.length}</strong></article>
    <article><span>Open or public</span><strong>${stats.openOrPublic}</strong></article>
    <article><span>Live now</span><strong>${stats.live}</strong></article>
    <article><span>Need review</span><strong>${stats.legalReviewRequired}</strong></article>
  `;
}

function row(label, value) {
  if (Array.isArray(value)) value = value.length ? value.join(", ") : "None";
  return `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value || "Not set")}</dd>`;
}

function selectedSourceFor(value, sources = state.sources) {
  if (!value) return null;
  return sourceById(value, sources) || sources.find((sourceRecord) => sourceRecord.adapterId === value) || null;
}

function renderDetail(sourceRecord) {
  if (!sourceRecord) {
    els.detail.innerHTML = '<button class="sheet-back" type="button" data-sheet-back>← Back to sources</button><div class="empty" role="status">Choose a source to see its access, licensing, freshness and connection status.</div>';
    return;
  }
  els.detail.innerHTML = `
    <button class="sheet-back" type="button" data-sheet-back>← Back to sources</button>
    <div class="source-detail-head" aria-live="polite">
      <span class="eyebrow">${escapeHtml(DOMAIN_LABELS[sourceRecord.domain] || sourceRecord.domain)}</span>
      <h2>${escapeHtml(sourceRecord.name)}</h2>
      <p>${escapeHtml(sourceRecord.description)}</p>
      <div class="source-card-meta">${statusBadge(sourceRecord.status)}${badge(sourceRecord.accessMode)}${badge(sourceRecord.verificationState)}</div>
    </div>
    ${setupPanelHtml(sourceRecord)}
    <dl class="source-detail-grid">
      ${row("Best use", sourceRecord.bestUse)}
      ${row("Implemented", sourceRecord.implemented ? "Yes" : "No")}
      ${row("Why not live", sourceRecord.status === "live" ? "Live adapter is implemented." : sourceRecord.disableReason || sourceRecord.knownLimitations?.[0] || "Adapter, credentials, licensing, or validation are incomplete.")}
      ${(() => { const catalog = resourceById(sourceRecord.id); return catalog ? `${row("Catalog kind", catalog.resourceKind)}${row("Upstream status", catalog.upstreamStatus || "not imported")}${row("Local automation", catalog.automationEnabled ? "enabled" : "off — directory live ≠ provider live")}${row("T/D/R/M flags", catalog.tdrmFlags.length ? catalog.tdrmFlags.join(" ") : "none")}` : ""; })()}
      ${row("Category", sourceRecord.category)}
      ${row("Source tier", sourceRecord.sourceTier)}
      ${row("Official", sourceRecord.official ? "Yes" : "No")}
      ${row("Attribution", sourceRecord.attribution)}
      ${row("API / RSS / bulk", [sourceRecord.apiAvailable ? "API" : "", sourceRecord.rssAvailable ? "RSS" : "", sourceRecord.bulkDataAvailable ? "Bulk" : ""].filter(Boolean))}
      ${row("Commercial use", sourceRecord.commercialUse)}
      ${row("Redistribution", sourceRecord.redistribution)}
      ${row("Caching", sourceRecord.caching)}
      ${row("Retention", sourceRecord.retention)}
      ${row("Refresh", sourceRecord.refreshGuidance)}
      ${row("Last terms review", sourceRecord.lastTermsReview)}
      ${row("Technical verification", sourceRecord.lastTechnicalVerification)}
      ${row("Limitations", sourceRecord.knownLimitations)}
      ${row("Notes", sourceRecord.notes)}
    </dl>
    <div class="source-actions">
      ${sourceLink(sourceRecord.sourceUrl, "Source")}
      ${sourceLink(sourceRecord.termsUrl ?? sourceRecord.sourceUrl, "Terms")}
    </div>
  `;
}

function filteredSources() {
  const filters = readFilters();
  let filtered = filterBySetup(filterSources(state.sources, filters), filters);
  const selected = selectedSourceFor(state.selectedId, state.sources);
  if (selected && !filtered.some((sourceRecord) => sourceRecord.id === selected.id)) filtered = [selected, ...filtered];
  return { filtered, selected: selected || filtered[0] || null };
}

function render(options = {}) {
  if (options.readLocation) readUrl();
  const { filtered, selected } = filteredSources();
  state.selectedId = selected?.id || "";
  renderStatus();
  markQuickPicks();
  renderSummary(filtered);
  els.list.setAttribute("aria-activedescendant", state.selectedId);
  els.list.innerHTML = state.loading
    ? '<div class="chart-loading" role="status" aria-label="Loading source registry"><span></span><span></span><span></span><span></span></div>'
    : filtered.length
      ? filtered.map((sourceRecord) => sourceCard(sourceRecord, state.selectedId)).join("")
      : '<div class="chart-message" role="status"><strong>No sources match these filters</strong><p>Try a broader search or set the filters back to Any.</p></div>';
  renderDetail(selected);
  syncUrl(state.selectedId, options.historyMode || "replace");
  const active = els.list.querySelector(".source-card.active");
  if (active && options.scrollSelected) active.scrollIntoView({ block: "nearest" });
}

async function loadSources() {
  state.loading = true;
  render();
  try {
    const response = await fetch(`/api/sources?${queryFromControls().toString()}`, { cache: "no-store" });
    const contentType = response.headers.get("content-type") || "";
    if (!response.ok) throw new Error(`Source API ${response.status}`);
    if (!contentType.includes("json")) throw new Error("Source API returned non-JSON content");
    const body = await response.json();
    const data = body.data || body;
    state.sources = data.sources || body.sources || MASTER_SOURCE_REGISTRY;
    state.stats = data.statistics || body.stats || sourceRegistryStats(state.sources);
    state.generatedAt = body.generatedAt || Date.now();
    state.requestId = body.requestId || "";
    state.registryVersion = data.registryVersion || "1";
    state.warnings = body.warnings || [];
    state.errors = body.errors || [];
    if (body.selectedSource?.id) state.selectedId = body.selectedSource.id;
    state.lastSuccessfulLoadAt = Date.now();
    state.apiFailed = false;
  } catch (error) {
    console.warn("Source API unavailable; using local source registry fallback.", error);
    state.sources = MASTER_SOURCE_REGISTRY;
    state.stats = sourceRegistryStats(MASTER_SOURCE_REGISTRY);
    state.generatedAt = Date.now();
    state.requestId = "local-fallback";
    state.registryVersion = "local-fallback";
    state.warnings = ["Source API fallback active."];
    state.errors = [String(error.message || error)];
    state.apiFailed = true;
  } finally {
    state.loading = false;
    render({ scrollSelected: true });
    // A link that names a source shows that source's detail on phones too.
    // Only when the link names a real source; never the fallback first card.
    if (openLinkedDetail) { openLinkedDetail = false; if (state.selectedId && selectedSourceFor(linkedSource)?.id === state.selectedId) sheet.open(); }
  }
}

optionList(els.domain, Object.keys(DOMAIN_LABELS), DOMAIN_LABELS);
optionList(els.access, SOURCE_ACCESS_CLASSIFICATIONS);
optionList(els.statusFilter, IMPLEMENTATION_STATUSES);
optionList(els.tierFilter, SOURCE_QUALITY_TIERS);
optionList(els.key, Object.keys(KEY_NEEDS), KEY_NEEDS);
optionList(els.price, Object.keys(PRICES), PRICES);
renderQuickPicks();
const currentParams = new URLSearchParams(location.search);
const dashboardParams = new URLSearchParams();
for (const key of ["dashboard", "sort", "group", "cards"]) {
  const value = currentParams.get(key);
  if (value) dashboardParams.set(key, value);
}
els.backToMap.href = `/${dashboardParams.toString() ? `?${dashboardParams}` : ""}`;
readUrl();
foldFiltersOnPhones(document.getElementById("sourceFilters"));
loadSources();

document.addEventListener("input", (event) => {
  if (!event.target.closest(".source-controls")) return;
  state.selectedId = "";
  render();
});

document.addEventListener("change", (event) => {
  if (!event.target.closest(".source-controls")) return;
  state.selectedId = "";
  loadSources();
});

document.addEventListener("click", (event) => {
  const card = event.target.closest("[data-source-id]");
  if (card) {
    state.selectedId = card.dataset.sourceId;
    render({ historyMode: "push", scrollSelected: true });
    sheet.open();
    return;
  }
  const pick = QUICK_PICKS.find((item) => item.id === event.target.closest("[data-quick-pick]")?.dataset.quickPick);
  if (pick) {
    els.key.value = pick.key;
    els.price.value = pick.price;
    state.selectedId = "";
    loadSources();
    return;
  }
  if (event.target.closest("#sourceRetry")) loadSources();
});

document.addEventListener("keydown", (event) => {
  const card = event.target.closest("[data-source-id]");
  if (!card || !["Enter", " "].includes(event.key)) return;
  event.preventDefault();
  state.selectedId = card.dataset.sourceId;
  render({ historyMode: "push", scrollSelected: true });
  sheet.open();
});

window.addEventListener("popstate", () => {
  sheet.close();
  render({ readLocation: true, scrollSelected: true });
});
