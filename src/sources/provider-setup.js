// What a person needs before a source could work: key, price, adapter and server settings.
// Everything is read from public registry metadata. Nothing here reads an environment,
// calls a provider or says that a source is running.
import { sourceLink } from "./source-url.js";

export const KEY_NEEDS = {
  none: "No key needed",
  byok: "Bring your own key",
  account: "Account or ID needed",
  licensed: "Paid or licensed access",
  link: "Link only",
  unknown: "Key need unknown",
};

export const PRICES = {
  free: "Listed as free",
  paid: "Paid or licensed",
  unknown: "Price not recorded",
};

export const BUILD_STATES = {
  built: "Adapter built",
  placeholder: "Placeholder adapter",
  none: "No adapter yet",
};

// Adapters that exist in code but return no records even when configured.
export const PLACEHOLDER_SOURCE_IDS = new Set(["global-fishing-watch", "aishub", "twitch-api", "kick-api"]);

// Recorded in the registry, but no server code reads it.
const UNREAD_VARIABLES = new Set(["NVD_API_KEY"]);

const VARIABLE_ROLES = {
  switch: "on/off switch, set to true",
  confirm: "confirmation, set to true only after your own review",
  credential: "your own key or account credential",
  identifier: "identifier the provider asks for",
  setting: "setting that limits or directs requests",
  unread: "recorded in the registry; no server code reads it",
};

const OPEN_ACCESS = new Set(["open-api", "public-rss", "open-bulk-data", "static-geospatial"]);

// Registry defaults describe Live Map's own policy, not anything the provider published.
const DEFAULT_COVERAGE = "global or provider-specific";
const DEFAULT_LIMIT = "central server-side polling with cache and backoff";

function variableRole(name) {
  if (UNREAD_VARIABLES.has(name)) return "unread";
  if (name.endsWith("_ENABLED")) return "switch";
  if (/_(CONFIRMED|REVIEWED)$/.test(name)) return "confirm";
  if (/_(KEY|TOKEN|SECRET|CLIENT_ID|USERNAME)$/.test(name) || name === "ACLED_EMAIL") return "credential";
  if (/_(APPNAME|SOURCEAPP|CONTACT_EMAIL|USER_AGENT)$/.test(name)) return "identifier";
  return "setting";
}

function keyNeedFor(source, roles) {
  // Live Map only links to these, so there is no key a user could bring.
  if (source.status === "link-only" || source.accessMode === "link-only") return "link";
  if (source.accessMode === "commercial-license" || source.status === "license-required") return "licensed";
  if (source.accessMode === "prohibited-or-unclear") return "unknown";
  if (roles.has("credential") || source.accessMode === "credential-required") return "byok";
  if (roles.has("identifier") || source.accessMode === "registration-required") return "account";
  // Open access that the registry also flags for registration: the records disagree.
  if (source.registrationRequired) return "unknown";
  return OPEN_ACCESS.has(source.accessMode) ? "none" : "unknown";
}

function priceFor(source) {
  if (source.accessMode === "commercial-license" || source.status === "license-required") return "paid";
  if ((source.pricing || "").startsWith("free public read")) return "free";
  if (/commercial license|paid or licensed/.test(source.pricing || "")) return "paid";
  return "unknown";
}

function availabilityFor(source, build) {
  if (build === "none") return "Not available. Live Map has no adapter, so nothing reads any key or setting for it.";
  if (build === "placeholder") return "Not available. The adapter is a placeholder and returns no data, even when configured.";
  if (source.status === "live") return "Listed live in the registry. This page does not check current health; see Diagnostics.";
  if (source.status === "partial") return "Partly complete. This page does not check current health; see Diagnostics.";
  if (source.status === "enrichment") return "Used to enrich other records, not as its own feed. Check Diagnostics.";
  return "Built, not confirmed running. This page cannot see whether this deployment has configured it.";
}

function stepsFor(source, build, variables, keyNeed) {
  if (build === "none") return [];
  if (build === "placeholder") return ["Nothing to set up yet. A code change and an access review come first."];
  const roles = new Set(variables.map((variable) => variable.role));
  const usable = variables.filter((variable) => variable.role !== "unread");
  if (!usable.length) return keyNeed === "none" ? ["No key or setting is recorded. Check Diagnostics for its current state."] : ["No setting is recorded. Read the provider docs."];
  const steps = ["Read the provider's terms and docs."];
  if (roles.has("credential")) steps.push("Get your own key or account from the provider. Live Map does not supply one.");
  if (roles.has("identifier")) steps.push("Get or choose the identifier the provider asks for. Follow its approval rules.");
  steps.push("In your own deployment, add the names below as server-side environment variables. Never put a value in this page, the browser or the repository.");
  steps.push("Redeploy, then check Diagnostics. Setting a name does not prove the source works.");
  return steps;
}

export function providerSetup(source) {
  const variables = (source.environmentVariables || []).map((name) => ({ name, role: variableRole(name) }));
  const build = PLACEHOLDER_SOURCE_IDS.has(source.id) ? "placeholder" : source.implemented ? "built" : "none";
  const keyNeed = keyNeedFor(source, new Set(variables.map((variable) => variable.role)));
  const notes = [];
  if (source.credentialRequired && keyNeed === "none") notes.push("The registry flags this as credential-required but records no key, only settings.");
  if (keyNeed === "unknown" && source.registrationRequired) notes.push("The registry records open access and also a registration requirement. Check the provider docs.");
  if (source.legalReviewRequired) notes.push("Terms or legal review is still open for this source.");
  const limit = source.rateLimitGuidance;
  return {
    keyNeed,
    price: priceFor(source),
    build,
    availability: availabilityFor(source, build),
    coverage: !source.coverage || source.coverage === DEFAULT_COVERAGE ? "Not recorded" : source.coverage,
    limit: !limit || limit === DEFAULT_LIMIT ? "No provider limit recorded. Check the provider docs." : limit,
    variables,
    steps: stepsFor(source, build, variables, keyNeed),
    notes,
  };
}

// Unknown filter values are ignored, the same way the registry filters treat them.
export function filterBySetup(sources, { key = "", price = "" } = {}) {
  if (!(key in KEY_NEEDS) && !(price in PRICES)) return sources;
  return sources.filter((source) => {
    const setup = providerSetup(source);
    return (!(key in KEY_NEEDS) || setup.keyNeed === key) && (!(price in PRICES) || setup.price === price);
  });
}

function escape(value) {
  return String(value).replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[char]));
}

export function setupPanelHtml(source) {
  const setup = providerSetup(source);
  const facts = [
    ["Key", KEY_NEEDS[setup.keyNeed]],
    ["Price", PRICES[setup.price]],
    ["Adapter", BUILD_STATES[setup.build]],
    ["Available here", setup.availability],
    ["Coverage", setup.coverage],
    ["Rate guidance", setup.limit],
  ];
  const variables = setup.variables.length
    ? `<h4>${setup.build === "built" ? "Server setting names" : "Recorded setting names (not usable yet)"}</h4>
      <ul class="setup-variables">${setup.variables.map((variable) => `<li><code>${escape(variable.name)}</code><span>${escape(VARIABLE_ROLES[variable.role])}</span></li>`).join("")}</ul>`
    : "";
  return `<section class="setup-panel" aria-label="Access and setup">
    <h3>Access and setup</h3>
    <dl class="setup-facts">${facts.map(([label, value]) => `<dt>${escape(label)}</dt><dd>${escape(value)}</dd>`).join("")}</dl>
    ${setup.notes.map((note) => `<p class="setup-note">${escape(note)}</p>`).join("")}
    ${variables}
    ${setup.steps.length ? `<h4>How to set it up</h4><ol class="setup-steps">${setup.steps.map((step) => `<li>${escape(step)}</li>`).join("")}</ol>` : ""}
    <p class="setup-docs">${sourceLink(source.docsUrl ?? source.sourceUrl, "Provider docs")}</p>
  </section>`;
}
